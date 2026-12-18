import { useState } from 'react'
import { desktopHost } from './desktop.js'
import SignInButton from './SignInButton.jsx'

/**
 * The desktop app's first page, as libre.show's: sign in with libre.church (the church comes with
 * it), or use the app on this computer alone.
 */
export default function DesktopWelcome() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const alone = async () => {
    setBusy(true); setError('')
    try { await desktopHost.useLocally() } catch (reason) { setError(reason.message || 'That did not work. Please try again.') }
    setBusy(false)
  }
  return <main className="show-welcome">
    <h1>libre.show</h1>
    <p className="show-welcome__lead">Prepare and present your church’s services. Everything is kept on this computer, so the screens never wait on the internet.</p>
    <SignInButton />
    <p className="muted">You sign in with your church’s libre.church account, as on libre.show. Preparing and presenting services needs the “Service slides” permission.</p>
    <section className="show-welcome__more">
      <h2>No church server?</h2>
      <p>Use libre.show on this computer alone. You can sign in to your church later in Settings.</p>
      <div><button type="button" className="button" onClick={alone} disabled={busy}>Use on this computer only</button></div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  </main>
}
