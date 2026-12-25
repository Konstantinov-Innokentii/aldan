import { expect, mock, test } from 'claude-code/testing'
import type { On, SessionRateLimit, AgentSpawnInput } from 'claude-code'
import type { Engine } from 'claude-code/testing'

const explore = { tool: 'Agent', tool_use_id: 'call1', subagent_type: 'Explore',
  description: 'Find entry', prompt: 'Find entry point; $(unsafe)' } as const
const code = { ...explore, subagent_type: 'general-purpose', prompt: 'Fix the tests' }
const low = { kind: 'seven_day', percentUsed: 75.1, resetsAt: '2030-01-01T00:00:00Z' }

function setup($: Engine, on: On, { limits = [low] as SessionRateLimit[], mode = 'auto',
    decision = 'READ', threshold = 25 } = {}) {
  const runs: AgentSpawnInput[] = []
  const choices: { system?: string, prompt: string }[] = []
  mock.clock(on, { now: 1700000000000 })
  mock.store(on)
  mock.env(on, { HOME: '/home/test' })
  const config = { threshold, prompt: 'Delegate self-contained tasks' }
  on('fs.read', { path: '/home/test/.aldan/config.json' }, () => ({ value: JSON.stringify({ delegate: config }) }))
  on('session.usage', () => ({ value: { rateLimits: limits, startedAt: 0, context: { window: 100 } } }))
  on('state.get', { plugin: 'engine', key: 'mode' }, () => ({ value: { value: mode, version: 1 } }))
  on('model.complete', (_, e) => {
    choices.push(e)
    return { value: { isAnswered: true, text: decision, usage: { input_tokens: 1, output_tokens: 1,
      cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  on('agent.spawn', (_, e) => {
    if (e.subagentType === 'codex-delegate:worker') runs.push(e)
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

test('exactly 25%, higher, missing, expired, invalid and unrelated readings cost no calls', async ($, on) => {
  const limits: SessionRateLimit[] = []
  const { runs, choices } = setup($, on, { limits })
  expect(await $.tool.run(explore)).toEqual({ deny: 'native' })
  limits.push({ ...low, percentUsed: 75 }, { ...low, kind: 'five_hour', percentUsed: 50 },
    { ...low, resetsAt: '2000-01-01' }, { ...low, percentUsed: 101 }, { ...low, kind: 'spend_limit' })
  expect(await $.tool.run(explore)).toEqual({ deny: 'native' })
  expect(choices).toHaveLength(0)
  expect(runs).toHaveLength(0)
})

test('five-hour limit alone suffices and a custom agent can be delegated', async ($, on) => {
  const { runs, choices } = setup($, on, { limits: [{ kind: 'five_hour', percentUsed: 84 }] })
  await $.tool.run({ ...explore, subagent_type: 'my-plugin:reviewer' })
  expect(choices[0]!.prompt).toContain('my-plugin:reviewer')
  expect(runs).toHaveLength(1)
})

test('reads changes to the prompt and threshold between launches', async ($, on) => {
  const { choices, config } = setup($, on)
  await $.tool.run(explore)
  config.prompt = 'Only delegate tests'
  await $.tool.run(explore)
  expect(choices[0]!.system).not.toContain(config.prompt)
  expect(choices[1]!.system).toContain(config.prompt)
  config.threshold = 15
  await $.tool.run(explore)
  expect(choices).toHaveLength(2)
})

test('invalid config keeps tasks in Claude without calling Haiku', async ($, on) => {
  const { choices } = setup($, on, { threshold: -1 })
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

test('zero threshold asks Haiku with full or unknown quota', async ($, on) => {
  const limits = [{ ...low, percentUsed: 0 }]
  const { choices, runs } = setup($, on, { threshold: 0, limits })
  await $.tool.run(code)
  limits.length = 0
  await $.tool.run(explore)
  expect(choices).toHaveLength(2)
  expect(runs).toHaveLength(2)
})

test('zero threshold still respects a decision to keep work in Claude', async ($, on) => {
  const { choices, runs } = setup($, on, { threshold: 0, limits: [], decision: 'CLAUDE' })
  await $.tool.run(code)
  expect(choices).toHaveLength(1)
  expect(runs).toHaveLength(0)
})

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

test('quota recovery stops routing during the same session', async ($, on) => {
  const limits = [low]
  const { choices, runs } = setup($, on, { limits })
  await $.tool.run(explore)
  limits[0] = { ...low, percentUsed: 1 }
  expect(await $.tool.run(explore)).toEqual({ deny: 'native' })
  expect(choices).toHaveLength(1)
  expect(runs).toHaveLength(1)
})

test('a custom threshold takes effect', async ($, on) => {
  const { choices } = setup($, on, { threshold: 15 })
  expect(await $.tool.run(explore)).toEqual({ deny: 'native' })
  expect(choices).toHaveLength(0)
})
