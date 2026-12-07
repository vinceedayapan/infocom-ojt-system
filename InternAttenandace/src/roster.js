// Weekly duty roster — which days each intern is on duty and which are rest days.
// Put this file in src/ next to firebase.js.
//
// Saved on the intern's own record (users/{uid}) as:
//   weekSchedule: { sun: 'rest', mon: 'morning', tue: 'morning', ... sat: 'rest' }
// Each day is 'rest' or one of the shift keys: 'morning' | 'mid' | 'gy'.
// (The shift hours themselves come from the Schedule settings.)

import { doc, updateDoc } from 'firebase/firestore'
import { db } from './firebase'

// Sunday first, to match the Excel sheet (and JavaScript's getDay())
export const DAYS = [
  { key: 'sun', short: 'SUN', long: 'Sunday' },
  { key: 'mon', short: 'MON', long: 'Monday' },
  { key: 'tue', short: 'TUE', long: 'Tuesday' },
  { key: 'wed', short: 'WED', long: 'Wednesday' },
  { key: 'thu', short: 'THU', long: 'Thursday' },
  { key: 'fri', short: 'FRI', long: 'Friday' },
  { key: 'sat', short: 'SAT', long: 'Saturday' },
]

export const SHIFT_KEYS = ['morning', 'mid', 'gy']

// Until an admin sets a roster, interns are shown on duty Mon–Fri with rest on the weekend
const DEFAULT_REST = ['sat', 'sun']

// True once the admin has saved a roster for this intern
export function hasSavedSchedule(intern) {
  return !!intern?.weekSchedule
}

// The full week for an intern: { sun: 'rest' | shiftKey, ... } — fills in defaults
export function getWeekSchedule(intern) {
  const saved = intern?.weekSchedule
  const base  = SHIFT_KEYS.includes(intern?.shift) ? intern.shift : 'morning'
  const week  = {}
  DAYS.forEach(({ key }) => {
    const value = saved?.[key]
    week[key] = value === 'rest' || SHIFT_KEYS.includes(value)
      ? value
      : (DEFAULT_REST.includes(key) ? 'rest' : base)
  })
  return week
}

// Admin only (enforced by the Firestore rules). Returns the cleaned week that was saved.
export async function saveWeekSchedule(uid, week) {
  const clean = {}
  DAYS.forEach(({ key }) => {
    clean[key] = week[key] === 'rest' || SHIFT_KEYS.includes(week[key]) ? week[key] : 'rest'
  })
  await updateDoc(doc(db, 'users', uid), { weekSchedule: clean })
  return clean
}
