import { useEffect, useRef, useState } from 'react'

/**
 * A "⋯" button at the end of a row, with the row's less common actions under it. `trigger`, when
 * given, is shown on the button instead of the dots (the account menu shows the person's avatar).
 */
export default function RowMenu({ label, children, trigger = null, buttonClassName = '' }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const items = () => [...box.current.querySelectorAll('[role="menuitem"]:not([disabled])')]
    const away = event => { if (!box.current?.contains(event.target)) setOpen(false) }
    const keys = event => {
      if (event.key === 'Escape') { setOpen(false); box.current?.querySelector('.show-menu__button')?.focus(); return }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      const list = items(), at = list.indexOf(document.activeElement)
      list[(at + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', keys)
    items()[0]?.focus()
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', keys) }
  }, [open])
  return <div className="show-menu" ref={box}>
    <button type="button" className={trigger ? `show-menu__button ${buttonClassName}` : 'button show-menu__button'} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(!open)}>
      {trigger || <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" /></svg>}</button>
    {open && <div className="show-menu__list" role="menu" aria-label={label}
      onClick={event => { if (event.target.closest('[role="menuitem"]')) setOpen(false) }}>{children}</div>}
  </div>
}

/** The same kind of menu, opened where a row was right-clicked (or under a button). */
export function ContextMenu({ x, y, label, onClose, children }) {
  const box = useRef(null)
  const [place, setPlace] = useState({ left: x, top: y })
  useEffect(() => {
    // Kept on screen: it opens up or to the left when there is no room below or to the right.
    const { width, height } = box.current.getBoundingClientRect()
    setPlace({ left: Math.max(8, Math.min(x, window.innerWidth - width - 8)), top: y + height > window.innerHeight - 8 ? Math.max(8, y - height) : y })
    const items = () => [...box.current.querySelectorAll('[role="menuitem"]:not([disabled])')]
    const away = event => { if (!box.current?.contains(event.target)) onClose() }
    const keys = event => {
      if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); onClose(); return }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      const list = items(), at = list.indexOf(document.activeElement)
      list[(at + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus()
    }
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', keys)
    window.addEventListener('resize', onClose)
    items()[0]?.focus()
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', keys); window.removeEventListener('resize', onClose) }
  }, [x, y, onClose])
  return <div ref={box} className="show-menu__list show-menu__list--at" role="menu" aria-label={label} style={place}
    onClick={event => { if (event.target.closest('[role="menuitem"]')) onClose() }} onContextMenu={event => event.preventDefault()}>{children}</div>
}
