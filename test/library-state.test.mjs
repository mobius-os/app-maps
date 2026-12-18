import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const app = readFileSync(new URL('../index.jsx', import.meta.url), 'utf8')

test('a failed library load offers a retry instead of the empty library', () => {
  const failed = app.indexOf("if (status === 'error' && !maps.length)")
  const empty = app.indexOf('if (!maps.length)')
  assert.ok(failed > 0 && failed < empty, 'the failure branch must precede the empty state')
  assert.match(app.slice(failed, empty), /<LoadError onRetry=\{retryLoad\} \/>/)
  assert.match(app, /useEffect\(\(\) => subscribeToMapLibrary\([\s\S]*?\}\), \[loadAttempt\]\)/)
  assert.match(app, /const retryLoad = useCallback\(\(\) => \{\s*setStatus\('loading'\)\s*setLoadAttempt/)
})
