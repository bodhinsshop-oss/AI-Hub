# Media

Open **File library**, **Image studio**, or **Screenshot** from the Workspace menu.

## Intake and library

Attach a file through the composer, or drop files on the library. Regular chats retain originals and extracted content in the local media library under the app's data directory. Temporary chat attachments stay out of the library. Import through the library to save a file without adding it to the draft.

The library previews images, video frames with timestamps, the first part of extracted text, and common audio files up to 16 MB. Attach an item to the current draft, export its original or extracted text, or delete it from the library. Deleting a library item leaves copies already sent in chat and files already exported.

- PDF text includes page labels. Built-in English OCR processes up to 12 scanned pages in each PDF. PDF extraction is limited to 150 pages.
- DOCX extraction includes body text, headers, footers, footnotes, and endnotes. XLSX extraction labels worksheets and cells and uses stored formula values where present. PPTX extraction respects slide order and includes related speaker notes. Older binary Office files can be retained as originals. Save them in a modern Office format for extraction.
- Text, Markdown, CSV, JSON, and other plain text formats are supported. Extracted text is limited to 400,000 characters per file. Import up to eight files at once and 100 MB per file.
- Common raster images can be attached to a vision model. Turn on English image OCR in **Media > Settings** if images also need readable text. Image decoding depends on the format and installation.
- Common recordings open in an isolated local decoder. On Windows, the installed desktop speech recognizer produces a timed transcript for supported recordings of up to 30 minutes. Check uncertain phrases and names. The decoder never turns on the microphone. Video attachments include up to ten timestamped frames.
- For more formats, configure FFmpeg with FFprobe beside it. Add a whisper.cpp executable and a compatible model to use Whisper instead of the Windows recognizer. AI Hub processes up to the first 30 minutes with FFmpeg. It removes intermediate files after processing. Temporary chats pipe recordings in memory. Containers that require seeking may need a streaming-friendly export in a temporary chat.

Click an attachment in your draft to see its extracted text and images. **Read text locally** runs English OCR on demand. You can trim the text or select **Send text only** and then **Apply to draft**. That choice leaves out all image and frame data for this attachment. It does not edit the original in the library. Inspect a sent attachment to reuse its sent copy.

The Windows recording check runs with `node scripts/recording-smoke.mjs` after building. It synthesizes speech into a test stream and samples a synthetic video without using live audio or display capture.

## Generation and edits

Configure your loopback OpenAI-compatible image server under **Media > Settings**. Enter the complete API base URL, for example `http://127.0.0.1:7860/v1`, and the configured model name. AI Hub uses the server's `/images/generations` and `/images/edits` endpoints.

In **Images**, enter a prompt and select a size your server supports. To edit, upload an image or choose **Use as reference** from an image in the library. Paint a mask to select editable regions. Mask support depends on your image server. Edits to a library reference appear in its version list, with each version separately available for preview, export, and deletion. Generated images stay in memory in temporary chats.

## Capture and redaction

Choose a display or window to capture. Use **Crop** and **Apply crop**, draw a **Box**, add a **Label**, or cover a region with **Redact**. Pixel coordinate inputs are available below the preview. Attach or save the screenshot after reviewing the edits. Saving and attaching flatten the edited pixels into a new PNG. Library saves contain the processed screenshot only.

`node --test tests/media.test.mjs` checks extraction, local image endpoints, and temporary retention. After building, `node scripts/media-smoke.mjs` checks the file library and screenshot editing in an isolated Electron profile with a mock display.
