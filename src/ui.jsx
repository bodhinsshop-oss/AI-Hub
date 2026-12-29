import React, { useEffect, useRef, memo, createContext, useContext } from 'react'
import { Sparkles, Columns2, UsersRound, MousePointer2, X, Loader2 } from 'lucide-react'
import { markBranches, markNodes } from './brand.mjs'
import hubMark from './hub-mark.svg'
export const Context = createContext(null)
export const useHub = () => useContext(Context)
export const cx = (...items) => items.filter(Boolean).join(' ')
export const modeInfo = {
  auto: [RouteMark, 'Auto', 'Let AI Hub choose and delegate'],
  manual: [MousePointer2, 'Manual', 'Keep one model in charge'],
  compare: [Columns2, 'Compare', 'See independent answers together'],
  team: [UsersRound, 'Team', 'Work together on one answer'],
}
export const priceType = { plan: 'Subscription', api: 'Metered API', local: 'Local' }
export const permissionNames = {
  list: 'List files',
  read: 'Read files',
  write: 'Write files',
  terminal: 'Terminal',
  browser: 'Open websites',
  web: 'Read web pages',
  app: 'Launch apps',
}
export const formatModel = (m) =>
  m?.name
    ?.replace(/^gpt-/i, 'GPT-')
    .replace(/-(astra|sol|luna)$/i, (_, v) => ' ' + v[0].toUpperCase() + v.slice(1)) || 'Choose model'
export const visibleTime = (ms) => (ms < 1000 ? Math.max(1, ms) + 'ms' : (ms / 1000).toFixed(1) + 's')
export function RouteMark({ size = 24, className = '' }) {
  return (
    <svg width={size} height={size} className={className} viewBox="0 0 64 64" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round">
        {markBranches.map((path) => (
          <path key={path} d={path} />
        ))}
      </g>
      {markNodes.map(([x, y]) => (
        <circle key={`${x},${y}`} cx={x} cy={y} r="4.5" fill="currentColor" />
      ))}
    </svg>
  )
}
export function Brand({ size = 32, className = '' }) {
  return <img className={cx('brand', className)} width={size} height={size} src={hubMark} alt="" />
}
export const RouteSignal = memo(function RouteSignal() {
  const routes = [
    'M30 70H117C157 70 156 30 196 30H262',
    'M30 70H262',
    'M30 70H117C157 70 156 110 196 110H262',
  ]
  return (
    <div className="routeSignal" aria-hidden="true">
      <svg viewBox="0 0 292 140">
        <defs>
          <pattern id="signal-grid" width="16" height="16" patternUnits="userSpaceOnUse" x="2" y="6">
            <circle cx="0.8" cy="0.8" r="0.8" fill="currentColor" />
          </pattern>
          <radialGradient id="signal-mask-fill">
            <stop offset=".45" stopColor="white" />
            <stop offset="1" stopColor="black" />
          </radialGradient>
          <mask id="signal-mask">
            <rect width="292" height="140" fill="url(#signal-mask-fill)" />
          </mask>
        </defs>
        <rect
          className="signalGrid"
          width="292"
          height="140"
          fill="url(#signal-grid)"
          mask="url(#signal-mask)"
        />
        <g className="signalBranches" fill="none" strokeWidth="1.5" strokeLinecap="round">
          {routes.map((path) => (
            <path key={path} d={path} />
          ))}
          <path className="signalActive" d={routes[1]} />
          <path className="signalPulse" d={routes[1]} pathLength="100" />
        </g>
        <g className="signalRings">
          <circle cx="30" cy="70" r="14" />
          <circle cx="262" cy="30" r="10" />
          <circle cx="262" cy="70" r="14" />
          <circle cx="262" cy="110" r="10" />
        </g>
        <g className="signalNodes">
          <circle className="signalLive" cx="30" cy="70" r="5" />
          <circle cx="262" cy="30" r="3.5" />
          <circle className="signalLive" cx="262" cy="70" r="5" />
          <circle cx="262" cy="110" r="3.5" />
        </g>
      </svg>
    </div>
  )
})
export function IconButton({ label, children, className, ...props }) {
  return (
    <button type="button" aria-label={label} title={label} className={cx('icon', className)} {...props}>
      {children}
    </button>
  )
}
export function Toggle({ checked, onChange, label, disabled = false }) {
  return (
    <button
      type="button"
      aria-label={label}
      role="switch"
      disabled={disabled}
      aria-checked={!!checked}
      className={cx('toggle', checked && 'on')}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  )
}
export function Dot({ status }) {
  return <span className={'dot ' + status} />
}
export function ProviderMark({ type = '', size = 28 }) {
  const def = {
    ollama: ['O', '#252525'],
    lmstudio: ['LM', '#7464bf'],
    codex: ['C', '#168369'],
    openai: ['O', '#222'],
    anthropic: ['A', '#cf6945'],
    'claude-cli': ['C', '#ca6545'],
    gemini: ['G', '#586deb'],
    grok: ['G', '#222'],
    deepseek: ['D', '#466df1'],
    custom: ['+', '#6a7583'],
  }[type] || ['AI', '#ca613d']
  return (
    <span
      className="providerMark"
      style={{ width: size, height: size, background: def[1], fontSize: size * 0.46 }}
    >
      {type === 'gemini' ? (
        <Sparkles size={size * 0.58} fill="white" />
      ) : type === 'codex' ? (
        <svg
          width={size * 0.76}
          height={size * 0.76}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        >
          <path d="M7 9l3 3-3 3m5 0h5" />
          <rect x="2.5" y="4" width="19" height="16" rx="6" />
        </svg>
      ) : type === 'ollama' ? (
        <svg
          viewBox="0 0 30 30"
          width={size * 0.84}
          fill="none"
          stroke="white"
          strokeWidth="1.6"
          strokeLinecap="round"
        >
          <path d="M7 21Q4 17 8 12Q6 1 10 4L13 10Q15 9 17 10L20 4Q24 1 22 12Q26 17 23 21Q15 28 7 21Z" />
          <path d="M11 15v.7m8-.7v.7M14 19h2m-1 0v2" />
        </svg>
      ) : (
        def[0]
      )}
    </span>
  )
}
export function Modal({ title, onClose, children, className = '', footer, wide }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current,
      old = document.activeElement
    const focus = el.querySelector('[data-focus]') || el
    focus.focus()
    function trap(e) {
      if (e.key !== 'Tab') return
      const list = Array.from(
        el.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea,select,[tabindex="0"]'),
      ).filter((i) => i.offsetParent !== null)
      if (!list.length) return
      if (e.shiftKey && (document.activeElement === list[0] || document.activeElement === el)) {
        e.preventDefault()
        list.at(-1).focus()
      }
      if (!e.shiftKey && document.activeElement === list.at(-1)) {
        e.preventDefault()
        list[0].focus()
      }
    }
    el.addEventListener('keydown', trap)
    return () => {
      el.removeEventListener('keydown', trap)
      old?.focus?.()
    }
  }, [])
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.()
      }}
    >
      <section
        ref={ref}
        tabIndex={-1}
        className={cx('modal', wide && 'wide', className)}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          {onClose && (
            <IconButton label="Close" onClick={onClose}>
              <X />
            </IconButton>
          )}
        </header>
        {children}
        {footer && <footer>{footer}</footer>}
      </section>
    </div>
  )
}
export function Status({ value }) {
  return (
    <span className="status">
      <Dot status={value} />
      {{ ready: 'Connected', checking: 'Checking', idle: 'Off', error: 'Offline' }[value] || value}
    </span>
  )
}
export function Row({ title, hint, children, className }) {
  return (
    <div className={cx('row', className)}>
      <div>
        <b>{title}</b>
        {hint && <small>{hint}</small>}
      </div>
      {children}
    </div>
  )
}
export function Loader() {
  return <Loader2 className="spin" aria-label="Working" />
}
export function Choice({ value, options, onChange, label, ...props }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} {...props}>
      {Object.entries(options).map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </select>
  )
}
