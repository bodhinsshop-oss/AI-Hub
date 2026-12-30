import React, { Children, isValidElement, memo, useEffect, useId, useMemo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import gfm from 'remark-gfm'
import math from 'remark-math'
import rehypeKatex from 'rehype-katex'
import hljs from 'highlight.js/lib/core'
import javascript from 'highlight.js/lib/languages/javascript'
import python from 'highlight.js/lib/languages/python'
import json from 'highlight.js/lib/languages/json'
import css from 'highlight.js/lib/languages/css'
import bash from 'highlight.js/lib/languages/bash'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import { ArrowUpRight, Check, Copy, SquarePen } from 'lucide-react'
import { useHub } from '../ui.jsx'
import 'katex/dist/katex.min.css'
import './studio.css'

for (const [name, language] of Object.entries({ javascript, python, json, css, bash, typescript, xml })) {
  hljs.registerLanguage(name, language)
}

export function Chart({ labels, values, title }) {
  const [selected, select] = useState(null)
  const highest = values.reduce((high, value) => Math.max(high, Math.abs(value)), 0) || 1
  const hasNegative = values.some((value) => value < 0)
  return (
    <figure className="studioChart">
      {title && <figcaption>{title}</figcaption>}
      <div className="studioChartRows">
        {values.map((value, index) => {
          const name = labels[index]
          const width = (Math.abs(value) / highest) * (hasNegative ? 50 : 100)
          const start = hasNegative ? (value < 0 ? 50 - width : 50) : 0
          return (
            <button
              type="button"
              className="studioChartRow"
              aria-pressed={selected === index}
              key={index}
              title={name + ' · ' + value}
              onClick={() => select(index === selected ? null : index)}
            >
              <span>{name}</span>
              <span className="studioChartTrack" aria-hidden="true">
                <i style={{ left: start + '%', width: width + '%' }} />
              </span>
              <span>{Number(value.toPrecision(7)).toLocaleString()}</span>
            </button>
          )
        })}
      </div>
      {selected !== null && values[selected] !== undefined && (
        <output>
          {labels[selected]} · {values[selected]}
        </output>
      )}
    </figure>
  )
}

function textOf(node) {
  if (isValidElement(node)) return textOf(node.props.children)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return typeof node === 'string' || typeof node === 'number' ? String(node) : ''
}

function numberOf(text) {
  const trimmed = text.trim()
  if (!/^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(trimmed)) return NaN
  return Number(trimmed.replaceAll(',', ''))
}

function Table({ children }) {
  const [sort, setSort] = useState(null)
  const [showChart, setShowChart] = useState(false)
  const [column, setColumn] = useState(null)
  const sections = Children.toArray(children)
  const head = sections.find((item) => item.type === 'thead')
  const body = sections.find((item) => item.type === 'tbody')
  const firstRow = Children.toArray(head?.props.children)[0]
  const headers = Children.toArray(firstRow?.props.children)
  const rows = Children.toArray(body?.props.children)
  const textRows = rows.map((row) => Children.toArray(row.props.children).map(textOf))
  const numericColumns = headers.flatMap((_, index) =>
    rows.length && textRows.every((row) => Number.isFinite(numberOf(row[index] || ''))) ? [index] : [],
  )
  const order = rows.map((_, index) => index)
  if (sort && headers[sort.index]) {
    const numeric = numericColumns.includes(sort.index)
    order.sort((a, b) => {
      const left = textRows[a][sort.index] || ''
      const right = textRows[b][sort.index] || ''
      return sort.direction * (numeric ? numberOf(left) - numberOf(right) : left.localeCompare(right))
    })
  }
  const selected = numericColumns.includes(column) ? column : numericColumns[0]
  const labelColumn = headers.findIndex((_, index) => !numericColumns.includes(index))
  return (
    <div className="studioTable">
      {numericColumns.length > 0 && (
        <div className="studioTableActions">
          <button type="button" onClick={() => setShowChart(!showChart)} aria-pressed={showChart}>
            {showChart ? 'Table' : 'Chart'}
          </button>
          {showChart && (
            <select
              aria-label="Chart column"
              value={selected}
              onChange={(event) => setColumn(Number(event.target.value))}
            >
              {numericColumns.map((index) => (
                <option key={index} value={index}>
                  {textOf(headers[index])}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {showChart && selected !== undefined ? (
        <Chart
          title={textOf(headers[selected])}
          labels={order.slice(0, 100).map((index) => textRows[index][labelColumn] || 'Row ' + (index + 1))}
          values={order.slice(0, 100).map((index) => numberOf(textRows[index][selected]))}
        />
      ) : (
        <div className="tableWrap" tabIndex={0} aria-label="Scrollable data table">
          <table>
            <thead>
              <tr>
                {headers.map((header, index) => (
                  <th
                    key={header.key}
                    scope="col"
                    aria-sort={
                      sort?.index === index ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'
                    }
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSort({
                          index,
                          direction: sort?.index === index ? -sort.direction : 1,
                        })
                      }
                    >
                      {header.props.children}{' '}
                      <span aria-hidden="true">
                        {sort?.index === index ? (sort.direction === 1 ? '↑' : '↓') : '↕'}
                      </span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>{order.map((index) => rows[index])}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}

let diagramQueue = Promise.resolve()
let diagramRenderer
function Diagram({ text }) {
  const id = 'studio-diagram-' + useId().replace(/[^a-z0-9_-]/gi, '')
  const [result, setResult] = useState(null)
  useEffect(() => {
    let active = true
    diagramQueue = diagramQueue.then(async () => {
      if (!active) return
      try {
        if (text.length > 16000 || /%%\{|^\s*---|\b(?:href|src|url)\s*[:=(]|\bclick\s/i.test(text)) {
          throw new Error('This diagram uses unsupported configuration or links.')
        }
        if (!diagramRenderer) {
          const [{ default: mermaid }, { default: sanitize }] = await Promise.all([
            import('mermaid'),
            import('dompurify'),
          ])
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            maxTextSize: 16000,
            maxEdges: 130,
            htmlLabels: false,
            flowchart: { htmlLabels: false },
          })
          diagramRenderer = { mermaid, sanitize }
        }
        const { mermaid, sanitize } = diagramRenderer
        const { svg } = await mermaid.render(id, text)
        const markup = sanitize.sanitize(svg, {
          USE_PROFILES: { svg: true, svgFilters: true },
          FORBID_TAGS: ['a', 'image', 'foreignObject', 'style', 'script'],
          FORBID_ATTR: ['style'],
        })
        if (active) setResult({ text, markup })
      } catch {
        if (active) setResult({ text, error: 'Diagram could not be rendered.' })
      }
    })
    return () => {
      active = false
    }
  }, [id, text])
  return result?.text === text && result.markup ? (
    <div className="studioDiagram" dangerouslySetInnerHTML={{ __html: result.markup }} />
  ) : (
    <p className="studioHint">{result?.text === text ? result.error : 'Rendering diagram…'}</p>
  )
}

function Code({ children }) {
  const hub = useHub()
  const [copied, setCopied] = useState(false)
  const [open, setOpen] = useState(true)
  const text = String(children?.props?.children || '').replace(/\n$/, '')
  const lang = children?.props?.className?.split('language-')[1] || 'text'
  const markup = useMemo(
    () =>
      text.length < 50000 && hljs.getLanguage(lang)
        ? hljs.highlight(text, { language: lang, ignoreIllegals: true }).value
        : null,
    [text, lang],
  )
  return (
    <div className="codeBlock studioCode">
      {lang === 'mermaid' && <Diagram text={text} />}
      <header>
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? '▾' : '▸'} {lang}
        </button>
        <span className="studioCodeActions">
          {hub?.openPanel && (
            <button
              type="button"
              title="Open in Canvas"
              aria-label="Open in Canvas"
              onClick={() =>
                hub.openPanel('studio', {
                  text,
                  language: lang,
                  title: lang === 'mermaid' ? 'Diagram' : 'Code block',
                })
              }
            >
              <SquarePen size={14} />
            </button>
          )}
          <button
            type="button"
            title={copied ? 'Copied' : 'Copy code'}
            aria-label={copied ? 'Copied' : 'Copy code'}
            onClick={async () => {
              try {
                const result = await window.hub.invoke('copy', { text })
                if (!result?.ok) throw new Error()
                setCopied(true)
                setTimeout(() => setCopied(false), 1300)
              } catch {
                hub?.notify?.('Clipboard unavailable.')
              }
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </span>
      </header>
      {open && (
        <pre>{markup ? <code dangerouslySetInnerHTML={{ __html: markup }} /> : <code>{text}</code>}</pre>
      )}
    </div>
  )
}

const defaultComponents = {
  pre: Code,
  table: Table,
  img: ({ alt }) => <i>{alt || 'Remote image hidden'}</i>,
  a: ({ href, children }) =>
    href?.startsWith('https://') ? (
      <a
        href={href}
        onClick={(event) => {
          event.preventDefault()
          window.hub?.invoke('link', { url: href })
        }}
      >
        {children} <ArrowUpRight size={13} />
      </a>
    ) : (
      <span>{children}</span>
    ),
}
const remarkPlugins = [gfm, math]
const defaultRehype = [[rehypeKatex, { trust: false, strict: 'ignore', maxExpand: 300, maxSize: 12 }]]

export const RichMessage = memo(function RichMessage({ text, rehypePlugins = [], components = {} }) {
  return (
    <div className="markdown studioRich">
      <ReactMarkdown
        skipHtml
        remarkPlugins={remarkPlugins}
        rehypePlugins={[...defaultRehype, ...rehypePlugins]}
        components={{ ...defaultComponents, ...components }}
      >
        {String(text ?? '')}
      </ReactMarkdown>
    </div>
  )
})
