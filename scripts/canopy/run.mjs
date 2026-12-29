import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { findCanopy } from '../../desktop/canopy.mjs'

if (process.platform !== 'win32') throw new Error('Canopy tests require Windows.')
const install = await findCanopy()
if (!install) throw new Error('Install Canopy for Windows before running its desktop checks.')
const args = [
  '-B',
  '-u',
  fileURLToPath(new URL('./windows.py', import.meta.url)),
  install.app,
  ...process.argv.slice(2),
]
const test = spawn(install.python, args, { stdio: 'inherit', windowsHide: true })
test.once('exit', (code) => {
  process.exitCode = code ?? 1
})
