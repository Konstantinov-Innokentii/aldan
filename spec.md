*For agents: this spec is the source of truth. Where it disagrees with the code, the code is wrong. Don't edit the spec unless explicitly asked.*

`aldan` is a tiny utility layer for your local agents.

**Index.** It keeps a searchable copy of your conversation history in SQLite: what you asked and what the agents answered.
The index is brain-dead, local and best-effort. It holds only what you typed and the agents' final text answers. Empty messages, reasoning, tool calls, commentary and internal agent chats are left out. Some lag, and incomplete ancestry in old sessions, are acceptable. One reader of the saved transcripts serves both live updates and backfill, so hook payloads are not captured directly. Indexed data is never deleted. The index grows only when real use demands it: no speculative infrastructure, no extra services and no guessed ancestry.

How it works: a `Stop` hook updates the index from the session transcripts after every turn. A note in `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md` tells agents that the index exists, and they query it with read-only SQL through `aldan search`.


**Messages.** Agents can send messages to each other. With the index, you can tell an agent "do X, and notify the session where I did Y when done": the agent finds that session in the index and runs `aldan send`. You can also refer to a session by its id.
Messaging is local and best-effort. A session is just its id: there are no names, no registry and no liveness, so mail to a closed session waits until the session is resumed. `send` does not check the recipient. There is no server, MCP or daemon, only the CLI, the same SQLite file as the index, and `codex queue` for Codex sessions.

How it works: `aldan send` finds the agent of the recipient in the `agent` column of the index. If the session is not in the index yet, the id format tells which agent it is: Codex ids are UUID version 7, Claude ids are UUID version 4.

Codex: `aldan send` runs `codex queue`. Codex puts the message into the session as a user message, also when the session is idle. The text names the sender's session id. The aldan inbox is not used.

Claude: `aldan send` writes the message to the aldan inbox. `aldan watch` polls the inbox of the current session. When mail arrives, the watcher prints it and exits with code 2. A `SessionStart` hook and a `Stop` hook start the watcher, both with `asyncRewake`. Exit code 2 wakes the agent, also when it is idle. After each turn, the `Stop` hook starts a new watcher. Each session has only one watcher: the database keeps the process id of the watcher for each session id, and a new watcher stops the old one.

Message schema:

```json
{
  "id": "001ac1f43d97541e3ec8d18fbfd599ea",
  "from": "81e2754b-a65c-46da-ab11-d7e689a8786c",
  "hops": 0,
  "prompt": "...",
  "meta": {},
  "created_at": "2026-11-07T18:56:33.411160000Z"
}
```

## Delegation

Claude Code launches ordinary subagents. The bundled `codex-delegate` plugin can route an eligible new `Agent` call to Codex after Claude Code checks permissions. The main conversation stays in Claude. Forks, teams, remote agents and native resumes keep their original execution path. A worktree agent runs Codex in its worktree.

The plugin reads the `delegate` object in `~/.aldan/config.json` for each new decision. [config.example.json](config.example.json) defines the defaults.

- `threshold` is an integer from 0 to 100, default 25. A positive threshold triggers a decision when the remaining percentage in either the five-hour or weekly window is strictly below it. Ignore expired or invalid readings. If neither window qualifies, keep the task in Claude without calling Haiku. Zero skips the quota check and asks Haiku for every eligible task.
- `prompt` is a nonempty string of routing instructions. The default favors self-contained work of any agent type. It keeps tasks that depend on conversation history, custom agent instructions or unavailable tools in Claude.

Haiku receives the rules, agent type, description and task in one short request. It chooses Claude, read-only Codex or Codex with workspace edits. Invalid configuration, an unavailable routing model or an ambiguous reply keeps the task in Claude. A zero threshold still respects this decision.

Codex receives the task and role in the current directory. The plugin starts a local `codex app-server` over stdio for each active job. Codex can send code to OpenAI and runs commands in its own sandbox without per-command Claude approvals. Workspace writes require an explicit editing task and Claude Code mode `auto`, `acceptEdits` or `bypassPermissions`. Explore, Plan, nested agents and plan-mode calls cannot receive write access. Recheck permissions at execution and on resume. Access can only narrow.

Claude Code owns foreground and background execution. `SendMessage` can steer an active job, and Codex can send progress back. `TaskStop` interrupts the job and leaves completed edits on disk. Once a thread exists, a follow-up to the same agent in the same session and directory can resume it without a new Haiku decision. Report execution failures without automatically replaying the task.

## Installation

The Go CLI runs as `aldan` on `PATH`. The binary embeds the plugin and default config. `aldan install` sets up hooks, permissions and the agent note from `prompts.go`, installs the plugin in `~/.claude/skills/codex-delegate` and creates the config only when missing. Reinstalling updates the plugin and preserves user settings. New Claude Code sessions load the plugin. Config edits take effect at the next routing decision.

`aldan --help` lists the config path and both fields. `aldan uninstall` removes the integration, unmodified plugin files, the data directory (including config and database) and the binary.
