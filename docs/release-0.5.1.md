# AI Hub 0.5.1 for Windows

Phantom now checks more kinds of evidence while an AI writes. It can compare a reply with a recorded command result, spot mismatched quantities, check a claim against a cited document and flag conflicts with recent instructions. On Windows it can highlight individual words in a passage that looks unsupported. Open the ghost below a reply to see what it checked.

## How well it worked

**Phantom missed both accuracy targets.** On 540 fresh replies, the default Windows warning caught 79 of 247 replies with a factual error (32.0%). It also flagged 25 of 293 replies without a factual error (8.5%). AI Hub 0.5.0 caught 30 of 247 and flagged no controls in the same test. The goals were at least 90% detection and under 5% false alarms. A low score or an empty bar can still accompany an incorrect answer.

The 540 included 300 real local model outputs on newly written prompts and 240 independently written challenges. On the 300 model replies alone, Windows caught 29 of 127 errors and warned on 17 of 173 controls. AI reviewers checked the labels against provided evidence. The sample does not represent every model or subject.

| Interface | Errors caught | False alarms |
| --- | ---: | ---: |
| Windows, all models available | 79/247 | 25/293 |
| CLI or API with structured input | 50/247 | 6/293 |
| Browser with visible prompt and reply history | 8/247 | 3/293 |
| Browser with supplied source text pasted into the prompt | 10/247 | 3/293 |

The browser cannot inspect private tool logs or hidden attachment contents. The CLI and browser use the lighter checks. The browser figures simulate the text available after page extraction. [Read the evaluation](https://github.com/bodhinsshop-oss/AI-Hub/blob/v0.5.1/docs/phantom-accuracy.md) for exact counts, the public benchmark, repeat tests and limitations.

## Downloads

| File | Use |
| --- | --- |
| [AI-Hub-Setup.exe](https://github.com/bodhinsshop-oss/AI-Hub/releases/download/v0.5.1/AI-Hub-Setup.exe) | AI Hub with Phantom and its offline models for Windows x64. |
| [AI-Bundle-Setup.exe](https://github.com/bodhinsshop-oss/AI-Hub/releases/download/v0.5.1/AI-Bundle-Setup.exe) | AI Hub with the optional standalone Auto AI Picker 0.4.0 beta 1. |
| [Phantom-Browser.zip](https://github.com/bodhinsshop-oss/AI-Hub/releases/download/v0.5.1/Phantom-Browser.zip) | Version 0.2.0 for Chrome and Edge. Extract and [load unpacked](https://github.com/bodhinsshop-oss/AI-Hub/blob/v0.5.1/docs/phantom-browser.md). |
| [bodhin-industries-phantom-0.2.0.tgz](https://github.com/bodhinsshop-oss/AI-Hub/releases/download/v0.5.1/bodhin-industries-phantom-0.2.0.tgz) | [Codex, Claude Code and local API tools](https://github.com/bodhinsshop-oss/AI-Hub/blob/v0.5.1/docs/phantom-cli.md), for Node.js 22 or later. |
| AI-Hub-Guide.html | Offline app guide. |
| Phantom-Accuracy.json | Counts, intervals, thresholds, input hashes and individual scores. |
| SHA256SUMS.txt | SHA-256 checksums of the six downloads. |

Close AI Hub before upgrading. The installer is unsigned and Windows may display a warning. To check the downloaded file, compare the result of `Get-FileHash .\AI-Hub-Setup.exe -Algorithm SHA256` with the corresponding line in `SHA256SUMS.txt`.

Phantom runs its ordinary checks locally. **Recheck** can use a local model you choose. **Verify** previews the request and waits for confirmation. The browser extension works on the current ChatGPT, Claude or Gemini conversation when you turn it on. [Read its privacy policy](https://github.com/bodhinsshop-oss/AI-Hub/blob/v0.5.1/docs/phantom-privacy.md).

## Checks before release

We verified installer extraction, the first launch and an upgrade from 0.5.0 in disposable profiles. The packaged UI tests covered streaming, one warning per reply, highlights, history, recheck, cancellation of the web preview, settings and restart. The CLI tests exercised a failed command and a successful retry, stream preservation and authenticated local API requests. Browser checks ran against local ChatGPT, Claude and Gemini page fixtures in Chromium and Edge. Live sites can change independently.
