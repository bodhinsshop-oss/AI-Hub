import { renderTranscript, chatTranscript } from './chats.mjs'
import { writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export async function transcriptPdf(thread) {
  const { default: PDFDocument } = await import('pdfkit')
  const { title, messages } = chatTranscript(thread)
  const doc = new PDFDocument({ size: 'A4', margin: 52, info: { Title: title, Creator: 'AI Hub' } })
  const chunks = []
  const done = new Promise((resolve, reject) => {
    doc.on('data', (x) => chunks.push(x))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
  })
  const systemFont = [
    join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'segoeui.ttf'),
    '/System/Library/Fonts/Supplemental/Arial.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  ].find((x) => existsSync(x))
  if (systemFont) doc.font(systemFont)
  doc.fontSize(10).fillColor('#5740ce').text('AI HUB     /     CONVERSATION').moveDown()
  doc.fontSize(23).fillColor('#191a2a').text(title).moveDown()
  for (const m of messages) {
    if (doc.y > doc.page.height - 116) doc.addPage()
    doc
      .fontSize(11)
      .fillColor('#5740ce')
      .text(m.role === 'user' ? 'You' : m.model || 'AI Hub')
      .moveDown(0.35)
    doc.fontSize(11).fillColor('#262637').text(m.text, { lineGap: 3 }).moveDown(1.35)
  }
  doc.end()
  return done
}
export async function exportChat(win, dialog, thread, format) {
  if (!['pdf', 'md', 'html', 'json'].includes(format)) throw new Error('Choose an export format.')
  const name =
    thread.title
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .trim()
      .slice(0, 80) || 'AI Hub'
  const choice = await dialog.showSaveDialog(win, {
    title: 'Export conversation',
    defaultPath: name + '.' + format,
    filters: [{ name: format.toUpperCase(), extensions: [format] }],
  })
  if (choice.canceled) return null
  if (!choice.filePath.toLowerCase().endsWith('.' + format))
    throw new Error('Keep the selected file extension.')
  const data = format === 'pdf' ? await transcriptPdf(thread) : renderTranscript(thread, format)
  await writeFile(choice.filePath, data)
  return { saved: true }
}
