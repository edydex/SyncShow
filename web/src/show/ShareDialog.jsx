import { useEffect, useMemo, useRef, useState } from 'react'
import { initialsOf, useProfile } from '../lib/profile.js'
import { failureText } from '../lib/toast.js'
import { ACCESS, ROLES, ROLE_LABEL, readDirectory, readSharing, viewUrl, writeSharing } from './sharing.js'

const TeamIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3" /><circle cx="17" cy="9" r="2.5" /><path d="M3 19c0-3 3-5 6-5s6 2 6 5M15 14c3 0 6 1.5 6 4.5" /></svg>
const AccessIcon = ({ access }) => <svg viewBox="0 0 24 24" aria-hidden="true">{access === 'restricted'
  ? <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>
  : access === 'members' ? <path d="M4 20V10l8-6 8 6v10M10 20v-6h4v6" />
  : <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18" /></>}</svg>
const LinkIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1" /></svg>

/**
 * Share a service (or a sermon's slides) as documents are shared: people and teams as viewers,
 * commenters or editors, and who else may view it. Each change is saved at once.
 */
export default function ShareDialog({ syncId, title, planner, onClose }) {
  const { profile } = useProfile()
  const [sharing, setSharing] = useState(null)
  const [directory, setDirectory] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [role, setRole] = useState('viewer')
  const [copied, setCopied] = useState(false)
  const box = useRef(null)
  useEffect(() => {
    Promise.all([readSharing(syncId), readDirectory()]).then(([found, people]) => { setSharing(found); setDirectory(people) },
      reason => setError(reason.status === 404 && /route/i.test(reason.message) ? 'Sharing needs the church server’s next update.' : failureText(reason)))
  }, [syncId])
  useEffect(() => {
    const keys = event => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', keys)
    box.current?.querySelector('input, button')?.focus()
    return () => document.removeEventListener('keydown', keys)
  }, [onClose])

  const save = async (next, newLink = false) => {
    setSaving(true); setError(''); setCopied(false)
    try { setSharing(await writeSharing(syncId, { ...next, newLink })) } catch (reason) { setError(failureText(reason)) } finally { setSaving(false) }
  }
  const choices = useMemo(() => {
    if (!directory || !sharing || !query.trim()) return []
    const words = query.trim().toLowerCase()
    const taken = new Set(sharing.entries.map(entry => `${entry.type}:${entry.id}`))
    return [...directory.teams.map(team => ({ ...team, type: 'team' })), ...directory.people.map(person => ({ ...person, type: 'person' }))]
      .filter(choice => !taken.has(`${choice.type}:${choice.id}`) && choice.name.toLowerCase().includes(words)).slice(0, 6)
  }, [directory, sharing, query])
  const add = choice => { setQuery(''); save({ ...sharing, entries: [...sharing.entries, { type: choice.type, id: choice.id, role }] }) }
  const changeRole = (entry, next) => save({ ...sharing, entries: next === 'remove'
    ? sharing.entries.filter(other => other !== entry) : sharing.entries.map(other => other === entry ? { ...other, role: next } : other) })
  const copy = async () => {
    const link = sharing?.access === 'link' ? sharing.link : viewUrl(syncId)
    try { await navigator.clipboard.writeText(link); setCopied(true) } catch { window.prompt('Copy this link:', link) }
  }
  const access = ACCESS.find(([value]) => value === sharing?.access) || ACCESS[0]

  return <div className="show-share" role="dialog" aria-modal="true" aria-labelledby="show-share-title" onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="show-share__box" ref={box}>
      <div className="show-share__head">
        <h2 id="show-share-title">Share “{title || 'this service'}”</h2>
        <button type="button" className="button show-share__close" aria-label="Close" onClick={onClose}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
      </div>
      {!sharing ? <p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>{error || 'Loading…'}</p> : <>
        <section className="show-share__section" aria-labelledby="show-share-people">
          <h3 id="show-share-people">People with access</h3>
          <div className="show-share__add">
            <label className="show-share__find"><span className="sr-only">Add people or teams</span>
              <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Add people or teams" autoComplete="off" /></label>
            <label><span className="sr-only">Their access</span><select value={role} onChange={event => setRole(event.target.value)}>
              {ROLES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          </div>
          {choices.length > 0 && <ul className="show-share__choices" aria-label="Matching people and teams">
            {choices.map(choice => <li key={`${choice.type}:${choice.id}`}><button type="button" disabled={saving} onClick={() => add(choice)}>
              <span className="show-share__avatar">{choice.type === 'team' ? <TeamIcon /> : initialsOf(choice.name)}</span>
              <span className="show-share__who"><span>{choice.name}</span>{choice.type === 'team' && <small>Team · {choice.size} {choice.size === 1 ? 'person' : 'people'}</small>}</span>
              <span className="muted">Add as {ROLE_LABEL[role]}</span></button></li>)}
          </ul>}
          {query.trim() && directory && !choices.length && <p className="muted show-share__none">Nobody in the directory by that name.</p>}
          <ul className="show-share__people">
            {planner && <li><span className="show-share__avatar">{initialsOf(profile?.name)}</span>
              <span className="show-share__who"><span>{profile?.name || 'You'} (you)</span></span><span className="muted">Editor</span></li>}
            {sharing.entries.map(entry => <li key={`${entry.type}:${entry.id}`}>
              <span className="show-share__avatar">{entry.type === 'team' ? <TeamIcon /> : initialsOf(entry.name)}</span>
              <span className="show-share__who"><span>{entry.name}</span>{entry.type === 'team' && <small>Team · {entry.size} {entry.size === 1 ? 'person' : 'people'}</small>}</span>
              <label><span className="sr-only">{entry.name}’s access</span><select value={entry.role} disabled={saving} onChange={event => changeRole(entry, event.target.value)}>
                {ROLES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="remove">Remove</option></select></label>
            </li>)}
          </ul>
          <p className="muted show-share__small">Everyone with “Service slides” can always edit.</p>
        </section>
        <section className="show-share__section" aria-labelledby="show-share-general">
          <h3 id="show-share-general">General access</h3>
          <div className="show-share__general">
            <span className="show-share__avatar" data-open={sharing.access !== 'restricted' || undefined}><AccessIcon access={sharing.access} /></span>
            <div className="show-share__who">
              <label><span className="sr-only">Who else can open it</span><select className="show-share__access" value={sharing.access} disabled={saving}
                onChange={event => save({ ...sharing, access: event.target.value })}>
                {ACCESS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <small>{access[2]}</small>
              {sharing.access === 'link' && <button type="button" className="show-share__relink" disabled={saving} onClick={() => save(sharing, true)}>Make a new link (this one stops working)</button>}
            </div>
            <span className="muted">Viewer</span>
          </div>
        </section>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="show-share__foot">
          <button type="button" className="button" onClick={copy}><LinkIcon />{copied ? 'Link copied' : 'Copy link'}</button>
          <button type="button" className="button button--primary" onClick={onClose}>Done</button>
        </div>
      </>}
    </div>
  </div>
}
