// Hours worked — always worked out from the saved clock times, never from a typed-in number.
// Put this file in src/ next to firebase.js.
//
// WHY: a record's time-in is checked against the server clock when it is created, and its
// time-out IS the server clock (the Firestore rules enforce both). So "time-out minus time-in"
// can be trusted. The old "duration" text and the stored hours total were written by the
// student's own phone, which meant a modified page could write anything. Now nothing
// student-written is used to count hours.
//
// Totals are added up from the attendance records (the student's own list on their dashboard,
// the admin's full list on the admin screen), so editing a record automatically fixes the totals.

import { windowOf } from './schedule'

// HOW MUCH OF THE TIME COUNTS TOWARD HOURS RENDERED. Change this one line to change it everywhere.
//   'all'       everything between time-in and time-out counts (how the app has always worked)
//   'scheduled' only the minutes inside the scheduled duty hours count
//               (arriving early or staying late adds nothing)
export const HOURS_POLICY = 'all'

const pad = (n) => String(n).padStart(2, '0')

// 135 -> "2h 15m", 45 -> "0h 45m"
export function minutesToText(total) {
  const m = Math.max(0, Math.round(total))
  return `${Math.floor(m / 60)}h ${pad(m % 60)}m`
}

// Minutes between time-in and time-out (0 while the record is still open).
// Older records saved before this change fall back to their saved "Xh YYm" text.
export function elapsedMinutes(rec) {
  const inD  = rec?.timeIn?.toDate  ? rec.timeIn.toDate()  : null
  const outD = rec?.timeOut?.toDate ? rec.timeOut.toDate() : null
  if (inD && outD) return Math.max(0, Math.floor((outD - inD) / 60000))
  const m = typeof rec?.duration === 'string' ? rec.duration.match(/(\d+)h\s*(\d+)m/) : null
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : 0
}

// Minutes that count toward hours rendered, following HOURS_POLICY.
// Never more than the real time between time-in and time-out.
export function creditedMinutes(rec, policy = HOURS_POLICY) {
  const elapsed = elapsedMinutes(rec)
  if (policy !== 'scheduled') return elapsed
  // Can't tell the scheduled hours (older record)? Don't take hours away.
  if (!rec?.schedStart || !rec?.schedEnd || !rec?.date || !rec?.timeIn?.toDate || !rec?.timeOut?.toDate) return elapsed
  const win = windowOf({ start: rec.schedStart, end: rec.schedEnd }, rec.date)
  const a = Math.max(rec.timeIn.toDate().getTime(),  win.start.getTime())
  const b = Math.min(rec.timeOut.toDate().getTime(), win.end.getTime())
  return Math.max(0, Math.min(elapsed, Math.floor((b - a) / 60000)))
}

export function totalCreditedMinutes(records, policy = HOURS_POLICY) {
  return (records || []).reduce((sum, r) => sum + creditedMinutes(r, policy), 0)
}

// The text shown in "Duration" columns: "11h 28m", or "—" while the record is open
export function durationText(rec) {
  const hasBoth = rec?.timeIn?.toDate && rec?.timeOut?.toDate
  if (hasBoth) return minutesToText(elapsedMinutes(rec))
  return typeof rec?.duration === 'string' && rec.duration ? rec.duration : '—'
}
