# Claude Code delegation

Run `aldan install` and start a new Claude Code session. Ask Claude to use its usual agents. To change the routing policy, edit [the threshold and prompt](../README.md#configure-delegation) under `delegate` in `~/.aldan/config.json`.

With a positive `delegate.threshold`, the plugin asks Haiku to route a new agent only when the five-hour or weekly quota falls below that percentage. If neither quota is available, the task stays in Claude. With a threshold of 0, every eligible task goes to Haiku for a decision without checking quota. Haiku receives the agent type, description, task and your prompt. Invalid settings or an inconclusive answer leave the task in Claude. Forks, teams and remote agents stay in Claude. A worktree agent runs Codex in its worktree, which may also write the Git folders a commit there needs.

Codex receives the role and task in the current directory. It can read code and send it to OpenAI. It runs commands in its own sandbox without individual Claude approvals. The prompt guides Haiku. Edits require an explicit editing task and Claude Code's auto, acceptEdits or bypassPermissions mode. Explore, Plan and nested agents never get write access.

Claude Code manages background execution. The plugin runs a local `codex app-server` over standard input and output for each active job. Use `SendMessage` to update an agent and `TaskStop` to interrupt it. Edits already made remain on disk. A follow-up to the same agent in the same session and directory resumes its saved Codex thread without another Haiku decision. A resumed task cannot gain write access. Use `TaskStop` for a running job.

To test the plugin without querying a model, run `claude plugin validate .` and `npm test` from this directory.
