export function address(value, { addScheme = false } = {}) {
  const input = String(value ?? '').trim()
  if (!input || input.length > 4096 || /[\u0000-\u0020\u007f\\]/u.test(input)) {
    throw new Error('Enter a valid web address.')
  }
  const target = new URL(addScheme && !input.includes('://') ? 'https://' + input : input)
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
    throw new Error('Enter an HTTP or HTTPS address without credentials.')
  }
  return target.href
}

export function allowedAddress(value) {
  try {
    return address(value)
  } catch {
    return null
  }
}

export function viewport(rect, size, zoom = 1) {
  if (![rect?.x, rect?.y, rect?.width, rect?.height].every(Number.isFinite)) return null
  const [width, height] = size
  const x = Math.max(0, Math.ceil(rect.x * zoom))
  const y = Math.max(0, Math.ceil(rect.y * zoom))
  const right = Math.min(width, Math.floor((rect.x + rect.width) * zoom))
  const bottom = Math.min(height, Math.floor((rect.y + rect.height) * zoom))
  if (right <= x || bottom <= y) return null
  return { x, y, width: right - x, height: bottom - y }
}

export function accelerator(value) {
  const pieces = String(value ?? '')
    .trim()
    .split('+')
  const key = pieces.pop() || ''
  const names = {
    ctrl: 'Control',
    control: 'Control',
    alt: 'Alt',
    shift: 'Shift',
    cmd: 'Command',
    command: 'Command',
    super: 'Super',
    commandorcontrol: 'CommandOrControl',
  }
  const modifiers = pieces.map((piece) => names[piece.trim().toLowerCase()])
  if (
    !modifiers.length ||
    modifiers.includes(undefined) ||
    new Set(modifiers).size !== modifiers.length ||
    !modifiers.some((modifier) => modifier !== 'Shift') ||
    !/^[a-z0-9]$|^f(?:[1-9]|1\d|2[0-4])$|^space$/i.test(key.trim())
  ) {
    throw new Error('Use a modifier such as Control or Alt and a letter, number, function key, or Space.')
  }
  const keyName = /^space$/i.test(key.trim()) ? 'Space' : key.trim().toUpperCase()
  return [...modifiers, keyName].join('+')
}
