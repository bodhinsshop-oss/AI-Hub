# Canopy in AI Hub for Windows

Open a chat and click the lavender **Canopy** cloud beside **Tools**, or press **Ctrl+Shift+Y**. You can also open it from **Connections → Desktop assistant**. AI Hub keeps the draft and attachments you already have.

## Read screen text on this PC

1. Leave **On this PC** selected. **All displays** follows your Windows layout. To limit the capture, choose a display or window from the list. Use the refresh button if you just opened the window.
2. Choose **Read text**. When reading displays, AI Hub briefly hides itself so it can see what’s underneath. A pinned window can be read even if another window covers it.
3. Check the text. The pencil lets you fix recognition errors or remove private lines. **Copy result** copies the current text. **Add to draft** quotes it below your message and leaves the message unsent.

Windows performs the recognition locally. Nothing goes to a chat model until you send your draft. Once you send, your usual chat mode, model sharing rules, PreFlight and history apply. Treat text from other apps as untrusted.

## Ask about a live view

Canopy uses its own saved Gemini connection. If you need a key, open the standalone Canopy overlay and follow the [Canopy setup guide](https://bodhin.org/canopy/setup.html). Refresh the panel afterward.

1. Choose the view, then **Gemini Live**. Enter a question, choose **Use draft** to bring in the current message text, or switch on the mic. Attachments and earlier messages stay in AI Hub. They may still be visible in a shared display.
2. Select **Start Live** and check the view in the Windows confirmation. Cancel is the default. The mic and spoken replies start off independently. If you started without the mic, start a new session to include it.
3. Ask a follow-up in the same panel. For example, try “What does the error in this window mean?” Only the latest reply is shown. **Stop and add to draft** returns that reply to your chat without sending it.

**All displays** shares every visible display. Canopy can propose a click in a visible window and follow it with a separate read, scroll or typing request for that window. If multiple windows match, pin the intended one. **One window** limits sharing and supported actions to that window. **One display** in a multi-display setup is view-only.

Read the full command and window name before clicking **Allow once**. Each step requires a fresh approval, even if standalone Canopy has automatic approval enabled. Decline anything unexpected. For the full native feature set, including drawings and local voice commands, use **Open overlay**. The standalone overlay keeps its own settings and session.

## Stop and privacy

Use **Stop sharing**, press Escape twice anywhere, or click **Stop** in the floating bar when another app is in front. Closing the panel or AI Hub, switching chats, opening Settings, locking Windows or putting it to sleep ends the integrated session. Turning on **Local only** stops Live. This does not stop an independently opened Canopy session.

The Live confirmation covers ongoing screen images, your questions, Canopy’s custom instructions, approved action results and any microphone audio you explicitly include. Google processes this data. Keep passwords, private messages and sensitive documents out of view. Canopy uses its own Google account and API limits. Charges can apply outside AI Hub’s usage totals and caps.

The panel communicates with a local helper through private input and output pipes. AI Hub does not import Canopy’s key into its provider list. The integration does not save screenshots or audio to your workspace. Closing the panel discards its results except for material you copied or added to the draft.

## Troubleshooting

- **Canopy is missing.** Install the current [Canopy for Windows](https://bodhin.org/canopy/) under the same Windows account and choose **Check again**. The feature uses the installed Canopy runtime and is hidden on macOS.
- **Canopy is blocked.** Check **Settings → Permissions → Launch apps** and project permissions. A global deny takes priority.
- **Gemini Live is unavailable.** Check chat and project **Local only**, the Gemini sharing rule under **Connections** and the key saved in the Canopy overlay. Local reading works without a Gemini key.
- **The window changed.** Refresh the list and choose the window again. If a display was unplugged, verify your current layout before restarting.
- **Windows can’t recognize the text.** Restore the window, zoom in or check the Windows OCR language. Some protected or minimized windows cannot be captured.

## Verification

Run `npm test` and `npm run test:ui`. On a Windows PC with Canopy installed, run `npm run test:canopy`. To test a packaged build after building the UI, use `node scripts/canopy/run.mjs "--exe=C:\path\to\AI Hub.exe"`.

The Windows test uses a separate desktop and profile. It combines a real test window, Windows OCR and a guarded sample button with synthetic display images, a simulated Google connection and simulated audio devices. It does not send a screen to Google, open a physical microphone or click in personal apps.
