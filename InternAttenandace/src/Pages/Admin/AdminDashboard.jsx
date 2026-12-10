import { useState, useEffect, useRef } from 'react'
import './AdminDashboard.css'
import ThemePicker from '../../components/ThemePicker'
import {
  getAllInterns, addIntern, removeIntern,
  getAllTasks, assignTask, assignGroupTask, deleteTask,
  getAttendanceLogs, getTodayAttendance, logoutUser, changePassword, resetInternPassword,
  getShiftSettings, saveShiftSettings, editAttendanceRecord,
  getAllAttendanceInRange, updateInternShift
} from '../../firebase'
import { toLocalDate, addDays, shiftTime, resolveSchedule, getAdjustmentsInRange, saveAdjustments, deleteAdjustments, getRecordTiming, subscribeAllRequests, approveScheduleRequest, rejectScheduleRequest, describeRequest, cleanRosterChanges } from '../../schedule'
import { DAYS, getWeekSchedule, hasSavedSchedule, saveWeekSchedule } from '../../roster'
import { getAnnouncements, createAnnouncement, deleteAnnouncement, ANNOUNCEMENT_LIMITS } from '../../announcements'

// ── Helpers ──
function getInitials(name) {
  return name?.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase() || '??'
}
// Avatar colors now come from the CSS (mint tile); kept so existing calls still work
function avatarStyle() {
  return {}
}
// Decimal hours, e.g. 0.2333 -> "0.23" (so a 14-minute shift doesn't show as 0)
function formatHoursValue(hours) {
  return String(Number((hours || 0).toFixed(2)))
}
function getAvailableMonths(logs) {
  const months = [...new Set(logs.map(l => l.date?.slice(0, 7)).filter(Boolean))]
  return months.sort((a, b) => b.localeCompare(a))
}
function monthLabel(ym) {
  const [year, month] = ym.split('-')
  return new Date(parseInt(year), parseInt(month) - 1, 1)
    .toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
}
function formatLog(log) {
  const timeInStr = log.timeIn?.toDate ? log.timeIn.toDate().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }) : '—'
  const timeOutStr = log.timeOut?.toDate ? log.timeOut.toDate().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }) : '—'
  const dateStr = log.date ? new Date(log.date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', weekday: 'short' }) : '—'
  return { date: dateStr, timeIn: timeInStr, timeOut: timeOutStr, duration: log.duration || '—', timeInDay: dayLabel(log.timeIn), timeOutDay: dayLabel(log.timeOut) }
}

// "Tue, Dec 8" for a Firestore timestamp — so overnight duties show which day they ended on
function dayLabel(ts) {
  return ts?.toDate ? ts.toDate().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : ''
}
// 219 -> "3h 39m", 45 -> "45m"
function formatMins(total) {
  const h = Math.floor(total / 60)
  const m = total % 60
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}

const STATUS_LABELS = { pending: 'Pending', 'in-progress': 'In Progress', done: 'Done' }
const PRIORITY_LABELS = { high: '↑ High', medium: '→ Medium', low: '↓ Low' }

function to12Hour(time24) {
  if (!time24) return ''
  const [h, m] = time24.split(':').map(Number)
  const ampm = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 || 12
  return `${h12}:${m.toString().padStart(2, '0')} ${ampm}`
}

// Hours that applied to an attendance record: saved at time-in (includes any adjustment),
// or the shift settings for older records
function recordHours(rec, cfg) {
  if (rec?.schedStart && rec?.schedEnd) return { start: rec.schedStart, end: rec.schedEnd }
  return cfg ? { start: cfg.start, end: cfg.end } : null
}
// ── Icons ──
function Icon({ size = 16, children }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  )
}
const CapIcon = () => (<Icon size={22}><path d="M22 10 12 5 2 10l10 5 10-5Z" /><path d="M6 12v5c0 1.2 2.7 3 6 3s6-1.8 6-3v-5" /><path d="M22 10v6" /></Icon>)
const LockIcon = () => (<Icon><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></Icon>)
const MoonIcon = () => (<Icon><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" /></Icon>)
const LogoutIcon = () => (<Icon><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /></Icon>)
const MenuIcon = () => (<Icon size={20}><path d="M4 7h16" /><path d="M4 12h16" /><path d="M4 17h16" /></Icon>)
const CloseIcon = () => (<Icon size={20}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></Icon>)
const UsersIcon = () => (<Icon size={18}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></Icon>)
const ClockIcon = () => (<Icon size={15}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Icon>)
const ClockIconLg = () => (<Icon size={18}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Icon>)
const ClipboardIcon = () => (<Icon size={18}><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="M9 12h6" /><path d="M9 16h4" /></Icon>)
const RefreshIcon = () => (<Icon size={14}><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 3v6h-6" /></Icon>)
const CalendarCheckIcon = () => (<Icon size={15}><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4" /><path d="M8 2v4" /><path d="M3 10h18" /><path d="m9 16 2 2 4-4" /></Icon>)
const CalendarClockIcon = () => (<Icon size={15}><path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5" /><path d="M16 2v4" /><path d="M8 2v4" /><path d="M3 10h5" /><circle cx="17.5" cy="17.5" r="4.5" /><path d="M17.5 15.5v2l1 1" /></Icon>)
const SunriseIcon = () => (<Icon size={14}><path d="M12 2v4" /><path d="m4.93 10.93 1.41 1.41" /><path d="M2 18h2" /><path d="M20 18h2" /><path d="m19.07 10.93-1.41 1.41" /><path d="M22 22H2" /><path d="M16 18a4 4 0 0 0-8 0" /></Icon>)
const SunIcon = () => (<Icon size={14}><circle cx="12" cy="12" r="4" /><path d="M12 2v2" /><path d="M12 20v2" /><path d="m4.93 4.93 1.41 1.41" /><path d="m17.66 17.66 1.41 1.41" /><path d="M2 12h2" /><path d="M20 12h2" /><path d="m6.34 17.66-1.41 1.41" /><path d="m19.07 4.93-1.41 1.41" /></Icon>)
const PlusIcon = () => (<Icon><path d="M12 5v14" /><path d="M5 12h14" /></Icon>)
const KeyIcon = () => (<Icon size={14}><circle cx="7.5" cy="15.5" r="4.5" /><path d="m11 12 9-9" /><path d="m16 7 3 3" /></Icon>)
const BellIcon = () => (<Icon size={20}><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></Icon>)
const InboxIcon = () => (<Icon size={18}><polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></Icon>)
const CheckIcon = () => (<Icon size={14}><path d="M20 6 9 17l-5-5" /></Icon>)
const XIcon = () => (<Icon size={14}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></Icon>)
const PencilIcon = () => (<Icon size={14}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></Icon>)
const MegaphoneIcon = () => (<Icon size={15}><path d="m3 11 18-5v12L3 14v-3z" /><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" /></Icon>)
const TrashIcon = () => (<Icon size={14}><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></Icon>)

const INTERN_COLS = '2.2fr 1.5fr 1fr 1fr'

// Counts a number up to its value. Only this tiny component re-renders each frame,
// not the whole dashboard, so it stays smooth.
function CountUp({ value, duration = 700 }) {
  const [display, setDisplay] = useState(0)
  const fromRef = useRef(0)

  useEffect(() => {
    const target  = Number(value) || 0
    const from    = fromRef.current
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const total   = reduced || from === target ? 0 : duration
    const start   = performance.now()
    let raf
    const tick = (now) => {
      const t = total === 0 ? 1 : Math.min(1, (now - start) / total)
      const eased = 1 - Math.pow(1 - t, 3)
      setDisplay(Math.round(from + (target - from) * eased))
      if (t < 1) raf = requestAnimationFrame(tick)
      else fromRef.current = target
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, duration])

  return <>{display}</>
}

// Placeholder shown while the first data loads
function AdminSkeleton() {
  return (
    <div className="admin-card" aria-busy="true" aria-label="Loading">
      <div className="ad-skel-wrap">
        <div className="admin-card-header">
          <div>
            <div className="ad-skel" style={{ width: 140, height: 18 }} />
            <div className="ad-skel" style={{ width: 260, maxWidth: '60vw', height: 12, marginTop: 10 }} />
          </div>
          <div className="ad-skel" style={{ width: 120, height: 40, borderRadius: 10 }} />
        </div>
        {[0, 1, 2, 3].map(i => (
          <div className="ad-skel-row" key={i}>
            <div className="ad-skel" style={{ width: 38, height: 38, borderRadius: 10 }} />
            <div style={{ flex: 1 }}>
              <div className="ad-skel" style={{ width: '38%', height: 12 }} />
              <div className="ad-skel" style={{ width: '24%', height: 10, marginTop: 8 }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Confirm Delete Modal ──
function ConfirmModal({ name, onConfirm, onCancel }) {
  return (
    <div className="modal-overlay">
      <div className="modal">
        <div className="modal-title">Remove Intern</div>
        <div className="modal-sub">Are you sure you want to remove <strong>{name}</strong>? This cannot be undone.</div>
        <div className="modal-actions">
          <button className="btn-modal-cancel" onClick={onCancel}>Cancel</button>
          <button className="btn-modal-confirm" style={{ background: '#ff5f57' }} onClick={onConfirm}>Remove</button>
        </div>
      </div>
    </div>
  )
}

// ── Helpers ──
function generatePassword() {
  // 8 digit number password
  return Math.floor(10000000 + Math.random() * 90000000).toString()
}

// ── Add Intern Modal ──
function AddInternModal({ onAdd, onCancel, shiftSettings }) {
  const [form, setForm] = useState({
    firstName: '', lastName: '', email: '',
    password: generatePassword(),
    hoursRequired: '600', shift: 'morning'
  })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState(null) // holds { name, email, password } after success
  const [copied, setCopied] = useState(false)

  const handleChange = e => {
    const { name, value } = e.target
    const formatted = (name === 'firstName' || name === 'lastName')
      ? value.replace(/\b\w/g, c => c.toUpperCase())
      : value
    setForm(p => ({ ...p, [name]: formatted }))
  }

  const handleSubmit = async (e) => {
    e.preventDefault(); setLoading(true); setError('')
    try {
      const fullName = `${form.firstName.trim()} ${form.lastName.trim()}`
      await onAdd({ ...form, name: fullName })
      setCreated({ name: fullName, email: form.email, password: form.password })
    } catch (err) { setError(err.message) }
    finally { setLoading(false) }
  }

  const handleCopy = () => {
    navigator.clipboard.writeText(
      `Name: ${created.name}\nEmail: ${created.email}\nPassword: ${created.password}`
    )
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const shiftLabel = (key) => {
    const s = shiftSettings[key]
    return `${s.label} (${to12Hour(s.start)} – ${to12Hour(s.end)})`
  }

  // ── Success screen ──
  if (created) return (
    <div className="modal-overlay"><div className="modal">
      <div style={{ textAlign: 'center', marginBottom: 20 }}>
        <div style={{ fontSize: '2rem', marginBottom: 8 }}>✅</div>
        <div className="modal-title">Intern Created!</div>
        <div className="modal-sub">Share these credentials with the intern.</div>
      </div>
      <div className="credentials-box">
        <div className="credential-row"><span className="credential-label">Name</span><span className="credential-value">{created.name}</span></div>
        <div className="credential-row"><span className="credential-label">Email</span><span className="credential-value">{created.email}</span></div>
        <div className="credential-row"><span className="credential-label">Password</span><span className="credential-value credential-password">{created.password}</span></div>
      </div>
      <div className="modal-actions" style={{ marginTop: 20 }}>
        <button className="btn-modal-cancel" onClick={onCancel}>Close</button>
        <button className="btn-modal-confirm" onClick={handleCopy}>
          {copied ? '✓ Copied!' : '📋 Copy Credentials'}
        </button>
      </div>
    </div></div>
  )

  return (
    <div className="modal-overlay"><div className="modal">
      <div className="modal-title">Add New Intern</div>
      <div className="modal-sub">Creates a login account for the intern.</div>
      <form className="modal-form" onSubmit={handleSubmit}>
        {/* Split name fields */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="modal-field"><label>First Name</label><input name="firstName" placeholder="e.g. Maria" value={form.firstName} onChange={handleChange} autoCapitalize="words" required /></div>
          <div className="modal-field"><label>Last Name</label><input name="lastName" placeholder="e.g. Santos" value={form.lastName} onChange={handleChange} autoCapitalize="words" required /></div>
        </div>
        <div className="modal-field"><label>Email</label><input name="email" type="email" placeholder="e.g. maria@email.com" value={form.email} onChange={handleChange} required /></div>
        {/* Auto-generated password */}
        <div className="modal-field">
          <label>Password <span style={{ color: 'var(--muted)', fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>(auto-generated)</span></label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input name="password" value={form.password} onChange={handleChange} style={{ flex: 1, fontFamily: 'var(--font-display)', letterSpacing: '0.1em', fontSize: '1rem' }} required />
            <button type="button" className="btn-icon" style={{ whiteSpace: 'nowrap' }} onClick={() => setForm(p => ({ ...p, password: generatePassword() }))}>↻ New</button>
          </div>
        </div>
        <div className="modal-field"><label>Required OJT Hours</label><input name="hoursRequired" type="number" value={form.hoursRequired} onChange={handleChange} /></div>
        <div className="modal-field">
          <label>Shift</label>
          <select name="shift" value={form.shift} onChange={handleChange}>
            <option value="morning">{shiftLabel('morning')}</option>
            <option value="mid">{shiftLabel('mid')}</option>
            <option value="gy">{shiftLabel('gy')}</option>
          </select>
        </div>
        {error && <div style={{ color: '#ff5f57', fontSize: '0.75rem', padding: '8px 0' }}>{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn-modal-cancel" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn-modal-confirm" disabled={loading}>{loading ? 'Creating...' : 'Add Intern'}</button>
        </div>
      </form>
    </div></div>
  )
}

// ── Assign SOLO Task Modal ──
function AssignSoloModal({ interns, onAssign, onCancel }) {
  const [form, setForm] = useState({ internUid: interns[0]?.uid || '', title: '', desc: '', priority: 'medium' })
  const [loading, setLoading] = useState(false)
  const handleChange = e => setForm(p => ({ ...p, [e.target.name]: e.target.value }))
  const handleSubmit = async (e) => {
    e.preventDefault(); setLoading(true)
    await onAssign(form); setLoading(false)
  }
  return (
    <div className="modal-overlay"><div className="modal">
      <div className="modal-title">Assign Solo Task</div>
      <div className="modal-sub">Assign a task to a single intern.</div>
      <form className="modal-form" onSubmit={handleSubmit}>
        <div className="modal-field">
          <label>Assign To</label>
          <select name="internUid" value={form.internUid} onChange={handleChange}>
            {interns.map(i => <option key={i.uid} value={i.uid}>{i.name}</option>)}
          </select>
        </div>
        <div className="modal-field"><label>Task Title</label><input name="title" placeholder="e.g. Fix login bug" value={form.title} onChange={handleChange} required /></div>
        <div className="modal-field"><label>Description</label><textarea name="desc" placeholder="Task details... (full instructions, context, deliverables)" value={form.desc} onChange={handleChange} rows={5} style={{ resize: 'vertical', minHeight: 110 }} /></div>
        <div className="modal-field">
          <label>Priority</label>
          <select name="priority" value={form.priority} onChange={handleChange}>
            <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
          </select>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn-modal-cancel" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn-modal-confirm" disabled={loading}>{loading ? 'Assigning...' : 'Assign Task'}</button>
        </div>
      </form>
    </div></div>
  )
}

// ── Assign GROUP Task Modal ──
function AssignGroupModal({ interns, onAssign, onCancel }) {
  const [title, setTitle] = useState('')
  const [desc, setDesc] = useState('')
  const [priority, setPriority] = useState('medium')
  const [leaderUid, setLeaderUid] = useState(interns[0]?.uid || '')
  const [memberUids, setMemberUids] = useState(interns[0] ? [interns[0].uid] : [])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const toggleMember = (uid) => {
    setMemberUids(prev =>
      prev.includes(uid) ? prev.filter(id => id !== uid) : [...prev, uid]
    )
  }

  // Leader must always be a member
  const handleLeaderChange = (uid) => {
    setLeaderUid(uid)
    setMemberUids(prev => prev.includes(uid) ? prev : [...prev, uid])
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (memberUids.length < 2) { setError('A group task needs at least 2 members.'); return }
    if (!leaderUid) { setError('Please select a group leader.'); return }
    setLoading(true)
    await onAssign({ title, desc, priority, leaderUid, memberUids })
    setLoading(false)
  }

  return (
    <div className="modal-overlay"><div className="modal" style={{ maxWidth: 520 }}>
      <div className="modal-title">Assign Group Task</div>
      <div className="modal-sub">Assign a task to multiple interns. Only the leader can update the status.</div>
      <form className="modal-form" onSubmit={handleSubmit}>
        <div className="modal-field"><label>Task Title</label><input placeholder="e.g. Sprint 1 Feature Build" value={title} onChange={e => setTitle(e.target.value)} required /></div>
        <div className="modal-field"><label>Description</label><textarea placeholder="Task details... (full instructions, context, deliverables)" value={desc} onChange={e => setDesc(e.target.value)} rows={5} style={{ resize: 'vertical', minHeight: 110 }} /></div>
        <div className="modal-field">
          <label>Priority</label>
          <select value={priority} onChange={e => setPriority(e.target.value)}>
            <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
          </select>
        </div>

        {/* Member picker */}
        <div className="modal-field">
          <label>Select Members <span style={{ color: 'var(--muted)', fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>({memberUids.length} selected)</span></label>
          <div className="member-picker">
            {interns.map(intern => (
              <div
                key={intern.uid}
                className={`member-chip ${memberUids.includes(intern.uid) ? 'selected' : ''}`}
                onClick={() => toggleMember(intern.uid)}
              >
                <div className="member-chip-avatar">{getInitials(intern.name)}</div>
                <span>{intern.name}</span>
                {memberUids.includes(intern.uid) && <span className="member-chip-check">✓</span>}
              </div>
            ))}
          </div>
        </div>

        {/* Leader picker — only shows selected members */}
        {memberUids.length > 0 && (
          <div className="modal-field">
            <label>Group Leader</label>
            <select value={leaderUid} onChange={e => handleLeaderChange(e.target.value)}>
              {interns.filter(i => memberUids.includes(i.uid)).map(i => (
                <option key={i.uid} value={i.uid}>{i.name}</option>
              ))}
            </select>
          </div>
        )}

        {error && <div style={{ color: '#ff5f57', fontSize: '0.75rem' }}>{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn-modal-cancel" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn-modal-confirm" disabled={loading}>{loading ? 'Assigning...' : 'Assign Group Task'}</button>
        </div>
      </form>
    </div></div>
  )
}

// ── Download Excel Modal ──
// ── Shared helper: build a day-grouped worksheet with optional title rows ──
function buildDayGroupedSheetWithTitle(XLSX, titleAoa, monthRecords, includeNameCol) {
  const fmt = (ts) => ts?.toDate ? ts.toDate().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }) : '—'
  const shiftMap = { morning: 'Morning', mid: 'Mid', gy: 'GY' }
  const COLS = includeNameCol
    ? ['Name', 'Email', 'Shift', 'Time In', 'Time Out', 'Duration', 'Status']
    : ['Shift', 'Time In', 'Time Out', 'Duration', 'Status']
  const numCols = Math.max(COLS.length, titleAoa[0]?.length || 0)

  const byDate = {}
  monthRecords.forEach(r => { if (!byDate[r.date]) byDate[r.date] = []; byDate[r.date].push(r) })
  const sortedDates = Object.keys(byDate).sort()

  const aoa = []
  const merges = []
  const styles = {}

  // Title rows
  titleAoa.forEach((row, i) => {
    const paddedRow = [...row, ...Array(numCols - row.length).fill('')]
    aoa.push(paddedRow)
    if (row.length > 0 && row[0]) {
      merges.push({ s: { r: i, c: 0 }, e: { r: i, c: numCols - 1 } })
      styles[i] = i === 0 ? 'title-main' : 'title-sub'
    }
  })

  // Day groups
  sortedDates.forEach((date, di) => {
    if (di > 0) aoa.push(Array(numCols).fill(''))
    const dateLabel = new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
    const dayRecs = byDate[date]
    const dateRowIdx = aoa.length
    aoa.push([`${dateLabel}   (${dayRecs.length} record${dayRecs.length !== 1 ? 's' : ''})`, ...Array(numCols - 1).fill('')])
    merges.push({ s: { r: dateRowIdx, c: 0 }, e: { r: dateRowIdx, c: numCols - 1 } })
    styles[dateRowIdx] = 'date-header'

    const colRowIdx = aoa.length
    aoa.push([...COLS, ...Array(numCols - COLS.length).fill('')])
    styles[colRowIdx] = 'col-header'

    dayRecs.sort((a, b) => (a.timeIn?.toDate?.()?.getTime() || 0) - (b.timeIn?.toDate?.()?.getTime() || 0))
    dayRecs.forEach(r => {
      const status = !r.timeOut ? 'No Time Out' : r.status === 'late' ? 'Late' : 'Complete'
      const row = includeNameCol
        ? [r._internName || '—', r._internEmail || '—', shiftMap[r.shift] || r.shift || '—', fmt(r.timeIn), fmt(r.timeOut), r.duration || '—', status]
        : [shiftMap[r.shift] || r.shift || '—', fmt(r.timeIn), fmt(r.timeOut), r.duration || '—', status]
      const dataRowIdx = aoa.length
      aoa.push([...row, ...Array(numCols - row.length).fill('')])
      styles[dataRowIdx] = status === 'No Time Out' ? 'data-warning' : status === 'Late' ? 'data-late' : 'data'
    })
  })

  const ws = XLSX.utils.aoa_to_sheet(aoa)
  aoa.forEach((_, rowIdx) => {
    const type = styles[rowIdx]
    if (!type) return
    for (let c = 0; c < numCols; c++) {
      const addr = XLSX.utils.encode_cell({ r: rowIdx, c })
      if (!ws[addr]) ws[addr] = { v: '', t: 's' }
      const cell = ws[addr]
      if (type === 'title-main') cell.s = { font: { bold: true, sz: 13, name: 'Arial', color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '0D1117' } } }
      else if (type === 'title-sub') cell.s = { font: { sz: 10, name: 'Arial', color: { rgb: '94A3B8' } }, fill: { fgColor: { rgb: '0D1117' } } }
      else if (type === 'date-header') cell.s = { font: { bold: true, sz: 11, name: 'Arial', color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '0F172A' } } }
      else if (type === 'col-header') cell.s = { font: { bold: true, sz: 9, name: 'Arial', color: { rgb: 'A0AEC0' } }, fill: { fgColor: { rgb: '1E293B' } }, alignment: { horizontal: 'center' } }
      else if (type === 'data-warning') cell.s = { font: { sz: 10, color: { rgb: 'F59E0B' }, name: 'Arial' }, fill: { fgColor: { rgb: '292318' } } }
      else if (type === 'data-late') cell.s = { font: { sz: 10, color: { rgb: 'EF4444' }, name: 'Arial' } }
      else cell.s = { font: { sz: 10, name: 'Arial' } }
    }
  })
  ws['!merges'] = merges
  ws['!cols'] = includeNameCol
    ? [{ wch: 22 }, { wch: 26 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 }]
    : [{ wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 }]
  return ws
}

// ── Shared helper: build a day-grouped worksheet ──
function buildDayGroupedSheet(XLSX, monthRecords, internMap, includeNameCol = true) {
  const fmt = (ts) => ts?.toDate ? ts.toDate().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }) : '—'
  const shiftMap = { morning: 'Morning', mid: 'Mid', gy: 'GY' }

  // Group by date, sort dates ascending
  const byDate = {}
  monthRecords.forEach(r => {
    if (!byDate[r.date]) byDate[r.date] = []
    byDate[r.date].push(r)
  })
  const sortedDates = Object.keys(byDate).sort()

  // Build AOA (array of arrays) manually so we control every row
  const COLS = includeNameCol
    ? ['Name', 'Email', 'Shift', 'Time In', 'Time Out', 'Duration', 'Status']
    : ['Shift', 'Time In', 'Time Out', 'Duration', 'Status']
  const numCols = COLS.length

  const aoa = []   // all rows
  const merges = []   // merge ranges for date header cells
  const styles = {}   // row index → style type: 'date-header' | 'col-header' | 'data' | 'summary'

  sortedDates.forEach((date, di) => {
    // blank gap between days (except first)
    if (di > 0) aoa.push(Array(numCols).fill(''))

    // Date header row — spans all columns
    const dateLabel = new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
      weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
    })
    const dayRecs = byDate[date]
    const dateRowIdx = aoa.length
    aoa.push([`${dateLabel}   (${dayRecs.length} record${dayRecs.length !== 1 ? 's' : ''})`, ...Array(numCols - 1).fill('')])
    merges.push({ s: { r: dateRowIdx, c: 0 }, e: { r: dateRowIdx, c: numCols - 1 } })
    styles[dateRowIdx] = 'date-header'

    // Column header row
    const colRowIdx = aoa.length
    aoa.push(COLS)
    styles[colRowIdx] = 'col-header'

    // Sort records within day by time in
    dayRecs.sort((a, b) => (a.timeIn?.toDate?.()?.getTime() || 0) - (b.timeIn?.toDate?.()?.getTime() || 0))

    // Data rows
    dayRecs.forEach(r => {
      const intern = internMap?.[r.uid]
      const status = !r.timeOut ? 'No Time Out' : r.status === 'late' ? 'Late' : 'Complete'
      const row = includeNameCol
        ? [intern?.name || 'Unknown', intern?.email || '—', shiftMap[r.shift] || r.shift || '—', fmt(r.timeIn), fmt(r.timeOut), r.duration || '—', status]
        : [shiftMap[r.shift] || r.shift || '—', fmt(r.timeIn), fmt(r.timeOut), r.duration || '—', status]
      const dataRowIdx = aoa.length
      aoa.push(row)
      styles[dataRowIdx] = status === 'No Time Out' ? 'data-warning' : status === 'Late' ? 'data-late' : 'data'
    })
  })

  const ws = XLSX.utils.aoa_to_sheet(aoa)

  // Apply styles
  aoa.forEach((_, rowIdx) => {
    const type = styles[rowIdx]
    if (!type) return
    for (let c = 0; c < numCols; c++) {
      const addr = XLSX.utils.encode_cell({ r: rowIdx, c })
      if (!ws[addr]) ws[addr] = { v: '', t: 's' }
      const cell = ws[addr]
      if (type === 'date-header') {
        cell.s = { font: { bold: true, sz: 11, color: { rgb: 'FFFFFF' }, name: 'Arial' }, fill: { fgColor: { rgb: '0F172A' } }, alignment: { vertical: 'center' } }
      } else if (type === 'col-header') {
        cell.s = { font: { bold: true, sz: 9, color: { rgb: 'A0AEC0' }, name: 'Arial' }, fill: { fgColor: { rgb: '1E293B' } }, alignment: { horizontal: 'center' } }
      } else if (type === 'data-warning') {
        cell.s = { font: { sz: 10, color: { rgb: 'F59E0B' }, name: 'Arial' }, fill: { fgColor: { rgb: '292318' } } }
      } else if (type === 'data-late') {
        cell.s = { font: { sz: 10, color: { rgb: 'EF4444' }, name: 'Arial' } }
      } else {
        cell.s = { font: { sz: 10, name: 'Arial' } }
      }
    }
  })

  ws['!merges'] = merges
  ws['!cols'] = includeNameCol
    ? [{ wch: 22 }, { wch: 26 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 }]
    : [{ wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 }]

  return ws
}

function DownloadExcelModal({ interns, shiftSettings, onCancel }) {
  const today = new Date().toISOString().split('T')[0]
  const monthAgo = new Date(); monthAgo.setMonth(monthAgo.getMonth() - 1)
  const [dateFrom, setDateFrom] = useState(monthAgo.toISOString().split('T')[0])
  const [dateTo, setDateTo] = useState(today)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const handleDownload = async () => {
    if (dateFrom > dateTo) { setError('Start date must be before end date.'); return }
    setLoading(true); setError('')
    try {
      const records = await getAllAttendanceInRange(dateFrom, dateTo)
      const internMap = {}
      interns.forEach(i => { internMap[i.uid] = i })

      const byDate = {}
      records.forEach(r => {
        if (!r.date) return
        if (!byDate[r.date]) byDate[r.date] = []
        byDate[r.date].push(r)
      })

      const dates = Object.keys(byDate).sort((a, b) => b.localeCompare(a))
      if (dates.length === 0) { setError('No attendance records found in this date range.'); setLoading(false); return }

      const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.1/package/xlsx.mjs')
      const wb = XLSX.utils.book_new()
      const fmt = ts => ts?.toDate ? ts.toDate().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }) : '—'
      const shiftMap = { morning: 'Morning', mid: 'Mid', gy: 'GY' }
      const COLS = ['Name', 'Email', 'Schedule', 'Time In', 'Time Out', 'Duration', 'Status']

      dates.forEach(date => {
        const dayRecs = byDate[date].sort((a, b) => (a.timeIn?.toDate?.()?.getTime() || 0) - (b.timeIn?.toDate?.()?.getTime() || 0))
        const dateLabel = new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
        const sheetName = new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })

        const aoa = []; const merges = []; const styles = {}
        aoa.push([`${dateLabel}   (${dayRecs.length} record${dayRecs.length !== 1 ? 's' : ''})`, '', '', '', '', '', ''])
        merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: 6 } }); styles[0] = 'date-header'
        aoa.push(COLS); styles[1] = 'col-header'

        dayRecs.forEach(r => {
          const intern = internMap[r.uid]
          const status = !r.timeOut ? 'No Time Out' : r.status === 'late' ? 'Late' : 'Complete'
          const sc = shiftSettings[r.shift]
          const hrs = recordHours(r, sc)
          const schedule = hrs
            ? `${to12Hour(hrs.start)} – ${to12Hour(hrs.end)}${r.schedSource === 'adjustment' ? ' (adjusted)' : ''}`
            : shiftMap[r.shift] || r.shift || '—'
          const rowIdx = aoa.length
          aoa.push([intern?.name || 'Unknown', intern?.email || '—', schedule, fmt(r.timeIn), fmt(r.timeOut), r.duration || '—', status])
          styles[rowIdx] = status === 'No Time Out' ? 'data-warning' : status === 'Late' ? 'data-late' : 'data'
        })

        const present = dayRecs.filter(r => r.timeOut).length
        const missing = dayRecs.filter(r => !r.timeOut).length
        const late = dayRecs.filter(r => r.status === 'late').length
        aoa.push([])
        aoa.push([`Total: ${dayRecs.length}`, '', `Present: ${present}`, '', `Missing Time Out: ${missing}`, '', `Late: ${late}`])
        styles[aoa.length - 1] = 'summary'

        const ws = XLSX.utils.aoa_to_sheet(aoa)
        aoa.forEach((_, rowIdx) => {
          const type = styles[rowIdx]; if (!type) return
          for (let c = 0; c < 7; c++) {
            const addr = XLSX.utils.encode_cell({ r: rowIdx, c })
            if (!ws[addr]) ws[addr] = { v: '', t: 's' }
            const cell = ws[addr]
            if (type === 'date-header') cell.s = { font: { bold: true, sz: 12, color: { rgb: 'FFFFFF' }, name: 'Arial' }, fill: { fgColor: { rgb: '0F172A' } } }
            else if (type === 'col-header') cell.s = { font: { bold: true, sz: 9, color: { rgb: 'A0AEC0' }, name: 'Arial' }, fill: { fgColor: { rgb: '1E293B' } }, alignment: { horizontal: 'center' } }
            else if (type === 'data-warning') cell.s = { font: { sz: 10, color: { rgb: 'F59E0B' }, name: 'Arial' }, fill: { fgColor: { rgb: '292318' } } }
            else if (type === 'data-late') cell.s = { font: { sz: 10, color: { rgb: 'EF4444' }, name: 'Arial' } }
            else if (type === 'summary') cell.s = { font: { bold: true, sz: 9, color: { rgb: '94A3B8' }, name: 'Arial' } }
            else cell.s = { font: { sz: 10, name: 'Arial' } }
          }
        })
        ws['!merges'] = merges
        ws['!cols'] = [{ wch: 22 }, { wch: 26 }, { wch: 18 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 }]
        XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31))
      })

      XLSX.writeFile(wb, `OJTracker_Attendance_${dateFrom}_to_${dateTo}.xlsx`)
      onCancel()
    } catch (e) {
      console.error(e)
      setError('Failed to generate Excel file. Please try again.')
    }
    setLoading(false)
  }

  return (
    <div className="modal-overlay"><div className="modal">
      <div className="modal-title">📥 Download Attendance</div>
      <div className="modal-sub">Export attendance records as an Excel file. Each day gets its own sheet tab.</div>
      <div className="modal-form">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="modal-field">
            <label>From</label>
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} max={today} />
          </div>
          <div className="modal-field">
            <label>To</label>
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} max={today} />
          </div>
        </div>
        <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)', borderRadius: 8, padding: '12px 14px', fontSize: '0.75rem', color: 'var(--muted)', lineHeight: 1.6 }}>
          📊 Records from <strong style={{ color: 'var(--text)' }}>{dateFrom}</strong> to <strong style={{ color: 'var(--text)' }}>{dateTo}</strong> will be exported.<br />
          Each day = one sheet tab (e.g. "Mon, Mar 6"). Includes name, schedule, times, duration, and status.
        </div>
        {error && <div style={{ color: '#ff5f57', fontSize: '0.75rem' }}>{error}</div>}
        <div className="modal-actions">
          <button className="btn-modal-cancel" onClick={onCancel}>Cancel</button>
          <button className="btn-modal-confirm" onClick={handleDownload} disabled={loading}>
            {loading ? '⏳ Generating...' : '⬇ Download Excel'}
          </button>
        </div>
      </div>
    </div></div>
  )
}

// ── Download Single Intern Excel Modal ──
function DownloadInternExcelModal({ intern, logs, onCancel }) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const handleDownload = async () => {
    if (logs.length === 0) { setError('No attendance records found for this intern.'); return }
    setLoading(true); setError('')
    try {
      const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.1/package/xlsx.mjs')
      const wb = XLSX.utils.book_new()
      const shiftMap = { morning: 'Morning', mid: 'Mid', gy: 'GY' }

      // Group by month
      const byMonth = {}
      logs.forEach(r => {
        const month = r.date?.slice(0, 7)
        if (!month) return
        if (!byMonth[month]) byMonth[month] = []
        byMonth[month].push(r)
      })

      Object.keys(byMonth).sort().forEach(month => {
        const [year, mon] = month.split('-')
        const sheetName = new Date(parseInt(year), parseInt(mon) - 1, 1)
          .toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

        // Use shared helper — no name/email col since it's a single intern sheet
        const ws = buildDayGroupedSheet(XLSX, byMonth[month], null, false)

        // Prepend title rows by shifting existing data down
        XLSX.utils.sheet_add_aoa(ws, [], { origin: 'A1' }) // no-op to ensure ws is initialized

        // We'll rebuild with title at top
        const titleAoa = [
          [`Attendance Report — ${intern.name}`],
          [`${intern.email}   |   Shift: ${shiftMap[intern.shift] || intern.shift}   |   ${sheetName}`],
          [`Total Days: ${byMonth[month].length}   |   Late: ${byMonth[month].filter(r => r.status === 'late').length}   |   Missing Time Out: ${byMonth[month].filter(r => !r.timeOut).length}`],
          [],
        ]
        const finalWs = buildDayGroupedSheetWithTitle(XLSX, titleAoa, byMonth[month], false)
        XLSX.utils.book_append_sheet(wb, finalWs, sheetName.slice(0, 31))
      })

      XLSX.writeFile(wb, `${intern.name.replace(/\s+/g, '_')}_Attendance.xlsx`)
      onCancel()
    } catch (e) {
      console.error(e)
      setError('Failed to generate Excel file. Please try again.')
    }
    setLoading(false)
  }

  const months = [...new Set(logs.map(l => l.date?.slice(0, 7)).filter(Boolean))].sort()

  return (
    <div className="modal-overlay"><div className="modal">
      <div className="modal-title">📥 Download {intern.name}'s Attendance</div>
      <div className="modal-sub">Each month gets its own sheet, grouped by day.</div>
      <div className="modal-form">
        <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)', borderRadius: 8, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="intern-avatar" style={{ width: 36, height: 36, fontSize: '0.75rem', flexShrink: 0, ...avatarStyle(intern.avatarColor) }}>
              {intern.name?.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
            </div>
            <div>
              <div style={{ fontSize: '0.85rem', fontWeight: 700 }}>{intern.name}</div>
              <div style={{ fontSize: '0.7rem', color: 'var(--muted)' }}>{intern.email}</div>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginTop: 4 }}>
            {[['📋 Records', logs.length], ['📅 Months', months.length], ['⏱ Hours', `${Math.floor(intern.hoursRendered || 0)}h`]].map(([label, val]) => (
              <div key={label} style={{ background: 'rgba(255,255,255,0.03)', borderRadius: 6, padding: '8px 12px', textAlign: 'center' }}>
                <div style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--accent)' }}>{val}</div>
                <div style={{ fontSize: '0.62rem', color: 'var(--muted)', marginTop: 2 }}>{label}</div>
              </div>
            ))}
          </div>
          {months.length > 0 && <div style={{ fontSize: '0.68rem', color: 'var(--muted)' }}>Sheets: {months.map(m => monthLabel(m)).join(', ')}</div>}
        </div>
        {error && <div style={{ color: '#ff5f57', fontSize: '0.75rem' }}>{error}</div>}
        <div className="modal-actions">
          <button className="btn-modal-cancel" onClick={onCancel}>Cancel</button>
          <button className="btn-modal-confirm" onClick={handleDownload} disabled={loading}>
            {loading ? '⏳ Generating...' : '⬇ Download Excel'}
          </button>
        </div>
      </div>
    </div></div>
  )
}

// ── Edit Attendance Modal ──
function EditAttendanceModal({ log, onSave, onCancel }) {
  const fmt24 = (date) => date
    ? date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
    : ''

  const [timeIn, setTimeIn] = useState(log.timeIn?.toDate ? fmt24(log.timeIn.toDate()) : '')
  const [timeOut, setTimeOut] = useState(log.timeOut?.toDate ? fmt24(log.timeOut.toDate()) : '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const handleSave = async () => {
    if (!timeIn) { setError('Time in is required.'); return }
    setSaving(true); setError('')
    try { await onSave(timeIn, timeOut || null) }
    catch (e) { setError(e.message); setSaving(false) }
  }

  return (
    <div className="modal-overlay"><div className="modal">
      <div className="modal-title">Edit Attendance</div>
      <div className="modal-sub">
        Manually correct the time in/out for <strong>{log.date}</strong>.
      </div>
      <div className="modal-form">
        <div className="modal-field">
          <label>Time In</label>
          <input type="time" value={timeIn} onChange={e => setTimeIn(e.target.value)} />
        </div>
        <div className="modal-field">
          <label>Time Out <span style={{ color: 'var(--muted)', fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>(leave empty if still on shift)</span></label>
          <input type="time" value={timeOut} onChange={e => setTimeOut(e.target.value)} />
        </div>
        {error && <div style={{ color: '#ff5f57', fontSize: '0.75rem' }}>{error}</div>}
        <div className="modal-actions">
          <button className="btn-modal-cancel" onClick={onCancel}>Cancel</button>
          <button className="btn-modal-confirm" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div></div>
  )
}

// ── Settings Tab ──
function formatWhen(date) {
  if (!date) return 'just now'
  return date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

// ── Announcements tab: post updates for all interns ──
function AnnouncementsTab({ user }) {
  const [items, setItems]           = useState([])
  const [loading, setLoading]       = useState(true)
  const [loadError, setLoadError]   = useState('')
  const [title, setTitle]           = useState('')
  const [body, setBody]             = useState('')
  const [important, setImportant]   = useState(false)
  const [posting, setPosting]       = useState(false)
  const [error, setError]           = useState('')
  const [toDelete, setToDelete]     = useState(null)
  const [deleting, setDeleting]     = useState(false)
  const [deleteError, setDeleteError] = useState('')

  useEffect(() => {
    let active = true
    getAnnouncements()
      .then(list => { if (active) setItems(list) })
      .catch(err => { console.error(err); if (active) setLoadError('Could not load announcements.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const handlePost = async (e) => {
    e.preventDefault()
    if (!title.trim() || !body.trim()) { setError('Add a title and a message.'); return }
    setPosting(true); setError('')
    try {
      const created = await createAnnouncement({ title, body, important }, user)
      setItems(prev => [created, ...prev])
      setTitle(''); setBody(''); setImportant(false)
    } catch (err) {
      console.error(err)
      setError('Could not post the announcement. Check your connection and try again.')
    } finally {
      setPosting(false)
    }
  }

  const handleDelete = async () => {
    setDeleting(true); setDeleteError('')
    try {
      await deleteAnnouncement(toDelete.id)
      setItems(prev => prev.filter(a => a.id !== toDelete.id))
      setToDelete(null)
    } catch (err) {
      console.error(err)
      setDeleteError('Could not delete it. Please try again.')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="ann-stack">
      {/* Composer */}
      <div className="admin-card">
        <div className="admin-card-header">
          <div>
            <div className="admin-card-title">New announcement</div>
            <div className="admin-card-sub">Post an update for all interns.</div>
          </div>
        </div>
        <form className="ann-form" onSubmit={handlePost}>
          <div className="ann-field">
            <label htmlFor="ann-title">Title</label>
            <input
              id="ann-title" type="text" value={title}
              maxLength={ANNOUNCEMENT_LIMITS.title}
              placeholder="e.g. Office closed this Friday"
              onChange={e => setTitle(e.target.value)}
            />
          </div>
          <div className="ann-field">
            <label htmlFor="ann-body">Message</label>
            <textarea
              id="ann-body" rows={4} value={body}
              maxLength={ANNOUNCEMENT_LIMITS.body}
              placeholder="Write the details here…"
              onChange={e => setBody(e.target.value)}
            />
            <span className="ann-count">{body.length}/{ANNOUNCEMENT_LIMITS.body}</span>
          </div>
          {error && <div className="modal-error" role="alert">{error}</div>}
          <div className="ann-form-foot">
            <label className="ann-toggle">
              <input type="checkbox" checked={important} onChange={e => setImportant(e.target.checked)} />
              Mark as important
            </label>
            <button type="submit" className="btn-add" disabled={posting || !title.trim() || !body.trim()}>
              <MegaphoneIcon /> {posting ? 'Posting…' : 'Post announcement'}
            </button>
          </div>
        </form>
      </div>

      {/* Posted */}
      <div className="admin-card">
        <div className="admin-card-header">
          <div>
            <div className="admin-card-title">Posted announcements</div>
            <div className="admin-card-sub">
              {loading ? 'Loading…' : `${items.length} announcement${items.length === 1 ? '' : 's'}, newest first.`}
            </div>
          </div>
        </div>
        <div className="ann-list">
          {loading ? (
            <div className="empty-state">Loading…</div>
          ) : loadError ? (
            <div className="empty-state">{loadError}</div>
          ) : items.length === 0 ? (
            <div className="empty-state">No announcements yet. Your first post will appear here.</div>
          ) : (
            items.map(a => (
              <article className="ann-item" key={a.id}>
                <div className="ann-item-head">
                  <div className="ann-item-titlewrap">
                    <h3 className="ann-item-title">{a.title}</h3>
                    {a.important && <span className="ann-badge">Important</span>}
                  </div>
                  <button type="button" className="btn-icon danger" onClick={() => { setDeleteError(''); setToDelete(a) }}>
                    <TrashIcon /> Delete
                  </button>
                </div>
                <p className="ann-item-body">{a.body}</p>
                <div className="ann-item-meta">Posted by {a.authorName} · {formatWhen(a.createdAt)}</div>
              </article>
            ))
          )}
        </div>
      </div>

      {toDelete && (
        <div className="modal-overlay">
          <div className="modal">
            <div className="modal-title">Delete announcement</div>
            <div className="modal-sub">
              Delete <strong>{toDelete.title}</strong>? Interns won’t see it anymore. This can’t be undone.
            </div>
            {deleteError && <div className="modal-error" role="alert" style={{ marginBottom: 12 }}>{deleteError}</div>}
            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" onClick={() => setToDelete(null)} disabled={deleting}>Cancel</button>
              <button type="button" className="btn-modal-confirm" style={{ background: '#ff5f57' }} onClick={handleDelete} disabled={deleting}>
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// compact 24h hours like the Excel roster: "07:00","15:00" -> "0700–1500"
function rosterHours(cfg) {
  if (!cfg) return ''
  return `${cfg.start.replace(':', '')}–${cfg.end.replace(':', '')}`
}

// ── Weekly duty roster: duty days and rest days for every intern ──
function RosterCard({ interns, shiftSettings, adjustments = [], onSaved }) {
  const [filter, setFilter]   = useState('all')
  const [editing, setEditing] = useState(null)

  const todayKey  = DAYS[new Date().getDay()].key
  const todayName = DAYS[new Date().getDay()].long
  const shiftOrder = { morning: 0, mid: 1, gy: 2 }

  // This week's real dates (Sun–Sat) and the one-off adjustments that fall on them
  const todayIdx  = new Date().getDay()
  const weekDates = (() => {
    const start = new Date(); start.setDate(start.getDate() - start.getDay())
    return DAYS.map((_, i) => { const x = new Date(start); x.setDate(start.getDate() + i); return toLocalDate(x) })
  })()
  const adjMap = Object.fromEntries(adjustments.map(a => [`${a.uid}_${a.date}`, a]))

  const rows = interns
    .filter(i => filter === 'all' || i.shift === filter)
    .sort((a, b) => {
      const sd = (shiftOrder[a.shift] ?? 3) - (shiftOrder[b.shift] ?? 3)
      return sd !== 0 ? sd : (a.name || '').localeCompare(b.name || '')
    })

  const onDutyToday = rows.filter(i => getWeekSchedule(i)[todayKey] !== 'rest' || adjMap[`${i.uid}_${weekDates[todayIdx]}`]).length
  const restToday   = rows.length - onDutyToday

  return (
    <div className="admin-card">
      <div className="admin-card-header">
        <div>
          <div className="admin-card-title">Duty Roster</div>
          <div className="admin-card-sub">
            {rows.length === 0
              ? 'Each intern’s duty days and rest days.'
              : `Today is ${todayName} · ${onDutyToday} on duty · ${restToday} on rest`}
          </div>
        </div>
        <div className="task-subtabs" role="group" aria-label="Filter by shift">
          {[['all', 'All'], ['morning', 'Morning'], ['mid', 'Mid'], ['gy', 'GY']].map(([val, label]) => (
            <button
              key={val} type="button"
              className={`task-subtab ${filter === val ? 'active' : ''}`}
              aria-pressed={filter === val}
              onClick={() => setFilter(val)}
            >
              {label}
              <span className="subtab-count">{val === 'all' ? interns.length : interns.filter(i => i.shift === val).length}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="ro-legend" aria-label="Legend">
        <span className="ro-key ro-key--morning">Morning</span>
        <span className="ro-key ro-key--mid">Mid</span>
        <span className="ro-key ro-key--gy">GY</span>
        <span className="ro-key ro-key--rest">Rest day</span>
        <span className="ro-key ro-key--adj">Adjusted this week</span>
      </div>

      <div className="ro-scroll">
        <div className="ro-table">
          <div className="ro-grid ro-head">
            <div className="ro-th ro-person">Intern</div>
            {DAYS.map((d, i) => (
              <div key={d.key} className={`ro-th ro-day ${d.key === todayKey ? 'is-today' : ''}`}>
                {d.short}<span className="ro-date">{Number(weekDates[i].slice(8))}</span>
              </div>
            ))}
            <div className="ro-th" />
          </div>

          <div className="ro-rows">
            {rows.length === 0 && (
              <div className="empty-state">
                {interns.length === 0 ? 'No interns yet. Add interns to build the roster.' : 'No interns on this shift.'}
              </div>
            )}
            {rows.map(intern => {
              const week = getWeekSchedule(intern)
              const dutyDays = DAYS.filter(d => week[d.key] !== 'rest').length
              return (
                <div className="ro-grid ro-row" key={intern.uid}>
                  <div className="ro-person">
                    <div className="intern-avatar" style={avatarStyle(intern.avatarColor)}>{getInitials(intern.name)}</div>
                    <div className="ro-person-text">
                      <div className="intern-name">{intern.name}</div>
                      <div className="intern-email">
                        {dutyDays} duty · {7 - dutyDays} rest{!hasSavedSchedule(intern) && ' · default'}
                      </div>
                    </div>
                  </div>
                  {DAYS.map((d, i) => {
                    const adj = adjMap[`${intern.uid}_${weekDates[i]}`]
                    if (adj) {
                      return (
                        <div
                          key={d.key}
                          className={`ro-cell ro-cell--adj ${d.key === todayKey ? 'is-today' : ''}`}
                          title={`${d.long}: adjusted to ${to12Hour(adj.start)} – ${to12Hour(adj.end)}${adj.note ? ` (${adj.note})` : ''}`}
                        >
                          {`${adj.start.replace(':', '')}–${adj.end.replace(':', '')}`}
                        </div>
                      )
                    }
                    const value = week[d.key]
                    const isRest = value === 'rest'
                    const cfg = isRest ? null : shiftSettings[value]
                    return (
                      <div
                        key={d.key}
                        className={`ro-cell ro-cell--${isRest ? 'rest' : value} ${d.key === todayKey ? 'is-today' : ''}`}
                        title={isRest ? `${d.long}: rest day` : `${d.long}: ${cfg?.label || value} shift, ${to12Hour(cfg?.start || '')} – ${to12Hour(cfg?.end || '')}`}
                      >
                        {isRest ? 'Rest' : rosterHours(cfg)}
                      </div>
                    )
                  })}
                  <div>
                    <button type="button" className="btn-icon ro-edit" aria-label={`Edit roster for ${intern.name}`} onClick={() => setEditing(intern)}>
                      <PencilIcon />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {editing && (
        <EditRosterModal
          intern={editing}
          shiftSettings={shiftSettings}
          onCancel={() => setEditing(null)}
          onSave={async (week) => {
            const saved = await saveWeekSchedule(editing.uid, week)
            onSaved(editing.uid, saved)
            setEditing(null)
          }}
        />
      )}
    </div>
  )
}

function EditRosterModal({ intern, shiftSettings, onSave, onCancel }) {
  const [week, setWeek]       = useState(() => getWeekSchedule(intern))
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState('')

  const base = ['morning', 'mid', 'gy'].includes(intern.shift) ? intern.shift : 'morning'
  const label = (key) => {
    const sc = shiftSettings[key]
    return `${sc.label} (${to12Hour(sc.start)} – ${to12Hour(sc.end)})`
  }
  const setDay = (key, value) => setWeek(prev => ({ ...prev, [key]: value }))
  const preset = (fn) => setWeek(Object.fromEntries(DAYS.map(d => [d.key, fn(d.key)])))

  const handleSave = async () => {
    setLoading(true); setError('')
    try {
      await onSave(week)
    } catch (err) {
      console.error(err)
      setError('Could not save the roster. Please try again.')
      setLoading(false)
    }
  }

  return (
    <div className="modal-overlay"><div className="modal">
      <div className="modal-title">Duty roster</div>
      <div className="modal-sub">Set duty days and rest days for <strong>{intern.name}</strong>.</div>

      <div className="ro-presets">
        <button type="button" className="btn-icon" onClick={() => preset(k => (k === 'sat' || k === 'sun' ? 'rest' : base))}>Mon–Fri on duty</button>
        <button type="button" className="btn-icon" onClick={() => preset(() => base)}>All 7 days on duty</button>
      </div>

      <div className="modal-form">
        {DAYS.map(d => (
          <div className="modal-field ro-edit-row" key={d.key}>
            <label htmlFor={`ro-${d.key}`}>{d.long}</label>
            <select id={`ro-${d.key}`} value={week[d.key]} onChange={e => setDay(d.key, e.target.value)}>
              <option value="rest">Rest day</option>
              <option value="morning">{label('morning')}</option>
              <option value="mid">{label('mid')}</option>
              <option value="gy">{label('gy')}</option>
            </select>
          </div>
        ))}
        {error && <div className="modal-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn-modal-cancel" onClick={onCancel} disabled={loading}>Cancel</button>
          <button type="button" className="btn-modal-confirm" onClick={handleSave} disabled={loading}>{loading ? 'Saving…' : 'Save roster'}</button>
        </div>
      </div>
    </div></div>
  )
}

function formatDay(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

// Merge consecutive days with the same hours + note into one row ("Dec 10 – Dec 12")
function groupAdjustments(list) {
  const sorted = [...list].sort((a, b) => a.uid.localeCompare(b.uid) || a.date.localeCompare(b.date))
  const groups = []
  sorted.forEach(a => {
    const last = groups[groups.length - 1]
    if (last && last.uid === a.uid && last.start === a.start && last.end === a.end && last.note === a.note && addDays(last.to, 1) === a.date) {
      last.to = a.date
      last.ids.push(a.id)
    } else {
      groups.push({ uid: a.uid, start: a.start, end: a.end, note: a.note, from: a.date, to: a.date, ids: [a.id] })
    }
  })
  return groups.sort((a, b) => a.from.localeCompare(b.from))
}

// ── Schedule adjustments: one-off changes to an intern's hours ──
function AdjustmentsCard({ interns, shiftSettings, adjustments, loaded, loadError, onSaved, onDeleted }) {
  const [showAdd, setShowAdd]         = useState(false)
  const [toDelete, setToDelete]       = useState(null)
  const [deleting, setDeleting]       = useState(false)
  const [deleteError, setDeleteError] = useState('')

  const todayStr = toLocalDate(new Date())
  const groups   = groupAdjustments(adjustments)

  const handleDelete = async () => {
    setDeleting(true); setDeleteError('')
    try {
      await deleteAdjustments(toDelete.ids)
      onDeleted(toDelete.ids)
      setToDelete(null)
    } catch (err) {
      console.error(err)
      setDeleteError('Could not remove it. Please try again.')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="admin-card">
      <div className="admin-card-header">
        <div>
          <div className="admin-card-title">Schedule adjustments</div>
          <div className="admin-card-sub">One-off changes to an intern’s hours, like starting an hour later for a day.</div>
        </div>
        <button type="button" className="btn-add" onClick={() => setShowAdd(true)} disabled={interns.length === 0}>
          <PlusIcon /> Add adjustment
        </button>
      </div>

      <div className="adj-list">
        {!loaded ? (
          <div className="empty-state">Loading…</div>
        ) : loadError ? (
          <div className="empty-state">{loadError}</div>
        ) : groups.length === 0 ? (
          <div className="empty-state">No adjustments. Everyone follows their normal hours.</div>
        ) : (
          groups.map(g => {
            const intern = interns.find(i => i.uid === g.uid)
            const base = intern
              ? resolveSchedule({ dateStr: g.from, adjustment: null, weekSchedule: intern.weekSchedule, shiftKey: intern.shift, cfgs: shiftSettings })
              : null
            return (
              <div className={`adj-item ${g.to < todayStr ? 'is-past' : ''}`} key={g.ids[0]}>
                <div className="intern-avatar" style={avatarStyle(intern?.avatarColor)}>{getInitials(intern?.name)}</div>
                <div className="adj-main">
                  <div className="adj-top">
                    <span className="intern-name">{intern?.name || 'Unknown intern'}</span>
                    <span className="adj-date">{g.from === g.to ? formatDay(g.from) : `${formatDay(g.from)} – ${formatDay(g.to)}`}</span>
                  </div>
                  <div className="adj-hours">
                    {to12Hour(g.start)} – {to12Hour(g.end)}
                    {g.end <= g.start && <span className="adj-was"> (ends next day)</span>}
                    {base && <span className="adj-was"> · normally {to12Hour(base.start)} – {to12Hour(base.end)}</span>}
                  </div>
                  {g.note && <div className="adj-note">{g.note}</div>}
                </div>
                <button type="button" className="btn-icon danger" onClick={() => { setDeleteError(''); setToDelete(g) }}>
                  <TrashIcon /> Remove
                </button>
              </div>
            )
          })
        )}
      </div>

      {showAdd && (
        <AddAdjustmentModal
          interns={interns}
          shiftSettings={shiftSettings}
          onCancel={() => setShowAdd(false)}
          onSave={async (payload) => {
            const saved = await saveAdjustments(payload)
            onSaved(saved)
            setShowAdd(false)
          }}
        />
      )}

      {toDelete && (
        <div className="modal-overlay">
          <div className="modal">
            <div className="modal-title">Remove adjustment</div>
            <div className="modal-sub">
              Remove this adjustment? The intern goes back to their normal hours for {toDelete.from === toDelete.to ? 'that day' : 'those days'}.
              Attendance already recorded keeps the hours it was saved with.
            </div>
            {deleteError && <div className="modal-error" role="alert" style={{ marginBottom: 12 }}>{deleteError}</div>}
            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" onClick={() => setToDelete(null)} disabled={deleting}>Cancel</button>
              <button type="button" className="btn-modal-confirm" style={{ background: '#ff5f57' }} onClick={handleDelete} disabled={deleting}>
                {deleting ? 'Removing…' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function AddAdjustmentModal({ interns, shiftSettings, onSave, onCancel }) {
  const todayStr = toLocalDate(new Date())
  const [uid, setUid]       = useState('')
  const [from, setFrom]     = useState(todayStr)
  const [to, setTo]         = useState('')
  const [start, setStart]   = useState('')
  const [end, setEnd]       = useState('')
  const [note, setNote]     = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError]   = useState('')

  const sortedInterns = [...interns].sort((a, b) => (a.name || '').localeCompare(b.name || ''))
  const intern = interns.find(i => i.uid === uid)

  // The intern's normal hours on the first date (roster or shift)
  const baseFor = (internObj, dateStr) => (internObj && dateStr
    ? resolveSchedule({ dateStr, adjustment: null, weekSchedule: internObj.weekSchedule, shiftKey: internObj.shift, cfgs: shiftSettings })
    : null)
  const base = baseFor(intern, from)

  const pickIntern = (id) => {
    setUid(id)
    const b = baseFor(interns.find(i => i.uid === id), from)
    if (b) { setStart(b.start); setEnd(b.end) }
  }
  const quick = (hours) => {
    if (!base) return
    setStart(shiftTime(base.start, hours * 60))
    setEnd(shiftTime(base.end, hours * 60))
  }

  const buildDates = () => {
    const last = to || from
    const out = []
    let d = from
    while (d <= last && out.length <= 31) { out.push(d); d = addDays(d, 1) }
    return out
  }

  const handleSave = async () => {
    if (!uid)           { setError('Choose an intern.'); return }
    if (!from)          { setError('Choose the date.'); return }
    if (to && to < from) { setError('The last date must be on or after the first date.'); return }
    const dates = buildDates()
    if (dates.length > 31) { setError('You can adjust up to 31 days at a time.'); return }
    if (!start || !end) { setError('Set the start and end time.'); return }
    if (start === end)  { setError('The start and end time can’t be the same.'); return }
    setLoading(true); setError('')
    try {
      await onSave({ uid, dates, start, end, note })
    } catch (err) {
      console.error(err)
      setError('Could not save the adjustment. Please try again.')
      setLoading(false)
    }
  }

  return (
    <div className="modal-overlay"><div className="modal">
      <div className="modal-title">Add schedule adjustment</div>
      <div className="modal-sub">Change an intern’s hours for specific days. It overrides their roster and shift.</div>

      <div className="modal-form">
        <div className="modal-field">
          <label htmlFor="adj-intern">Intern</label>
          <select id="adj-intern" value={uid} onChange={e => pickIntern(e.target.value)}>
            <option value="">Select an intern…</option>
            {sortedInterns.map(i => <option key={i.uid} value={i.uid}>{i.name}</option>)}
          </select>
        </div>

        <div className="adj-two">
          <div className="modal-field">
            <label htmlFor="adj-from">From</label>
            <input id="adj-from" type="date" value={from} min={todayStr} onChange={e => setFrom(e.target.value)} />
          </div>
          <div className="modal-field">
            <label htmlFor="adj-to">To (optional)</label>
            <input id="adj-to" type="date" value={to} min={from || todayStr} onChange={e => setTo(e.target.value)} />
          </div>
        </div>

        {base && (
          <div className="adj-base">
            Normally {to12Hour(base.start)} – {to12Hour(base.end)}
            {base.restDay && ' · rest day on their roster (this puts them on duty)'}
          </div>
        )}

        <div className="adj-two">
          <div className="modal-field">
            <label htmlFor="adj-start">New start</label>
            <input id="adj-start" type="time" value={start} onChange={e => setStart(e.target.value)} />
          </div>
          <div className="modal-field">
            <label htmlFor="adj-end">New end</label>
            <input id="adj-end" type="time" value={end} onChange={e => setEnd(e.target.value)} />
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
          <label htmlFor="adj-note">Reason (optional)</label>
          <input id="adj-note" type="text" maxLength={120} value={note} placeholder="e.g. Approved by manager, school activity" onChange={e => setNote(e.target.value)} />
        </div>

        {error && <div className="modal-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn-modal-cancel" onClick={onCancel} disabled={loading}>Cancel</button>
          <button type="button" className="btn-modal-confirm" onClick={handleSave} disabled={loading}>{loading ? 'Saving…' : 'Save adjustment'}</button>
        </div>
      </div>
    </div></div>
  )
}

// ── Schedule tab: roster + adjustments + shift hours ──
function ScheduleTab({ interns, setInterns, shiftSettings, onSaveShiftSettings }) {
  const [adjustments, setAdjustments] = useState([])
  const [adjLoaded, setAdjLoaded]     = useState(false)
  const [adjError, setAdjError]       = useState('')

  useEffect(() => {
    let active = true
    const today = toLocalDate(new Date())
    getAdjustmentsInRange(addDays(today, -7), addDays(today, 60))
      .then(list => { if (active) setAdjustments(list) })
      .catch(err => { console.error(err); if (active) setAdjError('Could not load adjustments.') })
      .finally(() => { if (active) setAdjLoaded(true) })
    return () => { active = false }
  }, [])

  return (
    <div className="ad-stack">
      <RosterCard
        interns={interns}
        shiftSettings={shiftSettings}
        adjustments={adjustments}
        onSaved={(uid, week) => setInterns(prev => prev.map(i => i.uid === uid ? { ...i, weekSchedule: week } : i))}
      />
      <AdjustmentsCard
        interns={interns}
        shiftSettings={shiftSettings}
        adjustments={adjustments}
        loaded={adjLoaded}
        loadError={adjError}
        onSaved={(list) => setAdjustments(prev => [...prev.filter(a => !list.some(n => n.id === a.id)), ...list])}
        onDeleted={(ids) => setAdjustments(prev => prev.filter(a => !ids.includes(a.id)))}
      />
      <SettingsTab shiftSettings={shiftSettings} onSave={onSaveShiftSettings} />
    </div>
  )
}

// ── Requests: interns ask for a schedule change, the admin approves or declines ──
function RequestsTab({ requests, loaded, interns, shiftSettings, onApprove, onReject }) {
  const [busyId, setBusyId] = useState(null)
  const [errors, setErrors] = useState({})

  const pending = requests.filter(r => r.status === 'pending')
    .sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0))
  const decided = requests.filter(r => r.status !== 'pending').slice(0, 15)

  const act = async (req, fn) => {
    setBusyId(req.id)
    setErrors(prev => ({ ...prev, [req.id]: '' }))
    try {
      await fn(req)
    } catch (err) {
      console.error(err)
      setErrors(prev => ({ ...prev, [req.id]: 'Could not update this request. It may already be decided. Refresh and try again.' }))
    } finally {
      setBusyId(null)
    }
  }

  const card = (req, isDecided) => {
    const intern = interns.find(i => i.uid === req.uid)
    return (
      <article className="req-card" key={req.id}>
        <div className="req-head">
          <div className="intern-avatar" style={avatarStyle(intern?.avatarColor)}>{getInitials(intern?.name)}</div>
          <div className="req-who">
            <div className="intern-name">{intern?.name || 'Unknown intern'}</div>
            <div className="intern-email">
              {req.kind === 'roster' ? 'Weekly roster change' : 'One-date hours change'} · sent {formatWhen(req.createdAt)}
            </div>
          </div>
          {isDecided && (
            <span className={`req-status req-status--${req.status}`}>{req.status === 'approved' ? 'Approved' : 'Declined'}</span>
          )}
        </div>

        <div className="req-lines">
          {describeRequest(req, shiftSettings).map((line, i) => <div className="req-line" key={i}>{line}</div>)}
        </div>
        <div className="req-reason"><span>Reason</span>“{req.reason}”</div>

        {!isDecided && (
          <div className="req-actions">
            <button type="button" className="btn-add" disabled={busyId === req.id} onClick={() => act(req, onApprove)}>
              <CheckIcon /> {busyId === req.id ? 'Working…' : 'Approve'}
            </button>
            <button type="button" className="btn-icon danger" disabled={busyId === req.id} onClick={() => act(req, onReject)}>
              <XIcon /> Decline
            </button>
            <span className="req-hint">Approving updates the roster for you and the intern.</span>
          </div>
        )}
        {errors[req.id] && <div className="modal-error" role="alert">{errors[req.id]}</div>}
      </article>
    )
  }

  return (
    <div className="ad-stack">
      <div className="admin-card">
        <div className="admin-card-header">
          <div>
            <div className="admin-card-title">Schedule requests</div>
            <div className="admin-card-sub">
              {!loaded ? 'Loading…' : pending.length === 0 ? 'Nothing waiting for approval.' : `${pending.length} waiting for approval`}
            </div>
          </div>
        </div>
        <div className="req-list">
          {!loaded ? <div className="empty-state">Loading…</div>
            : pending.length === 0 ? <div className="empty-state">You’re all caught up.</div>
            : pending.map(r => card(r, false))}
        </div>
      </div>

      {decided.length > 0 && (
        <div className="admin-card">
          <div className="admin-card-header">
            <div>
              <div className="admin-card-title">Recent decisions</div>
              <div className="admin-card-sub">The last {decided.length} requests you handled.</div>
            </div>
          </div>
          <div className="req-list">{decided.map(r => card(r, true))}</div>
        </div>
      )}
    </div>
  )
}

function EditScheduleModal({ intern, shiftSettings, onSave, onCancel }) {
  const [shift, setShift] = useState(intern.shift || 'morning')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const label = (key) => {
    const sc = shiftSettings[key]
    return `${sc.label} (${to12Hour(sc.start)} – ${to12Hour(sc.end)})`
  }

  const handleSave = async () => {
    setLoading(true); setError('')
    try {
      await onSave(shift)
    } catch (err) {
      console.error(err)
      setError('Could not update the schedule. Please try again.')
      setLoading(false)
    }
  }

  return (
    <div className="modal-overlay"><div className="modal">
      <div className="modal-title">Edit Schedule</div>
      <div className="modal-sub">Choose a shift for <strong>{intern.name}</strong>.</div>
      <div className="modal-form">
        <div className="modal-field">
          <label>Shift</label>
          <select value={shift} onChange={e => setShift(e.target.value)}>
            <option value="morning">{label('morning')}</option>
            <option value="mid">{label('mid')}</option>
            <option value="gy">{label('gy')}</option>
          </select>
        </div>
        {error && <div className="modal-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn-modal-cancel" onClick={onCancel}>Cancel</button>
          <button type="button" className="btn-modal-confirm" onClick={handleSave} disabled={loading || shift === intern.shift}>
            {loading ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div></div>
  )
}

function SettingsTab({ shiftSettings, onSave }) {
  const [settings, setSettings] = useState(JSON.parse(JSON.stringify(shiftSettings)))
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)

  const handleChange = (shift, field, value) => {
    setSettings(prev => ({
      ...prev,
      [shift]: { ...prev[shift], [field]: value }
    }))
  }

  const handleSave = async () => {
    setSaving(true)
    await onSave(settings)
    setSaving(false)
    setSaved(true)
    setTimeout(() => setSaved(false), 2500)
  }

  const shiftKeys = ['morning', 'mid', 'gy']
  const shiftIcons = { morning: '🌅', mid: '🌤️', gy: '🌙' }

  return (
    <div className="admin-card">
      <div className="admin-card-header">
        <div className="admin-card-title">Shift Settings</div>
        <button className="btn-add" onClick={handleSave} disabled={saving}>
          {saving ? 'Saving...' : saved ? '✓ Saved!' : 'Save Changes'}
        </button>
      </div>
      <div className="settings-body">
        <div className="settings-desc">
          Configure the time range and late cutoff for each shift. These apply to all interns assigned to that shift.
        </div>
        <div className="shift-settings-grid">
          {shiftKeys.map(key => (
            <div className="shift-setting-card" key={key}>
              <div className="shift-setting-header">
                <span className="shift-setting-icon">{shiftIcons[key]}</span>
                <div>
                  <div className="shift-setting-name">{settings[key].label} Shift</div>
                  <div className="shift-setting-sub">
                    {to12Hour(settings[key].start)} – {to12Hour(settings[key].end)}
                  </div>
                </div>
              </div>
              <div className="shift-setting-fields">
                <div className="shift-field">
                  <label>Shift Label</label>
                  <input
                    value={settings[key].label}
                    onChange={e => handleChange(key, 'label', e.target.value)}
                  />
                </div>
                <div className="shift-field">
                  <label>Start Time</label>
                  <input
                    type="time"
                    value={settings[key].start}
                    onChange={e => handleChange(key, 'start', e.target.value)}
                  />
                </div>
                <div className="shift-field">
                  <label>End Time</label>
                  <input
                    type="time"
                    value={settings[key].end}
                    onChange={e => handleChange(key, 'end', e.target.value)}
                  />
                </div>
                <div className="shift-field">
                  <label>Late After</label>
                  <input
                    type="time"
                    value={settings[key].lateAfter}
                    onChange={e => handleChange(key, 'lateAfter', e.target.value)}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ── Reset Intern Password Modal ──
function ResetInternPasswordModal({ intern, onClose }) {
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')

  const handleReset = async () => {
    setLoading(true); setError('')
    try {
      await resetInternPassword(intern.email)
      setDone(true)
    } catch (e) {
      setError(e.message)
    }
    setLoading(false)
  }

  return (
    <div className="modal-overlay" style={{ zIndex: 1000 }}>
      <div className="modal">
        {done ? (
          <div style={{ textAlign: 'center', padding: '12px 0' }}>
            <div style={{ fontSize: '2rem', marginBottom: 10 }}>📧</div>
            <div className="modal-title">Reset Email Sent!</div>
            <div className="modal-sub">A password reset link was sent to <strong>{intern.email}</strong>. The intern can use it to set a new password.</div>
            <div className="modal-actions" style={{ marginTop: 20 }}>
              <button className="btn-modal-confirm" onClick={onClose}>Done</button>
            </div>
          </div>
        ) : (
          <>
            <div className="modal-title">🔑 Reset Password</div>
            <div className="modal-sub">Send a password reset link to this intern's email.</div>
            <div className="modal-form">
              <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8, padding: '12px 14px', fontSize: '0.8rem', lineHeight: 1.6 }}>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{intern.name}</div>
                <div style={{ color: 'var(--muted)' }}>{intern.email}</div>
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--muted)', lineHeight: 1.6 }}>
                A reset link will be sent to the intern's email. They must click it to set their new password. The link expires after 1 hour.
              </div>
              {error && <div style={{ color: '#ff5f57', fontSize: '0.75rem' }}>{error}</div>}
              <div className="modal-actions">
                <button className="btn-modal-cancel" onClick={onClose}>Cancel</button>
                <button className="btn-modal-confirm" onClick={handleReset} disabled={loading}>
                  {loading ? 'Sending...' : '📧 Send Reset Link'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ── Change Password Modal (Admin) ──
function AdminChangePwModal({ onClose }) {
  const [currentPw, setCurrentPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)

  const handleSubmit = async () => {
    if (newPw.length < 6) { setError('New password must be at least 6 characters.'); return }
    if (newPw !== confirmPw) { setError('New passwords do not match.'); return }
    if (newPw === currentPw) { setError('New password must be different from current.'); return }
    setLoading(true); setError('')
    try {
      await changePassword(currentPw, newPw)
      setSuccess(true)
    } catch (e) {
      if (e.code === 'auth/wrong-password' || e.code === 'auth/invalid-credential') setError('Current password is incorrect.')
      else setError(e.message)
    }
    setLoading(false)
  }

  return (
    <div className="modal-overlay" style={{ zIndex: 1000 }}>
      <div className="modal">
        {success ? (
          <div style={{ textAlign: 'center', padding: '12px 0' }}>
            <div style={{ fontSize: '2rem', marginBottom: 10 }}>✅</div>
            <div className="modal-title">Password Changed!</div>
            <div className="modal-sub">Your password has been updated successfully.</div>
            <div className="modal-actions" style={{ marginTop: 20 }}>
              <button className="btn-modal-confirm" onClick={onClose}>Done</button>
            </div>
          </div>
        ) : (
          <>
            <div className="modal-title">🔑 Change Password</div>
            <div className="modal-sub">Enter your current password to set a new one.</div>
            <div className="modal-form">
              <div className="modal-field">
                <label>Current Password</label>
                <input type="password" placeholder="Your current password" value={currentPw} onChange={e => setCurrentPw(e.target.value)} />
              </div>
              <div className="modal-field">
                <label>New Password</label>
                <input type="password" placeholder="Min. 6 characters" value={newPw} onChange={e => setNewPw(e.target.value)} />
              </div>
              <div className="modal-field">
                <label>Confirm New Password</label>
                <input type="password" placeholder="Repeat new password" value={confirmPw} onChange={e => setConfirmPw(e.target.value)} />
              </div>
              {error && <div style={{ color: '#ff5f57', fontSize: '0.75rem' }}>{error}</div>}
              <div className="modal-actions">
                <button className="btn-modal-cancel" onClick={onClose}>Cancel</button>
                <button className="btn-modal-confirm" onClick={handleSubmit} disabled={loading}>
                  {loading ? 'Saving...' : 'Change Password'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ── Main Component ──
export default function AdminDashboard({ user, onLogout }) {
  const [tab, setTab] = useState('interns')
  const [taskTab, setTaskTab] = useState('solo')
  const [interns, setInterns] = useState([])
  const [tasks, setTasks] = useState([])
  const [modal, setModal] = useState(null)
  const [showTheme, setShowTheme] = useState(false)
  const [showChangePw, setShowChangePw] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [requests, setRequests] = useState([])
  const [reqLoaded, setReqLoaded] = useState(false)
  const menuRef = useRef(null)
  const menuBtnRef = useRef(null)
  const [resetPasswordIntern, setResetPasswordIntern] = useState(null)
  const [selectedIntern, setSelectedIntern] = useState(null)
  const [selectedTask, setSelectedTask] = useState(null)
  const [viewingAttendance, setViewingAttendance] = useState(null)
  const [attendanceLogs, setAttendanceLogs] = useState([])
  const [loadingData, setLoadingData] = useState(true)
  const [todayAttendance, setTodayAttendance] = useState([])
  const [selectedMonth, setSelectedMonth] = useState('all')
  const [hoveredTaskId, setHoveredTaskId] = useState(null)
  const [expandedTaskId, setExpandedTaskId] = useState(null)
  const [internShiftFilter, setInternShiftFilter] = useState('all')
  const [editingLog, setEditingLog] = useState(null)
  const [allLogs, setAllLogs] = useState([])
  const [allLogsLoading, setAllLogsLoading] = useState(false)
  const [allLogsMonth, setAllLogsMonth] = useState('all') // { log, internUid }
  const [shiftSettings, setShiftSettings] = useState({
    morning: { label: 'Morning', start: '07:00', end: '15:00', lateAfter: '07:00' },
    mid: { label: 'Mid', start: '13:00', end: '22:00', lateAfter: '13:00' },
    gy: { label: 'GY', start: '22:00', end: '07:00', lateAfter: '22:00' },
  })

  useEffect(() => {
    Promise.all([getAllInterns(), getAllTasks(), getTodayAttendance(), getShiftSettings()])
      .then(([i, t, att, shifts]) => { setInterns(i); setTasks(t); setTodayAttendance(att); setShiftSettings(shifts) })
      .catch(console.error)
      .finally(() => setLoadingData(false))
  }, [])

  useEffect(() => {
    if (!viewingAttendance) return
    Promise.resolve().then(() => {
      setSelectedMonth('all')
      getAttendanceLogs(viewingAttendance.uid).then(setAttendanceLogs).catch(console.error)
    })
  }, [viewingAttendance])

  // Load all attendance logs when attendance tab is opened
  useEffect(() => {
    if (tab !== 'attendance' || viewingAttendance) return
    Promise.resolve().then(() => {
      setAllLogsLoading(true)
      getAllAttendanceInRange('2000-01-01', '2099-12-31')
        .then(setAllLogs)
        .catch(console.error)
        .finally(() => setAllLogsLoading(false))
    })
  }, [tab, viewingAttendance])

  const handleAddIntern = async (form) => {
    await addIntern(form.email, form.password, form.name, parseInt(form.hoursRequired), form.shift)
    setInterns(await getAllInterns())
    // Don't close modal here — AddInternModal shows success screen itself
  }

  const handleRemoveIntern = async () => {
    await removeIntern(selectedIntern.uid)
    setInterns(p => p.filter(i => i.uid !== selectedIntern.uid))
    setModal(null); setSelectedIntern(null)
  }

  const handleAssignSolo = async (form) => {
    await assignTask(form.internUid, form.title, form.desc, form.priority, user?.name || 'Admin')
    setTasks(await getAllTasks()); setModal(null)
  }

  const handleAssignGroup = async (form) => {
    await assignGroupTask(form.memberUids, form.leaderUid, form.title, form.desc, form.priority, user?.name || 'Admin')
    setTasks(await getAllTasks()); setModal(null)
  }

  const handleDeleteTask = async () => {
    await deleteTask(selectedTask.id)
    setTasks(prev => prev.filter(t => t.id !== selectedTask.id))
    setModal(null); setSelectedTask(null)
  }

  const handleEditAttendance = async (timeInStr, timeOutStr) => {
    const { log, internUid } = editingLog
    const toDate = (str) => {
      const [h, m] = str.split(':').map(Number)
      const d = new Date(`${log.date}T00:00:00`)
      d.setHours(h, m, 0, 0)
      return d
    }
    const timeInDate = toDate(timeInStr)
    const timeOutDate = timeOutStr ? toDate(timeOutStr) : null
    // If timeout is before timein (crosses midnight), add a day
    if (timeOutDate && timeOutDate < timeInDate) timeOutDate.setDate(timeOutDate.getDate() + 1)
    await editAttendanceRecord(internUid, log.date, timeInDate, timeOutDate)
    setAttendanceLogs(await getAttendanceLogs(internUid))
    setEditingLog(null)
  }

  const handleLogout = async () => { await logoutUser(); onLogout() }

  const handleChangeShift = async (shift) => {
    const target = selectedIntern
    await updateInternShift(target.uid, shift)
    setInterns(prev => prev.map(i => i.uid === target.uid ? { ...i, shift } : i))
    setSelectedIntern({ ...target, shift })
    setModal(null)
  }

  // Live schedule requests from interns (the bell + Requests tab update the moment one arrives)
  useEffect(() => {
    return subscribeAllRequests(
      (list) => { setRequests(list); setReqLoaded(true) },
      (err) => { console.error(err); setReqLoaded(true) },
    )
  }, [])
  const pendingCount = requests.filter(r => r.status === 'pending').length

  const handleApproveRequest = async (req) => {
    let week = null
    if (req.kind === 'roster') {
      const intern = interns.find(i => i.uid === req.uid)
      if (!intern) throw new Error('This intern no longer exists.')
      // apply only the requested days on top of their CURRENT roster
      week = { ...getWeekSchedule(intern), ...cleanRosterChanges(req.changes) }
    }
    await approveScheduleRequest(req, week)
    if (week) setInterns(prev => prev.map(i => i.uid === req.uid ? { ...i, weekSchedule: week } : i))
  }

  // Phone menu: close on outside tap or Escape, arrow keys move between items
  useEffect(() => {
    if (!menuOpen) return
    menuRef.current?.querySelector('[role="menuitem"]')?.focus()
    const onPointer = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') { setMenuOpen(false); menuBtnRef.current?.focus() } }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  const onMenuKeyDown = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const items = [...menuRef.current.querySelectorAll('[role="menuitem"]')]
    const i = items.indexOf(document.activeElement)
    const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length
    items[next].focus()
    e.preventDefault()
  }
  const runMenuAction = (fn) => { setMenuOpen(false); fn() }

  const presentCount = todayAttendance.filter(a => a.timeIn && !a.timeOut && interns.find(i => i.uid === a.uid)).length
  const soloTasks = tasks.filter(t => t.type !== 'group')
  const groupTasks = tasks.filter(t => t.type === 'group')

  return (
    <div className="admin-dashboard">
      {modal === 'add' && <AddInternModal onAdd={handleAddIntern} onCancel={() => setModal(null)} shiftSettings={shiftSettings} />}
      {modal === 'assign-solo' && <AssignSoloModal interns={interns} onAssign={handleAssignSolo} onCancel={() => setModal(null)} />}
      {modal === 'assign-group' && <AssignGroupModal interns={interns} onAssign={handleAssignGroup} onCancel={() => setModal(null)} />}
      {modal === 'confirm-remove' && <ConfirmModal name={selectedIntern?.name} onConfirm={handleRemoveIntern} onCancel={() => setModal(null)} />}
      {modal === 'confirm-delete-task' && (
        <div className="modal-overlay"><div className="modal">
          <div className="modal-title">Delete Task</div>
          <div className="modal-sub">Are you sure you want to delete <strong>"{selectedTask?.title}"</strong>? This cannot be undone.</div>
          <div className="modal-actions">
            <button className="btn-modal-cancel" onClick={() => { setModal(null); setSelectedTask(null) }}>Cancel</button>
            <button className="btn-modal-confirm" style={{ background: '#ff5f57' }} onClick={handleDeleteTask}>Delete</button>
          </div>
        </div></div>
      )}
      {editingLog && <EditAttendanceModal log={editingLog.log} onSave={handleEditAttendance} onCancel={() => setEditingLog(null)} />}
      {modal === 'download-excel' && <DownloadExcelModal interns={interns} shiftSettings={shiftSettings} onCancel={() => setModal(null)} />}
      {modal === 'download-excel-intern' && viewingAttendance && (
        <DownloadInternExcelModal intern={viewingAttendance} logs={attendanceLogs} onCancel={() => setModal(null)} />
      )}
      {modal === 'edit-schedule' && selectedIntern && (
        <EditScheduleModal intern={selectedIntern} shiftSettings={shiftSettings} onSave={handleChangeShift} onCancel={() => setModal(null)} />
      )}
      {showTheme && <ThemePicker onClose={() => setShowTheme(false)} />}
      {showChangePw && <AdminChangePwModal onClose={() => setShowChangePw(false)} />}
      {resetPasswordIntern && <ResetInternPasswordModal intern={resetPasswordIntern} onClose={() => setResetPasswordIntern(null)} />}

      <div className="admin-body">
        {/* Header */}
        <header className="ad-head">
          <div className="ad-brand">
            <span className="ad-brand-mark"><CapIcon /></span>
            <span className="ad-brand-name">OJTracker</span>
            <span className="ad-brand-sep" aria-hidden="true" />
            <span className="ad-brand-tag">Admin portal</span>
          </div>

          <div className="ad-hello">
            <div className="ad-hello-text">
              <p className="ad-welcome">Welcome!</p>
              <h1 className="ad-name">{user?.name || 'Admin'}</h1>
              <p className="ad-role">OJT Administrator</p>
            </div>

            <div className="ad-actions">
            <button
              type="button"
              className={`ad-bell ${pendingCount > 0 ? 'has-pending' : ''}`}
              aria-label={pendingCount > 0 ? `Schedule requests, ${pendingCount} waiting` : 'Schedule requests'}
              onClick={() => { setTab('requests'); setViewingAttendance(null) }}
            >
              <span className="ad-bell-icon" key={pendingCount}><BellIcon /></span>
              {pendingCount > 0 && <span className="ad-bell-badge">{pendingCount > 9 ? '9+' : pendingCount}</span>}
            </button>

            <div className="ad-toolbar" role="toolbar" aria-label="Account actions">
              <button type="button" className="ad-tool" onClick={() => setShowChangePw(true)}><LockIcon /> Password</button>
              <span className="ad-tool-sep" aria-hidden="true" />
              <button type="button" className="ad-tool" onClick={() => setShowTheme(true)}><MoonIcon /> Theme</button>
              <span className="ad-tool-sep" aria-hidden="true" />
              <button type="button" className="ad-tool" onClick={handleLogout}><LogoutIcon /> Logout</button>
            </div>

            <div className="ad-menu" ref={menuRef}>
              <button
                ref={menuBtnRef} type="button" className="ad-menu-btn"
                aria-haspopup="menu" aria-expanded={menuOpen}
                aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                onClick={() => setMenuOpen(o => !o)}
              >
                {menuOpen ? <CloseIcon /> : <MenuIcon />}
              </button>
              {menuOpen && (
                <div className="ad-menu-panel" role="menu" onKeyDown={onMenuKeyDown}>
                  <button type="button" role="menuitem" className="ad-menu-item" onClick={() => runMenuAction(() => setShowChangePw(true))}><LockIcon /> Password</button>
                  <button type="button" role="menuitem" className="ad-menu-item" onClick={() => runMenuAction(() => setShowTheme(true))}><MoonIcon /> Theme</button>
                  <button type="button" role="menuitem" className="ad-menu-item" onClick={() => runMenuAction(handleLogout)}><LogoutIcon /> Logout</button>
                </div>
              )}
            </div>
            </div>
          </div>
        </header>

        {/* Metrics */}
        <div className="ad-metrics">
          <div className="ad-metric ad-metric--navy">
            <div className="ad-metric-top">
              <span className="ad-metric-label">Total interns</span>
              <span className="ad-metric-icon"><UsersIcon /></span>
            </div>
            <div className="ad-metric-value"><CountUp value={interns.length} /></div>
            <div className="ad-metric-desc">Interns in your workspace</div>
          </div>

          {/* Present Now — hover shows who is in */}
          <div className="ad-metric present-now-card">
            <div className="ad-metric-top">
              <span className="ad-metric-label">Present now</span>
              <span className="ad-metric-icon"><ClockIconLg /></span>
            </div>
            <div className="ad-metric-value"><CountUp value={presentCount} /></div>
            <div className="ad-metric-desc">Interns currently clocked in</div>
            <button
              type="button" className="present-refresh-btn" title="Refresh" aria-label="Refresh present count"
              onClick={async (e) => { e.stopPropagation(); setTodayAttendance(await getTodayAttendance()) }}
            >
              <RefreshIcon />
            </button>
            <div className="present-tooltip">
              <div className="present-tooltip-title">Currently in office</div>
              {presentCount === 0 ? (
                <div className="present-tooltip-empty">No one is timed in right now.</div>
              ) : (
                todayAttendance
                  .filter(a => a.timeIn && !a.timeOut && interns.find(i => i.uid === a.uid))
                  .map(a => {
                    const intern = interns.find(i => i.uid === a.uid)
                    const timeInStr = a.timeIn?.toDate
                      ? a.timeIn.toDate().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
                      : '—'
                    return (
                      <div className="present-tooltip-row" key={a.uid}>
                        <div className="present-tooltip-avatar" style={avatarStyle(intern?.avatarColor)}>{getInitials(intern?.name)}</div>
                        <div>
                          <div className="present-tooltip-name">{intern?.name || 'Unknown'}</div>
                          <div className="present-tooltip-time">Timed in at {timeInStr}</div>
                        </div>
                      </div>
                    )
                  })
              )}
            </div>
          </div>

          <div className="ad-metric">
            <div className="ad-metric-top">
              <span className="ad-metric-label">Active tasks</span>
              <span className="ad-metric-icon"><ClipboardIcon /></span>
            </div>
            <div className="ad-metric-value"><CountUp value={tasks.filter(t => t.status !== 'done').length} /></div>
            <div className="ad-metric-desc">Tasks to keep on your radar</div>
          </div>
        </div>

        {/* Tabs */}
        <div className="ad-tabs-row">
          <div className="ad-tabs" role="tablist">
            {[
              ['interns', 'Interns', <UsersIcon />],
              ['tasks', 'Tasks', <ClipboardIcon />],
              ['attendance', 'Attendance', <CalendarCheckIcon />],
              ['requests', 'Requests', <InboxIcon />],
              ['announcements', 'Announcements', <MegaphoneIcon />],
              ['settings', 'Schedule', <CalendarClockIcon />],
            ].map(([key, label, icon]) => (
              <button
                key={key} type="button" role="tab" aria-selected={tab === key}
                className={`ad-tab ${tab === key ? 'active' : ''}`}
                onClick={() => { setTab(key); setViewingAttendance(null) }}
              >
                {icon} {label}
                {key === 'requests' && pendingCount > 0 && <span className="ad-tab-badge">{pendingCount}</span>}
              </button>
            ))}
          </div>
          <span className="ad-tabs-hint">Manage your OJT workspace</span>
        </div>

        {loadingData ? (
          <AdminSkeleton />
        ) : (
          <>
            {/* ── INTERNS TAB ── */}
            {tab === 'interns' && (() => {
              const shiftOrder = { morning: 0, mid: 1, gy: 2 }
              const shown = interns
                .filter(intern => internShiftFilter === 'all' || intern.shift === internShiftFilter)
                .sort((a, b) => {
                  const sd = (shiftOrder[a.shift] ?? 3) - (shiftOrder[b.shift] ?? 3)
                  if (sd !== 0) return sd
                  return (a.name || '').localeCompare(b.name || '')
                })
              const hasSelection = !!selectedIntern
              const toggleSelect = (intern) => setSelectedIntern(selectedIntern?.uid === intern.uid ? null : intern)

              return (
                <div className="admin-card">
                  <div className="admin-card-header">
                    <div>
                      <div className="admin-card-title">All Interns</div>
                      <div className="admin-card-sub">Schedules, training hours and tasks in one place.</div>
                    </div>
                    <div className="admin-card-tools">
                      {/* Shift filter */}
                      <div className="task-subtabs" role="group" aria-label="Filter by shift">
                        {[['all', 'All', null], ['morning', 'Morning', SunriseIcon], ['mid', 'Mid', SunIcon], ['gy', 'GY', MoonIcon]].map(([val, label, ShiftIcon]) => (
                          <button
                            key={val} type="button"
                            className={`task-subtab ${internShiftFilter === val ? 'active' : ''}`}
                            aria-pressed={internShiftFilter === val}
                            onClick={() => { setInternShiftFilter(val); setSelectedIntern(null) }}
                          >
                            {ShiftIcon && <ShiftIcon />}
                            {label}
                            <span className="subtab-count">
                              {val === 'all' ? interns.length : interns.filter(i => i.shift === val).length}
                            </span>
                          </button>
                        ))}
                      </div>
                      <button type="button" className="btn-add" onClick={() => setModal('add')}><PlusIcon /> Add Intern</button>
                    </div>
                  </div>

                  <div className="intern-table-header" style={{ gridTemplateColumns: INTERN_COLS }}>
                    <div className="intern-th">Intern</div>
                    <div className="intern-th">Schedule</div>
                    <div className="intern-th">Hours Rendered</div>
                    <div className="intern-th">Tasks</div>
                  </div>

                  <div className="intern-rows">
                    {shown.length === 0 && (
                      <div className="empty-state">
                        {internShiftFilter === 'all'
                          ? 'No interns yet. Add your first intern to get started.'
                          : `No interns on the ${shiftSettings[internShiftFilter]?.label || internShiftFilter} shift.`}
                      </div>
                    )}
                    {shown.map(intern => {
                      const internTasks = tasks.filter(t =>
                        (t.type !== 'group' && t.internUid === intern.uid) ||
                        (t.type === 'group' && t.memberUids?.includes(intern.uid))
                      )
                      const done = internTasks.filter(t => t.status === 'done').length
                      const isSelected = selectedIntern?.uid === intern.uid
                      return (
                        <div
                          className={`intern-row is-selectable ${isSelected ? 'is-selected' : ''}`}
                          key={intern.uid}
                          role="button" tabIndex={0} aria-pressed={isSelected}
                          style={{ gridTemplateColumns: INTERN_COLS }}
                          onClick={() => toggleSelect(intern)}
                          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSelect(intern) } }}
                        >
                          <div className="intern-name-cell">
                            <div className="intern-avatar" style={avatarStyle(intern.avatarColor)}>{getInitials(intern.name)}</div>
                            <div>
                              <div className="intern-name">{intern.name}</div>
                              <div className="intern-email">{intern.email}</div>
                            </div>
                          </div>
                          <div data-label="Schedule">
                            <span className="intern-schedule-badge">
                              <ClockIcon /> {to12Hour(shiftSettings[intern.shift]?.start || '07:00')} – {to12Hour(shiftSettings[intern.shift]?.end || '15:00')}
                            </span>
                          </div>
                          <div className="intern-td" data-label="Hours rendered"><strong>{formatHoursValue(intern.hoursRendered)}</strong> hrs</div>
                          <div className="intern-td" data-label="Tasks"><strong>{done}/{internTasks.length}</strong> done</div>
                        </div>
                      )
                    })}
                  </div>

                  <div className="intern-footer">
                    <span className="intern-footer-text">
                      {hasSelection
                        ? <><strong>{selectedIntern.name}</strong> selected</>
                        : <>
                            {internShiftFilter === 'all'
                              ? `Showing all ${interns.length} intern${interns.length === 1 ? '' : 's'}`
                              : `Showing ${shown.length} of ${interns.length} interns`}
                            {shown.length > 0 && ' · Select a row to manage'}
                          </>}
                    </span>
                    <div className="intern-footer-actions">
                      <button type="button" className="footer-action" disabled={!hasSelection}
                        onClick={() => { setViewingAttendance(selectedIntern); setTab('attendance') }}>
                        <CalendarCheckIcon /> Attendance
                      </button>
                      <span className="footer-sep" aria-hidden="true" />
                      <button type="button" className="footer-action" disabled={!hasSelection} onClick={() => setModal('edit-schedule')}>
                        <ClockIcon /> Edit schedule
                      </button>
                      <span className="footer-sep" aria-hidden="true" />
                      <button type="button" className="footer-action" disabled={!hasSelection} onClick={() => setResetPasswordIntern(selectedIntern)}>
                        <KeyIcon /> Reset password
                      </button>
                      <span className="footer-sep" aria-hidden="true" />
                      <button type="button" className="footer-action danger" disabled={!hasSelection} onClick={() => setModal('confirm-remove')}>
                        <XIcon /> Remove intern
                      </button>
                    </div>
                  </div>
                </div>
              )
            })()}

            {/* ── TASKS TAB ── */}
            {tab === 'tasks' && (
              <div className="admin-card">
                <div className="admin-card-header">
                  <div style={{ display: 'flex', align: 'center', gap: '12px', alignItems: 'center' }}>
                    <div className="admin-card-title">Tasks</div>
                    {/* Solo / Group subtabs */}
                    <div className="task-subtabs">
                      <button className={`task-subtab ${taskTab === 'solo' ? 'active' : ''}`} onClick={() => setTaskTab('solo')}>
                        Solo <span className="subtab-count">{soloTasks.length}</span>
                      </button>
                      <button className={`task-subtab ${taskTab === 'group' ? 'active' : ''}`} onClick={() => setTaskTab('group')}>
                        Group <span className="subtab-count">{groupTasks.length}</span>
                      </button>
                    </div>
                  </div>
                  <button className="btn-add" onClick={() => setModal(taskTab === 'solo' ? 'assign-solo' : 'assign-group')}>
                    + {taskTab === 'solo' ? 'Solo Task' : 'Group Task'}
                  </button>
                </div>

                {/* SOLO tasks list */}
                {taskTab === 'solo' && (
                  <>
                    <div className="intern-table-header" style={{ gridTemplateColumns: '1.5fr 1.2fr 0.8fr 0.8fr 0.8fr 0.5fr' }}>
                      <div className="intern-th">Task</div>
                      <div className="intern-th">Intern</div>
                      <div className="intern-th">Priority</div>
                      <div className="intern-th">Status</div>
                      <div className="intern-th">Assigned By</div>
                      <div className="intern-th"></div>
                    </div>
                    <div className="intern-rows">
                      {soloTasks.length === 0 && <div style={{ padding: '48px 24px', textAlign: 'center', color: 'var(--muted)', fontSize: '0.8rem' }}>No solo tasks yet.</div>}
                      {soloTasks.map(task => {
                        const intern = interns.find(i => i.uid === task.internUid)
                        const expanded = expandedTaskId === task.id
                        return (
                          <div key={task.id}>
                            <div className="intern-row task-row-clickable" style={{ gridTemplateColumns: '1.5fr 1.2fr 0.8fr 0.8fr 0.8fr 0.5fr' }}
                              onClick={() => setExpandedTaskId(expanded ? null : task.id)}>
                              <div>
                                <div className="intern-name" style={{ fontSize: '0.85rem' }}>{task.title}</div>
                                {task.desc && !expanded && <div className="intern-email task-desc-preview">{task.desc.slice(0, 60)}{task.desc.length > 60 ? '…' : ''}</div>}
                              </div>
                              <div className="intern-name-cell">
                                <div className="intern-avatar" style={{ width: 28, height: 28, fontSize: '0.65rem', ...avatarStyle(intern?.avatarColor) }}>{getInitials(intern?.name)}</div>
                                <span className="intern-td">{intern?.name || 'Unknown'}</span>
                              </div>
                              <div><span className={`priority-tag ${task.priority}`}>{PRIORITY_LABELS[task.priority]}</span></div>
                              <div><span className={`status-tag ${task.status}`}>{STATUS_LABELS[task.status]}</span></div>
                              <div className="intern-td muted">{task.assignedBy}</div>
                              <div onClick={e => e.stopPropagation()}>
                                <button className="btn-icon danger" onClick={() => { setSelectedTask(task); setModal('confirm-delete-task') }}>✕</button>
                              </div>
                            </div>
                            {expanded && task.desc && (
                              <div className="task-desc-expanded">
                                <div className="task-desc-label">📋 Task Description</div>
                                <div className="task-desc-full">{task.desc}</div>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}

                {/* GROUP tasks list */}
                {taskTab === 'group' && (
                  <>
                    <div className="intern-table-header" style={{ gridTemplateColumns: '1.5fr 1.2fr 1fr 0.8fr 0.5fr' }}>
                      <div className="intern-th">Task</div>
                      <div className="intern-th">Leader</div>
                      <div className="intern-th">Members</div>
                      <div className="intern-th">Status</div>
                      <div className="intern-th"></div>
                    </div>
                    <div className="intern-rows">
                      {groupTasks.length === 0 && <div style={{ padding: '48px 24px', textAlign: 'center', color: 'var(--muted)', fontSize: '0.8rem' }}>No group tasks yet.</div>}
                      {groupTasks.map(task => {
                        const leader = interns.find(i => i.uid === task.leaderUid)
                        const members = (task.memberUids || []).map(uid => interns.find(i => i.uid === uid)).filter(Boolean)
                        const expanded = expandedTaskId === task.id
                        return (
                          <div key={task.id}>
                            <div className="intern-row task-row-clickable" style={{ gridTemplateColumns: '1.5fr 1.2fr 1fr 0.8fr 0.5fr' }}
                              onClick={() => setExpandedTaskId(expanded ? null : task.id)}>
                              <div>
                                <div className="intern-name" style={{ fontSize: '0.85rem' }}>{task.title}</div>
                                {task.desc && !expanded && <div className="intern-email task-desc-preview">{task.desc.slice(0, 60)}{task.desc.length > 60 ? '…' : ''}</div>}
                                <span className={`priority-tag ${task.priority}`} style={{ marginTop: 6, display: 'inline-block' }}>{PRIORITY_LABELS[task.priority]}</span>
                              </div>
                              <div className="intern-name-cell">
                                <div className="intern-avatar" style={{ width: 28, height: 28, fontSize: '0.65rem', ...avatarStyle(leader?.avatarColor) }}>{getInitials(leader?.name)}</div>
                                <div>
                                  <div className="intern-td">{leader?.name || 'Unknown'}</div>
                                  <div className="intern-email">Leader</div>
                                </div>
                              </div>
                              {/* Member avatars with hover tooltip */}
                              <div
                                className="member-avatars-wrap"
                                onMouseEnter={() => setHoveredTaskId(task.id)}
                                onMouseLeave={() => setHoveredTaskId(null)}
                                onClick={e => e.stopPropagation()}
                              >
                                <div className="member-avatars">
                                  {members.slice(0, 4).map((m, idx) => (
                                    <div key={m.uid} className="member-avatar-stack" style={{ zIndex: 10 - idx, ...avatarStyle(m.avatarColor) }}>{getInitials(m.name)}</div>
                                  ))}
                                  {members.length > 4 && <div className="member-avatar-stack more">+{members.length - 4}</div>}
                                  <span className="intern-td" style={{ marginLeft: 8 }}>{members.length}</span>
                                </div>
                                {hoveredTaskId === task.id && (
                                  <div className="members-tooltip">
                                    <div className="present-tooltip-title">Group Members</div>
                                    {members.map(m => (
                                      <div className="present-tooltip-row" key={m.uid}>
                                        <div className="present-tooltip-avatar" style={avatarStyle(m.avatarColor)}>{getInitials(m.name)}</div>
                                        <div>
                                          <div className="present-tooltip-name">
                                            {m.name}
                                            {m.uid === task.leaderUid && <span style={{ color: 'var(--accent)', fontSize: '0.6rem', marginLeft: 6 }}>👑 Leader</span>}
                                          </div>
                                          <div className="present-tooltip-time">{m.email}</div>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                              <div><span className={`status-tag ${task.status}`}>{STATUS_LABELS[task.status]}</span></div>
                              <div onClick={e => e.stopPropagation()}>
                                <button className="btn-icon danger" onClick={() => { setSelectedTask(task); setModal('confirm-delete-task') }}>✕</button>
                              </div>
                            </div>
                            {expanded && task.desc && (
                              <div className="task-desc-expanded">
                                <div className="task-desc-label">📋 Task Description</div>
                                <div className="task-desc-full">{task.desc}</div>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* ── ATTENDANCE TAB ── */}
            {tab === 'attendance' && (
              <div className="admin-card">
                <div className="admin-card-header">
                  <div className="admin-card-title">Attendance Records</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <button className="btn-download-excel" onClick={() => setModal(viewingAttendance ? 'download-excel-intern' : 'download-excel')}>
                      📥 {viewingAttendance ? `Download ${viewingAttendance.name.split(' ')[0]}'s Excel` : 'Download Excel'}
                    </button>
                    <div className="assign-intern-select">
                      <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>🔍 Intern:</span>
                      <select className="assign-select" value={viewingAttendance?.uid || ''}
                        onChange={e => setViewingAttendance(e.target.value ? interns.find(i => i.uid === e.target.value) : null)}>
                        <option value="">All Interns</option>
                        {interns.map(i => <option key={i.uid} value={i.uid}>{i.name}</option>)}
                      </select>
                    </div>
                    {viewingAttendance && (
                      <div className="assign-intern-select">
                        <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>📅 Month:</span>
                        <select className="assign-select" value={selectedMonth} onChange={e => setSelectedMonth(e.target.value)}>
                          <option value="all">All Time</option>
                          {getAvailableMonths(attendanceLogs).map(m => (
                            <option key={m} value={m}>{monthLabel(m)}</option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </div>

                {/* ── DEFAULT: Chronological log grouped by day ── */}
                {!viewingAttendance && (() => {
                  const availMonths = [...new Set(allLogs.map(l => l.date?.slice(0, 7)).filter(Boolean))].sort((a, b) => b.localeCompare(a))
                  const filtered = allLogsMonth === 'all' ? allLogs : allLogs.filter(l => l.date?.startsWith(allLogsMonth))

                  // Group by date, sorted newest first
                  const byDate = {}
                  filtered.forEach(r => {
                    if (!byDate[r.date]) byDate[r.date] = []
                    byDate[r.date].push(r)
                  })
                  // Within each day, sort by timeIn ascending
                  Object.keys(byDate).forEach(date => {
                    byDate[date].sort((a, b) => {
                      const at = a.timeIn?.toDate?.()?.getTime() || 0
                      const bt = b.timeIn?.toDate?.()?.getTime() || 0
                      return at - bt
                    })
                  })
                  const sortedDates = Object.keys(byDate).sort((a, b) => b.localeCompare(a))

                  return (
                    <>
                      {/* Month filter for all-logs view */}
                      <div className="att-month-filter-row" style={{ padding: '12px 20px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>📅 Month:</span>
                        <select className="assign-select" value={allLogsMonth} onChange={e => setAllLogsMonth(e.target.value)}>
                          <option value="all">All Time</option>
                          {availMonths.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
                        </select>
                        <span style={{ fontSize: '0.7rem', color: 'var(--muted)', marginLeft: 'auto' }}>
                          Click any intern to view their full history
                        </span>
                      </div>

                      {allLogsLoading ? (
                        <div style={{ padding: '48px 24px', textAlign: 'center', color: 'var(--muted)', fontSize: '0.8rem' }}>Loading records...</div>
                      ) : sortedDates.length === 0 ? (
                        <div style={{ padding: '48px 24px', textAlign: 'center', color: 'var(--muted)', fontSize: '0.8rem' }}>No attendance records found.</div>
                      ) : sortedDates.map(date => {
                        const dateLabel = new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
                        const dayRecs = byDate[date]
                        return (
                          <div key={date}>
                            {/* Day header */}
                            <div className="att-day-header">
                              <span className="att-day-label">{dateLabel}</span>
                              <span className="att-day-count">{dayRecs.length} record{dayRecs.length !== 1 ? 's' : ''}</span>
                            </div>
                            {/* Column header (only on first date) */}
                            <div className="intern-table-header" style={{ gridTemplateColumns: '1.6fr 1.1fr 1fr 1fr 0.9fr 0.6fr' }}>
                              <div className="intern-th">Intern</div>
                              <div className="intern-th">Schedule</div>
                              <div className="intern-th">Time In</div>
                              <div className="intern-th">Time Out</div>
                              <div className="intern-th">Duration</div>
                              <div className="intern-th">Status</div>
                            </div>
                            {dayRecs.map((rec, i) => {
                              const intern = interns.find(x => x.uid === rec.uid)
                              const timeInStr = rec.timeIn?.toDate ? rec.timeIn.toDate().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }) : '—'
                              const timeOutStr = rec.timeOut?.toDate ? rec.timeOut.toDate().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }) : '—'
                              const incomplete = rec.timeIn && !rec.timeOut
                              const sc = shiftSettings[rec.shift]
                              const timing = getRecordTiming(rec, sc)
                              const hrs = recordHours(rec, sc)
                              const scheduleStr = hrs
                                ? `${to12Hour(hrs.start)} – ${to12Hour(hrs.end)}${rec.schedSource === 'adjustment' ? ' · adj.' : ''}`
                                : (rec.shift || '—')
                              return (
                                <div key={i} className={`intern-row ${incomplete ? 'row-incomplete' : ''}`}
                                  style={{ gridTemplateColumns: '1.6fr 1.1fr 1fr 1fr 0.9fr 0.6fr', cursor: 'pointer' }}
                                  onClick={() => setViewingAttendance(intern)}
                                >
                                  <div className="intern-name-cell">
                                    <div className="intern-avatar" style={{ width: 30, height: 30, fontSize: '0.65rem', ...avatarStyle(intern?.avatarColor) }}>{getInitials(intern?.name)}</div>
                                    <div>
                                      <div className="intern-name" style={{ fontSize: '0.83rem' }}>{intern?.name || 'Unknown'}</div>
                                      <div className="intern-email">{intern?.email || '—'}</div>
                                    </div>
                                  </div>
                                  <div>
                                    <span className="intern-schedule-badge" style={{ fontSize: '0.65rem' }}>
                                      🕐 {scheduleStr}
                                    </span>
                                    {(rec.schedLateAfter || sc?.lateAfter) && (
                                      <div className="att-sched-sub">
                                        late after {to12Hour(rec.schedLateAfter || sc.lateAfter)}{!rec.schedLateAfter && ' (current setting)'}
                                      </div>
                                    )}
                                  </div>
                                  <div className="intern-td" style={{ color: 'var(--accent)' }}>
                                    <div>↓ {timeInStr}</div>
                                    <div className="att-day-tag">{dayLabel(rec.timeIn)}</div>
                                    {timing.earlyIn > 0 && <span className="att-chip att-chip--early">Early · {formatMins(timing.earlyIn)}</span>}
                                  </div>
                                  <div className="intern-td" style={{ color: incomplete ? '#f59e0b' : 'var(--accent2)' }}>
                                    <div>{incomplete ? '— missing' : `↑ ${timeOutStr}`}</div>
                                    {!incomplete && <div className="att-day-tag">{dayLabel(rec.timeOut)}</div>}
                                    {timing.leftEarly > 0 && <span className="att-chip att-chip--under">Left early · {formatMins(timing.leftEarly)}</span>}
                                    {timing.overtime > 0 && <span className="att-chip att-chip--ot">Overtime · {formatMins(timing.overtime)}</span>}
                                  </div>
                                  <div className="intern-td muted">{rec.duration || '—'}</div>
                                  <div>
                                    {incomplete
                                      ? <span className="att-flag" style={{ fontSize: '0.6rem' }}>⚠️ No out</span>
                                      : rec.status === 'late'
                                        ? <span className="att-overtime" style={{ fontSize: '0.6rem', background: 'rgba(239,68,68,0.08)', color: '#ef4444', border: '1px solid rgba(239,68,68,0.2)' }}>Late</span>
                                        : <span className="att-status-badge out" style={{ fontSize: '0.6rem' }}>✓ Done</span>
                                    }
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        )
                      })}
                    </>
                  )
                })()}

                {/* ── FILTERED: Specific intern detail ── */}
                {viewingAttendance && (
                  <>
                    <div className="attendance-intern-header" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <button className="btn-icon" onClick={() => setViewingAttendance(null)} style={{ fontSize: '0.75rem' }}>← All</button>
                      <div className="intern-avatar" style={avatarStyle(viewingAttendance.avatarColor)}>{getInitials(viewingAttendance.name)}</div>
                      <div>
                        <div className="attendance-intern-name">{viewingAttendance.name}</div>
                        <div className="attendance-intern-sub">{viewingAttendance.email} · {formatHoursValue(viewingAttendance.hoursRendered)} hrs rendered</div>
                      </div>
                    </div>
                    <div className="intern-table-header" style={{ gridTemplateColumns: '1.2fr 1fr 1fr 0.8fr 0.6fr' }}>
                      <div className="intern-th">Date</div>
                      <div className="intern-th">Time In</div>
                      <div className="intern-th">Time Out</div>
                      <div className="intern-th">Duration</div>
                      <div className="intern-th">Actions</div>
                    </div>
                    <div className="intern-rows">
                      {(() => {
                        const filteredLogs = selectedMonth === 'all' ? attendanceLogs : attendanceLogs.filter(l => l.date?.startsWith(selectedMonth))
                        if (filteredLogs.length === 0) return <div style={{ padding: '48px 24px', textAlign: 'center', color: 'var(--muted)', fontSize: '0.8rem' }}>No records found.</div>
                        return filteredLogs.map((log, i) => {
                          const f = formatLog(log)
                          const incomplete = log.timeIn && !log.timeOut
                          const timing = getRecordTiming(log, shiftSettings[log.shift])
                          return (
                            <div className={`intern-row ${incomplete ? 'row-incomplete' : ''}`} key={i} style={{ gridTemplateColumns: '1.2fr 1fr 1fr 0.8fr 0.6fr' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span className="intern-td" style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}>{f.date}</span>
                                {incomplete && <span className="att-flag">⚠️ No time out</span>}
                              </div>
                              <div className="intern-td" style={{ color: 'var(--accent)' }}>
                                <div>↓ {f.timeIn}</div>
                                <div className="att-day-tag">{f.timeInDay}</div>
                                {timing.earlyIn > 0 && <span className="att-chip att-chip--early">Early · {formatMins(timing.earlyIn)}</span>}
                              </div>
                              <div className="intern-td" style={{ color: incomplete ? '#f59e0b' : 'var(--accent2)' }}>
                                <div>{incomplete ? '— missing' : `↑ ${f.timeOut}`}</div>
                                {!incomplete && <div className="att-day-tag">{f.timeOutDay}</div>}
                                {timing.leftEarly > 0 && <span className="att-chip att-chip--under">Left early · {formatMins(timing.leftEarly)}</span>}
                              </div>
                              <div>
                                <span className="intern-td muted">{f.duration}</span>
                                {timing.overtime > 0 && <div><span className="att-chip att-chip--ot">Overtime · {formatMins(timing.overtime)}</span></div>}
                              </div>
                              <div>
                                <button className="btn-icon" onClick={() => setEditingLog({ log, internUid: viewingAttendance.uid })}>✎ Edit</button>
                              </div>
                            </div>
                          )
                        })
                      })()}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* ── REQUESTS TAB ── */}
            {tab === 'requests' && (
              <RequestsTab
                requests={requests}
                loaded={reqLoaded}
                interns={interns}
                shiftSettings={shiftSettings}
                onApprove={handleApproveRequest}
                onReject={rejectScheduleRequest}
              />
            )}

            {/* ── ANNOUNCEMENTS TAB ── */}
            {tab === 'announcements' && <AnnouncementsTab user={user} />}

            {/* ── SETTINGS TAB ── */}
            {tab === 'settings' && (
              <ScheduleTab
                interns={interns}
                setInterns={setInterns}
                shiftSettings={shiftSettings}
                onSaveShiftSettings={async (updated) => {
                  await saveShiftSettings(updated)
                  setShiftSettings(updated)
                }}
              />
            )}
          </>
        )}
      </div>
    </div>
  )
}