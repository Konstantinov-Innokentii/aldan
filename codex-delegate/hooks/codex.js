// One private stdio server per active agent. Only the Codex thread outlives a turn.
const messageTool = {
  type: 'function', name: 'send_message',
  description: 'Send a short progress update or question to the parent Claude agent. Use your final answer for the report.',
  inputSchema: {
    type: 'object', properties: { message: { type: 'string' } },
    required: ['message'], additionalProperties: false
  }
}

function input(text) {
  return [{ type: 'text', text, text_elements: [] }]
}

async function* packets($, token) {
  let buffer = ''
  while (true) {
    const piece = await $.process.read({ token })
    if (piece.exit) throw new Error('Codex app-server exited')
    if (piece.stream !== 'stdout') continue
    buffer += piece.text
    if (buffer.length > 16 * 1024 * 1024) throw new Error('Codex response too large')
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) if (line.trim()) yield JSON.parse(line)
  }
}

function send($, job, packet) {
  return $.process.send({ token: job.token, text: JSON.stringify(packet) + '\n' })
}

// SendMessage can arrive before turn/start has answered. Queue it until the
// server assigns a turn, then require the matching turn ID for every steer.
export async function steer($, job, text) {
  if (!job.turnId) {
    job.queue.push(text)
    return
  }
  const id = ++job.seq
  job.steering.set(id, text)
  try {
    await send($, job, { id, method: 'turn/steer', params: {
      threadId: job.threadId, expectedTurnId: job.turnId, input: input(text)
    } })
  } catch (error) {
    job.steering.delete(id)
    throw error
  }
}

export async function interrupt($, job) {
  job.stopping = true
  if (!job.turnId || !job.token || job.interrupted) return
  job.interrupted = true
  await send($, job, { id: ++job.seq, method: 'turn/interrupt',
    params: { threadId: job.threadId, turnId: job.turnId } })
}

async function answerRequest($, job, { id, method, params }) {
  if (method === 'item/tool/call' && params.tool === 'send_message'
      && params.threadId === job.threadId && typeof params.arguments?.message === 'string') {
    const reply = await $.agent.call({
      agentId: job.agentId, tool: 'SendMessage',
      input: { to: 'main', message: params.arguments.message }
    }).catch(() => ({ deny: 'SendMessage unavailable' }))
    const ok = !reply.deny && !reply.isError
    await send($, job, { id, result: { success: ok,
      contentItems: [{ type: 'inputText', text: ok ? 'Delivered' : 'Message refused' }] } })
  } else {
    // No interactive approvals or requests for elevated permissions.
    await send($, job, { id, error: { code: -32601, message: 'Unsupported request' } })
  }
}

export async function runCodex($, job, signal) {
  if (job.stopping || signal.aborted) throw new Error('Stopped')
  const { token } = await $.process.open({
    argv: ['codex', 'app-server', '--stdio', '--disable', 'apps', '--disable', 'plugins',
      '--disable', 'multi_agent', '-c', 'sandbox_workspace_write.network_access=false',
      '-c', 'sandbox_workspace_write.writable_roots=' + JSON.stringify(job.roots ?? [])],
    cwd: job.cwd
  })
  job.token = token
  const stream = packets($, token)
  async function request(method, params) {
    if (job.stopping || signal.aborted) throw new Error('Stopped')
    job.phase = method
    const id = ++job.seq
    await send($, job, { id, method, params })
    while (true) {
      const { value: msg } = await stream.next()
      if (msg.method && msg.id != null) await answerRequest($, job, msg)
      else if (msg.id === id) {
        if (msg.error) throw new Error(method + ' rejected')
        return msg.result
      }
    }
  }

  const abort = () => interrupt($, job).catch(() => {})
  signal.addEventListener('abort', abort, { once: true })
  try {
    await request('initialize', {
      clientInfo: { name: 'codex_delegate', version: '0.3.0' },
      capabilities: { experimentalApi: true }
    })
    await send($, job, { method: 'initialized' })
    const { config } = await request('config/read', { cwd: job.cwd })
    const overrides = {}
    for (const name of Object.keys(config.mcp_servers ?? {})) {
      if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error('Unsupported MCP server name')
      overrides['mcp_servers.' + name + '.enabled'] = false
    }
    // The interactive config can pin a model unavailable to this CLI login.
    const { data } = await request('model/list', {})
    const model = data.find(item => item.isDefault) ?? data[0]
    const settings = {
      model: model.model,
      cwd: job.cwd, approvalPolicy: 'never', sandbox: job.access, config: overrides,
      developerInstructions: [
        'You are a ' + job.role + ' subagent for Claude Code. Work independently in the current directory.',
        job.access === 'read-only' ? 'Investigate without changing files.' : 'Only edit files required by the task.',
        'Do not delegate further. Return a concise report to the parent, including paths and checks.'
      ].join('\n')
    }
    const session = job.threadId
      ? await request('thread/resume', { ...settings, threadId: job.threadId, excludeTurns: true })
      : await request('thread/start', { ...settings, dynamicTools: [messageTool] })
    if (session.sandbox.type !== (job.access === 'read-only' ? 'readOnly' : 'workspaceWrite')
        || session.sandbox.networkAccess || (job.threadId && session.thread.id !== job.threadId)) {
      throw new Error('Unexpected Codex session policy')
    }
    job.threadId = session.thread.id
    await $.store.set(job.key, { threadId: job.threadId, role: job.role, access: job.access, cwd: job.cwd })
    const reports = []
    let text = job.text
    do {
      if (signal.aborted || job.stopping) throw new Error('Stopped')
      const { turn } = await request('turn/start', { threadId: job.threadId, input: input(text) })
      job.turnId = turn.id
      job.phase = 'running'
      if (signal.aborted || job.stopping) await interrupt($, job)
      else for (const note of job.queue.splice(0)) await steer($, job, note)
      let report = ''
      while (true) {
        const { value: msg } = await stream.next()
        if (msg.method && msg.id != null) {
          await answerRequest($, job, msg)
          continue
        }
        if (job.steering.has(msg.id)) {
          if (msg.error) job.queue.push(job.steering.get(msg.id))
          job.steering.delete(msg.id)
          continue
        }
        const p = msg.params
        if (p?.threadId !== job.threadId) continue
        if (msg.method === 'item/completed' && p.turnId === job.turnId
            && p.item.type === 'agentMessage' && p.item.phase !== 'commentary') report = p.item.text
        if (msg.method === 'turn/completed' && p.turn.id === job.turnId) {
          job.turnId = undefined
          if (p.turn.status !== 'completed') {
            const code = p.turn.error?.codexErrorInfo
            job.phase = 'turn (' + (typeof code === 'string' ? code : p.turn.status) + ')'
            throw new Error('Codex turn failed')
          }
          break
        }
      }
      if (report.trim()) reports.push(report.trim())
      // A message racing completion must not disappear or start a new thread.
      job.queue.push(...job.steering.values())
      job.steering.clear()
      text = job.queue.splice(0).join('\n\n')
    } while (text)
    if (!reports.length) throw new Error('No final reply')
    return reports.join('\n\n')
  } finally {
    job.finished = true
    signal.removeEventListener('abort', abort)
    await $.process.close({ token }).catch(() => {})
    job.token = undefined
  }
}
