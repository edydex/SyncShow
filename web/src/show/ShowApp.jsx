import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, NavLink, Route, Routes, useNavigate } from 'react-router-dom'
import { ChurchProvider, useChurchState } from '../ChurchContext.jsx'
import { host as desktopHost, isDesktop, onHostState } from '../lib/host.js'
import { queueOpenedFiles } from './desktop/desktop.js'
import Toast from '../components/Toast.jsx'
import { forgetSession } from '../lib/church.js'
import { finishHandoff, startHandoff } from '../lib/handoff.js'
import { useProfile } from '../lib/profile.js'
import ShowPage from './ShowPage.jsx'
import ShowControlPage from './ShowControlPage.jsx'
import ShowEditPage from './ShowEditPage.jsx'
import ShowScreenPage from './ShowScreenPage.jsx'
import SongLibraryPage from './SongLibraryPage.jsx'
import SongEditPage from './SongEditPage.jsx'
import SermonsPage from './SermonsPage.jsx'
import ViewPage from './ViewPage.jsx'
import DownloadPage from './DownloadPage.jsx'
import { leaveThisBrowser, THIS_BROWSER, chooseThisBrowser } from '../lib/thisBrowser.js'
import RowMenu from './RowMenu.jsx'
import Avatar from '../components/Avatar.jsx'

// Only the desktop app has these pages; on the web they are never loaded.
const DesktopWelcome = lazy(() => import('./desktop/DesktopWelcome.jsx'))
const SettingsPage = lazy(() => import('./desktop/SettingsPage.jsx'))
const PowerPointPage = lazy(() => import('./desktop/PowerPointPage.jsx'))

// libre.show: prepare and present a church's services. It is its own site in the same family as
// libre.church, and signs in with libre.church (see lib/handoff.js).
const RETURNING = 'libre-show:signed-in-before'
const returning = () => { try { return Boolean(localStorage.getItem(RETURNING)) } catch { return false } }

function Welcome() {
  const { refresh } = useChurchState()
  const [error, setError] = useState('')
  // Someone who used libre.show before goes straight on: the sign-in is libre.church's.
  useEffect(() => { if (returning()) startHandoff() }, [])
  const tryIt = async () => {
    setError('')
    try { await chooseThisBrowser(); refresh() } catch (reason) { setError(reason.message) }
  }
  return <main className="show-welcome">
    <h1>libre.show</h1>
    <p className="show-welcome__lead">Prepare and present your church’s services from a phone, tablet or computer, and mark the Scripture on the screen as you teach.</p>
    <button type="button" className="button button--primary" onClick={() => startHandoff()}>Continue with libre.church</button>
    <p className="muted">You sign in with your church’s libre.church account. Preparing and presenting services needs the “Service slides” permission.</p>
    <section className="show-welcome__more">
      <h2>Without signing in</h2>
      <p>Make a service in this browser. It stays on this device; save it as a .libreshow file to keep it, share it, or open it in the desktop app.</p>
      <div><button type="button" className="button" onClick={tryIt}>Try it without signing in</button></div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
    <section className="show-welcome__more">
      <h2>On the computer that runs the screens</h2>
      <p>The libre.show desktop app puts each screen on its own TV, shows the singers their words, and keeps working without the internet. <Link to="/download">Download libre.show</Link></p>
      <p className="muted">Part of the same family as <a href="https://libre.church/">libre.church</a> and <a href="https://libre.faith/">libre.faith</a>.</p>
    </section>
  </main>
}

// The sign-in in the address is read once, however often the page starts.
let arriving = null

/** Back from libre.church with the shared sign-in. */
function Handoff() {
  const navigate = useNavigate()
  const { refresh } = useChurchState()
  const [error, setError] = useState('')
  useEffect(() => {
    arriving ||= finishHandoff()
    arriving.then(path => {
      try { localStorage.setItem(RETURNING, '1') } catch { /* storage off */ }
      refresh(); navigate(path, { replace: true })
    }, reason => setError(reason.message || 'Signing in did not work. Try again.'))
  }, [navigate, refresh])
  return <main className="show-welcome">
    {error ? <><h1>Could not sign in</h1><p className="error" role="alert">{error}</p>
      <button type="button" className="button button--primary" onClick={() => { arriving = null; startHandoff('/') }}>Try again</button></>
      : <p role="status">Signing you in…</p>}
  </main>
}

function SignedIn({ children }) {
  const { church, session } = useChurchState()
  if (church && session) return children
  return isDesktop ? <Suspense fallback={null}><DesktopWelcome /></Suspense> : <Welcome />
}

/** In the desktop app: .libreshow files opened from the computer go to Services, which imports them. */
function OpenedFiles() {
  const navigate = useNavigate()
  useEffect(() => {
    let alive = true
    const take = async () => {
      const files = await desktopHost.takeOpenedFiles().catch(() => [])
      if (!alive || !files.length) return
      queueOpenedFiles(files.map(file => new File([file.bytes], file.name)))
      navigate('/')
    }
    void take()
    const stop = desktopHost.onOpenedFiles(take)
    return () => { alive = false; stop?.() }
  }, [navigate])
  return null
}

/** In the desktop app, pages follow the desktop's church: connecting, disconnecting, going local. */
function FollowHost() {
  const { refresh } = useChurchState()
  useEffect(() => onHostState(() => refresh()), [refresh])
  return null
}

// The tabs along the top, each shown to those whose permissions reach it.
const TABS = [
  { to: '/', label: 'Services', may: () => true, icon: 'M4 5h16v11H4zM8 20h8M12 16v4', Page: ShowPage },
  { to: '/songs', label: 'Songs', may: permissions => permissions.includes('songs'), icon: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zm11-2a3 3 0 1 1-3-3 3 3 0 0 1 3 3z', Page: SongLibraryPage, wide: true },
  { to: '/sermons', label: 'Sermons', may: permissions => permissions.includes('sermons') || permissions.includes('own-sermons'), icon: 'M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1V5zm8 1v14', Page: SermonsPage },
]

function Home({ tab = '/' }) {
  const { church, refresh } = useChurchState()
  const { profile } = useProfile()
  const local = church?.id === THIS_BROWSER
  const signIn = () => { leaveThisBrowser(); startHandoff('/') }
  const signOut = () => {
    forgetSession()
    try { localStorage.removeItem(RETURNING) } catch { /* storage off */ }
    refresh()
  }
  const permissions = profile?.permissions || []
  const tabs = TABS.filter(item => item.may(permissions))
  const { Page, wide } = TABS.find(item => item.to === tab) || TABS[0]
  return <div className="app show-home">
    <header className="app__header">
      <span className="app__church">{church?.name}<small>libre.show</small></span>
      {/* As in libre.church: the person's avatar, with Sign out under it (in the desktop app: Settings).
          The desktop app on its own computer, with nobody signed in, shows Settings plainly; libre.show
          without signing in shows Sign in. */}
      {isDesktop && !profile?.name ? <Link className="button" to="/settings">Settings</Link>
        : local ? <span className="show-home__account">
          <Link className="button" to="/download">Desktop app</Link>
          <button type="button" className="button button--primary" onClick={signIn}>Sign in</button>
        </span> : <RowMenu label={profile?.name ? `Your account: ${profile.name}` : 'Your account'} buttonClassName="show-home__me"
          trigger={<Avatar name={profile?.name} initials={profile?.initials || '?'} photoUrl={profile?.photoUrl} size={38} />}>
          {profile?.name && <p className="show-menu__note show-home__who"><strong>{profile.name}</strong>{church?.name ? <><br />{church.name}</> : null}</p>}
          {isDesktop ? <Link role="menuitem" to="/settings">Settings</Link> : <>
            <Link role="menuitem" to="/download">Download the desktop app</Link>
            <button type="button" role="menuitem" onClick={signOut}>Sign out</button>
          </>}
        </RowMenu>}
    </header>
    {tabs.length > 1 && <nav className="show-tabs" aria-label="libre.show">
      {tabs.map(item => <NavLink key={item.to} to={item.to} end className="show-tabs__tab">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={item.icon} /></svg>{item.label}</NavLink>)}
    </nav>}
    <main className={wide ? 'app__main show-home__wide' : 'app__main'}><Page /></main>
  </div>
}

export default function ShowApp() {
  return <ChurchProvider>
    <Toast />
    {isDesktop && <FollowHost />}
    {isDesktop && <OpenedFiles />}
    <Routes>
      {!isDesktop && <Route path="/handoff" element={<Handoff />} />}
      {!isDesktop && <Route path="/download" element={<DownloadPage />} />}
      {isDesktop && <Route path="/settings" element={<SignedIn><Suspense fallback={null}><SettingsPage /></Suspense></SignedIn>} />}
      {isDesktop && <Route path="/powerpoint" element={<SignedIn><Suspense fallback={null}><PowerPointPage /></Suspense></SignedIn>} />}
      {/* A view-only link opens without signing in; a service shared with you opens signed in. */}
      <Route path="/view/:token" element={<div className="app app--show"><ViewPage link /></div>} />
      <Route path="/:syncId/view" element={<SignedIn><div className="app app--show"><ViewPage /></div></SignedIn>} />
      <Route path="/songs" element={<SignedIn><Home tab="/songs" /></SignedIn>} />
      <Route path="/sermons" element={<SignedIn><Home tab="/sermons" /></SignedIn>} />
      <Route path="/songs/new" element={<SignedIn><div className="app app--show"><SongEditPage /></div></SignedIn>} />
      <Route path="/songs/:id" element={<SignedIn><div className="app app--show"><SongEditPage /></div></SignedIn>} />
      {/* One of the church's templates, built in the editor on its own (keyed, so going between it and a
          service's editor starts each page afresh rather than reusing the other's). */}
      <Route path="/templates/new" element={<SignedIn key="template-new"><div className="app app--show"><ShowEditPage building /></div></SignedIn>} />
      <Route path="/templates/:templateId" element={<SignedIn key="template"><div className="app app--show"><ShowEditPage building /></div></SignedIn>} />
      <Route path="/:syncId/screen" element={<SignedIn><div className="app app--show"><ShowScreenPage /></div></SignedIn>} />
      <Route path="/:syncId/edit" element={<SignedIn key="edit"><div className="app app--show"><ShowEditPage /></div></SignedIn>} />
      <Route path="/:syncId" element={<SignedIn><div className="app app--show"><ShowControlPage /></div></SignedIn>} />
      <Route path="*" element={<SignedIn><Home /></SignedIn>} />
    </Routes>
  </ChurchProvider>
}
