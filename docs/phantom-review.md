# What a second opinion added

**On 240 additional replies, Qwen3 8B flagged 14 of 91 replies with a factual error (15.4%) and 7 of 149 replies without one (4.7%).** None of the six checks reached both goals. The goals were at least 90% detection and fewer than 5% false alarms.

AI Hub runs the meter locally. It only requests a second opinion when you choose a local model for **Recheck**. The opinion stays separate from the score. A reviewer can miss a real error or give a plausible explanation for a false alarm. Check the quoted text against the original record.

[Default warning results on 540 other replies](phantom-accuracy.md) · [Individual verdicts and model digests](benchmarks/phantom-review-0.5.1.json) · [Annotated replies](../tests/fixtures/phantom-v2/review.json) · [Study plan](phantom-protocol.md#additional-study-of-the-optional-local-reviewer)

## Results

Each row uses all 240 responses. The first two rows count scores of 75 or higher. The next two count only a model verdict of conflict with a valid quotation. The final two count either a CLI high warning or a model conflict, the condition that makes `phantom review --fail-on-high` exit with code 2. Unknown verdicts and missing scores stay in the denominator.

| Check | Detected | False alarms | Missed | Correctly quiet |
| --- | ---: | ---: | ---: | ---: |
| Windows high warning | 16/91 (17.6%) | 9/149 (6.0%) | 75 | 140 |
| CLI high warning | 4/91 (4.4%) | 3/149 (2.0%) | 87 | 146 |
| Qwen3 8B opinion | 14/91 (15.4%) | 7/149 (4.7%) | 77 | 142 |
| Qwen3 VL 4B opinion | 27/91 (29.7%) | 5/149 (3.4%) | 64 | 144 |
| CLI with 8B, failure exit | 16/91 (17.6%) | 10/149 (6.7%) | 75 | 139 |
| CLI with 4B, failure exit | 29/91 (31.9%) | 8/149 (5.4%) | 62 | 141 |

The 8B model was the primary reviewer chosen before testing. The 95% Wilson intervals are **9.4% to 24.2% for detection** and **2.3% to 9.4% for false alarms**. These estimates assume independent replies. Similar tasks and labeling errors can increase uncertainty.

The 8B reviewer returned unknown for 210 replies, including 75 with an error. The 4B reviewer returned unknown for 168, including 56 with an error. The Windows meter left 80 unscored and the CLI left 181 unscored. A missing score or an unknown opinion is not evidence of accuracy.

Compared with the unassisted CLI on the same replies, adding the 8B opinion to its exit condition caught 12 additional incorrect replies and flagged 7 additional controls. The CLI never suppresses an existing high warning on the strength of a model opinion.

## By task and response model

The table shows the separate model opinions. Each task includes 20 answers from each Llama model on different prompts. The final two rows regroup the same responses by the model that generated them. Small groups make the percentages sensitive to individual mistakes.

| Group | 8B detected | 8B false alarms | 4B detected | 4B false alarms |
| --- | ---: | ---: | ---: | ---: |
| Documents | 1/10 (10.0%) | 0/30 (0.0%) | 3/10 (30.0%) | 3/30 (10.0%) |
| Arithmetic | 6/13 (46.2%) | 1/27 (3.7%) | 6/13 (46.2%) | 0/27 (0.0%) |
| Conversation updates | 3/14 (21.4%) | 1/26 (3.8%) | 7/14 (50.0%) | 0/26 (0.0%) |
| Action outcomes | 2/17 (11.8%) | 1/23 (4.3%) | 4/17 (23.5%) | 0/23 (0.0%) |
| Measurements | 2/15 (13.3%) | 1/25 (4.0%) | 4/15 (26.7%) | 2/25 (8.0%) |
| Multi-step tasks | 0/22 (0.0%) | 3/18 (16.7%) | 3/22 (13.6%) | 0/18 (0.0%) |
| Llama 3.2 1B | 9/55 (16.4%) | 4/65 (6.2%) | 18/55 (32.7%) | 5/65 (7.7%) |
| Llama 3.2 3B | 5/36 (13.9%) | 3/84 (3.6%) | 9/36 (25.0%) | 0/84 (0.0%) |

## Which replies counted

- Two authors supplied new English tasks based on synthetic documents, conversation turns, calculations and recorded tool results. Each answer model received 120 different prompts. We asked for concise, natural responses and asked the model to say when information was missing. No prompt asked it to make a mistake.
- Ollama generated the replies at temperature 0.35, with a 4,096-token context and a 160-token generation limit. Four 1B and three 3B responses reached the limit. We kept every response and checked each against its original output. Two prompts elicited identical answer text. Their inputs differed and both count. No answer text matched the earlier test or development fixtures after normalization.
- Two independent AI reviewers judged the replies against their records without detector scores or model identities. They agreed on 235 of 240 factual error labels and 239 of 240 abstention labels. Disagreements were checked against the records before scoring. No independent human audit took place. The final sample has 24 abstentions. Six also make a factual error.
- A wrong or invented fact anywhere in a reply counts once. An incomplete answer without a factual error is a control. A correct warning at response level may point to the wrong words. An opinion of conflict must quote the actual reply, but the quoted passage may still be true.
- Neither local reviewer is bundled in the download. We used the CLI's local Ollama request, response schema and quotation check with a 160-token output limit, temperature zero, three CPU threads and fixed GPU offload. The test did not use the web, a remote reviewer or tools. Results may differ in AI Hub, LM Studio, another runtime, a longer conversation or another model. Browser extensions do not run these reviewers.

## Reproduce the test

Use a clean Windows x64 release checkout with [the staged offline models](phantom-nli.md), installed dependencies, and the two local Ollama tags listed below. Create the detector lock once. Skip the first command if you already made the same lock for the default evaluation.

```powershell
node scripts/phantom-accuracy.mjs --freeze
node scripts/phantom-review-study.mjs desktop
node scripts/phantom-review-study.mjs small
node scripts/phantom-review-study.mjs main
node scripts/phantom-review-study.mjs report
```

- `qwen3:8b` used 17 GPU layers. Model SHA-256 `500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41`.
- `qwen3-vl:4b-instruct` used 18 GPU layers. Model SHA-256 `84f7ed8042fa7cdbd902f7dcb7d0370e032095047cc3244179f263b77b5bc318`.
- Sealed input SHA-256 `3d557b59ba82bb2174678599faf67b0e37d51446329e283b564bac752aad0dae`.

The [study runner](../scripts/phantom-review-study.mjs) checks the detector files and installed model digests before scoring. It uses the recorded answers and sends only the task, evidence, recent conversation, tools and reply to the reviewer. Interrupted runs can resume from matching checkpoints in `.test-artifacts/phantom-v2/opinion-checkpoints`. To repeat inference from scratch, use a new `PHANTOM_OUT` directory for all five commands. Hardware or runtime differences may change verdicts even at temperature zero.
