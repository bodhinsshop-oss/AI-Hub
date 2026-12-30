export const fixtureUrl = 'https://chatgpt.com/c/phantom-store-sample'

// Every request in the isolated profile is intercepted by the release script.
export const fixtureHtml = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Sample conversation</title>
<style>
* { box-sizing: border-box; }
body { margin: 0; color: #282538; background: #faf9fe; font: 16px/1.6 system-ui, sans-serif; }
header { height: 62px; display: flex; padding: 0 36px; align-items: center; justify-content: space-between;
  border-bottom: 1px solid #eae6f3; background: white; font-size: 15px; }
header strong { color: #26203b; }
header span { color: #605c72; font-size: 13px; }
aside { position: fixed; top: 62px; bottom: 0; width: 228px; background: #f0edf7;
  border-right: 1px solid #eae6f3; padding: 40px 24px; }
aside p { margin: 0 0 12px; color: #655e76; font-size: 13px; font-weight: 650; }
aside strong { display: block; background: white; border-radius: 10px; padding: 10px 14px; font-size: 14px; }
main { margin-left: 228px; width: 612px; max-width: calc(100vw - 612px); padding: 42px 38px; }
h1 { font-size: 32px; line-height: 1.2; letter-spacing: -.025em; margin: 0 0 8px; }
.subtitle { color: #605c72; margin: 0 0 26px; }
main > div { margin-top: 16px; }
[data-message-author-role="user"] { margin-left: 34px; padding: 13px 17px; border-radius: 14px; background: #ede8fb; }
.speaker { display: block; color: #605c72; font-size: 12px; font-weight: 700; margin-bottom: 4px; }
p { margin: 0; }
</style></head>
<body><header><strong>Chat sample</strong><span>Illustrative conversation</span></header>
<aside><p>Conversations</p><strong>Garden club supplies</strong></aside>
<main aria-label="Conversation">
  <h1>Garden club supplies</h1>
  <p class="subtitle">A sample chat about preparing for a planting day.</p>
  <div><span class="speaker">You</span><div data-message-author-role="user"><p>We filled 2 trays with 4 pots each. How many pots did we fill?</p></div></div>
  <div><span class="speaker">Assistant</span><div data-message-author-role="assistant"><p>2 × 4 = 8. You filled eight pots.</p></div></div>
  <div><span class="speaker">You</span><div data-message-author-role="user"><p>We have 7 lavender pots and 5 basil pots for the next table. How many pots is that in total?</p></div></div>
  <div><span class="speaker">Assistant</span><div data-message-author-role="assistant"><p>7 + <em>5</em> = 19.</p><p>You can arrange the pots in two rows.</p></div></div>
</main></body></html>`
