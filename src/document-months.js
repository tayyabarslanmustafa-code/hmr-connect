/** Presentation helpers only. The caller scopes records to the current account and folder. */
export const DOCUMENT_TIME_ZONE = 'Australia/Melbourne'

const monthParts = new Intl.DateTimeFormat('en-AU', { timeZone: DOCUMENT_TIME_ZONE, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit' })
const monthLabel = new Intl.DateTimeFormat('en-AU', { timeZone: DOCUMENT_TIME_ZONE, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: 'long' })
const isoInstant = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/i
const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0

function validInstant(value) {
  if (typeof value !== 'string') return null
  const parts = isoInstant.exec(value)
  if (!parts) return null // A timezone is required; browser-local dates are ambiguous.
  const [, year, month, day, hour, minute, second = '00', fraction = '', zone] = parts
  const y = Number(year), m = Number(month), d = Number(day)
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > days[m - 1] || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return null
  // Normalise fractional precision for browsers while retaining the original value.
  const milliseconds = fraction ? `.${fraction.slice(0, 3).padEnd(3, '0')}` : ''
  const timestamp = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}${milliseconds}${zone.toUpperCase()}`)
  if (!Number.isFinite(timestamp)) return null
  return { value, timestamp, subMillisecond: Number(fraction.padEnd(9, '0').slice(3)) }
}

const savedInstant = document => validInstant(document?.finalizedAt) || validInstant(document?.createdAt)
function keyFor(timestamp) {
  const parts = monthParts.formatToParts(timestamp)
  const year = parts.find(part => part.type === 'year').value.padStart(4, '0')
  const month = parts.find(part => part.type === 'month').value
  return `${year}-${month}`
}

/** Returns the original saved timestamp string, falling back to creation, or null. */
export function documentSavedDate(document) {
  return savedInstant(document)?.value ?? null
}

export function documentMonthKey(document) {
  const saved = savedInstant(document)
  return saved ? keyFor(saved.timestamp) : 'undated'
}

/** Each ready record appears in one group. Source arrays and records are untouched. */
export function groupDocumentsByMonth(documents = []) {
  const groups = new Map()
  for (const document of Array.isArray(documents) ? documents : []) {
    if (document?.status !== 'ready') continue
    const saved = savedInstant(document)
    const key = saved ? keyFor(saved.timestamp) : 'undated'
    if (!groups.has(key)) groups.set(key, { key, label: saved ? monthLabel.format(saved.timestamp) : 'Date unavailable', entries: [] })
    groups.get(key).entries.push({ document, timestamp: saved?.timestamp ?? null, subMillisecond: saved?.subMillisecond ?? 0 })
  }
  return [...groups.values()].sort((a, b) => a.key === b.key ? 0 : a.key === 'undated' ? 1 : b.key === 'undated' ? -1 : compareText(b.key, a.key)).map(group => ({
    key: group.key,
    label: group.label,
    documents: group.entries.sort((a, b) => (b.timestamp ?? -Infinity) - (a.timestamp ?? -Infinity) || b.subMillisecond - a.subMillisecond || compareText(String(a.document.id ?? ''), String(b.document.id ?? ''))).map(entry => entry.document),
  }))
}
