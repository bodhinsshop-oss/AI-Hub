# Canvas and local analysis

Open **Workspace**, then choose **Canvas** or **Data analysis**. Code blocks and completed answers can also open in Canvas.

- Canvas autosaves drafts and keeps up to 30 checkpoints per document. Save a revision to capture the current text. Select it later to view or restore it. Temporary-chat drafts stay in memory until you confirm **Save copy**.
- Set the Canvas language to **HTML + JS** and start the live preview. The browser runs in its own session with an opaque, sandboxed frame. Use inline scripts and styles or embed assets as data URLs. External scripts, requests, downloads and navigation are blocked.
- Export prose from Markdown to Word or PDF. Heading levels one and two start new slides in PowerPoint. Excel accepts a UTF-8 CSV or a single Markdown table. Number-like identifiers with leading zeroes and formula-like text remain literal strings. Document export supports basic Markdown structure, and full visual reproduction of rich chat formatting is outside this format.
- Analysis runs offline with the standard Python library. Import a UTF-8 CSV to make it available as `data.csv` for that run. Use `print()` for text output and `chart(labels, values, title)` for an interactive bar chart. The virtual filesystem resets on every run. Runs are stopped after 20 seconds in the worker, with a 25-second window-level timeout.

Verification commands:

```text
node --test tests/studio.test.mjs
npx electron scripts/studio-smoke.mjs
npm run build
node scripts/studio-ui-smoke.mjs
```
