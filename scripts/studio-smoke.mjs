import { app, BrowserWindow, WebContentsView, session } from 'electron'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { createSandboxes } from '../desktop/studio/sandbox.mjs'

app.setPath('userData', mkdtempSync(join(tmpdir(), 'hub-studio-')))
async function smoke() {
  const win = new BrowserWindow({ show: false, width: 500, height: 480, webPreferences: { sandbox: true } })
  const sandbox = createSandboxes({ win, session, WebContentsView, BrowserWindow })
  let requests = 0
  const server = createServer((_request, response) => {
    requests++
    response.end('external network')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + server.address().port

  try {
    console.log('loading preview')
    await sandbox.showPreview({
      bounds: { x: 20, y: 25, width: 410, height: 310 },
      html: `<button id="run">Run</button><output>Not run</output><script>
      document.querySelector('#run').onclick = () => {
        document.querySelector('output').textContent = [
          typeof require, typeof window.hub, typeof process,
          (() => { try { return typeof parent.document } catch { return 'isolated' } })()
        ].join(' ');
        fetch('${url}').catch(() => {});
        const img = new Image();
        img.src = '${url}/pixel';
        window.open('${url}/popup');
        setTimeout(() => {
          try { top.location.href = '${url}/top' } catch {}
          try { location.href = '${url}/frame' } catch {}
        }, 700);
      };
      document.querySelector('#run').click();
    </script>`,
    })
    console.log('preview loaded')
    const view = win.contentView.children.at(-1)
    assert.deepEqual(view.getBounds(), { x: 20, y: 25, width: 410, height: 310 })
    const viewFrame = view.webContents.mainFrame
    const frame = viewFrame.frames[0]
    await new Promise((resolve) => setTimeout(resolve, 160))
    assert.equal(
      await frame.executeJavaScript("document.querySelector('output').textContent"),
      'undefined undefined undefined isolated',
    )
    await new Promise((resolve) => setTimeout(resolve, 750))
    assert.match(view.webContents.getURL(), /preview\.html$/)
    assert.equal(requests, 0)
    sandbox.closePreview()
    assert(!win.contentView.children.includes(view))

    console.log('running Python')
    const output = await sandbox.runPython(
      `
import csv
with open("data.csv") as f:
    rows = list(csv.DictReader(f))
print(sum(int(row["count"]) for row in rows))
chart([row["label"] for row in rows], [int(row["count"]) for row in rows], "Example")
`,
      'label,count\nA,4\nB,-3',
    )
    assert.equal(output.error, '')
    assert.equal(output.output, '1')
    assert.deepEqual(output.chart, { title: 'Example', labels: ['A', 'B'], values: [4, -3] })
    const ended = await sandbox.runPython(`
import os
print(os.path.exists("data.csv"))
from pyodide.code import run_js
try:
    print(run_js('typeof process + " " + typeof require'))
except Exception:
    print("JavaScript host access unavailable")
try:
    print(open(r"C:\\Windows\\win.ini").read())
except FileNotFoundError:
    print("Host file unavailable")
`)
    assert.equal(ended.error, '')
    assert.match(ended.output, /False/)
    assert.match(ended.output, /Host file unavailable/)
    assert.equal(requests, 0)
    console.log('Studio preview and Python isolation passed.')
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  } finally {
    sandbox.close()
    server.close()
  }
}
app
  .whenReady()
  .then(smoke)
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
