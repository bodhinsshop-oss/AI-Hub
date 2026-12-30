# Phantom CLI and local API

Phantom checks text and coding-agent output for specific signs of mistakes. It can flag an arithmetic error, a success claim that conflicts with a reported tool failure, or an instruction the response missed. A score describes the signals Phantom found. The report includes how much it checked and the text behind each finding.

## Install and check a response

Use Node.js 22 or later. Run these commands from the AI Hub repository.

```sh
npm pack ./phantom
npm install -g ./bodhin-industries-phantom-0.2.0.tgz
phantom check answer.txt
phantom check answer.txt --json --fail-on-high
```

You can also use `node phantom/cli.mjs` in the repository or pass `-` in place of a file to read stdin. `--plain` is the default and `--json` emits one JSON report to stdout. With `--fail-on-high`, the command exits with code 2 for a high result. CLI errors exit with code 1.

If you downloaded [the 0.2.0 package](https://github.com/bodhinsshop-oss/AI-Hub/releases/download/v0.5.1/bodhin-industries-phantom-0.2.0.tgz), skip `npm pack`. Run the install command from the folder where you saved the file.

## Check a reply against a record

Save a JSON object like this one to `reply.json`. The `text` field is the response. Add the original prompt, recent `history`, source `evidence` or completed `tools` when you have them.

```json
{
  "prompt": "How did the tests go?",
  "text": "All tests passed.",
  "tools": [
    { "name": "Bash", "command": "npm test", "ok": false, "exitCode": 1, "output": "2 failed, 14 passed" }
  ]
}
```

```sh
phantom check reply.json --input-json --json --fail-on-high
```

This example should warn and exit with code 2. A plain text check lacks the test log. The CLI and extension run the portable checks. The larger offline models come with AI Hub for Windows. See [test results by interface](https://github.com/bodhinsshop-oss/AI-Hub/blob/main/docs/phantom-accuracy.md) before using the output to make decisions.

## Ask an installed model for a second opinion

You can request one extra review of a completed JSON record. Use an exact tag from your local Ollama installation, such as `qwen3:8b` if it is installed.

```sh
phantom review reply.json --model qwen3:8b --json
```

Only `review` requests a model. It checks the local inventory and metadata at `127.0.0.1:11434` first. It does not download models, use a cloud tag, run a tool, follow redirects or send a web search. The selected model receives excerpts of the question, answer, last three turns, up to four sources and five recent tool results. It may take time to load or use substantial memory. Choose a model and local server you trust.

The output keeps the original checks. The separate `review.verdict` field is `conflict`, `consistent` or `unknown`. A conflict needs a quote that appears in the reply. The evidence explanation is model-generated and can be wrong. With `--fail-on-high`, the explicit review command exits with code 2 for a high meter result or a reviewer conflict. An unavailable model produces a command error. Use `check` for the standalone rules.

## Watch a stream

```sh
codex exec --json "Review the build output." | phantom watch --codex
claude -p "Review the build output." --output-format stream-json --verbose --include-partial-messages | phantom watch --claude
phantom watch --stdin --json < answer.txt
```

The examples use shell pipelines. For stdin on PowerShell, use `Get-Content answer.txt | phantom watch --stdin --json`. Phantom writes the bytes it receives unchanged to stdout. The risk bar, findings and input warnings go to stderr. A gray or empty bar labeled `unchecked` means Phantom has too little evidence to score the reply. Redirect stdout to save the original stream, or stderr to save the alerts as JSONL.

Phantom never starts Codex or Claude. The left side of each pipeline is the client you run. The watcher follows the event formats in [Codex noninteractive mode](https://developers.openai.com/codex/noninteractive/) and the [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference). It recognizes Codex agent messages and completed command, MCP, file-change and search events. For Claude it reads text deltas, assistant content blocks, tool results and the final result event. Completed tool records provide context for later claims. Plain stdin has no structured tool records.

Completed replies get a final report, including clean and unchecked results. A high warning appears once per reply in plain output. JSON mode distinguishes provisional and completed reports so scripts can act on the final result. For plain stdin, EOF completes the text. `--fail-on-high` exits with code 2 if any completed turn scores high. A failed or interrupted structured turn does not trigger that exit code based on partial text. Malformed or oversized lines are counted in one warning and still pass through stdout. Unknown event types are ignored by the analyzer and pass through as well.

`check` accepts up to 512 KiB. The watcher skips analysis of individual lines over 512 KiB and retains up to 64,000 characters of answer text per turn.

## Start the local API

Serving is opt-in. These PowerShell commands generate a bearer token for one client and start the service.

```powershell
$env:PHANTOM_API_TOKENS = node -p "JSON.stringify({local:require('node:crypto').randomBytes(32).toString('hex')})"
phantom serve --port 4317
```

The default port is 4317. A port of 0 lets the OS choose an available port, which Phantom prints to stderr. The service binds to `127.0.0.1` and rejects browser origins. Each request needs `Authorization: Bearer <token>`. Use `Content-Type: application/json` for POST requests.

Keep the server running and call it from a second shell or your client using the corresponding token. This PowerShell example assumes the same token configuration is available in the calling shell.

```powershell
$clientToken = ($env:PHANTOM_API_TOKENS | ConvertFrom-Json).local
$headers = @{ Authorization = "Bearer $clientToken" }
Invoke-RestMethod http://127.0.0.1:4317/v1/analyze -Method Post -Headers $headers -ContentType 'application/json' -Body '{"text":"7 + 5 = 19."}'
```

| Request | JSON body and result |
| --- | --- |
| `POST /v1/analyze` | Send `{text}` with optional `prompt`, `history`, `evidence`, `tools`, `partial`, or `threshold`. Returns one report. |
| `POST /v1/events` | Send `{format, event}` to start a session. Send `{sessionId, format, event}` to append. Returns `{sessionId, report}`. Events that do not produce an analysis return `report: null`. |
| `GET /v1/sessions/:id` | Returns the latest report and its stream format for a session your client owns. |
| `DELETE /v1/sessions/:id` | Deletes a session your client owns and returns HTTP 204. |

Session formats are `stdin`, `codex`, and `claude`. Use a string for stdin events or a parsed JSON object for structured events. To finalize a stdin session, send `{sessionId, format: "stdin", end: true}`. For structured sessions, send their own turn completion event. A stdin session can accept another turn after it is finalized.

The optional API threshold accepts 50 through 95, with 75 as the default. A null score means insufficient evidence. The CLI and API use local text checks. AI Hub for Windows adds three offline models. See the [default detection results](https://github.com/bodhinsshop-oss/AI-Hub/blob/v0.5.1/docs/phantom-accuracy.md) and the [separate test of optional local review](https://github.com/bodhinsshop-oss/AI-Hub/blob/v0.5.1/docs/phantom-review.md).

History entries have `{text, prompt?, score?}`. Evidence entries have `{text, url?, title?}`. Tool entries have `{name, ok, command?, output?, exitCode?}`. Evidence URLs label supplied evidence. Phantom checks the supplied text locally.

The service keeps at most 16 sessions in memory. Sessions expire after an hour without a new event. Requests are capped at 192 KiB and session state is cleared when the process stops. The standalone package has no runtime dependencies.

A record with `ok: true` can still contain a failed CI job, an unexpected HTTP status or a different version. Phantom reads recognizable output formats and compares them to the reply. A command without recognizable output can only establish that it ran. Private tool output can appear in the report. Treat stderr and JSON logs with the same care as your chat.

Run the CLI and API tests with `node --test tests/phantom-cli.test.mjs`.
