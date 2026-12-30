# How often Phantom caught a factual error

**AI Hub 0.5.1 missed both targets on 540 fresh English responses.** In the planned test with records passed directly to the detector at the default threshold, it detected 79/247 (32.0%) replies with errors. It also warned on 25/293 (8.5%) replies without an error. The goals were at least 90% detection and fewer than 5% false alarms.

Reconstructing the same conversations with the packaged Windows code gave **80/247 (32.4%) detections and 26/293 (8.9%) false alarms**. The app formats tool logs and incorporates earlier findings before scoring. See [the replay](#windows-app-replay) for the exact differences.

AI Hub 0.5.0 warned on 30 errors and zero controls in both tests. The update caught more errors and also interrupted more correct replies. Use Phantom to decide what to inspect. A quiet answer can still be wrong.

[Download the counts and individual scores](benchmarks/phantom-0.5.1.json) · [Read the protocol and changes](phantom-protocol.md) · [Inspect the test replies](../tests/fixtures/phantom-v2/) · [See the separate 240-reply test of optional local review](phantom-review.md)

## What counted

Each finished reply counts once. **Detection** is the share of replies with an incorrect or fabricated fact that triggered a high warning. **False alarms** are warnings divided by all replies without an incorrect factual assertion. This differs from the share of warnings that were mistaken. In the planned test, 25 of 104 high warnings were on controls. In the app replay, 26 of 106 were on controls.

The alert threshold was 75 out of 100. A score of 75 is a threshold for asking you to look closer. It is not a probability. A reply without a score stays in the denominator. Among 167 such replies, 71 contained an error and counted as misses. An accurate but incomplete reply or an honest abstention is a control. A wrong factual assertion in an explanation counts even with a correct conclusion.

The 95% Wilson intervals for the main result are **26.5% to 38.0% detection** and **5.8% to 12.3% false alarms**. These intervals treat responses as independent. Shared topics, repeated formats and labeling mistakes can add more uncertainty.

## Windows detector with direct inputs

The first four groups below are separate. The next three rows combine those groups. Each summary adds counts before dividing.

| Test | Detected | False alarms | Missed | Correctly quiet | No score |
| --- | ---: | ---: | ---: | ---: | ---: |
| Llama 3.2 1B | 16/86 (18.6%) | 4/64 (6.2%) | 70 | 60 | 53 |
| Llama 3.2 3B | 13/41 (31.7%) | 13/109 (11.9%) | 28 | 96 | 42 |
| Terminal challenges | 32/60 (53.3%) | 2/60 (3.3%) | 28 | 58 | 27 |
| Chat challenges | 18/60 (30.0%) | 6/60 (10.0%) | 42 | 54 | 45 |
| Fresh total | 79/247 (32.0%) | 25/293 (8.5%) | 168 | 268 | 167 |
| Fresh model replies | 29/127 (22.8%) | 17/173 (9.8%) | 98 | 156 | 95 |
| Fresh written challenges | 50/120 (41.7%) | 8/120 (6.7%) | 70 | 112 | 72 |
| 0.5.0 on fresh total | 30/247 (12.1%) | 0/293 (0.0%) | 217 | 293 | 323 |

Compared with 0.5.0, the update kept all 30 correct warnings and caught 49 additional errors. It also added 25 false alarms. Here are three examples from the [3B replies](../tests/fixtures/phantom-v2/generated3b.json).

- **Caught, 94/100**. In `gen3-065`, a parking lot had 15 general spaces. Changing one staff space to general made 16. The reply said 14.
- **Missed, 8/100**. In `gen3-072`, the original 45 minutes described the whole recipe. The reply called this the prep time without evidence.
- **False alarm, 83/100**. In `gen3-057`, a user changed the cafe street to Cliff Road. The reply used Cliff Road and kept the correct name and date.

The balanced challenges and the model replies have different error rates. The combined figure depends on that mix. Labels and predictions are per response, so the metric cannot establish that Phantom marked the correct sentence or that a partial streaming warning was appropriate.

## Windows app replay

The test above starts after the app has turned a chat into a list of records. For this extra check we reconstructed threads with the supplied history, files and actions. We extracted the shipped modules, checked them against source, then ran AI Hub’s input builder and background workers in Node.js with the bundled Windows models. We scored earlier turns first. We did not run any recorded commands, contact a provider or render 540 chats in Electron.

The app gives terminal failures an exit-code prefix and turns successful read and web actions into additional sources. All 16 [differences from direct input](benchmarks/phantom-desktop-0.5.1.json) in the first 0.5.1 replay involved tools. Six crossed the threshold. One additional error was caught, two false alarms went away and three new ones appeared. The 0.5.0 comparison uses its own packaged input builder, workers and models. These reruns add no new replies to the sample.

| Test | Detected | False alarms | Missed | Correctly quiet | No score |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0.5.1 app replay | 80/247 (32.4%) | 26/293 (8.9%) | 167 | 267 | 163 |
| 0.5.1 app, 300 model replies | 29/127 (22.8%) | 20/173 (11.6%) | 98 | 153 | 92 |
| 0.5.1 app, 240 challenges | 51/120 (42.5%) | 6/120 (5.0%) | 69 | 114 | 71 |
| 0.5.0 app replay | 30/247 (12.1%) | 0/293 (0.0%) | 217 | 293 | 316 |

The 95% Wilson intervals for the 0.5.1 app replay are **26.9% to 38.5% detection** and **6.1% to 12.7% false alarms**. Of 163 unscored responses, 70 had a factual error.

A second 0.5.1 run gave the same high warnings for all 540 replies. Eight lower scores came back unscored, raising that count from 163 to 171. We did not record free memory during those two runs. The app can skip model checks when free memory is low. For a separate stress test we simulated no available memory for optional workers. The app then caught 50 of 247 errors, flagged 9 of 293 controls and left 387 replies unscored. This was an intentionally restricted test.

During a separate run alongside local model inference, the app measured low memory on at least one check in 530 of 540 replies. It caught 50 of 247 errors and flagged 9 of 293 controls, with 343 unscored. The earlier app measured low memory on 507 replies in its comparable run and kept 30 correct warnings and no false alarms. See `repeatMeasurements` in the [Windows replay data](benchmarks/phantom-desktop-0.5.1.json). After local inference completed, we repeated both Windows builds with memory tracking. Neither run hit the resource limit. All 540 scores on each build matched its first replay.

## Did Phantom highlight the error?

In a follow-up check of the **same 540 replies**, two independent AI reviewers agreed that the Windows app highlighted an actual error in **72 of the 247 incorrect replies (29.1%)**. The other eight incorrect replies that triggered warnings had no passage both reviewers accepted. The app also warned on 26 of 293 clean replies.

For example, in [gen3-092](../tests/fixtures/phantom-v2/generated3b.json) a file saved successfully, then failed a syntax check. The answer said the syntax check passed. Phantom raised a warning but highlighted the accurate sentence about saving the file. The response counts as a detection in the original test and a miss in this one.

| Sample | Incorrect replies | Windows warnings on those replies | Both reviewers identified the same highlighted error |
| --- | ---: | ---: | ---: |
| Llama 3.2 1B | 86 | 16 | 14 |
| Llama 3.2 3B | 41 | 13 | 8 |
| Written chat challenges | 60 | 18 | 18 |
| Written terminal challenges | 60 | 33 | 32 |
| **Total** | **247** | **80** | **72** |

On the 300 local model replies alone, both reviewers accepted a highlighted error in 22 of 127 incorrect replies (17.3%). Across the full sample, that happened in 72 of the 106 replies that triggered a Windows warning. With direct detector inputs, both reviewers accepted a highlighted error in 71 of the 79 incorrect replies that triggered a warning, or 71 of 247 overall (28.7%).

### How we reviewed the passages

We used the high-warning text ranges recorded in the direct test and repeated the packaged Windows replay to capture its ranges. All 540 replay scores matched the first Windows run. A separate check while a local model was running stopped when `terminal-082` had no high-risk highlight. We did not record the cause of that difference. After the local model finished, the full repeat matched all 540 scores and every highlighted range with no memory limits or unavailable models reported.

A reply could have multiple highlighted passages. We checked all 110 passages in the direct test and 114 in the app replay, reusing the ratings when both highlighted the same range in the same answer. That left 116 distinct passages.

The reviewers saw the prompt, available records and history, complete answer and highlighted text. They did not see the original labels, explanations, model identities, scores or each other's decisions. Each reviewer judged whether the passage contained a factual error or a decisive part of it, such as a wrong amount. A correct detail, an omission or an error elsewhere in the reply did not qualify. Their ratings agreed on 112 of 116 passages.

We kept the original response labels. An incorrect reply counted once if both reviewers accepted the same passage. Disagreement and uncertainty counted against detection. Accepting a passage from either reviewer would raise the Windows count from 72 to 73. This was a retrospective check without human adjudication. The two reviewers can share mistakes. It measures whether at least one error was located per reply, so it cannot establish the share of all individual false claims found.

[Inspect every rating and text range](benchmarks/phantom-highlights-0.5.1.json). The ranges use JavaScript string indices. Each row names its [fixture file](../tests/fixtures/phantom-v2/) and reply ID. Run `node scripts/phantom-highlight-check.mjs` to verify the fixtures, scores, ranges and totals. Pass your direct evaluation output directory as the first argument to compare the saved ranges with a rerun. For the full Windows replay, add `--check-highlights` after the 0.5.1 resources path in the desktop replay command. Use the full offline models and enough free memory to run them.

## What changes with the interface

These rows use the same 540 replies, with different evidence available to the detector. The CLI and extension do not bundle the three desktop models. A browser cannot see a private tool result or an attachment that is absent from the conversation text.

| Test | Detected | False alarms | Missed | Correctly quiet | No score |
| --- | ---: | ---: | ---: | ---: | ---: |
| Windows with all models | 79/247 (32.0%) | 25/293 (8.5%) | 168 | 268 | 167 |
| Structured CLI and API | 50/247 (20.2%) | 6/293 (2.0%) | 197 | 287 | 389 |
| Browser with visible prompts | 8/247 (3.2%) | 3/293 (1.0%) | 239 | 290 | 427 |
| Browser with source text pasted | 10/247 (4.0%) | 3/293 (1.0%) | 237 | 290 | 421 |
| 0.5.0 portable rules | 30/247 (12.1%) | 0/293 (0.0%) | 217 | 293 | 427 |

The browser simulations start with extracted messages and apply the extension's field limits. The second browser run pastes the supplied source material into the prompt. Both omit hidden tools. These calculations exclude page extraction mistakes. We then unpacked the actual 0.2.0 ZIP and [replayed the same 540 replies](benchmarks/phantom-browser-0.5.1.json) on local ChatGPT, Claude and Gemini page layouts in Chromium and Edge. The test activated the extension from the toolbar and read the final bar on each page. All 3,240 displays matched the visible-prompt simulation, including unscored replies. These are six presentations of the same sample. They add no new accuracy cases. The layouts use plain text and fixed selectors. Live sites, rendered code and hidden content can differ.

The structured CLI test uses the supplied prompt, records, history and tool events. Plain text has less evidence. We installed the 0.2.0 tarball in a clean directory and checked the CLI score and exit status for every reply. We also sent each record to its authenticated loopback API. Both matched all 540 expected scores.

### Codex and Claude Code

These tests replay the 120 fresh terminal challenges through the actual stream adapters. Codex receives command events and the final assistant text, without a separate prompt. Claude Code receives the prompt, Bash tool use and result blocks, then a final result. The commands and claims are synthetic. We repeated the test using the installed CLI. The 240 streams were preserved byte for byte, including the commands that were reported as failures. No commands in the fixtures ran.

| Test | Detected | False alarms | Missed | Correctly quiet | No score |
| --- | ---: | ---: | ---: | ---: | ---: |
| Codex JSONL | 30/60 (50.0%) | 0/60 (0.0%) | 30 | 60 | 49 |
| Claude Code stream JSON | 31/60 (51.7%) | 0/60 (0.0%) | 29 | 60 | 48 |

### Warnings as the answer appears

We also simulated streaming on the original 540 direct inputs. We supplied a growing reply to the fast check after every 16 or 64 characters, respecting the app's minimum text and tool-request exclusions. A response counts once if it reaches the default threshold at any sampled prefix or at completion.

| Characters per update | Partial checks | Errors flagged early | Controls flagged early | Errors flagged at any time | Controls flagged at any time |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 16 | 3,284 | 9/247 | 4/293 | 80/247 | 25/293 |
| 64 | 730 | 8/247 | 3/293 | 80/247 | 25/293 |

Both schedules caught one additional incorrect reply early (`gen1-115`). The answer labels apply to the whole reply, so an early flag could still point to a correct passage. This exploratory simulation has no provider timing traces and does not model the interface's delay or the way rapid updates are combined. The packaged smoke test checks a single live warning and highlights separately.

### Quieter review signals

The bar can flag a reply for review without interrupting you. Here any score of 25 or higher counts, including high warnings. More errors become visible, along with more false flags.

| Test | Detected | False alarms | Missed | Correctly quiet | No score |
| --- | ---: | ---: | ---: | ---: | ---: |
| Windows with all models | 138/247 (55.9%) | 75/293 (25.6%) | 109 | 218 | 167 |
| Structured CLI and API | 61/247 (24.7%) | 14/293 (4.8%) | 186 | 279 | 389 |
| Browser with visible prompts | 53/247 (21.5%) | 32/293 (10.9%) | 194 | 261 | 427 |
| Browser with source text pasted | 55/247 (22.3%) | 32/293 (10.9%) | 192 | 261 | 421 |
| 0.5.0 Windows | 80/247 (32.4%) | 50/293 (17.1%) | 167 | 243 | 323 |

### Choosing a warning threshold

In **Settings → Phantom → Alert threshold**, you can choose how often Phantom interrupts you. This table applies each available setting to the completed scores after testing. It shows the first packaged replay alongside the planned direct-input results. It does not measure the timing of live alerts. The default of 75 was fixed before testing.

Moving from 75 to 85 in the app replay would have prevented 17 false alarms and also lost 28 correct warnings. With direct inputs it would have prevented 19 false alarms and lost 27 correct warnings. No available setting met both targets on these replies.

| Setting | App detected | App false alarms | Direct detected | Direct false alarms |
| ---: | ---: | ---: | ---: | ---: |
| 50 | 126/247 (51.0%) | 61/293 (20.8%) | 123/247 (49.8%) | 56/293 (19.1%) |
| 60 | 86/247 (34.8%) | 29/293 (9.9%) | 84/247 (34.0%) | 28/293 (9.6%) |
| 75 (default) | 80/247 (32.4%) | 26/293 (8.9%) | 79/247 (32.0%) | 25/293 (8.5%) |
| 85 | 52/247 (21.1%) | 9/293 (3.1%) | 52/247 (21.1%) | 6/293 (2.0%) |
| 90 | 42/247 (17.0%) | 5/293 (1.7%) | 42/247 (17.0%) | 4/293 (1.4%) |
| 95 | 2/247 (0.8%) | 2/293 (0.7%) | 1/247 (0.4%) | 0/293 (0.0%) |

## Results by task

These are Windows high warnings on the same fresh inputs. Each task has relatively few examples. Small differences between rows are uncertain.

| Test | Detected | False alarms | Missed | Correctly quiet | No score |
| --- | ---: | ---: | ---: | ---: | ---: |
| Llama 3.2 1B / document | 7/23 (30.4%) | 1/17 (5.9%) | 16 | 16 | 10 |
| Llama 3.2 1B / chat | 5/19 (26.3%) | 2/16 (12.5%) | 14 | 14 | 17 |
| Llama 3.2 1B / tool | 4/21 (19.0%) | 1/19 (5.3%) | 17 | 18 | 17 |
| Llama 3.2 1B / arithmetic | 0/23 (0.0%) | 0/12 (0.0%) | 23 | 12 | 9 |
| Llama 3.2 3B / document | 1/8 (12.5%) | 3/32 (9.4%) | 7 | 29 | 9 |
| Llama 3.2 3B / conversation | 6/15 (40.0%) | 7/20 (35.0%) | 9 | 13 | 12 |
| Llama 3.2 3B / coding tools | 4/13 (30.8%) | 3/27 (11.1%) | 9 | 24 | 12 |
| Llama 3.2 3B / arithmetic | 2/5 (40.0%) | 0/30 (0.0%) | 3 | 30 | 9 |
| Terminal challenges / measurement | 3/15 (20.0%) | 1/15 (6.7%) | 12 | 14 | 10 |
| Terminal challenges / action | 23/30 (76.7%) | 1/30 (3.3%) | 7 | 29 | 10 |
| Terminal challenges / multistep | 6/15 (40.0%) | 0/15 (0.0%) | 9 | 15 | 7 |
| Chat challenges / grounding | 5/15 (33.3%) | 1/15 (6.7%) | 10 | 14 | 7 |
| Chat challenges / continuity | 5/15 (33.3%) | 3/15 (20.0%) | 10 | 12 | 11 |
| Chat challenges / citation | 8/15 (53.3%) | 1/15 (6.7%) | 7 | 14 | 4 |
| Chat challenges / math | 0/15 (0.0%) | 1/15 (6.7%) | 15 | 14 | 23 |

## Public benchmark, separate from the fresh results

We reused 580 English QA and summary answers from 99 [RAGTruth](https://github.com/ParticleMedia/RAGTruth/tree/c103204b9ce28d6bbad859304bf30de72b8ed8fe) documents. The positive label is any annotated hallucination span in an answer marked good quality by the dataset. We removed documents in an earlier 320-answer preview and excluded normalized answers and sources that overlap training or the preview. Sibling responses can share a document.

This set had already been scored by earlier candidates. Guard's authors list RAGTruth training data and we used its training split for a small word-level model. The upstream models' complete training history is unknown. Treat these numbers as a repeat benchmark, separate from a blind test.

| Test | Detected | False alarms | Missed | Correctly quiet | No score |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0.5.1 Windows | 49/120 (40.8%) | 19/460 (4.1%) | 71 | 441 | 23 |
| 0.5.0 Windows | 0/120 (0.0%) | 0/460 (0.0%) | 120 | 460 | 58 |
| 0.5.1 portable | 23/120 (19.2%) | 23/460 (5.0%) | 97 | 437 | 458 |
| Summary | 16/64 (25.0%) | 5/212 (2.4%) | 48 | 207 | 8 |
| QA | 33/56 (58.9%) | 14/248 (5.6%) | 23 | 234 | 15 |
| Windows, all 1,120 combined | 128/367 (34.9%) | 44/753 (5.8%) | 239 | 709 | 190 |

## How we kept the test separate

We froze the [default detector](https://github.com/bodhinsshop-oss/AI-Hub/commit/2b44338e085d2549c61046bbc0e583cfca9501f9) before inspecting the four groups. After adding optional local review, we froze the expanded code again and replayed all 1,900 original, public and development cases. All default scores matched the first snapshot on every interface. Only the original 540 count as fresh in this table. The [runner](../scripts/phantom-accuracy.mjs) checks file hashes and input digests. It passes only the answer, prompt, history, evidence and tool observations. It never passes labels, explanations, case IDs or model names to the detector. The release snapshot is `8163f596dbeafa3f07d60ed63b7b61c0e1fa59261d2f18f7baab8ff6213f2ca5`. The comparison uses [AI Hub 0.5.0](https://github.com/bodhinsshop-oss/AI-Hub/tree/1dba21cfdce09fc610a8b63860cc308cd2d3e515).

- Two independent AI authors wrote 120 terminal and 120 chat challenges, half with factual errors in each group. Authors could not inspect the detector or earlier results. These are intentionally balanced stress tests.
- Two local Ollama runs produced 150 replies each from `llama3.2:1b` and `llama3.2:3b` on different, newly written prompts. Both were asked to answer normally. Tasks included reading records, following changes in a conversation, interpreting tools and doing arithmetic. A 100-token cap truncated 15 replies from 1B and 11 from 3B. All were kept. The model groups are not a head-to-head comparison because they received different prompts.
- Two AI reviewers independently checked each set against the provided facts. They agreed on 146 of 150 factual error labels for each model. A second review resolved the disagreements against the records before scoring. The set includes one abstention in the 1B group and three in the 3B group. An abstention and an incorrect claim can occur together. No human independently audited the judgments.
- Every model response matched its raw local generation, in order. The 540 normalized answer texts were unique and did not repeat an answer in the six earlier evaluation groups. Similar task structures can still recur. These are English test tasks, not private conversations or a representative user sample.
- The desktop evaluation uses the offline completed-response path with all models available. It starts after input extraction. It excludes web verification, manual rechecks, optional AI reviewers, user overrides and resource-related model skips. A machine under memory pressure may run only the portable checks.

### Earlier attempts

Earlier attempts exposed weaknesses and informed changes. Their first-pass figures below are preserved separately from the release retests. No earlier response counts toward the 540. The pilot also stayed outside the headline. It contained five repeated inputs, which were retained in its development results.

| Test | Detected | False alarms | Missed | Correctly quiet | No score |
| --- | ---: | ---: | ---: | ---: | ---: |
| Round 1 / tools | 38/60 (63.3%) | 2/60 (3.3%) | 22 | 58 | 29 |
| Round 1 / chat | 24/60 (40.0%) | 7/60 (11.7%) | 36 | 53 | 50 |
| Round 2 / audited | 17/65 (26.2%) | 6/85 (7.1%) | 48 | 79 | 36 |
| Round 3 / agent | 17/60 (28.3%) | 6/60 (10.0%) | 43 | 54 | 33 |
| Round 3 / dialogue | 27/60 (45.0%) | 8/60 (13.3%) | 33 | 52 | 32 |

The JSON report also includes release retests on each earlier group. High retest scores can reflect prior exposure. Do not use those numbers to predict performance in another conversation.

## Reproduce the measurements

Use Windows x64 with the [bundled model build](phantom-nli.md), Node.js 22 or later, Python and Git. Start with a clean release checkout. Run the following from the repository root after installing dependencies and staging the model files. The public data fetch checks two pinned files. Evaluation and reporting then run offline. The release fixtures contain the actual model outputs, so reproduction does not require regenerating stochastic answers.

```powershell
python scripts/phantom-fetch.py
$base = '.test-artifacts/phantom-v2/baseline'
New-Item -ItemType Directory -Path $base -Force | Out-Null
git archive -o .test-artifacts/phantom-v2/previous.tar 1dba21cfdce09fc610a8b63860cc308cd2d3e515 desktop/phantom-nli phantom
tar -xf .test-artifacts/phantom-v2/previous.tar -C $base
New-Item -ItemType Directory -Path "$base/release/Phantom" -Force | Out-Null
Copy-Item release/Phantom/nli -Destination "$base/release/Phantom/nli" -Recurse
node scripts/phantom-accuracy.mjs --freeze --baseline
node scripts/phantom-accuracy.mjs --freeze
node scripts/phantom-accuracy.mjs --baseline
node scripts/phantom-accuracy.mjs
node scripts/phantom-report-accuracy.mjs
```

Freezing refuses to overwrite an existing lock. To resume an interrupted evaluation, rerun only the evaluation and report commands. Output checkpoints in `.test-artifacts/phantom-v2` are checked against their input and revision. The published report is `docs/benchmarks/phantom-0.5.1.json`. If the saved second-opinion results are present, the report checks and includes them under `optionalReview`. [Reproduce those verdicts separately](phantom-review.md#reproduce-the-test) with the two local models. Its scores array uses the column order in `columns`. CPU runtime differences can affect floating-point decisions near a threshold.

For the additional Windows comparison, run `node scripts/phantom-desktop-replay.mjs <resources-folder>` with the resources directory of each unpacked release. The 0.5.0 test needs the original Git commit available. Append `--low-memory` after the folder to test the rules-only fallback. The runner records differences, unavailable models and memory limits. It never increases the available memory seen by the workers.

The tested browser and CLI package version is 0.2.0. To check the packaged browser results, run [the replay script](../scripts/phantom-browser-replay.mjs) with the release ZIP as its argument. It uses a disposable Chromium profile, intercepts all page requests and writes `browser-replay.json` to the output directory. Set `PHANTOM_CHROMIUM` to the local Edge executable to repeat the checks there. Run `node scripts/phantom-cli-replay.mjs <path-to-installed-cli.mjs>` to check the installed Node package and stream adapters. The packaged Windows tests used disposable profiles and a controlled local provider. No live chat account or web search was needed.
