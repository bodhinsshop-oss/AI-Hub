# PreFlight in AI Hub 0.3.0

PreFlight edits the wording of a request before the answering model sees it. It keeps the original in the chat. Click **PreFlight rewrite** below your message to inspect or copy the version used for the answer.

| Stage | Example from a live Windows run |
| --- | --- |
| Typed | write a short email to alex asking if we can meet friday dont mention pricing |
| Edited by Qwen3 VL 4B Instruct | Write a short email to Alex asking if we can meet Friday. Do not mention pricing. |
| Answered by Llama 3.2 3B | The draft asked Alex about Friday and left out pricing. |


## When you see a review

The editor flags uncertainty. AI Hub also compares wording and order, exact text, quantities, conditions, identifiers and punctuation. Changed requests that can trigger computer actions always go to review. The check can miss subtle changes and can flag harmless paraphrases.

Choose **Send original** to discard the suggestion. You can also edit the proposed text, send it as written or press Escape to cancel the answer. Canceling cannot undo the editor call that already happened. For a prompt you need passed through exactly, turn PreFlight off before sending. Greetings, control commands, simple calculations, steering updates and explicit verbatim requests bypass editing.

A timeout, bad response or lack of an eligible editor sends the original. The ten-second deadline covers the model call. It never auto-accepts a suggestion while you review it. The existing answer route still has to pass its own availability, sharing and usage checks.

## What the editor receives

- The current request, project instructions, and up to three relevant pairs of prior messages. Each older message is clipped to about 1,200 characters. A related side question can include a short snapshot of the active job.
- Excerpts from the attached text or code, normally sharing about 6,000 characters. The answering model receives the original attachments. Project instructions come from the field in Project settings. PreFlight does not scan the project folder.
- The editor gets a separate call without computer tools. The original message sets the route and tool permissions. Compare and Team share one edit. A stricter privacy request introduced in review cannot send the edited prompt to an incompatible answer model.

AI Hub can use local models or an already authorized provider selected for the answer. The editor and answering model can be the same model in separate calls. The editor respects Local only, provider access, model exclusions, explicit routing and usage limits. It checks that the planned answer still fits before reserving the extra call. The usage total includes the editor even when you keep the original. The route preview estimates the answering stage only.

Selection uses AI Hub's structured task ranking, available context and memory, pricing and recent performance. A small adjustment applies to the two local model builds measured below. Failed and slow editors have a temporary penalty that decays over time. Editor calls are excluded from the normal answer performance history.

## Prompting choices

The instructions separate the request from contextual material, show short examples and ask for direct phrasing. The editor can separate steps and preserve existing limits. It must leave missing details open. This applies the guidance on specifying tasks and showing examples in [Google's prompting guide](https://aistudio.google.com/docs/prompting-strategies) and [Anthropic's prompting guidance](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices).

Ollama uses a JSON schema and temperature zero for rewriting. The app checks the result from every provider before use. [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)

## Windows verification on December 29, 2026

On 12 synthetic requests per editor, I checked each automatic rewrite against the original. Qwen preserved a Spanish request, a case-sensitive quote and a file path. Llama dropped a condition about running commands and omitted a request for no introduction. Both omissions went to review.

| Local editor | Automatic | Sent to review | Median time after first call |
| --- | ---: | ---: | ---: |
| Qwen3 VL 4B Instruct | 9 | 3 | 823 ms |
| Llama 3.2 3B | 4 | 8 | 396 ms |

The first calls took 9.81 and 9.21 seconds respectively. These are small calibration samples from one PC. An exploratory Qwen3 8B run hit repeated 15-second timeouts, so it has no calibration score. The shipping timeout is 10 seconds.

**Answer quality.** The first eight pairs at normal sampling scored 7/8 for originals and 6/8 with PreFlight. One pair received identical input and still gave different answers. The controlled comparison used 16 pairs, temperature zero, fresh sessions, the same Qwen 4B answering model and alternating order. Each side passed 11/16 checks. Nine requests were automatically rewritten and seven used the original at review. The median extra editor time was 639 ms. The tests show clearer wording in specific cases but no overall accuracy gain. [OpenAI evaluation guidance](https://developers.openai.com/api/docs/guides/evaluation-best-practices)

The Windows build passed the automated suite, including 19 PreFlight tests, and the Electron checks. The packaged app ran the two-model example above in a separate profile. Qwen took 563 ms for that edit. Cloud providers were simulated for PreFlight tests. This build was verified on Windows only.

## Replay

- `npm test` runs the offline suite. `npm run test:ui` builds the UI and uses isolated Electron profiles with loopback providers.
- `npm run test:preflight` uses a local Qwen editor and answer model. Add `-- --two` to use Llama 3.2 3B for the answer with both editors available.
- `npm run bench:preflight` runs the synthetic Ollama checks. It needs `qwen3-vl:4b-instruct` and `llama3.2:3b`. It does not download models. Results go in `.test-artifacts/preflight/`. Review the text pairs alongside the counts.
- `node scripts/preflight-smoke.mjs --exe="path/to/AI Hub.exe" --live --two` checks the packaged app in an isolated profile.

The implementation lives in [preflight.mjs](../desktop/preflight.mjs) and [engine.mjs](../desktop/engine.mjs). The [tests](../tests/preflight.test.mjs) include cancellation races, late output, steering, consent, budget protection and attachment handling.
