// Exercise the actual hook chain against a local, scripted stdio peer.
import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from '../hooks/register.js'

function fixture({ cwd } = {}) {
  const hooks = new Map()
  const store = new Map()
  const sessions = []
  let choices = 0
  let mode = 'auto'
  let sent
  const $ = {
    ui: { log() {} },
    env: { get: async () => '/home/test' },
    fs: { read: async () => JSON.stringify({ delegate: { threshold: 0, prompt: 'Delegate coding' } }) },
    clock: { now: async () => 0 },
    state: { get: async () => ({ value: mode }) },
    session: {
      id: async () => 'session', cwd: async () => '/repo', messages: async () => [],
      usage: async () => ({ rateLimits: [{ kind: 'seven_day', percentUsed: 90 }] })
    },
    agent: {
      list: async () => [{ name: 'scout', id: 'agent', cwd }],
      call: async event => { sent = event; return { text: 'delivered' } }
    },
    model: { complete: async () => { choices++; return { isAnswered: true, text: 'EDIT' } } },
    store: { get: async k => store.get(k), set: async (k, v) => store.set(k, v) },
    process: {
      async run(argv, init) {
        const linked = init.cwd === '/repo/.claude/worktrees/agent'
        return { exitCode: 0, stdout: linked ? '/repo/.git/worktrees/agent\n/repo/.git\n' : '.git\n.git\n' }
      },
      async open({ argv, cwd }) {
        const token = { calls: [], out: [], turn: 0, argv, cwd }
        sessions.push(token)
        return { token }
      },
      async send({ token, text }) {
        const packet = JSON.parse(text)
        token.calls.push(packet)
        const { id, method, params } = packet
        if (!method || id === undefined) return
        let result = {}
        if (method === 'config/read') result = { config: { mcp_servers: { local: {} } } }
        if (method === 'model/list') result = { data: [{ isDefault: true, model: 'default' }] }
        if (method.startsWith('thread/')) result = {
          thread: { id: 'same-thread' }, sandbox: { type: params.sandbox === 'read-only' ? 'readOnly' : 'workspaceWrite' }
        }
        if (method === 'turn/start') result = { turn: { id: 'turn' + ++token.turn } }
        if (method === 'turn/steer' && token.reject) return push(token, { id, error: { code: -1 } })
        push(token, { id, result })
        if (method === 'turn/start' && token.turn > 1) finish(token)
        if (method === 'turn/interrupt') finish(token, 'interrupted')
      },
      async read({ token }) {
        if (token.out.length === 0) await new Promise(resolve => { token.wake = resolve })
        return { stream: 'stdout', text: token.out.shift() }
      },
      async close({ token }) { token.closed = true }
    }
  }

  function push(token, packet) {
    const line = JSON.stringify(packet) + '\n'
    token.out.push(line.slice(0, 7), line.slice(7))
    token.wake?.()
    token.wake = undefined
  }
  function finish(token, status = 'completed') {
    const threadId = 'same-thread', turnId = 'turn' + token.turn
    push(token, { method: 'item/completed', params: {
      threadId, turnId, item: { type: 'agentMessage', text: 'reply ' + turnId }
    } })
    push(token, { method: 'turn/completed', params: { threadId, turn: { id: turnId, status } } })
  }
  register((event, matcher, callback) => {
    hooks.set(event + (matcher.tool ?? ''), callback ?? matcher)
  })
  const call = (name, event, next = async () => ({})) => hooks.get(name)($, event, next)
  async function launch(agentId = 'agent') {
    const original = { tool_use_id: 'call-' + agentId, prompt: 'Implement the fix', subagent_type: 'general-purpose' }
    const spawn = async e => call('agent.spawn', e, async changed => {
      assert.equal(changed.subagentType, 'codex-delegate:worker')
      return { agentId }
    })
    await call('tool.runAgent', original, Object.assign(spawn, { signal: new AbortController().signal }))
    await start(agentId, original.prompt)
  }
  const start = (agentId, text) => call('turn.start', { turnId: 'loop', agentId, text })
  async function step(agentId = 'agent') {
    const signal = new AbortController().signal
    let text = ''
    for await (const chunk of call('turn.step', { agentId, turnId: 'loop', index: 0 }, { signal })) {
      if (chunk.kind === 'text') text += chunk.text
    }
    await call('turn.complete', { agentId, turnId: 'loop' })
    return text
  }
  async function running(n = 0) {
    for (let i = 0; i < 20; i++) {
      const token = sessions[n]
      if (token?.wake && token.turn > 0) return token
      await new Promise(resolve => setImmediate(resolve))
    }
    assert.fail('Expected an active Codex turn')
  }
  return { launch, step, start, running, push, finish, call, sessions, store,
    choices: () => choices, sent: () => sent, plan: () => { mode = 'plan' } }
}

test('live messages, return channel and resume with reduced permissions', async () => {
  const f = fixture()
  await f.launch()
  await f.call('session.send', { to: 'agent', text: 'early' })
  const result = f.step()
  const first = await f.running()
  assert.ok(!first.argv.includes('Implement the fix'))
  const request = first.calls.find(c => c.method === 'thread/start')
  assert.equal(request.params.sandbox, 'workspace-write')
  assert.equal(request.params.config['mcp_servers.local.enabled'], false)
  assert.equal(request.params.approvalPolicy, 'never')
  await f.call('session.send', { to: 'scout', text: 'live' })
  assert.deepEqual(first.calls.filter(c => c.method === 'turn/steer').map(c => c.params), ['early','live'].map(text =>
    ({ threadId: 'same-thread', expectedTurnId: 'turn1', input: [{ type: 'text', text, text_elements: [] }] })))
  f.push(first, { method: 'item/tool/call', id: 101, params: {
    threadId: 'same-thread', tool: 'send_message', arguments: { message: 'progress' }
  } })
  f.finish(first)
  assert.match(await result, /reply turn1/)
  assert.equal(first.closed, true)
  assert.deepEqual(f.sent(), { agentId: 'agent', tool: 'SendMessage', input: { to: 'main', message: 'progress' } })
  assert.ok(!JSON.stringify([...f.store]).includes('Implement the fix'))

  f.plan()
  await f.start('agent', 'Follow up')
  const follow = f.step()
  const second = await f.running(1)
  const resume = second.calls.find(c => c.method === 'thread/resume')
  assert.equal(resume.params.threadId, 'same-thread')
  assert.equal(resume.params.sandbox, 'read-only')
  assert.equal(second.calls.find(c => c.method === 'turn/start').params.input[0].text, 'Follow up')
  f.finish(second)
  await follow
  assert.equal(f.choices(), 1)
})

test('a rejected steer is delivered once as a follow-up on the same thread', async () => {
  const f = fixture()
  await f.launch()
  const result = f.step()
  const first = await f.running()
  first.reject = true
  await f.call('session.send', { to: 'agent', text: 'too late' })
  f.finish(first)
  assert.match(await result, /reply turn1\n\nreply turn2/)
  assert.deepEqual(first.calls.filter(c => c.method === 'turn/start').map(c => c.params.input[0].text),
    ['Implement the fix', 'too late'])
})

test('TaskStop interrupts only its target. A stopped thread can be resumed', async () => {
  const f = fixture()
  await f.launch()
  await f.launch('other')
  const result = f.step()
  const first = await f.running()
  const other = f.step('other')
  const second = await f.running(1)
  await f.call('tool.runTaskStop', { task_id: 'agent' })
  assert.match(await result, /stopped/)
  assert.equal(first.closed, true)
  assert.equal(first.calls.at(-1).method, 'turn/interrupt')
  assert.equal(second.closed, undefined)
  f.finish(second)
  assert.match(await other, /reply turn1/)
  await f.start('agent', 'Continue')
  const follow = f.step()
  const resumed = await f.running(2)
  assert.equal(resumed.calls.find(c => c.method === 'thread/resume').params.threadId, 'same-thread')
  f.finish(resumed)
  await follow
})

test('failure is surfaced without replaying a write or exposing stderr', async () => {
  const f = fixture()
  await f.launch()
  const result = f.step()
  const first = await f.running()
  f.finish(first, 'failed')
  assert.match(await result, /partial edits/)
  assert.equal(first.closed, true)
  assert.equal(first.turn, 1)
  assert.equal(f.sessions.length, 1)
})

test('a worktree agent runs Codex in its worktree and can commit there', async () => {
  const f = fixture({ cwd: '/repo/.claude/worktrees/agent' })
  await f.launch()
  const result = f.step()
  const first = await f.running()
  assert.equal(first.cwd, '/repo/.claude/worktrees/agent')
  assert.equal(first.calls.find(c => c.method === 'thread/start').params.cwd, '/repo/.claude/worktrees/agent')
  assert.ok(first.argv.includes('sandbox_workspace_write.writable_roots=' + JSON.stringify([
    '/repo/.git/worktrees/agent', '/repo/.git/objects', '/repo/.git/refs', '/repo/.git/logs'])))
  f.finish(first)
  await result
})

test('the main checkout gets no extra writable folders', async () => {
  const f = fixture()
  await f.launch()
  const result = f.step()
  const first = await f.running()
  assert.equal(first.cwd, '/repo')
  assert.ok(first.argv.includes('sandbox_workspace_write.writable_roots=[]'))
  f.finish(first)
  await result
})
