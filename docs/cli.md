# Subscription connections

AI Hub runs the subscription clients for model replies. With **Tools** on, a model can ask AI Hub to read the web, use the terminal, open a site or launch an app. These actions go through the same permissions as requests from local and API models. The CLI's own direct integrations stay off so they cannot bypass those choices.

## ChatGPT through Codex

Install the official Codex CLI and sign in with ChatGPT in the CLI. AI Hub checks the sign-in type before listing models or starting a reply. The picker uses the catalog bundled with the installed Codex release. Account limits and model access still apply.

Every reply starts a fresh chat-only process. AI Hub sends the selected messages over standard input, uses a temporary working directory and ignores the CLI's user configuration, rules and saved memories. It requires ChatGPT authentication and disables shell access, plugins, hooks, MCP, browsing and Codex subagents. CLI authentication stays with Codex.

When the installed client reports support, the picker requests High reasoning effort for deep work and Low for lighter tasks. Model generation can continue until the provider finishes or you stop the task.

The JSON output supplies completed answer segments, so a reply can appear at once. Codex reports usage when the turn completes, including provider overhead. The requested maximum reply length is guidance for the model. A token count from this connection cannot guarantee a hard token cap.

[Codex CLI reference](https://developers.openai.com/codex/cli/reference)

## Claude through Claude Code

Install the official native Claude Code CLI and sign into a Claude subscription. AI Hub checks that the CLI reports a Claude.ai login. The picker offers the Opus, Sonnet and Haiku aliases. Each account may grant access to a different set of models.

AI Hub starts Claude Code in restricted mode with built-in tools, hooks, artifacts, MCP and session persistence disabled. It streams text from Claude's JSON events. A live Claude subscription test needs an installed, signed-in CLI.

[Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference) · [Claude Code product terms](https://code.claude.com/docs/en/legal-and-compliance)

## Grok

Use the xAI API connection. A Grok CLI connection still needs a verified chat-only mode that prevents the CLI from running its own integrations behind AI Hub's permissions.
