import { useState } from 'react'
import { desktop } from './desktop.js'
import { screenName } from '../core.js'
import LiveTools from './LiveTools.jsx'

const STATUS = { healthy: 'Showing', cleared: 'Blank', starting: 'Starting…', hidden: 'Hidden', unavailable: 'Not connected' }

/**
 * The desktop's TVs for this service: start them, see what each shows, blank them, hide them or
 * end the show. When fewer TVs are connected than the service uses, choose which screen to leave
 * out; on one TV, choose which language it shows.
 */
export default function ScreensSheet({ screens, onClose }) {
  const plan = screens.plan
  const [leftOut, setLeftOut] = useState(null) // null: as the desktop suggests
  const [singleRoleId, setSingleRoleId] = useState('')
  const running = screens.phase !== 'off'
  const leaving = leftOut ?? plan?.suggestedLeftOut ?? []
  const start = () => screens.start({ leftOutScreenIds: plan?.missingScreens ? leaving : plan?.leftOutScreenIds || [], singleRoleId: singleRoleId || undefined })
    .then(started => { if (started) onClose() })
  const toggle = id => setLeftOut(current => {
    const list = current ?? plan?.suggestedLeftOut ?? []
    return list.includes(id) ? list.filter(other => other !== id) : [...list, id]
  })

  return <div className="show__sheet show-present" role="dialog" aria-label="Screens">
    <div className="show__sheet-head"><strong>Screens</strong><button type="button" className="button" onClick={onClose}>Done</button></div>

    {screens.otherService && <div className="show-present__blocked" role="alert">
      <p>The TVs are showing another service. End it to show this one.</p>
      <div className="editor__actions"><button type="button" className="button" onClick={() => screens.end()}>End that show</button></div>
    </div>}

    {running ? <>
      <ul className="show-screens__list">
        {screens.outputs.map(output => <li key={output.id}><strong>{output.name}</strong><span className="muted">{STATUS[output.status] || output.status}</span></li>)}
      </ul>
      <div className="editor__actions">
        <button type="button" className={`button${screens.blank ? ' button--primary' : ''}`} onClick={() => (screens.blank ? screens.restore() : screens.clear())}>{screens.blank ? 'Show the slide' : 'Blank the screens'}</button>
        {screens.phase === 'hidden' && <button type="button" className="button" onClick={() => screens.restore()}>Show the screens again</button>}
      </div>
      <LiveTools screens={screens} />
      <details className="show-present__elsewhere">
        <summary>Hide or end</summary>
        <p className="muted">Hiding takes the screen windows off the TVs and keeps your place. Ending closes them; start again any time.</p>
        <div className="editor__actions">
          <button type="button" className="button" onClick={() => screens.hide()}>Hide the screens</button>
          <button type="button" className="button" onClick={() => screens.end().then(onClose)}>End the show</button>
        </div>
      </details>
    </> : !screens.otherService && <>
      <p className="muted">Each screen of the service opens full screen on its own TV, as set in Settings → Screens.</p>
      {plan && !plan.ready && plan.issues.length > 0 && <ul className="show-screens__issues" role="alert">
        {plan.issues.map(issue => <li key={issue}>{issue}</li>)}
      </ul>}
      {plan?.missingScreens > 0 && <fieldset className="show-present__screens">
        <legend>Leave out for this service</legend>
        {[...plan.screens, ...plan.leftOutScreenIds].filter((id, at, all) => all.indexOf(id) === at).map(id => <label key={id} className="show-present__screen">
          <input type="checkbox" checked={leaving.includes(id)} onChange={() => toggle(id)} />
          <span><strong>{screenName(id)}</strong></span>
        </label>)}
      </fieldset>}
      {plan?.singleScreen && plan.singleRoles.length > 1 && <label className="field"><span>The one TV shows</span>
        <select value={singleRoleId || plan.singleRoles[0].id} onChange={event => setSingleRoleId(event.target.value)}>
          {plan.singleRoles.map(role => <option key={role.id} value={role.id}>{screenName(role.id) || role.name}</option>)}
        </select></label>}
      <div className="editor__actions">
        <button type="button" className="button button--primary" disabled={Boolean(screens.busy)} onClick={start}>{screens.busy || 'Start the screens'}</button>
        <button type="button" className="button" onClick={() => desktop.identifyDisplays().catch(() => {})}>Show TV numbers</button>
      </div>
    </>}

    {screens.error && <p className="error" role="alert">{screens.error}</p>}
  </div>
}
