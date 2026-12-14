(function exposeRecentServices(root) {
  'use strict';
  function timestamp(item) {
    const time = Date.parse(item.changedAt || item.updatedAt || '');
    return Number.isFinite(time) ? time : 0;
  }
  function selectLatestService(local, community) {
    const candidates = [
      ...local.map(item => ({ ...item, source: 'local' })),
      ...community.map(item => ({ ...item, id: item.syncId, source: 'community' }))
    ].filter(item => item.id && item.status !== 'archived' && item.planning?.status !== 'archived');
    candidates.sort((a, b) => timestamp(b) - timestamp(a)
      || (a.source === b.source ? String(a.id).localeCompare(String(b.id)) : a.source === 'community' ? -1 : 1));
    return candidates[0] || null;
  }
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  function addDays(date, days) {
    return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  }
  function usable(local, community) {
    return [
      ...local.map(item => ({ ...item, source: 'local' })),
      ...community.map(item => ({ ...item, id: item.syncId, source: 'community' }))
    ].filter(item => item.id && item.status !== 'archived' && item.planning?.status !== 'archived');
  }
  const byEdit = (a, b) => timestamp(b) - timestamp(a)
    || (a.source === b.source ? String(a.id).localeCompare(String(b.id)) : a.source === 'community' ? -1 : 1);
  /**
   * The service to offer first: the one dated today, else the next one within a week, else the
   * one edited last. Among services on the same date, the one edited last (the church's copy first).
   */
  function selectServiceForDate(local, community, today, { aheadDays = 7 } = {}) {
    if (!DATE.test(today || '')) return { service: selectLatestService(local, community), reason: 'latest' };
    const dated = usable(local, community).filter(item => DATE.test(item.serviceDate || ''));
    const todays = dated.filter(item => item.serviceDate === today).sort(byEdit);
    if (todays.length) return { service: todays[0], reason: 'today' };
    const limit = addDays(today, aheadDays);
    const soon = dated.filter(item => item.serviceDate > today && item.serviceDate <= limit)
      .sort((a, b) => a.serviceDate.localeCompare(b.serviceDate) || byEdit(a, b));
    if (soon.length) return { service: soon[0], reason: 'upcoming' };
    return { service: selectLatestService(local, community), reason: 'latest' };
  }
  /** The church's services by date: today's first, then the coming ones, then the earlier ones (latest first). */
  function servicesByDate(community, today) {
    const items = usable([], community);
    const dateOf = item => (DATE.test(item.serviceDate || '') ? item.serviceDate : '');
    const upcoming = items.filter(item => dateOf(item) >= today).sort((a, b) => dateOf(a).localeCompare(dateOf(b)) || byEdit(a, b));
    const earlier = items.filter(item => dateOf(item) < today).sort((a, b) => dateOf(b).localeCompare(dateOf(a)) || byEdit(a, b));
    return [...upcoming, ...earlier];
  }
  async function collectPages(fetchPage, { local = false } = {}) {
    let cursor = null;
    const seen = new Set(), items = [];
    for (let pageNumber = 0; pageNumber < 200; pageNumber += 1) {
      const result = await fetchPage(local ? { offset: cursor || 0, pageSize: 100 } : { cursor, limit: 50 });
      if (result?.success === false) throw new Error(result.error?.message || 'Community could not be reached.');
      const page = result?.data || result;
      if (!Array.isArray(page?.items)) throw new Error('The service list could not be read.');
      items.push(...page.items);
      cursor = local ? page.nextOffset : page.nextCursor;
      if (cursor == null) return items;
      if (seen.has(String(cursor))) throw new Error('The service list repeated a page. Try refreshing.');
      seen.add(String(cursor));
    }
    throw new Error('The service library is too large to suggest a service. Use Load other.');
  }
  const api = { selectLatestService, selectServiceForDate, servicesByDate, collectPages };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SyncShowRecentServices = Object.freeze(api);
})(typeof window === 'undefined' ? globalThis : window);
