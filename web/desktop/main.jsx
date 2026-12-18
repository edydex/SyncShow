// The libre.show desktop app's window: the same Show app as libre.show, answered by the desktop.
// The desktop keeps the church's services, songs and pictures on the computer and syncs them when
// it can, so everything here works without the internet (see src/lib/host.js).
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import ShowApp from '../src/show/ShowApp.jsx'
import { applyTheme, readTheme } from '../src/lib/theme.js'
import { startHost } from '../src/lib/host.js'
import '../src/styles.css'

applyTheme(readTheme())

startHost().catch(() => null).finally(() => {
  createRoot(document.getElementById('root')).render(
    <StrictMode><BrowserRouter><ShowApp /></BrowserRouter></StrictMode>,
  )
})
