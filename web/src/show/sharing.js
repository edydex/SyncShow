// Sharing a service or a sermon's slides: who may view, comment on or edit it, the church-wide
// access and its view-only link, and comments with suggested changes. The church server keeps it all.
import { churchApi, findChurch } from '../lib/church.js'

export const ROLES = [['viewer', 'Viewer'], ['commenter', 'Commenter'], ['editor', 'Editor']]
export const ROLE_LABEL = Object.fromEntries(ROLES)
export const ACCESS = [
  ['restricted', 'Only people with access', 'Only the people above and those who plan services can open it.'],
  ['members', 'Church members', 'Anyone signed in to the church can view it.'],
  ['link', 'Anyone with the link', 'Anyone with the link can view it, without signing in. Private notes are left out.'],
]

const path = syncId => `community/service-documents/${encodeURIComponent(syncId)}`
export const readSharing = syncId => churchApi(`${path(syncId)}/sharing`)
export const writeSharing = (syncId, { access, entries, newLink = false }) => churchApi(`${path(syncId)}/sharing`, { method: 'PUT',
  body: { access, entries: entries.map(({ type, id, role }) => ({ type, id, role })), newLink } })
export const readDirectory = () => churchApi('community/service-sharing/directory')
// A church server before sharing has nothing shared yet.
export const sharedWithMe = () => churchApi('community/service-sharing/shared-with-me')
  .catch(reason => { if (reason.status === 404 && /route/i.test(reason.message)) return { items: [], olderServer: true }; throw reason })

export const readComments = syncId => churchApi(`${path(syncId)}/comments`)
export const writeComment = (syncId, comment) => churchApi(`${path(syncId)}/comments`, { method: 'POST', body: comment })
export const settleComment = (syncId, id, status) => churchApi(`${path(syncId)}/comments/${id}`, { method: 'PATCH', body: { status } })
export const removeComment = (syncId, id) => churchApi(`${path(syncId)}/comments/${id}`, { method: 'DELETE' })

/** The libre.show address of a service for people signed in to the church. */
export const viewUrl = syncId => `${location.origin}/${encodeURIComponent(syncId)}/view`

/**
 * A view-only link opened without signing in: the church it names (checked like "Find my church"),
 * the service, and its pictures through the link.
 */
export async function openLink(token, churchAddress) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(String(token || ''))) throw new Error('This link is not complete. Ask for it again.')
  if (!churchAddress) throw new Error('This link doesn’t say which church it is from. Ask for it again.')
  const church = await findChurch(churchAddress)
  const base = `${church.apiBaseUrl}/community/service-sharing/links/${encodeURIComponent(token)}`
  const response = await fetch(base, { credentials: 'omit', cache: 'no-store' })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || 'This link doesn’t open a service any more.')
  return { church: { ...church, name: result.church?.name || church.name }, serviceDocument: result.serviceDocument, access: result.access,
    pictureUrl: assetId => `${base}/assets/${encodeURIComponent(assetId)}` }
}
