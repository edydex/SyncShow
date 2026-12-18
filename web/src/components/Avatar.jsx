import { useState } from 'react'

/** A person's photo, or their initials when there is none (or it fails to load). "?" for nobody. */
export default function Avatar({ name, initials, photoUrl, size = 40, className = '' }) {
  const [broken, setBroken] = useState('')
  const showPhoto = photoUrl && broken !== photoUrl
  return <span className={`avatar ${className}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }} aria-hidden={!name} title={name || undefined}>
    {showPhoto ? <img src={photoUrl} alt="" loading="lazy" onError={() => setBroken(photoUrl)} /> : (initials || '?')}
  </span>
}
