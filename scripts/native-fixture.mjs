import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { createNative } from '../desktop/native/index.mjs'

app.setPath('userData', process.env.AI_HUB_TEST_PROFILE)
void app
  .whenReady()
  .then(async () => {
    const state = {
      current: 'demo',
      running: [],
      threads: [{ id: 'demo', title: 'Fixture conversation', turns: [] }],
    }
    const source = join(app.getPath('userData'), 'fixture.html')
    await writeFile(source, '<!DOCTYPE html><title>Native test host</title><p>AI Hub fixture host</p>')
    const win = new BrowserWindow({
      title: 'Native test host',
      width: 900,
      height: 720,
      show: true,
      webPreferences: {
        preload: fileURLToPath(new URL('../desktop/preload.cjs', import.meta.url)),
        sandbox: true,
        contextIsolation: true,
      },
    })
    const native = createNative({
      win,
      app,
      dialog,
      view: () => state,
      send(text) {
        const id = 'turn-' + state.threads[0].turns.length
        const sourceUrl = text.match(/http:\/\/127\.0\.0\.1:\d+\/first/)?.[0]
        const answer = sourceUrl ? 'Suggested fixture ' + new URL('/suggested', sourceUrl).href : 'Test reply'
        state.threads[0].turns.push({
          id,
          text,
          status: 'done',
          replies: [{ purpose: 'answer', text: answer }],
        })
        return { threadId: state.current, turnId: id }
      },
    })
    ipcMain.handle('hub', async (event, op, payload) => {
      if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame)
        return { ok: false, error: 'Untrusted window.' }
      try {
        return { ok: true, value: op === 'fixture' ? state : await native.handle(op.slice(7), payload) }
      } catch (error) {
        return { ok: false, error: error.message }
      }
    })
    win.on('closed', () => {
      native.close()
      app.quit()
    })
    await win.loadFile(source)
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
