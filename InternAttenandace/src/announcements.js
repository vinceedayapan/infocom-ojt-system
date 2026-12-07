// Announcements — database functions.
// Lives next to firebase.js (src/announcements.js) and reuses its `db` and `auth`.
//
// Firestore collection: announcements/{id}
//   title      string   (max 100)
//   body       string   (max 1000)
//   important  boolean
//   authorUid  string
//   authorName string
//   createdAt  timestamp (set by the server)

import {
  collection, addDoc, getDocs, deleteDoc, doc, onSnapshot,
  query, orderBy, limit, serverTimestamp,
} from 'firebase/firestore'
import { db, auth } from './firebase'

const COLLECTION = 'announcements'

export const ANNOUNCEMENT_LIMITS = { title: 100, body: 1000 }

// Turns a Firestore document into a plain object the screens can use
function normalize(snap) {
  const d = snap.data()
  return {
    id:         snap.id,
    title:      d.title || '',
    body:       d.body || '',
    important:  !!d.important,
    authorName: d.authorName || 'Admin',
    createdAt:  d.createdAt?.toDate ? d.createdAt.toDate() : null,
  }
}

// Newest first. Both the admin and the interns use this to read.
export async function getAnnouncements(max = 50) {
  const q    = query(collection(db, COLLECTION), orderBy('createdAt', 'desc'), limit(max))
  const snap = await getDocs(q)
  return snap.docs.map(normalize)
}

// Live updates for the interns' dashboard: calls onData right away and again whenever
// an announcement is posted or deleted. Only changed documents are read after the first
// load, so it stays cheap. Returns a function that stops listening.
export function subscribeAnnouncements(onData, onError, max = 20) {
  const q = query(collection(db, COLLECTION), orderBy('createdAt', 'desc'), limit(max))
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map(normalize)),
    (err) => { if (onError) onError(err) },
  )
}

// "Dec 6, 2026, 1:55 AM"
export function formatAnnouncementDate(date) {
  if (!date) return 'just now'
  return date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

// Admin only (enforced by the Firestore rules). Returns the new announcement.
export async function createAnnouncement({ title, body, important }, author) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('You must be signed in to post.')

  const cleanTitle = (title || '').trim()
  const cleanBody  = (body || '').trim()
  if (!cleanTitle || !cleanBody) throw new Error('Add a title and a message.')
  if (cleanTitle.length > ANNOUNCEMENT_LIMITS.title) throw new Error('The title is too long.')
  if (cleanBody.length > ANNOUNCEMENT_LIMITS.body)   throw new Error('The message is too long.')

  const data = {
    title:      cleanTitle,
    body:       cleanBody,
    important:  !!important,
    authorUid:  uid,
    authorName: author?.name || 'Admin',
    createdAt:  serverTimestamp(),
  }
  const ref = await addDoc(collection(db, COLLECTION), data)
  // Show it right away; the real server time is read on the next load
  return { id: ref.id, title: data.title, body: data.body, important: data.important, authorName: data.authorName, createdAt: new Date() }
}

// Admin only (enforced by the Firestore rules)
export async function deleteAnnouncement(id) {
  await deleteDoc(doc(db, COLLECTION, id))
}