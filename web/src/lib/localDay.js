/** A day as YYYY-MM-DD where the person is (toISOString would give tomorrow's date on a US evening). */
export const localDay = (when = new Date()) => `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`
