import React, { useEffect, useRef, useState } from 'react'
import { Link2, MonitorSmartphone, QrCode, ShieldCheck } from 'lucide-react'
import { useHub } from '../ui.jsx'
import './devices.css'

export default function Devices({ suspended = false }) {
  const { data, invoke } = useHub()
  const [state, setState] = useState(null)
  const [address, setAddress] = useState('')
  const [useFiles, setUseFiles] = useState(false)
  const [hostname, setHostname] = useState('')
  const [invite, setInvite] = useState(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const revision = useRef(0)
  const available = state?.addressChoices || []
  const threads = (data?.threads || []).filter(
    (t) =>
      !t.temporary && !t.archived && !t.workId && !t.automation && (t.turns.length || t.title !== 'New chat'),
  )

  useEffect(() => {
    if (suspended) return
    let live = true
    const update = async () => {
      if (pending.current) return
      const request = ++revision.current
      const next = await invoke('devices:status', {}, { quiet: true })
      if (next && live && request === revision.current) {
        setState(next)
        setInvite((previous) => (next.inviteExpires === previous?.expires ? previous : null))
      }
    }
    void update()
    const timer = setInterval(update, 1700)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [suspended])

  useEffect(() => {
    if (!invite) return
    const timer = setTimeout(() => setInvite(null), Math.max(0, invite.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [invite])

  async function action(name, payload) {
    if (pending.current || suspended) return
    pending.current = true
    revision.current++
    setBusy(true)
    try {
      const response = await invoke('devices:' + name, payload)
      if (!response) return
      if (name === 'pair') setInvite(response)
      else setState(response)
      if (name === 'stop' || name === 'cancel-pair') setInvite(null)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const selected =
    address || available.find((item) => item.address !== '127.0.0.1')?.address || available[0]?.address || ''
  const disabled = busy || suspended
  return (
    <div className="devicesPanel">
      <section className="deviceCard">
        <div className="deviceHeading">
          <MonitorSmartphone aria-hidden="true" />
          <h2>Device sharing</h2>
        </div>
        <p>
          Open selected AI Hub chats from a browser on the same network. The desktop approves every follow-up
          and task stop.
        </p>
        {state?.active ? (
          <>
            <div className="deviceConnected">
              <span>Sharing is on</span>
              <button className="btn" disabled={disabled} onClick={() => action('stop')}>
                Turn off
              </button>
            </div>
            <p>Open this address again from a paired browser.</p>
            <code className="deviceValue">{state.url}</code>
            <p>Compare this SHA-256 fingerprint with the certificate in your browser.</p>
            <code className="deviceValue">{state.fingerprint}</code>
            {state.selfSigned && (
              <p>
                Your browser may warn about the session certificate. Continue only if you can inspect it and
                the fingerprint matches. If your browser hides certificate details, use a trusted certificate.
              </p>
            )}
          </>
        ) : (
          <>
            <label>
              Network address
              <select
                value={selected}
                onChange={(e) => setAddress(e.target.value)}
                disabled={disabled || !state}
              >
                {!available.length && <option value="">Checking network…</option>}
                {available.map((item) => (
                  <option key={item.address} value={item.address}>
                    {item.name} · {item.address}
                  </option>
                ))}
              </select>
            </label>
            <label>
              TLS certificate
              <select
                value={useFiles ? 'files' : 'session'}
                onChange={(e) => setUseFiles(e.target.value === 'files')}
                disabled={disabled}
              >
                <option value="session">Generate for this session</option>
                <option value="files">Choose a trusted PEM certificate and key</option>
              </select>
            </label>
            {useFiles && (
              <label>
                Certificate hostname (optional)
                <input
                  value={hostname}
                  onChange={(e) => setHostname(e.target.value)}
                  placeholder="Use the selected IP address"
                  disabled={disabled}
                />
              </label>
            )}
            <button
              className="btn devicePrimary"
              disabled={disabled || !selected || !state}
              onClick={() => action('start', { address: selected, useFiles, hostname })}
            >
              Turn on device sharing
            </button>
          </>
        )}
      </section>

      {state?.active && (
        <>
          <section className="deviceCard">
            <div className="deviceHeading">
              <QrCode aria-hidden="true" />
              <h2>Pair a browser</h2>
            </div>
            <p>Keep this window open. Check the code in the browser against the request on this desktop.</p>
            {invite ? (
              <div className="devicePair">
                <img src={invite.qr} width="160" height="160" alt="Scan to open the one-time pairing link" />
                <div>
                  <p>Use the link within two minutes.</p>
                  <code className="deviceValue">{invite.url}</code>
                  <button className="btn" disabled={disabled} onClick={() => action('cancel-pair')}>
                    Cancel pairing link
                  </button>
                </div>
              </div>
            ) : (
              <button className="btn devicePrimary" disabled={disabled} onClick={() => action('pair')}>
                Create pairing link
              </button>
            )}
          </section>

          <section className="deviceCard">
            <div className="deviceHeading">
              <ShieldCheck aria-hidden="true" />
              <h2>Paired browsers</h2>
            </div>
            <p>
              Share chats you want each device to read. Follow-ups may use an approved provider when the chat
              allows it. Choose Local only in the chat to keep model calls on this computer.
            </p>
            {!state.sessions.length && <p className="deviceEmpty">No browsers paired.</p>}
            {state.sessions.map((session) => (
              <div className="deviceSession" key={session.id}>
                <div className="deviceConnected">
                  <strong>
                    <Link2 aria-hidden="true" />
                    {session.name}
                  </strong>
                  <button
                    className="btn"
                    disabled={disabled}
                    onClick={() => action('revoke', { id: session.id })}
                  >
                    Revoke
                  </button>
                </div>
                <p>
                  Expires{' '}
                  {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
                    session.expires,
                  )}
                </p>
                <fieldset>
                  <legend>Shared chats</legend>
                  {!threads.length && <p>Save a chat to share it here.</p>}
                  {threads.map((thread) => (
                    <label className="deviceCheck" key={thread.id}>
                      <input
                        type="checkbox"
                        checked={session.grants.includes(thread.id)}
                        disabled={disabled}
                        onChange={(e) =>
                          action('grant', { id: session.id, chat: thread.id, enabled: e.target.checked })
                        }
                      />
                      <span>{thread.title}</span>
                    </label>
                  ))}
                </fieldset>
              </div>
            ))}
            <p>Devices expire after 12 hours. Turning sharing off removes all pairings.</p>
          </section>
        </>
      )}
    </div>
  )
}
