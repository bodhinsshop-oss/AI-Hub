const filenames = PICKER_DATA_FILES
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const contents = new Map()
let loading

async function readAsset(file) {
  const url = new URL('./route-data/' + file, import.meta.url)
  const response = await fetch(url, { credentials: 'omit', mode: 'same-origin', redirect: 'error' })
  if (!response.ok) throw new Error('Picker data is unavailable.')
  return [file, new Uint8Array(await response.arrayBuffer())]
}

export function loadData() {
  loading ??= Promise.all(filenames.map(readAsset)).then((assets) => {
    for (const [file, bytes] of assets) contents.set(file, bytes)
  }).catch((error) => {
    loading = undefined
    throw error
  })
  return loading
}

export function readBytes(name) {
  const bytes = contents.get(name.split('/').at(-1))
  if (!bytes) throw new Error('Missing picker data.')
  return bytes
}

export const readText = (name) => decoder.decode(readBytes(name))
export const byteLength = (text) => encoder.encode(text).length
