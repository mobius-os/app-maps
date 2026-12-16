import { normalizeMapRecord } from './domain.js'

const MAX_READS = 4

function newestFirst(a, b) {
  return (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0)
}

export function subscribeToMapLibrary({ onMaps, onError }) {
  const storage = window.mobius.storage
  let disposed = false
  let current = null
  let readers = 0

  // Share the read limit across refreshes. When an index is replaced, each
  // reader finishes its in-flight request and picks up the newest index.
  async function readRecords() {
    readers++
    try {
      while (current && current.next < current.ids.length) {
        const job = current
        const slot = job.next++
        try {
          const value = await storage.get(`maps/${job.ids[slot]}.json`)
          job.records[slot] = normalizeMapRecord(value)
        } catch {
          // A single unavailable map must not hide the rest of the library.
        }
        job.remaining--
        if (job === current && !job.remaining) {
          onMaps(job.records.filter(Boolean).sort(newestFirst))
        }
      }
    } finally {
      readers--
    }
  }

  function publishIndex(index) {
    if (disposed) return
    const ids = Array.isArray(index?.ids) ? index.ids : []
    current = { ids, next: 0, remaining: ids.length, records: [] }
    if (!ids.length) return onMaps([])
    while (readers < MAX_READS && current.next < ids.length) readRecords().catch(onError)
  }

  const unsubscribe = storage.subscribe('maps/index.json', publishIndex)
  // The explicit boot read is a fallback, never newer than a live emission.
  storage.get('maps/index.json').then(
    index => { if (!current) publishIndex(index) },
    error => { if (!disposed && !current) onError(error) },
  )

  return () => {
    disposed = true
    current = null
    unsubscribe?.()
  }
}
