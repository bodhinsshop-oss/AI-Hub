# Device sharing

Open **Workspace → Devices** in the desktop app. Choose the desktop address on the Wi-Fi or wired network your phone uses. **This computer only** is useful for checking the browser client on the desktop. Select a certificate option and turn on sharing.

- **Generate for this session** gives the desktop a certificate that changes when sharing restarts. If the browser warns about it, inspect the certificate and compare its full SHA-256 fingerprint with the Devices panel before continuing. Some mobile browsers do not show the fingerprint at the warning screen. Use a trusted certificate on those devices.
- **Choose a trusted PEM certificate and key** lets you select a certificate whose chain the phone already trusts. Select the server certificate (and its intermediates in the same PEM if applicable), then the matching unencrypted key. The certificate needs a subject alternative name for the selected IP or the hostname you enter. If using a hostname, make it resolve to the chosen desktop address on your local network.

Create a pairing link and scan its QR code with your phone's camera or copy the link into the browser. Open it within two minutes. Enter a device name and request pairing. Compare the code displayed in the browser with the desktop request before allowing it. Pairing gives immediate access to zero chats. Select each regular, saved chat you intend to share in the Devices panel. The browser can then read its conversation and see whether a task is running. It can request a follow-up or stop that chat's running task. The desktop shows the requested action and asks you before carrying it out.

Remote follow-ups are text-only. AI Hub only considers eligible local models and pre-approved subscription routes. The message and chat context may go to the selected provider unless the chat is set to **Local only**. The browser cannot use desktop tools, schedules, or paid API routes. Temporary, archived, automation, and work-plan chats are excluded. The browser sees the transcript allowed by AI Hub's chat export and never receives attachments, hidden instructions or provider keys from the device service. Read the conversation before sharing it. Visible message text can contain details that were already in the conversation.

The browser refreshes selected conversations while the desktop is reachable. If the chat changed while you were drafting, review the latest transcript and choose **Use updated chat with my draft** before making a new request. An offline browser keeps the draft in the open page. It won't send requests on reconnect. Close the page to clear its draft.

Keep sharing on trusted private networks and avoid forwarding the port. Sharing is off at launch. It listens only on the private IPv4 interface you selected and accepts clients on that interface's subnet. Revoke a browser or uncheck a chat at any time. Pairings expire after 12 hours and disappear when the desktop window closes or you turn off device sharing.

## Checks

From the repository root, run `node --test tests/devices.test.mjs` for loopback TLS, pairing, grant scoping, revocation, approval/version checks, and custom certificate support.

Run `npm run build` and `node scripts/devices-smoke.mjs` for the isolated desktop and mobile-browser walkthrough. Playwright Chromium is required. Set `AI_HUB_TEST_CHROMIUM` to a compatible local Chromium executable if Playwright's default executable is unavailable.
