/** A tab's heading with its "New …" button at the top right, and a line about the tab under it. */
export default function PageHead({ title, action, children }) {
  return <div className="show-head">
    <div className="show-head__row"><h1>{title}</h1>{action}</div>
    {children && <p className="muted show-head__lead">{children}</p>}
  </div>
}
