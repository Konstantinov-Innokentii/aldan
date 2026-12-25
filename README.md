# aldan

`aldan` turns Claude Code into a meta-harness for your local agents. It adds a shared session index, cross-session messaging, and subagent delegation to Codex.

**Session index.** Keeps a local SQLite copy of your Claude Code and Codex conversations. Ask any agent what you decided earlier or which session worked on a task, and it queries your history directly.

**Messaging.** Lets sessions message and wake each other up. Tell one agent to finish a task and notify another session when done—it finds the session in the index and delivers the result.

**Delegation.** Offloads eligible Claude Code subagents to Codex when your Claude quota runs low (below 25% by default). Keep using ordinary Claude Code agents, background tasks, `SendMessage`, and `TaskStop`.

## Install

> [!TIP]
> Send this page's link to Claude or Codex and ask it to install `aldan`.

Requires Go 1.26+ (with Go's bin directory on `PATH`) and signed-in Claude Code / Codex CLIs. Delegated tasks can send source code to OpenAI and edit workspace files.

```bash
go install github.com/Konstantinov-Innokentii/aldan@latest
aldan install
aldan sync
```

Restart your Claude Code and Codex sessions so hooks, the plugin, and the agent note load.

## Docs

See [docs](docs/README.md) for delegation configuration, permissions, installation details, updating, and uninstalling.
