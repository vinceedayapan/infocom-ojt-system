// The intern's "My schedule" panel.
// Put this file in src/Pages/Dashboard/ next to StudentDashboard.jsx.
//
// Shows the weekly roster (duty days + rest days, with any adjusted hours this week),
// the intern's change requests and their status, and two ways to ask for a change:
//   1. Change the weekly roster (e.g. "every Wednesday becomes Mid")
//   2. Change the hours for one specific date
// Requests go to the admin for approval; once approved the roster updates on both sides.

import { useState, useEffect, useRef } from 'react'
import {
  getAdjustmentsFor, resolveSchedule, toLocalDate, addDays, shiftTime,
  createScheduleRequest, describeRequest,
} from '../../schedule'
import { DAYS, getWeekSchedule } from '../../roster'
import { to12Hour } from './shiftUtils'
import Dropdown from '../../components/Dropdown'

const STATUS_TEXT = { pending: 'Waiting for approval', approved: 'Approved', rejected: 'Declined' }

function whenText(date) {
  if (!date) return 'just now'
  return date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function Icon({ size = 18, children }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  )
}

function shiftLabel(key, cfgs) {
  if (key === 'rest') return 'Rest day'
  const c = cfgs[key]
  return c ? `${c.label} (${to12Hour(c.start)} – ${to12Hour(c.end)})` : key
}

export default function ScheduleSheet({ uid, profile, shiftCfgs, requests, onClose, onSent }) {
  const [adj, setAdj]     = useState({})        // this week's adjustments, by date
  const [modal, setModal] = useState(null)      // null | 'roster' | 'date'
  const closeRef   = useRef(null)
  const listRef    = useRef(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose })   // always call the latest onClose

  // This week, Sunday to Saturday
  const todayStr  = toLocalDate(new Date())
  const weekDates = (() => {
    const start = new Date(); start.setDate(start.getDate() - start.getDay())
    return DAYS.map((_, i) => { const x = new Date(start); x.setDate(start.getDate() + i); return toLocalDate(x) })
  })()
  const weekKey = weekDates.join(',')

  // Refresh adjusted hours when the panel opens and whenever a request changes
  useEffect(() => {
    let active = true
    getAdjustmentsFor(uid, weekKey.split(','))
      .then(map => { if (active) setAdj(map) })
      .catch(console.error)
    return () => { active = false }
  }, [uid, weekKey, requests])

  // Lock page scroll and focus the close button while the panel is open
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()
    return () => { document.body.style.overflow = prev }
  }, [])

  // Escape closes the form first, then the panel. Tab stays inside the panel.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') { if (modal) setModal(null); else onCloseRef.current(); return }
      if (e.key === 'Tab' && !modal) {
        e.preventDefault()
        const onClose_ = document.activeElement === closeRef.current
        ;(onClose_ ? listRef : closeRef).current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [modal])

  const week = getWeekSchedule({ shift: profile.shift, weekSchedule: profile.weekSchedule })
  const pendingRoster = requests.some(r => r.kind === 'roster' && r.status === 'pending')
  const pendingDates  = new Set(requests.filter(r => r.kind === 'date' && r.status === 'pending').map(r => r.date))

  const send = async (payload) => {
    await createScheduleRequest(payload)
    setModal(null)
    onSent()
  }

  return (
    <div className="sd-sheet-overlay" onClick={onClose}>
      <div className="sd-sheet" role="dialog" aria-modal="true" aria-labelledby="sd-sched-title" onClick={e => e.stopPropagation()}>
        <div className="sd-sheet-head">
          <div>
            <h2 id="sd-sched-title" className="sd-card-title">My schedule</h2>
            <p className="sd-card-sub">Your duty days and rest days this week</p>
          </div>
          <button ref={closeRef} type="button" className="sd-sheet-close" aria-label="Close my schedule" onClick={onClose}>
            <Icon size={20}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></Icon>
          </button>
        </div>

        <div className="sd-sheet-list" ref={listRef} tabIndex={0}>
          {/* Week */}
          <div className="sd-week">
            {DAYS.map((d, i) => {
              const dateStr = weekDates[i]
              const sched = resolveSchedule({
                dateStr, adjustment: adj[dateStr], weekSchedule: profile.weekSchedule, shiftKey: profile.shift, cfgs: shiftCfgs,
              })
              const isRest = sched.restDay && sched.source !== 'adjustment'
              return (
                <div key={d.key} className={`sd-week-row ${dateStr === todayStr ? 'is-today' : ''} ${isRest ? 'is-rest' : ''}`}>
                  <div className="sd-week-day">
                    <span className="sd-week-name">{d.short}</span>
                    <span className="sd-week-date">{Number(dateStr.slice(8))}</span>
                  </div>
                  <div className="sd-week-info">
                    {isRest ? (
                      <span className="sd-week-rest">Rest day</span>
                    ) : (
                      <>
                        <span className="sd-week-hours">{to12Hour(sched.start)} – {to12Hour(sched.end)}</span>
                        <span className="sd-week-shift">
                          {shiftCfgs[sched.shiftKey]?.label || ''} shift
                          {sched.end <= sched.start && ' · ends next day'}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="sd-week-tags">
                    {dateStr === todayStr && <span className="sd-chip">Today</span>}
                    {sched.source === 'adjustment' && <span className="sd-chip sd-chip--adj">Adjusted</span>}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Actions */}
          <div className="sd-sheet-actions">
            <button type="button" className="sd-btn sd-btn--sm" onClick={() => setModal('roster')} disabled={pendingRoster}>
              Change my weekly roster
            </button>
            <button type="button" className="sd-btn sd-btn--sm sd-btn--outline" onClick={() => setModal('date')}>
              Change hours for one date
            </button>
          </div>
          {pendingRoster && <p className="sd-sheet-note">You already have a roster change waiting for approval.</p>}

          {/* Requests */}
          <h3 className="sd-sheet-section">Your requests</h3>
          {requests.length === 0 ? (
            <div className="sd-empty">No requests yet.</div>
          ) : (
            requests.slice(0, 8).map(r => (
              <article className="sd-req" key={r.id}>
                <div className="sd-req-top">
                  <span className="sd-req-kind">{r.kind === 'roster' ? 'Weekly roster' : 'One date'}</span>
                  <span className={`sd-chip sd-chip--${r.status}`}>{STATUS_TEXT[r.status] || r.status}</span>
                </div>
                {describeRequest(r, shiftCfgs).map((line, i) => <div className="sd-req-line" key={i}>{line}</div>)}
                <div className="sd-req-reason">“{r.reason}”</div>
                <div className="sd-ann-meta">Sent {whenText(r.createdAt)}{r.decidedAt && ` · decided ${whenText(r.decidedAt)}`}</div>
              </article>
            ))
          )}
        </div>
      </div>

      {modal === 'roster' && (
        <RosterRequestModal week={week} cfgs={shiftCfgs} onSend={send} onCancel={() => setModal(null)} />
      )}
      {modal === 'date' && (
        <DateRequestModal profile={profile} cfgs={shiftCfgs} pendingDates={pendingDates} onSend={send} onCancel={() => setModal(null)} />
      )}
    </div>
  )
}

/* ───────── Ask to change the weekly roster ───────── */
function RosterRequestModal({ week, cfgs, onSend, onCancel }) {
  const [draft, setDraft]     = useState(week)
  const [reason, setReason]   = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState('')

  const changed = DAYS.filter(d => draft[d.key] !== week[d.key])

  const handleSend = async () => {
    if (changed.length === 0) { setError('Change at least one day first.'); return }
    if (reason.trim().length < 3) { setError('Please add a reason.'); return }
    setLoading(true); setError('')
    const changes = {}, previous = {}
    changed.forEach(d => { changes[d.key] = draft[d.key]; previous[d.key] = week[d.key] })
    try {
      await onSend({ kind: 'roster', changes, previous, reason })
    } catch (err) {
      console.error(err)
      setError('Could not send your request. Please try again.')
      setLoading(false)
    }
  }

  return (
    <div className="modal-overlay" style={{ zIndex: 1000 }} onClick={e => e.stopPropagation()}>
      <div className="modal">
        <div className="modal-title">Change my weekly roster</div>
        <div className="modal-sub">Pick the days you want different. Your admin will review the request.</div>
        <div className="modal-form">
          {DAYS.map(d => (
            <div className={`modal-field ro-edit-row ${draft[d.key] !== week[d.key] ? 'is-changed' : ''}`} key={d.key}>
              <label htmlFor={`rq-${d.key}`}>{d.long}</label>
              <Dropdown
                id={`rq-${d.key}`} value={draft[d.key]}
                onChange={v => setDraft(prev => ({ ...prev, [d.key]: v }))}
                options={['rest', 'morning', 'mid', 'gy'].map(v => ({ value: v, label: `${shiftLabel(v, cfgs)}${v === week[d.key] ? ' · current' : ''}` }))}
              />
            </div>
          ))}
          <div className="modal-field">
            <label htmlFor="rq-reason">Reason</label>
            <input id="rq-reason" type="text" maxLength={200} value={reason} placeholder="e.g. School schedule changed" onChange={e => setReason(e.target.value)} />
          </div>
          {error && <div className="modal-error" role="alert">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn-modal-cancel" onClick={onCancel} disabled={loading}>Cancel</button>
            <button type="button" className="btn-modal-confirm" onClick={handleSend} disabled={loading}>
              {loading ? 'Sending…' : `Send for approval${changed.length ? ` (${changed.length} day${changed.length === 1 ? '' : 's'})` : ''}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/* ───────── Ask to change the hours for one date ───────── */
function DateRequestModal({ profile, cfgs, pendingDates, onSend, onCancel }) {
  const todayStr = toLocalDate(new Date())
  const baseFor  = (dateStr) => resolveSchedule({
    dateStr, adjustment: null, weekSchedule: profile.weekSchedule, shiftKey: profile.shift, cfgs,
  })

  const [date, setDate]       = useState(addDays(todayStr, 1))
  const [start, setStart]     = useState(() => baseFor(addDays(todayStr, 1)).start)
  const [end, setEnd]         = useState(() => baseFor(addDays(todayStr, 1)).end)
  const [reason, setReason]   = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState('')

  const base = date ? baseFor(date) : null

  const pickDate = (value) => {
    setDate(value)
    if (value) { const b = baseFor(value); setStart(b.start); setEnd(b.end) }
  }
  const quick = (hours) => {
    if (!base) return
    setStart(shiftTime(base.start, hours * 60))
    setEnd(shiftTime(base.end, hours * 60))
  }

  const handleSend = async () => {
    if (!date || date < todayStr) { setError('Choose today or a later date.'); return }
    if (pendingDates.has(date))   { setError('You already have a request waiting for that date.'); return }
    if (!start || !end)           { setError('Set your start and end time.'); return }
    if (start === end)            { setError('The start and end time can’t be the same.'); return }
    if (reason.trim().length < 3) { setError('Please add a reason.'); return }
    setLoading(true); setError('')
    try {
      await onSend({ kind: 'date', date, start, end, prevStart: base?.start, prevEnd: base?.end, reason })
    } catch (err) {
      console.error(err)
      setError('Could not send your request. Please try again.')
      setLoading(false)
    }
  }

  return (
    <div className="modal-overlay" style={{ zIndex: 1000 }} onClick={e => e.stopPropagation()}>
      <div className="modal">
        <div className="modal-title">Change hours for one date</div>
        <div className="modal-sub">Ask to start and end at different times on a single day.</div>
        <div className="modal-form">
          <div className="modal-field">
            <label htmlFor="dq-date">Date</label>
            <input id="dq-date" type="date" value={date} min={todayStr} onChange={e => pickDate(e.target.value)} />
          </div>

          {base && (
            <div className="adj-base">
              {base.restDay ? 'That is a rest day on your roster.' : `Normally ${to12Hour(base.start)} – ${to12Hour(base.end)}`}
            </div>
          )}

          <div className="adj-two">
            <div className="modal-field">
              <label htmlFor="dq-start">New start</label>
              <input id="dq-start" type="time" value={start} onChange={e => setStart(e.target.value)} />
            </div>
            <div className="modal-field">
              <label htmlFor="dq-end">New end</label>
              <input id="dq-end" type="time" value={end} onChange={e => setEnd(e.target.value)} />
            </div>
          </div>

          <div className="adj-quick" role="group" aria-label="Move the normal hours">
            <span className="adj-quick-label">Move the normal hours:</span>
            {[[-1, '−1 hr'], [1, '+1 hr'], [2, '+2 hr'], [3, '+3 hr']].map(([h, label]) => (
              <button key={h} type="button" className="btn-icon" onClick={() => quick(h)} disabled={!base}>{label}</button>
            ))}
          </div>

          {start && end && start !== end && (
            <div className="adj-preview">
              New hours: <strong>{to12Hour(start)} – {to12Hour(end)}</strong>{end <= start && ' (ends the next day)'}
            </div>
          )}

          <div className="modal-field">
            <label htmlFor="dq-reason">Reason</label>
            <input id="dq-reason" type="text" maxLength={200} value={reason} placeholder="e.g. Exam in the morning" onChange={e => setReason(e.target.value)} />
          </div>

          {error && <div className="modal-error" role="alert">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn-modal-cancel" onClick={onCancel} disabled={loading}>Cancel</button>
            <button type="button" className="btn-modal-confirm" onClick={handleSend} disabled={loading}>{loading ? 'Sending…' : 'Send for approval'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}