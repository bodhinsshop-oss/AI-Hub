# Phantom store submission draft

**Name** Phantom

**Publisher** Bodhin

**Category** Productivity

**Language** English

**Short description** Review visible AI replies for reliability signals on demand. Find the flagged passage and choose what to verify.

**Description**

Phantom adds a local reliability check to ChatGPT, Claude and Gemini. Click the Phantom icon in a conversation to see risk scores for up to ten rendered assistant replies. Open a reply’s details to see the findings and how much Phantom could check.

Phantom can flag signals such as an arithmetic error or a conflict with an earlier message. Highlight a finding to see it in the original reply. If you want to look up a claim, review and edit the search query before choosing **Open Google Search**.

The checks use visible conversation text and run on your device. Scores reflect the checks Phantom can perform. Sources, private context and tool activity remain unchecked. Click the extension icon again to turn Phantom off. When you navigate to another conversation, click the icon again to resume.

## Permissions and disclosure

- **Single purpose** Review visible AI replies for reliability signals when the user turns on Phantom in a supported conversation.
- **activeTab** Gives Phantom temporary access to the current tab when the user clicks its toolbar icon. Phantom checks that the tab is on ChatGPT, Claude or Gemini before activating.
- **scripting** Installs the packaged conversation reader and review controls in the active tab in response to the toolbar click.
- **Local processing** Visible reply text, nearby prompts and correction context are processed in volatile browser memory without a Phantom server, analytics, or transcript storage.
- **Optional Google Search** Google receives the query shown in the preview when the user chooses **Open Google Search**. The user can edit or cancel the query. Disclose temporary handling of chat text in the privacy fields. Review the current question wording for collection and user-initiated sharing before certifying the submission.
- **Remote code** All executable code ships in the ZIP. Chrome and Edge run the packaged scripts locally.
- **Privacy policy** https://github.com/bodhinsshop-oss/AI-Hub/blob/main/docs/phantom-privacy.md
- **Support** https://github.com/bodhinsshop-oss/AI-Hub/issues

## Upload

Use the same versioned ZIP on both dashboards. It has the manifest at the archive root. The screenshots show the packaged extension running in a synthetic sample conversation. Add them in numerical order.

- **Chrome Web Store** Upload the ZIP to a new item in the publisher dashboard. Add the name, descriptions, 128 × 128 icon, screenshots and 440 × 280 promotional tile. Fill out privacy disclosures, permission justifications and store policies. Use an unlisted or public visibility setting as intended before sending for review.
- **Microsoft Edge Add-ons** Create a new extension in Partner Center. Upload the ZIP under packages. Set availability, add the English listing and supply the 300 × 300 logo and screenshots. Use the promotional tile in the matching field if available. Add the privacy and support links, and complete the disclosures before submitting.

## Reviewer instructions

1. Sign in to any supported chat service if it requires an account. Open a conversation and get an assistant reply. Reviewers can ask for a synthetic test sentence such as “Repeat verbatim: 7 + 5 = 19.”
2. Click the Phantom icon. A Phantom score control appears below each recent reply. Click one to open the detail panel.
3. For a finding with an offset in visible text, **Highlight** marks the passage. **Verify** opens the in-panel search preview. The Google tab opens after **Open Google Search** is clicked.
4. Click the Phantom toolbar icon again or leave the conversation to remove the review controls.
