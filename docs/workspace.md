# AI Hub 0.5.1 for Windows

Open **AI Hub**, then press **Ctrl + .** to see the Workspace tools. Type a tool name and press Enter to open the first match. Expand the panel when you want more room.

## Start here

1. Close AI Hub, then run **AI-Hub-Setup.exe** on Windows x64. The installer is unsigned. Upgrading keeps your existing AI Hub profile. Any chats in the separate Workspace preview stay there. If you want a backup before upgrading, copy `%APPDATA%\AI Hub` to a private folder while the app is closed.
2. Open **Connections** in the lower left to choose models. Ollama and LM Studio can provide local models. ChatGPT and Claude subscription connections require their respective signed-in clients. Cloud APIs use your own keys and can incur charges.
3. For a first test, paste a screenshot into a draft. Click the attachment to inspect the image, run English OCR or edit the extracted text. Pick **Send text only** to try a text model. Press **Ctrl + .** and open **Canvas** to continue editing a reply.

**Connections** chooses who answers. **Workspace → Connectors** chooses which apps and tools you can bring into a conversation.

## Phantom

Click the ghost and risk bar beside a streaming answer or below a finished one. A gray bar means the answer is unchecked or the check is still running. Open the details to see the passages and records Phantom compared. The score is a review signal, not the probability of a mistake.

At 75 or higher, the default settings show one warning for that reply. Select **Show issues** to find the flagged passage. **Recheck** compares more information locally. **Verify** lets you edit and preview a web request before you approve it. Use **Settings → Phantom** to adjust alerts and highlights.

On 540 fresh replies, the detector caught 79 of 247 errors and flagged 25 of 293 replies without errors. Replaying the same replies with AI Hub’s chat and tool formatting produced 80 detections and 26 false alarms. Low memory can limit coverage. Check important claims yourself, even when the score is low. The browser extension and command-line tools have fewer checks than the Windows app.

## Chat and history

| # | Feature | How to use it |
| --- | --- | --- |
| 1 | Edit a sent message | Select the pencil under your message. Sending the edit starts a separate branch with the original attachments and tools off. |
| 2 | Branch a conversation | Select the branch icon below a message. Use the link above the conversation to return to its original. |
| 3 | Pinned chats | Use the chat menu to pin or unpin a conversation at the top of the sidebar. |
| 4 | Archive | Archive a conversation from its menu. Find it under **Search chats → Archived** and choose **Restore archived chat**. |
| 5 | Temporary chat | Start one in Workspace. It skips saved history, automatic memory and library intake. Choose **End chat** to discard it. |
| 6 | Search and filters | Press **Ctrl + K**. Search titles, messages, answers or filenames. Filter by status, project, model, attachment and date. Select a result to jump to the matching turn. |
| 7 | Rich answers | Read formatted Markdown, math, diagrams, tables and highlighted code. Collapse long blocks or open them in Canvas. |
| 8 | Response versions | On a completed single reply without actions, use **Try again**. Use the arrows to select a version for later context. Regeneration uses the selected provider. |
| 9 | Export and share | Export a copy from the chat menu as PDF, Markdown, HTML or JSON. Check the visible text before sharing. Use Devices for revocable access to selected live chats. |
| 10 | Quote a selection | Highlight text in a response to quote it in your next draft or move it into Canvas. |

## Files and creation

| # | Feature | How to use it |
| --- | --- | --- |
| 11 | Vision | Attach, paste or drop an image. Auto looks for a compatible model. Confirm unusual models under **Settings → Models → Image input**. Subscription CLI connections use text. |
| 12 | Documents and scans | Attach PDF, DOCX, XLSX, PPTX or text. Scanned PDF pages use local English OCR. Inspect extracted material before sending. |
| 13 | Image studio | Enter a loopback image server URL and model name in media settings. Generate, use a reference, paint an edit mask and return to older versions. The server needs matching generation and editing endpoints. |
| 14 | Canvas | Open a reply or code block in Canvas, edit a draft, save revisions and restore earlier versions. Choose HTML + JS for a local preview without external requests. |
| 15 | Document creation | Export from Canvas. Use headings for PowerPoint slides, a CSV or Markdown table for Excel and basic Markdown structure for Word or PDF. |
| 16 | Python analysis | Open **Data analysis**. Import a CSV as `data.csv`, edit the Python and run it offline. The standard library and a chart helper are available. Each run starts fresh. |
| 17 | File library | Search your imports and generated files, preview, reuse, export or delete an item. Click a sent attachment to reuse the copy that was sent. |
| 18 | Audio and video | Attach a recording to get a timed Windows speech transcript and sampled video frames for supported formats. Use FFmpeg, FFprobe and whisper.cpp for more formats or another recognizer. |
| 19 | Interactive visuals | Sort a table in a reply, switch numeric data to a chart and select a bar. Python can also draw a chart using `chart(labels, values, title)`. |

## Personalization

| # | Feature | How to use it |
| --- | --- | --- |
| 20 | Memory | Add a fact manually or opt into **Learn preferences**. AI Hub looks for direct statements such as “I prefer short replies.” Review, edit or forget saved facts at any time. |
| 21 | Cross-chat recall | Opt into **Recall related chats**. Local search looks for relevant excerpts in recent saved chats in the same project. Inspect references under the reply. |
| 22 | Knowledge | In a project or assistant, add extracted text from the File library. The reference collection holds a separate copy, so remove it there when you want it forgotten. |
| 23 | Custom assistants | Save a role, instructions, a preferred model and a default tool setting. Add reference files and choose which chat should use it. |
| 24 | Writing styles | Save recurring tone and formatting preferences. Apply a style to a chat or clear it when you are done. |
| 25 | Skills and extensions | Create or import a Markdown or JSON skill, review it and apply it to a chat. Optional project commands require review. Connect executable tools separately using MCP. |

## Research and work

| # | Feature | How to use it |
| --- | --- | --- |
| 26 | Web search | Search keywords or a public URL. Inspect the result cards and choose the excerpts you want to send. A custom SearXNG endpoint is optional. |
| 27 | Deep research | Review and edit the query plan. Run the search, inspect source excerpts, remove weak sources and use **Ask chat** for a cited report. Check the cited pages before relying on a claim. |
| 28 | Browser | Open sites in separate tabs. Review visible text before sharing it with a model. Follow a suggested address after approval or take manual control. Browser cookies persist separately. |
| 29 | Schedules | In **Tasks → Schedules**, choose a one-time, hourly, daily or weekly prompt, a fixed model, the first run and what to do about missed runs. A paid model needs a spending limit per run. |
| 30 | Background work | Switch chats while work continues. Use **Tasks → Activity** to inspect active jobs and return to a chat. Schedules and work plans can notify you about results. |
| 31 | App and MCP connectors | Search Drive, Gmail, Google Calendar, GitHub issues and pull requests, or Notion pages. Review and trim excerpts. Connect local stdio or Streamable HTTP MCP tools. |
| 32 | Code | Choose a folder. Edit text, compare Git changes, save checkpoints, preview a restore or prepare a test command for Terminal. Commands wait for you to run them. |
| 33 | Work plan | Choose a project, set the goal and edit the steps. Start the plan and review each result, or let steps continue. Review any requested actions. Save the report as a Markdown file. |

## Desktop and devices

| # | Feature | How to use it |
| --- | --- | --- |
| 34 | Floating companion | Press **Ctrl + Alt + Space** to ask something in the current chat. Change the shortcut under **Shortcuts**. |
| 35 | Voice | Turn on the microphone, review the transcript and send. Optionally enable automatic phrase submission, read-aloud or interruption. Switching chats stops the microphone. |
| 36 | System dictation | Enable dictation in **Shortcuts**. With an input focused, press **Ctrl + Alt + D** to start and again to review. Confirm insertion or copy manually. |
| 37 | Screenshot | Choose a display or window, crop it and paint opaque redactions. Undo mistakes before attaching or saving the result. |
| 38 | Phone and PC access | Turn on **Devices** on a trusted private network. Verify the certificate, scan the short-lived QR code and approve the matching code on the PC. Grant individual chats. Revoke access there as well. |

## Privacy and setup

- **Local only** restricts model routing. The built-in search and online connectors honor it. A browser, approved commands, outside apps or a server you operate can still use the network. Disable unneeded tools. Local-only turns and references stay out of later cloud recall.
- **Temporary chat** keeps its conversation and imports in memory. Usage accounting still runs. A provider may retain what it receives. Browser data, explicitly saved files and actions outside the chat can persist. Private Canvas drafts are discarded on close or when you switch away, unless you confirm saving a copy.
- **Saved chats** and imported media are local files under `%APPDATA%\AI Hub`. API keys and connector secrets use operating system protection. Regular chat history, media, checkpoints and knowledge are not a fully encrypted vault. Review what you grant or export.
- **Memory** and cross-chat recall are optional. Choose eligible cloud connections under **Who can use retrieved context?**. This controls retrieved references. Chat messages, attachments, chosen styles and project instructions can still reach the provider used for the chat.
- **Google sign-in** requires a Google desktop OAuth client JSON for the selected service, or a suitable access token. The relevant API must be enabled in that Google project. GitHub and Notion use access tokens. Only grant read access to the material you intend to use. The app can only see resources those credentials can reach.
- **MCP** can execute real actions. Choose a trusted server, inspect its tools and enable up to six for the chat. Turn on Tools to allow the model to request one. Review every call. Enabling tools resets on restart. A local executable runs with your Windows permissions.
- **Keep AI Hub running** for background jobs, schedules and device access. Schedules run a prompt without computer tools. Device access uses a live HTTPS connection to this desktop. It needs a reachable host, has no cloud account sync and does not queue offline changes. Remote follow-ups and stops require approval on this PC.

## More detail

[Media](media.md) · [Canvas and Python](studio.md) · [Research](research.md) · [Code](code.md) · [Desktop controls](native.md) · [Devices](devices.md) · [Subscription connections](cli.md)
