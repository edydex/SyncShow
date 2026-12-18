import { hideToast, useToast } from '../lib/toast.js'

/** The message that drops in from the top when a change didn't go through. Tap × (or wait) to close it. */
export default function Toast() {
  const toast = useToast()
  if (!toast) return null
  return <div key={toast.id} className="toast" role="alert">
    <span className="toast__text">{toast.text}</span>
    <button type="button" className="toast__close" aria-label="Close" onClick={hideToast}>×</button>
  </div>
}
