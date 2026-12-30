import React, { useEffect, useRef, useState } from 'react'
import { Camera, FolderOpen, Image as Picture, Settings, X } from 'lucide-react'
import { useHub } from '../ui.jsx'
import { ImageEditor } from './ImageEditor.jsx'
import './media.css'

const dataUrl = (image) => 'data:' + image.mime + ';base64,' + image.data
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const timestamp = (seconds) => {
  const total = Math.floor(seconds)
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0')
}
const humanSize = (bytes) =>
  bytes >= 1024 * 1024
    ? (bytes / 1024 / 1024).toFixed(1) + ' MB'
    : bytes >= 1024
      ? Math.round(bytes / 1024) + ' KB'
      : bytes + ' B'
async function imageBytes(source) {
  return Uint8Array.from(atob(source.slice(source.indexOf(',') + 1)), (character) => character.charCodeAt(0))
}

const tabs = [
  { id: 'library', label: 'Library', Icon: FolderOpen },
  { id: 'image', label: 'Images', Icon: Picture },
  { id: 'capture', label: 'Capture', Icon: Camera },
  { id: 'settings', label: 'Settings', Icon: Settings },
]

export function Media({ onClose, initial }) {
  const hub = useHub()
  const { invoke, notify, addFiles } = hub
  const temporary = Boolean(hub.t?.temporary)
  const [tab, setTab] = useState(initial?.tab || 'library')
  const [op, setOp] = useState('')
  const [records, setRecords] = useState([])
  const [record, setRecord] = useState(null)
  const [filter, setFilter] = useState('')
  const [remove, setRemove] = useState(false)
  const [settings, setSettings] = useState(null)
  const [sources, setSources] = useState([])
  const [captured, setCaptured] = useState('')
  const [captureReady, setCaptureReady] = useState(false)
  const [reference, setReference] = useState(null)
  const [created, setCreated] = useState(null)
  const [prompt, setPrompt] = useState('')
  const [size, setSize] = useState('1024x1024')
  const [dragging, setDragging] = useState(false)
  const opened = useRef(0)
  const active = useRef(false)
  const activeThread = useRef(hub.t?.id)
  activeThread.current = hub.t?.id
  const editor = useRef()
  const maskEditor = useRef()
  const referencePicker = useRef()

  const call = (name, data) => invoke('media:' + name, { ...data, temporary })

  async function run(label, action) {
    if (active.current) return
    active.current = true
    setOp(label)
    try {
      return await action()
    } catch (error) {
      notify(error.message)
    } finally {
      setOp('')
      active.current = false
    }
  }

  async function reload() {
    const response = await call('list')
    if (Array.isArray(response)) setRecords(response)
  }
  useEffect(() => {
    void reload()
  }, [])
  useEffect(() => {
    if (tab === 'settings') call('config').then((value) => value && setSettings(value))
  }, [tab])
  useEffect(() => {
    if (initial?.tab) setTab(initial.tab)
  }, [initial?.tab])
  useEffect(() => {
    setCaptured('')
    setSources([])
    setReference(null)
    setCreated(null)
    setPrompt('')
  }, [hub.t?.id, temporary])

  async function openRecord(id) {
    const request = ++opened.current
    setRemove(false)
    const preview = await call('preview', { id })
    if (request === opened.current && preview) setRecord(preview)
  }

  async function addToChat(response) {
    if (Array.isArray(response) && response.length) {
      if (!addFiles(response)) return
      notify(response.length === 1 ? 'Added to the draft.' : response.length + ' files added to the draft.')
    }
  }

  async function importDrop(files) {
    if (!files.length) return
    if (files.length > 8 || files.some((file) => !file.size || file.size > 100 * 1024 * 1024)) {
      notify('Choose up to eight files, between 1 byte and 100 MB each.')
      return
    }
    const payload = await Promise.all(
      files.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })),
    )
    await addToChat(await call('drop', { files: payload }))
    await reload()
  }

  function edit(image, id) {
    setReference({ image: dataUrl(image), id })
    setCreated(null)
    setTab('image')
  }

  async function selectReference(file) {
    if (!file) return
    if (!file.type.startsWith('image/') || file.size > 16 * 1024 * 1024) {
      notify('Choose an image under 16 MB.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => setReference({ image: String(reader.result) })
    reader.onerror = () => notify('The reference could not be read.')
    reader.readAsDataURL(file)
  }

  async function generate() {
    const image = reference?.id ? undefined : reference ? await imageBytes(reference.image) : undefined
    const mask = reference ? await maskEditor.current.pixels() : undefined
    const result = await call('generate', {
      prompt,
      size,
      referenceId: reference?.id,
      reference: image,
      mask,
    })
    if (!result || activeThread.current !== hub.t?.id) return
    setCreated(result)
    await reload()
  }

  async function saveCapture(attach) {
    const bytes = await editor.current.pixels()
    const result = await call('capture-save', { bytes, attach })
    if (!result) return
    if (attach) await addToChat(result)
    else notify('Screenshot saved to the library.')
    await reload()
  }

  async function attachCreated() {
    if (created.id) return addToChat(await call('reuse', { ids: [created.id] }))
    const bytes = await imageBytes(dataUrl(created.images[0]))
    return importDrop([new File([bytes], created.name, { type: created.images[0].mime })])
  }

  const matching = records.filter(({ name, purpose }) =>
    (name + ' ' + purpose).toLowerCase().includes(filter.toLowerCase()),
  )
  const versions = record ? records.filter(({ versionOf }) => versionOf === record.versionOf) : []
  return (
    <aside className="hub-media" aria-label="Media tools">
      <header className="hub-media-header">
        <h2>Media</h2>
        <button type="button" className="hub-media-icon" aria-label="Close media" onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <nav aria-label="Media views" className="hub-media-tabs">
        {tabs.map(({ id, label, Icon }) => (
          <button
            type="button"
            key={id}
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => setTab(id)}
          >
            <Icon size={15} aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>
      {op && (
        <div className="hub-media-status" role="status">
          {op}
        </div>
      )}
      <div className="hub-media-body">
        {tab === 'library' && (
          <section className="hub-media-library">
            <p className="hub-media-note">
              {temporary
                ? 'Attachments added to this temporary chat stay out of the library.'
                : 'Files added to regular chats are saved to this local library.'}
            </p>
            <div
              className={'hub-media-drop' + (dragging ? ' is-over' : '')}
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes('Files')) {
                  event.preventDefault()
                  setDragging(true)
                }
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault()
                event.stopPropagation()
                setDragging(false)
                run('Reading files…', () => importDrop(Array.from(event.dataTransfer.files)))
              }}
            >
              <FolderOpen size={21} aria-hidden="true" />
              <span>Drop files to attach</span>
              {!temporary && (
                <button
                  type="button"
                  disabled={!!op}
                  onClick={() =>
                    run('Importing files…', async () => {
                      const imported = await call('import')
                      await reload()
                      if (Array.isArray(imported) && imported[0]?.id) await openRecord(imported[0].id)
                    })
                  }
                >
                  Import files
                </button>
              )}
              {temporary && (
                <button
                  type="button"
                  disabled={!!op}
                  onClick={() => run('Reading files…', async () => addToChat(await call('pick')))}
                >
                  Choose files
                </button>
              )}
            </div>
            <label className="hub-media-field">
              <span>Search library</span>
              <input
                type="search"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="Search by name"
              />
            </label>
            {!matching.length && (
              <p className="hub-media-note">{records.length ? 'No files match.' : 'The library is empty.'}</p>
            )}
            {!!matching.length && (
              <ul className="hub-media-records">
                {matching.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-pressed={record?.id === item.id}
                      onClick={() => openRecord(item.id)}
                    >
                      {item.imageCount ? <Picture size={16} /> : <FolderOpen size={16} />}
                      <span>
                        <strong>{item.name}</strong>
                        <small>
                          {humanSize(item.bytes)} · {dates.format(item.createdAt)}
                        </small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {record && (
              <div className="hub-media-result">
                <h3>{record.name}</h3>
                {record.audio && (
                  <audio className="hub-media-full" controls src={dataUrl(record.audio)} preload="none" />
                )}
                {!!record.images.length && (
                  <div className="hub-media-frames">
                    {record.images.map((image, index) => (
                      <figure key={index}>
                        <img
                          src={dataUrl(image)}
                          loading="lazy"
                          alt={
                            image.timestamp == null ? record.name : 'Frame at ' + timestamp(image.timestamp)
                          }
                        />
                        {image.timestamp != null && <figcaption>{timestamp(image.timestamp)}</figcaption>}
                      </figure>
                    ))}
                  </div>
                )}
                {record.warnings.map((warning, index) => (
                  <p key={index} className="hub-media-note">
                    {warning}
                  </p>
                ))}
                {record.text && (
                  <details>
                    <summary>Extracted text</summary>
                    <pre>{record.text}</pre>
                    {record.previewClipped && <small>Export the text for the full extraction.</small>}
                  </details>
                )}
                <div className="hub-media-tools">
                  <button
                    type="button"
                    className="hub-media-primary"
                    disabled={!!op || !(record.text || record.images.length)}
                    onClick={() =>
                      run('Attaching file…', async () => addToChat(await call('reuse', { ids: [record.id] })))
                    }
                  >
                    Attach to chat
                  </button>
                  {record.images.length === 1 && record.images[0].timestamp == null && (
                    <button type="button" onClick={() => edit(record.images[0], record.id)}>
                      Use as reference
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!!op}
                    onClick={() => run('Exporting…', () => call('export', { id: record.id }))}
                  >
                    Export original
                  </button>
                  {record.text && (
                    <button
                      type="button"
                      disabled={!!op}
                      onClick={() =>
                        run('Exporting text…', () => call('export', { id: record.id, text: true }))
                      }
                    >
                      Export text
                    </button>
                  )}
                  <button type="button" onClick={() => setRemove(!remove)}>
                    Delete
                  </button>
                </div>
                {remove && (
                  <div role="alert" className="hub-media-confirm">
                    <p>Delete this file from the library?</p>
                    <button
                      type="button"
                      disabled={!!op}
                      onClick={() =>
                        run('Deleting file…', async () => {
                          if (await call('delete', { id: record.id })) {
                            setRecord(null)
                            setRemove(false)
                            await reload()
                          }
                        })
                      }
                    >
                      Delete file
                    </button>{' '}
                    <button type="button" onClick={() => setRemove(false)}>
                      Cancel
                    </button>
                  </div>
                )}
                {versions.length > 1 && (
                  <label className="hub-media-field">
                    <span>Versions</span>
                    <select value={record.id} onChange={(event) => openRecord(event.target.value)}>
                      {versions.map((version) => (
                        <option key={version.id} value={version.id}>
                          {dates.format(version.createdAt)} · {version.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}
          </section>
        )}
        {tab === 'image' && (
          <section>
            <p className="hub-media-note">
              {temporary
                ? 'Generated images stay out of the library in this chat.'
                : 'Images and edits are saved as separate versions in the local library.'}{' '}
              <button type="button" className="hub-media-inline" onClick={() => setTab('settings')}>
                Image server settings
              </button>
            </p>
            <label className="hub-media-field">
              <span>{reference ? 'Describe the edit' : 'Describe the image'}</span>
              <textarea
                value={prompt}
                rows={4}
                maxLength={12000}
                placeholder={
                  reference ? 'Change the wall color to blue' : 'A flash photo of a rainy street at night'
                }
                onChange={(event) => setPrompt(event.target.value)}
              />
            </label>
            <div className="hub-media-tools">
              <select aria-label="Image size" value={size} onChange={(event) => setSize(event.target.value)}>
                {['512x512', '768x768', '1024x1024', '1024x1536', '1536x1024'].map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
              <button type="button" disabled={!!op} onClick={() => referencePicker.current.click()}>
                Choose reference
              </button>
              <input
                type="file"
                hidden
                ref={referencePicker}
                accept="image/*"
                onChange={(event) => {
                  selectReference(event.target.files[0])
                  event.target.value = ''
                }}
              />
              {reference && (
                <button type="button" disabled={!!op} onClick={() => setReference(null)}>
                  Remove reference
                </button>
              )}
            </div>
            {reference && <ImageEditor src={reference.image} ref={maskEditor} mask />}
            <div className="hub-media-tools">
              <button
                type="button"
                className="hub-media-primary"
                disabled={!!op || !prompt.trim()}
                onClick={() => run(reference ? 'Editing image…' : 'Generating image…', generate)}
              >
                {reference ? 'Run edit' : 'Generate image'}
              </button>
            </div>
            {created && (
              <div className="hub-media-result">
                <img className="hub-media-full" src={dataUrl(created.images[0])} alt="Generated image" />
                <div className="hub-media-tools">
                  <button
                    type="button"
                    disabled={!!op}
                    onClick={() => run('Attaching image…', attachCreated)}
                  >
                    Attach to chat
                  </button>
                  <button type="button" disabled={!!op} onClick={() => edit(created.images[0], created.id)}>
                    Edit another version
                  </button>
                  {created.id && (
                    <button
                      type="button"
                      disabled={!!op}
                      onClick={() => run('Exporting image…', () => call('export', { id: created.id }))}
                    >
                      Export image
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        )}
        {tab === 'capture' && (
          <section>
            <p className="hub-media-note">
              Choose a display or window. Review the screenshot and use Redact to cover private details before
              attaching.
            </p>
            {!captured && (
              <div className="hub-media-tools">
                <button
                  type="button"
                  disabled={!!op}
                  onClick={() =>
                    run('Finding displays and windows…', async () => {
                      const list = await call('capture-list')
                      if (Array.isArray(list)) {
                        setSources(list)
                        if (!list.length) notify('No screens or windows are available for capture.')
                      }
                    })
                  }
                >
                  {sources.length ? 'Refresh sources' : 'Choose source'}
                </button>
              </div>
            )}
            {!captured && (
              <div className="hub-media-sources">
                {sources.map((source) => (
                  <button
                    type="button"
                    disabled={!!op}
                    key={source.id}
                    onClick={() =>
                      run('Capturing screenshot…', async () => {
                        const image = await call('capture', { id: source.id })
                        if (image) setCaptured(image)
                      })
                    }
                  >
                    <img src={source.image} alt="" />
                    <span>{source.name}</span>
                    <small>{source.type}</small>
                  </button>
                ))}
              </div>
            )}
            {captured && (
              <div>
                <ImageEditor src={captured} ref={editor} onReady={setCaptureReady} />
                <div className="hub-media-tools">
                  <button
                    type="button"
                    className="hub-media-primary"
                    disabled={!!op || !captureReady}
                    onClick={() => run('Attaching screenshot…', () => saveCapture(true))}
                  >
                    Attach screenshot
                  </button>
                  {!temporary && (
                    <button
                      type="button"
                      disabled={!!op || !captureReady}
                      onClick={() => run('Saving screenshot…', () => saveCapture(false))}
                    >
                      Save to library
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!!op}
                    onClick={() => {
                      setCaptured('')
                      setCaptureReady(false)
                    }}
                  >
                    Choose another source
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
        {tab === 'settings' && settings && (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              run('Saving settings…', async () => {
                const saved = await call('config-save', settings)
                if (saved) {
                  setSettings(saved)
                  notify('Media settings saved.')
                }
              })
            }}
          >
            <h3>Local image server</h3>
            <p className="hub-media-note">
              Use an OpenAI-compatible image server running on this computer. The server must support editing
              to use a reference or mask.
            </p>
            {[
              ['endpoint', 'Server API base URL', 'http://127.0.0.1:7860/v1'],
              ['imageModel', 'Model name', 'Model configured in your server'],
              ['ffmpeg', 'FFmpeg executable path', 'Full path to your FFmpeg binary'],
              ['whisper', 'whisper.cpp executable path', 'Full path to whisper-cli'],
              ['whisperModel', 'whisper.cpp model path', 'Full path to a local model file'],
            ].map(([id, label, placeholder], index) => (
              <React.Fragment key={id}>
                {index === 2 && (
                  <>
                    <h3>Audio and video</h3>
                    <p className="hub-media-note">
                      Common formats work out of the box. Windows speech can transcribe up to 30 minutes
                      locally. For more formats, select FFmpeg with FFprobe beside it. Add both whisper.cpp
                      paths to use Whisper instead.
                    </p>
                  </>
                )}
                <label className="hub-media-field">
                  <span>{label}</span>
                  <input
                    type="text"
                    value={settings[id]}
                    placeholder={placeholder}
                    onChange={(event) => setSettings({ ...settings, [id]: event.target.value })}
                  />
                </label>
              </React.Fragment>
            ))}
            <label className="hub-media-check">
              <input
                type="checkbox"
                checked={settings.ocrImages}
                onChange={(event) => setSettings({ ...settings, ocrImages: event.target.checked })}
              />
              Read text in uploaded images with English OCR
            </label>
            <button type="submit" className="hub-media-primary" disabled={!!op}>
              Save settings
            </button>
          </form>
        )}
      </div>
    </aside>
  )
}
