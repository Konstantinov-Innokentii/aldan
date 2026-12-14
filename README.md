# aldan

`aldan` is a tiny utility layer for your local agents.

**Index.** It keeps a searchable copy of your conversation history in SQLite: what you asked and what the agents answered.

**Messages.** Agents can send messages to each other. With the index, you can tell an agent "do X, and notify the session where I did Y when done": the agent finds that session in the index and runs `aldan send`. You can also refer to a session by its id.

**Delegation.** By default, when Claude Code has less than 25% left in either its five-hour or weekly quota, Haiku decides which subagent tasks to send to Codex. Use ordinary Claude Code agents, including background tasks, `SendMessage` and `TaskStop`.

## Install

> [!TIP]
> Send this page's link to Claude or Codex and ask it to install aldan.

Requires Go 1.26+. Delegation uses signed-in Claude Code and Codex CLIs on your PATH. Delegated tasks can send source code to OpenAI and edit workspace files.

1. Clone the repo and build the binary into a directory on `PATH`. The hooks and the note call it as `aldan`:

   ```bash
   git clone https://github.com/Konstantinov-Innokentii/aldan.git
   cd aldan
   mkdir -p ~/.local/bin
   go build -o ~/.local/bin/aldan .
   ```

2. Install the hooks, permissions and delegation plugin:

   ```bash
   aldan install
   ```

   Aldan keeps a `.bak` copy when changing an existing file.

   - `~/.claude/settings.json`: a `Stop` hook that runs `aldan sync`, a `SessionStart` and a `Stop` hook that run `aldan watch`, and the `Bash(aldan:*)` permission.
   - `~/.codex/hooks.json`: the same `Stop` hook.
   - `~/.codex/rules/aldan.rules`: a rule that lets `aldan send` run outside the sandbox, so it can hand messages to `codex queue`.
   - `~/.codex/config.toml`: write access to `~/.aldan`. If an existing `[sandbox_workspace_write]` section omits this directory, the command stops and says what to add.
   - `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md`: instructions for searching history, sending messages and configuring delegation.

   It also installs the plugin under `~/.claude/skills/codex-delegate` and creates [the default configuration](config.example.json) at `~/.aldan/config.json`. Reinstalling keeps this file.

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

A delegated task appears in the Claude Code log as, for example, `Codex ← Explore (read-only)`. Send a follow-up with `SendMessage`, or stop the task with `TaskStop`. Once Codex has started a thread, a message to the same agent can resume it in the same session and directory. See [permissions and task lifecycle](codex-delegate/README.md).

## Update

From an up-to-date checkout, rebuild the binary and run the installer again.

```bash
go build -o ~/.local/bin/aldan .
aldan install
```

Open a new Claude Code session to load the updated plugin. Your existing `~/.aldan/config.json` stays intact.

## Uninstall

```bash
aldan uninstall
```

This removes the hooks, the permission, the Codex rule and sandbox access, the note, unmodified plugin files, the entire `~/.aldan` directory (including the database and configuration), and the binary.
