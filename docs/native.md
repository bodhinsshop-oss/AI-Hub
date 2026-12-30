# Browser, companion, voice, and dictation

## Browser

Open Browser from the desktop tools dock. Each tab runs in a separate browser session from AI Hub and your system browser. Browser cookies and site data persist in the AI Hub profile. Use **Clear site data** to close the tabs and remove stored browser data. Sites cannot access the AI Hub bridge, the microphone, the camera, or the screen. A web download opens a Save As dialog and appears in **Downloads**.

**Read visible page** captures an excerpt of text in the active viewport. Review the excerpt and its address before selecting **Share with current chat**. The chat uses its configured provider. Select **Take control** to disable AI page sharing and suggested navigation while you interact with a page. Esc from the page ends manual control. AI Hub lists web addresses suggested in a page-assisted chat reply separately. Opening one asks for confirmation.

## Companion

Open the companion in **Shortcuts** or use **Control+Alt+Space**. The floating window sends to the current AI Hub chat. **Open AI Hub** returns to the main window. Change or disable the shortcut under **Shortcuts**.

## Voice on Windows

Voice uses Windows desktop speech recognition and installed system voices. Turn the microphone on from **Voice**. Check that an installed Windows speech language and a working default microphone are available. By default, review the transcript and send it yourself. Enable **Send each phrase to the current chat** to submit recognized phrases automatically while the current chat is idle. Turn the microphone off to edit the transcript. Read-aloud pauses the microphone to avoid recording the speaker output. Use **Interrupt read-aloud** to resume the microphone immediately. Closing Voice stops the microphone. Text sent to a chat follows the current chat's provider and permissions.

## System-wide dictation on Windows

Dictation starts disabled. Enable and save its shortcut under **Shortcuts**, then focus the intended field in another app. Press the shortcut once to start recording and again to review. Correct the transcript if needed and choose **Insert in original field**. AI Hub checks that the original window and focused control still match. Some elevated or custom apps reject Windows text insertion. Use **Copy** and paste yourself if insertion is unavailable. Dictation stays on the computer.

## Checks

Run `node --test tests/native.test.mjs` for address, shortcut, and viewport validation. Run `node scripts/native-smoke.mjs` for an isolated Electron fixture covering the browser boundary, tab operations, sharing, manual control, and the companion. The fixture disables global shortcut registration and does not record from a microphone, speak out loud, or insert text into another app.
