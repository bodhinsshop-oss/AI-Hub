# Phantom for Chrome and Edge

Phantom reviews rendered assistant replies in ChatGPT, Claude and Gemini. Version 0.2.0 runs a local text check when you turn it on for a chat.

## Install

1. Download [Phantom for Chrome and Edge](https://github.com/bodhinsshop-oss/AI-Hub/releases/download/v0.5.1/Phantom-Browser.zip) and extract the ZIP into a permanent folder. You can also build it with `node phantom-extension/build.mjs` from a checkout.
2. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
3. Turn on **Developer mode** and click **Load unpacked**.
4. Select `release/Phantom/extension` or the extracted folder that contains `manifest.json`. Pin Phantom to the toolbar if you want quick access.

Keep the folder in place while Phantom is installed. Updating an unpacked copy requires replacing its files and clicking **Reload** in the extensions page. See the [privacy policy](phantom-privacy.md) and [measured limits](phantom-accuracy.md).

## Review a reply

Open a chat at `chatgpt.com`, `claude.ai`, or `gemini.google.com`. Click the Phantom toolbar icon to start. A small ghost and score bar appear below each of the ten most recent visible assistant replies. Click a bar to review that reply.

The details panel shows findings, coverage and recent scores. **Highlight** marks a flagged passage without changing the chat. **Recheck** runs the local check again. Phantom announces a high risk warning once per reply. The selected reply’s warning clears when a correction lowers its score, or when you switch to another reply without a warning.

Click **Verify** to preview and edit a search query for a finding or an unchecked claim. Clicking **Open Google Search** sends that query to Google in a new tab.

Click the toolbar icon again or use the panel’s close button to turn Phantom off. Phantom also turns off when the tab navigates. Click its toolbar icon again in the next chat.

## What it can check

The built-in checks use reply text, nearby rendered prompts and corrections, and claims flagged earlier in the current review. Phantom skips rendered code and block quotes in replies. It looks for signals such as arithmetic errors, conflicting statements, suspicious references, repetition and claims about actions. Many claims will remain unchecked because Phantom cannot independently see the provider’s sources, tool results or private context. A low score can coexist with unchecked claims.

Phantom requests temporary access to the active tab when you click its icon. The browser extension worker handles analysis on your device. Phantom keeps the current review in memory and runs no automatic searches. If a provider changes its page layout, Phantom may miss replies until its page adapter is updated. The current adapters were tested against local sample layouts. In a [replay of 540 test replies](phantom-accuracy.md#what-changes-with-the-interface), the high warning caught 8 of 247 incorrect replies and also flagged 3 of 293 controls. Always check important claims against the original evidence.

## Run the browser checks

```powershell
npx playwright install chromium
node --test phantom-extension/test.mjs
```

Set `PHANTOM_CHROMIUM` to a compatible installed Chromium executable to use it for the tests. The tests load the packaged worker in Chromium and route sample chat pages to local fixture HTML. To replay all 540 cases in each layout using the downloaded release ZIP, run `node scripts/phantom-browser-replay.mjs ./Phantom-Browser.zip`. It reads the displayed score for each reply and records any differences from the published simulation.

## Build store materials

```powershell
node phantom-extension/build-stores.mjs
```

The build writes the upload ZIP, screenshots, promotional tile, icons and listing drafts to `release/Phantom-Stores`. It opens a temporary Chromium profile, loads the packaged extension, triggers the toolbar action and captures a synthetic conversation. The store build needs a Chromium version that supports the DevTools `Extensions.triggerAction` command. Set `PHANTOM_CHROMIUM` if you need to select that executable.

Follow `LISTINGS.md` in the generated folder when preparing the two store submissions. The build only creates local files. Store review takes place in the Chrome Web Store or Edge Add-ons publisher account.
