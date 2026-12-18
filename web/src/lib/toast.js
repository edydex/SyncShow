import { useSyncExternalStore } from 'react'

// One message at a time, shown at the top of the screen: what didn't go through, and that it was undone.
let current = null
let timer = null
let next = 1
const listeners = new Set()
const emit = () => { for (const listener of listeners) listener() }

export function showToast(text, { seconds = 6 } = {}) {
  current = { id: next++, text }
  clearTimeout(timer)
  timer = setTimeout(hideToast, seconds * 1000)
  emit()
}

export function hideToast() {
  current = null
  clearTimeout(timer)
  emit()
}

export function useToast() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener) }, () => current)
}

/** Why a request failed, in words: a dropped connection reads better than "Failed to fetch". */
export function failureText(reason) {
  if (reason instanceof TypeError) return 'No connection to the church server.'
  return reason?.message || 'Something went wrong.'
}
