import { supportsVision } from '../desktop/workspace/vision.mjs'
import React, { useState } from 'react'
import {
  Settings,
  Monitor,
  LockKeyhole,
  ShieldCheck,
  ChevronRight,
  Wallet,
  Plug,
  Plus,
  RefreshCw,
  ExternalLink,
  Sun,
  Moon,
  Check,
  Info,
  ArrowLeft,
  Search,
  Cpu,
} from 'lucide-react'
import {
  useHub,
  cx,
  Modal,
  ProviderMark,
  Status,
  Choice,
  Toggle,
  Row,
  permissionNames,
  formatModel,
  priceType,
} from './ui.jsx'
import { capabilities, cliTypes, costText } from '../desktop/policy.mjs'
import { Ghost, PhantomSettings } from './Phantom.jsx'
import canopyCloud from './canopy-cloud.svg'

const sections = {
  General: Settings,
  Connections: Plug,
  Models: Cpu,
  Phantom: Ghost,
  Usage: Wallet,
  Permissions: ShieldCheck,
}
const apiHelp = {
  codex:
    'Uses your ChatGPT sign-in through the official Codex CLI. Run codex login in your terminal, then refresh. Model availability depends on your plan.',
  'claude-cli':
    'Uses the official Claude Code installation. Sign in with your Claude subscription in Claude Code, then refresh.',
  ollama:
    'Start Ollama and install a chat model. Only verified local models are eligible for local-only requests.',
  lmstudio: 'Start the local server in LM Studio’s Developer tab. Use its base address without /v1.',
  custom: 'Enter an OpenAI-compatible chat endpoint including /v1. Custom endpoints are treated as external.',
  openai: 'Uses OpenAI API billing. For a ChatGPT plan, use the separate ChatGPT connection.',
  anthropic: 'Uses Anthropic API billing. For a Claude plan, use the separate Claude Code connection.',
}
const providerURLs = {
  codex: 'https://developers.openai.com/codex/cli',
  'claude-cli': 'https://code.claude.com/docs/en/quickstart',
  ollama: 'https://ollama.com/download',
  lmstudio: 'https://lmstudio.ai/',
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://console.anthropic.com/',
  gemini: 'https://aistudio.google.com/apikey',
  grok: 'https://console.x.ai/',
  deepseek: 'https://platform.deepseek.com/',
}
const accesses = { ask: 'Ask first', allow: 'Allow', deny: 'Deny' }
function General() {
  const { data, settings } = useHub()
  const s = data.settings
  const [name, setName] = useState(s.name)
  const [memory, setMemory] = useState(s.memory)
  return (
    <>
      <label className="field">
        Display name
        <input
          value={name}
          maxLength="50"
          placeholder="Your name"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => settings({ name })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.target.blur()
          }}
        />
      </label>
      <Row title="Appearance">
        <div className="segmented">
          {[
            [Sun, 'Light'],
            [Moon, 'Dark'],
            [Monitor, 'System'],
          ].map(([Icon, label]) => (
            <button
              key={label}
              className={cx(s.theme === label.toLowerCase() && 'active')}
              onClick={() => settings({ theme: label.toLowerCase() })}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
      </Row>
      <Row title="Reduce motion" hint="The system preference also applies.">
        <Toggle
          label="Reduce motion"
          checked={s.reducedMotion}
          onChange={(v) => settings({ reducedMotion: v })}
        />
      </Row>
      <h3>Memory</h3>
      <p>
        Preferences included in main requests, including cloud chats you approve. Leave out anything private.
      </p>
      <textarea
        aria-label="Memory"
        placeholder="For example, use short paragraphs and metric units."
        maxLength="5000"
        value={memory}
        onChange={(e) => setMemory(e.target.value)}
        onBlur={() => settings({ memory })}
      />
      <div className="flexLine">
        <small>{memory.length} / 5,000</small>
        <button
          className="btn"
          onClick={() => {
            settings({ memory, name })
          }}
        >
          Save preferences
        </button>
      </div>
      <div className="infoBox">
        <LockKeyhole />
        <div>
          <b>Stored on this device</b>
          <small>
            Chats, memory and preferences stay on this computer. API keys use your operating system’s secure
            storage.
          </small>
        </div>
      </div>
    </>
  )
}
function EditConnection({ p, back }) {
  const { invoke, notify } = useHub()
  const [key, setKey] = useState(''),
    [name, setName] = useState(p.name),
    [url, setUrl] = useState(p.baseUrl)
  const cli = cliTypes.includes(p.type),
    local = ['ollama', 'lmstudio'].includes(p.type)
  const [access, setAccess] = useState(p.access || 'ask')
  async function save(enabled) {
    const id = await invoke('provider', { id: p.id, name, baseUrl: url, key, access, enabled })
    if (id) {
      setKey('')
      back()
    }
  }
  return (
    <div className="editConnection">
      <button className="mutedLink" onClick={back}>
        <ArrowLeft />
        All connections
      </button>
      <div className="providerTitle">
        <ProviderMark type={p.type} size={36} />
        <b>{p.name || 'Custom API'}</b>
        {p.id && <Status value={p.status} />}
      </div>
      <p>{apiHelp[p.type] || 'Use a personal API key from this provider. Requests may incur charges.'}</p>
      {p.error && <div className="warningBox">{p.error}</div>}
      {cli && p.status === 'error' && p.error?.includes('Sign in') && (
        <button className="btn" onClick={() => invoke('signIn', { id: p.id })}>
          Sign in with {p.type === 'codex' ? 'ChatGPT' : 'Claude'}
          <ExternalLink />
        </button>
      )}
      {p.type === 'custom' && (
        <label className="field">
          Name
          <input placeholder="Provider name" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      {(local || p.type === 'custom') && (
        <label className="field">
          Base URL
          <input value={url} placeholder="https://example.com/v1" onChange={(e) => setUrl(e.target.value)} />
        </label>
      )}
      {!cli && (
        <label className="field">
          API key{local || p.type === 'custom' ? ' (optional)' : ''}
          <input
            type="password"
            autoComplete="off"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder={p.hasKey ? 'Saved securely · enter to replace' : 'Enter key'}
          />
        </label>
      )}
      {!local && (
        <Row title="Data sharing" hint="Applies to requests from all chats.">
          <Choice
            label="Data sharing"
            value={access}
            onChange={setAccess}
            options={{ ask: 'Ask first', allow: 'Allow', deny: 'Block' }}
          />
        </Row>
      )}
      {!local && !cli && (
        <p>
          API spending is off by default. Configure a limit under Usage and model prices under Models before
          sending requests.
        </p>
      )}
      {p.enabled && p.models.length > 0 && (
        <p>
          {p.models.length} chat models available. {cli ? 'The CLI may have additional usage limits.' : ''}
        </p>
      )}
      <div className="flexLine">
        {providerURLs[p.type] ? (
          <button className="mutedLink" onClick={() => invoke('link', { url: providerURLs[p.type] })}>
            Provider setup
            <ExternalLink />
          </button>
        ) : (
          <span />
        )}
        <button className="btn primary" onClick={() => save(true)}>
          {p.enabled ? 'Save & refresh' : 'Connect'}
        </button>
      </div>
      {p.id && (
        <div className="flexLine minorActions">
          {p.enabled && (
            <button className="mutedLink" onClick={() => save(false)}>
              Disconnect
            </button>
          )}
          {p.hasKey && (
            <button
              className="mutedLink dangerText"
              onClick={async () => {
                if (await invoke('provider', { id: p.id, forgetKey: true, enabled: false })) back()
              }}
            >
              Remove saved key
            </button>
          )}
        </div>
      )}
    </div>
  )
}
function Connections() {
  const { data, invoke, close, setCanopy } = useHub()
  const [edit, set] = useState(null)
  if (edit)
    return (
      <EditConnection
        key={edit}
        p={data.providers.find((x) => x.id === edit) || { type: 'custom', name: '', baseUrl: '' }}
        back={() => set(null)}
      />
    )
  return (
    <>
      <div className="flexLine">
        <p>Choose how each model connects and bills.</p>
        <button className="mutedLink" onClick={() => invoke('refresh', {})}>
          <RefreshCw />
          Refresh
        </button>
      </div>
      {['Local runtimes', 'Subscriptions', 'API connections'].map((group, i) => (
        <div key={i}>
          <h3>{group}</h3>
          {data.providers
            .filter(
              (p) => (['ollama', 'lmstudio'].includes(p.type) ? 0 : cliTypes.includes(p.type) ? 1 : 2) === i,
            )
            .map((p) => (
              <button
                className="connectionRow"
                key={p.id}
                onClick={() => set(p.id)}
                title={p.error || p.name}
              >
                <ProviderMark type={p.type} size={31} />
                <span>
                  <b>{p.name}</b>
                  <small>
                    {p.status === 'ready'
                      ? p.models.length + ' models' + (p.type === 'codex' ? ' · Codex CLI' : '')
                      : p.status === 'error'
                        ? p.type === 'lmstudio'
                          ? 'Start the local server'
                          : p.type === 'claude-cli'
                            ? 'Check CLI and sign-in'
                            : 'Check connection'
                        : i === 2
                          ? 'Personal API key'
                          : i === 1
                            ? 'Official CLI'
                            : 'On this computer'}
                  </small>
                </span>
                <Status value={p.status} />
                <ChevronRight />
              </button>
            ))}
        </div>
      ))}
      <button className="btn full" onClick={() => set('new')}>
        <Plus />
        Custom API connection
      </button>
      {data.platform === 'win32' && (
        <>
          <h3>Desktop assistant</h3>
          <button
            className="connectionRow"
            aria-label="Open Canopy in this chat"
            onClick={() => {
              close()
              setCanopy(true)
            }}
          >
            <img width="31" height="31" src={canopyCloud} alt="" />
            <span>
              <b>Canopy</b>
              <small>Read screen text on this PC or use Canopy’s saved Live connection</small>
            </span>
            <ChevronRight />
          </button>
        </>
      )}
    </>
  )
}
function EditModel({ model: m, back }) {
  const { data, invoke } = useHub()
  const [rule, set] = useState(data.settings.rules[m.key] || {})
  function setRate(k, v) {
    set({ ...rule, [k]: v === '' ? undefined : Math.max(0, Number(v)) })
  }
  return (
    <>
      <button className="mutedLink" onClick={back}>
        <ArrowLeft />
        All models
      </button>
      <div className="providerTitle">
        <ProviderMark type={m.type} />
        <b>{formatModel(m)}</b>
      </div>
      <small className="break">
        {m.id} · {priceType[m.billing]}
      </small>
      <Row title="Available to AI Hub">
        <Toggle label="Allow this model" checked={!rule.off} onChange={(v) => set({ ...rule, off: !v })} />
      </Row>
      {m.billing !== 'plan' && m.type !== 'deepseek' && (
        <Row
          title="Image input"
          hint="Enable only for models that can read pictures. Auto uses this setting for image attachments."
        >
          <Toggle
            label="Accept images"
            checked={rule.vision ?? supportsVision(m)}
            onChange={(v) => set({ ...rule, vision: v })}
          />
        </Row>
      )}
      {m.billing === 'api' && (
        <>
          <h3>Maximum prices in USD per million tokens</h3>
          <p>
            Set conservative rates for this model, including long-context rates. Check your provider before
            changing them. Estimates depend on these numbers.
          </p>
          {['inputRate', 'outputRate'].map((k, i) => (
            <Row key={k} title={i ? 'Output' : 'Input'}>
              <input
                aria-label={k}
                type="number"
                min="0"
                step="0.01"
                value={rule[k] ?? ''}
                placeholder="Unknown"
                onChange={(e) => setRate(k, e.target.value)}
              />
            </Row>
          ))}
        </>
      )}
      <div className="flexLine">
        <button
          className="btn"
          onClick={() => {
            invoke('rule', { key: m.key, value: null })
            back()
          }}
        >
          Reset
        </button>
        <button
          className="btn primary"
          onClick={() => {
            invoke('rule', { key: m.key, value: rule })
            back()
          }}
        >
          Save model
        </button>
      </div>
    </>
  )
}
function Models() {
  const { models } = useHub()
  const [edit, set] = useState(''),
    [q, setQ] = useState('')
  const model = models.find((m) => m.key === edit)
  if (model) return <EditModel model={model} back={() => set('')} />
  return (
    <>
      <p>Choose which models are available and set API prices.</p>
      <div className="searchInput">
        <Search />
        <input placeholder="Find a model" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!models.length && <p>No models are ready. Check Connections.</p>}
      {models
        .filter((m) => (m.name + ' ' + m.providerName).toLowerCase().includes(q.toLowerCase()))
        .map((m) => (
          <button className="connectionRow" key={m.key} onClick={() => set(m.key)}>
            <ProviderMark type={m.type} size={26} />
            <span>
              <b>{formatModel(m)}</b>
              <small>
                {m.providerName} · {priceType[m.billing]}
              </small>
            </span>
            <small>
              {m.off
                ? 'Off'
                : m.loaded
                  ? 'In memory'
                  : m.billing === 'api' && m.outputRate == null
                    ? 'Set price'
                    : ''}
            </small>
            <ChevronRight />
          </button>
        ))}
    </>
  )
}
function Usage() {
  const { data, settings, notify } = useHub()
  const { usage: u, settings: s } = data
  const [cap, setCap] = useState(s.paidCap ?? ''),
    [unlimited, setUnlimited] = useState(s.paidCap === null)
  const [tokens, setTokens] = useState(s.tokenCap || ''),
    [max, setMax] = useState(s.maxOutput)
  return (
    <>
      <p>Usage on this device this month, including helpers. Resets on the first day of the month (UTC).</p>
      <div className="stats">
        <div>
          <b>{costText(u.cost)}</b>
          <small>Estimated API spend</small>
        </div>
        <div>
          <b>{u.tokens.toLocaleString()}</b>
          <small>Tokens</small>
        </div>
        <div>
          <b>{u.requests}</b>
          <small>Requests</small>
        </div>
      </div>
      <small>
        {u.estimated} estimates · {u.pending} reserved · {u.unknown} unpriced requests
      </small>
      <h3>Spending limits</h3>
      <Row title="Monthly API budget (USD)" hint="Zero blocks separately billed calls.">
        <input
          aria-label="Monthly API budget"
          type="number"
          min="0"
          step=".01"
          placeholder="0"
          disabled={unlimited}
          value={cap}
          onChange={(e) => setCap(e.target.value)}
        />
      </Row>
      <Row title="Allow unbounded API spending" hint="Includes APIs with unknown prices.">
        <Toggle label="Allow unbounded API spending" checked={unlimited} onChange={setUnlimited} />
      </Row>
      <Row
        title="Monthly token limit"
        hint="Leave blank for no limit. A limit excludes subscription CLIs that cannot guarantee an output cap."
      >
        <input
          aria-label="Monthly token limit"
          type="number"
          min="0"
          value={tokens}
          placeholder="None"
          onChange={(e) => setTokens(e.target.value)}
        />
      </Row>
      <Row title="Maximum output tokens" hint="Per request. Advisory for subscription CLIs.">
        <input
          aria-label="Maximum output tokens"
          type="number"
          min="128"
          max="32768"
          value={max}
          onChange={(e) => setMax(e.target.value)}
        />
      </Row>
      <button
        className="btn primary"
        onClick={async () => {
          const ok = await settings({
            tokenCap: Number(tokens),
            paidCap: unlimited ? null : Number(cap),
            maxOutput: Number(max),
          })
          if (ok) notify('Usage limits saved.')
        }}
      >
        Save limits
      </button>
      <div className="infoBox">
        <Info />
        <div>
          Estimates use your model prices. Missing usage and cancelled calls can hold the full reservation.
          Your provider’s invoice may differ. Set provider-side limits for billing protection.
        </div>
      </div>
    </>
  )
}
const permissionHints = {
  list: 'See filenames in the project folder.',
  read: 'Read text inside the project.',
  write: 'Create or replace project files.',
  terminal: 'Run commands with your user privileges, including outside the project and over the network.',
  browser: 'Open HTTP and HTTPS links in your browser.',
  web: 'Fetch and read text from a web page.',
  app: 'Open an application by its path.',
}
function PermissionList({ values, set, project = false }) {
  const { data } = useHub()
  return capabilities.map((k) => (
    <Row
      key={k}
      title={permissionNames[k]}
      hint={
        project && data.settings.permissions[k] === 'deny'
          ? 'Blocked by global settings.'
          : permissionHints[k]
      }
    >
      <Choice
        value={values[k] || (project ? 'inherit' : 'ask')}
        onChange={(v) => set({ ...values, [k]: v })}
        label={permissionNames[k]}
        disabled={project && data.settings.permissions[k] === 'deny'}
        options={project ? { inherit: 'Use default', ...accesses } : accesses}
      />
    </Row>
  ))
}
function Permissions() {
  const { data, settings, notify, close } = useHub()
  const [perms, set] = useState(data.settings.permissions)
  const full = capabilities.every((k) => perms[k] === 'allow')
  return (
    <>
      <p>
        Start with chat alone or choose what AI Hub can do when Tools is on. Unconfigured actions ask first.
        You can change these anytime.
      </p>
      <div className="flexLine">
        <button className="btn" onClick={() => set({})}>
          Ask as needed
        </button>
        <button
          className="btn"
          onClick={() => set(Object.fromEntries(capabilities.map((k) => [k, 'allow'])))}
        >
          Allow all
        </button>
      </div>
      {full && (
        <div className="warningBox">
          Full access includes commands that can change your entire computer. Only grant it for trusted work.
        </div>
      )}
      <PermissionList values={perms} set={set} />
      <p>
        Changing permissions stops active work. Local only keeps model requests on this computer. Tools can
        still access the internet under these permissions.
      </p>
      <div className="flexLine">
        <button
          className="mutedLink"
          onClick={() => {
            settings({ setup: true })
            close()
          }}
        >
          Skip setup
        </button>
        <button
          className="btn primary"
          onClick={async () => {
            if (await settings({ permissions: perms, setup: true })) {
              notify('Permissions saved.')
              close()
            }
          }}
        >
          Save permissions
        </button>
      </div>
    </>
  )
}
export function ProjectSettings() {
  const { project, close, invoke } = useHub()
  const [perms, set] = useState(project?.permissions),
    [local, setLocal] = useState(project?.localOnly),
    [name, setName] = useState(project?.name),
    [instructions, setInstructions] = useState(project?.instructions || '')
  if (!project) return null
  return (
    <Modal
      title="Project settings"
      onClose={close}
      footer={
        <button
          className="btn primary"
          onClick={() => {
            invoke('project', { id: project.id, localOnly: local, permissions: perms, name, instructions })
            close()
          }}
        >
          Save project
        </button>
      }
    >
      <div className="dialogBody scroll">
        <input aria-label="Project name" value={name} onChange={(e) => setName(e.target.value)} />
        <p className="break">{project.root}</p>
        <label className="projectInstructions">
          <span>Project instructions</span>
          <small id="project-instructions-hint">Optional instructions for project chats and PreFlight.</small>
          <textarea
            aria-label="Project instructions"
            aria-describedby="project-instructions-hint"
            rows={4}
            maxLength={5000}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </label>
        <Row
          title="Local only"
          hint="Use models on this computer for all project chats. Tools can still access the internet."
        >
          <Toggle label="Project local only" checked={local} onChange={setLocal} />
        </Row>
        <PermissionList values={perms} set={set} project />
        <p>Saving stops current project work.</p>
      </div>
    </Modal>
  )
}
export function SettingsPanel({ initial }) {
  const { data, close } = useHub()
  const [section, set] = useState(Object.hasOwn(sections, initial) ? initial : 'General')
  const Content = { General, Connections, Models, Usage, Permissions, Phantom: PhantomSettings }[section]
  return (
    <Modal title="Settings" onClose={close} wide className="settingsDialog">
      <div className="settingsBody">
        <nav>
          {Object.entries(sections).map(([key, Icon]) => (
            <button className={cx(section === key && 'selected')} key={key} onClick={() => set(key)}>
              <Icon />
              {key}
            </button>
          ))}
          <small>AI Hub {data.version} · Private</small>
        </nav>
        <div className="settingsContent scroll" key={section}>
          <h2>{section}</h2>
          <Content />
        </div>
      </div>
    </Modal>
  )
}
