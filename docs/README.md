# aldan docs

## Configure delegation

When Claude Code spawns a subagent, `aldan` can route it to Codex automatically. You keep using Claude Code's ordinary subagents, background tasks, `SendMessage`, and `TaskStop`—the main conversation stays in Claude.

Ask Claude or Codex to update the global rules in plain language:

> Update my Aldan settings to delegate only Explore searches when less than 15% of my Claude quota remains.

Or edit `~/.aldan/config.json` directly:

```json
{
  "delegate": {
    "threshold": 15,
    "prompt": "Only delegate Explore tasks that search the codebase."
  }
}
```

| Field | Meaning |
| --- | --- |
| `delegate.threshold` | Integer from `0` to `100` (default `25`). When positive, Haiku is called only if the remaining quota in either the five-hour or weekly window is strictly below this percentage. At `25%` in both windows, Claude keeps the task. Set `0` to ask Haiku for every eligible task, even without quota data. |
| `delegate.prompt` | Nonempty routing instructions for Haiku. The [default prompt](../config.example.json) favors self-contained tasks of any agent type and keeps tasks that need conversation history, custom agent instructions, or unavailable tools in Claude. Haiku can keep a task in Claude at any threshold. |

Changes apply to the next new subagent across all projects. Run `aldan --help` to see the config path and fields. Missing or invalid settings leave new tasks in Claude.

### Permissions and task lifecycle

- **Eligibility.** Forks, teams, remote agents, and native resumes stay in Claude. A worktree agent runs Codex in its worktree.
- **Sandbox and edits.** Delegated tasks can send source code to OpenAI and run commands in Codex's own sandbox without per-command Claude approvals. Workspace edits require an explicit editing task and Claude Code mode `auto`, `acceptEdits`, or `bypassPermissions`. Explore, Plan, nested agents, and plan-mode calls never receive write access.
- **Controls.** A delegated task appears in the Claude Code log as, for example, `Codex ← Explore (read-only)`. Use `SendMessage` to steer a running job and `TaskStop` to interrupt it (completed edits remain on disk). Once Codex starts a thread, follow-ups to the same agent in the same session and directory resume it without another Haiku decision.

## Installation & CLI

### Prerequisites

- Go 1.26+ with Go's bin directory (`go env GOBIN`, or `$(go env GOPATH)/bin`) on `PATH`.
- Signed-in Claude Code and Codex CLIs on `PATH` (for delegation and Codex messaging).

### What `aldan install` sets up

If `which -a aldan` lists a copy built from a local checkout (such as `~/.local/bin/aldan`), delete that copy so hooks call the installed binary.

`aldan install` configures:

- `~/.claude/skills/aldan` — Claude Code plugin (`Stop` hook for `aldan sync`, `SessionStart` and `Stop` hooks for `aldan watch`, and Codex delegation).
- `~/.claude/settings.json` — `Bash(aldan:*)` permission.
- `~/.codex/hooks.json` — `Stop` hook for `aldan sync`.
- `~/.codex/rules/aldan.rules` — allows `aldan send` outside the sandbox so it can queue messages via `codex queue`.
- `~/.codex/config.toml` — write access to `~/.aldan`. If an existing `[sandbox_workspace_write]` section omits this directory, `aldan install` stops and prints what to add.
- `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md` — instructions for searching history, sending messages, and configuring delegation.
- `~/.aldan/config.json` — created from [config.example.json](../config.example.json) if missing; preserved on reinstall.

An older install with a `codex-delegate` plugin and hooks in `settings.json` is replaced automatically. Codex may prompt you to approve the new hook after restarting.

### Verify

Open two sessions. In the first, send:

```text
I am working on the zebra project. Reply ok.
```

In the second, send:

```text
Work out 17*23, and notify the session where I worked on the zebra project with the result.
```

The first session should wake up and report the message.

### Update

```bash
go install github.com/Konstantinov-Innokentii/aldan@latest
aldan install
```

Run `aldan version` to check the installed version. Start a new Claude Code session to load the updated plugin. Your existing `~/.aldan/config.json` stays intact.

### Uninstall

```bash
aldan uninstall
```

This removes the hooks, permissions, Codex rule and sandbox entry, agent note, unmodified plugin files, the `~/.aldan` directory (including the database and config), and the `aldan` binary.

### Release

Push a version tag from `main`. The workflow runs tests and creates the GitHub release, and `go install` picks the tag up as `@latest`:

```bash
git tag v0.2.0
git push origin v0.2.0
```
