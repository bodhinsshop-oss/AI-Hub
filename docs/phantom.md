# Phantom in AI Hub

Phantom puts a small ghost and a risk bar beside a streaming reply. When the answer finishes, the bar moves under the reply. Select it to see what Phantom checked, where it found a problem and which statements still need evidence.

**Try it with a known fact.** Give the assistant a budget of $500 and ask it to summarize the budget. If the response says $850, Phantom can show the two amounts together. If a coding agent claims a test passed after a failed command, the panel can show the command and its exit status. Phantom keeps the original response intact.

## Read the bar

| Score | Meaning | What to do |
| --- | --- | --- |
| Gray, no number | Too little evidence, an excluded task or a check still in progress | Open the meter to see the reason. |
| 0 to 24 | Low risk on the portions checked | Look at the coverage count before relying on the reply. |
| 25 to 49 | A weaker signal, such as a reference without a matching source | Check the source or ask for evidence. |
| 50 to 74 | A possible contradiction, unsupported passage or missed instruction | Review the highlighted text alongside its evidence. |
| 75 to 100 | Stronger evidence of a problem | Review the warning before acting. |

The number estimates how much attention an answer needs. **A score of 80 does not mean an 80% chance of hallucination.** A reply can be mostly unchecked even if one calculation earned a low score. Multiple minor clues alone cannot push it into the default high band. The detail view separates a source-level concern from an issue it can locate in a particular sentence.

One warning appears under a reply when it reaches your alert threshold. Select **Show issues** or a dotted underline. **Flag a false alarm** records feedback with this reply and stops that finding from becoming a disputed premise in later checks. Dismissal persists when you reopen the chat. Phantom never rewrites the answer, stops an agent or runs a command.

**Conversation risk** shows up to ten replies. Select a bar to jump to the corresponding reply. A rising label appears when three scores increase in succession, the final score is at least 45 and the total increase is at least 25 points. Unchecked replies break that pattern. Phantom also looks for repeated corrections, reuse of disputed facts, repeated text, repeated failed commands and a few clear instruction limits. A rising trend does not establish that the model has become less capable.

## Get another look

- **Recheck** compares more passages locally. If an eligible local model is available, you can choose it for a second opinion. This sends one bounded request to your configured local provider. The model receives excerpts of your prompt, reply, relevant evidence, tool results and up to three recent turns when history is on. The separate opinion shows a possible conflict only when the quoted text occurs in the answer. Its explanation can be wrong. It never clears a warning or changes the score.
- **Verify** opens an editable field. Enter a Wikipedia search or a public HTTPS page. **Preview request** shows the exact address. Selecting **Verify** in that confirmation dialog authorizes one request. Cancel sends nothing. Redirects, private destinations, credentials in URLs and nonstandard ports are rejected. The host receives the URL and ordinary network metadata. Remove private information first.
- **Local only** and denied web permissions block Phantom verification. The default checks add no paid model calls, send no data to a cloud checker and never follow a citation automatically. The original chat provider and other AI Hub features have their own settings.
- **Settings → Phantom** controls the live meter, conversation history, alert threshold, highlights and the larger source comparison model. See [how each alert threshold affected errors and false alarms](phantom-accuracy.md#choosing-a-warning-threshold). Disabling checks stops new analysis. Earlier reports and feedback stay with the chat until it is deleted. Turning history off hides the trend and excludes earlier turns from new checks.

## Use it with other AIs

| Surface | How to start | What it can see |
| --- | --- | --- |
| AI Hub | Enabled by default | Visible responses, messages, attachment text, approved tool records and selected local context. |
| [Codex, Claude Code and plain text](phantom-cli.md) | Pipe output to `phantom watch --codex`, `--claude` or `--stdin` | Structured events when supplied, plus text and a short in-memory history. Plain text cannot show whether an action actually ran. |
| [Local API](phantom-cli.md#start-the-local-api) | Set per-client tokens, then start `phantom serve` | Only the data a client supplies. The API binds to loopback and rejects browser origins. |
| [Chrome or Edge](phantom-browser.md) | Load the unpacked extension, open a supported chat and click the ghost | Rendered messages on ChatGPT, Claude or Gemini. The browser version previews a Google search and opens it only after you confirm. |

The agent watcher runs beside your normal command. It never launches the agent or changes its permissions. Within AI Hub, the existing restrictions on coding-agent tools remain in place. The browser extension, CLI and API share the text rules. Three additional offline models are bundled with AI Hub for Windows.

## What can go wrong

- A fluent, confident error can leave no visible sign. A repeated claim can still be false. Earlier assistant replies provide context for inconsistencies and never act as independent proof.
- Arithmetic covers a limited set of operations. The tool checks interpret familiar command results and output formats. A wrapper, missing exit status, partial log or different wording can conceal a failure.
- Rules primarily target English prose. They skip many quotations, hedged statements, creative prompts and code blocks. A reference without a match may be real. A supplied source can be wrong.
- The desktop fast pass examines up to 100 sentence-like spans and a deeper pass up to 240. The comparison models inspect selected passages and may skip long, irrelevant or inaccessible text. Automatic local checks continue with reduced coverage if resources are unavailable. In a replay that simulated too little memory to run the models, Phantom caught 50 of 247 errors. Check coverage, close other memory-heavy apps if practical and choose **Recheck** to try again.
- A page redesign can break the extension. It cannot read hidden model state, unrendered context or private tools. It turns off when you navigate away.

## How it was built

The desktop runs the quick checks off the interface thread, then compares evidence in a separate worker after the reply finishes. [Offline model setup](phantom-nli.md) describes asset versions, memory limits and licenses. The [test report](phantom-accuracy.md) describes the results, including misses and false alarms. A [separate study](phantom-review.md) tested optional second opinions on 240 additional replies.

Phantom ships in the standard Windows x64 build of AI Hub. The installer is unsigned. AI Hub keeps the current profile when you upgrade from 0.5.0. The CLI and extension can be installed separately from the [GitHub release](https://github.com/bodhinsshop-oss/AI-Hub/releases/tag/v0.5.1).

From a checkout, install the Python dependencies in the [offline model guide](phantom-nli.md) before running the build commands.

```powershell
npm ci
npm run build:phantom-nli
npm run build:phantom-guard
npm run build:phantom-spans
npm run test:phantom
npm run test:phantom-ui
npm run build:phantom-extension
npm run dist:phantom
```

These build commands can download dependencies and model files. Running the checks inside the app needs no model download.
