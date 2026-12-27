import { useState, useEffect, useRef } from 'react'
import './index.css'
import { getAuth, onAuthStateChanged } from 'firebase/auth'
import { getUser, logoutUser } from './firebase'
import LoginPage from './Pages/Login/LoginPage'
import StudentDashboard from './Pages/Dashboard/StudentDashboard'
import AdminDashboard from './Pages/Admin/AdminDashboard'
import LoadingScreen from './components/LoadingScreen'
import { loadSavedTheme } from './components/themeUtils'

// Apply saved theme immediately on load
loadSavedTheme()

const MIN_SHOW_MS = 700   // the sign in / sign out screen stays at least this long, so it never just flashes
const FADE_MS     = 250   // how long it takes to fade out

export default function App() {
  const [loading, setLoading]         = useState(true)
  const [page, setPage]               = useState('login')
  const [currentUser, setCurrentUser] = useState(null)
  // The sign in / sign out screen: null, or { kind: 'in' | 'out', leaving: boolean }
  const [overlay, setOverlay]         = useState(null)
  const startedAt = useRef(0)
  const busy      = useRef(false)

  useEffect(() => {
    const auth = getAuth()

    // Listen for auth state — fires on every page load/refresh
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        // User is still logged in — fetch their Firestore profile
        try {
          const userData = await getUser(firebaseUser.uid)
          if (userData) {
            setCurrentUser(userData)
            setPage(userData.role === 'admin' ? 'admin-dashboard' : 'student-dashboard')
          } else {
            setPage('login')
          }
        } catch (err) {
          console.error(err)
          setPage('login')
        }
      } else {
        // No logged in user
        setPage('login')
      }
      setLoading(false)
    })

    return () => unsubscribe()
  }, [])

  const showOverlay = (kind) => {
    startedAt.current = Date.now()
    setOverlay({ kind, leaving: false })
  }
  // Keep it up for at least `minMs`, then fade it out
  const hideOverlay = (minMs = MIN_SHOW_MS) => {
    const wait = Math.max(0, minMs - (Date.now() - startedAt.current))
    setTimeout(() => {
      setOverlay(o => (o ? { ...o, leaving: true } : o))
      setTimeout(() => { setOverlay(null); busy.current = false }, FADE_MS)
    }, wait)
  }

  // Sign in: the screen appears when the form is sent and fades once the dashboard is ready to show
  const handleLoginStart = () => showOverlay('in')
  const handleLoginFail  = () => hideOverlay(0)
  const handleLogin = (role, user) => {
    setCurrentUser(user)
    setPage(role === 'admin' ? 'admin-dashboard' : 'student-dashboard')
    hideOverlay()
  }

  // Sign out: cover the screen, sign out, then reveal the sign-in page
  const handleLogout = async () => {
    if (busy.current) return
    busy.current = true
    showOverlay('out')
    try {
      await logoutUser()
    } catch (err) {
      console.error(err)
    }
    setCurrentUser(null)
    setPage('login')
    hideOverlay()
  }

  if (loading) return <LoadingScreen message="Starting up…" />

  return (
    <>
      {page === 'login'              && <LoginPage        onLogin={handleLogin} onStart={handleLoginStart} onFail={handleLoginFail} />}
      {page === 'student-dashboard'  && <StudentDashboard user={currentUser} onLogout={handleLogout} />}
      {page === 'admin-dashboard'    && <AdminDashboard   user={currentUser} onLogout={handleLogout} />}

      {overlay && (
        <LoadingScreen
          message={overlay.kind === 'in' ? 'Signing you in…' : 'Signing you out…'}
          delay
          leaving={overlay.leaving}
        />
      )}
    </>
  )
}