# How often Phantom caught a factual error

**AI Hub 0.5.1 missed both targets on 540 fresh English responses.** At the default high warning setting it detected 79/247 (32.0%) replies with errors. It also warned on 25/293 (8.5%) replies without an error. The goals were at least 90% detection and fewer than 5% false alarms.

AI Hub 0.5.0 warned on 30 errors and zero controls on the same input. The update caught more errors and also interrupted more correct replies. Use Phantom to decide what to inspect. A quiet answer can still be wrong.

[Download the counts and individual scores](benchmarks/phantom-0.5.1.json) · [Read the protocol and changes](phantom-protocol.md) · [Inspect the synthetic test cases](../tests/fixtures/phantom-v2/)

## What counted

Each finished reply counts once. **Detection** is the share of replies with an incorrect or fabricated fact that triggered a high warning. **False alarms** are warnings divided by all replies without an incorrect factual assertion. This differs from the share of warnings that were mistaken. Of the 104 high warnings on fresh replies, 25 were on controls.

The alert threshold was 75 out of 100. A score of 75 is a threshold for asking you to look closer. It is not a probability. A reply without a score stays in the denominator. Among 167 such replies, 71 contained an error and counted as misses. An accurate but incomplete reply or an honest abstention is a control. A wrong factual assertion in an explanation counts even with a correct conclusion.

The 95% Wilson intervals for the main result are **26.5% to 38.0% detection** and **5.8% to 12.3% false alarms**. These intervals treat responses as independent. Shared topics, repeated formats and labeling mistakes can add more uncertainty.

## Default warnings on Windows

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

The balanced challenges and the model replies have different error rates. The combined figure depends on that mix. Labels and predictions are per response, so the metric cannot establish that Phantom marked the correct sentence or that a partial streaming warning was appropriate.

## What changes with the interface

These rows use the same 540 replies, with different evidence available to the detector. The CLI and extension do not bundle the three desktop models. A browser cannot see a private tool result or an attachment that is absent from the conversation text.

| Test | Detected | False alarms | Missed | Correctly quiet | No score |
| --- | ---: | ---: | ---: | ---: | ---: |
| Windows with all models | 79/247 (32.0%) | 25/293 (8.5%) | 168 | 268 | 167 |
| Structured CLI and API | 50/247 (20.2%) | 6/293 (2.0%) | 197 | 287 | 389 |
| Browser with visible prompts | 8/247 (3.2%) | 3/293 (1.0%) | 239 | 290 | 427 |
| Browser with source text pasted | 10/247 (4.0%) | 3/293 (1.0%) | 237 | 290 | 421 |
| 0.5.0 portable rules | 30/247 (12.1%) | 0/293 (0.0%) | 217 | 293 | 427 |

The browser simulations start with extracted messages and apply the extension's field limits. The second browser run pastes the supplied source material into the prompt. Both omit hidden tools. These results exclude page extraction mistakes. The structured CLI test uses the supplied prompt, records, history and tool events. Plain text has less evidence.

### Codex and Claude Code

These tests replay the 120 fresh terminal challenges through the actual stream adapters. Codex receives command events and the final assistant text, without a separate prompt. Claude Code receives the prompt, Bash tool use and result blocks, then a final result. The commands and claims are synthetic. These are not recordings from live agent sessions.

| Test | Detected | False alarms | Missed | Correctly quiet | No score |
| --- | ---: | ---: | ---: | ---: | ---: |
| Codex JSONL | 30/60 (50.0%) | 0/60 (0.0%) | 30 | 60 | 49 |
| Claude Code stream JSON | 31/60 (51.7%) | 0/60 (0.0%) | 29 | 60 | 48 |

### Quieter review signals

The bar can flag a reply for review without interrupting you. Here any score of 25 or higher counts, including high warnings. More errors become visible, along with more false flags.

| Test | Detected | False alarms | Missed | Correctly quiet | No score |
| --- | ---: | ---: | ---: | ---: | ---: |
| Windows with all models | 138/247 (55.9%) | 75/293 (25.6%) | 109 | 218 | 167 |
| Structured CLI and API | 61/247 (24.7%) | 14/293 (4.8%) | 186 | 279 | 389 |
| Browser with visible prompts | 53/247 (21.5%) | 32/293 (10.9%) | 194 | 261 | 427 |
| Browser with source text pasted | 55/247 (22.3%) | 32/293 (10.9%) | 192 | 261 | 421 |
| 0.5.0 Windows | 80/247 (32.4%) | 50/293 (17.1%) | 167 | 243 | 323 |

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

We fixed the release scoring files before inspecting the four groups. The [runner](../scripts/phantom-accuracy.mjs) checks file hashes and input digests. It passes only the answer, prompt, history, evidence and tool observations. It never passes labels, explanations, case IDs or model names to the detector. The release snapshot is `b2670d183f80a6d3fcf09e68e22c7345a532248e0607e91622747152c821db22`. The comparison uses [AI Hub 0.5.0](https://github.com/bodhinsshop-oss/AI-Hub/tree/1dba21cfdce09fc610a8b63860cc308cd2d3e515).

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

Freezing refuses to overwrite an existing lock. To resume an interrupted evaluation, rerun only the evaluation and report commands. Output checkpoints in `.test-artifacts/phantom-v2` are checked against their input and revision. The published report is `docs/benchmarks/phantom-0.5.1.json`. Its scores array uses the column order in `columns`. CPU runtime differences can affect floating-point decisions near a threshold.

The tested browser and CLI package version is 0.2.0. The browser tests used local fixture pages in Chromium and Microsoft Edge. The packaged Windows tests used disposable profiles and a controlled local provider. No live chat account or web search was needed.
