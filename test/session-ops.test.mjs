import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSessionOpsService } from '../lib/session-ops-service.mjs'
import { defaultState } from '../lib/state-store.mjs'
import * as messageOps from '../lib/message-ops.mjs'
import { createKeyedMutex } from '../lib/keyed-mutex.mjs'

const clone = (v) => v === undefined ? undefined : JSON.parse(JSON.stringify(v))
const FIXED_NOW = '2026-12-25T15:00:00.000Z'
const CARD_ID = 'Blanche-abc123'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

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

/** 假 controller + 假 branch/memory/context store；所有跨模块动作写入同一条 calls 轨迹以验证编排顺序。 */
function makeWorld(options = {}) {
  const calls = []
  const logs = []
  const trace = (name, detail) => { calls.push({ name, detail: clone(detail) }) }
  const log = (level, message) => { logs.push(level + ': ' + String(message)) }

  let currentState = defaultState()
  currentState.conversations = { [CARD_ID]: [{ id: 'conv-parent', sessionId: 'parent-1', opening: 0, createdAt: '2026-12-01T00:00:00.000Z' }] }
  currentState.context.autoInject = true
  const readState = () => clone(currentState)
  const writeState = (next) => { trace('writeState', { conversations: next.conversations }); currentState = clone(next); return clone(next) }

  const world = {
    calls, logs, sessions: new Map([['parent-1', parentEvents()]]), memoryEntries: new Map(),
    failFork: options.failFork ?? false,
    forkChildId: options.forkChildId ?? 'child-1',
    failPromptOnce: false, promptError: 'fake prompt rejected', promptAccepted: true,
    failCancel: false, cancelError: 'fake cancel unavailable', cancelAccepted: true,
    memoryCopyCount: options.memoryCopyCount ?? 2,
  }
  Object.defineProperty(world, 'state', { get: () => currentState })

  const operations = new Map()
  const branches = new Map()
  const families = new Map()
  let opSeq = 0
  let famSeq = 0
  const branchStore = {
    _operations: operations, _branches: branches, _families: families,
    createOperation(input) {
      const record = { ...clone(input), id: 'op-' + (++opSeq), createdAt: FIXED_NOW, updatedAt: FIXED_NOW }
      operations.set(record.id, record)
      trace('branchStore.createOperation', { id: record.id, ...clone(input) })
      return clone(record)
    },
    updateOperation(id, patch) {
      trace('branchStore.updateOperation', { id, patch })
      const cur = operations.get(id)
      if (!cur) throw Object.assign(new Error('找不到操作记录：' + id), { status: 404, code: 'tavern/operation-not-found' })
      const next = { ...cur, ...clone(patch) }
      operations.set(id, next)
      return clone(next)
    },
    getOperation(id) {
      trace('branchStore.getOperation', id)
      return operations.has(id) ? clone(operations.get(id)) : null
    },
    getBranch(sessionId) {
      trace('branchStore.getBranch', sessionId)
      return branches.has(sessionId) ? clone(branches.get(sessionId)) : null
    },
    updateBranch(sessionId, patch) {
      trace('branchStore.updateBranch', { sessionId, patch })
      if (!branches.has(sessionId)) return null
      const next = { ...branches.get(sessionId), ...clone(patch) }
      branches.set(sessionId, next)
      return clone(next)
    },
    familiesForSession(sessionId) {
      trace('branchStore.familiesForSession', sessionId)
      return [...families.values()].filter(f => f.variants.some(v => v.sessionId === sessionId)).map(f => ({ ...clone(f), currentIndex: f.variants.findIndex(v => v.sessionId === sessionId) }))
    },
    getFamily(familyId) {
      trace('branchStore.getFamily', familyId)
      return families.has(familyId) ? clone(families.get(familyId)) : null
    },
    ensureFamily(input) {
      trace('branchStore.ensureFamily', { key: input.key, sourceSessionId: input.sourceSessionId, cutSeq: input.cutSeq, op: input.op, targetTurn: input.targetTurn, includeSource: input.includeSource })
      const family = { id: 'fam-' + (++famSeq), key: input.key, sourceSessionId: input.sourceSessionId, cutSeq: input.cutSeq, op: input.op, targetTurn: input.targetTurn, createdAt: FIXED_NOW, variants: [] }
      if (input.includeSource) family.variants.push({ sessionId: input.sourceSessionId, origin: 'original', op: 'original', label: '原回复', status: 'ready', createdAt: FIXED_NOW })
      families.set(family.id, family)
      return clone(family)
    },
    addVariant(familyId, variant) {
      trace('branchStore.addVariant', { familyId, sessionId: variant.sessionId, status: variant.status, error: variant.error ?? null })
      const family = families.get(familyId)
      if (!family) throw new Error('找不到版本族：' + familyId)
      let index = family.variants.findIndex(v => v.sessionId === variant.sessionId)
      if (index >= 0) family.variants[index] = { ...family.variants[index], ...clone(variant) }
      else { family.variants.push({ createdAt: FIXED_NOW, ...clone(variant) }); index = family.variants.length - 1 }
      return { family: clone(family), index, count: family.variants.length, variant: clone(family.variants[index]) }
    },
    registerBranch(input) {
      trace('branchStore.registerBranch', { sessionId: input.sessionId, familyId: input.familyId, op: input.op, status: input.status, guidance: input.guidance })
      if (branches.has(input.sessionId)) return clone(branches.get(input.sessionId))
      const record = { ...clone(input), guidanceConsumed: false, createdAt: FIXED_NOW, updatedAt: FIXED_NOW }
      branches.set(input.sessionId, record)
      return clone(record)
    },
    guidanceFor(sessionId) {
      trace('branchStore.guidanceFor', sessionId)
      const branch = branches.get(sessionId)
      if (!branch || branch.guidanceConsumed === true || typeof branch.guidance !== 'string' || branch.guidance.trim() === '') return ''
      return branch.guidance.trim()
    },
  }
  world.branchStore = branchStore

  const memoryStore = {
    list(sessionId) {
      trace('memoryStore.list', sessionId)
      const entries = world.memoryEntries.get(sessionId) ?? []
      return { entries: clone(entries), count: entries.length }
    },
    copyBranchMemory(parent, child, opts = {}) {
      trace('memoryStore.copyBranchMemory', { parent, child, cutSeq: opts.cutSeq })
      return { copied: true, state: { count: world.memoryCopyCount } }
    },
  }
  world.memoryStore = memoryStore

  const contextStore = {
    getBinding(sessionId) { trace('contextStore.getBinding', sessionId); return null },
    putBinding() { throw new Error('unexpected putBinding') },
    inheritBinding() { return { inherited: true } },
  }
  world.contextStore = contextStore

  const controller = {
    async fork(request) {
      trace('controller.fork', request)
      if (world.failFork) throw new Error(world.failFork === true ? 'fake fork unavailable' : String(world.failFork))
      return { sessionId: world.forkChildId }
    },
    async prompt(request) {
      trace('controller.prompt', request)
      if (world.failPromptOnce) { world.failPromptOnce = false; throw new Error(world.promptError) }
      if (world.promptAccepted === false) return { accepted: false }
      return { accepted: true }
    },
    cancel(request) {
      trace('controller.cancel', request)
      if (world.failCancel) throw new Error(world.cancelError)
      return { accepted: world.cancelAccepted !== false }
    },
  }
  world.controller = controller

  world.service = createSessionOpsService({
    getController: () => options.noController ? null : controller,
    branchStore,
    memoryStore,
    contextStore,
    readState,
    writeState,
    inheritContextBinding(parent, child) { trace('inheritContextBinding', { parent, child }); return true },
    readSessionEvents: async (sessionId) => { trace('readSessionEvents', sessionId); return clone(world.sessions.get(sessionId) ?? []) },
    requireCardDir: (cardId) => { trace('requireCardDir', cardId); return cardId },
    log,
    now: () => FIXED_NOW,
    withLock: options.withLock || ((key, task) => task()),
  })
  return world
}

const namesOf = (world) => world.calls.map(c => c.name)
const callsNamed = (world, name) => world.calls.filter(c => c.name === name)

test('session-ops run 成功路径：fork → 继承绑定 → 记卡对话 → 复制记忆 → 版本族 → prompt，返回受理合同', async () => {
  const world = makeWorld()
  const result = await world.service.run({ sessionId: 'parent-1', op: 'regenerate', turn: 2, guidance: '  更克制一些，多写风雨声。  ' })
  assert.equal(result.ok, true)
  assert.equal(result.status, 'accepted')
  assert.equal(result.operationId, 'op-1')
  assert.equal(result.op, 'regenerate')
  assert.equal(result.sourceSessionId, 'parent-1')
  assert.equal(result.childSessionId, 'child-1')
  assert.equal(result.forkAtSeq, 4)
  assert.equal(result.sourceIntact, true)
  assert.equal(result.familyId, 'fam-1')
  assert.equal(result.variantIndex, 1)
  assert.equal(result.variantCount, 2)
  assert.equal(result.memoryCopied, 2)
  assert.equal(result.guidancePending, true)
  assert.equal(typeof result.label, 'string')
  assert.ok(result.label.length > 0)
  assert.deepEqual(Object.keys(result).sort(), ['ok', 'status', 'operationId', 'op', 'label', 'sourceSessionId', 'childSessionId', 'forkAtSeq', 'sourceIntact', 'familyId', 'variantIndex', 'variantCount', 'memoryCopied', 'guidancePending'].sort())

  const names = namesOf(world)
  const at = (name) => names.indexOf(name)
  assert.ok(at('branchStore.createOperation') >= 0 && at('branchStore.createOperation') < at('controller.fork'))
  assert.ok(at('controller.fork') < at('inheritContextBinding'))
  assert.ok(at('inheritContextBinding') < at('writeState'))
  assert.ok(at('writeState') < at('memoryStore.copyBranchMemory'))
  assert.ok(at('memoryStore.copyBranchMemory') < at('branchStore.ensureFamily'))
  assert.ok(at('branchStore.ensureFamily') < at('branchStore.registerBranch'))
  assert.ok(at('branchStore.registerBranch') < at('branchStore.addVariant'))
  assert.ok(at('branchStore.addVariant') < at('controller.prompt'))

  const create = callsNamed(world, 'branchStore.createOperation')[0].detail
  assert.equal(create.status, 'forking')
  assert.equal(create.sourceSessionId, 'parent-1')
  assert.equal(create.op, 'regenerate')
  assert.equal(create.targetTurn, 2)
  assert.equal(create.forkAtSeq, 4)
  assert.equal(create.guidance, '更克制一些，多写风雨声。')
  assert.deepEqual(callsNamed(world, 'controller.fork')[0].detail, { sessionId: 'parent-1', atSeq: 4 })
  assert.deepEqual(callsNamed(world, 'inheritContextBinding')[0].detail, { parent: 'parent-1', child: 'child-1' })
  assert.deepEqual(callsNamed(world, 'memoryStore.copyBranchMemory')[0].detail, { parent: 'parent-1', child: 'child-1', cutSeq: 4 })
  assert.deepEqual(callsNamed(world, 'branchStore.registerBranch')[0].detail, { sessionId: 'child-1', familyId: 'fam-1', op: 'regenerate', status: 'pending', guidance: '更克制一些，多写风雨声。' })
  const promptCalls = callsNamed(world, 'controller.prompt')
  assert.equal(promptCalls.length, 1)
  assert.equal(promptCalls[0].detail.sessionId, 'child-1')
  assert.equal(promptCalls[0].detail.mode, 'queue')
  assert.deepEqual(promptCalls[0].detail.content, [{ type: 'text', text: '那你去过小镇吗' }])
  assert.match(promptCalls[0].detail.requestId, UUID_RE)

  assert.deepEqual(callsNamed(world, 'branchStore.updateOperation').map(c => c.detail.patch), [
    { childSessionId: 'child-1', familyId: 'fam-1', variantIndex: 1, stage: 'sending' },
    { status: 'accepted', stage: 'sent', acceptedAt: FIXED_NOW, error: '' },
  ])
  assert.deepEqual(callsNamed(world, 'branchStore.updateBranch').map(c => c.detail), [{ sessionId: 'child-1', patch: { status: 'running', error: '' } }])
  const variantStatuses = callsNamed(world, 'branchStore.addVariant').map(c => c.detail.status)
  assert.deepEqual(variantStatuses, ['pending', 'running'])

  const conversations = world.state.conversations[CARD_ID]
  assert.equal(conversations.length, 2)
  assert.equal(conversations[0].sessionId, 'parent-1')
  assert.equal(conversations[1].sessionId, 'child-1')
  assert.equal(conversations[1].opening, 0)
  assert.match(conversations[1].id, /^conv-/)
  assert.equal(callsNamed(world, 'writeState').length, 1)
  assert.ok(world.logs.some(line => line.startsWith('info: 消息操作已启动：op-1 regenerate parent-1 → child-1')))
})

test('session-ops run：非法会话/计划错误抛 CardError，缺 controller 抛 503，均不创建 operation', async () => {
  const world = makeWorld()
  await assert.rejects(world.service.run({ sessionId: 'bad id', op: 'regenerate' }), (error) => error.status === 400 && error.code === 'tavern/bad-session' && error.message === '会话 id 不合法')
  await assert.rejects(world.service.run({ sessionId: 'parent-1', op: 'replace-everything' }), (error) => error.status === 400 && error.code === 'tavern/bad-message-op')
  await assert.rejects(world.service.run({ sessionId: 'parent-1', op: 'edit-user', turn: 1, text: '   ' }), (error) => error.status === 400 && error.code === 'tavern/empty-text')
  assert.equal(callsNamed(world, 'branchStore.createOperation').length, 0)
  const noControllerWorld = makeWorld({ noController: true })
  await assert.rejects(noControllerWorld.service.run({ sessionId: 'parent-1', op: 'regenerate', turn: 2 }), (error) => error.status === 503 && error.code === 'tavern/fork-unavailable' && error.message === 'Host 没有可用的会话分叉服务（sessionController.fork）')
  assert.equal(callsNamed(noControllerWorld, 'branchStore.createOperation').length, 0)
})

test('session-ops run：fork 抛错或返回非法子会话 id 时记录 failed/fork，抛 502 错误信封且不执行后续步骤', async () => {
  const world = makeWorld({ failFork: 'fake fork unavailable' })
  await assert.rejects(world.service.run({ sessionId: 'parent-1', op: 'regenerate', turn: 2, guidance: '不应生效' }), (error) => {
    assert.equal(error.status, 502)
    assert.equal(error.code, 'tavern/fork-failed')
    assert.equal(error.message, '创建新分支失败，原会话未受影响：fake fork unavailable')
    assert.deepEqual(error.details, { status: 'failed', stage: 'fork', operationId: 'op-1', sourceSessionId: 'parent-1', sourceIntact: true })
    return true
  })
  assert.deepEqual(callsNamed(world, 'branchStore.updateOperation').map(c => c.detail.patch), [{ status: 'failed', stage: 'fork', error: 'fake fork unavailable' }])
  assert.equal(world.branchStore._operations.get('op-1').status, 'failed')
  for (const forbidden of ['inheritContextBinding', 'memoryStore.copyBranchMemory', 'branchStore.ensureFamily', 'branchStore.registerBranch', 'controller.prompt', 'writeState']) {
    assert.equal(callsNamed(world, forbidden).length, 0, forbidden + ' 不应在 fork 失败后执行')
  }
  assert.ok(world.logs.some(line => line.startsWith('warn: 消息操作分叉失败（原会话未改动）：regenerate / parent-1 → fake fork unavailable')))

  const invalid = makeWorld({ forkChildId: 'bad id' })
  await assert.rejects(invalid.service.run({ sessionId: 'parent-1', op: 'regenerate', turn: 2 }), (error) => {
    assert.equal(error.status, 502)
    assert.equal(error.code, 'tavern/fork-failed')
    assert.equal(error.message, '创建新分支失败，原会话未受影响：fork 未返回合法的新会话 id')
    assert.equal(error.details.stage, 'fork')
    assert.equal(error.details.operationId, 'op-1')
    return true
  })
  assert.equal(callsNamed(invalid, 'controller.prompt').length, 0)
})

test('session-ops run prompt 失败/未被接受：保留子分支与失败状态；retry 成功后再次 retry 不再发送', async () => {
  const world = makeWorld()
  world.failPromptOnce = true
  let failedError = null
  try { await world.service.run({ sessionId: 'parent-1', op: 'regenerate', turn: 2, guidance: '保留原氛围，只改写结尾。' }) } catch (error) { failedError = error }
  assert.ok(failedError, '发送失败必须抛错而不是返回 200 ok:false')
  assert.equal(failedError.status, 502)
  assert.equal(failedError.code, 'tavern/send-failed')
  assert.equal(failedError.message, '新分支已创建，但发送没有通过：fake prompt rejected。可重试该操作，原分支未受影响。')
  assert.deepEqual(failedError.details, { status: 'failed', stage: 'send', operationId: 'op-1', sourceSessionId: 'parent-1', childSessionId: 'child-1', childIntact: true, sourceIntact: true, familyId: 'fam-1', variantIndex: 1, variantCount: 2, memoryCopied: 2 })
  assert.equal(world.branchStore._operations.get('op-1').status, 'failed')
  assert.equal(world.branchStore._operations.get('op-1').stage, 'send')
  assert.equal(world.branchStore._operations.get('op-1').error, 'fake prompt rejected')
  assert.equal(world.branchStore._branches.get('child-1').status, 'failed')
  assert.equal(world.branchStore._branches.get('child-1').error, 'fake prompt rejected')
  const failedVariants = callsNamed(world, 'branchStore.addVariant')
  assert.equal(failedVariants.at(-1).detail.status, 'failed')
  assert.equal(failedVariants.at(-1).detail.error, 'fake prompt rejected')
  assert.ok(world.logs.some(line => line.startsWith('warn: 消息操作发送失败（新分支保留，可重试或忽略）：op-1 → fake prompt rejected')))
  assert.equal(callsNamed(world, 'branchStore.updateOperation').at(-1).detail.patch.status, 'failed')
  assert.equal(callsNamed(world, 'branchStore.updateBranch').at(-1).detail.patch.status, 'failed')

  const retried = await world.service.retry({ operationId: 'op-1' })
  assert.deepEqual(retried, { ok: true, status: 'accepted', operationId: 'op-1', childSessionId: 'child-1', sourceSessionId: 'parent-1' })
  const promptCalls = callsNamed(world, 'controller.prompt')
  assert.equal(promptCalls.length, 2)
  assert.equal(promptCalls[1].detail.sessionId, 'child-1')
  assert.equal(promptCalls[1].detail.mode, 'queue')
  assert.equal(promptCalls[1].detail.content[0].type, 'text')
  assert.equal(promptCalls[1].detail.content[0].text, '那你去过小镇吗')
  assert.match(promptCalls[1].detail.requestId, UUID_RE)
  assert.equal(world.branchStore._operations.get('op-1').status, 'accepted')
  assert.equal(world.branchStore._operations.get('op-1').stage, 'sent')
  assert.equal(world.branchStore._operations.get('op-1').acceptedAt, FIXED_NOW)
  assert.equal(world.branchStore._operations.get('op-1').error, '')
  assert.equal(world.branchStore._branches.get('child-1').status, 'running')
  assert.equal(world.branchStore._branches.get('child-1').error, '')
  assert.equal(callsNamed(world, 'branchStore.addVariant').at(-1).detail.status, 'running')

  const again = await world.service.retry({ operationId: 'op-1' })
  assert.deepEqual(again, { ok: true, status: 'accepted', operationId: 'op-1', childSessionId: 'child-1', alreadyAccepted: true, message: '只有发送前失败的操作用本接口重试；已受理的操作请查看分支消息或重新生成。' })
  assert.equal(callsNamed(world, 'controller.prompt').length, 2, '已受理的操作重试不得重复 prompt')
})

test('session-ops retry：未知操作 404、未建分支 not-retryable、非发送阶段失败不重试、缺发送服务 503', async () => {
  const world = makeWorld()
  await assert.rejects(world.service.retry({ operationId: 'op-no-such' }), (error) => error.status === 404 && error.code === 'tavern/operation-not-found' && error.message === '找不到操作记录：op-no-such')
  assert.equal(callsNamed(world, 'controller.prompt').length, 0)

  world.branchStore._operations.set('op-fork', { id: 'op-fork', status: 'failed', stage: 'fork', error: 'x', promptText: 'p', sourceSessionId: 'parent-1', childSessionId: '', acceptedAt: '' })
  await assert.rejects(world.service.retry({ operationId: 'op-fork' }), (error) => {
    assert.equal(error.status, 409)
    assert.equal(error.code, 'tavern/not-retryable')
    assert.equal(error.message, '该操作尚未创建分支，原会话未受影响；请重新执行一次操作。')
    assert.deepEqual(error.details, { status: 'failed', operationId: 'op-fork' })
    return true
  })

  world.branchStore._operations.set('op-model-fail', { id: 'op-model-fail', status: 'failed', stage: 'generate', error: '模型生成失败', promptText: 'p', sourceSessionId: 'parent-1', childSessionId: 'child-8', acceptedAt: FIXED_NOW })
  assert.deepEqual(await world.service.retry({ operationId: 'op-model-fail' }), { ok: true, status: 'failed', operationId: 'op-model-fail', childSessionId: 'child-8', alreadyAccepted: true, message: '只有发送前失败的操作用本接口重试；已受理的操作请查看分支消息或重新生成。' })

  world.branchStore._operations.set('op-send-fail', { id: 'op-send-fail', status: 'failed', stage: 'send', error: 'x', promptText: 'p', sourceSessionId: 'parent-1', childSessionId: 'child-9', acceptedAt: '' })
  assert.equal(callsNamed(world, 'controller.prompt').length, 0)
  const noControllerWorld = makeWorld({ noController: true })
  noControllerWorld.branchStore._operations.set('op-send-fail', { id: 'op-send-fail', status: 'failed', stage: 'send', error: 'x', promptText: 'p', sourceSessionId: 'parent-1', childSessionId: 'child-9', acceptedAt: '' })
  await assert.rejects(noControllerWorld.service.retry({ operationId: 'op-send-fail' }), (error) => error.status === 503 && error.code === 'tavern/session-sender-unavailable' && error.message === 'Host 没有可用的会话发送服务')
  assert.equal(noControllerWorld.branchStore._operations.get('op-send-fail').status, 'failed')

  // prompt 返回 accepted:false 也必须视为发送失败（不能静默 accepted）
  world.branchStore._operations.set('op-rejected', { id: 'op-rejected', status: 'failed', stage: 'send', error: 'x', promptText: 'p-rejected', sourceSessionId: 'parent-1', childSessionId: 'child-10', acceptedAt: '' })
  world.branchStore._branches.set('child-10', { sessionId: 'child-10', status: 'failed' })
  world.promptAccepted = false
  await assert.rejects(world.service.retry({ operationId: 'op-rejected' }), (error) => {
    assert.equal(error.status, 502)
    assert.equal(error.code, 'tavern/send-failed')
    assert.equal(error.message, '重试发送仍未通过：prompt 未被接受')
    assert.deepEqual(error.details, { status: 'failed', stage: 'send', operationId: 'op-rejected', childSessionId: 'child-10', sourceSessionId: 'parent-1', childIntact: true, sourceIntact: true })
    return true
  })
  assert.equal(world.branchStore._operations.get('op-rejected').status, 'failed')
  assert.equal(world.branchStore._operations.get('op-rejected').stage, 'send')
})

test('session-ops 并发：同一 operation 的重复 retry 经 keyed mutex 排队，只发送一次，另一个得到 alreadyAccepted', async () => {
  const mutex = createKeyedMutex()
  const world = makeWorld({ withLock: (key, task) => mutex.run(key, task) })
  world.branchStore._operations.set('op-send-fail', { id: 'op-send-fail', status: 'failed', stage: 'send', error: 'fake prompt rejected', promptText: '那你去过小镇吗', sourceSessionId: 'parent-1', childSessionId: 'child-9', acceptedAt: '' })
  world.branchStore._branches.set('child-9', { sessionId: 'child-9', status: 'failed', error: 'fake prompt rejected' })
  const first = world.service.retry({ operationId: 'op-send-fail' })
  const second = world.service.retry({ operationId: 'op-send-fail' })
  const [r1, r2] = await Promise.all([first, second])
  assert.equal(callsNamed(world, 'controller.prompt').length, 1, '重复点击只能触发一次 prompt')
  assert.equal(r1.ok, true)
  assert.equal(r1.status, 'accepted')
  assert.equal(r2.ok, true)
  assert.equal(r2.alreadyAccepted, true)
  assert.equal(r2.message, '只有发送前失败的操作用本接口重试；已受理的操作请查看分支消息或重新生成。')
  assert.equal(world.branchStore._operations.get('op-send-fail').status, 'accepted')
  assert.equal(world.branchStore._branches.get('child-9').status, 'running')
  assert.equal(mutex.size(), 0)
})

test('session-ops status：无新进展时不写盘；看到截点后真实完成楼层才推进为 done 并同步分支/版本族', async () => {
  const world = makeWorld()
  const accepted = await world.service.run({ sessionId: 'parent-1', op: 'regenerate', turn: 2 })
  assert.equal(accepted.ok, true)
  world.calls.length = 0
  const idle = await world.service.status('op-1')
  assert.equal(idle.ok, true)
  assert.equal(idle.operation.status, 'accepted')
  assert.equal(idle.child.lastSeq, null)
  assert.equal(idle.child.lastCompletedSeq, null)
  assert.equal(idle.child.hasRunning, false)
  assert.equal(idle.child.lastFloorStatus, null)
  assert.equal(idle.child.floors, 0)
  assert.equal(callsNamed(world, 'branchStore.updateOperation').length, 0, '无新进展不应改写 operation')
  assert.equal(callsNamed(world, 'branchStore.updateBranch').length, 0)
  assert.equal(callsNamed(world, 'branchStore.addVariant').length, 0)

  world.sessions.set('child-1', parentEvents())
  const done = await world.service.status('op-1')
  assert.equal(done.ok, true)
  assert.deepEqual(done.child, { lastSeq: 8, lastCompletedSeq: 8, hasRunning: false, lastFloorStatus: 'completed', floors: 2 })
  assert.equal(done.operation.status, 'done')
  assert.equal(done.operation.stage, 'done')
  assert.equal(world.branchStore._branches.get('child-1').status, 'done')
  assert.equal(callsNamed(world, 'branchStore.updateOperation').length, 1)
  assert.deepEqual(callsNamed(world, 'branchStore.updateOperation')[0].detail.patch, { status: 'done', stage: 'done' })
  assert.deepEqual(callsNamed(world, 'branchStore.updateBranch')[0].detail, { sessionId: 'child-1', patch: { status: 'done' } })
  assert.equal(callsNamed(world, 'branchStore.addVariant').at(-1).detail.status, 'done')

  // 已是终态再查询：不重复写状态
  world.calls.length = 0
  const steady = await world.service.status('op-1')
  assert.equal(steady.operation.status, 'done')
  assert.equal(callsNamed(world, 'branchStore.updateOperation').length, 0)
})

test('session-ops status：模型失败与中断分别标注 stage=generate 与错误文案，取消意图优先', async () => {
  const failedWorld = makeWorld()
  await failedWorld.service.run({ sessionId: 'parent-1', op: 'regenerate', turn: 2 })
  const failedEvents = parentEvents()
  failedEvents[failedEvents.length - 1] = ev(8, 'turn/end', { turn: 2, reason: { kind: 'error' } })
  failedWorld.sessions.set('child-1', failedEvents)
  const failed = await failedWorld.service.status('op-1')
  assert.equal(failed.operation.status, 'failed')
  assert.equal(failed.operation.stage, 'generate')
  assert.equal(failed.operation.error, '模型生成失败（error）')
  assert.equal(failedWorld.branchStore._branches.get('child-1').status, 'failed')
  assert.equal(failedWorld.branchStore._branches.get('child-1').error, '模型生成失败（error）')
  assert.equal(callsNamed(failedWorld, 'branchStore.addVariant').at(-1).detail.status, 'failed')
  assert.equal(callsNamed(failedWorld, 'branchStore.addVariant').at(-1).detail.error, '模型生成失败（error）')

  const interruptedWorld = makeWorld()
  await interruptedWorld.service.run({ sessionId: 'parent-1', op: 'regenerate', turn: 2 })
  const interruptedEvents = parentEvents()
  interruptedEvents[interruptedEvents.length - 1] = ev(8, 'turn/end', { turn: 2, reason: { kind: 'aborted' } })
  interruptedWorld.sessions.set('child-1', interruptedEvents)
  const interrupted = await interruptedWorld.service.status('op-1')
  assert.equal(interrupted.operation.status, 'interrupted')
  assert.equal(interrupted.operation.stage, 'generate')
  assert.equal(interrupted.operation.error, '生成被中断（权威历史保留半截回复）；可重新生成新版本')
  assert.equal(interruptedWorld.branchStore._branches.get('child-1').status, 'interrupted')
  assert.equal(callsNamed(interruptedWorld, 'branchStore.addVariant').at(-1).detail.status, 'interrupted')

  const cancelWorld = makeWorld()
  await cancelWorld.service.run({ sessionId: 'parent-1', op: 'regenerate', turn: 2 })
  const view = messageOps.buildMessageView(parentEvents())
  assert.equal(cancelWorld.service.operationObservedStatus({ status: 'cancelled' }, view), 'cancelled')
  assert.equal(cancelWorld.service.operationObservedStatus({ status: 'accepted', cancelRequested: true }, view), 'cancelled')
  await assert.rejects(cancelWorld.service.status('op-no-such'), (error) => error.status === 404 && error.code === 'tavern/operation-not-found' && error.message === '找不到操作记录：op-no-such')
})

test('session-ops cancel：成功写 cancelled/cancelRequested 并同步分支/变体；失败抛 502 错误信封可恢复；无 operation 按 sessionId 取消', async () => {
  const world = makeWorld()
  await world.service.run({ sessionId: 'parent-1', op: 'regenerate', turn: 2 })
  world.calls.length = 0
  const cancelled = await world.service.cancel({ operationId: 'op-1' })
  assert.deepEqual(cancelled, { ok: true, cancelled: true, accepted: true, sessionId: 'child-1', operationId: 'op-1' })
  assert.deepEqual(callsNamed(world, 'controller.cancel')[0].detail, { sessionId: 'child-1' })
  assert.deepEqual(callsNamed(world, 'branchStore.updateOperation')[0].detail.patch, { status: 'cancelled', stage: 'cancelled', cancelRequested: true, cancelledAt: FIXED_NOW })
  assert.deepEqual(callsNamed(world, 'branchStore.updateBranch')[0].detail, { sessionId: 'child-1', patch: { status: 'cancelled' } })
  assert.equal(callsNamed(world, 'branchStore.addVariant').at(-1).detail.status, 'cancelled')
  assert.equal(world.branchStore._operations.get('op-1').status, 'cancelled')
  assert.equal(world.branchStore._branches.get('child-1').status, 'cancelled')
  assert.ok(world.logs.includes('info: 请求取消生成：child-1（accepted=true）'))

  world.calls.length = 0
  const solo = await world.service.cancel({ sessionId: 'solo-session' })
  assert.deepEqual(solo, { ok: true, cancelled: true, accepted: true, sessionId: 'solo-session', operationId: null })
  assert.deepEqual(callsNamed(world, 'controller.cancel')[0].detail, { sessionId: 'solo-session' })
  assert.equal(callsNamed(world, 'branchStore.updateOperation').length, 0)

  world.calls.length = 0
  world.failCancel = true
  await assert.rejects(world.service.cancel({ operationId: 'op-1' }), (error) => {
    assert.equal(error.status, 502)
    assert.equal(error.code, 'tavern/cancel-failed')
    assert.equal(error.message, '取消失败（会话可能已空闲或不存在）：fake cancel unavailable')
    assert.deepEqual(error.details, { cancelled: false, sessionId: 'child-1', operationId: 'op-1' })
    return true
  })
  assert.equal(world.branchStore._operations.get('op-1').cancelError, 'fake cancel unavailable')
  assert.ok(world.logs.includes('warn: 取消失败：child-1 → fake cancel unavailable'))

  await assert.rejects(world.service.cancel({}), (error) => error.status === 400 && error.code === 'tavern/bad-session' && error.message === '会话 id 不合法')
  const noControllerWorld = makeWorld({ noController: true })
  await assert.rejects(noControllerWorld.service.cancel({ sessionId: 'solo-session' }), (error) => error.status === 503 && error.code === 'tavern/cancel-unavailable' && error.message === 'Host 没有可用的取消生成服务')
})

test('session-ops messages：只读派生运行中分支的有效状态，不写盘；guidancePending 取决于 autoInject', async () => {
  const world = makeWorld()
  const accepted = await world.service.run({ sessionId: 'parent-1', op: 'regenerate', turn: 2, guidance: '更克制一些，多写风雨声。' })
  assert.equal(accepted.ok, true)
  world.sessions.set('child-1', parentEvents())
  world.calls.length = 0
  const view = await world.service.messages('child-1')
  assert.equal(view.ok, true)
  assert.equal(view.sessionId, 'child-1')
  assert.equal(view.branch.status, 'done', '按权威楼层派生已完成')
  assert.equal(view.branch.operationId, 'op-1')
  assert.equal(view.families.length, 1)
  assert.equal(view.families[0].id, 'fam-1')
  assert.equal(view.memoryCount, 0)
  assert.deepEqual(view.memory, [])
  assert.equal(view.guidanceStored, true)
  assert.equal(view.guidancePending, true)
  assert.equal(callsNamed(world, 'writeState').length, 0, 'messages 是只读视图，不得写 state')
  assert.equal(callsNamed(world, 'branchStore.updateOperation').length, 0)
  assert.equal(callsNamed(world, 'branchStore.updateBranch').length, 0)
  assert.equal(callsNamed(world, 'branchStore.addVariant').length, 0)
  assert.equal(world.branchStore._branches.get('child-1').status, 'running', '只改返回值副本，不写回分支记录')

  world.state.context.autoInject = false
  const viewOff = await world.service.messages('child-1')
  assert.equal(viewOff.guidanceStored, true)
  assert.equal(viewOff.guidancePending, false, '关闭自动注入后指导仅存储不注入')
  await assert.rejects(world.service.messages('bad id'), (error) => error.status === 400 && error.code === 'tavern/bad-session' && error.message === '会话 id 不合法')
})
