// Light, dark, or automatic (the phone's own setting). Kept on this device and applied before the
// first screen is drawn, so the app never flashes the other theme on launch.
const KEY = 'libre-church:theme'
export const THEMES = [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']]

export function readTheme() {
  try { const value = localStorage.getItem(KEY); return value === 'light' || value === 'dark' ? value : 'auto' } catch { return 'auto' }
}

export function applyTheme(value) {
  const root = document.documentElement
  if (value === 'light' || value === 'dark') root.dataset.theme = value
  else delete root.dataset.theme
}

export function chooseTheme(value) {
  try { value === 'auto' ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, value) } catch { /* storage off: this visit only */ }
  applyTheme(value)
}
