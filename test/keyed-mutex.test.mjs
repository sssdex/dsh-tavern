import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createKeyedMutex } from '../lib/keyed-mutex.mjs'

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const tick = () => new Promise(resolve => setImmediate(resolve))

test('keyed mutex：同一 key 严格 FIFO 串行，不重叠；全部完成后释放队列', async () => {
  const mutex = createKeyedMutex()
  const events = []
  const gates = [deferred(), deferred(), deferred()]
  const tasks = [0, 1, 2].map(index => mutex.run('session:a', async () => {
    events.push('start' + index)
    await gates[index].promise
    events.push('end' + index)
    return index
  }))
  await tick()
  assert.deepEqual(events, ['start0'], '只有第一个任务进入临界区')
  assert.equal(mutex.isBusy('session:a'), true)
  assert.equal(mutex.size(), 1)
  gates[0].resolve()
  await tick()
  assert.deepEqual(events, ['start0', 'end0', 'start1'])
  gates[1].resolve()
  await tick()
  assert.deepEqual(events, ['start0', 'end0', 'start1', 'end1', 'start2'])
  gates[2].resolve()
  assert.deepEqual(await Promise.all(tasks), [0, 1, 2])
  assert.equal(mutex.isBusy('session:a'), false)
  assert.equal(mutex.size(), 0)
})

test('keyed mutex：不同 key 互不阻塞（非全局锁）', async () => {
  const mutex = createKeyedMutex()
  const gate = deferred()
  const events = []
  const slow = mutex.run('operation:op-1', async () => { events.push('op-start'); await gate.promise; events.push('op-end'); return 'op' })
  const fast = mutex.run('operation:op-2', async () => { events.push('other-run'); return 'other' })
  assert.equal(await fast, 'other')
  assert.deepEqual(events, ['op-start', 'other-run'], 'op-1 未放行时 op-2 已经完成')
  assert.equal(mutex.isBusy('operation:op-1'), true)
  assert.equal(mutex.isBusy('operation:op-2'), false)
  gate.resolve()
  assert.equal(await slow, 'op')
  assert.deepEqual(events, ['op-start', 'other-run', 'op-end'])
  assert.equal(mutex.size(), 0)
})

test('keyed mutex：任务拒绝或同步抛错只释放当前 key，不阻塞后续排队任务', async () => {
  const mutex = createKeyedMutex()
  const events = []
  const first = mutex.run('k', async () => { events.push('first'); await Promise.resolve(); throw new Error('async boom') })
  const second = mutex.run('k', async () => { events.push('second'); return 42 })
  await assert.rejects(first, /async boom/)
  assert.equal(await second, 42)
  assert.deepEqual(events, ['first', 'second'])
  await assert.rejects(mutex.run('k', () => { throw new Error('sync boom') }), /sync boom/)
  assert.equal(await mutex.run('k', () => 'still works'), 'still works')
  await assert.rejects(mutex.run('k', null), TypeError)
  assert.equal(mutex.size(), 0)
  assert.equal(mutex.isBusy('k'), false)
})
