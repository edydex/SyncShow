// Where Show's pages live: libre.show is its own app, so services sit at the top of the address
// (libre.show/service-2026-12-13-…, …/edit, …/screen).
export const SHOW_HOME = '/'
export const servicePath = (syncId, part = '') => `/${encodeURIComponent(syncId)}${part ? `/${part}` : ''}`
