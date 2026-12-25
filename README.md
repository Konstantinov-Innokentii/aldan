# aldan

`aldan` is a tiny utility layer for your local agents.

**Index.** It keeps a searchable copy of your conversation history in SQLite: what you asked and what the agents answered.

**Messages.** Agents can send messages to each other. With the index, you can tell an agent "do X, and notify the session where I did Y when done": the agent finds that session in the index and runs `aldan send`. You can also refer to a session by its id.

**Delegation.** By default, when Claude Code has less than 25% left in either its five-hour or weekly quota, Haiku decides which subagent tasks to send to Codex. Use ordinary Claude Code agents, including background tasks, `SendMessage` and `TaskStop`.

## Install

> [!TIP]
> Send this page's link to Claude or Codex and ask it to install aldan.

Requires Go 1.26+. Delegation uses signed-in Claude Code and Codex CLIs on your PATH. Delegated tasks can send source code to OpenAI and edit workspace files.

1. Install the binary. The hooks and the note call it as `aldan`, so Go's bin directory (`go env GOBIN`, or `$(go env GOPATH)/bin` if that is empty) must be on `PATH`:

   ```bash
   go install github.com/Konstantinov-Innokentii/aldan@latest
   ```

   If `which -a aldan` also lists a copy built from a checkout, such as `~/.local/bin/aldan`, delete that copy.

2. Install the Claude Code plugin, the Codex hook and the permissions:

   ```bash
   aldan install
   ```

   Aldan keeps a `.bak` copy when changing an existing file.

   - `~/.claude/skills/aldan`: the Claude Code plugin. It holds a `Stop` hook that runs `aldan sync`, a `SessionStart` and a `Stop` hook that run `aldan watch`, and delegation to Codex.
   - `~/.claude/settings.json`: the `Bash(aldan:*)` permission.
   - `~/.codex/hooks.json`: a `Stop` hook that runs `aldan sync`.
   - `~/.codex/rules/aldan.rules`: a rule that lets `aldan send` run outside the sandbox, so it can hand messages to `codex queue`.
   - `~/.codex/config.toml`: write access to `~/.aldan`. If an existing `[sandbox_workspace_write]` section omits this directory, the command stops and says what to add.
   - `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md`: instructions for searching history, sending messages and configuring delegation.

   It also creates [the default configuration](config.example.json) at `~/.aldan/config.json`. Reinstalling keeps this file. An older install with a `codex-delegate` plugin and hooks in `settings.json` is replaced.

3. Build the index of past sessions:

   ```bash
   aldan sync
   ```

4. Tell the user to restart their sessions, since hooks and the note load when a session starts. Codex can ask them to approve the new hook.

5. Tell the user how to check that it works. Open two sessions. In the first, type `I am working on the zebra project. Reply ok.` In the second, type:

   ```
   Work out 17*23, and notify the session where I worked on the zebra project with the result.
   ```

   The first session should wake up and report the message.

## Configure delegation

Use Claude Code's usual subagents. You can ask Claude or Codex to change the global rules in plain language.

> Update my Aldan settings to delegate only Explore searches when less than 15% of my Claude quota remains.

Or edit `~/.aldan/config.json` yourself. The same example looks like this.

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
| `delegate.threshold` | Integer from 0 to 100. The default of 25 asks Haiku only below 25% remaining in either quota window. At exactly 25% in both windows, Claude keeps the task. Set 0 to ask Haiku every time, even with no quota data. |
| `delegate.prompt` | Instructions for Haiku. The [default prompt](config.example.json) favors self-contained tasks of any agent type. Haiku can keep a task in Claude at any threshold. |

Changes apply to the next new subagent across projects. Run `aldan --help` to find the file and fields. Missing or invalid settings leave new tasks in Claude.

A delegated task appears in the Claude Code log as, for example, `Codex ← Explore (read-only)`. Send a follow-up with `SendMessage`, or stop the task with `TaskStop`. Once Codex has started a thread, a message to the same agent can resume it in the same session and directory. See [permissions and task lifecycle](plugin/README.md).

## Update

```bash
go install github.com/Konstantinov-Innokentii/aldan@latest
aldan install
```

`aldan version` prints the installed version.

Open a new Claude Code session to load the updated plugin. Your existing `~/.aldan/config.json` stays intact.

## Uninstall

```bash
aldan uninstall
```

This removes the hooks, the permission, the Codex rule and sandbox access, the note, unmodified plugin files, the entire `~/.aldan` directory (including the database and configuration), and the binary.

## Release

Push a version tag from `main`. The workflow runs the tests and creates the GitHub release, and `go install` picks the tag up as `@latest`.

```bash
git tag v0.2.0
git push origin v0.2.0
```
