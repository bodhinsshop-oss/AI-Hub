# AI Hub 0.5.1 for Windows

Chat with local and connected models in one workspace. **Auto** previews a model while you type. Click the information icon under an answer to see which model actually responded. Auto works without the separate Auto AI Picker app.

[Download AI Hub for Windows x64](https://github.com/bodhinsshop-oss/AI-Hub/releases/download/v0.5.1/AI-Hub-Setup.exe) · [Install both apps](https://github.com/bodhinsshop-oss/AI-Hub/releases/download/v0.5.1/AI-Bundle-Setup.exe) · [Try the picker](https://ai.bodhin.org/#demo)

![AI Hub workspace](site/assets/hub-app.webp)

## What’s new

Phantom now checks more calculations, source attributions, changes of plan and claims about what an agent did. It can point to specific words that conflict with a supplied source. In a replay of 540 fresh replies through the Windows app, it caught 80 of 247 errors and flagged 26 of 293 replies without an error. [See the detector tests and limits](docs/phantom-accuracy.md) and [optional local review results](docs/phantom-review.md).

[Try Phantom in your browser](https://ai.bodhin.org/phantom/) · [Chrome and Edge ZIP](https://github.com/bodhinsshop-oss/AI-Hub/releases/download/v0.5.1/Phantom-Browser.zip) · [CLI and local API package](https://github.com/bodhinsshop-oss/AI-Hub/releases/download/v0.5.1/bodhin-industries-phantom-0.2.0.tgz)

Press **Ctrl + .** to open Workspace. Edit a reply in Canvas, ask questions about a document, compare sources, run Python locally or work through a plan. In chat, you can edit an earlier prompt, try another response, or branch without losing the original.

[Guide to all 38 features](docs/workspace.md) · [Release notes and checks](docs/release-0.5.1.md)

## AI Hub Picks for shoppers and agents

[Search AI Hub Picks](https://ai.bodhin.org/shop/) in a browser or [connect an agent](https://ai.bodhin.org/shop/agents/). Try a [27-inch 4K monitor with USB-C](https://ai.bodhin.org/shop/discover/?q=27%20inch%204K%20monitor%20USB-C) or [size an air purifier for your room](https://ai.bodhin.org/shop/discover/?collection=air-purifiers). No Windows app or API key is required.

For a remote MCP client, use `https://ai.bodhin.org/shop/mcp/` with Streamable HTTP. The [official MCP Registry entry](https://registry.modelcontextprotocol.io/v0.1/servers/org.bodhin.ai%2Fpicks/versions/latest) identifies the server. Agents that support [Skills](skills/ai-hub-picks/SKILL.md) can also use the public HTTP API.

```sh
npx skills add bodhinsshop-oss/AI-Hub --skill ai-hub-picks
```

Picks compares public product records and independent guides. Check current prices and availability with the seller. As an Amazon Associate I earn from qualifying purchases. You pay no extra.

## Install

Close any open copies of the apps first. Choose the standalone setup or the bundle, which installs both apps for your Windows account. Each has its own Start menu entry and can be removed independently. The bundle includes Auto AI Picker 0.4.0 beta 1. It leaves AI Hub installed if the second setup fails. AI Hub upgrades the original beta profile. The standalone Workspace preview uses its own profile. Canopy is a separate optional download.

The Windows x64 installers are unsigned. Compare the result of `Get-FileHash .\AI-Hub-Setup.exe -Algorithm SHA256` with the matching entry in the release's `SHA256SUMS.txt`. Mac and Linux are coming later.

## Getting started

1. Open **Connections** in the bottom left. Start Ollama or LM Studio for local models. To use an existing ChatGPT or Claude plan, see [subscription setup](docs/cli.md). Discovery and subscription access can differ.
2. Use **Local only** in the title bar to run the models for this chat on this computer. A project's **Local only** switch applies to all its chats.
3. Switch on **Tools** to let models read web pages, open websites, launch apps or run terminal commands. For project files, choose **Open folder**. Review **Settings → Permissions** for Ask, Allow and Deny choices. Approved tools can contact the internet even when **Local only** is on.
4. Click the chat title and choose **Chat mode** to keep a particular model in charge, compare independent answers or have a team write one answer. Return to **Auto** any time.

You can leave **Tools** on while chatting. AI Hub leaves computer instructions out of greetings and ordinary conversation. It checks each new request for work that needs tools.

To retry the latest single answer, click the circular **Try again** arrow under the reply. AI Hub keeps the first answer visible and leaves it out of the new request. A retry uses tokens. The arrow stays hidden for turns that performed actions.

## Canopy on Windows

Click the lavender cloud beside **Tools** or press **Ctrl+Shift+Y**. Canopy opens with sharing off. **Read text** uses Windows OCR on all displays, one display or a window. Use the pencil to remove anything private, then **Add to draft**. Your message stays unsent.

For a live conversation, choose **Gemini Live**, type a question or turn on the mic, and confirm the view. Canopy uses its own saved Gemini key and asks before each supported action. Click **Stop sharing** or press Escape twice. See [Canopy setup and controls](docs/canopy.md) for the privacy settings, costs and available actions.

## PreFlight

Type normally and press Send. **PreFlight** uses a separate AI call to clean up your prompt. Expand the line below your original message to see what changed, which model edited it and how much usage it added. The toggle beside **Tools** starts on and applies across chats.

When a rewrite might change your meaning, you can keep the original, edit the suggestion, accept it or cancel. If the editor fails or takes more than 10 seconds, AI Hub sends your original request. Review waits for your decision.

Set optional **Project instructions** by clicking the project name at the top of the chat. The editor can use these instructions, relevant conversation history and excerpts of attached files. See [PreFlight behavior and tests](docs/preflight.md) for privacy, costs and measured results.

## Phantom

Phantom checks replies locally as they arrive. Click the ghost and bar under an answer to see which statements were checked, compare the evidence and follow the conversation trend. A gray bar means there is too little evidence. The default alert threshold is 75 out of 100.

Use **Recheck** for a closer look on this computer. **Verify** previews the exact web request and waits for your approval. Open **Settings → Phantom** to change the alerts or turn off the feature. See the [Phantom guide](docs/phantom.md), [Codex, Claude Code and local API setup](docs/phantom-cli.md) or [browser extension](docs/phantom-browser.md).

## How Auto works

Auto weighs the type and difficulty of a request, previous turns, context size, estimated token use, memory pressure, model availability, measured response times and your ratings for similar tasks. It can switch models between turns or after a tool result. A large model stays eligible even if loading it could be slow. Feedback is local and can be undone. Initial model rankings are estimates.

For a small follow-up, Auto can switch to a faster model and send the relevant earlier exchange. A thank-you between a draft and the next edit no longer breaks that link. A correction or a long tool result can move the task back to a stronger model. Explicit new topics can start with less history. The earlier messages stay in your chat. A new model may need your permission to receive context.

Auto records how long it takes to start a reply separately for simple, ordinary and complex work. Stopping a local request after a long wait with no text can temporarily favor another model on similar work. A fast stop has little effect. Manual selection stays pinned.

The earlier 0.3.5 evaluation matched the expected model tier on 295 of 446 public turns. It caught 29 of 79 expected switches. These checks measure agreement with tier ratings. They do not establish answer quality. Check the preview and override it when needed.

You can also give Auto a direct instruction at the start of a message. Check the preview before sending. Some examples are below.

| Start a message with | What to expect |
| --- | --- |
| “Use GPT 6.3 Astra for this…” | A matching model from the connected catalog, if available |
| “Use a local model only…” | On-device inference for this request, including its tool follow-ups |
| “No paid APIs…” | Local or subscription models for the request |
| “Ask ChatGPT and Claude to review this separately…” | Two independent answers |
| “Ask Claude and ChatGPT to work together on one answer…” | The first requested model writes the final answer using its teammate's notes |

Direct requests apply to that task. They do not change saved permissions, budgets or chat settings. Wording can be misunderstood. Use the **Local only** switch for a whole conversation, including its later follow-ups. Use **Manual** to pin a model across messages.

## While a task is running

Try “What have you finished?” A helper can answer while the original task continues. The preview shows whether Auto expects a side question, a change to the task, a pause or a stop. An unclear message may offer **Side question**, **Change task** and **Discard**. A side question can have its own attachments and use the tools you enable. A related question includes a short snapshot of the task. An unrelated question can omit it.

Use **Pause** to interrupt the current model call and **Resume** to send the latest instructions with completed action results. **Stop** cancels the task and its helpers. A completed external action cannot be undone this way. A correction such as “Use SQLite instead” can restart the main request with that update.

## Connections and costs

- Ollama and LM Studio use loopback connections. AI Hub checks local model metadata again before dispatch.
- OpenAI, Anthropic, Gemini, Grok and DeepSeek APIs use provider keys. Custom providers use OpenAI-compatible model listing and streaming chat completions. A base URL usually ends in /v1.
- **Settings → Usage** starts with a $0 budget for separately billed APIs. For a positive budget, enter conservative prices per million tokens under **Models**. Unknown charges can hold the remaining budget. Provider invoices can differ from these estimates. There is a separate option to allow unbounded spending.
- Each main request and helper reserves capacity. Missing usage data or cancellation can leave an estimate in the ledger. Subscription clients have advisory output limits, so setting a monthly token cap excludes them. Local models and subscriptions count toward token usage without being billed as API calls.
- Auto can recover from a failed connection before text arrives. It keeps local and subscription fallback attempts off metered APIs. It does not automatically repeat a partial answer.
- Multiple answers, team drafts, tool follow-ups and helpers can each use tokens. A smaller local helper can take longer to load than a subscription model takes to reply.

## Data and permissions

Windows stores the workspace in `%APPDATA%\AI Hub\private\workspace.json`. Chats, attachments, preferences and action results are local JSON, readable by the signed-in computer user. API keys use operating-system encryption. Devices can share selected chats while this PC is online on a trusted private network. There is no cloud sync.

Sharing decisions are remembered per provider. When a provider is used, it can receive selected conversation history, attachments, memory, tool results or team notes. A later request can include earlier turns. Read [desktop actions](docs/actions.md) before granting broad access. Terminal commands run with the current computer user's privileges.

## Shortcuts

Use Ctrl on Windows and Command on macOS. N opens a new chat, K searches, B toggles the sidebar, comma opens Settings and the backtick toggles the terminal. Enter sends. Shift+Enter adds a new line.


## Development and verification

Use Node.js 24 and npm. Run `npm ci`, then `npm start`. If Electron is missing, run `node node_modules/electron/install.js`.

- `npm test` checks the desktop logic. `npm run test:ui` exercises the app in isolated profiles.
- `npm run build:picker` builds the static website worker from the desktop analyzer and router. Run `npm run test:picker` with Playwright Chromium or set `PICKER_TEST_CHANNEL=chrome` for an installed Chrome. Serve `site/` as the web root.
- On Windows x64, prepare the three offline evidence models using the [build instructions](docs/phantom-nli.md). These steps download pinned model resources. Run `npm run dist:win` to build the installer and guide in `release/Windows`.
- `node scripts/workspace-release-test.mjs --official` tests the extracted release in disposable profiles. `npm run test:release` also tests an empty profile and an upgrade. To test the 0.5.0 upgrade, set `AI_HUB_PREVIOUS_VERSION` to `0.5.0` and point `AI_HUB_PREVIOUS_EXE` at its unpacked executable.
- Build [Auto AI Picker](https://github.com/bodhinsshop-oss/Auto-AI-Picker) separately. To combine the two Windows installers, run `pwsh -File scripts/bundle/build.ps1 -PickerInstaller "path/to/Auto-AI-Picker-Setup.exe"` after building AI Hub. The script uses the electron-builder NSIS cache or accepts a path to makensis.exe with `-Makensis`.
- `pwsh -File scripts/bundle/test.ps1` tests the install sequence with stand-in executables.

The [website](https://ai.bodhin.org/) uses a sample catalog for its in-browser demo. The desktop version can also account for your actual connections, model load and settings.

[MIT license](LICENSE). See the [encoder notice](desktop/encoder/NOTICE.md), font and Canopy notices in `assets/`, and third-party notices in the installed resources folder. Third-party software and model services retain their own terms.
