// libre.show's entry: the Show app on its own (the libre.church app is ../index.html).
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import ShowApp from '../src/show/ShowApp.jsx'
import { applyTheme, readTheme } from '../src/lib/theme.js'
import { leaveThisBrowser, readyThisBrowser, usesThisBrowser } from '../src/lib/thisBrowser.js'
import '../src/styles.css'

applyTheme(readTheme())

// Used without signing in: its services are answered in this browser, once the worker is ready.
const ready = usesThisBrowser() ? readyThisBrowser().catch(() => leaveThisBrowser()) : Promise.resolve()
ready.finally(() => createRoot(document.getElementById('root')).render(
  <StrictMode><BrowserRouter><ShowApp /></BrowserRouter></StrictMode>,
))
