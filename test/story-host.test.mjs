import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as plugin from '../index.js'
import * as ops from '../lib/message-ops.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const samplePath = join(root, 'test', 'fixtures', 'sample-card.json')
const clone = (v) => JSON.parse(JSON.stringify(v))

function ev(seq, type, data) { return { seq, type, data } }
function parentEvents() {
  return [
    ev(0, 'session/header', { id: 'parent-1', agentPreset: 'tavern-play' }),
    ev(1, 'turn/start', { turn: 1 }),
    ev(2, 'user/message', { id: 'u1', role: 'user', turn: 1, source: { kind: 'user' }, content: [{ type: 'text', text: '我想知道灯塔的秘密' }] }),
    ev(3, 'assistant/message', { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '第一答：灯塔守望者在暴风雨夜听见钟声。' }] } }),
    ev(4, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    ev(5, 'turn/start', { turn: 2 }),
    ev(6, 'user/message', { id: 'u2', role: 'user', turn: 2, source: { kind: 'user' }, content: [{ type: 'text', text: '那你去过小镇吗' }] }),
    ev(7, 'assistant/message', { turn: 2, step: 1, message: { id: 'a2', role: 'assistant', content: [{ type: 'text', text: '第二答：小镇只有一条主街，尽头是灯塔。' }] } }),
    ev(8, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ]
}

function makeHarness(temp) {
  const routes = new Map()
  const effects = []
  const contextDefs = []
  const listeners = new Map()
  const logs = []
  const services = {
    llm: { stream() { return (async function* () {})() } },
    workspaceRegistry: { list: () => [] },
    agentPresets: { list: async () => [{ id: 'tavern-play', name: '酒馆·扮演' }], composedPreset: (agentCtx) => agentCtx?.__preset },
    sessionController: {
      __sessions: new Map(), __forkCalls: [], __promptCalls: [], __cancelCalls: [], failFork: false, failPromptOnce: new Set(), failCancel: new Set(), nextChild: 1,
      async fork(request) {
        this.__forkCalls.push(clone(request))
        if (this.failFork) throw new Error('fake fork unavailable')
        const source = this.__sessions.get(request.sessionId)
        if (!source) throw Object.assign(new Error('session not found'), { code: 'session/not-found' })
        if (request.atSeq !== undefined && !source.some(e => e.seq === request.atSeq)) throw Object.assign(new Error('exact fork boundary unavailable'), { code: 'session/fork-unavailable' })
        const id = 'child-' + (this.nextChild++)
        const copied = source.filter(e => request.atSeq === undefined || e.seq <= request.atSeq).map(clone)
        // 模拟真实 DSH fork：复制前缀后追加继承标记；切在开放用户回合内时先补 turn/end forked。
        let nextSeq = (copied.length > 0 ? copied[copied.length - 1].seq : -1) + 1
        const tail = copied[copied.length - 1]
        if (tail && tail.type === 'user/message' && tail.data && tail.data.source && tail.data.source.kind === 'user') {
          copied.push(ev(nextSeq++, 'turn/end', { turn: Number.isInteger(tail.data.turn) ? tail.data.turn : null, reason: { kind: 'forked' } }))
        }
        copied.push(ev(nextSeq++, 'session/end-seed', { inherited: true }))
        this.__sessions.set(id, copied)
        return { sessionId: id }
      },
      async prompt(request, signal) {
        this.__promptCalls.push(clone(request))
        if (this.failPromptOnce.has(request.sessionId)) { this.failPromptOnce.delete(request.sessionId); throw new Error('fake prompt rejected') }
        if (!this.__sessions.has(request.sessionId)) throw Error('session not found')
        if (!Array.isArray(request.content) || request.content.length === 0) throw Error('empty prompt')
        return { accepted: true }
      },
      cancel(request) {
        this.__cancelCalls.push(clone(request))
        if (this.failCancel.has(request.sessionId)) throw new Error('fake cancel unavailable')
        if (!this.__sessions.has(request.sessionId)) throw Error('session not found')
        return { accepted: true }
      },
      async events(request) {
        const sid = request.address.sessionId
        const list = this.__sessions.get(sid) ?? []
        return { records: list.map(event => ({ type: 'event', event: clone(event) })), hasMore: false }
      },
    },
  }
  const ctx = {
    logger() { const push = (level) => (message) => logs.push(level + ': ' + message); return { info: push('info'), warn: push('warn'), error: push('error') } },
    effect(fn) { const d = fn(); if (typeof d === 'function') effects.push(d); return () => {} },
    on(event, fn, options) { if (!listeners.has(event)) listeners.set(event, []); const entry = { fn, options: options || {} }; if (options && options.prepend) listeners.get(event).unshift(entry); else listeners.get(event).push(entry); return () => {} },
    get(key) { return services[key] },
    inject(deps, cb) {
      if (deps.includes('systemPrompt')) {
        const sp = { context(def) { contextDefs.push(def); return () => {} } }
        cb({ systemPrompt: sp, get(key) { return key === 'systemPrompt' ? sp : services[key] }, effect(fn) { const d = fn(); if (typeof d === 'function') effects.push(d); return () => {} } })
      }
      if (deps.includes('sessionController')) cb({ get: key => services[key], effect(fn) { const d = fn(); if (typeof d === 'function') effects.push(d); return () => {} } })
    },
    connection: { fetch: { register(def) { routes.set(def.path, def); return () => routes.delete(def.path) } } },
  }
  plugin.apply(ctx, { stateFile: join(temp, 'state', 'state.json'), cardsRoot: join(temp, 'cards'), incomingDir: join(temp, 'incoming'), backupsRoot: join(temp, 'backups'), imageRoots: [join(temp, 'no-images')], handoff: { enabled: false } })
  async function call(route, request) {
    const def = routes.get('/api/tavern' + route.split('?')[0])
    assert.ok(def, 'route registered: ' + route)
    return def.fetch(request)
  }
  async function callJson(route, options = {}) {
    const init = { method: options.method || (options.body !== undefined ? 'POST' : 'GET'), headers: { 'content-type': 'application/json' } }
    if (options.body !== undefined) init.body = JSON.stringify(options.body)
    const response = await call(route, new Request('http://localhost/api/tavern' + route, init))
    let body = null
    try { body = await response.json() } catch {}
    return { status: response.status, body, response }
  }
  async function importSample() {
    const buffer = await readFile(samplePath)
    const response = await call('/import?filename=blanche.json', new Request('http://localhost/api/tavern/import?filename=blanche.json', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: buffer }))
    return response.json()
  }
  function provider() { return contextDefs.find(d => d.name === 'tavern:context') }
  function makeAgent(sid, preset = 'tavern-play') {
    const session = { id: sid, header: { agentPreset: preset }, snapshotEvents: () => clone(services.sessionController.__sessions.get(sid) ?? []) }
    return { id: sid, session, ctx: { __preset: preset } }
  }
  function stream(options) { let result = { __stream: true }; for (const entry of listeners.get('llm/stream') || []) result = entry.fn(options, () => result); return result }
  return { call, callJson, importSample, provider, makeAgent, services, logs, stream, dispose() { for (const d of effects.reverse()) { try { d() } catch {} } } }
}

function actualOptions(sessionId, injected, userText) {
  return { provider: 'fake', model: 'fake-model', sessionId, purpose: undefined, messages: [
    { role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: 'system' }] },
    { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: userText }] },
    { role: 'user', source: { kind: 'runtime-context', form: 'snapshot', sections: [{ name: 'tavern:context', text: injected }] }, content: [{ type: 'text', text: '<system-reminder>\n' + injected + '\n</system-reminder>' }] },
  ] }
}

async function setup(temp) {
  const h = makeHarness(temp)
  const imported = await h.importSample()
  const cid = imported.imported.id
  const init = await h.callJson('/context/session/init', { body: { sessionId: 'parent-1', cardId: cid, agentPreset: 'tavern-play' } })
  assert.equal(init.status, 200)
  h.services.sessionController.__sessions.set('parent-1', parentEvents())
  return { h, cid }
}

test('M2 消息级操作正常路径：重写/改输入/改稿/续写均生成独立 DSH 子分支，继承来源/M1绑定/卡对话列表，原分支不变', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-m2-ops-'))
  try {
    const { h, cid } = await setup(temp)
    const before = clone(h.services.sessionController.__sessions.get('parent-1'))
    // 父分支两条记忆：早于 cut=4 的灯塔事实 + 位于末尾 seq=8 的世界变化
    const memEarly = await h.callJson('/session/memory/save', { body: { sessionId: 'parent-1', kind: 'fact', title: '守夜人', text: '灯塔守望者害怕黑暗。', tags: ['灯塔', '人物'], atSeq: 3, sourceRefs: [{ seq: 3, role: 'assistant', quote: '灯塔守望者' }] } })
    assert.equal(memEarly.status, 200, JSON.stringify(memEarly.body))
    assert.equal(memEarly.body.entry.introducedAtSeq, 3)
    const memLate = await h.callJson('/session/memory/save', { body: { sessionId: 'parent-1', kind: 'world', title: '风暴封锁', text: '暴风雨夜里港口封闭。', atSeq: 8 } })
    assert.equal(memLate.status, 200)

    // 1) 重新生成当前楼（第二楼），带一次性指导：fork 到 turn2 之前的 seq=4，prompt 原文
    const regen = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'regenerate', turn: 2, guidance: '  更克制一些，多写风雨声。  ' } })
    assert.equal(regen.status, 200, JSON.stringify(regen.body))
    assert.equal(regen.body.ok, true, JSON.stringify(regen.body))
    assert.equal(regen.body.status, 'accepted')
    assert.equal(regen.body.op, 'regenerate')
    assert.equal(regen.body.sourceIntact, true)
    assert.equal(regen.body.childSessionId, 'child-1')
    assert.equal(regen.body.forkAtSeq, 4)
    assert.equal(regen.body.familyId.startsWith('fam-'), true)
    assert.equal(regen.body.variantIndex, 1)
    assert.equal(regen.body.variantCount, 2, '版本族包含原回复 + 新分支')
    assert.equal(regen.body.memoryCopied, 1, 'cut=4 只复制 introducedAtSeq<=4 的早期记忆')
    assert.equal(h.services.sessionController.__forkCalls.at(-1).sessionId, 'parent-1')
    assert.equal(h.services.sessionController.__forkCalls.at(-1).atSeq, 4)
    const p1 = h.services.sessionController.__promptCalls.at(-1)
    assert.equal(p1.sessionId, 'child-1')
    assert.equal(p1.mode, 'queue')
    assert.deepEqual(p1.content, [{ type: 'text', text: '那你去过小镇吗' }], '重答使用原始用户输入，指导不拼进正文')
    assert.ok(/^[0-9a-f-]{36}$/.test(p1.requestId))
    // 子分支复制的是 fork 前缀（到 seq=4），没有原第二答
    let child1 = h.services.sessionController.__sessions.get('child-1')
    assert.deepEqual(child1.map(e => e.seq), [0, 1, 2, 3, 4, 5], '真实 fork 复制前缀后追加继承 end-seed')
    assert.equal(child1.at(-1).type, 'session/end-seed')
    assert.equal(child1.at(-1).data.inherited, true)
    // 刚受理、尚无新回合：即使 lastSeq(=5) > forkAtSeq(=4) 也绝不能误报 done
    const statusJustAccepted = await h.callJson('/session/ops/status?operationId=' + encodeURIComponent(regen.body.operationId))
    assert.equal(statusJustAccepted.body.operation.status, 'accepted')
    assert.equal(statusJustAccepted.body.operation.stage, 'sent')
    assert.equal(statusJustAccepted.body.child.lastSeq, 5)
    assert.equal(statusJustAccepted.body.child.lastFloorStatus, 'completed', '继承前缀的最后楼层仍显示 completed')
    // M1 绑定深拷贝 + 卡对话列表记录
    const pvChild1 = await h.callJson('/context/preview?sessionId=child-1')
    const pvParent = await h.callJson('/context/preview?sessionId=parent-1')
    assert.equal(pvChild1.body.isTavern, true)
    assert.equal(pvChild1.body.binding.cardId, cid)
    assert.equal(pvChild1.body.binding.cardVersionId, pvParent.body.binding.cardVersionId)
    assert.notEqual(pvChild1.body.binding.updatedAt, pvParent.body.binding.updatedAt)
    let state = JSON.parse(await readFile(join(temp, 'state', 'state.json'), 'utf8'))
    assert.ok(state.conversations[cid].some(x => x.sessionId === 'parent-1' || x.sessionId === 'child-1'))
    assert.ok(state.conversations[cid].some(x => x.sessionId === 'child-1' && x.opening === 0))
    // 子分支记忆只有早期条目（深拷贝）
    let memChild1 = await h.callJson('/session/memory?sessionId=child-1')
    assert.equal(memChild1.body.count, 1)
    assert.equal(memChild1.body.entries[0].text, '灯塔守望者害怕黑暗。')
    assert.equal(memChild1.body.parentSessionId, 'parent-1')
    assert.equal(memChild1.body.cutSeq, 4)
    let memParent = await h.callJson('/session/memory?sessionId=parent-1')
    assert.equal(memParent.body.count, 2)

    // 一次性指导通过真实 runtime-context 进入子分支首轮；实际请求捕获后消费
    const def = h.provider()
    assert.ok(def)
    const child1Agent = h.makeAgent('child-1', 'tavern-play')
    const guided = def.text({ agent: child1Agent, session: child1Agent.session })
    assert.ok(guided.includes('【本次重写指导】'))
    assert.ok(guided.includes('更克制一些，多写风雨声。'))
    const pvGuided = await h.callJson('/context/preview?sessionId=child-1&input=' + encodeURIComponent('我想知道灯塔的秘密'))
    assert.equal(pvGuided.body.pending.text, guided)
    const pvMsgs = await h.callJson('/session/messages?sessionId=child-1')
    assert.equal(pvMsgs.body.guidancePending, true)
    assert.equal(pvMsgs.body.branch.operationId, regen.body.operationId)
    assert.equal(pvMsgs.body.branch.status, 'running')
    // 进入适配器前的真实 llm/stream 被只读记录：哈希命中后消费一次性指导，后续预览/再装配不再带指导。
    assert.deepEqual(h.stream(actualOptions('child-1', guided, '我想知道灯塔的秘密')), { __stream: true })
    const afterGuide = await h.callJson('/session/messages?sessionId=child-1')
    assert.equal(afterGuide.body.guidancePending, false, '实际请求送达后一次性指导已消费')
    const pvAfterGuide = await h.callJson('/context/preview?sessionId=child-1&input=' + encodeURIComponent('我想知道灯塔的秘密'))
    assert.equal(pvAfterGuide.body.pending.text.includes('【本次重写指导】'), false)
    assert.equal(pvAfterGuide.body.pending.text.includes('更克制一些，多写风雨声。'), false)
    assert.ok(pvAfterGuide.body.pending.text.includes('# Blanche'), '普通角色卡/世界书/状态仍正常注入')
    // 重新装配一次拿到不含指导的文本，继续测试其它操作
    const plainChild = def.text({ agent: child1Agent, session: child1Agent.session })
    assert.equal(plainChild.includes('【本次重写指导】'), false)

    // 2) 从父分支再次重写同一楼（无指导）：并入同一版本族 ‹ 2/3 ›
    const regen2 = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'regenerate', turn: 2 } })
    assert.equal(regen2.body.ok, true)
    assert.equal(regen2.body.childSessionId, 'child-2')
    assert.equal(regen2.body.familyId, regen.body.familyId, '同一楼重写多次归入同一版本族')
    assert.equal(regen2.body.variantIndex, 2)
    assert.equal(regen2.body.variantCount, 3)
    assert.equal(h.services.sessionController.__promptCalls.at(-1).content[0].text, '那你去过小镇吗')
    // 模拟 DSH 在 child-1 上完成一次生成（新一轮事件追加在子分支末尾）；状态查询应把已受理操作推进为 done。
    child1.push(ev(6, 'turn/start', { turn: 2 }), ev(7, 'user/message', { id: 'c1-u2', role: 'user', turn: 2, source: { kind: 'user' }, content: [{ type: 'text', text: '那你去过小镇吗' }] }), ev(8, 'assistant/message', { turn: 2, step: 1, message: { id: 'c1-a2', role: 'assistant', content: [{ type: 'text', text: '子分支第一版：风把灯塔的门吹开了。' }] } }), ev(9, 'turn/end', { turn: 2, reason: { kind: 'completed' } }))
    const statusDone = await h.callJson('/session/ops/status?operationId=' + encodeURIComponent(regen.body.operationId))
    assert.equal(statusDone.status, 200)
    assert.equal(statusDone.body.operation.status, 'done')
    assert.equal(statusDone.body.child.lastFloorStatus, 'completed', JSON.stringify(statusDone.body))
    const afterChildDone = await h.callJson('/session/messages?sessionId=child-1')
    assert.equal(afterChildDone.body.floors.length, 2)
    assert.equal(afterChildDone.body.floors[1].assistant.text, '子分支第一版：风把灯塔的门吹开了。')
    assert.equal(afterChildDone.body.branch.status, 'done')
    assert.equal(afterChildDone.body.families[0].variants[1].sessionId, 'child-1')
    assert.equal(afterChildDone.body.families[0].variants[1].status, 'done', '状态查询把版本族推进为完成；普通消息读回不篡改')

    // 在子分支上继续重写同一楼：仍并回同一族
    const regenFromChild1 = await h.callJson('/session/ops/run', { body: { sessionId: 'child-1', op: 'regenerate', turn: 2, guidance: '换成第一人称' } })
    assert.equal(regenFromChild1.body.ok, true, JSON.stringify(regenFromChild1.body))
    assert.equal(regenFromChild1.body.childSessionId, 'child-3')
    assert.equal(regenFromChild1.body.familyId, regen.body.familyId)
    assert.equal(regenFromChild1.body.variantIndex, 3)
    assert.equal(regenFromChild1.body.variantCount, 4)
    assert.equal(h.services.sessionController.__forkCalls.at(-1).sessionId, 'child-1')
    assert.equal(h.services.sessionController.__forkCalls.at(-1).atSeq, 5, 'child-1 的真实上一实际 seq 是继承 end-seed=5')

    // 3) 修改第一楼玩家输入：fork 到首轮前哨兵 seq=0，以新文本重答
    const editUser = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'edit-user', turn: 1, text: '  我只想问灯塔的钟声为什么响  ', guidance: '' } })
    assert.equal(editUser.body.ok, true, JSON.stringify(editUser.body))
    assert.equal(editUser.body.childSessionId, 'child-4')
    assert.equal(editUser.body.forkAtSeq, 0)
    assert.notEqual(editUser.body.familyId, regen.body.familyId)
    assert.equal(editUser.body.variantIndex, 1)
    assert.equal(editUser.body.variantCount, 2)
    assert.equal(editUser.body.memoryCopied, 0, 'cut=0 不复制 seq3/seq8 才加入的记忆')
    assert.equal(h.services.sessionController.__promptCalls.at(-1).content[0].text, '我只想问灯塔的钟声为什么响')
    assert.deepEqual(h.services.sessionController.__sessions.get('child-4').map(e => e.type === 'session/end-seed' ? 'end-seed' : e.seq), [0, 'end-seed'], '首轮前切点只复制会话头并追加继承标记')

    // 4) 修改第二楼角色回复正文：fork 到原作者提问 seq=6（inclusive），修订正文作为作者指定上一轮回复交给模型续写
    const edited = '第二答（作者修订）：小镇只有一条主街，灯塔的光扫过空店。'
    const editAssistant = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'edit-assistant', turn: 2, text: edited, guidance: '不应生效' } })
    assert.equal(editAssistant.body.ok, true, JSON.stringify(editAssistant.body))
    assert.equal(editAssistant.body.childSessionId, 'child-5')
    assert.equal(editAssistant.body.forkAtSeq, 6)
    assert.equal(editAssistant.body.familyId, regen.body.familyId, '同一显示楼的修订也归入旧回复版本族')
    assert.equal(editAssistant.body.variantCount, 5)
    assert.equal(editAssistant.body.memoryCopied, 1, 'cut=user.seq6 复制早期事实但不复制 seq8 晚期变化')
    const promptEditAssistant = h.services.sessionController.__promptCalls.at(-1).content[0].text
    assert.ok(promptEditAssistant.includes(edited))
    assert.ok(/TAVERN_REVISED_REPLY_BEGIN/.test(promptEditAssistant))
    assert.ok(/不要复述|不要重复|既成|修订/.test(promptEditAssistant))
    assert.equal(promptEditAssistant.includes('不应生效'), false)
    assert.equal(promptEditAssistant.includes('这只是用户发言'), false)
    const child5Events = h.services.sessionController.__sessions.get('child-5')
    assert.deepEqual(child5Events.map(e => e.seq), [0, 1, 2, 3, 4, 5, 6, 7, 8], '保留原提问及此前历史；开放切点由 DSH 补 forked 结束 + 继承标记')
    assert.equal(child5Events.some(e => e.type === 'assistant/message' && e.seq > 6), false, '不包含原助手答 seq7，也没有伪造助手消息')
    assert.equal(child5Events[7].type, 'turn/end')
    assert.equal(child5Events[7].data.reason.kind, 'forked')
    assert.equal(child5Events[8].type, 'session/end-seed')

    // 5) 续写当前分支：复制到父分支当前末尾 seq=8，新族不含原回复，追加固定续写指令
    const cont = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'continue' } })
    assert.equal(cont.body.ok, true, JSON.stringify(cont.body))
    assert.equal(cont.body.childSessionId, 'child-6')
    assert.equal(cont.body.forkAtSeq, 8)
    assert.notEqual(cont.body.familyId, regen.body.familyId)
    assert.equal(cont.body.variantIndex, 0)
    assert.equal(cont.body.variantCount, 1, '续写族只含续写分支，源前缀不算续写版本')
    assert.equal(cont.body.memoryCopied, 2)
    assert.equal(h.services.sessionController.__promptCalls.at(-1).content[0].text, ops.CONTINUATION_CUE)
    const child6 = h.services.sessionController.__sessions.get('child-6')
    assert.deepEqual(child6.map(e => e.seq), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], '复制完整父分支到末尾后追加继承 end-seed=9')
    assert.equal(child6.at(-1).type, 'session/end-seed')

    // 原分支及父记忆丝毫未变
    assert.deepEqual(h.services.sessionController.__sessions.get('parent-1'), before)
    memParent = await h.callJson('/session/memory?sessionId=parent-1')
    assert.equal(memParent.body.count, 2)
    assert.deepEqual(memParent.body.entries.map(e => e.id).sort(), [memEarly.body.entry.id, memLate.body.entry.id].sort())

    // 楼层与版本族读回：父分支属于两个族（turn1、turn2），子分支可枚举 ‹ n/m ›
    const msgParent = await h.callJson('/session/messages?sessionId=parent-1')
    assert.equal(msgParent.status, 200)
    assert.equal(msgParent.body.floors.length, 2)
    assert.equal(msgParent.body.families.length, 2)
    const famTurn2 = msgParent.body.families.find(f => f.targetTurn === 2)
    assert.ok(famTurn2)
    assert.equal(famTurn2.variants.length, 5)
    assert.equal(famTurn2.currentIndex, 0)
    assert.equal(famTurn2.variants[0].sessionId, 'parent-1')
    assert.equal(famTurn2.variants[0].origin, 'original')
    const msgChild = await h.callJson('/session/messages?sessionId=child-2')
    assert.equal(msgChild.body.floors.length, 1, 'child-2 从 seq4 分叉，子会话前缀只有第一轮')
    assert.equal(msgChild.body.branch.parentSessionId, 'parent-1')
    assert.equal(msgChild.body.branch.cutSeq, 4)
    assert.equal(msgChild.body.branch.op, 'regenerate')
    assert.equal(msgChild.body.families.length, 1)
    assert.equal(msgChild.body.families[0].currentIndex, 2)
  } finally {
    const tempFn = rm
    await tempFn(temp, { recursive: true, force: true })
  }
})

test('M2 每分支记忆：从切点复制、父子/兄弟互不污染、旧会话可读；中文 BM25 同时检索笔记与历史原文并带来源；摘要可编辑且必须可追溯', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-m2-memory-'))
  try {
    const { h, cid } = await setup(temp)
    // 旧会话/无记忆会话可读：空列表而不是 404
    const emptyOld = await h.callJson('/session/memory?sessionId=old-session-never-seen')
    assert.equal(emptyOld.status, 200)
    assert.deepEqual(emptyOld.body.entries, [])
    assert.equal(emptyOld.body.count, 0)
    const oldMsgs = await h.callJson('/session/messages?sessionId=old-session-never-seen')
    assert.equal(oldMsgs.status, 200)
    assert.deepEqual(oldMsgs.body.floors, [])
    // 真实旧格式会话（只有 turn + 消息，无 M2 元数据）仍能检索历史
    h.services.sessionController.__sessions.set('old-session-never-seen', parentEvents().slice(0, 5))
    const oldSearch = await h.callJson('/session/memory/search?sessionId=old-session-never-seen&q=' + encodeURIComponent('灯塔钟声'))
    assert.equal(oldSearch.status, 200)
    assert.ok(oldSearch.body.historyHits.length >= 1)
    assert.equal(oldSearch.body.historyHits[0].source, 'history')

    // 父分支：早期事实 atSeq3、晚期世界变化 atSeq8
    const early = await h.callJson('/session/memory/save', { body: { sessionId: 'parent-1', kind: 'fact', title: '守夜人的恐惧', text: '灯塔守望者害怕黑暗，却每天守着灯。', tags: ['灯塔', '人物'], atSeq: 3, sourceRefs: [{ seq: 3, role: 'assistant', quote: '灯塔守望者' }] } })
    assert.equal(early.status, 200, JSON.stringify(early.body))
    const late = await h.callJson('/session/memory/save', { body: { sessionId: 'parent-1', kind: 'world', title: '风暴封锁', text: '暴风雨夜里港口封闭，船都不出航。', atSeq: 8 } })
    assert.equal(late.status, 200)
    // 分支 A/B 都在 cut4 复制：应只有 early
    const opA = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'regenerate', turn: 2 } })
    assert.equal(opA.body.ok, true)
    const opB = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'regenerate', turn: 2 } })
    assert.equal(opB.body.ok, true)
    const childA = opA.body.childSessionId
    const childB = opB.body.childSessionId
    for (const sid of [childA, childB]) {
      const memory = await h.callJson('/session/memory?sessionId=' + encodeURIComponent(sid))
      assert.deepEqual(memory.body.entries.map(e => e.title), ['守夜人的恐惧'])
    }
    // 只给分支 A 添加独有笔记
    const aNote = await h.callJson('/session/memory/save', { body: { sessionId: childA, kind: 'note', title: 'A 分支的秘密', text: '子分支独有：灯塔钥匙藏在第七层灯罩下。', atSeq: 6 } })
    assert.equal(aNote.status, 200, JSON.stringify(aNote.body))
    // 父分支后来继续添加笔记，不影响已经复制出去的 A/B
    const parentLater = await h.callJson('/session/memory/save', { body: { sessionId: 'parent-1', kind: 'note', title: '父分支后记', text: '父分支后来补充：灯塔地下室还有一本旧航海日志。', atSeq: 8 } })
    assert.equal(parentLater.status, 200)
    const pAfter = await h.callJson('/session/memory?sessionId=parent-1')
    const aAfter = await h.callJson('/session/memory?sessionId=' + encodeURIComponent(childA))
    const bAfter = await h.callJson('/session/memory?sessionId=' + encodeURIComponent(childB))
    assert.equal(pAfter.body.count, 3)
    assert.equal(aAfter.body.count, 2)
    assert.equal(bAfter.body.count, 1)
    assert.equal(pAfter.body.entries.some(e => e.text.includes('灯塔钥匙')), false, '子分支独有笔记不泄漏到父分支')
    assert.equal(aAfter.body.entries.some(e => e.text.includes('父分支后来补充')), false, '父分支后续笔记不回流到已分支')
    assert.equal(bAfter.body.entries.some(e => e.text.includes('灯塔钥匙')), false, '兄弟分支 A 的笔记不污染 B')
    // 直接改父分支已有早期条目的正文，已复制出去的 A 仍是当时的深拷贝
    const editEarly = await h.callJson('/session/memory/save', { body: { sessionId: 'parent-1', id: early.body.entry.id, text: '父分支修订：灯塔守望者其实怕的是孤独。' } })
    assert.equal(editEarly.status, 200, JSON.stringify(editEarly.body))
    assert.equal(editEarly.body.entry.tags.includes('人物'), true, '局部更新保留旧 tags')
    assert.equal(editEarly.body.entry.introducedAtSeq, 3, '局部更新保留 introducedAtSeq')
    const aStill = await h.callJson('/session/memory?sessionId=' + encodeURIComponent(childA))
    assert.ok(aStill.body.entries.find(e => e.id === early.body.entry.id).text.includes('害怕黑暗'), '父分支后续编辑不影响子分支副本')

    // 摘要：无来源拒绝且不落盘；有来源可保存、可编辑、可追溯
    const badSummary = await h.callJson('/session/memory/save', { body: { sessionId: 'parent-1', kind: 'summary', title: '无源摘要', text: '无源摘要不该存在。', atSeq: 8 } })
    assert.equal(badSummary.status, 400)
    assert.equal(badSummary.body.error.code, 'tavern/summary-needs-sources')
    const parentMid = await h.callJson('/session/memory?sessionId=parent-1')
    assert.equal(parentMid.body.entries.some(e => e.title === '无源摘要'), false)
    const goodSummary = await h.callJson('/session/memory/save', { body: { sessionId: 'parent-1', kind: 'summary', title: '阶段摘要', text: '阶段摘要：灯塔守望者外冷内热，害怕黑暗却守着灯。', atSeq: 8, sourceRefs: [{ sessionId: 'parent-1', seq: 3, role: 'assistant', quote: '灯塔守望者在暴风雨夜听见钟声' }, { seq: 6, role: 'user', quote: '那你去过小镇吗' }] } })
    assert.equal(goodSummary.status, 200, JSON.stringify(goodSummary.body))
    assert.equal(goodSummary.body.entry.kind, 'summary')
    assert.equal(goodSummary.body.entry.sourceRefs.length, 2)
    assert.equal(goodSummary.body.entry.sourceRefs[0].seq, 3)
    const editedSummary = await h.callJson('/session/memory/save', { body: { sessionId: 'parent-1', id: goodSummary.body.entry.id, title: '阶段摘要（已人工修订）' } })
    assert.equal(editedSummary.status, 200, JSON.stringify(editedSummary.body))
    assert.equal(editedSummary.body.entry.title, '阶段摘要（已人工修订）')
    assert.equal(editedSummary.body.entry.text, goodSummary.body.entry.text, '只改标题不清空摘要正文')
    assert.equal(editedSummary.body.entry.sourceRefs.length, 2, '只改标题不丢来源引用')
    // 已有普通条目改成无源摘要：400 且旧条目（正文/tags/kind）原样保留，不能被先写后删吞掉
    const beforeBadConvert = (await h.callJson('/session/memory?sessionId=parent-1')).body.entries.find(e => e.id === parentLater.body.entry.id)
    const badConvert = await h.callJson('/session/memory/save', { body: { sessionId: 'parent-1', id: parentLater.body.entry.id, kind: 'summary', title: '误改成摘要' } })
    assert.equal(badConvert.status, 400)
    assert.equal(badConvert.body.error.code, 'tavern/summary-needs-sources')
    const afterBadConvert = (await h.callJson('/session/memory?sessionId=parent-1')).body.entries
    const keptConvert = afterBadConvert.find(e => e.id === parentLater.body.entry.id)
    assert.ok(keptConvert, '被拒绝的无源摘要转换不得删除原笔记')
    assert.deepEqual(keptConvert, beforeBadConvert, '原条目的 kind/title/text/tags/introducedAtSeq 全部原样保留')
    // 已有摘要清空来源：400 且原摘要/引用保留
    const beforeBadClear = (await h.callJson('/session/memory?sessionId=parent-1')).body.entries.find(e => e.id === goodSummary.body.entry.id)
    const badClear = await h.callJson('/session/memory/save', { body: { sessionId: 'parent-1', id: goodSummary.body.entry.id, sourceRefs: [] } })
    assert.equal(badClear.status, 400)
    assert.equal(badClear.body.error.code, 'tavern/summary-needs-sources')
    const keptClear = (await h.callJson('/session/memory?sessionId=parent-1')).body.entries.find(e => e.id === goodSummary.body.entry.id)
    assert.deepEqual(keptClear, beforeBadClear, '清空引用失败的摘要完整保留原文本与两条来源')
    assert.equal(keptClear.sourceRefs.length, 2)

    // 中文检索：父分支命中记忆（含摘要标记）与历史原文并返回来源
    const searchParent = await h.callJson('/session/memory/search?sessionId=parent-1&q=' + encodeURIComponent('灯塔守望者'))
    assert.equal(searchParent.status, 200, JSON.stringify(searchParent.body))
    assert.equal(searchParent.body.query, '灯塔守望者')
    const memHits = searchParent.body.memoryHits
    const histHits = searchParent.body.historyHits
    assert.ok(memHits.length >= 2, '应命中早期事实与摘要')
    assert.ok(memHits.some(hit => hit.id === early.body.entry.id && hit.kind === 'fact' && hit.source === 'memory'))
    const summaryHit = memHits.find(hit => hit.id === goodSummary.body.entry.id)
    assert.ok(summaryHit, '摘要可被检索')
    assert.equal(summaryHit.kind, 'summary')
    assert.equal(summaryHit.needsOriginalCheck, true)
    assert.equal(summaryHit.needsOriginalCheck === true && summaryHit.sourceRefs.length === 2, true, '摘要命中携带可追溯来源')
    assert.equal(summaryHit.sourceRefs[0].sessionId, 'parent-1')
    assert.equal(summaryHit.sourceRefs[0].seq, 3)
    assert.equal(searchParent.body.needsOriginalCheck, true)
    assert.ok(memHits.every(hit => typeof hit.snippet === 'string' && typeof hit.text === 'string' && Array.isArray(hit.matchedTerms) && hit.matchedTerms.length > 0 && typeof hit.score === 'number'))
    assert.ok(histHits.length >= 1)
    const histAssistant = histHits.find(hit => hit.role === 'assistant' && hit.seq === 3)
    assert.ok(histAssistant, '历史原文命中带 seq/role')
    assert.equal(histAssistant.source, 'history')
    assert.equal(histAssistant.floor, 1)
    assert.equal(histAssistant.turn, 1)
    assert.ok(histAssistant.text.includes('灯塔守望者'))
    assert.ok(histAssistant.snippet.includes('灯塔守望者'))
    // 历史原文与摘要都独立存在：只查历史也能核对来源
    const onlyHistory = await h.callJson('/session/memory/search?sessionId=parent-1&q=' + encodeURIComponent('灯塔守望者') + '&includeHistory=1&limitMemory=0')
    assert.equal(onlyHistory.status, 200)
    assert.deepEqual(onlyHistory.body.memoryHits, [])
    assert.ok(onlyHistory.body.historyHits.some(hit => hit.seq === 3 && hit.role === 'assistant'))
    // 不搜索摘要/记忆时仍可只搜原文
    const noHistory = await h.callJson('/session/memory/search?sessionId=parent-1&q=' + encodeURIComponent('灯塔守望者') + '&includeHistory=0')
    assert.deepEqual(noHistory.body.historyHits, [])
    assert.ok(noHistory.body.memoryHits.length >= 1)
    // 空查询/无命中/未知词
    const emptySearch = await h.callJson('/session/memory/search?sessionId=parent-1&q=')
    assert.equal(emptySearch.status, 200)
    assert.deepEqual(emptySearch.body.memoryHits, [])
    assert.deepEqual(emptySearch.body.historyHits, [])
    const noneSearch = await h.callJson('/session/memory/search?sessionId=parent-1&q=' + encodeURIComponent('量子力学火星殖民'))
    assert.equal(noneSearch.status, 200)
    assert.equal(noneSearch.body.hits.length, 0)

    // 分支 A 独有笔记可检索，父分支与分支 B 搜不到
    const searchA = await h.callJson('/session/memory/search?sessionId=' + encodeURIComponent(childA) + '&q=' + encodeURIComponent('灯塔钥匙'))
    assert.ok(searchA.body.memoryHits.some(hit => hit.id === aNote.body.entry.id && hit.snippet.includes('灯塔钥匙')))
    assert.ok(searchA.body.historyHits.every(hit => !hit.text.includes('灯塔钥匙')), '分支 A 的历史前缀尚无未生成的续写原文；历史命中只因同含「灯塔」词元')
    const searchParentKey = await h.callJson('/session/memory/search?sessionId=parent-1&q=' + encodeURIComponent('灯塔钥匙'))
    assert.equal(searchParentKey.body.memoryHits.some(hit => hit.id === aNote.body.entry.id || hit.text.includes('灯塔钥匙')), false, '父分支不命中子分支独有笔记')
    const searchB = await h.callJson('/session/memory/search?sessionId=' + encodeURIComponent(childB) + '&q=' + encodeURIComponent('灯塔钥匙'))
    assert.equal(searchB.body.memoryHits.some(hit => hit.id === aNote.body.entry.id || hit.text.includes('灯塔钥匙')), false, '兄弟分支不命中 A 的独有笔记')
    // 删除只影响目标分支
    const delA = await h.callJson('/session/memory/delete', { body: { sessionId: childA, id: aNote.body.entry.id } })
    assert.equal(delA.status, 200)
    assert.equal(delA.body.memory.count, 1)
    const delAgain = await h.callJson('/session/memory/delete', { body: { sessionId: childA, id: aNote.body.entry.id } })
    assert.equal(delAgain.status, 404)
    assert.equal(delAgain.body.error.code, 'tavern/memory-entry-not-found')
    const searchAAfter = await h.callJson('/session/memory/search?sessionId=' + encodeURIComponent(childA) + '&q=' + encodeURIComponent('灯塔钥匙'))
    assert.equal(searchAAfter.body.memoryHits.some(hit => hit.id === aNote.body.entry.id || hit.text.includes('灯塔钥匙')), false)
    assert.equal((await h.callJson('/session/memory?sessionId=parent-1')).body.count, 4)
    // 数据落盘在 contextDir/memory，不在 state.json / 绑定文件
    assert.ok(existsSync(join(temp, 'state', 'context', 'memory')))
    const stateText = await readFile(join(temp, 'state', 'state.json'), 'utf8')
    assert.equal(stateText.includes('灯塔守望者害怕黑暗'), false)

    // 旧整轮回退路径（客户端 uiWorkspace.forkSession → /conversations/add inheritFrom+atSeq）也复制切点记忆并登记分支
    const rewindCut = await h.callJson('/conversations/add', { body: { cardId: cid, sessionId: 'rewind-child-cut', opening: 1, inheritFrom: 'parent-1', atSeq: 4 } })
    assert.equal(rewindCut.status, 200, JSON.stringify(rewindCut.body))
    const rewindMem = await h.callJson('/session/memory?sessionId=rewind-child-cut')
    assert.equal(rewindMem.body.parentSessionId, 'parent-1')
    assert.equal(rewindMem.body.cutSeq, 4)
    assert.equal(rewindMem.body.entries.length, 1, '回退到 seq4 只复制早期事实，不带 seq8 的晚期/摘要/后记')
    assert.ok(rewindMem.body.entries[0].text.includes('怕的是孤独'), '回退分支复制父分支当前已修订的早期条目（深拷贝）')
    const rewindMsgs = await h.callJson('/session/messages?sessionId=rewind-child-cut')
    assert.equal(rewindMsgs.body.branch.op, 'rewind')
    assert.equal(rewindMsgs.body.branch.cutSeq, 4)
    assert.ok(rewindCut.body.conversations[cid].some(item => item.sessionId === 'rewind-child-cut' && item.opening === 1))
    // 旧 client 不传 atSeq：复制调用时父分支的全部记忆（当时快照）
    const rewindAll = await h.callJson('/conversations/add', { body: { cardId: cid, sessionId: 'rewind-child-all', opening: 0, inheritFrom: 'parent-1' } })
    assert.equal(rewindAll.status, 200)
    const rewindAllMem = await h.callJson('/session/memory?sessionId=rewind-child-all')
    assert.equal(rewindAllMem.body.count, 4)
    assert.equal(rewindAllMem.body.cutSeq, null)
  } finally { await rm(temp, { recursive: true, force: true }) }
})

test('M2 失败/取消/无回复恢复：fork 失败不建子分支；发送失败保留子分支可重试；模型失败/取消/中断如实标注；原分支始终不变', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-m2-fail-'))
  try {
    const { h } = await setup(temp)
    const ctl = h.services.sessionController
    const before = clone(ctl.__sessions.get('parent-1'))
    // ── 1) fork 失败：没有任何子分支/版本族/新对话，操作留 failed 记录
    ctl.failFork = true
    const forkFail = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'regenerate', turn: 2 } })
    assert.equal(forkFail.status, 502, JSON.stringify(forkFail.body))
    assert.equal(forkFail.body.ok, false)
    assert.equal(forkFail.body.error.code, 'tavern/fork-failed')
    assert.equal(forkFail.body.error.message, '创建新分支失败，原会话未受影响：fake fork unavailable')
    const forkFailInfo = forkFail.body.error.details
    assert.equal(forkFailInfo.status, 'failed')
    assert.equal(forkFailInfo.stage, 'fork')
    assert.equal(forkFailInfo.sourceSessionId, 'parent-1')
    assert.equal(forkFailInfo.sourceIntact, true)
    assert.match(forkFailInfo.operationId, /^op-/)
    assert.equal(forkFailInfo.childSessionId, undefined)
    ctl.failFork = false
    assert.equal(ctl.__sessions.has('child-1'), false)
    assert.equal(ctl.__promptCalls.length, 0)
    const statusForkFail = await h.callJson('/session/ops/status?operationId=' + encodeURIComponent(forkFailInfo.operationId))
    assert.equal(statusForkFail.body.operation.status, 'failed')
    assert.equal(statusForkFail.body.operation.stage, 'fork')
    assert.equal(statusForkFail.body.child, null)
    const afterForkFail = await h.callJson('/session/messages?sessionId=parent-1')
    assert.equal(afterForkFail.body.families.length, 0, 'fork 失败不应留下空版本族')
    assert.equal(afterForkFail.body.floors.length, 2)
    assert.deepEqual(ctl.__sessions.get('parent-1'), before)
    const retryForkFail = await h.callJson('/session/ops/retry', { body: { operationId: forkFailInfo.operationId } })
    assert.equal(retryForkFail.status, 409)
    assert.equal(retryForkFail.body.ok, false)
    assert.equal(retryForkFail.body.error.code, 'tavern/not-retryable')
    assert.deepEqual(retryForkFail.body.error.details, { status: 'failed', operationId: forkFailInfo.operationId })

    // ── 2) prompt 未被受理：子分支已创建但发送失败；保留一次指导，retry 在同一子分支成功
    ctl.failPromptOnce.add('child-1')
    const sendFail = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'regenerate', turn: 2, guidance: '保留原氛围，只改写结尾。' } })
    assert.equal(sendFail.status, 502, JSON.stringify(sendFail.body))
    assert.equal(sendFail.body.ok, false)
    assert.equal(sendFail.body.error.code, 'tavern/send-failed')
    assert.equal(sendFail.body.error.message, '新分支已创建，但发送没有通过：fake prompt rejected。可重试该操作，原分支未受影响。')
    const sendFailInfo = sendFail.body.error.details
    assert.equal(sendFailInfo.status, 'failed')
    assert.equal(sendFailInfo.stage, 'send')
    assert.match(sendFailInfo.operationId, /^op-/)
    assert.notEqual(sendFailInfo.operationId, forkFailInfo.operationId)
    assert.equal(sendFailInfo.childSessionId, 'child-1')
    assert.equal(sendFailInfo.sourceIntact, true)
    assert.equal(sendFailInfo.childIntact, true)
    assert.equal(sendFailInfo.familyId.startsWith('fam-'), true)
    assert.equal(sendFailInfo.variantCount, 2)
    assert.equal(ctl.__promptCalls.length, 1)
    assert.equal(ctl.__promptCalls[0].sessionId, 'child-1')
    const childAfterFail = await h.callJson('/session/messages?sessionId=child-1')
    assert.equal(childAfterFail.body.branch.status, 'failed')
    assert.equal(childAfterFail.body.branch.operationId, sendFailInfo.operationId)
    assert.equal(childAfterFail.body.guidancePending, true, '发送失败时一次性指导保留给重试')
    assert.equal(childAfterFail.body.families[0].variants[1].status, 'failed')
    assert.equal(childAfterFail.body.families[0].variants[1].error, 'fake prompt rejected')
    assert.deepEqual(ctl.__sessions.get('child-1').map(e => e.seq), [0, 1, 2, 3, 4, 5])
    assert.deepEqual(ctl.__sessions.get('parent-1'), before)
    const statusSendFail = await h.callJson('/session/ops/status?operationId=' + encodeURIComponent(sendFailInfo.operationId))
    assert.equal(statusSendFail.body.operation.status, 'failed')
    assert.equal(statusSendFail.body.operation.stage, 'send')

    const retryOk = await h.callJson('/session/ops/retry', { body: { operationId: sendFailInfo.operationId } })
    assert.equal(retryOk.status, 200, JSON.stringify(retryOk.body))
    assert.equal(retryOk.body.ok, true)
    assert.equal(retryOk.body.status, 'accepted')
    assert.equal(retryOk.body.childSessionId, 'child-1')
    assert.equal(ctl.__promptCalls.length, 2)
    assert.equal(ctl.__promptCalls[1].sessionId, 'child-1')
    assert.deepEqual(ctl.__promptCalls[1].content, [{ type: 'text', text: '那你去过小镇吗' }])
    const afterRetry = await h.callJson('/session/messages?sessionId=child-1')
    assert.equal(afterRetry.body.branch.status, 'running')
    assert.equal(afterRetry.body.guidancePending, true, '受理但尚未进入 llm/stream 时指导仍待消费')
    assert.equal(afterRetry.body.families[0].variants[1].status, 'running')
    const retryAgain = await h.callJson('/session/ops/retry', { body: { operationId: sendFailInfo.operationId } })
    assert.equal(retryAgain.body.ok, true)
    assert.equal(retryAgain.body.alreadyAccepted, true)
    assert.equal(ctl.__promptCalls.length, 2, '已受理操作重试不应重复发送')
    // 受理后无回复（没有新事件）：状态保持 accepted/running，不伪造成完成
    const noReplyYet = await h.callJson('/session/ops/status?operationId=' + encodeURIComponent(sendFailInfo.operationId))
    assert.equal(noReplyYet.body.operation.status, 'accepted', '只有继承 end-seed（lastSeq=5>forkAtSeq=4）不能被误判 done')
    assert.equal(noReplyYet.body.operation.stage, 'sent')
    assert.equal(noReplyYet.body.child.lastSeq, 5)
    // 模拟重试后真实请求送达并完成（新事件从继承标记之后的 seq=6 起）
    ctl.__sessions.get('child-1').push(ev(6, 'turn/start', { turn: 2 }), ev(7, 'user/message', { id: 'c1u', role: 'user', turn: 2, source: { kind: 'user' }, content: [{ type: 'text', text: '那你去过小镇吗' }] }), ev(8, 'assistant/message', { turn: 2, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '重试后的完整新回复。' }] } }), ev(9, 'turn/end', { turn: 2, reason: { kind: 'completed' } }))
    const statusDone = await h.callJson('/session/ops/status?operationId=' + encodeURIComponent(sendFailInfo.operationId))
    assert.equal(statusDone.body.operation.status, 'done')
    assert.equal(statusDone.body.child.lastFloorStatus, 'completed')
    const childDone = await h.callJson('/session/messages?sessionId=child-1')
    assert.equal(childDone.body.floors[1].assistant.text, '重试后的完整新回复。')
    assert.equal(childDone.body.branch.status, 'done')
    assert.equal(childDone.body.families[0].variants[1].status, 'done')

    // ── 3) 受理后模型失败：权威子分支保留失败事实，状态派生为 failed；原分支不变
    const opFail = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'regenerate', turn: 2 } })
    assert.equal(opFail.body.ok, true)
    const failedChild = opFail.body.childSessionId
    ctl.__sessions.get(failedChild).push(ev(6, 'turn/start', { turn: 2 }), ev(7, 'user/message', { id: 'fu', role: 'user', turn: 2, source: { kind: 'user' }, content: [{ type: 'text', text: '那你去过小镇吗' }] }), ev(8, 'assistant/attempt', { turn: 2, step: 1, stream: [] }), ev(9, 'turn/end', { turn: 2, reason: { kind: 'error', error: { code: 'SERVER', message: 'upstream failed' } } }))
    const statusModelFail = await h.callJson('/session/ops/status?operationId=' + encodeURIComponent(opFail.body.operationId))
    assert.equal(statusModelFail.body.operation.status, 'failed')
    assert.equal(statusModelFail.body.operation.stage, 'generate')
    assert.equal(statusModelFail.body.operation.acceptedAt !== undefined, true)
    assert.ok(statusModelFail.body.operation.error.includes('模型生成失败'))
    assert.equal(statusModelFail.body.child.lastFloorStatus, 'failed')
    const promptCountBeforeBadRetry = ctl.__promptCalls.length
    const retryModelFail = await h.callJson('/session/ops/retry', { body: { operationId: opFail.body.operationId } })
    assert.equal(retryModelFail.status, 200)
    assert.equal(retryModelFail.body.ok, true)
    assert.equal(retryModelFail.body.alreadyAccepted, true, '已受理后的模型失败不得当发送失败重发第二条提问')
    assert.equal(retryModelFail.body.status, 'failed')
    assert.equal(ctl.__promptCalls.length, promptCountBeforeBadRetry, 'retry 守卫必须拦截已受理操作')
    assert.deepEqual(ctl.__sessions.get(failedChild).filter(e => e.type === 'user/message' && e.data.source.kind === 'user').map(e => e.seq), [2, 7], '只含继承的父第一楼提问 seq2 与本分支新提问 seq7；没有重复追加第二条提问')
    const failedBranchFromMessages = await h.callJson('/session/messages?sessionId=' + encodeURIComponent(failedChild))
    assert.equal(failedBranchFromMessages.body.branch.status, 'failed')
    assert.ok(failedBranchFromMessages.body.branch.error.includes('模型生成失败'))
    assert.equal(failedBranchFromMessages.body.guidancePending, false)
    const childModelFail = await h.callJson('/session/messages?sessionId=' + encodeURIComponent(failedChild))
    assert.equal(childModelFail.body.floors[1].status, 'failed')
    assert.equal(childModelFail.body.floors[1].assistant, null)
    assert.equal(childModelFail.body.branch.status, 'failed')
    assert.equal(childModelFail.body.families[0].variants.at(-1).status, 'failed')
    assert.equal(childModelFail.body.branch.guidance, '', '没有一次性指导的分支保持空')
    assert.deepEqual(ctl.__sessions.get('parent-1'), before)

    // ── 4) 取消进行中的生成：调用官方 controller.cancel，记录 cancelled；随后到达的权威半截回复标 interrupted 而非完成
    const opCancel = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'regenerate', turn: 2, guidance: '稍后取消也要保留恢复信息。' } })
    assert.equal(opCancel.body.ok, true)
    const cancelChild = opCancel.body.childSessionId
    assert.equal(ctl.__cancelCalls.length, 0)
    // 模拟真实取消时序：用户已发出取消，但回合仍 live（hasRunning=true），随后才收到 aborted 半截回复。
    ctl.__sessions.get(cancelChild).push(ev(6, 'turn/start', { turn: 2 }), ev(7, 'user/message', { id: 'cu', role: 'user', turn: 2, source: { kind: 'user' }, content: [{ type: 'text', text: '那你去过小镇吗' }] }))
    const cancelRes = await h.callJson('/session/ops/cancel', { body: { operationId: opCancel.body.operationId } })
    assert.equal(cancelRes.status, 200, JSON.stringify(cancelRes.body))
    assert.equal(cancelRes.body.ok, true)
    assert.equal(cancelRes.body.cancelled, true)
    assert.equal(cancelRes.body.accepted, true)
    assert.equal(cancelRes.body.operationId, opCancel.body.operationId)
    assert.deepEqual(ctl.__cancelCalls, [{ sessionId: cancelChild }])
    let statusCancel = await h.callJson('/session/ops/status?operationId=' + encodeURIComponent(opCancel.body.operationId))
    assert.equal(statusCancel.body.operation.status, 'cancelled', '取消后即使 hasRunning=true，轮询也不得把 cancelled 覆盖为 running')
    assert.equal(statusCancel.body.operation.cancelRequested, true)
    assert.equal(statusCancel.body.child.hasRunning, true)
    assert.equal(statusCancel.body.child.lastFloorStatus, 'running')
    let cancelledBranch = await h.callJson('/session/messages?sessionId=' + encodeURIComponent(cancelChild))
    assert.equal(cancelledBranch.body.branch.status, 'cancelled')
    assert.equal(cancelledBranch.body.families[0].variants.at(-1).status, 'cancelled')
    // DSH 取消语义：有可见前缀时写入 interrupted:true 的助手消息 + aborted 结束
    ctl.__sessions.get(cancelChild).push(ev(8, 'assistant/message', { turn: 2, step: 1, interrupted: true, message: { role: 'assistant', content: [{ type: 'text', text: '半截回复：雨声忽然停了——' }] } }), ev(9, 'turn/end', { turn: 2, reason: { kind: 'aborted' } }))
    statusCancel = await h.callJson('/session/ops/status?operationId=' + encodeURIComponent(opCancel.body.operationId))
    assert.equal(statusCancel.body.operation.status, 'cancelled', '用户请求取消后的中断仍归为 cancelled')
    assert.equal(statusCancel.body.child.lastFloorStatus, 'interrupted')
    cancelledBranch = await h.callJson('/session/messages?sessionId=' + encodeURIComponent(cancelChild))
    assert.equal(cancelledBranch.body.floors.length, 2)
    assert.equal(cancelledBranch.body.floors[1].status, 'interrupted')
    assert.equal(cancelledBranch.body.floors[1].assistant.interrupted, true)
    assert.equal(cancelledBranch.body.floors[1].assistant.text, '半截回复：雨声忽然停了——')
    assert.equal(cancelledBranch.body.branch.status, 'cancelled')
    assert.deepEqual(ctl.__sessions.get('parent-1'), before, '所有失败/取消路径后原分支事件逐字不变')
    // 取消失败（会话不在 live）：返回可恢复错误，不抛 500，不改变原分支
    const ghost = await h.callJson('/session/ops/cancel', { body: { sessionId: 'ghost-session-not-live' } })
    assert.equal(ghost.status, 502)
    assert.equal(ghost.body.ok, false)
    assert.equal(ghost.body.error.code, 'tavern/cancel-failed')
    assert.equal(ghost.body.error.details.cancelled, false)
    assert.equal(ghost.body.error.details.sessionId, 'ghost-session-not-live')
    assert.equal(ghost.body.error.details.operationId, null)
    // 参数/状态错误
    const unknownOp = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'replace-everything' } })
    assert.equal(unknownOp.status, 400)
    assert.equal(unknownOp.body.error.code, 'tavern/bad-message-op')
    const emptyEdit = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'edit-user', turn: 1, text: '   ' } })
    assert.equal(emptyEdit.status, 400)
    assert.equal(emptyEdit.body.error.code, 'tavern/empty-text')
    const badTurn = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'edit-user', turn: 99, text: 'x' } })
    assert.equal(badTurn.status, 400)
    assert.equal(badTurn.body.error.code, 'tavern/turn-not-found')
    const missingStatus = await h.callJson('/session/ops/status?operationId=op-no-such')
    assert.equal(missingStatus.status, 404)
    assert.equal(missingStatus.body.error.code, 'tavern/operation-not-found')
    const missingRetry = await h.callJson('/session/ops/retry', { body: { operationId: 'op-no-such' } })
    assert.equal(missingRetry.status, 404)
    assert.deepEqual(ctl.__sessions.get('parent-1'), before)
  } finally { await rm(temp, { recursive: true, force: true }) }
})


test('M2 一次性重写指导独立 note 块：不受长期 guide 40000 字截断、不依赖预设含 guide 块；实际请求后消费', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-m2-guidance-'))
  try {
    const { h } = await setup(temp)
    const longGuide = 'GUIDE_LONG_START_' + '甲'.repeat(39920) + '_GUIDE_LONG_END'
    assert.ok(longGuide.length < 40000 && longGuide.length > 39900)
    const preset = await h.callJson('/context/prompt-preset/save', { body: { preset: { id: 'noguide', name: '只有卡和备注', description: 'M2 guidance test', blocks: [{ id: 'card', kind: 'card', enabled: true, title: '角色卡' }, { id: 'memo', kind: 'note', enabled: true, title: '自定义备注', text: 'CUSTOM_PRESET_NOTE_MARKER' }] } } })
    assert.equal(preset.status, 200, JSON.stringify(preset.body))
    const saved = await h.callJson('/context/binding/save', { body: { sessionId: 'parent-1', guide: { enabled: true, text: longGuide }, promptPresetId: 'noguide' } })
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    assert.equal(saved.body.binding.guide.text.length, longGuide.length)
    const guidance = '独立指导开头_' + '乙'.repeat(3500) + '_GUIDANCE_END'
    assert.ok(guidance.length <= 4000)
    const regen = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'regenerate', turn: 2, guidance: guidance } })
    assert.equal(regen.body.ok, true, JSON.stringify(regen.body))
    assert.equal(regen.body.guidancePending, true)
    const childId = regen.body.childSessionId
    const def = h.provider()
    const agent = h.makeAgent(childId, 'tavern-play')
    const injected = def.text({ agent, session: agent.session })
    // 自定义预设不含 guide 块：长期 guide 不出现（如实按预设），但重写指导仍独立注入且完整不截断
    assert.ok(injected.includes('CUSTOM_PRESET_NOTE_MARKER'))
    assert.equal(injected.includes('GUIDE_LONG_START_'), false, '预设未包含 guide 块，长期指导不注入')
    assert.equal(injected.includes(guidance), true, '4000 字内的指导完整进入最终装配，不被长期 guide 的上限截断')
    assert.equal(injected.endsWith('_GUIDANCE_END'), true, '独立块位于末尾，结尾没有丢失')
    assert.equal(injected.split('独立指导开头_').length - 1, 1)
    assert.equal(injected.split('【本次重写指导】').length - 1, 1, '指导标题只出现一次')
    const pv = await h.callJson('/context/preview?sessionId=' + encodeURIComponent(childId) + '&input=' + encodeURIComponent('我想知道灯塔的秘密'))
    assert.equal(pv.body.pending.text, injected)
    assert.equal(pv.body.pending.meta.rewriteGuidance.included, true)
    assert.equal(pv.body.pending.meta.rewriteGuidance.chars, guidance.length)
    const synthetic = pv.body.pending.meta.blocks.find(b => b.id === 'rewrite-guidance')
    assert.ok(synthetic)
    assert.equal(synthetic.kind, 'note')
    assert.equal(synthetic.included, true)
    assert.equal(pv.body.pending.meta.blocks.some(b => b.id === 'card' && b.included === true), true)
    // 默认 balanced 且长期 guide 接近上限时，两者同样同时保留（旧实现拼进 guide 会截掉指导末尾）
    await h.callJson('/context/binding/save', { body: { sessionId: 'parent-1', guide: { enabled: true, text: longGuide }, promptPresetId: 'balanced' } })
    const regen2 = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'regenerate', turn: 2, guidance: guidance } })
    assert.equal(regen2.body.ok, true)
    const agent2 = h.makeAgent(regen2.body.childSessionId, 'tavern-play')
    const injected2 = def.text({ agent: agent2, session: agent2.session })
    assert.ok(injected2.includes('GUIDE_LONG_START_'))
    assert.ok(injected2.includes('_GUIDE_LONG_END'), '长期 guide 仍完整保留到自己的上限内')
    assert.ok(injected2.includes(guidance), '长期 guide 接近 40000 字时重写指导仍完整')
    assert.equal(injected2.includes(guidance), true)
    h.stream(actualOptions(regen2.body.childSessionId, injected2, '我想知道灯塔的秘密'))
    const after = await h.callJson('/session/messages?sessionId=' + encodeURIComponent(regen2.body.childSessionId))
    assert.equal(after.body.guidancePending, false)
    assert.equal(after.body.guidanceStored, false, '指导随真实请求消费并从待办状态消失')
    // 自动注入关闭时，指导仍保存但不可静默丢失，guidancePending 如实为 false、guidanceStored 为 true
    await h.callJson('/context/binding/save', { body: { sessionId: 'parent-1', guide: { enabled: false, text: '' }, promptPresetId: 'balanced' } })
    const regen3 = await h.callJson('/session/ops/run', { body: { sessionId: 'parent-1', op: 'regenerate', turn: 2, guidance: '等待重新开启注入后使用。' } })
    await h.callJson('/settings', { body: { context: { autoInject: false } } })
    const blocked = await h.callJson('/session/messages?sessionId=' + encodeURIComponent(regen3.body.childSessionId))
    assert.equal(blocked.body.guidancePending, false)
    assert.equal(blocked.body.guidanceStored, true)
    await h.callJson('/settings', { body: { context: { autoInject: true } } })
    const unblocked = await h.callJson('/session/messages?sessionId=' + encodeURIComponent(regen3.body.childSessionId))
    assert.equal(unblocked.body.guidancePending, true)
  } finally { await rm(temp, { recursive: true, force: true }) }
})


test('回退分支仍在侧边栏角色卡对话列表：同卡同开场追加，不替换父记录，/state 与回退响应立即可见', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-rewind-sidebar-'))
  try {
    const { h, cid } = await setup(temp)
    // 正常从角色卡开场时，父会话会先被记录在该卡的 conversations 列表
    const parentAdd = await h.callJson('/conversations/add', { body: { cardId: cid, sessionId: 'parent-1', opening: 2 } })
    assert.equal(parentAdd.status, 200, JSON.stringify(parentAdd.body))
    const parentConv = parentAdd.body.conversation
    assert.ok(parentConv && parentConv.id.startsWith('conv-'))
    assert.equal(parentConv.sessionId, 'parent-1')
    assert.equal(parentConv.opening, 2)
    assert.ok(parentAdd.body.cards.some(card => card.id === cid), '返回体仍带角色卡列表供侧边栏展示')
    assert.deepEqual(parentAdd.body.conversations[cid].map(x => x.sessionId), ['parent-1'])
    // 父分支有记忆，回退复制不应影响对话列表登记
    await h.callJson('/session/memory/save', { body: { sessionId: 'parent-1', kind: 'fact', title: '回退前事实', text: '回退切点之前的事实仍应随分支保留。', atSeq: 3 } })
    // 回退弹窗实际请求：新会话 id 来自 uiWorkspace.forkSession，随后调用 /conversations/add 带 inheritFrom + atSeq
    const rewind = await h.callJson('/conversations/add', { body: { cardId: cid, sessionId: 'rewind-sidebar-child', opening: 2, inheritFrom: 'parent-1', atSeq: 4 } })
    assert.equal(rewind.status, 200, JSON.stringify(rewind.body))
    const listFromRewindResponse = rewind.body.conversations[cid]
    assert.equal(listFromRewindResponse.length, 2, '父记录保留，新回退分支作为新条目追加')
    assert.deepEqual(listFromRewindResponse[0], parentConv, '原父会话记录逐字不变')
    const childConv = listFromRewindResponse.find(x => x.sessionId === 'rewind-sidebar-child')
    assert.ok(childConv, '回退子会话出现在卡片对话列表，侧边栏 adoptServerState(响应) 后即可显示')
    assert.notEqual(childConv.id, parentConv.id)
    assert.equal(childConv.opening, 2, '沿用同一张卡与同一开场序号')
    assert.equal(typeof childConv.createdAt, 'string')
    assert.equal(listFromRewindResponse[1], childConv, '新分支追加在列表末尾')
    // 客户端随后也可从 /state 重新拉到同一条记录（刷新/重开面板不会丢）
    const stateAgain = await h.callJson('/state')
    assert.equal(stateAgain.status, 200)
    assert.deepEqual(stateAgain.body.conversations[cid], listFromRewindResponse)
    assert.equal(JSON.stringify(stateAgain.body).includes('rewind-sidebar-child'), true)
    // 即使回退分支继承绑定/复制记忆出现警告，也不影响这条对话登记；绑定继承到了子会话
    const pvChild = await h.callJson('/context/preview?sessionId=rewind-sidebar-child')
    assert.equal(pvChild.body.isTavern, true)
    assert.equal(pvChild.body.binding.cardId, cid)
    const memChild = await h.callJson('/session/memory?sessionId=rewind-sidebar-child')
    assert.equal(memChild.body.count, 1)
    // 重复调用同一子会话 id 幂等：不重复显示两条
    const rewindAgain = await h.callJson('/conversations/add', { body: { cardId: cid, sessionId: 'rewind-sidebar-child', opening: 2, inheritFrom: 'parent-1', atSeq: 4 } })
    assert.equal(rewindAgain.status, 200)
    assert.equal(rewindAgain.body.deduped, true)
    assert.equal(rewindAgain.body.conversations[cid].length, 2)
    // 卡片对话管理现有重排接口仍可识别父+子两条
    const ids = listFromRewindResponse.map(x => x.id)
    const reordered = await h.callJson('/conversations/reorder', { body: { cardId: cid, ids: [ids[1], ids[0]] } })
    assert.equal(reordered.status, 200, JSON.stringify(reordered.body))
    assert.deepEqual(reordered.body.conversations[cid].map(x => x.sessionId), ['rewind-sidebar-child', 'parent-1'])
  } finally { await rm(temp, { recursive: true, force: true }) }
})
