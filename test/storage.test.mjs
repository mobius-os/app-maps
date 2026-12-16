import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { subscribeToMapLibrary } from '../storage.js'

function library(t, read) {
  const boot = Promise.withResolvers()
  const snapshots = []
  const errors = []
  const previous = globalThis.window
  let publish
  const storage = {
    subscribe(path, callback) {
      publish = callback
      return () => { publish = null }
    },
    get(path) {
      if (path === 'maps/index.json') return boot.promise
      return read(path.slice(5, -5))
    },
  }
  globalThis.window = { mobius: { storage } }
  const stop = subscribeToMapLibrary({
    onMaps: maps => snapshots.push(maps.map(m => m.id)),
    onError: error => errors.push(error),
  })
  t.after(() => {
    if (publish) stop()
    if (previous === undefined) delete globalThis.window
    else globalThis.window = previous
  })
  return { boot, publish, snapshots, errors, stop }
}

function record(id) {
  return {
    id, title: id, origin: {}, center: {},
    places: [{ id, name: id, lat: 0, lon: 0 }],
  }
}

test('an older startup snapshot cannot undo a live library update', async t => {
  const lib = library(t, async id => record(id))
  lib.publish({ ids: ['new'] })
  await tick()
  lib.boot.resolve({ ids: ['old'] })
  await tick()
  assert.deepEqual(lib.snapshots, [['new']])
})

test('a failed first subscription read does not hide the startup read', async t => {
  const lib = library(t, async id => record(id))
  lib.publish(null)
  await tick()
  lib.boot.resolve({ ids: ['saved'] })
  await tick()
  assert.deepEqual(lib.snapshots, [['saved']])
})

test('a live clear is not undone by stale startup data', async t => {
  const lib = library(t, async id => record(id))
  lib.publish({ ids: ['old'] })
  await tick()
  lib.publish({ ids: [] })
  lib.boot.resolve({ ids: ['old'] })
  await tick()
  assert.deepEqual(lib.snapshots, [['old'], []])
})

test('a live removal after startup is not undone by stale startup data', async t => {
  const lib = library(t, async id => record(id))
  lib.publish({ ids: ['old'] })
  await tick()
  lib.publish(null)
  lib.boot.resolve({ ids: ['old'] })
  await tick()
  assert.deepEqual(lib.snapshots, [['old'], []])
})

test('a late startup error is ignored after disposal', async t => {
  const lib = library(t, async id => record(id))
  lib.stop()
  lib.boot.reject(new Error('offline'))
  await tick()
  assert.deepEqual(lib.errors, [])
})

test('rapid replacements bound outstanding storage reads and abandon obsolete work', async t => {
  let active = 0
  let peak = 0
  const reads = []
  const gate = Promise.withResolvers()
  const lib = library(t, async id => {
    reads.push(id)
    peak = Math.max(peak, ++active)
    await gate.promise
    active--
    if (id === 'missing') throw new Error('gone')
    return { ...record(id), created_at: id === 'latest' ? '2026-03-02' : '2026-03-01' }
  })
  const ids = Array.from({ length: 60 }, (_, i) => String(i))
  lib.boot.resolve({ ids })
  await tick()
  lib.publish({ ids })
  lib.publish({ ids: ['older', 'missing', 'latest'] })
  gate.resolve()
  await tick()
  assert.deepEqual(lib.snapshots, [['latest', 'older']])
  assert.ok(peak <= 4, 'peak simultaneous reads: ' + peak)
  assert.ok(reads.length <= 7, 'unnecessary reads: ' + reads.length)
})

test('an active startup failure is reported and the subscription can recover', async t => {
  const lib = library(t, async id => record(id))
  const failure = new Error('offline')
  lib.boot.reject(failure)
  await tick()
  assert.deepEqual(lib.errors, [failure])
  lib.publish({ ids: ['ok'] })
  await tick()
  assert.deepEqual(lib.snapshots, [['ok']])
})

test('reading multiple batches keeps equal-date entries in index order', async t => {
  const lib = library(t, async id => record(id))
  const ids = Array.from({ length: 19 }, (_, i) => String(i))
  lib.boot.resolve({ ids })
  await tick()
  assert.deepEqual(lib.snapshots, [ids])
  lib.publish({ ids: [] })
  assert.deepEqual(lib.snapshots.at(-1), [])
})
