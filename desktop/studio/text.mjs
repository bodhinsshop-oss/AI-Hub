export const MAX_SOURCE = 200_000
export const MAX_CSV = 2_000_000

export function cleanTitle(value, fallback = 'Untitled') {
  return typeof value === 'string' ? value.trim().slice(0, 100) || fallback : fallback
}

export function sourceText(value) {
  if (typeof value !== 'string' || value.length > MAX_SOURCE) {
    throw new Error('The source must be text under 200,000 characters.')
  }
  return value
}

export function parseCsv(text, { maxRows = 10_001, maxColumns = 200 } = {}) {
  if (typeof text !== 'string' || text.length > MAX_CSV) throw new Error('Choose a CSV file under 2 MB.')
  const source = text.replace(/^\uFEFF/, '')
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  let closed = false

  function finishField() {
    if (row.length >= maxColumns || field.length > 32_767)
      throw new Error('CSV has a column or cell that exceeds the sheet limits.')
    row.push(field)
    field = ''
    closed = false
  }
  function finishRow() {
    finishField()
    if (rows.length >= maxRows) throw new Error('CSV has too many rows.')
    rows.push(row)
    row = []
  }

  for (let index = 0; index < source.length; index++) {
    const character = source[index]
    if (quoted) {
      if (character !== '"') field += character
      else if (source[index + 1] === '"') {
        field += '"'
        index++
      } else {
        quoted = false
        closed = true
      }
    } else if (character === ',') finishField()
    else if (character === '\r' || character === '\n') {
      if (character === '\r' && source[index + 1] === '\n') index++
      finishRow()
    } else if (closed) throw new Error('CSV has text after a closing quote.')
    else if (character === '"') {
      if (field) throw new Error('CSV has an unexpected quote.')
      quoted = true
    } else field += character
  }
  if (quoted) throw new Error('CSV has an unclosed quoted field.')
  if (row.length || field || closed) finishRow()
  return rows
}
