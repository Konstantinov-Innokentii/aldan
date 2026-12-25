import { expect, mock, test } from 'claude-code/testing'
import type { On, SessionRateLimit, AgentSpawnInput } from 'claude-code'
import type { Engine } from 'claude-code/testing'

const explore = { tool: 'Agent', tool_use_id: 'call1', subagent_type: 'Explore',
  description: 'Find entry', prompt: 'Find entry point; $(unsafe)' } as const
const code = { ...explore, subagent_type: 'general-purpose', prompt: 'Fix the tests' }
const low = { kind: 'seven_day', percentUsed: 75.1, resetsAt: '2030-01-01T00:00:00Z' }

function setup($: Engine, on: On, { limits = [low] as SessionRateLimit[], mode = 'auto',
    decision = 'READ', prompt = 'Delegate self-contained tasks' } = {}) {
  const runs: AgentSpawnInput[] = []
  const choices: { system?: string, prompt: string }[] = []
  mock.clock(on, { now: 1700000000000 })
  mock.store(on)
  mock.env(on, { HOME: '/home/test' })
  const config = { prompt }
  on('fs.read', { path: '/home/test/.aldan/config.json' }, () => ({ value: JSON.stringify({ delegate: config }) }))
  on('session.usage', () => ({ value: { rateLimits: limits, startedAt: 0, context: { window: 100 } } }))
  on('state.get', { plugin: 'engine', key: 'mode' }, () => ({ value: { value: mode, version: 1 } }))
  on('model.complete', (_, e) => {
    choices.push(e)
    return { value: { isAnswered: true, text: decision, usage: { input_tokens: 1, output_tokens: 1,
      cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  on('agent.spawn', (_, e) => {
    if (e.subagentType === 'aldan:worker') runs.push(e)
    return { model: 'haiku', agentId: 'agent1' }
  })
  on('tool.run', { tool: 'Agent' }, async (_, e) => {
    await $.agent.spawn({
      tool_use_id: e.tool_use_id, subagentType: e.subagent_type ?? 'general-purpose',
      prompt: e.prompt, description: e.description, fork: false,
      parentModel: 'opus', provider: { plugin: 'engine', tier: 'core' },
      background: Boolean('run_in_background' in e && e.run_in_background), name: e.name
    })
    return { deny: 'native' }
  })
  return { runs, choices, config }
}

test('delegates named background agents without changing their lifecycle', async ($, on) => {
  const { runs } = setup($, on)
  const background = { ...explore, name: 'scout', run_in_background: true }
  await $.tool.run(background)
  expect(runs).toHaveLength(1)
  expect(runs[0]!.name).toBe('scout')
  expect(runs[0]!.background).toBe(true)
  expect(runs[0]!.prompt).toContain(explore.prompt)
})

test('Haiku sees the current limits and Codex does not', async ($, on) => {
  const limits: SessionRateLimit[] = [low, { kind: 'five_hour', percentUsed: 40 }]
  const { runs, choices } = setup($, on, { limits })
  await $.tool.run(explore)
  expect(choices[0]!.system).toContain('5-hour: 60% remaining. 7-day: 24.9% remaining, resets at 2030-01-01T00:00:00Z.')
  expect(runs[0]!.prompt).not.toContain('remaining')
  limits[0] = { ...low, percentUsed: 1 }
  await $.tool.run(explore)
  expect(choices[1]!.system).toContain('7-day: 99% remaining')
})

test('missing, expired and invalid limits are unknown', async ($, on) => {
  const { choices } = setup($, on, { limits: [{ ...low, resetsAt: '2000-01-01' }, { kind: 'five_hour', percentUsed: 101 }] })
  await $.tool.run(explore)
  expect(choices[0]!.system).toContain('5-hour: unknown. 7-day: unknown.')
})

test('a custom agent can be delegated', async ($, on) => {
  const { runs, choices } = setup($, on)
  await $.tool.run({ ...explore, subagent_type: 'my-plugin:reviewer' })
  expect(choices[0]!.prompt).toContain('my-plugin:reviewer')
  expect(runs).toHaveLength(1)
})

test('reads changes to the prompt between launches', async ($, on) => {
  const { choices, config } = setup($, on)
  await $.tool.run(explore)
  config.prompt = 'Only delegate tests'
  await $.tool.run(explore)
  expect(choices[0]!.system).not.toContain(config.prompt)
  expect(choices[1]!.system).toContain(config.prompt)
})

test('invalid config keeps tasks in Claude without calling Haiku', async ($, on) => {
  const { choices } = setup($, on, { prompt: ' ' })
  expect(await $.tool.run(explore)).toEqual({ deny: 'native' })
  expect(choices).toHaveLength(0)
})

for (const decision of ['CLAUDE', 'ambiguous']) {
  test(decision + ' keeps a matching agent in Claude', async ($, on) => {
    const { runs } = setup($, on, { decision })
    expect(await $.tool.run(explore)).toEqual({ deny: 'native' })
    expect(runs).toHaveLength(0)
  })
}

test('EDIT can run coding tasks, including the default unspecified agent', async ($, on) => {
  const { runs } = setup($, on, { decision: 'EDIT' })
  await $.tool.run({ ...code, subagent_type: undefined })
  expect(runs).toHaveLength(1)
})

test('cannot grant writes to Explore, Plan or nested agents', async ($, on) => {
  const { runs } = setup($, on, { decision: 'EDIT' })
  for (const e of [explore, { ...explore, subagent_type: 'Plan' }, { ...code, agentId: 'parent' }]) {
    expect(await $.tool.run(e)).toEqual({ deny: 'native' })
  }
  expect(runs).toHaveLength(0)
})

test('no workspace writes in plan mode', async ($, on) => {
  const { runs } = setup($, on, { decision: 'EDIT', mode: 'plan' })
  await $.tool.run(code)
  expect(runs).toHaveLength(0)
})

test('no workspace writes in the default permission mode', async ($, on) => {
  const { runs } = setup($, on, { decision: 'EDIT', mode: 'default' })
  await $.tool.run(code)
  expect(runs).toHaveLength(0)
})

test('a worktree agent can be delegated', async ($, on) => {
  const { runs } = setup($, on)
  await $.tool.run({ ...explore, isolation: 'worktree' })
  expect(runs).toHaveLength(1)
})

test('native lifecycle for remote, forked and resumed tasks', async ($, on) => {
  const { choices } = setup($, on)
  for (const extra of [{ isolation: 'remote' }, { subagent_type: 'fork' },
      { resume: '42' } ] as const) {
    expect(await $.tool.run({ ...explore, ...extra })).toEqual({ deny: 'native' })
  }
  expect(choices).toHaveLength(0)
})
