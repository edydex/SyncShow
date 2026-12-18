import { useState } from 'react'
import { failureText } from '../lib/toast.js'
import { removeComment, settleComment, writeComment } from './sharing.js'

const when = value => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}
const STATUS = { resolved: 'Resolved', accepted: 'Put in', declined: 'Declined' }

/**
 * Comments and suggested changes on a service. `current` is the slide on screen ({ itemId, screen,
 * fields }); `role` decides what can be done; `onAccept(comment)` (in the editor) puts a suggestion
 * into the service and says whether it did.
 */
export default function Comments({ syncId, role, comments, onChange, current, onAccept, onPick, slideTitle }) {
  const [scope, setScope] = useState('slide')
  const [text, setText] = useState('')
  const [suggesting, setSuggesting] = useState(null) // { fieldKey: text }
  const [replying, setReplying] = useState(null)
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const editor = role === 'editor'
  const run = async work => {
    setBusy(true); setError('')
    try { const result = await work(); if (result?.comments) onChange(result.comments); return true } catch (reason) { setError(failureText(reason)); return false } finally { setBusy(false) }
  }
  const threads = comments.filter(comment => !comment.parentId)
  const shown = threads.filter(comment => scope === 'all' ? comment.status === 'open' : comment.itemId === current?.itemId)
  const repliesOf = id => comments.filter(comment => comment.parentId === id)
  const openCount = threads.filter(comment => comment.status === 'open').length

  const post = () => run(() => writeComment(syncId, { itemId: current?.itemId || null, screen: current?.screen || null, body: text.trim() }))
    .then(done => { if (done) setText('') })
  const suggest = async () => {
    const changed = (current?.fields || []).filter(field => suggesting[field.key] !== undefined && suggesting[field.key] !== field.value)
    if (!changed.length) { setError('Change some words first.'); return }
    for (const field of changed) {
      const done = await run(() => writeComment(syncId, { itemId: current.itemId, screen: current.screen, body: text.trim(),
        suggestion: { fieldKey: field.key, label: field.label, before: field.value, after: suggesting[field.key] } }))
      if (!done) return
    }
    setSuggesting(null); setText('')
  }
  const settle = (comment, status) => run(() => settleComment(syncId, comment.id, status))
  const accept = async comment => { if (await onAccept(comment)) await settle(comment, 'accepted') }
  const answer = parent => run(() => writeComment(syncId, { parentId: parent.id, itemId: parent.itemId, screen: parent.screen, body: reply.trim() }))
    .then(done => { if (done) { setReply(''); setReplying(null) } })

  return <section className="show-comments" aria-label="Comments">
    <div className="show-comments__head">
      <h2>Comments{openCount ? <span className="show-comments__count">{openCount}</span> : null}</h2>
      <div className="show__screens" role="group" aria-label="Which comments">
        <button type="button" aria-pressed={scope === 'slide'} onClick={() => setScope('slide')}>This slide</button>
        <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>All open</button>
      </div>
    </div>
    {!shown.length && <p className="muted show-comments__empty">{scope === 'all' ? 'No open comments.' : 'No comments on this slide yet.'}</p>}
    <ol className="show-comments__list">
      {shown.map(comment => <li key={comment.id} className="show-comment" data-status={comment.status}>
        <div className="show-comment__by"><strong>{comment.author.name}</strong><span className="muted">{when(comment.createdAt)}</span>
          {comment.status !== 'open' && <span className="show-comment__status">{STATUS[comment.status]}{comment.resolvedBy ? ` by ${comment.resolvedBy}` : ''}</span>}</div>
        {scope === 'all' && onPick && <button type="button" className="show-comment__slide" onClick={() => onPick(comment)}>Go to the slide</button>}
        {comment.suggestion && <div className="show-comment__suggestion">
          <span className="muted">Suggested for {comment.suggestion.label}</span>
          <del>{comment.suggestion.before || '(empty)'}</del>
          <ins>{comment.suggestion.after || '(empty)'}</ins>
        </div>}
        {comment.body && <p className="show-comment__body">{comment.body}</p>}
        {repliesOf(comment.id).map(answerOf => <div key={answerOf.id} className="show-comment__reply">
          <div className="show-comment__by"><strong>{answerOf.author.name}</strong><span className="muted">{when(answerOf.createdAt)}</span></div>
          <p className="show-comment__body">{answerOf.body}</p></div>)}
        <div className="show-comment__actions">
          {editor && comment.suggestion && comment.status === 'open' && onAccept && <button type="button" className="button button--primary" disabled={busy} onClick={() => accept(comment)}>Put it in</button>}
          {editor && comment.suggestion && comment.status === 'open' && <button type="button" className="button" disabled={busy} onClick={() => settle(comment, 'declined')}>Decline</button>}
          {!comment.suggestion && comment.status === 'open' && (editor || comment.author.mine) && <button type="button" className="button" disabled={busy} onClick={() => settle(comment, 'resolved')}>Resolve</button>}
          {comment.status !== 'open' && (editor || comment.author.mine) && !comment.suggestion && <button type="button" className="button" disabled={busy} onClick={() => settle(comment, 'open')}>Reopen</button>}
          {comment.status === 'open' && <button type="button" className="button" disabled={busy} onClick={() => { setReplying(replying === comment.id ? null : comment.id); setReply('') }}>Reply</button>}
          {(editor || comment.author.mine) && <button type="button" className="button show-comment__delete" disabled={busy} aria-label={`Delete ${comment.author.name}’s comment`}
            onClick={() => { if (window.confirm('Delete this comment and its replies?')) run(() => removeComment(syncId, comment.id)) }}>Delete</button>}
        </div>
        {replying === comment.id && <div className="show-comments__write">
          <label className="field"><span className="sr-only">Reply</span><textarea rows={2} value={reply} onChange={event => setReply(event.target.value)} placeholder="Reply" autoFocus /></label>
          <button type="button" className="button button--primary" disabled={busy || !reply.trim()} onClick={() => answer(comment)}>Reply</button>
        </div>}
      </li>)}
    </ol>
    {current?.itemId && scope === 'slide' && (suggesting ? <div className="show-comments__suggest">
      <h3>Suggest a change to “{slideTitle || 'this slide'}”</h3>
      {current.fields.map(field => <label key={field.key} className="field"><span>{field.label}</span>
        <textarea rows={field.multiline ? 4 : 2} value={suggesting[field.key] ?? field.value} onChange={event => setSuggesting(now => ({ ...now, [field.key]: event.target.value }))} /></label>)}
      <label className="field"><span>Why (optional)</span><textarea rows={2} value={text} onChange={event => setText(event.target.value)} /></label>
      <div className="editor__actions"><button type="button" className="button button--primary" disabled={busy} onClick={suggest}>Suggest</button>
        <button type="button" className="button" onClick={() => setSuggesting(null)}>Cancel</button></div>
    </div> : <div className="show-comments__write">
      <label className="field"><span className="sr-only">Comment on this slide</span><textarea rows={2} value={text} onChange={event => setText(event.target.value)} placeholder="Comment on this slide" /></label>
      <div className="editor__actions"><button type="button" className="button button--primary" disabled={busy || !text.trim()} onClick={post}>Comment</button>
        {current.fields?.length > 0 && <button type="button" className="button" onClick={() => setSuggesting({})}>Suggest a change</button>}</div>
    </div>)}
    {error && <p className="error" role="alert">{error}</p>}
  </section>
}
