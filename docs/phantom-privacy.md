# Phantom browser extension privacy policy

Effective December 30, 2026. This policy covers Phantom 0.2.0 for Chrome and Microsoft Edge, published by Bodhin.

## When you use Phantom

Phantom activates when you click its toolbar icon on ChatGPT, Claude or Gemini. The browser grants temporary access to the active tab through `activeTab`. The `scripting` permission lets Phantom run the packaged conversation reader and display its controls on that page. Phantom checks the site's address before activation.

Phantom processes visible conversation text, including nearby prompts, recent corrections and up to ten rendered assistant replies. That text may contain personal information or material from a document that you pasted into the chat. Processing happens in the browser's memory. Phantom uses this text to compare claims, display the risk bar and highlight passages for review. It cannot inspect private model states or tool records that the page does not display.

## What leaves your browser

The local checks send no conversation text to Bodhin, an AI provider or an analytics service. Phantom has no remote review server, advertising, tracking or transcript database. Bodhin does not collect, sell or share your conversation data through the extension.

If you choose **Verify**, you can edit or cancel a proposed search. Only choosing **Open Google Search** opens a new tab with that query. Google receives the search terms and normal connection information, such as your IP address. Review the query for sensitive details first. [Google's privacy policy](https://policies.google.com/privacy) applies to the search. Your browser and search account may retain search history.

## Your controls

Click the icon again or close the Phantom panel to stop its checks. Navigating away from the conversation also stops Phantom. The extension does not save transcripts or scores between sessions. Turning it off does not delete the conversation at the original chat service or remove searches from your browser history. You can remove Phantom from the browser's extensions page.

This policy covers the extension. [AI Hub](phantom.md) and the [CLI and local API](phantom-cli.md) have separate storage and verification controls. For questions, contact Bodhin at [bodhin@bodhin.org](mailto:bodhin@bodhin.org). Please leave chat contents and sensitive details out of public issue reports.
