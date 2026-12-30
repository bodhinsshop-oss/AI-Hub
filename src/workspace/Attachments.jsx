import React, { useEffect, useState } from 'react'
import { ScanText, Paperclip } from 'lucide-react'
import { useHub, Modal, Loader } from '../ui.jsx'

function moment(seconds) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)].map((t) => String(t).padStart(2, '0')).join(':')
}
export function AttachmentDialog() {
  const { modal, close, invoke, addFiles, composer, t, notify } = useHub()
  const source = modal.arg
  const saved = !!source.turn
  const [record, setRecord] = useState(null)
  const [text, setText] = useState('')
  const [textOnly, setTextOnly] = useState(false)
  const [index, select] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let cancelled = false
    if (source.id !== t.id) {
      close()
      return
    }
    invoke('fileView', source).then((r) => {
      if (cancelled) return
      if (!r) {
        close()
        return
      }
      setRecord(r)
      setText(r.text)
      setTextOnly(!!r.textOnly)
    })
    return () => {
      cancelled = true
    }
  }, [source, t.id])
  const image = record?.images[index]
  async function readText() {
    setBusy(true)
    const result = await invoke('fileOCR', { ...source, index })
    if (typeof result === 'string') {
      setText((prev) => (prev ? prev + '\n\n' : '') + result)
      if (record.images.length === 1) setTextOnly(true)
    }
    setBusy(false)
  }
  async function apply() {
    setBusy(true)
    const response = await invoke(saved ? 'fileReuse' : 'fileUpdate', { ...source, text, textOnly })
    setBusy(false)
    if (!response) return
    if (saved) {
      if (addFiles(response)) notify('Added a copy to your draft.')
    } else if (composer.current?.id === source.id) composer.current.updateAttachment(response)
    close()
  }
  const hasContent = !!(text.trim() || (!textOnly && image))
  return (
    <Modal
      title={saved ? 'Sent attachment' : 'Review attachment'}
      onClose={close}
      wide
      className="wsAttachment"
      footer={
        <>
          <button className="btn" onClick={close}>
            {saved ? 'Close' : 'Cancel'}
          </button>
          <button
            className="btn primary"
            disabled={busy || !record || !hasContent || text.length > 400000}
            onClick={apply}
          >
            {saved ? (
              <>
                <Paperclip />
                Attach again
              </>
            ) : (
              'Apply to draft'
            )}
          </button>
        </>
      }
    >
      <div className="wsBody">
        {!record ? (
          <Loader />
        ) : (
          <>
            <h3>{record.name}</h3>
            <p>
              {saved
                ? 'This copy was included with your message.'
                : 'Review what the model will receive. Changes apply only to this draft.'}
            </p>
            {!!record.warnings?.length && <div className="wsFileWarning">{record.warnings.join(' ')}</div>}
            {image && (
              <>
                <div className="wsFilePreview">
                  <img alt={record.name} src={'data:' + image.mime + ';base64,' + image.data} />
                </div>
                {record.images.length > 1 && (
                  <div className="wsFrames">
                    {record.images.map((f, i) => (
                      <button
                        type="button"
                        className="btn"
                        key={i}
                        aria-pressed={i === index}
                        onClick={() => select(i)}
                      >
                        {Number.isFinite(f.timestamp) ? moment(f.timestamp) : 'Frame ' + (i + 1)}
                      </button>
                    ))}
                  </div>
                )}
                {!saved && (
                  <div className="wsFileActions">
                    <label>
                      <input
                        type="checkbox"
                        checked={textOnly}
                        disabled={!text.trim()}
                        onChange={(e) => setTextOnly(e.target.checked)}
                      />{' '}
                      Send text only
                    </label>
                    <button className="btn" disabled={busy} onClick={readText}>
                      <ScanText />
                      {busy ? 'Reading…' : record.images.length > 1 ? 'Read frame text' : 'Read text locally'}
                    </button>
                  </div>
                )}
              </>
            )}
            {(!image || !!text || !saved) && (
              <label className="wsExtracted">
                <strong>
                  {saved ? 'Sent text' : 'Extracted text'} · {text.length.toLocaleString()} characters
                </strong>
                <textarea
                  spellCheck={false}
                  aria-label="Attachment text"
                  rows={image ? 5 : 12}
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value)
                    if (!e.target.value.trim()) setTextOnly(false)
                  }}
                  readOnly={saved || busy}
                  maxLength={400000}
                  placeholder="Read the text locally or type a description."
                />
              </label>
            )}
            {!saved && (
              <p role="status">
                {textOnly
                  ? 'Only the reviewed text and filename will be sent.'
                  : image
                    ? 'The image or sampled frames will be included. A vision model is required.'
                    : 'The filename and text will be sent.'}
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
