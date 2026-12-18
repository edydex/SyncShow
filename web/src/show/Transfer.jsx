import { useEffect, useRef, useState } from 'react'
import { failureText } from '../lib/toast.js'
import { EXPORTS, exportService, importService } from './transfer.js'
import { LIBRESHOW_EXTENSIONS } from './exchange.js'

/**
 * Exporting and importing with a panel that says how far it is. `exportIt(syncId, kind)` and
 * `importIt(file)` start one; `panel` shows it.
 */
export function useTransfer({ onImported } = {}) {
  const [state, setState] = useState(null) // { title, step, done, total, error, result }
  const stopper = useRef(null)
  const run = async (title, work) => {
    const controller = new AbortController()
    stopper.current = controller
    setState({ title, step: '', done: 0, total: 0 })
    try {
      const result = await work({ signal: controller.signal, onProgress: progress => { if (!controller.signal.aborted) setState(current => current && { ...current, ...progress }) } })
      if (controller.signal.aborted) return
      setState(current => current && { ...current, result, step: '' })
      return result
    } catch (reason) {
      if (reason?.name === 'AbortError' || controller.signal.aborted) { setState(null); return }
      setState(current => current && { ...current, error: failureText(reason), step: '' })
    }
  }
  // `syncId` may be a function that finds it (a sermon's slides are made on first opening).
  const exportIt = (syncId, kind, label) => run(`Exporting ${label || 'the service'}`, async options => {
    const id = typeof syncId === 'function' ? await syncId() : syncId
    return { saved: await exportService(id, kind, options) }
  })
  const importIt = file => run('Importing a service', async options => {
    const syncId = await importService(file, options)
    onImported?.(syncId)
    return { imported: syncId }
  })
  const close = () => { stopper.current?.abort(); setState(null) }
  const panel = state && <TransferPanel state={state} onClose={close} />
  return { exportIt, importIt, panel, busy: Boolean(state && !state.error && !state.result) }
}

function TransferPanel({ state, onClose }) {
  const box = useRef(null)
  const finished = Boolean(state.error || state.result)
  useEffect(() => { box.current?.querySelector('button')?.focus() }, [finished])
  useEffect(() => {
    const keys = event => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', keys)
    return () => document.removeEventListener('keydown', keys)
  }, [onClose])
  const share = state.total > 0 ? Math.min(1, state.done / state.total) : null
  return <div className="show-transfer" role="dialog" aria-modal="true" aria-labelledby="show-transfer-title">
    <div className="show-transfer__box" ref={box}>
      <h2 id="show-transfer-title">{state.title}</h2>
      {state.error ? <p className="error" role="alert">{state.error}</p>
        : state.result?.saved ? <p role="status">Saved as <strong>{state.result.saved}</strong> in your downloads.</p>
        : state.result?.imported ? <p role="status">Imported. Opening it…</p>
        : <>
          <p className="muted" role="status">{state.step || 'Working…'}</p>
          <div className="show-transfer__bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share === null ? undefined : Math.round(share * 100)}>
            <span style={share === null ? undefined : { width: `${share * 100}%` }} data-unknown={share === null || undefined} /></div>
        </>}
      <div className="editor__actions"><button type="button" className="button" onClick={onClose}>{finished ? 'Close' : 'Stop'}</button></div>
    </div>
  </div>
}

/** The Export choices, for a "⋯" menu. */
export function ExportItems({ onPick }) {
  return <>
    <p className="show-menu__label">Export</p>
    {EXPORTS.map(choice => <button key={choice.kind} type="button" role="menuitem" title={choice.note} onClick={() => onPick(choice.kind, choice.label)}>{choice.label}</button>)}
  </>
}

/** "Import": choose a .libreshow file. */
export function ImportButton({ onFile, disabled }) {
  const input = useRef(null)
  return <>
    <button type="button" className="button" disabled={disabled} onClick={() => input.current?.click()}>Import</button>
    <input ref={input} type="file" hidden accept={[...LIBRESHOW_EXTENSIONS, 'application/zip'].join(',')}
      onChange={event => { const [file] = event.target.files; event.target.value = ''; if (file) onFile(file) }} />
  </>
}
