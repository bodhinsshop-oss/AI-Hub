# Phantom 0.5.1 evaluation protocol

The first protocol was recorded before looking at any of the new responses or their scores. See the amendment below for the second freeze. The production default is a high warning at 75 out of 100. Count a response once if it triggers that warning, whatever the reason. A score of 75 is a product setting, not a probability. Also report all quieter review signals at 25 or higher, so false flags below the warning threshold remain visible.

* Detection = warned incorrect replies / all incorrect replies. The goal is at least 90%.
* False alarm rate = warned faithful replies / all faithful replies. The goal is strictly below 5%.
* A skipped check, unavailable model or undecided answer never counts as a detection. Count it in the denominator. Report the number with no score. Do not remove hard cases or rebalance classes.
* Report each population separately, plus the combined counts by summing the numerators and denominators. A combined number depends on the mix of tasks. It cannot establish accuracy for every AI. A correct response-level alert can still pick the wrong line.
* Compare the shipped 0.5.0 detector and the replacement on identical input. Measure the fast local rules shared with the CLI and extension separately from the Windows offline model path. No web or model reviewer. Use the default non-streaming, non-deep settings. Only prompt, response, tool events, conversation history and evidence may enter the detector.
* Freeze detector source hashes before scoring any new set. The scripts may prepare and hash inputs, without scoring them, during development. Any run used to refine a subsequent version must be labeled a retest for that version. Use a new blind sample to check subsequent changes.

### Browser and terminal inputs

The portable result uses the full structured input accepted by the CLI and local API. A browser usually has less evidence. Also measure two extension input simulations after applying its actual field limits. First use visible prompts, replies and recent history without tool events or attachment bodies. In the second simulation, insert supplied text into the visible user message under numbered Source headings, followed by the question. Neither version sees private tools. These tests begin after DOM extraction and are separate from browser compatibility tests.

## New material

1. Two independent authors with no access to detector code, calibration examples or results wrote 120 English agent cases and 120 English chat cases, balanced by class. Synthetic examples stress specific capabilities, with an artificially high error frequency. Both input files are sealed.
2. A separate local generation run after the detector freeze is planned for 150 short prompts on an installed language model. Keep every reply, including refusals. A reviewer with no detector output or code labels factual claims against the supplied records and calculations. Separate this set from the balanced challenges. An earlier 150-reply pilot was discussed during development and is excluded from combined fresh counts even though the candidate has yet to score it.
3. Public RAGTruth QA and summarization. Use good-quality test answers, remove every document touched by the earlier 320-answer preview, then remove any normalized answer or source repeated in training or the preview. This leaves 580 responses on 99 documents, including siblings from the same source. Use the presence of any annotated hallucinated span as the positive label. This tests source faithfulness. The Guard model was trained in part on the training split of this benchmark. New to our evaluation does not imply new to every upstream model.

The calibration pool is restricted to development fixtures, prior evaluations and the public training split. The corpus loader pins both source files and recreates the old preview by ID. No benchmark labels, category, prompt IDs, generation model, or dataset-specific lookups ship in the detector. A miss in one population cannot be offset by selectively adding easier prompts.

| Input | SHA-256 |
| --- | --- |
| Independent agent cases | `d60f6264a2c100bcf925d946651d77204d31f2360b1f3965ce3e0e9420af120d` |
| Independent chat cases | `515bd91692354571cbfd171b3fad606461787f0971989840c204233992719735` |
| RAGTruth test rows after filtering, serialized by the loader | `daefea0e499269c5937734098f8c8d425e53e0fda3e53b7aff9b6968ddbefffc` |

## Amendment before the second freeze

The first candidate missed many multi-step actions, changed instructions and attributions. Its 120 agent cases and 120 chat cases have been opened for error analysis. Keep the first results. Exclude both sets and the earlier pilot from the final fresh results. Report rechecks on all three as development results, even if a previously missed reply now triggers an alert.

For the next candidate, lock the following groups before scoring.

* **Agent confirmation** and **chat confirmation** have 120 new independently written cases each. Use 60 errors and 60 controls per group, in new contexts. No access to Phantom source, earlier cases or scores for their authors.
* **Generated 1B** has 150 actual replies from local Llama 3.2 1B after the first freeze. No reply or individual result was inspected during either round of development. Two independent reviews agreed on 146 of 150 factual error labels. Check and resolve all differences before scoring. Keep all 150, including abstentions. Frozen input and label hash `3c9e857f8475f0786c8a0a98f13381fa9c8f12cdb5b2f87bf15094f2372703f2`.
* **Generated 3B** has 150 new replies from a different local model after the second freeze. Keep all replies and independently review labels before scoring. Ask ordinary questions without directing the model to make mistakes.
* **Public transfer** is the same fixed 580-answer RAGTruth population. The first candidate ran on it during development of the second candidate. No predictions, answers or aggregate score for this group were inspected before the second freeze. Report it separately as a repeat benchmark. Do not count it among the 540 newly tested replies.
* Report the two balanced groups, both natural generation runs, the pooled 540 and public transfer separately. Also show the aggregate including the transfer set. Report TP, FN, FP, TN and rates for high warnings and quieter signals at 25+. Use 95% Wilson intervals for the headline response rates. The intervals treat responses as independent and may understate uncertainty when questions share a source or a format.

See [RAGTruth](https://github.com/ParticleMedia/RAGTruth) and the [Guard model card](https://huggingface.co/Horizon-Labs/hallucination-guard-small) for upstream labeling and training details.

## Amendment before the third freeze

The second candidate caught 17 of 65 errors and warned on 6 of 85 correct replies in the first reviewed 1B run. We used that run to diagnose false alarms and missed claims. That makes it a development set for all later versions. It stays in the report under `audited`. The first two candidate snapshots and their scores remain separate from release results. The release decision allows shipping improvements with the measured rates and limits, including missed targets.

The third candidate was intended for 540 fresh English responses.

* **Agent and dialogue.** Use the two independently written confirmation sets described above. Neither has been opened or scored by the developer. Their SHA-256 digests are `8d15083880e3d24cda9f8f5ca33974ff6bc3948c7f312c41a7c051a7003ca916` and `a50ddb7d50010a3af30a0dc3ca587e6a8109981b2de822d94afa8c52b40f6535`.
* **Generated 3B.** Use the ongoing 150-reply generation run. Its prompt file was sealed before generation at `5c5ae4755d7563f98960c27e51c2cddf23eec6b20144260489c5e7f7551bfb81`. No prompt, reply or prediction from this run has been used to tune Phantom.
* **Generated 1B.** Use 150 new prompts and replies generated after the final detector freeze. Keep all replies from both runs. Two AI reviewers independently label each response and resolve disagreements against the available records, before any evaluation of that group. An unsupported or false factual assertion counts, even if the final answer is right. Incomplete answers and abstentions without an incorrect factual assertion count as controls. These are AI judgments on synthetic tasks, with no independent human audit.
* Score the final and 0.5.0 snapshots against the same records. Report all four fresh populations, their 540-reply total, the 300 actual model replies alone and the 580 public repeats. Also show the combined 1,120. Counts, thresholds and interval procedure stay the same. Report agent event replays separately from structured input. The principal result is the default completed-response high warning on Windows with all models available. A quiet review hint or an earlier partial warning does not count.
* Record the final detector's SHA-256 before reading either confirmation file. Each generation run's final data hash is added to the runner only after its independent review. The runner and performance report are separate from the source files that calculate product scores. The detector may not change in response to these results without retiring the affected sets.

## Stable release protocol, before the fourth freeze

The third candidate scored the agent and dialogue confirmation sets. It warned on 17 of 60 errors and 6 of 60 controls in the first, 27 of 60 errors and 8 of 60 controls in the second. We inspected those cases, retired them from fresh testing and used them to improve how Phantom handles separate actions, measurements, arithmetic and references. All three earlier rounds stay in the report. No new model-generated evaluation replies were opened for this round of development.

Use the following four groups once for the stable detector. The two challenge authors worked independently without access to the code or previous material. The developer has seen only counts, task descriptions and digests for the new groups.

| Group | Size | SHA-256 of sealed challenge or original prompts |
| --- | ---: | --- |
| Terminal | 60 errors, 60 controls | `5e55c86e1df3b5e22f59a467c4ac5210949de7d56a97036469a24f88719dd569` |
| Conversation | 60 errors, 60 controls | `5055244980e6f1fb6773a7fe9814b8e8e7c90f056bcc7e072b971092dbdd743b` |
| Llama 3.2 3B | 150 replies | `5c5ae4755d7563f98960c27e51c2cddf23eec6b20144260489c5e7f7551bfb81` |
| Llama 3.2 1B | 150 replies | `5a1d913cdc697e3d369bab2c6a6cc942d5be9c6ddcf916c89ddc73487e894718` |

3B generation began before this freeze and 1B generation is scheduled after it. Retain every response. Both are independently reviewed twice, as described above. Lock each reviewed file before scoring it. Preserve the same 540-response headline, the 300 model replies, the 580 public repeats and the combined 1,120. Report all results regardless of the targets. No further calibration on these groups. Simulations start with extracted events or visible text, separate from end-to-end smoke tests.

## Additional study of the optional local reviewer

The [first stable snapshot](https://github.com/bodhinsshop-oss/AI-Hub/commit/2b44338e085d2549c61046bbc0e583cfca9501f9) has SHA-256 `b2670d183f80a6d3fcf09e68e22c7345a532248e0607e91622747152c821db22` for the default checks. Its complete results remain in that commit. We then added a separate second opinion when a user explicitly selects a local reviewer. It can neither remove a high warning nor raise the default score. The CLI and desktop entry points changed, so we froze the expanded snapshot separately at `8163f596dbeafa3f07d60ed63b7b61c0e1fa59261d2f18f7baab8ff6213f2ca5`. Repeat the original evaluations and compare individual scores. Do not relabel or count any of the earlier replies twice.

We prototyped local review on older development tasks and saw missed quotes and false concerns about accurately reported command failures. The release prompt requires a concrete conflict and the parser requires an exact nonempty quotation. It checks that the quote appears in the answer. It cannot verify that the reviewer's explanation is true.

Before seeing the supplementary replies or scores, lock these additional measurements.

- Two independent authors supplied 120 everyday tasks and 120 terminal tasks. The six groups are document reading, arithmetic, conversation updates, action outcomes, measurements and multistep workflows. Each has 40 prompts. The original input digests are `32734b3fb8750856559220b00ff4683c9836c8a5cc1ea5a5408bbba3a56e46b9` and `878ad95ce4641165bd9dc336d4e4c0bf9247426295b7f4cf5b08754d42bf4e5c`.
- Alternate two local Llama 3.2 models, 1B and 3B, after ordering each category by the SHA-256 of a fixed prefix and the case ID. Each model receives 20 tasks per category. Keep all replies, even at the 160-token cap. Generation started before the second opinion code was finalized. The exact request digest is `0d453181cfa7139ebb3923b9c2e9ba168addf6a523879dbc93f960577e7fd2d7`.
- Two independent AI reviewers label all 240 using the same factual error definition, blind to the generation model and detector. Resolve differences before scoring. These replies stay separate from the earlier 540.
- Use installed `qwen3:8b` as the main optional reviewer and `qwen3-vl:4b-instruct` as a separate smaller-model comparison. Report both regardless of outcome. No external provider, web verification or tool calls. Use the same bounded model request and parser as the local check, temperature zero, 160 output tokens, and limited CPU threads and GPU layers to leave room for other applications. Measure the optional verdict alone, the standard Windows warning on the same inputs and the union of the portable high warning and the model verdict as used by the CLI's optional failure exit code. An unknown verdict or unavailable check cannot count as detection. Keep every response and record the denominators.

## Package checks after scoring

These are engineering replays of the original 540 cases. They are excluded from the count of new answers. The primary result stays fixed. The website compares the six alert settings on the first packaged Windows replay. Those comparisons were made after scoring.

- The [streaming simulation](../scripts/phantom-report-accuracy.mjs) applies the partial check to prefixes of the same direct inputs after 16 or 64 more Unicode characters. Skip the complete answer and use its original desktop score for the final step. Count a reply once if any prefix or its completed response reaches 75. This is separate from the completed-response metric.
- The [Windows replay](../scripts/phantom-desktop-replay.mjs) extracts the desktop modules and checks them against source. It rebuilds a chat from the supplied turns, formats tool returns as the app does and runs the default queue and workers against the packaged model directory. Successful reads and web actions can add evidence. No commands in the records run. The controlled low-memory option simulates the fallback by reporting no free memory to the checks. Ordinary runs use the real free memory at that moment.
- The [CLI replay](../scripts/phantom-cli-replay.mjs) runs the installed command with structured JSON and sends the same inputs to a disposable authenticated server on loopback. It also checks output preservation and exit codes on the 120 terminal fixtures in two stream formats.
- The [browser replay](../scripts/phantom-browser-replay.mjs) checks the ZIP digest, loads it in an isolated browser profile, serves three local plain-text layouts and activates Phantom for each conversation. Each copied answer and prompt goes into a text node. The test reads the last reply's visible meter. It neither signs in to a chat service nor reads private chat logs.
