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

**Delegation.** Claude Code can hand off subagents to Codex when your Claude quota runs low. The main conversation stays in Claude.
Delegation is local and conservative. Only eligible new `Agent` calls are routed: forks, teams, remote agents and native resumes stay in Claude, while a worktree agent runs Codex in its worktree. Invalid config, an unavailable routing model or an ambiguous reply keeps the task in Claude. Codex can send code to OpenAI and runs commands in its own sandbox without per-command Claude approvals.

How it works: the `aldan` plugin for Claude Code intercepts eligible `Agent` calls after Claude Code checks permissions. On each new decision it reads the `delegate` object in `~/.aldan/config.json` (defaults are in [config.example.json](config.example.json)), so config edits take effect on the next subagent.

`delegate.prompt` is a nonempty routing prompt in plain language, and the only setting. It can refer to the remaining 5-hour and 7-day Claude limits, for example "if less than 20% of my 5-hour limit remains, delegate Explore". The default delegates self-contained work of any agent type when less than 25% of either limit remains, and keeps tasks that need conversation history, custom agent instructions or unavailable tools in Claude. `aldan delegation configure` shows the prompt and asks for a new one: Enter keeps it, `/default` restores the default.

Haiku gets the prompt, the remaining limits, agent type, description and task in one short request and chooses Claude, read-only Codex or Codex with workspace edits. It is asked for every eligible task. An expired, invalid or missing limit is `unknown`. Codex never receives the limits.

Codex: the plugin starts a local `codex app-server` over stdio for each active job and passes the task and role in the agent's working directory. Workspace edits require an explicit editing task and Claude Code mode `auto`, `acceptEdits` or `bypassPermissions`. Explore, Plan, nested agents and plan-mode calls never get write access. Permissions are checked again at execution and on resume, and access can only narrow.

Claude Code owns foreground and background execution. `SendMessage` steers an active job, and Codex can send progress back. `TaskStop` interrupts the job and leaves any completed edits on disk. Once a thread exists, a follow-up to the same agent in the same session and directory resumes it without calling Haiku again. Execution failures are reported without automatically replaying the task.


The program itself is a Go CLI, installed on `PATH` as `aldan` with `go install`, with the plugin and default config embedded in the binary. Everything that runs inside Claude Code lives in one plugin, `aldan`: the `sync` and `watch` hooks and delegation. `aldan install` installs the plugin into `~/.claude/skills/aldan`, sets up the Codex hook, permissions and the agent note from `prompts.go`, and creates `~/.aldan/config.json` only when it is missing. It also removes the older `codex-delegate` plugin and the hooks that used to be in `~/.claude/settings.json`. Reinstalling updates the plugin and keeps user settings. New Claude Code sessions load the plugin. `aldan --help` lists the config path and `delegate.prompt`, and `aldan version` prints the version. `aldan uninstall` removes the integration, unmodified plugin files, the `~/.aldan` data directory (including config and database) and the binary.

A version is a `v*` tag on `main`. Pushing it runs the tests and creates the GitHub release.
