# AI Hub 0.5.1 for Windows

Phantom now checks more kinds of evidence while an AI writes. It can compare a reply with a recorded command result, spot mismatched quantities, check a claim against a cited document and flag conflicts with recent instructions. On Windows it can highlight individual words in a passage that looks unsupported. Open the ghost below a reply to see what it checked.

## How well it worked

**Phantom missed both accuracy targets.** In the planned test of 540 fresh replies, the default Windows warning caught 79 of 247 replies with a factual error (32.0%). It also flagged 25 of 293 replies without a factual error (8.5%). AI Hub 0.5.0 caught 30 of 247 and flagged no controls in the same test. The goals were at least 90% detection and under 5% false alarms. A low score or an empty bar can still accompany an incorrect answer.

We then reconstructed the same 540 conversations using the packaged Windows code. The app formats commands and adds successful file reads and web results as evidence. This changed 16 scores. On that replay, Phantom caught **80 of 247 errors (32.4%)** and warned on **26 of 293 controls (8.9%)**. The prior release caught 30 with zero false alarms in both tests. When we simulated too little memory for the offline models, 0.5.1 caught 50 errors and raised 9 false alarms.

The 540 included 300 real local model outputs on newly written prompts and 240 independently written challenges. On the 300 model replies alone, both runs caught 29 of 127 errors. They warned on 17 and 20 of 173 controls respectively. AI reviewers checked the labels against provided evidence. The sample does not represent every model or subject.

**Did it highlight the error?** We rechecked the same 540 replies. Two independent AI reviewers agreed the Windows app highlighted an actual error in **72 of 247 incorrect replies (29.1%)**. For the remaining 8 of the 80 incorrect replies that triggered a warning, no highlighted passage got two positive ratings. On the 300 model replies alone, they both identified an error in the highlighted text in **22 of 127 incorrect replies (17.3%)**. [Read the passage review and inspect the ratings](https://github.com/bodhinsshop-oss/AI-Hub/blob/main/docs/phantom-accuracy.md#did-phantom-highlight-the-error).

| Interface | Errors caught | False alarms |
| --- | ---: | ---: |
| Windows detector, direct input | 79/247 | 25/293 |
| Windows app, reconstructed conversations | 80/247 | 26/293 |
| CLI or API with structured input | 50/247 | 6/293 |
| Browser with visible prompt and reply history | 8/247 | 3/293 |
| Browser with supplied source text pasted into the prompt | 10/247 | 3/293 |

[Try all six warning settings](https://ai.bodhin.org/phantom/#results) on the reconstructed conversations. A threshold of 85 would have caught 52 of 247 errors (21.1%) and flagged 9 of 293 controls (3.1%). None of the settings met both goals. The default remains 75.

The browser cannot inspect private tool logs or hidden attachment contents. The CLI and browser use the lighter checks. The browser figures simulate the text available after page extraction. [Read the evaluation](https://github.com/bodhinsshop-oss/AI-Hub/blob/v0.5.1/docs/phantom-accuracy.md) for exact counts, the public benchmark, repeat tests and limitations.

### Optional local review

On [240 additional model replies](https://github.com/bodhinsshop-oss/AI-Hub/blob/v0.5.1/docs/phantom-review.md), the Windows detector caught 16 of 91 errors and flagged 9 of 149 controls. We tested two optional local opinions separately. Qwen3 8B caught 14 and flagged 7 controls. Qwen3 VL 4B caught 27 and flagged 5 controls. They returned “unknown” 210 and 168 times respectively. You choose whether to run a reviewer. Its opinion cannot clear a warning.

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

All 305 automated tests passed. We verified the installer contents, first launch, an upgrade from 0.5.0 and a return to 0.5.0 in disposable profiles. We separately tested installation, upgrade and removal with an isolated app name. The packaged UI tests covered streaming, one warning per reply, highlights, history, recheck, cancellation of the web preview, settings and restart. The installed CLI and authenticated local API matched all 540 expected scores. The CLI preserved all 240 synthetic Codex and Claude Code streams. The extension ZIP displayed matching scores for all 540 cases on each of three local chat layouts in Chromium and Edge. These were controlled page fixtures. Live sites can change independently.
