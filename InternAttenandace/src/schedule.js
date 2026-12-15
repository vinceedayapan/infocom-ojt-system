// Schedule adjustments + schedule-aware time in / time out.
// Put this file in src/ next to firebase.js. It does not change firebase.js.
//
// THE RULE for an intern's hours on any day (first match wins):
//   1. A schedule adjustment for that exact date   (collection: scheduleAdjustments)
//   2. The weekly duty roster for that weekday     (users/{uid}.weekSchedule)
//   3. The intern's normal shift hours             (Schedule settings)
//
// Each attendance record also SAVES the hours that applied when the intern timed in
// (schedStart / schedEnd / schedLateAfter / schedSource), so late, overtime and the
// Duty column never change later if settings or adjustments change.
//
// scheduleAdjustments/{uid}_{date}
//   uid, date ("YYYY-MM-DD"), start ("HH:MM"), end ("HH:MM"), note, createdBy, createdAt

import {
  doc, getDoc, setDoc, updateDoc, collection, query, where, getDocs, orderBy, limit,
  addDoc, onSnapshot, writeBatch, Timestamp, serverTimestamp,
} from 'firebase/firestore'
import { auth, db, getShiftSettings, updateHours } from './firebase'
import { dominantShift } from './roster'

const ADJ = 'scheduleAdjustments'

const FALLBACK_SHIFTS = {
  morning: { label: 'Morning', start: '07:00', end: '15:00', lateAfter: '07:00' },
  mid:     { label: 'Mid',     start: '13:00', end: '22:00', lateAfter: '13:00' },
  gy:      { label: 'GY',      start: '22:00', end: '07:00', lateAfter: '22:00' },
}
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const pad = (n) => String(n).padStart(2, '0')

/* ───────────── small date/time helpers (pure) ───────────── */

export function toLocalDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number)
  return toLocalDate(new Date(y, m - 1, d + n))
}
export function dayKeyOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  return DAY_KEYS[new Date(y, m - 1, d).getDay()]
}
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }

// "13:00" moved by +120 minutes -> "15:00" (wraps past midnight)
export function shiftTime(hhmm, deltaMinutes) {
  const total = (((toMin(hhmm) + deltaMinutes) % 1440) + 1440) % 1440
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`
}
function atTime(dateStr, hhmm, addDay = 0) {
  const [y, mo, d] = dateStr.split('-').map(Number)
  const [h, mi]    = hhmm.split(':').map(Number)
  return new Date(y, mo - 1, d + addDay, h, mi, 0, 0)
}

// Start and end of a duty on its date. Duties that end at or before they start
// (like 22:00–07:00, or 16:00–01:00) end the next day.
export function windowOf(sched, dateStr) {
  const overnight = toMin(sched.end) <= toMin(sched.start)
  return { start: atTime(dateStr, sched.start), end: atTime(dateStr, sched.end, overnight ? 1 : 0) }
}
export function lateAtOf(sched, dateStr) {
  return atTime(dateStr, sched.lateAfter, toMin(sched.lateAfter) < toMin(sched.start) ? 1 : 0)
}

/* ───────────── THE rule: hours for one intern on one date ───────────── */

export function resolveSchedule({ dateStr, adjustment, weekSchedule, shiftKey, cfgs }) {
  const all     = { ...FALLBACK_SHIFTS, ...cfgs }
  const baseKey = all[shiftKey] ? shiftKey : 'morning'
  const base    = all[baseKey]

  // 1. A one-off adjustment. Keep the same "grace" the normal shift allows before late.
  if (adjustment) {
    const grace = Math.max(0, toMin(base.lateAfter) - toMin(base.start))
    return {
      start: adjustment.start, end: adjustment.end,
      lateAfter: shiftTime(adjustment.start, grace),
      source: 'adjustment', shiftKey: baseKey, restDay: false, note: adjustment.note || '',
    }
  }

  // 2. The weekly roster
  const dayValue = weekSchedule?.[dayKeyOf(dateStr)]
  if (dayValue && dayValue !== 'rest' && all[dayValue]) {
    const c = all[dayValue]
    return {
      start: c.start, end: c.end, lateAfter: c.lateAfter,
      source: dayValue === baseKey ? 'shift' : 'roster', shiftKey: dayValue, restDay: false,
    }
  }

  // 3. The intern's normal shift (on a roster rest day we still show/use these hours)
  return {
    start: base.start, end: base.end, lateAfter: base.lateAfter,
    source: 'shift', shiftKey: baseKey, restDay: dayValue === 'rest',
  }
}

// Which calendar day does "now" belong to? Overnight duties belong to the day they
// started, until 2 hours after they end (so a 7 AM finish is still yesterday's duty).
export function pickActiveDate(now, yesterdayStr, schedYesterday, todayStr) {
  const overnight = toMin(schedYesterday.end) <= toMin(schedYesterday.start)
  if (overnight) {
    const endsAt = windowOf(schedYesterday, yesterdayStr).end.getTime() + 2 * 3600 * 1000
    if (now.getTime() < endsAt) return yesterdayStr
  }
  return todayStr
}

/* ───────────── early in / left early / overtime (shared by admin + student) ───────────── */

// Small differences are normal, so a flag only appears past these many minutes.
export const EARLY_IN_MINUTES   = 15   // timed in this much before the duty started
export const LEFT_EARLY_MINUTES = 5    // timed out this much before the duty ended
export const OVERTIME_MINUTES   = 15   // timed out this much after the duty ended

// Minutes early in / left early / overtime for one attendance record (0 = doesn't apply).
// Uses the hours saved on the record; older records fall back to the shift settings (cfg).
export function getRecordTiming(rec, cfg) {
  const hours = rec?.schedStart && rec?.schedEnd
    ? { start: rec.schedStart, end: rec.schedEnd }
    : (cfg ? { start: cfg.start, end: cfg.end } : null)
  if (!hours || !rec?.date) return { earlyIn: 0, leftEarly: 0, overtime: 0 }

  const win  = windowOf(hours, rec.date)
  const inD  = rec.timeIn?.toDate  ? rec.timeIn.toDate()  : null
  const outD = rec.timeOut?.toDate ? rec.timeOut.toDate() : null
  const mins = (ms) => Math.round(ms / 60000)

  const earlyIn   = inD  ? Math.max(0, mins(win.start - inD))  : 0
  const leftEarly = outD ? Math.max(0, mins(win.end - outD))   : 0
  const overtime  = outD ? Math.max(0, mins(outD - win.end))   : 0
  return {
    earlyIn:   earlyIn   >= EARLY_IN_MINUTES   ? earlyIn   : 0,
    leftEarly: leftEarly >= LEFT_EARLY_MINUTES ? leftEarly : 0,
    overtime:  overtime  >= OVERTIME_MINUTES   ? overtime  : 0,
  }
}

/* ───────────── adjustments: read / write ───────────── */

function normalizeAdj(snap) {
  const d = snap.data()
  return { id: snap.id, uid: d.uid, date: d.date, start: d.start, end: d.end, note: d.note || '' }
}

// Student side: the adjustments for a few specific dates { "2026-12-08": adj | null }
export async function getAdjustmentsFor(uid, dates) {
  const out = {}
  await Promise.all(dates.map(async (date) => {
    try {
      const snap = await getDoc(doc(db, ADJ, `${uid}_${date}`))
      out[date] = snap.exists() ? normalizeAdj(snap) : null
    } catch (err) {
      // Never block time-in because adjustments couldn't be read
      console.warn('Could not read schedule adjustment', err)
      out[date] = null
    }
  }))
  return out
}

// Admin side: every adjustment between two dates (inclusive)
export async function getAdjustmentsInRange(fromDate, toDate) {
  const q = query(collection(db, ADJ), where('date', '>=', fromDate), where('date', '<=', toDate))
  const snap = await getDocs(q)
  return snap.docs.map(normalizeAdj)
}

// Admin only (enforced by the Firestore rules). One document per date.
export async function saveAdjustments({ uid, dates, start, end, note }) {
  const createdBy = auth.currentUser?.uid
  if (!createdBy) throw new Error('You must be signed in.')
  const cleanNote = (note || '').trim().slice(0, 120)
  const batch = writeBatch(db)
  dates.forEach(date => {
    batch.set(doc(db, ADJ, `${uid}_${date}`), {
      uid, date, start, end, note: cleanNote, createdBy, createdAt: serverTimestamp(),
    })
  })
  await batch.commit()
  return dates.map(date => ({ id: `${uid}_${date}`, uid, date, start, end, note: cleanNote }))
}

export async function deleteAdjustments(ids) {
  const batch = writeBatch(db)
  ids.forEach(id => batch.delete(doc(db, ADJ, id)))
  await batch.commit()
}

/* ───────────── schedule-aware time in / time out ───────────── */

// Replaces firebase.js timeIn for the student dashboard.
// Uses the day's real hours (adjustment > roster > shift), decides late from THOSE hours,
// and saves them on the record.
export async function timeInScheduled(uid) {
  const [userSnap, rawCfgs] = await Promise.all([getDoc(doc(db, 'users', uid)), getShiftSettings()])
  const profile = userSnap.exists() ? userSnap.data() : {}
  const cfgs    = { ...FALLBACK_SHIFTS, ...rawCfgs }

  const now      = new Date()
  const todayStr = toLocalDate(now)
  const yestStr  = addDays(todayStr, -1)
  const adj      = await getAdjustmentsFor(uid, [yestStr, todayStr])

  const make = (dateStr) => resolveSchedule({
    dateStr, adjustment: adj[dateStr], weekSchedule: profile.weekSchedule, shiftKey: profile.shift, cfgs,
  })
  const schedYest  = make(yestStr)
  const date       = pickActiveDate(now, yestStr, schedYest, todayStr)
  const sched      = date === yestStr ? schedYest : make(todayStr)

  const docRef = doc(db, 'attendance', `${uid}_${date}`)
  if ((await getDoc(docRef)).exists()) throw new Error('Already timed in today.')

  const status = now > lateAtOf(sched, date) ? 'late' : 'complete'
  await setDoc(docRef, {
    uid, date, shift: sched.shiftKey,
    timeIn: Timestamp.fromDate(now),
    timeOut: null, duration: null, status,
    schedStart: sched.start, schedEnd: sched.end, schedLateAfter: sched.lateAfter, schedSource: sched.source,
  })
  return { date, status }
}

// Replaces firebase.js timeOut. Finds the intern's OPEN record (today's or yesterday's),
// so duties that run past midnight time out correctly.
export async function timeOutScheduled(uid) {
  const todayStr = toLocalDate(new Date())
  const yestStr  = addDays(todayStr, -1)
  const snaps = await Promise.all([todayStr, yestStr].map(d => getDoc(doc(db, 'attendance', `${uid}_${d}`))))

  const open = snaps.find(s => s.exists() && s.data().timeIn && !s.data().timeOut)
  if (!open) {
    if (snaps[0].exists() && snaps[0].data().timeOut) throw new Error('Already timed out today.')
    throw new Error('No time-in record found for today.')
  }

  const data       = open.data()
  const timeInDate = data.timeIn.toDate()
  const diffMs     = new Date() - timeInDate
  const diffH      = Math.floor(diffMs / 3600000)
  const diffM      = Math.floor((diffMs % 3600000) / 60000)
  const duration   = `${diffH}h ${pad(diffM)}m`

  await updateDoc(open.ref, { timeOut: serverTimestamp(), duration })
  await updateHours(uid, diffH + diffM / 60)
  return { duration, date: data.date }
}


/* ───────────── schedule change REQUESTS (intern asks, admin approves) ─────────────
   scheduleRequests/{id}
     uid, kind: 'roster' | 'date', reason, status: 'pending' | 'approved' | 'rejected', createdAt
     kind 'roster': changes { wed: 'mid', sat: 'rest' }   previous { wed: 'morning', sat: 'morning' }
     kind 'date':   date, start, end, prevStart, prevEnd
     when decided:  decidedBy, decidedAt
   Approving a 'roster' request writes the new week to users/{uid}.weekSchedule.
   Approving a 'date' request creates the matching schedule adjustment.
   Both happen in ONE batch with the status change, so they succeed or fail together. */

const REQ = 'scheduleRequests'
const ROSTER_VALUES = ['rest', 'morning', 'mid', 'gy']
const DAY_LONG = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' }

// Keep only valid weekdays with valid values
export function cleanRosterChanges(changes) {
  const out = {}
  DAY_KEYS.forEach(k => { if (ROSTER_VALUES.includes(changes?.[k])) out[k] = changes[k] })
  return out
}

function normalizeReq(snap) {
  const d = snap.data()
  return {
    id: snap.id, uid: d.uid, kind: d.kind, reason: d.reason || '', status: d.status || 'pending',
    changes: d.changes || null, previous: d.previous || null,
    date: d.date || '', start: d.start || '', end: d.end || '', prevStart: d.prevStart || '', prevEnd: d.prevEnd || '',
    createdAt: d.createdAt?.toDate ? d.createdAt.toDate() : null,
    decidedAt: d.decidedAt?.toDate ? d.decidedAt.toDate() : null,
  }
}
const newestFirst = (a, b) => (b.createdAt?.getTime() ?? Infinity) - (a.createdAt?.getTime() ?? Infinity)

const fmt12 = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`
}
function valueLabel(value, cfgs) {
  if (value === 'rest') return 'Rest day'
  const c = { ...FALLBACK_SHIFTS, ...cfgs }[value]
  return c ? `${c.label} (${fmt12(c.start)} – ${fmt12(c.end)})` : 'Not set'
}

// Plain-English lines for a request, used on both the intern and admin screens
export function describeRequest(req, cfgs) {
  if (req.kind === 'roster') {
    return DAY_KEYS.filter(k => req.changes?.[k])
      .map(k => `${DAY_LONG[k]}: ${valueLabel(req.previous?.[k], cfgs)} → ${valueLabel(req.changes[k], cfgs)}`)
  }
  const [y, m, d] = (req.date || '1970-01-01').split('-').map(Number)
  const when = new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  const was  = req.prevStart && req.prevEnd ? ` (normally ${fmt12(req.prevStart)} – ${fmt12(req.prevEnd)})` : ''
  return [`${when}: ${fmt12(req.start)} – ${fmt12(req.end)}${was}`]
}

// Intern side: send a request (the Firestore rules make sure it is theirs and starts as "pending")
export async function createScheduleRequest({ kind, changes, previous, date, start, end, prevStart, prevEnd, reason }) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('You must be signed in.')
  const cleanReason = (reason || '').trim()
  if (cleanReason.length < 3) throw new Error('Please add a reason.')

  const data = { uid, kind, reason: cleanReason.slice(0, 200), status: 'pending', createdAt: serverTimestamp() }
  if (kind === 'roster') {
    data.changes  = cleanRosterChanges(changes)
    data.previous = cleanRosterChanges(previous)
    if (Object.keys(data.changes).length === 0) throw new Error('No changes to send.')
  } else {
    data.date = date; data.start = start; data.end = end
    if (prevStart) data.prevStart = prevStart
    if (prevEnd)   data.prevEnd   = prevEnd
  }
  const ref = await addDoc(collection(db, REQ), data)
  return ref.id
}

// Intern side: live list of their own requests (newest first)
export function subscribeMyRequests(uid, onData, onError) {
  const q = query(collection(db, REQ), where('uid', '==', uid))
  return onSnapshot(q, (snap) => onData(snap.docs.map(normalizeReq).sort(newestFirst)),
    (err) => { if (onError) onError(err) })
}

// Admin side: live list of the latest requests (pending and decided)
export function subscribeAllRequests(onData, onError) {
  const q = query(collection(db, REQ), orderBy('createdAt', 'desc'), limit(60))
  return onSnapshot(q, (snap) => onData(snap.docs.map(normalizeReq)),
    (err) => { if (onError) onError(err) })
}

// Live copy of the intern's own profile (shift + weekly roster), so an approval shows up instantly
export function subscribeProfile(uid, onData, onError) {
  return onSnapshot(doc(db, 'users', uid), (snap) => { if (snap.exists()) onData(snap.data()) },
    (err) => { if (onError) onError(err) })
}

// Admin: approve. `newWeek` is the full weekly roster to save (for 'roster' requests);
// `currentShift` is the intern's present main shift (it follows the roster, see dominantShift).
export async function approveScheduleRequest(req, newWeek, currentShift) {
  const adminUid = auth.currentUser?.uid
  if (!adminUid) throw new Error('You must be signed in.')
  const batch = writeBatch(db)
  if (req.kind === 'roster') {
    batch.update(doc(db, 'users', req.uid), { weekSchedule: newWeek, shift: dominantShift(newWeek, currentShift) })
  } else {
    batch.set(doc(db, ADJ, `${req.uid}_${req.date}`), {
      uid: req.uid, date: req.date, start: req.start, end: req.end,
      note: `Approved request: ${req.reason}`.slice(0, 120), createdBy: adminUid, createdAt: serverTimestamp(),
    })
  }
  batch.update(doc(db, REQ, req.id), { status: 'approved', decidedBy: adminUid, decidedAt: serverTimestamp() })
  await batch.commit()
}

export async function rejectScheduleRequest(req) {
  const adminUid = auth.currentUser?.uid
  if (!adminUid) throw new Error('You must be signed in.')
  await updateDoc(doc(db, REQ, req.id), { status: 'rejected', decidedBy: adminUid, decidedAt: serverTimestamp() })
}