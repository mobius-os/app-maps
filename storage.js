import { normalizeMapRecord } from './domain.js'

// Bounds this subscription's outstanding storage.get() calls. On a warm cache
// each get() answers from the mirror and leaves its own background revalidation
// to the host, so this limits the app's read fan-out, not server requests.
const MAX_READS = 4

function newestFirst(a, b) {
  return (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0)
}

export function subscribeToMapLibrary({ onMaps, onError }) {
  const storage = window.mobius.storage
  let disposed = false
  let current = null
  let readers = 0
  let emissions = 0
  let settled = false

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

  // The subscription's first emission can be the host's own startup read,
  // which resolves null when an uncached fetch fails. Treat that as unknown and
  // let the explicit startup read settle it. Any other emission is the same
  // startup state or a later update, so the startup read must not replace it.
  // Maps' helper only ever writes the index, so a null first emission is not
  // a live removal.
  const unsubscribe = storage.subscribe('maps/index.json', index => {
    if (++emissions === 1 && index == null) return
    settled = true
    publishIndex(index)
  })
  storage.get('maps/index.json').then(
    index => { if (!settled) publishIndex(index) },
    error => { if (!disposed && !settled) onError(error) },
  )

  return () => {
    disposed = true
    current = null
    unsubscribe?.()
  }
}
