// Helpers for shifts, lateness and friendly messages on the student dashboard.
// Put this file in src/Pages/Dashboard/ next to StudentDashboard.jsx.

// Used until the admin's Schedule settings load (same defaults as firebase.js)
export const DEFAULT_SHIFTS = {
  morning: { label: 'Morning', start: '07:00', end: '15:00', lateAfter: '07:00' },
  mid:     { label: 'Mid',     start: '13:00', end: '22:00', lateAfter: '13:00' },
  gy:      { label: 'GY',      start: '22:00', end: '07:00', lateAfter: '22:00' },
}

// "07:00" -> "7:00 AM"
export function to12Hour(hhmm) {
  if (!hhmm) return ''
  const [h, m] = hhmm.split(':').map(Number)
  const suffix = h >= 12 ? 'PM' : 'AM'
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${suffix}`
}

// 135 -> "2h 15m", 45 -> "45m"
export function formatMinutes(totalMinutes) {
  const mins = Math.max(0, Math.round(totalMinutes))
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}

// A local Date for "YYYY-MM-DD" + "HH:MM" (+ optional day offset)
function atTime(dateStr, hhmm, addDays = 0) {
  const [y, mo, d] = dateStr.split('-').map(Number)
  const [h, mi]    = hhmm.split(':').map(Number)
  return new Date(y, mo - 1, d + addDays, h, mi, 0, 0)
}

// Start and end of a shift on the record's date. Overnight shifts (like GY)
// end the next morning.
export function getShiftWindow(cfg, dateStr) {
  const overnight = cfg.end <= cfg.start
  return {
    start: atTime(dateStr, cfg.start),
    end:   atTime(dateStr, cfg.end, overnight ? 1 : 0),
  }
}

// The moment after which a time-in counts as late
export function getLateAt(cfg, dateStr) {
  return atTime(dateStr, cfg.lateAfter, cfg.lateAfter < cfg.start ? 1 : 0)
}

// The hours that applied to a record: what was saved when the intern timed in
// (this includes any adjustment), or the shift settings for older records.
export function recordHours(log, cfg) {
  if (log?.schedStart && log?.schedEnd) return { start: log.schedStart, end: log.schedEnd }
  return cfg ? { start: cfg.start, end: cfg.end } : null
}

// How many minutes after the duty start someone timed in (0 if not late)
export function lateMinutes(log, cfg) {
  const hours = recordHours(log, cfg)
  if (!log || log.status !== 'late' || !hours || !log.timeIn?.toDate || !log.date) return 0
  const diff = log.timeIn.toDate() - getShiftWindow(hours, log.date).start
  return Math.max(0, Math.round(diff / 60000))
}

// Badges for one attendance record
export function getLogFlags(log, cfgs, inProgressDate) {
  const hours = recordHours(log, cfgs[log.shift])
  const late  = log.status === 'late'
  let overtime = false
  if (hours && log.date && log.timeOut?.toDate) {
    overtime = log.timeOut.toDate() > getShiftWindow(hours, log.date).end
  }
  // A record with no time-out is only "missing" once its shift day is over
  const missingOut = !!log.timeIn && !log.timeOut && log.date !== inProgressDate
  return { late, overtime, missingOut }
}

// Turns technical errors into something a student can act on
export function friendlyTimeError(err) {
  const code = err?.code || ''
  const msg  = err?.message || ''
  if (msg.includes('Already timed in'))   return 'You’re already timed in today.'
  if (msg.includes('Already timed out'))  return 'You’ve already timed out today.'
  if (msg.includes('No time-in record'))  return 'You haven’t timed in yet today.'
  if (msg.includes('incomplete'))         return 'Your time-in record looks incomplete. Please contact your admin.'
  if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
    return 'Couldn’t save that. Make sure your phone’s date and time are set to automatic, then try again.'
  }
  if (code === 'unavailable' || code === 'network-request-failed' || /network|offline|failed to fetch/i.test(msg)) {
    return 'No connection. Check your internet and try again.'
  }
  return 'Something went wrong. Please try again.'
}