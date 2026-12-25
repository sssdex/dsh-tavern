/**
 * M2 持久层：每会话/分支的记忆笔记 + 分支谱系/版本族 + 消息操作记录。
 * 落在 contextDir 下（默认与 M1 资料库同目录）：
 *   memory/<sha256(sessionId)>.json  每个分支自己的记忆条目
 *   branches.json                    分支记录与旧回复版本族
 *   operations.json                  最近的消息级操作（失败/取消/恢复用）
 * 所有写入临时文件 + rename，覆盖前留 .bak；只同步小文件 I/O。
 */
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync, copyFileSync, readdirSync, unlinkSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { randomUUID, randomBytes, createHash } from 'node:crypto'
import { StoreError, validSessionId } from './tavern-store.mjs'
import { normalizeMemoryEntry, normalizeMemoryState, splitMemoryByCut, validateSummaryRefs } from './memory.mjs'

export const MEMORY_STATE_VERSION = 1
export const BRANCH_STATE_VERSION = 1
export const MAX_BRANCHES = 5000
export const MAX_OPERATIONS = 1000
export const MAX_ENTRIES_PER_BRANCH = 2000

function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)) }
function nowOf(now) { try { const v = now(); if (v instanceof Date) return v.toISOString(); if (typeof v === 'string' && v) return v } catch {} return new Date().toISOString() }

export function createMemoryStore({ contextDir, now = () => new Date().toISOString(), log = () => {} } = {}) {
  if (typeof contextDir !== 'string' || contextDir === '') throw new TypeError('contextDir is required')
  const root = join(resolve(contextDir), 'memory')
  const corrupt = new Set()
  const warn = message => { try { log('warn', message) } catch {} }

  function fileOf(sessionId) {
    const digest = createHash('sha256').update(String(sessionId), 'utf8').digest('hex')
    return join(root, digest + '.json')
  }
  function atomicWriteJson(file, value) {
    mkdirSync(dirname(file), { recursive: true })
    if (existsSync(file)) { try { copyFileSync(file, file + '.bak') } catch {} }
    const tmp = file + '.' + process.pid + '.' + Date.now() + '.' + randomBytes(3).toString('hex') + '.tmp'
    writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
  }
  function readJson(file, fallback) {
    let text
    try { text = readFileSync(file, 'utf8') } catch { corrupt.delete(file); return clone(fallback) }
    try { return JSON.parse(text) } catch {
      if (!corrupt.has(file)) { corrupt.add(file); warn('记忆文件损坏，已按空分支处理：' + file) }
      return clone(fallback)
    }
  }
  function emptyState(sessionId) {
    return { version: MEMORY_STATE_VERSION, sessionId, parentSessionId: null, cutSeq: null, createdAt: '', updatedAt: '', entries: [] }
  }
  function readState(sessionId) {
    if (!validSessionId(sessionId)) throw new StoreError(400, 'tavern/bad-session', '会话 id 不合法')
    const raw = readJson(fileOf(sessionId), null)
    const base = emptyState(sessionId)
    if (!isObject(raw)) return base
    let normalized
    try { normalized = normalizeMemoryState(raw) } catch { normalized = { version: 1, entries: [] } }
    base.entries = Array.isArray(normalized.entries) ? normalized.entries : []
    if (typeof raw.parentSessionId === 'string' && validSessionId(raw.parentSessionId)) base.parentSessionId = raw.parentSessionId
    if (Number.isInteger(raw.cutSeq) && raw.cutSeq >= 0) base.cutSeq = raw.cutSeq
    if (typeof raw.createdAt === 'string') base.createdAt = raw.createdAt
    if (typeof raw.updatedAt === 'string') base.updatedAt = raw.updatedAt
    return base
  }
  function list(sessionId) {
    const state = readState(sessionId)
    return { ...clone(state), count: state.entries.length }
  }
  function saveEntry(sessionId, input) {
    if (!validSessionId(sessionId)) throw new StoreError(400, 'tavern/bad-session', '会话 id 不合法')
    if (!isObject(input)) throw new StoreError(400, 'tavern/bad-memory-entry', '记忆条目必须是对象')
    const state = readState(sessionId)
    const stamp = nowOf(now)
    let normalized
    const candidateId = typeof input.id === 'string' && input.id !== '' ? input.id : ''
    const existingIndex = candidateId !== '' ? state.entries.findIndex(e => e.id === candidateId) : -1
    if (existingIndex >= 0) {
      const previous = state.entries[existingIndex]
      // 先合并旧值再规范化：API 局部更新（只传 id/title 等）不必重传 text，也不会用默认空数组/0 覆盖旧 tags/sourceRefs/introducedAtSeq。
      try { normalized = normalizeMemoryEntry({ ...previous, ...input, id: previous.id, createdAt: previous.createdAt || stamp, updatedAt: stamp }) } catch (error) { throw new StoreError(400, 'tavern/bad-memory-entry', String(error?.message ?? error)) }
      normalized.id = previous.id
      normalized.createdAt = previous.createdAt || stamp
      normalized.updatedAt = stamp
      // 先校验候选再写盘：把普通笔记改成摘要却没填引用、或清空摘要引用时，保留旧条目原样不动。
      if (normalized.kind === 'summary' && !validateSummaryRefs(normalized)) throw new StoreError(400, 'tavern/summary-needs-sources', '摘要条目必须带至少一条来源引用（sourceRefs），不能只有不可见的无源摘要')
      state.entries[existingIndex] = normalized
    } else {
      try { normalized = normalizeMemoryEntry(input) } catch (error) { throw new StoreError(400, 'tavern/bad-memory-entry', String(error?.message ?? error)) }
      if (normalized.kind === 'summary' && !validateSummaryRefs(normalized)) throw new StoreError(400, 'tavern/summary-needs-sources', '摘要条目必须带至少一条来源引用（sourceRefs），不能只有不可见的无源摘要')
      if (state.entries.length >= MAX_ENTRIES_PER_BRANCH) throw new StoreError(409, 'tavern/too-many-memory-entries', '本分支记忆条目已达上限 ' + MAX_ENTRIES_PER_BRANCH)
      const id = typeof normalized.id === 'string' ? normalized.id : 'mem-' + randomUUID()
      normalized = { ...normalized, id, createdAt: normalized.createdAt || stamp, updatedAt: stamp }
      state.entries.push(normalized)
    }
    state.sessionId = sessionId
    state.version = MEMORY_STATE_VERSION
    state.createdAt = state.createdAt || stamp
    state.updatedAt = stamp
    atomicWriteJson(fileOf(sessionId), state)
    return { entry: clone(normalized), state: { ...clone(state), count: state.entries.length } }
  }
  function deleteEntry(sessionId, id) {
    if (!validSessionId(sessionId)) throw new StoreError(400, 'tavern/bad-session', '会话 id 不合法')
    if (typeof id !== 'string' || id === '') throw new StoreError(400, 'tavern/bad-memory-entry', '缺少记忆条目 id')
    const state = readState(sessionId)
    const index = state.entries.findIndex(e => e.id === id)
    if (index < 0) throw new StoreError(404, 'tavern/memory-entry-not-found', '找不到这条记忆：' + id)
    state.entries.splice(index, 1)
    if (state.entries.length === 0 && !state.createdAt) return { deleted: id, state: { ...clone(state), count: 0 } }
    state.updatedAt = nowOf(now)
    state.createdAt = state.createdAt || state.updatedAt
    atomicWriteJson(fileOf(sessionId), state)
    return { deleted: id, state: { ...clone(state), count: state.entries.length } }
  }
  /**
   * 分支从切点复制记忆：只复制父分支 introducedAtSeq <= cutSeq 的条目，之后父子各自独立文件。
   * 若子分支已有记忆文件则不覆盖（幂等）。
   */
  function copyBranchMemory(parentSessionId, childSessionId, { cutSeq, inherited = false } = {}) {
    if (!validSessionId(parentSessionId)) throw new StoreError(400, 'tavern/bad-session', '父会话 id 不合法')
    if (!validSessionId(childSessionId)) throw new StoreError(400, 'tavern/bad-session', '子会话 id 不合法')
    if (parentSessionId === childSessionId) throw new StoreError(400, 'tavern/bad-memory-copy', '不能从自身复制记忆')
    if (existsSync(fileOf(childSessionId))) return { copied: false, state: { ...clone(readState(childSessionId)), count: readState(childSessionId).entries.length } }
    const parent = readState(parentSessionId)
    const cut = Number.isInteger(cutSeq) && cutSeq >= 0 ? cutSeq : Number.MAX_SAFE_INTEGER
    const entries = splitMemoryByCut(parent.entries, cut)
    const stamp = nowOf(now)
    const state = { version: MEMORY_STATE_VERSION, sessionId: childSessionId, parentSessionId, cutSeq: Number.isInteger(cutSeq) && cutSeq >= 0 ? cutSeq : null, inherited, createdAt: stamp, updatedAt: stamp, entries }
    if (entries.length > 0 || parent.createdAt) atomicWriteJson(fileOf(childSessionId), state)
    return { copied: true, state: { ...clone(state), count: entries.length } }
  }
  function stats() {
    let files = []
    try { files = readdirSync(root).filter(name => /^[0-9a-f]{64}\.json$/.test(name)) } catch { files = [] }
    return { memoryDir: root, branches: files.length, corrupt: [...corrupt] }
  }
  function removeMemoryFile(sessionId) { // 仅测试/内部清理用
    try { unlinkSync(fileOf(sessionId)) } catch { return false }
    return true
  }
  return { memoryDir: root, list, saveEntry, deleteEntry, copyBranchMemory, stats, removeMemoryFile }
}

export function createBranchStore({ contextDir, now = () => new Date().toISOString(), log = () => {} } = {}) {
  if (typeof contextDir !== 'string' || contextDir === '') throw new TypeError('contextDir is required')
  const root = resolve(contextDir)
  const branchesFile = join(root, 'branches.json')
  const opsFile = join(root, 'operations.json')
  const corrupt = new Set()
  const warn = message => { try { log('warn', message) } catch {} }
  function atomicWriteJson(file, value) {
    mkdirSync(dirname(file), { recursive: true })
    if (existsSync(file)) { try { copyFileSync(file, file + '.bak') } catch {} }
    const tmp = file + '.' + process.pid + '.' + Date.now() + '.' + randomBytes(3).toString('hex') + '.tmp'
    writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
  }
  function readJson(file, fallback) {
    let text
    try { text = readFileSync(file, 'utf8') } catch { corrupt.delete(file); return clone(fallback) }
    try { return JSON.parse(text) } catch {
      if (!corrupt.has(file)) { corrupt.add(file); warn('分支记录损坏，已按空记录处理：' + file) }
      return clone(fallback)
    }
  }
  const emptyBranches = () => ({ version: BRANCH_STATE_VERSION, branches: {}, families: {} })
  const emptyOps = () => ({ version: BRANCH_STATE_VERSION, operations: {} })
  function readBranches() {
    const raw = readJson(branchesFile, emptyBranches())
    const out = emptyBranches()
    if (isObject(raw?.branches)) for (const [sid, value] of Object.entries(raw.branches)) { if (validSessionId(sid) && isObject(value)) out.branches[sid] = value }
    if (isObject(raw?.families)) for (const [fid, value] of Object.entries(raw.families)) { if (isObject(value) && Array.isArray(value.variants)) out.families[fid] = value }
    return out
  }
  function readOps() {
    const raw = readJson(opsFile, emptyOps())
    return isObject(raw?.operations) ? { version: BRANCH_STATE_VERSION, operations: { ...raw.operations } } : emptyOps()
  }
  function familyIdFor(key) { return 'fam-' + createHash('sha256').update(String(key), 'utf8').digest('hex').slice(0, 16) }
  /**
   * 取或建旧回复版本族。includeSource=true 时把源会话作为 variant 0（原回复），否则只装新分支（续写族）。
   * reuseFamilyId 供 Host 在已有版本族的子分支上继续重写时并回同一族。
   */
  function ensureFamily({ key, sourceSessionId, cutSeq = null, op = '', targetTurn = null, includeSource = false, reuseFamilyId = null } = {}) {
    if (typeof key !== 'string' || key === '') throw new StoreError(400, 'tavern/bad-family', '缺少版本族 key')
    if (!validSessionId(sourceSessionId)) throw new StoreError(400, 'tavern/bad-session', '会话 id 不合法')
    const state = readBranches()
    const stamp = nowOf(now)
    let family = null
    if (typeof reuseFamilyId === 'string' && Object.hasOwn(state.families, reuseFamilyId)) family = state.families[reuseFamilyId]
    if (family === null) {
      const fid = familyIdFor(key)
      if (Object.hasOwn(state.families, fid)) family = state.families[fid]
      else {
        family = { id: fid, key, sourceSessionId, cutSeq, op, targetTurn, createdAt: stamp, variants: [] }
        if (Object.keys(state.families).length >= MAX_BRANCHES) throw new StoreError(409, 'tavern/too-many-families', '版本族数量已达上限')
        state.families[fid] = family
      }
    }
    if (includeSource && family.variants.length === 0 && !family.variants.some(v => v.sessionId === sourceSessionId)) {
      family.variants.push({ sessionId: sourceSessionId, origin: 'original', op: 'original', label: '原回复', createdAt: stamp, status: 'ready' })
    }
    // 清理同 key 旧族若 reuse 未命中已有 state.families[fid] 的情况
    atomicWriteJson(branchesFile, state)
    return clone(family)
  }
  function addVariant(familyId, variant) {
    if (!isObject(variant) || !validSessionId(variant.sessionId)) throw new StoreError(400, 'tavern/bad-variant', '分支 variant 不合法')
    const state = readBranches()
    const family = state.families[familyId]
    if (!isObject(family)) throw new StoreError(404, 'tavern/family-not-found', '找不到版本族：' + familyId)
    let existingIndex = family.variants.findIndex(v => v.sessionId === variant.sessionId)
    const stamp = nowOf(now)
    let entry
    if (existingIndex >= 0) {
      entry = { ...family.variants[existingIndex], ...variant, createdAt: family.variants[existingIndex].createdAt || stamp }
      family.variants[existingIndex] = entry
    } else {
      entry = { sessionId: variant.sessionId, origin: variant.origin || 'generated', op: variant.op || '', label: variant.label || '', createdAt: variant.createdAt || stamp, status: variant.status || 'ready', ...(variant.error ? { error: String(variant.error).slice(0, 500) } : {}) }
      family.variants.push(entry)
      existingIndex = family.variants.length - 1
    }
    atomicWriteJson(branchesFile, state)
    return { family: clone(family), index: existingIndex, count: family.variants.length, variant: clone(entry) }
  }
  function registerBranch({ sessionId, parentSessionId, cutSeq = null, familyId = null, op = '', targetTurn = null, label = '', guidance = '', status = 'ready', operationId = null } = {}) {
    if (!validSessionId(sessionId)) throw new StoreError(400, 'tavern/bad-session', '会话 id 不合法')
    if (!validSessionId(parentSessionId)) throw new StoreError(400, 'tavern/bad-session', '父会话 id 不合法')
    const state = readBranches()
    const stamp = nowOf(now)
    if (!Object.hasOwn(state.branches, sessionId)) {
      if (Object.keys(state.branches).length >= MAX_BRANCHES) throw new StoreError(409, 'tavern/too-many-branches', '分支记录已达上限 ' + MAX_BRANCHES)
      state.branches[sessionId] = {
        sessionId, parentSessionId, cutSeq: Number.isInteger(cutSeq) ? cutSeq : null, familyId: familyId || null,
        op: typeof op === 'string' ? op : '', targetTurn: Number.isInteger(targetTurn) ? targetTurn : null,
        label: typeof label === 'string' ? label.slice(0, 200) : '', status: typeof status === 'string' ? status : 'ready',
        operationId: typeof operationId === 'string' ? operationId : null,
        guidance: typeof guidance === 'string' ? guidance.trim().slice(0, 4000) : '',
        guidanceConsumed: false, createdAt: stamp, updatedAt: stamp,
      }
      atomicWriteJson(branchesFile, state)
    }
    return clone(state.branches[sessionId])
  }
  function getBranch(sessionId) {
    if (!validSessionId(sessionId)) return null
    const state = readBranches()
    return Object.hasOwn(state.branches, sessionId) ? clone(state.branches[sessionId]) : null
  }
  function updateBranch(sessionId, patch) {
    if (!validSessionId(sessionId)) throw new StoreError(400, 'tavern/bad-session', '会话 id 不合法')
    const state = readBranches()
    const record = state.branches[sessionId]
    if (!isObject(record)) return null
    if (typeof patch.status === 'string') record.status = patch.status
    if (typeof patch.guidanceConsumed === 'boolean') record.guidanceConsumed = patch.guidanceConsumed
    if (typeof patch.error === 'string') record.error = patch.error.slice(0, 500)
    record.updatedAt = nowOf(now)
    atomicWriteJson(branchesFile, state)
    return clone(record)
  }
  function guidanceFor(sessionId) {
    const branch = getBranch(sessionId)
    if (branch === null || branch.guidanceConsumed === true || typeof branch.guidance !== 'string' || branch.guidance.trim() === '') return ''
    return branch.guidance.trim()
  }
  function consumeGuidance(sessionId) {
    const branch = getBranch(sessionId)
    if (branch === null || branch.guidanceConsumed === true) return false
    updateBranch(sessionId, { guidanceConsumed: true })
    return true
  }
  function getFamily(familyId) {
    const state = readBranches()
    return isObject(state.families[familyId]) ? clone(state.families[familyId]) : null
  }
  function familiesForSession(sessionId) {
    if (!validSessionId(sessionId)) return []
    const state = readBranches()
    const out = []
    for (const family of Object.values(state.families)) {
      const index = family.variants.findIndex(v => v.sessionId === sessionId)
      if (index >= 0) out.push({ ...clone(family), currentIndex: index })
    }
    out.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || String(a.id).localeCompare(String(b.id)))
    return out
  }
  function createOperation(input) {
    if (!isObject(input)) throw new StoreError(400, 'tavern/bad-operation', '操作记录必须是对象')
    const state = readOps()
    const stamp = nowOf(now)
    const id = typeof input.id === 'string' && /^op-[a-z0-9-]{6,64}$/.test(input.id) ? input.id : 'op-' + randomUUID()
    const record = { ...input, id, status: typeof input.status === 'string' ? input.status : 'planned', createdAt: stamp, updatedAt: stamp }
    for (const key of ['sourceSessionId', 'childSessionId']) if (record[key] !== undefined && record[key] !== null && !validSessionId(record[key])) throw new StoreError(400, 'tavern/bad-operation', key + ' 不合法')
    state.operations[id] = record
    const ids = Object.keys(state.operations)
    if (ids.length > MAX_OPERATIONS) {
      ids.sort((a, b) => String(state.operations[a].createdAt || '').localeCompare(String(state.operations[b].createdAt || '')))
      for (const old of ids.slice(0, ids.length - MAX_OPERATIONS)) delete state.operations[old]
    }
    atomicWriteJson(opsFile, state)
    return clone(record)
  }
  function updateOperation(id, patch) {
    if (typeof id !== 'string' || id === '') throw new StoreError(400, 'tavern/bad-operation', '缺少操作 id')
    const state = readOps()
    const record = state.operations[id]
    if (!isObject(record)) throw new StoreError(404, 'tavern/operation-not-found', '找不到操作记录：' + id)
    for (const [key, value] of Object.entries(patch || {})) {
      if (key === 'id' || key === 'createdAt') continue
      if (value === undefined) continue
      record[key] = typeof value === 'string' ? value.slice(0, 4000) : value
    }
    record.updatedAt = nowOf(now)
    atomicWriteJson(opsFile, state)
    return clone(record)
  }
  function getOperation(id) {
    const state = readOps()
    return typeof id === 'string' && Object.hasOwn(state.operations, id) ? clone(state.operations[id]) : null
  }
  function diagnostics() { return { contextDir: root, corrupt: [...corrupt] } }
  return { contextDir: root, ensureFamily, addVariant, registerBranch, getBranch, updateBranch, guidanceFor, consumeGuidance, getFamily, familiesForSession, createOperation, updateOperation, getOperation, diagnostics }
}
