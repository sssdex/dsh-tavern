/**
 * M2 消息操作编排服务：/session/ops/*（run/retry/cancel/status）、/session/messages 视图派生
 * 与分支记忆接口的业务实现。HTTP 适配留在 index.js：路由只负责解析请求、委托本服务、包响应。
 *
 * 边界：
 *   · 不引用 DSH ctx / process 等全局服务；controller、store、状态读写、日志、时钟全部由外部注入，
 *     因此核心路径可用假 controller / 假 store 在纯 Node 下单测。
 *   · 统一错误合同：成功返回 ok:true 对象；失败一律 throw CardError，由路由包成非 2xx +
 *     {ok:false,error:{code,message,details}}。fork/发送/取消失败为 502，不可重试的操作状态为 409；
 *     details 保留旧返回里对调用方有用的结构化信息（operationId/childSessionId/版本族计数等）。
 *   · 错误 code/message 与日志关键字保持原样，不改写既有业务语义。
 *   · 编排顺序原样保留：plan → 建 operation → fork → 继承 M1 绑定 → 记录卡对话 → 复制分支记忆
 *     → 版本族/谱系 → prompt。除 fork/prompt 外各步骤仍是「失败只告警继续」，不升级为中断。
 */
import { randomUUID } from 'node:crypto'
import { CardError, CARD_DIR_RE } from './cards.mjs'
import { validSessionId } from './tavern-store.mjs'
import * as messageOps from './message-ops.mjs'
import { retrieveMemory, MEMORY_KINDS } from './memory.mjs'
import { MAX_CONVERSATIONS_PER_CARD } from './state-store.mjs'

function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }

export function createSessionOpsService({
  getController = () => null,
  branchStore,
  memoryStore,
  contextStore,
  readState,
  writeState,
  inheritContextBinding,
  readSessionEvents,
  requireCardDir,
  log = () => {},
  now = () => new Date().toISOString(),
  withLock = (key, task) => task(),
} = {}) {
  if (!branchStore) throw new TypeError('branchStore is required')
  if (!memoryStore) throw new TypeError('memoryStore is required')
  const emit = (level, message) => { try { log(level, message) } catch { /* 日志失败不影响业务流程 */ } }
  const stamp = () => { const value = now(); return value instanceof Date ? value.toISOString() : String(value) }

  function latestSeqOfEvents(events) {
    let max = null
    for (const event of Array.isArray(events) ? events : []) {
      if (event && Number.isInteger(event.seq) && (max === null || event.seq > max)) max = event.seq
    }
    return max
  }

  async function resolveIntroducedAtSeq(sessionId, explicit) {
    if (Number.isInteger(explicit) && explicit >= 0) return explicit
    try { return latestSeqOfEvents(await readSessionEvents(sessionId)) ?? 0 } catch { return 0 }
  }

  function conversationSourceOf(sessionId) {
    const settings = readState()
    for (const [cardId, list] of Object.entries(isObject(settings.conversations) ? settings.conversations : {})) {
      if (!Array.isArray(list)) continue
      const hit = list.find(item => isObject(item) && item.sessionId === sessionId)
      if (hit !== undefined) return { cardId, opening: Number.isInteger(hit.opening) ? hit.opening : 0 }
    }
    const binding = contextStore.getBinding(sessionId)
    if (binding !== null && typeof binding.cardId === 'string' && binding.cardId !== '') {
      try { requireCardDir(binding.cardId); return { cardId: binding.cardId, opening: 0 } } catch { /* 卡已不存在：不归入卡对话列表 */ }
    }
    return null
  }

  /** 新分支继承 tavern 卡对话列表：同一张卡、同开场序号、新会话 id；原记录不变。 */
  function recordConversationForBranch(source, childSessionId) {
    if (!source || typeof source.cardId !== 'string' || !CARD_DIR_RE.test(source.cardId)) return null
    try { requireCardDir(source.cardId) } catch { return null }
    const next = readState()
    const list = Array.isArray(next.conversations[source.cardId]) ? next.conversations[source.cardId].slice() : []
    const existing = list.find(item => item.sessionId === childSessionId)
    if (existing !== undefined) return existing
    if (list.length >= MAX_CONVERSATIONS_PER_CARD) { emit('warn', '卡对话列表已达上限，新分支未写入对话列表：' + childSessionId); return null }
    const conversation = { id: 'conv-' + randomUUID(), sessionId: childSessionId, opening: Number.isInteger(source.opening) ? source.opening : 0, createdAt: stamp() }
    list.push(conversation)
    next.conversations[source.cardId] = list
    writeState(next)
    return conversation
  }

  function branchVariantStatusForOperation(op, accepted, statusOverride = '') {
    if (!op.childSessionId || !op.familyId) return
    try {
      const status = statusOverride || (accepted ? 'running' : 'failed')
      branchStore.addVariant(op.familyId, { sessionId: op.childSessionId, origin: 'generated', op: op.op, label: op.label, status, ...(status === 'failed' ? { error: op.error ? String(op.error) : '发送失败' } : {}) })
    } catch { /* 版本族状态是派生信息：记录失败不拖垮操作本身 */ }
  }

  /**
   * 从子会话权威楼层派生操作的有效进展。真实 DSH fork 会在截点后追加 session/end-seed / forked closers（seq 大于截点），
   * 所以绝不能仅凭 lastSeq > forkAtSeq 判断完成；必须看到截点之后新产生的真实楼层（用户消息 seq 与 turnEndSeq 都晚于切点）。
   */
  function operationObservedStatus(operation, view) {
    const cancelIntent = operation.cancelRequested === true || operation.status === 'cancelled'
    if (cancelIntent) return 'cancelled'
    if (view.hasRunning) return 'running'
    if (!Number.isInteger(operation.forkAtSeq) || view.lastSeq === null) return null
    const last = view.floors.length > 0 ? view.floors[view.floors.length - 1] : null
    if (last === null) return null
    const progressed = Number.isInteger(last.user?.seq) && last.user.seq > operation.forkAtSeq
      && Number.isInteger(last.turnEndSeq) && last.turnEndSeq > operation.forkAtSeq && last.status !== 'forked'
    if (!progressed) return null
    if (last.status === 'completed') return 'done'
    if (last.status === 'failed') return 'failed'
    if (last.status === 'interrupted') return 'interrupted'
    return null
  }

  /** 只读消息视图 + 当前分支（按权威楼层派生有效状态，不写盘）。 */
  async function messages(sessionId) {
    if (!validSessionId(sessionId)) throw new CardError(400, 'tavern/bad-session', '会话 id 不合法')
    const events = await readSessionEvents(sessionId)
    const view = messageOps.buildMessageView(events)
    let branch = branchStore.getBranch(sessionId)
    // 读回时按权威楼层派生有效状态（不写盘）：避免生成已完成/失败/中断后 branch.status 仍是旧 running，导致 UI 错给「取消生成」。
    if (branch !== null && ['running', 'pending', 'accepted'].includes(branch.status) && branch.operationId) {
      const op = branchStore.getOperation(branch.operationId)
      const observed = op === null ? null : operationObservedStatus(op, view)
      if (observed !== null) {
        branch.status = observed
        if (observed === 'failed') branch.error = op.error || '模型生成失败'
      }
    }
    const families = branchStore.familiesForSession(sessionId)
    const memory = memoryStore.list(sessionId)
    const storedGuidance = branchStore.guidanceFor(sessionId) !== ''
    const guidanceInjectable = storedGuidance && readState().context.autoInject === true
    return { ok: true, sessionId, ...view, branch, families, memoryCount: memory.count, memory: memory.entries, guidancePending: guidanceInjectable, guidanceStored: storedGuidance }
  }

  async function run(input = {}) {
    const body = input !== null && typeof input === 'object' ? input : {}
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
    if (!validSessionId(sessionId)) throw new CardError(400, 'tavern/bad-session', '会话 id 不合法')
    // 同一来源会话的并发操作按调用顺序排队；不同会话仍并行。锁只覆盖 fork 与 prompt 受理握手，不含后续生成。
    return withLock('session:' + sessionId, () => runLocked(sessionId, body))
  }

  async function runLocked(sessionId, body) {
    const events = await readSessionEvents(sessionId)
    const view = messageOps.buildMessageView(events)
    const planned = messageOps.planMessageOperation(view, { op: body.op, turn: body.turn, text: body.text, guidance: body.guidance })
    if (!planned.ok) throw new CardError(400, planned.code || 'tavern/bad-message-op', planned.message || '消息操作不合法')
    const plan = planned.plan
    const controller = getController()
    if (!controller || typeof controller.fork !== 'function') throw new CardError(503, 'tavern/fork-unavailable', 'Host 没有可用的会话分叉服务（sessionController.fork）')
    if (typeof controller.prompt !== 'function') throw new CardError(503, 'tavern/session-sender-unavailable', 'Host 没有可用的会话发送服务')
    const operation = branchStore.createOperation({
      sourceSessionId: sessionId, op: plan.op, targetTurn: plan.targetTurn ?? null, forkAtSeq: plan.forkAtSeq,
      label: plan.label, promptText: plan.promptText, guidance: plan.guidance || '', status: 'forking',
    })
    let childSessionId = ''
    try {
      const forkRequest = { sessionId }
      if (Number.isInteger(plan.forkAtSeq)) forkRequest.atSeq = plan.forkAtSeq
      const forked = await controller.fork(forkRequest)
      childSessionId = typeof forked?.sessionId === 'string' ? forked.sessionId : ''
      if (!validSessionId(childSessionId)) throw new Error('fork 未返回合法的新会话 id')
    } catch (error) {
      const message = String(error?.message ?? error)
      branchStore.updateOperation(operation.id, { status: 'failed', stage: 'fork', error: message })
      emit('warn', '消息操作分叉失败（原会话未改动）：' + plan.op + ' / ' + sessionId + ' → ' + message)
      throw new CardError(502, 'tavern/fork-failed', '创建新分支失败，原会话未受影响：' + message, { status: 'failed', stage: 'fork', operationId: operation.id, sourceSessionId: sessionId, sourceIntact: true })
    }
    const source = conversationSourceOf(sessionId)
    inheritContextBinding(sessionId, childSessionId)
    try { recordConversationForBranch(source, childSessionId) } catch (error) { emit('warn', '新分支写入卡对话列表失败：' + String(error?.message ?? error)) }
    let memoryCopy = null
    try { memoryCopy = memoryStore.copyBranchMemory(sessionId, childSessionId, { cutSeq: Number.isInteger(plan.forkAtSeq) ? plan.forkAtSeq : Number.MAX_SAFE_INTEGER }) } catch (error) { emit('warn', '新分支复制记忆失败（新分支从空记忆开始）：' + String(error?.message ?? error)) }
    let family = null
    let variant = null
    let familyReuse = null
    try {
      if (plan.op !== 'continue') {
        const existing = branchStore.familiesForSession(sessionId).find(item => item.targetTurn === plan.targetTurn && item.op !== 'continue')
        if (existing) familyReuse = existing.id
      }
      const key = messageOps.familyKeyForPlan(sessionId, plan)
      family = familyReuse ? branchStore.getFamily(familyReuse) : branchStore.ensureFamily({ key, sourceSessionId: sessionId, cutSeq: plan.forkAtSeq, op: plan.op, targetTurn: plan.targetTurn ?? null, includeSource: plan.op !== 'continue' })
      if (!family) family = branchStore.ensureFamily({ key, sourceSessionId: sessionId, cutSeq: plan.forkAtSeq, op: plan.op, targetTurn: plan.targetTurn ?? null, includeSource: plan.op !== 'continue' })
      branchStore.registerBranch({ sessionId: childSessionId, parentSessionId: sessionId, cutSeq: plan.forkAtSeq, familyId: family.id, op: plan.op, targetTurn: plan.targetTurn ?? null, label: plan.label, guidance: plan.guidance || '', status: 'pending', operationId: operation.id })
      variant = branchStore.addVariant(family.id, { sessionId: childSessionId, origin: 'generated', op: plan.op, label: plan.label, status: 'pending' })
    } catch (error) { emit('warn', '记录版本族/分支谱系失败（分支本身已创建）：' + String(error?.message ?? error)) }
    branchStore.updateOperation(operation.id, { childSessionId, familyId: family?.id ?? null, variantIndex: variant?.index ?? null, stage: 'sending' })
    let accepted = false
    let message = ''
    try {
      const result = await controller.prompt({ requestId: randomUUID(), sessionId: childSessionId, mode: 'queue', content: [{ type: 'text', text: plan.promptText }] }, new AbortController().signal)
      accepted = result?.accepted === true
      if (!accepted) throw new Error('prompt 未被接受')
    } catch (error) {
      message = String(error?.message ?? error)
      await branchStore.updateOperation(operation.id, { status: 'failed', stage: 'send', error: message })
      await branchStore.updateBranch(childSessionId, { status: 'failed', error: message })
      const failedOp = branchStore.getOperation(operation.id)
      branchVariantStatusForOperation({ ...failedOp, familyId: family?.id ?? failedOp.familyId, childSessionId }, false)
      emit('warn', '消息操作发送失败（新分支保留，可重试或忽略）：' + operation.id + ' → ' + message)
      throw new CardError(502, 'tavern/send-failed', '新分支已创建，但发送没有通过：' + message + '。可重试该操作，原分支未受影响。', { status: 'failed', stage: 'send', operationId: operation.id, sourceSessionId: sessionId, childSessionId, childIntact: true, sourceIntact: true, familyId: family?.id ?? null, variantIndex: variant?.index ?? null, variantCount: variant?.count ?? null, memoryCopied: memoryCopy?.state?.count ?? 0 })
    }
    const acceptedAt = stamp()
    branchStore.updateOperation(operation.id, { status: 'accepted', stage: 'sent', acceptedAt, error: '' })
    await branchStore.updateBranch(childSessionId, { status: 'running', error: '' })
    branchVariantStatusForOperation({ ...operation, status: 'accepted', familyId: family?.id ?? null, childSessionId }, true)
    emit('info', '消息操作已启动：' + operation.id + ' ' + plan.op + ' ' + sessionId + ' → ' + childSessionId + '（' + plan.label + '）')
    return { ok: true, status: 'accepted', operationId: operation.id, op: plan.op, label: plan.label, sourceSessionId: sessionId, childSessionId, forkAtSeq: plan.forkAtSeq, sourceIntact: true, familyId: family?.id ?? null, variantIndex: variant?.index ?? null, variantCount: variant?.count ?? null, memoryCopied: memoryCopy?.state?.count ?? 0, guidancePending: typeof plan.guidance === 'string' && plan.guidance.trim() !== '' }
  }

  async function retry(input = {}) {
    const body = input !== null && typeof input === 'object' ? input : {}
    const operationId = typeof body.operationId === 'string' ? body.operationId : ''
    // 按 operation 串行：重复点击 retry 时第二个调用等第一个写完 accepted 后重读，只会得到 alreadyAccepted。
    return withLock('operation:' + operationId, () => retryLocked(operationId))
  }

  async function retryLocked(operationId) {
    const operation = branchStore.getOperation(operationId)
    if (operation === null) throw new CardError(404, 'tavern/operation-not-found', '找不到操作记录：' + operationId)
    if (!validSessionId(operation.childSessionId)) throw new CardError(409, 'tavern/not-retryable', '该操作尚未创建分支，原会话未受影响；请重新执行一次操作。', { status: operation.status || 'failed', operationId })
    // 只有「prompt 受理前」的发送失败能重试。已受理（acceptedAt 存在）之后即使模型失败也不得再次 prompt，否则会在同一子会话重复追加同一提问。
    if (operation.status !== 'failed' || operation.stage !== 'send' || operation.acceptedAt) return { ok: true, status: operation.status, operationId, childSessionId: operation.childSessionId, alreadyAccepted: typeof operation.acceptedAt === 'string' && operation.acceptedAt !== '', message: '只有发送前失败的操作用本接口重试；已受理的操作请查看分支消息或重新生成。' }
    const controller = getController()
    if (!controller || typeof controller.prompt !== 'function') throw new CardError(503, 'tavern/session-sender-unavailable', 'Host 没有可用的会话发送服务')
    try {
      const result = await controller.prompt({ requestId: randomUUID(), sessionId: operation.childSessionId, mode: 'queue', content: [{ type: 'text', text: operation.promptText }] }, new AbortController().signal)
      if (result?.accepted !== true) throw new Error('prompt 未被接受')
      branchStore.updateOperation(operationId, { status: 'accepted', stage: 'sent', acceptedAt: stamp(), error: '' })
      await branchStore.updateBranch(operation.childSessionId, { status: 'running', error: '' })
      branchVariantStatusForOperation({ ...operation, status: 'accepted' }, true)
      return { ok: true, status: 'accepted', operationId, childSessionId: operation.childSessionId, sourceSessionId: operation.sourceSessionId }
    } catch (error) {
      const message = String(error?.message ?? error)
      branchStore.updateOperation(operationId, { status: 'failed', stage: 'send', error: message })
      await branchStore.updateBranch(operation.childSessionId, { status: 'failed', error: message })
      branchVariantStatusForOperation({ ...operation, error: message }, false)
      throw new CardError(502, 'tavern/send-failed', '重试发送仍未通过：' + message, { status: 'failed', stage: 'send', operationId, childSessionId: operation.childSessionId, sourceSessionId: operation.sourceSessionId, childIntact: true, sourceIntact: true })
    }
  }

  async function cancel(input = {}) {
    const body = input !== null && typeof input === 'object' ? input : {}
    const opInput = typeof body.operationId === 'string' && body.operationId !== '' ? body.operationId : ''
    const sessionInput = typeof body.sessionId === 'string' ? body.sessionId : ''
    const key = opInput !== '' ? 'operation:' + opInput : 'session:' + sessionInput
    return withLock(key, () => cancelLocked(body))
  }

  async function cancelLocked(body) {
    let operation = typeof body.operationId === 'string' && body.operationId !== '' ? branchStore.getOperation(body.operationId) : null
    let sessionId = typeof body.sessionId === 'string' ? body.sessionId : (operation?.childSessionId ?? '')
    if (!validSessionId(sessionId)) throw new CardError(400, 'tavern/bad-session', '会话 id 不合法')
    const controller = getController()
    if (!controller || typeof controller.cancel !== 'function') throw new CardError(503, 'tavern/cancel-unavailable', 'Host 没有可用的取消生成服务')
    try {
      const result = controller.cancel({ sessionId })
      const accepted = result?.accepted !== false
      if (operation !== null) {
        operation = branchStore.updateOperation(operation.id, { status: 'cancelled', stage: 'cancelled', cancelRequested: true, cancelledAt: stamp() })
        await branchStore.updateBranch(sessionId, { status: 'cancelled' })
        branchVariantStatusForOperation(operation, false, 'cancelled')
      } else {
        await branchStore.updateBranch(sessionId, { status: 'cancelled' })
      }
      emit('info', '请求取消生成：' + sessionId + '（accepted=' + accepted + '）')
      return { ok: true, cancelled: true, accepted, sessionId, operationId: operation?.id ?? null }
    } catch (error) {
      const message = String(error?.message ?? error)
      if (operation !== null) branchStore.updateOperation(operation.id, { cancelError: message })
      emit('warn', '取消失败：' + sessionId + ' → ' + message)
      throw new CardError(502, 'tavern/cancel-failed', '取消失败（会话可能已空闲或不存在）：' + message, { cancelled: false, sessionId, operationId: operation?.id ?? null })
    }
  }

  async function status(operationId) {
    // 与 retry/cancel 共用同一 operation 锁：状态派生写回不会覆盖刚写入的 accepted/cancelled。
    return withLock('operation:' + operationId, () => statusLocked(operationId))
  }

  async function statusLocked(operationId) {
    let operation = branchStore.getOperation(operationId)
    if (operation === null) throw new CardError(404, 'tavern/operation-not-found', '找不到操作记录：' + operationId)
    let child = null
    if (validSessionId(operation.childSessionId)) {
      try {
        const events = await readSessionEvents(operation.childSessionId)
        const view = messageOps.buildMessageView(events)
        const last = view.floors.length > 0 ? view.floors[view.floors.length - 1] : null
        child = { lastSeq: view.lastSeq, lastCompletedSeq: view.lastCompletedSeq, hasRunning: view.hasRunning, lastFloorStatus: last?.status ?? null, floors: view.floors.length }
        const derived = operationObservedStatus(operation, view)
        const observed = derived ?? operation.status
        if (observed !== operation.status) {
          const patch = { status: observed }
          if (observed === 'failed' && last?.status === 'failed') { patch.stage = 'generate'; patch.error = '模型生成失败（' + String(last.reason || 'error') + '）' }
          else if (observed === 'done') patch.stage = 'done'
          else if (observed === 'interrupted') { patch.stage = 'generate'; patch.error = '生成被中断（权威历史保留半截回复）；可重新生成新版本' }
          operation = branchStore.updateOperation(operation.id, patch)
          await branchStore.updateBranch(operation.childSessionId, { status: observed, ...(patch.error ? { error: patch.error } : {}) })
          branchVariantStatusForOperation(operation, observed === 'running' || observed === 'done', observed)
        }
      } catch (error) { child = { error: String(error?.message ?? error) } }
    }
    return { ok: true, operation: branchStore.getOperation(operationId), child }
  }

  function memoryList(sessionId) {
    if (!validSessionId(sessionId)) throw new CardError(400, 'tavern/bad-session', '会话 id 不合法')
    return { ok: true, ...memoryStore.list(sessionId), kinds: MEMORY_KINDS }
  }

  async function saveMemory(input = {}) {
    const body = input !== null && typeof input === 'object' ? input : {}
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
    if (!validSessionId(sessionId)) throw new CardError(400, 'tavern/bad-session', '会话 id 不合法')
    return withLock('memory:' + sessionId, () => saveMemoryLocked(sessionId, body))
  }

  async function saveMemoryLocked(sessionId, body) {
    const entryInput = {}
    for (const key of ['id', 'kind', 'title', 'text', 'tags', 'sourceRefs', 'introducedAtSeq', 'pinned', 'createdAt']) if (body[key] !== undefined) entryInput[key] = body[key]
    const existingEntry = typeof entryInput.id === 'string' && entryInput.id !== '' ? (memoryStore.list(sessionId).entries.find(e => e.id === entryInput.id) ?? null) : null
    if (existingEntry === null) {
      const explicitSeq = Number.isInteger(entryInput.introducedAtSeq) && entryInput.introducedAtSeq >= 0 ? entryInput.introducedAtSeq : body.atSeq
      entryInput.introducedAtSeq = await resolveIntroducedAtSeq(sessionId, explicitSeq)
    }
    let saved
    try { saved = memoryStore.saveEntry(sessionId, entryInput) } catch (error) {
      if (error instanceof Error && error.status) throw new CardError(error.status, error.code || 'tavern/bad-memory-entry', String(error.message || error))
      throw new CardError(400, 'tavern/bad-memory-entry', String(error?.message ?? error))
    }
    return { ok: true, entry: saved.entry, memory: saved.state }
  }

  async function deleteMemory(input = {}) {
    const body = input !== null && typeof input === 'object' ? input : {}
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
    if (!validSessionId(sessionId)) throw new CardError(400, 'tavern/bad-session', '会话 id 不合法')
    const result = await withLock('memory:' + sessionId, () => memoryStore.deleteEntry(sessionId, body.id))
    return { ok: true, deleted: result.deleted, memory: result.state }
  }

  async function searchMemory(input = {}) {
    const body = input !== null && typeof input === 'object' ? input : {}
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
    if (!validSessionId(sessionId)) throw new CardError(400, 'tavern/bad-session', '会话 id 不合法')
    const query = (typeof body.query === 'string' ? body.query : '').slice(0, 2000)
    const includeHistory = body.includeHistory !== '0' && body.includeHistory !== false
    const limitMemory = Math.min(20, Math.max(0, Number(body.limitMemory ?? 5) || 0))
    const limitHistory = Math.min(20, Math.max(0, Number(body.limitHistory ?? 6) || 0))
    const memory = memoryStore.list(sessionId).entries
    let messages = []
    let historyError = ''
    if (includeHistory && query.trim() !== '') {
      try {
        const view = messageOps.buildMessageView(await readSessionEvents(sessionId))
        messages = view.messages.map(item => ({ id: item.id, role: item.role, text: item.text, seq: item.seq, turn: item.turn, floor: item.floor }))
      } catch (error) { historyError = String(error?.message ?? error) }
    }
    let result
    try { result = retrieveMemory({ entries: memory, messages }, query, { limitMemory, limitHistory }) } catch (error) { throw new CardError(500, 'tavern/memory-search-failed', '记忆检索失败：' + String(error?.message ?? error)) }
    return { ok: true, sessionId, ...result, query: query.trim(), historyError, counts: { ...(result.counts || {}), memoryEntries: memory.length, historyMessages: messages.length } }
  }

  return { messages, run, retry, cancel, status, memoryList, saveMemory, deleteMemory, searchMemory, operationObservedStatus, branchVariantStatusForOperation }
}
