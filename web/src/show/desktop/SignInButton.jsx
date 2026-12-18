import { useState } from 'react'
import { desktopHost } from './desktop.js'
import { desktopMessage } from './useDesktopScreens.js'

/**
 * "Continue with libre.church", as on libre.show: the browser opens libre.church, the person
 * confirms there, and this app is signed in as them. Their church comes with the sign-in.
 */
export default function SignInButton({ label = 'Continue with libre.church', primary = true }) {
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const start = async () => {
    setWaiting(true); setError('')
    try { await desktopHost.signIn() } catch (reason) {
      const message = desktopMessage(reason)
      if (!/cancelled/i.test(message)) setError(message)
    }
    setWaiting(false)
  }
  if (waiting) return <div className="stack" aria-live="polite">
    <p><strong>Finish in your browser.</strong> libre.church opened there: sign in if it asks, choose Continue, then come back here.</p>
    <div className="editor__actions"><button type="button" className="button" onClick={() => desktopHost.cancelSignIn()}>Cancel</button></div>
  </div>
  return <div className="stack">
    <div><button type="button" className={`button${primary ? ' button--primary' : ''}`} onClick={start}>{label}</button></div>
    {error && <p className="error" role="alert">{error}</p>}
  </div>
}
