import { useEffect, useRef, useState } from 'react'
import { MAX_CATEGORY_LENGTH, SONG_CATEGORIES, categoryNames } from './library.js'

/** A song's categories as a drop-down in the songs table: tick the church's own, or add one. */
export default function CategoryMenu({ value, known, title, changed, disabled, onChange }) {
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState('')
  const box = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const away = event => { if (!box.current?.contains(event.target)) setOpen(false) }
    const keys = event => { if (event.key === 'Escape') { setOpen(false); box.current?.querySelector('.show-songs__pick')?.focus() } }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', keys)
    box.current?.querySelector('.show-songs__choices input')?.focus()
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', keys) }
  }, [open])
  const names = categoryNames([...SONG_CATEGORIES, ...known, ...value])
  const toggle = name => onChange(value.includes(name) ? value.filter(other => other !== name) : [...value, name])
  const add = () => {
    const [name] = categoryNames([adding])
    if (!name) return
    const existing = names.find(other => other.toLowerCase() === name.toLowerCase()) || name
    if (!value.includes(existing)) onChange([...value, existing])
    setAdding('')
  }
  const label = `Category of ${title || 'this song'}`
  return <div className="show-songs__menu" ref={box}>
    <button type="button" className="show-songs__pick" data-changed={changed || undefined} aria-haspopup="true" aria-expanded={open} aria-label={label} disabled={disabled} onClick={() => setOpen(!open)}>
      <span className={value.length ? '' : 'muted'}>{value.join(', ') || 'None'}</span>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {open && !disabled && <div className="show-songs__choices" role="group" aria-label={label}>
      {names.map(name => <label key={name}><input type="checkbox" checked={value.includes(name)} onChange={() => toggle(name)} /> {name}</label>)}
      <div className="show-songs__new">
        <input aria-label="New category" placeholder="New category" maxLength={MAX_CATEGORY_LENGTH} value={adding} onChange={event => setAdding(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); add() } }} />
        <button type="button" className="button" disabled={!adding.trim()} onClick={add}>Add</button>
      </div>
    </div>}
  </div>
}
