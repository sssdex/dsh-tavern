import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as plugin from '../index.js'

function ev(seq, type, data, time = 1700000000000 + seq) { return { seq, type, data, time } }

function makeHarness(temp) {
  const routes = new Map()
  const effects = []
  const requests = []
  const prompts = []
  const newest = [
    ev(6, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    ev(7, 'turn/start', { turn: 2 }),
    ev(8, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '第二句要求' }] }),
    ev(9, 'assistant/message', { turn: 2, step: 1, stream: [{ type: 'text-chunks', texts: ['第二轮的拒绝回复'] }] }),
    ev(10, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ]
  const older = [
    ev(0, 'session', { id: 'session-demo' }), ev(1, 'model/selection', { provider: 'p', model: 'm' }),
    ev(2, 'turn/start', { turn: 1 }),
    ev(3, 'user/message', { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '注入' }] }),
    ev(4, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '第一句要求' }] }),
    ev(5, 'assistant/message', { turn: 1, step: 1, stream: [{ type: 'text-chunks', texts: ['第一轮正常回复'] }] }),
  ]
  const services = {
    sessionController: {
      async events(req, signal) {
        assert.equal(signal instanceof AbortSignal, true)
        requests.push(req)
        if (req.beforeSeq === undefined) return { cursor: 10, records: newest.map(event => ({ type: 'event', event })), hasMore: true }
        assert.equal(req.beforeSeq, 6)
        return { cursor: 10, records: older.map(event => ({ type: 'event', event })), hasMore: false }
      },
      async prompt(req, signal) { prompts.push(req); return { accepted: true } },
    },
    llm: { async resolveModelInfo() { return { reasoning: { efforts: ['off'] } } } },
  }
  const ctx = {
    logger() { return { info() {}, warn() {} } },
    effect(fn) { const d = fn(); effects.push(typeof d === 'function' ? d : () => {}); return () => {} },
    on() { return () => {} },
    get(key) { return services[key] },
    inject() {},
    connection: { fetch: { register(def) { routes.set(def.path, def); return () => routes.delete(def.path) } } },
  }
  plugin.apply(ctx, { stateFile: join(temp, 'state', 'state.json'), cardsRoot: join(temp, 'cards'), incomingDir: join(temp, 'incoming'), backupsRoot: join(temp, 'backups'), imageRoots: [join(temp, 'no-images')], handoff: { enabled: false } })
  async function callJson(route, options = {}) {
    const def = routes.get('/api/tavern' + route.split('?')[0])
    assert.ok(def, 'route registered: ' + route)
    const init = { method: options.method || (options.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json' } }
    if (options.body !== undefined) init.body = JSON.stringify(options.body)
    const response = await def.fetch(new Request('http://localhost/api/tavern' + route, init))
    return { status: response.status, body: await response.json() }
  }
  return { callJson, requests, prompts, dispose() { for (const d of effects.reverse()) { try { d() } catch {} } } }
}

test('Host 回退检查点：分页读取完整历史并返回可选截点与首句草稿', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-rewind-host-'))
  const h = makeHarness(temp)
  try {
    const res = await h.callJson('/session/checkpoints?id=session-demo')
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.equal(res.body.sessionId, 'session-demo')
    assert.equal(h.requests.length, 2)
    assert.equal(h.requests[0].address.kind, 'session')
    assert.equal(h.requests[0].address.sessionId, 'session-demo')
    assert.equal(h.requests[1].beforeSeq, 6)
    assert.equal(res.body.startSeq, 1)
    assert.equal(res.body.firstUserText, '第一句要求')
    assert.equal(res.body.checkpoints.length, 2)
    assert.equal(res.body.checkpoints[0].turn, 1)
    assert.equal(res.body.checkpoints[0].seq, 6)
    assert.equal(res.body.checkpoints[0].assistantPreview, '第一轮正常回复')
    assert.equal(res.body.checkpoints[0].nextUserText, '第二句要求')
    assert.equal(res.body.checkpoints[1].turn, 2)
    assert.equal(res.body.checkpoints[1].seq, 10)

    const bad = await h.callJson('/session/checkpoints?id=bad%20id')
    assert.equal(bad.status, 400)
    assert.equal(bad.body.error.code, 'tavern/bad-session')
  } finally { h.dispose(); await rm(temp, { recursive: true, force: true }) }
})

test('Host 回退后重发：向指定子会话提交文本 prompt，空消息拒绝', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-rewind-send-'))
  const h = makeHarness(temp)
  try {
    const res = await h.callJson('/session/send', { body: { id: 'session-child', text: '  换个说法重新来  ' } })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.equal(res.body.accepted, true)
    assert.equal(h.prompts.length, 1)
    assert.equal(h.prompts[0].sessionId, 'session-child')
    assert.equal(h.prompts[0].mode, 'queue')
    assert.deepEqual(h.prompts[0].content, [{ type: 'text', text: '换个说法重新来' }])
    assert.equal(typeof h.prompts[0].requestId, 'string')

    const empty = await h.callJson('/session/send', { body: { id: 'session-child', text: '   ' } })
    assert.equal(empty.status, 400)
    assert.equal(empty.body.error.code, 'tavern/empty-prompt')
    assert.equal(h.prompts.length, 1)
  } finally { h.dispose(); await rm(temp, { recursive: true, force: true }) }
})
