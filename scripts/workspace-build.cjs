const { build, Platform, Arch } = require('electron-builder')
const pkg = require('../package.json')
const unpacked = process.argv.includes('--dir')
const config = {
  appId: 'org.bodhin.aihub.workspace',
  productName: 'AI Hub Workspace',
  executableName: 'AI Hub Workspace',
  extraMetadata: {
    version: '0.5.0-workspace.1',
    name: 'bodhin-ai-hub-workspace',
    productName: 'AI Hub Workspace',
  },
  directories: { ...pkg.build.directories, output: 'release/Workspace' },
  nsis: { ...pkg.build.nsis, artifactName: 'AI-Hub-Workspace-Setup.exe' },
}
build({
  config,
  targets: Platform.WINDOWS.createTarget(unpacked ? 'dir' : 'nsis', Arch.x64),
  publish: 'never',
})
  .then(async (files) => {
    console.log(files.join('\n'))
    if (!unpacked) await import('./workspace-guide.mjs')
  })
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
