import { useState } from 'react'
import { createPortal } from 'react-dom'
import { TEXT_COLORS } from './richText.js'

// The bar over selected words: bold, italic, underline, text color, highlight and clear, as in
// the church workspace. Pressing its buttons keeps the words selected, so several can be applied.
const keep = event => event.preventDefault()

function Button({ label, pressed, onClick, children, className = 'show-format__button', ...rest }) {
  return <button type="button" className={className} aria-label={label} title={label} aria-pressed={pressed}
    onPointerDown={keep} onMouseDown={keep} onClick={onClick} {...rest}>{children}</button>
}

export default function FormatBar({ state }) {
  const [open, setOpen] = useState(null)
  if (!state) return null
  const { rect, apply } = state
  // Above the words, or below them on touch screens (where the phone's own menu sits above) and
  // in the words sheet (where above would cover its Done button).
  const below = window.matchMedia?.('(pointer: coarse)').matches || rect.top < 70 || Boolean(document.querySelector('.show-edit__words'))
  const width = Math.min(window.innerWidth - 16, 420)
  const style = { left: Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8)), width,
    ...(below ? { top: Math.min(rect.bottom + 10, window.innerHeight - 120) } : { bottom: window.innerHeight - rect.top + 10 }) }
  const choose = (key, value) => { apply({ [key]: value }); setOpen(null) }
  const current = open === 'foreground' ? state.color : state.highlight
  return createPortal(<div className="show-format" role="toolbar" aria-label="Format the selected words" style={style}>
    <div className="show-format__row">
      <Button label="Bold" pressed={state.bold} onClick={() => apply('bold')}><b>B</b></Button>
      <Button label="Italic" pressed={state.italic} onClick={() => apply('italic')}><i>I</i></Button>
      <Button label="Underline" pressed={state.underline} onClick={() => apply('underline')}><u>U</u></Button>
      <Button label="Text color" className="show-format__button show-format__button--wide" aria-expanded={open === 'foreground'}
        onClick={() => setOpen(open === 'foreground' ? null : 'foreground')}>Color <span className="show-format__chip" style={{ '--swatch': state.color || state.usual || 'currentColor' }} /></Button>
      <Button label="Highlight" className="show-format__button show-format__button--wide" aria-expanded={open === 'background'}
        onClick={() => setOpen(open === 'background' ? null : 'background')}>Highlight <span className="show-format__chip show-format__chip--highlight" style={{ '--swatch': state.highlight || 'transparent' }} /></Button>
      <Button label="Clear formatting" className="show-format__button show-format__button--wide" onClick={() => apply(null)}>Clear</Button>
    </div>
    {open && <div className="show-format__swatches" role="group" aria-label={open === 'foreground' ? 'Text color' : 'Highlight'}>
      {open === 'foreground'
        ? <Button label="Usual color" pressed={current === ''} className="show-format__swatch show-format__swatch--usual" onClick={() => choose('foreground', undefined)}>A</Button>
        : <Button label="No highlight" pressed={current === ''} className="show-format__swatch show-format__swatch--none" onClick={() => choose('background', undefined)} />}
      {TEXT_COLORS.map(([color, name]) => <Button key={color} label={name} pressed={current === color} className="show-format__swatch"
        style={{ '--swatch': color }} onClick={() => choose(open, color)} />)}
    </div>}
  </div>, document.body)
}
