# AI Hub 0.5.0 for Windows

[Download AI Hub](https://github.com/bodhinsshop-oss/AI-Hub/releases/download/v0.5.0/AI-Hub-Setup.exe) · [AI Hub with Auto AI Picker](https://github.com/bodhinsshop-oss/AI-Hub/releases/download/v0.5.0/AI-Bundle-Setup.exe) · [All 38 additions](workspace.md)

Press **Ctrl + .** to open Workspace. The launcher groups 20 tools. You’ll find the other changes in conversations, the sidebar, and settings.

- Edit a sent message in its own branch. Switch between answers, quote a selection, pin or archive a conversation, and search by file or date.
- Open a reply in Canvas, save revisions, preview code, or export a document, spreadsheet, presentation, or PDF. Analyze CSV files in a local Python environment.
- Review attachments before sending. Use local OCR for scans, inspect extracted text and work with audio transcripts and sampled video frames.
- Choose which memories and project references a chat can use. Set up assistants, writing styles and skills. Temporary chats skip history and automatic memory.
- Review search results and sources, connect external apps or MCP tools, work with a Git folder, and manage scheduled prompts and multi-step plans.
- Use voice, the floating companion, dictation, and redacted screenshots. Share selected chats with an approved browser on a private network.

Phantom can compare a reply with supplied evidence locally. Its warnings are signals to review, and the model can miss mistakes or flag correct claims. Open a report to see which checks ran. [How the two offline models work](phantom-nli.md)

## Updating

Close AI Hub before running the installer. The Windows x64 installer is unsigned. The [release](https://github.com/bodhinsshop-oss/AI-Hub/releases/tag/v0.5.0) includes SHA-256 checksums and an offline guide. The bundle also installs Auto AI Picker 0.4.0 beta 1. The picker is optional.

The update uses your existing AI Hub profile. For a backup, close the app and copy `%APPDATA%\AI Hub` to a private folder. A separate Workspace preview profile stays separate. To return to the [previous beta](https://github.com/bodhinsshop-oss/AI-Hub/releases/tag/v0.4.0-beta.1), preserve a copy of your current profile before reinstalling the earlier version. Older builds may not understand new features.

## Fixes made during release testing

- Opening a new chat preserves unsent text and attachment-only drafts while the app stays open. Return to the draft from the sidebar.
- Revisiting a chat after a search keeps your manual choice of reply.
- An edited paused schedule stays paused. A late catch-up run waits briefly for model discovery. Skipping old occurrences preserves an occurrence that is due now.
- Reopening a work plan recovers a completed step and waits for review before continuing. The recovered step does not run twice.
- When memory is low, Phantom explains why it skipped a larger source comparison. Try **Recheck** once memory is available.

## Checks and limits

A clean checkout passed all 248 automated tests with live public search enabled, including saved data recovery, routing, permission decisions, spending caps, document handling, chat behavior, schedules, and work plans. The npm audit returned zero known findings at release time. Release checks use disposable profiles and compare the installer payload with the unpacked application. The upgrade test exercises the previous beta and this version with a sample conversation. See [test commands](../README.md#development-and-verification).

Keep the desktop app open for scheduled prompts and shared chats. Device access needs a reachable PC on a private network. Image studio needs a compatible local server. Some recording formats require extra software. Review the [setup and privacy notes](workspace.md#privacy-and-setup) before connecting apps or models.

Phone pairing was tested in a mobile browser on the same PC. Voice tests used recorded or synthesized input. Physical microphone and phone behavior, live third-party accounts, paid services, and a full image model were outside the release test. The installer lifecycle test used an isolated Windows app identity.
