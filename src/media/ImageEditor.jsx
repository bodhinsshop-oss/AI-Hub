import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'

export async function canvasBytes(canvas) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('The image could not be flattened.')
  return new Uint8Array(await blob.arrayBuffer())
}

const initialView = { crop: null, marks: [] }
const initialCoordinates = { x: '', y: '', w: '', h: '' }

export const ImageEditor = forwardRef(function ImageEditor({ src, mask = false, onReady }, ref) {
  const canvasRef = useRef()
  const baseRef = useRef()
  const dragRef = useRef(null)
  const [views, setViews] = useState([initialView])
  const [tool, setTool] = useState(mask ? 'mask' : 'crop')
  const [label, setLabel] = useState('')
  const [color, setColor] = useState('#ef334f')
  const [ready, setReady] = useState(false)
  const [selection, setSelection] = useState(null)
  const [drag, setDrag] = useState(null)
  const [coordinates, setCoordinates] = useState(initialCoordinates)
  const [fault, setFault] = useState('')
  const view = views.at(-1)

  useEffect(() => {
    const image = new Image()
    setReady(false)
    setFault('')
    setViews([initialView])
    setSelection(null)
    setDrag(null)
    setCoordinates(initialCoordinates)
    dragRef.current = null
    onReady?.(false)
    image.onload = () => {
      baseRef.current = image
      setReady(true)
      onReady?.(true)
    }
    image.onerror = () => setFault('This image cannot be opened.')
    image.src = src
    return () => {
      image.onload = image.onerror = null
    }
  }, [src])

  useImperativeHandle(
    ref,
    () => ({
      async pixels() {
        if (!ready || !baseRef.current) throw new Error('Wait for the preview to load.')
        if (selection) throw new Error('Apply the selected crop before saving.')
        if (dragRef.current) throw new Error('Finish the current selection before saving.')
        const output = document.createElement('canvas')
        if (mask && !view.marks.length) return null
        paint(output, baseRef.current, view, { outputMask: mask })
        return canvasBytes(output)
      },
    }),
    [mask, ready, selection, view],
  )

  useEffect(() => {
    if (!ready || !baseRef.current) return
    paint(canvasRef.current, baseRef.current, view, { selection, drag })
  }, [ready, view, selection, drag])

  function getPoint(event) {
    const canvas = canvasRef.current
    const box = canvas.getBoundingClientRect()
    const left = box.left + canvas.clientLeft
    const top = box.top + canvas.clientTop
    return {
      x: Math.max(0, Math.min(canvas.width, ((event.clientX - left) * canvas.width) / canvas.clientWidth)),
      y: Math.max(0, Math.min(canvas.height, ((event.clientY - top) * canvas.height) / canvas.clientHeight)),
    }
  }

  function commit(mark) {
    setFault('')
    if (tool === 'crop') setSelection(mark)
    else
      setViews((items) => {
        const current = items.at(-1)
        return [...items, { ...current, marks: [...current.marks, mark] }]
      })
  }

  function begin(event) {
    if (!ready || event.button !== 0) return
    if (tool === 'text') {
      if (label.trim()) commitLabel(getPoint(event))
      return
    }
    dragRef.current = getPoint(event)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function commitLabel(point) {
    commit({
      x: Math.floor(point.x) + (view.crop?.x || 0),
      y: Math.floor(point.y) + (view.crop?.y || 0),
      tool,
      label: label.trim(),
      color,
    })
  }

  function move(event, finish = false) {
    const initial = dragRef.current
    if (!initial) return
    const pointer = getPoint(event)
    const x = Math.floor(Math.min(initial.x, pointer.x))
    const y = Math.floor(Math.min(initial.y, pointer.y))
    const mark = {
      x: x + (view.crop?.x || 0),
      y: y + (view.crop?.y || 0),
      w: Math.ceil(Math.max(initial.x, pointer.x)) - x,
      h: Math.ceil(Math.max(initial.y, pointer.y)) - y,
      tool,
      color,
    }
    if (!finish) {
      setDrag(mark)
      return
    }
    dragRef.current = null
    setDrag(null)
    if (mark.w >= 2 && mark.h >= 2) commit(mark)
  }

  function applyCoordinates() {
    const canvas = canvasRef.current
    const { x, y, w, h } = Object.fromEntries(
      Object.entries(coordinates).map(([key, value]) => [key, value === '' ? NaN : Number(value)]),
    )
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 0 ||
      y < 0 ||
      x >= canvas.width ||
      y >= canvas.height
    ) {
      setFault('Enter a start position within the image.')
      return
    }
    if (tool === 'text') {
      if (!label.trim()) {
        setFault('Enter the label text first.')
        return
      }
      commitLabel({ x, y })
      return
    }
    if (
      !Number.isInteger(w) ||
      !Number.isInteger(h) ||
      w < 2 ||
      h < 2 ||
      x + w > canvas.width ||
      y + h > canvas.height
    ) {
      setFault('Enter a width and height of at least 2 pixels that fit within the image.')
      return
    }
    commit({ x: x + (view.crop?.x || 0), y: y + (view.crop?.y || 0), w, h, tool, color })
  }

  function crop() {
    setViews((items) => [...items, { ...items.at(-1), crop: selection }])
    setSelection(null)
    setCoordinates(initialCoordinates)
  }

  function undo() {
    if (selection) setSelection(null)
    else setViews((items) => (items.length > 1 ? items.slice(0, -1) : items))
  }

  return (
    <div className="hub-media-editor">
      {fault && <p role="alert">{fault}</p>}
      <div className="hub-media-tools">
        {!mask &&
          [
            ['crop', 'Crop'],
            ['outline', 'Box'],
            ['text', 'Label'],
            ['redact', 'Redact'],
          ].map(([id, name]) => (
            <button type="button" key={id} onClick={() => setTool(id)} aria-pressed={tool === id}>
              {name}
            </button>
          ))}
        {mask && <span>Drag over each area you want the model to edit.</span>}
        <button type="button" onClick={undo} disabled={!selection && views.length < 2}>
          Undo
        </button>
        {selection && (
          <button type="button" onClick={crop}>
            Apply crop
          </button>
        )}
        {!mask && (tool === 'outline' || tool === 'text') && (
          <input
            type="color"
            aria-label="Annotation color"
            value={color}
            onChange={(event) => setColor(event.target.value)}
          />
        )}
        {!mask && tool === 'text' && (
          <input
            type="text"
            aria-label="Label text"
            placeholder="Type a label, then click the image"
            value={label}
            maxLength={120}
            onChange={(event) => setLabel(event.target.value)}
          />
        )}
      </div>
      <canvas
        hidden={!ready}
        aria-label={mask ? 'Edit mask' : 'Screenshot preview'}
        ref={canvasRef}
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={(event) => move(event, true)}
        onPointerCancel={() => {
          dragRef.current = null
          setDrag(null)
        }}
      />
      {ready && (
        <details className="hub-media-coordinates">
          <summary>Enter position in pixels</summary>
          <p className="hub-media-note">
            {view.crop?.w ?? baseRef.current.naturalWidth} × {view.crop?.h ?? baseRef.current.naturalHeight}{' '}
            pixels. Position starts at the top left.
          </p>
          <div className="hub-media-tools">
            {Object.entries({
              x: 'Left',
              y: 'Top',
              ...(tool === 'text' ? {} : { w: 'Width', h: 'Height' }),
            }).map(([key, name]) => (
              <label key={key}>
                {name}
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={coordinates[key]}
                  onChange={(event) => setCoordinates({ ...coordinates, [key]: event.target.value })}
                />
              </label>
            ))}
            <button type="button" onClick={applyCoordinates}>
              Set {tool === 'crop' ? 'crop selection' : tool === 'redact' ? 'redaction' : tool}
            </button>
          </div>
        </details>
      )}
    </div>
  )
})

function paint(output, base, view, { outputMask = false, selection, drag }) {
  const { x, y, w, h } = view.crop || { x: 0, y: 0, w: base.naturalWidth, h: base.naturalHeight }
  output.width = w
  output.height = h
  const context = output.getContext('2d')
  if (outputMask) {
    // Transparent pixels tell the image API which regions to edit.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, w, h)
    for (const mark of view.marks) context.clearRect(mark.x - x, mark.y - y, mark.w, mark.h)
    return
  }
  context.drawImage(base, x, y, w, h, 0, 0, w, h)
  context.translate(-x, -y)
  for (const mark of view.marks) drawMark(context, mark)
  if (selection) drawMark(context, selection)
  if (drag) drawMark(context, drag)
}

function drawMark(context, { x, y, w, h, tool, label, color }) {
  const width = Math.max(3, context.canvas.width / 450)
  context.save()
  context.lineWidth = width
  if (tool === 'crop') {
    context.strokeStyle = '#fff'
    context.shadowColor = '#000'
    context.shadowBlur = 4
    context.setLineDash([width * 3, width * 3])
    context.strokeRect(x, y, w, h)
  } else if (tool === 'outline') {
    context.strokeStyle = color
    context.strokeRect(x, y, w, h)
  } else if (tool === 'text') {
    context.font = '600 ' + Math.max(18, width * 7) + 'px sans-serif'
    context.textBaseline = 'top'
    context.strokeStyle = '#000'
    context.strokeText(label, x, y)
    context.fillStyle = color
    context.fillText(label, x, y)
  } else {
    context.fillStyle = tool === 'mask' ? '#b62987a0' : '#000'
    context.fillRect(x, y, w, h)
  }
  context.restore()
}
