// Live task updates. Put this file in src/ next to firebase.js. It does not change firebase.js.
//
// Why this exists:
// - The old loading ran ONCE when the page opened, so a task the admin assigned afterwards
//   never appeared until a full refresh. These listeners update the moment a task is added,
//   changed or deleted.
// - The old queries combined a filter with orderBy("createdAt"), which needs a special
//   "composite index" in Firestore. If that index was missing the whole load failed silently.
//   These queries use a single filter (no index needed) and sort here instead.

import { collection, query, where, onSnapshot } from 'firebase/firestore'
import { db } from './firebase'

// Newest first. A task that was just created (no server time yet) counts as newest.
const newestFirst = (a, b) => {
  const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : Infinity
  const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : Infinity
  return (tb - ta) || 0
}

// Intern side: solo tasks assigned to them + group tasks they belong to.
// A problem with one of the two lookups does not hide the other one;
// onError is told, and whatever did load is still shown.
export function subscribeMyTasks(uid, onData, onError) {
  let solo = [], group = []
  let soloReady = false, groupReady = false

  const emit = () => {
    if (!soloReady || !groupReady) return
    const seen = new Set()
    const all = [...solo, ...group].filter(t => (seen.has(t.id) ? false : (seen.add(t.id), true)))
    onData(all.sort(newestFirst))
  }
  const fail = (err) => { if (onError) onError(err) }

  const stopSolo = onSnapshot(
    query(collection(db, 'tasks'), where('internUid', '==', uid)),
    (snap) => { solo = snap.docs.map(d => ({ id: d.id, type: 'solo', ...d.data() })); soloReady = true; emit() },
    (err) => { solo = []; soloReady = true; fail(err); emit() },
  )
  const stopGroup = onSnapshot(
    query(collection(db, 'tasks'), where('memberUids', 'array-contains', uid)),
    (snap) => { group = snap.docs.map(d => ({ id: d.id, ...d.data() })); groupReady = true; emit() },
    (err) => { group = []; groupReady = true; fail(err); emit() },
  )
  return () => { stopSolo(); stopGroup() }
}

// Admin side: every task, live (so a student changing a status shows up without a refresh)
export function subscribeAllTasks(onData, onError) {
  return onSnapshot(
    collection(db, 'tasks'),
    (snap) => onData(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
    (err) => { if (onError) onError(err) },
  )
}
