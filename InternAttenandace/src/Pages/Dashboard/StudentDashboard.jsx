import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import './StudentDashboard.css'
import { formatLog, getAvailableMonths, monthLabel, sumMinutes, formatHours, downloadMyExcel } from './attendanceUtils'
import { getAttendanceLogs, updateTaskStatus, getUser, getShiftSettings, logoutUser, changePassword } from '../../firebase'
import { getAdjustmentsFor, timeInScheduled, timeOutScheduled, resolveSchedule, pickActiveDate, toLocalDate, addDays, getRecordTiming, OVERTIME_MINUTES, subscribeMyRequests, subscribeProfile } from '../../schedule'
import ScheduleSheet from './ScheduleSheet'
import Dropdown from '../../components/Dropdown'
import { subscribeMyTasks } from '../../tasks'
import ThemePicker from '../../components/ThemePicker'
import { subscribeAnnouncements, formatAnnouncementDate } from '../../announcements'
import { DEFAULT_SHIFTS, to12Hour, formatMinutes, getShiftWindow, getLateAt, lateMinutes, getLogFlags, friendlyTimeError } from './shiftUtils'

/* ── Helpers ── */
function useClockTime() {
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

function formatClock(date) {
  return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
}
function formatDate(date) {
  return date.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
}
function formatLogTime(date) {
  return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
}
// Runs a state change inside a browser view transition (smooth morph) when supported;
// otherwise (older browsers, reduced-motion) it just applies the change instantly.
function withViewTransition(update) {
  const apply   = () => flushSync(update)
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (!document.startViewTransition || reduced) { apply(); return }
  document.startViewTransition(apply)
}

// Remembers (per intern, per device) which announcements were already seen
function readSeen(uid) {
  try {
    const v = localStorage.getItem(`ojt-ann-seen-${uid}`)
    return v ? Number(v) : null
  } catch {
    return null
  }
}
function writeSeen(uid, ms) {
  try {
    localStorage.setItem(`ojt-ann-seen-${uid}`, String(ms))
  } catch {
    /* storage unavailable — fine, the badge just won't be remembered */
  }
}

// Counts a number up to its value. Only this tiny component re-renders each frame.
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
      setDisplay(from + (target - from) * eased)
      if (t < 1) raf = requestAnimationFrame(tick)
      else fromRef.current = target
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, duration])

  return <>{String(Number(display.toFixed(2)))}</>
}

const STATUS_OPTIONS = [
  { value: 'pending', label: 'Pending' },
  { value: 'in-progress', label: 'In Progress' },
  { value: 'done', label: 'Done' },
]
const STATUS_LABELS   = { pending: 'Pending', 'in-progress': 'In Progress', done: 'Done' }
const PRIORITY_LABELS = { high: 'High', medium: 'Medium', low: 'Low' }
const SHIFT_LABELS    = { morning: 'Morning Shift', mid: 'Mid Shift', gy: 'GY Shift' }
// The duty (shift) a record belongs to, e.g. "Morning Shift" + "7:00 AM – 3:00 PM"
function getDuty(log, cfgs) {
  const cfg  = cfgs[log.shift]
  const name = cfg ? `${cfg.label} Shift` : (SHIFT_LABELS[log.shift] || '—')
  if (log.schedStart && log.schedEnd) {
    return { name, time: `${to12Hour(log.schedStart)} – ${to12Hour(log.schedEnd)}`, adjusted: log.schedSource === 'adjustment' }
  }
  return { name, time: cfg ? `${to12Hour(cfg.start)} – ${to12Hour(cfg.end)}` : '', adjusted: false }
}

const FILTERS         = ['All', 'Pending', 'In Progress', 'Done']

/* ── Small inline icons ── */
function Icon({ size = 16, children }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.9"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      {children}
    </svg>
  )
}
const LogoutIcon = () => (
  <Icon><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /></Icon>
)
const LockIcon = () => (
  <Icon><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></Icon>
)
const MoonIcon = () => (
  <Icon><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" /></Icon>
)
const ArrowRightIcon = () => (
  <Icon size={15}><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></Icon>
)
const ArrowDownIcon = () => (
  <Icon><path d="M12 5v14" /><path d="m19 12-7 7-7-7" /></Icon>
)
const ArrowUpIcon = () => (
  <Icon><path d="M12 19V5" /><path d="m5 12 7-7 7 7" /></Icon>
)
const ArrowLeftIcon = () => (
  <Icon size={15}><path d="M19 12H5" /><path d="m12 19-7-7 7-7" /></Icon>
)
const DownloadIcon = () => (
  <Icon><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5" /><path d="M12 15V3" /></Icon>
)
const CalendarIcon = () => (
  <Icon size={18}><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4" /><path d="M8 2v4" /><path d="M3 10h18" /></Icon>
)
const BellIcon = () => (
  <Icon size={20}><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></Icon>
)
const ScheduleIcon = () => (
  <Icon><path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5" /><path d="M16 2v4" /><path d="M8 2v4" /><path d="M3 10h5" /><circle cx="17.5" cy="17.5" r="4.5" /><path d="M17.5 15.5v2l1 1" /></Icon>
)
const MenuIcon = () => (
  <Icon size={20}><path d="M4 7h16" /><path d="M4 12h16" /><path d="M4 17h16" /></Icon>
)
const CloseIcon = () => (
  <Icon size={20}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></Icon>
)
const MinusIcon = () => (
  <Icon size={14}><path d="M5 12h14" /></Icon>
)
const BriefcaseIcon = () => (
  <Icon size={18}><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /></Icon>
)
const FileIcon = () => (
  <Icon size={18}>
    <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2Z" />
    <path d="M14 2v6h6" /><path d="M16 13H8" /><path d="M16 17H8" /><path d="M10 9H8" />
  </Icon>
)
const CheckCircleIcon = () => (
  <Icon size={18}><circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" /></Icon>
)
function TaskIcon({ status }) {
  if (status === 'done')        return <CheckCircleIcon />
  if (status === 'in-progress') return <FileIcon />
  return <BriefcaseIcon />
}

/* ── Task row used in the expanded Tasks card ── */
function FullTaskRow({ task, uid, onStatusChange }) {
  const isGroup   = task.type === 'group'
  const isLeader  = isGroup && task.leaderUid === uid
  const canUpdate = !isGroup || isLeader
  const kindText  = !isGroup
    ? 'Solo task'
    : `Group task • ${isLeader ? 'You are the leader' : `Leader: ${task.leaderName || 'Group leader'}`} • ${task.memberUids?.length || 0} members`

  return (
    <div className="sd-task sd-task--full">
      <span className="sd-task-icon"><TaskIcon status={task.status} /></span>

      <div className="sd-task-body">
        <div className="sd-task-title">{task.title}</div>
        <div className="sd-task-sub">
          <span className={`sd-dot sd-dot--${task.priority}`} aria-hidden="true" />
          {PRIORITY_LABELS[task.priority] || 'Normal'} priority
          {task.assignedBy ? ` • Assigned by ${task.assignedBy}` : ''}
        </div>
        <div className="sd-task-sub">{kindText}</div>
        {task.desc && <p className="sd-task-desc">{task.desc}</p>}
      </div>

      <div className="sd-task-side">
        {canUpdate ? (
          <Dropdown
            variant="pill" ariaLabel={`Status for ${task.title}`}
            value={task.status} onChange={v => onStatusChange(task.id, v)} options={STATUS_OPTIONS}
          />
        ) : (
          <>
            <span className="sd-chip">{STATUS_LABELS[task.status] || task.status}</span>
            <span className="sd-lock-note"><LockIcon /> Only the leader can update this</span>
          </>
        )}
      </div>
    </div>
  )
}

/* ── Badges on an attendance record: Late / Overtime / No time out ── */
function LogFlags({ flags }) {
  if (!flags.late && !flags.earlyIn && !flags.leftEarly && !flags.overtime && !flags.missingOut) return null
  return (
    <span className="sd-flags">
      {flags.late       && <span className="sd-flag sd-flag--late">Late</span>}
      {flags.earlyIn > 0   && <span className="sd-flag sd-flag--early">Early in · {formatMinutes(flags.earlyIn)}</span>}
      {flags.leftEarly > 0 && <span className="sd-flag sd-flag--under">Left early · {formatMinutes(flags.leftEarly)}</span>}
      {flags.overtime > 0  && <span className="sd-flag sd-flag--ot">Overtime · {formatMinutes(flags.overtime)}</span>}
      {flags.missingOut && <span className="sd-flag sd-flag--miss">No time out</span>}
    </span>
  )
}

/* ── Change Password Modal (unchanged; styled by the shared modal CSS) ── */
function ChangePwModal({ onClose }) {
  const [currentPw, setCurrentPw] = useState('')
  const [newPw,     setNewPw]     = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [loading,   setLoading]   = useState(false)
  const [error,     setError]     = useState('')
  const [success,   setSuccess]   = useState(false)

  const handleSubmit = async () => {
    if (newPw.length < 6)       { setError('New password must be at least 6 characters.'); return }
    if (newPw !== confirmPw)    { setError('New passwords do not match.'); return }
    if (newPw === currentPw)    { setError('New password must be different from current.'); return }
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

/* ── Dashboard ── */
export default function StudentDashboard({ user, onLogout }) {
  const now = useClockTime()
  const [filter, setFilter]             = useState('All')
  const [adjMap, setAdjMap]             = useState({})     // schedule adjustments by date
  const [profile, setProfile]           = useState(() => ({ shift: user?.shift, weekSchedule: user?.weekSchedule || null }))
  const [logs, setLogs]                 = useState([])
  const [tasks, setTasks]               = useState([])
  const [logsLoading, setLogsLoading]   = useState(true)
  const [tasksLoading, setTasksLoading] = useState(true)
  const [tasksError, setTasksError]     = useState(false)
  const [loadingIn, setLoadingIn]       = useState(false)
  const [loadingOut, setLoadingOut]     = useState(false)
  const [error, setError]               = useState('')
  const [hours, setHours]               = useState(user?.hoursRendered || 0)
  const [showChangePw, setShowChangePw] = useState(false)
  const [showTheme, setShowTheme]       = useState(false)
  const [expanded, setExpanded]         = useState(null)      // null | 'tasks' | 'attendance'
  const [taskError, setTaskError]       = useState('')
  const [attMonth, setAttMonth]         = useState('all')
  const [downloading, setDownloading]   = useState(false)
  const [attNote, setAttNote]           = useState('')
  const [menuOpen, setMenuOpen]         = useState(false)
  const [announcements, setAnnouncements] = useState([])
  const [annLoaded, setAnnLoaded]       = useState(false)
  const [annOpen, setAnnOpen]           = useState(false)
  const [annSince, setAnnSince]         = useState(0)      // what counted as "new" when the panel opened
  const [seenAt, setSeenAt]             = useState(() => readSeen(user?.uid))
  const [entered, setEntered]           = useState(false)
  const [requests, setRequests]         = useState([])      // this intern's schedule-change requests
  const [schedOpen, setSchedOpen]       = useState(false)
  const [shiftCfgs, setShiftCfgs]       = useState(DEFAULT_SHIFTS)
  const [toast, setToast]               = useState(null)
  const [confirmOut, setConfirmOut]     = useState(false)
  const gridRef         = useRef(null)
  const menuRef         = useRef(null)
  const seenStatus      = useRef(null)
  const seenTaskIds     = useRef(null)
  const bellRef         = useRef(null)
  const sheetCloseRef   = useRef(null)
  const sheetListRef    = useRef(null)
  const menuBtnRef      = useRef(null)
  const tasksRef        = useRef(null)
  const tasksBackRef    = useRef(null)
  const tasksViewAllRef = useRef(null)
  const recentRef       = useRef(null)
  const attBackRef      = useRef(null)
  const attViewAllRef   = useRef(null)

  const tasksOpen = expanded === 'tasks'
  const attOpen   = expanded === 'attendance'

  // Announcements newer than the last time this intern opened the panel
  const unreadList = seenAt == null
    ? []
    : announcements.filter(a => a.createdAt && a.createdAt.getTime() > seenAt)
  const unreadCount        = unreadList.length
  const hasImportantUnread = unreadList.some(a => a.important)

  const shift      = profile.shift || 'morning'
  const shiftLabel = SHIFT_LABELS[shift] || SHIFT_LABELS.morning

  useEffect(() => {
    if (!user?.uid) return

    getAttendanceLogs(user.uid)
      .then(setLogs)
      .catch(console.error)
      .finally(() => setLogsLoading(false))
  }, [user?.uid])

  // Tasks, LIVE: a task the admin assigns (solo or group) appears right away, with a toast.
  // (Before, tasks were loaded only once when the page opened, so new ones needed a refresh.)
  useEffect(() => {
    if (!user?.uid) return
    return subscribeMyTasks(
      user.uid,
      (list) => {
        if (seenTaskIds.current) {
          const fresh = list.filter(t => !seenTaskIds.current.has(t.id))
          if (fresh.length > 0) {
            setToast({
              tone: 'ok',
              text: fresh.length === 1 ? `New task: ${fresh[0].title}` : `${fresh.length} new tasks were assigned to you.`,
            })
          }
        }
        seenTaskIds.current = new Set(list.map(t => t.id))
        setTasks(list)
        setTasksLoading(false)
      },
      (err) => { console.error(err); setTasksError(true); setTasksLoading(false) },
    )
  }, [user?.uid])

  // Live copy of this intern's shift + weekly roster (updates the moment an admin approves a change)
  useEffect(() => {
    if (!user?.uid) return
    return subscribeProfile(
      user.uid,
      (u) => setProfile({ shift: u.shift, weekSchedule: u.weekSchedule || null }),
      console.error,
    )
  }, [user?.uid])

  // This intern's schedule-change requests (live). Toast when the admin decides one.
  useEffect(() => {
    if (!user?.uid) return
    return subscribeMyRequests(
      user.uid,
      (list) => {
        if (seenStatus.current) {
          list.forEach(r => {
            if (seenStatus.current[r.id] === 'pending' && r.status !== 'pending') {
              setToast(r.status === 'approved'
                ? { tone: 'ok',   text: 'Your schedule change was approved.' }
                : { tone: 'warn', text: 'Your schedule change request was declined.' })
            }
          })
        }
        seenStatus.current = Object.fromEntries(list.map(r => [r.id, r.status]))
        setRequests(list)
      },
      console.error,
    )
  }, [user?.uid])

  // Any schedule adjustment for yesterday/today (refreshed whenever a request changes,
  // e.g. an approved "change hours for one date" request)
  useEffect(() => {
    if (!user?.uid) return
    let active = true
    const today = toLocalDate(new Date())
    getAdjustmentsFor(user.uid, [addDays(today, -1), today])
      .then(adj => { if (active) setAdjMap(adj) })
      .catch(console.error)
    return () => { active = false }
  }, [user?.uid, requests])


  const handleTimeIn = async () => {
    setLoadingIn(true); setError('')
    try {
      const result = await timeInScheduled(user.uid)
      const updated = await getAttendanceLogs(user.uid)
      setLogs(updated)
      const at = formatClock(new Date())
      setToast(result?.status === 'late'
        ? { tone: 'warn', text: `Timed in at ${at}. You were marked late.` }
        : { tone: 'ok',   text: `Timed in at ${at}. You’re on time!` })
    } catch (err) {
      console.error(err)
      setError(friendlyTimeError(err))
    } finally { setLoadingIn(false) }
  }

  const handleTimeOut = async () => {
    setLoadingOut(true); setError('')
    try {
      const result = await timeOutScheduled(user.uid)
      setConfirmOut(false)
      const updated = await getAttendanceLogs(user.uid)
      setLogs(updated)
      const worked = result?.duration
      setToast({ tone: 'ok', text: `Timed out at ${formatClock(new Date())}.${worked ? ` You worked ${worked}.` : ''}` })
      // Refresh total hours so the card updates without a page reload
      try {
        const fresh = await getUser(user.uid)
        if (fresh) setHours(fresh.hoursRendered || 0)
      } catch (e) { console.error(e) }
    } catch (err) {
      console.error(err)
      setConfirmOut(false)
      setError(friendlyTimeError(err))
    } finally { setLoadingOut(false) }
  }

  const handleLogout = async () => { await logoutUser(); onLogout() }

  // Expand / collapse a card (smooth morph where the browser supports it).
  // Only one card is expanded at a time.
  const setPanel = (next) => {
    // Freeze the Recent card's current height before Tasks expands, so it doesn't resize
    if (expanded === null && next === 'tasks' && recentRef.current && gridRef.current) {
      gridRef.current.style.setProperty('--sd-recent-h', `${recentRef.current.offsetHeight}px`)
    }
    withViewTransition(() => setExpanded(next))
  }
  const setTasksOpen = (open) => setPanel(open ? 'tasks' : null)
  const setAttOpen   = (open) => setPanel(open ? 'attendance' : null)

  // Download the full attendance history as Excel
  const handleDownload = async () => {
    setAttNote('')
    if (!logs.length) { setAttNote('No attendance records to export yet.'); return }
    setDownloading(true)
    try {
      await downloadMyExcel(user, logs)
    } catch (err) {
      console.error(err)
      setAttNote('Could not create the Excel file. Check your connection and try again.')
    } finally {
      setDownloading(false)
    }
  }

  // Status change with instant UI update and rollback if saving fails
  const handleStatusChange = async (id, newStatus) => {
    const previous = tasks
    setTaskError('')
    setTasks(prev => prev.map(t => t.id === id ? { ...t, status: newStatus } : t))
    try {
      await updateTaskStatus(id, newStatus)
    } catch (err) {
      console.error(err)
      setTasks(previous)
      setTaskError('Could not update that task. Check your connection and try again.')
    }
  }

  // Keep keyboard focus sensible and scroll position sane after each toggle
  const prevExpanded = useRef(expanded)
  useLayoutEffect(() => {
    const prev = prevExpanded.current
    if (prev === expanded) return   // ignore first load
    prevExpanded.current = expanded
    const isMobile = window.matchMedia('(max-width: 900px)').matches
    if (expanded) {
      if (isMobile) window.scrollTo(0, 0)
      const back = expanded === 'tasks' ? tasksBackRef : attBackRef
      back.current?.focus({ preventScroll: true })
    } else {
      const card    = prev === 'tasks' ? tasksRef : recentRef
      const viewAll = prev === 'tasks' ? tasksViewAllRef : attViewAllRef
      if (isMobile) card.current?.scrollIntoView({ block: 'start' })
      viewAll.current?.focus({ preventScroll: true })
    }
  }, [expanded])

  // Escape closes the expanded card (unless a popup is open)
  useEffect(() => {
    if (!expanded || showTheme || showChangePw || menuOpen || annOpen || confirmOut || schedOpen) return
    const onKey = (e) => { if (e.key === 'Escape') setPanel(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [expanded, showTheme, showChangePw, menuOpen, annOpen, confirmOut, schedOpen])

  // Phone menu: close on outside tap or Escape, arrow keys move between items
  useEffect(() => {
    if (!menuOpen) return
    menuRef.current?.querySelector('[role="menuitem"]')?.focus()
    const onPointer = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false) }
    const onKey = (e) => {
      if (e.key === 'Escape') { setMenuOpen(false); menuBtnRef.current?.focus() }
    }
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
    const i     = items.indexOf(document.activeElement)
    const next  = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length
    items[next].focus()
    e.preventDefault()
  }
  const runMenuAction = (fn) => { setMenuOpen(false); fn() }

  // The admin's Schedule settings (shift start/end and when "late" begins)
  useEffect(() => {
    getShiftSettings()
      .then(cfg => setShiftCfgs({ ...DEFAULT_SHIFTS, ...cfg }))
      .catch(console.error)
  }, [])

  // Toast disappears by itself
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 4200)
    return () => clearTimeout(t)
  }, [toast])

  // Escape closes the "time out now?" question
  useEffect(() => {
    if (!confirmOut || loadingOut) return
    const onKey = (e) => { if (e.key === 'Escape') setConfirmOut(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [confirmOut, loadingOut])

  // Live announcements (updates instantly when an admin posts)
  useEffect(() => {
    if (!user?.uid) return
    const unsubscribe = subscribeAnnouncements(
      (list) => {
        setAnnouncements(list)
        setAnnLoaded(true)
        // First time on this device: only the last 7 days count as "new"
        setSeenAt(prev => prev ?? Date.now() - 7 * 24 * 60 * 60 * 1000)
      },
      (err) => { console.error(err); setAnnLoaded(true) },
    )
    return unsubscribe
  }, [user?.uid])

  // Page-load animation plays once, then is switched off
  useEffect(() => {
    const t = setTimeout(() => setEntered(true), 900)
    return () => clearTimeout(t)
  }, [])

  const markAnnouncementsSeen = () => {
    const newest = announcements.reduce((max, a) => (a.createdAt ? Math.max(max, a.createdAt.getTime()) : max), 0)
    if (!newest) return
    const next = Math.max(seenAt ?? 0, newest)
    setSeenAt(next)
    writeSeen(user.uid, next)
  }
  const openAnnouncements = () => {
    setAnnSince(seenAt ?? 0)
    setAnnOpen(true)
    markAnnouncementsSeen()
  }
  const closeAnnouncements = () => {
    setAnnOpen(false)
    markAnnouncementsSeen()
    bellRef.current?.focus({ preventScroll: true })
  }

  // Panel: lock page scroll, Escape closes, Tab stays inside
  useEffect(() => {
    if (!annOpen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    sheetCloseRef.current?.focus()
    const onKey = (e) => {
      if (e.key === 'Escape') closeAnnouncements()
      if (e.key === 'Tab') {
        e.preventDefault()
        const onClose = document.activeElement === sheetCloseRef.current
        ;(onClose ? sheetListRef : sheetCloseRef).current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      document.removeEventListener('keydown', onKey)
    }
  }, [annOpen])

  // The day's real hours: adjustment > weekly roster > normal shift (see schedule.js)
  const todayStr     = toLocalDate(now)
  const yesterdayStr = addDays(todayStr, -1)
  const makeSched = (dateStr) => resolveSchedule({
    dateStr, adjustment: adjMap[dateStr], weekSchedule: profile.weekSchedule, shiftKey: shift, cfgs: shiftCfgs,
  })
  const schedToday     = makeSched(todayStr)
  const schedYesterday = makeSched(yesterdayStr)

  // An open record (timed in, not out yet) from today or yesterday is the current duty
  const openLog = logs
    .filter(l => l.timeIn && !l.timeOut && (l.date === todayStr || l.date === yesterdayStr))
    .sort((a, b) => b.date.localeCompare(a.date))[0]
  const activeDate = openLog ? openLog.date : pickActiveDate(now, yesterdayStr, schedYesterday, todayStr)
  const planned    = activeDate === yesterdayStr ? schedYesterday : activeDate === todayStr ? schedToday : makeSched(activeDate)
  const savedLog   = logs.find(l => l.date === activeDate)
  // Once timed in, the hours saved on the record are the truth
  const shiftCfg   = savedLog?.schedStart
    ? { start: savedLog.schedStart, end: savedLog.schedEnd, lateAfter: savedLog.schedLateAfter || savedLog.schedStart, source: savedLog.schedSource || 'shift', restDay: false }
    : planned
  const timeState  = openLog ? 'timed-in' : (savedLog?.timeOut ? 'timed-out' : 'idle')
  const timeInAt   = openLog?.timeIn?.toDate ? openLog.timeIn.toDate() : null
  const shiftWin   = getShiftWindow(shiftCfg, activeDate)
  const isOvertime = timeState === 'timed-in' && now.getTime() > shiftWin.end.getTime() + OVERTIME_MINUTES * 60000

  /* ── Derived display values ── */
  const todayLog     = logs.find(l => l.date === activeDate)
  const timeInShown  = todayLog?.timeIn?.toDate  ? formatLogTime(todayLog.timeIn.toDate())  : (timeInAt ? formatLogTime(timeInAt) : '—')
  const timeOutShown = todayLog?.timeOut?.toDate ? formatLogTime(todayLog.timeOut.toDate()) : '—'
  const statusText   = isOvertime
    ? 'On overtime'
    : { idle: 'Not clocked in', 'timed-in': 'Clocked in', 'timed-out': 'Clocked out' }[timeState]

  // Live "worked so far", on-time / late label, and the line under the status
  const timeInDate = todayLog?.timeIn?.toDate ? todayLog.timeIn.toDate() : timeInAt
  const workedMin  = timeInDate ? Math.max(0, Math.floor((now - timeInDate) / 60000)) : 0
  const lateNow    = now > getLateAt(shiftCfg, activeDate)
  let statusNote = ''
  let noteWarn   = false
  if (timeState === 'idle') {
    noteWarn   = lateNow && !shiftCfg.restDay
    statusNote = shiftCfg.restDay
      ? 'Rest day on your roster'
      : lateNow ? 'Timing in now will be marked late' : `Duty starts at ${to12Hour(shiftCfg.start)}`
  } else if (timeState === 'timed-in') {
    statusNote = `Worked ${formatMinutes(workedMin)}`
  } else if (todayLog?.duration) {
    statusNote = `Worked ${todayLog.duration}`
  }
  let statusPill = null
  if (timeState !== 'idle' && todayLog) {
    const lateBy = lateMinutes(todayLog, shiftCfg)
    const early = getRecordTiming(todayLog, shiftCfgs[todayLog.shift]).earlyIn
    statusPill = todayLog.status === 'late'
      ? { tone: 'late', label: lateBy > 0 ? `Late · ${formatMinutes(lateBy)}` : 'Late' }
      : { tone: 'ok', label: early > 0 ? `Early · ${formatMinutes(early)}` : 'On time' }
  }

  const hoursText = formatHours(Math.round(hours * 60))
  const hoursPct  = user?.hoursRequired ? Math.min(100, (hours / user.hoursRequired) * 100) : 0

  const filteredTasks = tasks.filter(t => filter === 'All' || STATUS_LABELS[t.status] === filter)
  const remaining     = tasks.filter(t => t.status !== 'done').length
  const counts = {
    total:      tasks.length,
    pending:    tasks.filter(t => t.status === 'pending').length,
    inProgress: tasks.filter(t => t.status === 'in-progress').length,
    done:       tasks.filter(t => t.status === 'done').length,
  }
  const recent        = logs.slice(0, 4)
  const availableMonths = getAvailableMonths(logs)
  const attLogs         = attMonth === 'all' ? logs : logs.filter(l => l.date?.startsWith(attMonth))
  const attMinutes      = sumMinutes(attLogs)
  const lateCount       = attLogs.filter(l => l.status === 'late').length

  let action
  if (timeState === 'idle') {
    action = (
      <button type="button" className="sd-btn" onClick={handleTimeIn} disabled={loadingIn}>
        {loadingIn ? 'Timing in…' : <><ArrowDownIcon /> Time in</>}
      </button>
    )
  } else if (timeState === 'timed-in') {
    action = (
      <button type="button" className="sd-btn sd-btn--out" onClick={() => setConfirmOut(true)} disabled={loadingOut} aria-haspopup="dialog">
        {loadingOut ? 'Timing out…' : <><ArrowUpIcon /> Time out</>}
      </button>
    )
  } else {
    action = <button type="button" className="sd-btn sd-btn--done" disabled><CheckCircleIcon /> Done for today</button>
  }

  return (
    <>
      <div className={`sd ${entered ? 'is-entered' : ''}`}>
        <div className="sd-wrap">

          {/* ── Header ── */}
          <header className="sd-head">
            <div className="sd-head-text">
              <p className="sd-welcome">Welcome!</p>
              <h1 className="sd-name">{user?.name || 'Intern'}</h1>
              <p className="sd-role">OJT Student</p>
            </div>

            <div className="sd-head-actions">
              <span className="sd-shift-pill">{shiftLabel}</span>
              <button
                ref={bellRef} type="button"
                className={`sd-bell ${unreadCount > 0 ? 'has-unread' : ''}`}
                aria-haspopup="dialog"
                aria-label={unreadCount > 0 ? `Announcements, ${unreadCount} new` : 'Announcements'}
                onClick={openAnnouncements}
              >
                <span className="sd-bell-icon" key={unreadCount}><BellIcon /></span>
                {unreadCount > 0 && (
                  <span className={`sd-bell-badge ${hasImportantUnread ? 'is-important' : ''}`}>
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>
              <div className="sd-toolbar" role="toolbar" aria-label="Account actions">
                <button type="button" className="sd-tool" onClick={() => setSchedOpen(true)} title="My schedule">
                  <ScheduleIcon /><span className="sd-tool-label">My Schedule</span>
                </button>
                <span className="sd-tool-sep" aria-hidden="true" />
                <button type="button" className="sd-tool" onClick={handleLogout} title="Logout">
                  <LogoutIcon /><span className="sd-tool-label">Logout</span>
                </button>
                <span className="sd-tool-sep" aria-hidden="true" />
                <button type="button" className="sd-tool" onClick={() => setShowChangePw(true)} title="Change password">
                  <LockIcon /><span className="sd-tool-label">Change Password</span>
                </button>
                <span className="sd-tool-sep" aria-hidden="true" />
                <button type="button" className="sd-tool" onClick={() => setShowTheme(true)} title="Theme choice">
                  <MoonIcon /><span className="sd-tool-label">Theme Choice</span>
                </button>
              </div>
              <div className="sd-menu" ref={menuRef}>
                <button
                  ref={menuBtnRef} type="button" className="sd-menu-btn"
                  aria-haspopup="menu" aria-expanded={menuOpen}
                  aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                  onClick={() => setMenuOpen(o => !o)}
                >
                  {menuOpen ? <CloseIcon /> : <MenuIcon />}
                </button>
                {menuOpen && (
                  <div className="sd-menu-panel" role="menu" onKeyDown={onMenuKeyDown}>
                    <button type="button" role="menuitem" className="sd-menu-item" onClick={() => runMenuAction(() => setSchedOpen(true))}>
                      <ScheduleIcon /> My Schedule
                    </button>
                    <button type="button" role="menuitem" className="sd-menu-item" onClick={() => runMenuAction(handleLogout)}>
                      <LogoutIcon /> Logout
                    </button>
                    <button type="button" role="menuitem" className="sd-menu-item" onClick={() => runMenuAction(() => setShowChangePw(true))}>
                      <LockIcon /> Change Password
                    </button>
                    <button type="button" role="menuitem" className="sd-menu-item" onClick={() => runMenuAction(() => setShowTheme(true))}>
                      <MoonIcon /> Theme Choice
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>

          <div ref={gridRef} className={`sd-grid ${tasksOpen ? 'is-tasks' : ''} ${attOpen ? 'is-att' : ''}`}>

            {/* ── Total hours ── */}
            <section className="sd-card sd-card--navy sd-hours" aria-label="Total hours rendered">
              <h2 className="sd-label">Total Hours Rendered</h2>
              <div className={`sd-hours-number ${hoursText.length > 5 ? 'is-long' : ''}`}><CountUp value={Math.round(hours * 60) / 60} /></div>
              <div className="sd-hours-bottom">
                {user?.hoursRequired ? (
                  <div
                    className="sd-progress" role="progressbar" aria-label="Hours progress"
                    aria-valuemin={0} aria-valuemax={user.hoursRequired} aria-valuenow={Math.round(hours)}
                  >
                    <span style={{ width: `${hoursPct}%` }} />
                  </div>
                ) : null}
                <div className="sd-hours-foot">
                  <span>{user?.hoursRequired ? `of ${user.hoursRequired} required` : ''}</span>
                  <span className="sd-hours-unit">Hrs</span>
                </div>
              </div>
            </section>

            {/* ── Time in / out ── */}
            <section className="sd-card sd-card--outline sd-time" aria-label="Time in and out">
              <div className="sd-time-head">
                <div>
                  <h2 className="sd-card-title">Time In / Out</h2>
                  <p className="sd-card-sub">{formatDate(now)}</p>
                </div>
                <div className="sd-clock" aria-label="Current time">{formatClock(now)}</div>
              </div>

              <div className="sd-tiles">
                <div className="sd-tile">
                  <span className="sd-tile-label">Time In</span>
                  <span className="sd-tile-value">{timeInShown}</span>
                </div>
                <div className="sd-tile">
                  <span className="sd-tile-label">Time Out</span>
                  <span className="sd-tile-value">{timeOutShown}</span>
                </div>
                <div className="sd-tile sd-tile--status">
                  <span className="sd-tile-labelrow">
                    <span className="sd-tile-label">Status</span>
                    {statusPill && <span className={`sd-pill sd-pill--${statusPill.tone}`}>{statusPill.label}</span>}
                  </span>
                  <span className="sd-tile-value">{statusText}</span>
                  {statusNote && <span className={`sd-tile-note ${noteWarn ? 'is-warn' : ''}`}>{statusNote}</span>}
                </div>
              </div>

              {error && <div className="sd-alert" role="alert">{error}</div>}

              <div className="sd-time-foot">
                <span className="sd-shift-note">
                  {shiftCfg.restDay && timeState === 'idle'
                    ? 'Rest day on your roster'
                    : `Duty: ${to12Hour(shiftCfg.start)} – ${to12Hour(shiftCfg.end)}`}
                  {shiftCfg.source === 'adjustment' && <span className="sd-pill sd-pill--ok">Adjusted</span>}
                </span>
                {action}
              </div>
            </section>

            {/* ── Recent attendance (expands to the right over the Tasks card) ── */}
            <section
              ref={recentRef}
              className={`sd-card sd-card--navy sd-recent ${attOpen ? 'is-expanded' : ''}`}
              aria-label="Recent attendance"
            >
              {attOpen ? (
                <>
                  <div className="sd-att-top">
                    <div className="sd-att-top-left">
                      <button ref={attBackRef} type="button" className="sd-btn sd-btn--ghost sd-btn--sm" onClick={() => setAttOpen(false)}>
                        <ArrowLeftIcon /> Back
                      </button>
                      <h2 className="sd-label">Recent Attendance</h2>
                    </div>
                    <button
                      type="button" className="sd-btn sd-btn--ghost sd-btn--sm"
                      onClick={handleDownload} disabled={downloading || logsLoading}
                    >
                      <DownloadIcon /> {downloading ? 'Preparing…' : 'Download Excel'}
                    </button>
                  </div>

                  {attNote && <div className="sd-alert sd-alert--navy" role="alert">{attNote}</div>}

                  <div className="sd-att-stats">
                    <div className="sd-att-stat">
                      <span className="sd-att-stat-label">Total hours</span>
                      <span className="sd-att-stat-value">{formatHours(attMinutes)}</span>
                      <span className="sd-att-stat-unit">Hrs</span>
                    </div>
                    <div className="sd-att-stat">
                      <span className="sd-att-stat-label">Days present</span>
                      <span className="sd-att-stat-value">{attLogs.length}</span>
                      <span className="sd-att-stat-unit">Days{lateCount > 0 ? ` · ${lateCount} late` : ''}</span>
                    </div>
                    <div className="sd-att-stat sd-att-stat--filter">
                      <label className="sd-att-stat-label" htmlFor="sd-att-month">Filter</label>
                      <Dropdown
                        id="sd-att-month" variant="navy" value={attMonth} onChange={setAttMonth}
                        options={[{ value: 'all', label: 'All time' }, ...availableMonths.map(m => ({ value: m, label: monthLabel(m) }))]}
                      />
                    </div>
                  </div>

                  <div className="sd-att-table">
                    <div className="sd-att-row sd-att-row--head">
                      <span>Date</span><span>Duty</span><span>Time in</span><span>Time out</span><span>Duration</span>
                    </div>
                    <div className="sd-att-rows">
                      {logsLoading ? (
                        <div className="sd-att-empty">Loading…</div>
                      ) : attLogs.length === 0 ? (
                        <div className="sd-att-empty">
                          <span className="sd-att-empty-icon"><CalendarIcon /></span>
                          <strong>{logs.length === 0 ? 'No attendance records yet' : 'No records for this period'}</strong>
                          <span>
                            {logs.length === 0
                              ? 'Attendance history will appear here once time-in and time-out records are logged.'
                              : 'Try a different filter.'}
                          </span>
                        </div>
                      ) : (
                        attLogs.map((log, i) => {
                          const f = formatLog(log)
                          return (
                            <div className="sd-att-row" key={log.id || i}>
                              <span className="sd-att-date">{f.date}<LogFlags flags={getLogFlags(log, shiftCfgs, activeDate)} /></span>
                              <span className="sd-att-duty">
                                <span className="sd-att-mlabel">Duty</span>
                                {getDuty(log, shiftCfgs).name}
                                {getDuty(log, shiftCfgs).adjusted && <span className="sd-flag sd-flag--adj">Adjusted</span>}
                                {getDuty(log, shiftCfgs).time && <span className="sd-att-duty-time">{getDuty(log, shiftCfgs).time}</span>}
                              </span>
                              <span className="sd-att-in"><span className="sd-att-mlabel">In</span>{f.timeIn}</span>
                              <span className="sd-att-out"><span className="sd-att-mlabel">Out</span>{f.timeOut}</span>
                              <span className="sd-att-dur"><span className="sd-chip">{f.duration}</span></span>
                            </div>
                          )
                        })
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="sd-card-head">
                    <h2 className="sd-label">Recent Attendance</h2>
                    <button
                      ref={attViewAllRef} type="button" className="sd-btn sd-btn--light sd-btn--sm"
                      aria-expanded="false" onClick={() => setAttOpen(true)}
                    >
                      View all <ArrowRightIcon />
                    </button>
                  </div>

                  <div className="sd-recent-list">
                    {logsLoading ? (
                      <div className="sd-recent-row"><div className="sd-recent-title">Loading…</div></div>
                    ) : recent.length === 0 ? (
                      <div className="sd-recent-row">
                        <div>
                          <div className="sd-recent-title">No attendance records yet</div>
                          <div className="sd-recent-sub">{shiftLabel}</div>
                        </div>
                        <span className="sd-dash" aria-hidden="true"><MinusIcon /></span>
                      </div>
                    ) : (
                      recent.map((log, i) => {
                        const f = formatLog(log)
                        return (
                          <div className="sd-recent-row" key={log.id || i}>
                            <div>
                              <div className="sd-recent-title">{f.date}</div>
                              <div className="sd-recent-sub">{f.timeIn} – {f.timeOut}</div>
                              <LogFlags flags={getLogFlags(log, shiftCfgs, activeDate)} />
                            </div>
                            <span className="sd-chip">{f.duration}</span>
                          </div>
                        )
                      })
                    )}
                  </div>
                </>
              )}
            </section>

            {/* ── Tasks (expands over the Time In / Out card) ── */}
            <section
              ref={tasksRef}
              className={`sd-card sd-card--outline sd-tasks ${tasksOpen ? 'is-expanded' : ''}`}
              aria-label="Tasks and activities"
            >
              {tasksOpen ? (
                <div className="sd-tasks-top">
                  <button ref={tasksBackRef} type="button" className="sd-btn sd-btn--sm" onClick={() => setTasksOpen(false)}>
                    <ArrowLeftIcon /> Back
                  </button>
                  <h2 className="sd-card-title">Task &amp; Activities</h2>
                </div>
              ) : (
                <div className="sd-card-head">
                  <div>
                    <h2 className="sd-card-title">Task &amp; Activities</h2>
                    <p className="sd-card-sub">{remaining} remaining</p>
                  </div>
                  <button
                    ref={tasksViewAllRef} type="button" className="sd-btn sd-btn--sm"
                    aria-expanded="false" onClick={() => setTasksOpen(true)}
                  >
                    View all <ArrowRightIcon />
                  </button>
                </div>
              )}

              <div className="sd-filters">
                {FILTERS.map(f => (
                  <button
                    key={f} type="button"
                    className={`sd-filter ${filter === f ? 'is-active' : ''}`}
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                  >
                    {f}
                  </button>
                ))}
              </div>

              {tasksOpen && (
                <div className="sd-stats">
                  {[
                    ['Total Tasks', counts.total],
                    ['Pending',     counts.pending],
                    ['In Progress', counts.inProgress],
                    ['Done',        counts.done],
                  ].map(([label, value]) => (
                    <div className="sd-tile" key={label}>
                      <span className="sd-tile-label">{label}</span>
                      <span className="sd-tile-value">{value}</span>
                    </div>
                  ))}
                </div>
              )}

              {tasksError && <div className="sd-alert sd-alert--tight" role="alert">Some tasks couldn’t be loaded. Check your connection and refresh the page.</div>}
              {taskError && <div className="sd-alert sd-alert--tight" role="alert">{taskError}</div>}

              <div className="sd-task-list">
                {tasksLoading ? (
                  <div className="sd-empty">Loading tasks…</div>
                ) : filteredTasks.length === 0 ? (
                  <div className="sd-empty">No tasks in this category.</div>
                ): tasksOpen ? (
                  filteredTasks.map(task => (
                    <FullTaskRow key={task.id} task={task} uid={user?.uid} onStatusChange={handleStatusChange} />
                  ))
                ) : (
                  filteredTasks.map(task => (
                    <div className="sd-task" key={task.id} title={task.desc || undefined}>
                      <span className="sd-task-icon"><TaskIcon status={task.status} /></span>
                      <div className="sd-task-body">
                        <div className="sd-task-title">{task.title}</div>
                        <div className="sd-task-sub">
                          <span className={`sd-dot sd-dot--${task.priority}`} aria-hidden="true" />
                          {PRIORITY_LABELS[task.priority] || 'Normal'} priority
                          {task.assignedBy ? ` • ${task.assignedBy}` : ''}
                        </div>
                      </div>
                      <span className="sd-chip">{STATUS_LABELS[task.status] || task.status}</span>
                    </div>
                  ))
                )}
              </div>
            </section>

          </div>
        </div>

        {/* ── My schedule panel ── */}
        {schedOpen && (
          <ScheduleSheet
            uid={user.uid}
            profile={profile}
            shiftCfgs={shiftCfgs}
            requests={requests}
            onClose={() => setSchedOpen(false)}
            onSent={() => setToast({ tone: 'ok', text: 'Request sent. Your admin will review it.' })}
          />
        )}

        {/* ── Toast ── */}
        {toast && <div className={`sd-toast sd-toast--${toast.tone}`} role="status">{toast.text}</div>}

        {/* ── Announcements panel ── */}
        {annOpen && (
          <div className="sd-sheet-overlay" onClick={closeAnnouncements}>
            <div
              className="sd-sheet" role="dialog" aria-modal="true" aria-labelledby="sd-ann-title"
              onClick={e => e.stopPropagation()}
            >
              <div className="sd-sheet-head">
                <div>
                  <h2 id="sd-ann-title" className="sd-card-title">Announcements</h2>
                  <p className="sd-card-sub">
                    {announcements.length === 0 ? 'Updates from your admin appear here.' : 'Latest updates from your admin'}
                  </p>
                </div>
                <button ref={sheetCloseRef} type="button" className="sd-sheet-close" aria-label="Close announcements" onClick={closeAnnouncements}>
                  <CloseIcon />
                </button>
              </div>

              <div className="sd-sheet-list" ref={sheetListRef} tabIndex={0}>
                {!annLoaded ? (
                  <div className="sd-empty">Loading…</div>
                ) : announcements.length === 0 ? (
                  <div className="sd-empty">No announcements yet.</div>
                ) : (
                  announcements.map(a => {
                    const isNew = !!a.createdAt && a.createdAt.getTime() > annSince
                    return (
                      <article key={a.id} className={`sd-ann ${isNew ? 'is-new' : ''} ${a.important ? 'is-important' : ''}`}>
                        <div className="sd-ann-top">
                          <h3 className="sd-ann-title">{a.title}</h3>
                          <span className="sd-ann-tags">
                            {isNew && <span className="sd-chip">New</span>}
                            {a.important && <span className="sd-chip sd-chip--warn">Important</span>}
                          </span>
                        </div>
                        <p className="sd-ann-body">{a.body}</p>
                        <div className="sd-ann-meta">{a.authorName} · {formatAnnouncementDate(a.createdAt)}</div>
                      </article>
                    )
                  })
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Modals live outside .sd so they keep their own styling */}
      {confirmOut && (
        <div className="modal-overlay" style={{ zIndex: 1000 }}>
          <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby="sd-out-title">
            <div className="modal-title" id="sd-out-title">Time out now?</div>
            <div className="modal-sub">
              You’ve worked <strong>{formatMinutes(workedMin)}</strong> today.
              {now < shiftWin.end && <> Your shift ends at <strong>{to12Hour(shiftCfg.end)}</strong>, so this is early.</>}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-modal-cancel" autoFocus onClick={() => setConfirmOut(false)} disabled={loadingOut}>
                Keep working
              </button>
              <button type="button" className="btn-modal-confirm" onClick={handleTimeOut} disabled={loadingOut}>
                {loadingOut ? 'Timing out…' : 'Time out'}
              </button>
            </div>
          </div>
        </div>
      )}
      {showTheme && <ThemePicker onClose={() => setShowTheme(false)} />}
      {showChangePw && <ChangePwModal onClose={() => setShowChangePw(false)} />}
    </>
  )
}