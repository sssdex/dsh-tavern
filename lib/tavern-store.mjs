/**
 * M1 上下文资料库与会话绑定的持久层（零第三方依赖，同步 I/O）。
 *
 * 落点全部在 contextDir 下，不写入 state.json：
 *   bindings.json       每会话绑定（卡/版本/世界书/人设/Guide/提示词预设）
 *   personas.json       用户人设库
 *   worldbooks/<id>.json 每本独立世界书一个文件（原始 book 原样保存，未知字段不丢）
 *   prompt-presets.json 自定义提示词预设（内置预设由 lib/tavern-context.mjs 提供）
 *
 * 所有写操作：临时文件 + rename；覆盖前保留 .bak。读损坏文件时回退为空库并记 warning。
 */
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync, copyFileSync, readdirSync, unlinkSync } from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import { randomUUID, randomBytes } from 'node:crypto'
import { normalizeWorldbook } from './worldbook.mjs'
import {
  normalizePersona,
  normalizeGuide,
  normalizePromptPreset,
  listPromptPresets,
} from './tavern-context.mjs'

export class StoreError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'StoreError'
    this.status = status
    this.code = code
  }
}

const CARD_ID_RE = /^[^\\/:*?"<>|\u0000-\u001f]+-[0-9a-f]{6}$/
const VERSION_ID_RE = /^v-[a-z0-9-]+$/
const PERSONA_ID_RE = /^per-[a-z0-9-]{4,64}$/
const WORLDBOOK_ID_RE = /^wb-[a-z0-9-]{4,64}$/
const SESSION_ID_MAX = 200
export const MAX_PERSONAS = 200
export const MAX_WORLDBOOKS = 200
export const MAX_WORLDBOOK_CHARS = 2_000_000
export const MAX_CUSTOM_PRESETS = 50
export const MAX_BINDINGS = 5000
export const MAX_BOUND_WORLDBOOKS = 16
export const MAX_GUIDE_CHARS = 40000
export const MAX_PERSONA_TEXT_CHARS = 40000

function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)) }

export function validSessionId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= SESSION_ID_MAX && !/\s/.test(value) && !/[\u0000-\u001f]/.test(value)
}

function assertSessionId(value) {
  if (!validSessionId(value)) throw new StoreError(400, 'tavern/bad-session', '会话 id 不合法')
  return value
}

function nowIso(now) {
  try {
    const value = now()
    if (value instanceof Date) return value.toISOString()
    if (typeof value === 'string' && value !== '') return value
  } catch {}
  return new Date().toISOString()
}

export function defaultBinding() {
  return {
    cardId: '',
    cardVersionId: null,
    embeddedWorldbook: true,
    worldbookIds: [],
    personaId: null,
    personaOverride: null,
    guide: { enabled: false, text: '' },
    promptPresetId: 'balanced',
    agentPreset: '',
    updatedAt: '',
  }
}

function tolerantBinding(raw) {
  const base = defaultBinding()
  if (!isObject(raw)) return base
  if (typeof raw.cardId === 'string' && (raw.cardId === '' || CARD_ID_RE.test(raw.cardId))) base.cardId = raw.cardId
  if (typeof raw.cardVersionId === 'string' && VERSION_ID_RE.test(raw.cardVersionId)) base.cardVersionId = raw.cardVersionId
  if (typeof raw.embeddedWorldbook === 'boolean') base.embeddedWorldbook = raw.embeddedWorldbook
  if (Array.isArray(raw.worldbookIds)) {
    const seen = new Set()
    for (const id of raw.worldbookIds) {
      if (typeof id !== 'string' || !WORLDBOOK_ID_RE.test(id) || seen.has(id)) continue
      seen.add(id)
      base.worldbookIds.push(id)
      if (base.worldbookIds.length >= MAX_BOUND_WORLDBOOKS) break
    }
  }
  if (typeof raw.personaId === 'string' && PERSONA_ID_RE.test(raw.personaId)) base.personaId = raw.personaId
  if (typeof raw.personaOverride === 'string') base.personaOverride = raw.personaOverride.slice(0, MAX_PERSONA_TEXT_CHARS)
  if (isObject(raw.guide)) {
    try {
      const guide = normalizeGuide(raw.guide)
      base.guide = { enabled: typeof raw.guide.enabled === 'boolean' ? raw.guide.enabled : guide.enabled !== false && guide.enabled === true, text: typeof guide.text === 'string' ? guide.text.slice(0, MAX_GUIDE_CHARS) : '' }
    } catch { /* 损坏 guide 回退缺省 */ }
  }
  if (typeof raw.promptPresetId === 'string' && raw.promptPresetId !== '') base.promptPresetId = raw.promptPresetId
  if (typeof raw.agentPreset === 'string') base.agentPreset = raw.agentPreset.slice(0, 80)
  if (typeof raw.updatedAt === 'string') base.updatedAt = raw.updatedAt
  return base
}

function cleanPersonaRecord(raw, fallbackNow) {
  if (!isObject(raw)) return null
  try {
    const normalized = normalizePersona(raw)
    if (typeof normalized.id !== 'string' || !PERSONA_ID_RE.test(normalized.id)) return null
    return {
      id: normalized.id,
      name: normalized.name,
      description: normalized.description ?? '',
      text: normalized.text,
      createdAt: typeof raw.createdAt === 'string' && raw.createdAt !== '' ? raw.createdAt : fallbackNow,
      updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt !== '' ? raw.updatedAt : fallbackNow,
    }
  } catch { return null }
}

function cleanBookEnvelope(raw, fallbackNow) {
  if (!isObject(raw) || typeof raw.id !== 'string' || !WORLDBOOK_ID_RE.test(raw.id)) return null
  if (!isObject(raw.book) && !Array.isArray(raw.book)) return null
  let normalized
  try { normalized = normalizeWorldbook(raw.book) } catch { return null }
  return {
    version: 1,
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name.trim() !== '' ? raw.name.trim().slice(0, 120) : (normalized.name || '未命名世界书').slice(0, 120),
    description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 500) : '',
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    importedAt: typeof raw.importedAt === 'string' ? raw.importedAt : fallbackNow,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : fallbackNow,
    book: clone(raw.book),
    entryCount: normalized.entries.length,
  }
}

export function createTavernStore({ contextDir, cardsRoot, now = () => new Date().toISOString(), log = () => {} } = {}) {
  if (typeof contextDir !== 'string' || contextDir === '') throw new TypeError('contextDir is required')
  if (typeof cardsRoot !== 'string' || cardsRoot === '') throw new TypeError('cardsRoot is required')
  const root = resolve(contextDir)
  const cardsRootAbs = resolve(cardsRoot)
  const files = {
    bindings: join(root, 'bindings.json'),
    personas: join(root, 'personas.json'),
    presets: join(root, 'prompt-presets.json'),
    worldbooks: join(root, 'worldbooks'),
  }
  const corrupt = new Set()
  const warn = (message) => { try { log('warn', message) } catch {} }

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
      if (!corrupt.has(file)) { corrupt.add(file); warn('资料文件损坏，已按空库处理：' + file) }
      return clone(fallback)
    }
  }

  // ── 用户人设库 ──────────────────────────────────────────────────────────
  function readPersonaRecords() {
    const raw = readJson(files.personas, { version: 1, personas: [] })
    const out = []
    const seen = new Set()
    const list = Array.isArray(raw?.personas) ? raw.personas : []
    for (const item of list) {
      const record = cleanPersonaRecord(item, '')
      if (record === null || seen.has(record.id)) continue
      seen.add(record.id)
      out.push(record)
      if (out.length >= MAX_PERSONAS) break
    }
    return out
  }
  function listPersonas() { return readPersonaRecords() }
  function getPersona(id) { return readPersonaRecords().find(p => p.id === id) ?? null }
  function savePersona(input) {
    if (!isObject(input)) throw new StoreError(400, 'tavern/bad-persona', '人设数据必须是对象')
    const records = readPersonaRecords()
    const stamp = nowIso(now)
    let normalized
    try { normalized = normalizePersona(input) } catch (error) { throw new StoreError(400, 'tavern/bad-persona', String(error?.message ?? error)) }
    if (typeof normalized.name !== 'string' || normalized.name === '') throw new StoreError(400, 'tavern/bad-persona', '人设名称不能为空')
    const requestedId = typeof input.id === 'string' && input.id !== '' ? input.id : null
    let record
    if (requestedId !== null) {
      const index = records.findIndex(p => p.id === requestedId)
      if (index < 0) throw new StoreError(404, 'tavern/persona-not-found', '找不到这个人设：' + requestedId)
      record = { ...records[index], name: normalized.name, description: normalized.description ?? '', text: normalized.text, updatedAt: stamp }
      records[index] = record
    } else {
      if (records.length >= MAX_PERSONAS) throw new StoreError(409, 'tavern/too-many-personas', '人设库已达上限 ' + MAX_PERSONAS + ' 个')
      record = { id: 'per-' + randomUUID(), name: normalized.name, description: normalized.description ?? '', text: normalized.text, createdAt: stamp, updatedAt: stamp }
      records.push(record)
    }
    atomicWriteJson(files.personas, { version: 1, personas: records })
    return { persona: clone(record), personas: clone(records) }
  }
  function deletePersona(id) {
    if (typeof id !== 'string' || id === '') throw new StoreError(400, 'tavern/bad-persona', '缺少人设 id')
    const records = readPersonaRecords()
    const index = records.findIndex(p => p.id === id)
    if (index < 0) throw new StoreError(404, 'tavern/persona-not-found', '找不到这个人设：' + id)
    records.splice(index, 1)
    atomicWriteJson(files.personas, { version: 1, personas: records })
    return { deleted: id, personas: clone(records) }
  }

  // ── 独立世界书库 ────────────────────────────────────────────────────────
  function worldbookFile(id) {
    if (typeof id !== 'string' || !WORLDBOOK_ID_RE.test(id)) throw new StoreError(400, 'tavern/bad-worldbook-id', '世界书 id 不合法')
    return join(files.worldbooks, id + '.json')
  }
  function normalizeBookOrThrow(book) {
    if (!isObject(book) && !Array.isArray(book)) throw new StoreError(400, 'tavern/bad-worldbook', '世界书必须是 JSON 对象或条目数组')
    let rawBook = book
    if (Array.isArray(book)) rawBook = { entries: book }
    let serialized
    try { serialized = JSON.stringify(rawBook) } catch { throw new StoreError(400, 'tavern/bad-worldbook', '世界书无法序列化') }
    if (serialized.length > MAX_WORLDBOOK_CHARS) throw new StoreError(413, 'tavern/worldbook-too-large', '单本世界书不能超过 ' + MAX_WORLDBOOK_CHARS + ' 字符')
    let normalized
    try { normalized = normalizeWorldbook(rawBook) } catch (error) { throw new StoreError(400, 'tavern/bad-worldbook', '世界书格式不合法：' + String(error?.message ?? error)) }
    return { rawBook: clone(rawBook), normalized }
  }
  function listWorldbookRecords() {
    let names = []
    try { names = readdirSync(files.worldbooks) } catch { return [] }
    const out = []
    for (const name of names) {
      if (!/^wb-[a-z0-9-]+\.json$/.test(name)) continue
      const file = join(files.worldbooks, name)
      const raw = readJson(file, null)
      if (raw === null) continue
      const record = cleanBookEnvelope(raw, '')
      if (record === null || name !== record.id + '.json') continue
      out.push(record)
    }
    out.sort((a, b) => (a.importedAt || '').localeCompare(b.importedAt || '') || a.id.localeCompare(b.id))
    return out.slice(0, MAX_WORLDBOOKS)
  }
  function worldbookSummary(record) {
    return { id: record.id, name: record.name, description: record.description, enabled: record.enabled, entryCount: record.entryCount, importedAt: record.importedAt, updatedAt: record.updatedAt }
  }
  function listWorldbooks() { return listWorldbookRecords().map(worldbookSummary) }
  function getWorldbook(id) {
    const file = worldbookFile(id)
    if (!existsSync(file)) throw new StoreError(404, 'tavern/worldbook-not-found', '找不到这本世界书：' + id)
    const raw = readJson(file, null)
    const record = raw === null ? null : cleanBookEnvelope(raw, '')
    if (record === null || record.id !== id) throw new StoreError(500, 'tavern/worldbook-corrupt', '世界书文件损坏：' + id)
    return record
  }
  function getWorldbookPublic(id) {
    const record = getWorldbook(id)
    return { ...worldbookSummary(record), book: clone(record.book) }
  }
  function importWorldbook(input) {
    if (!isObject(input)) throw new StoreError(400, 'tavern/bad-worldbook', '请求体必须是对象')
    const { rawBook, normalized } = normalizeBookOrThrow(input.book)
    const existing = listWorldbookRecords()
    if (existing.length >= MAX_WORLDBOOKS) throw new StoreError(409, 'tavern/too-many-worldbooks', '世界书库已达上限 ' + MAX_WORLDBOOKS + ' 本')
    const stamp = nowIso(now)
    const id = 'wb-' + randomUUID()
    const nameInput = typeof input.name === 'string' && input.name.trim() !== '' ? input.name : (typeof normalized.name === 'string' ? normalized.name : '')
    const record = {
      version: 1,
      id,
      name: (nameInput.trim() || '未命名世界书').slice(0, 120),
      description: typeof input.description === 'string' ? input.description.trim().slice(0, 500) : '',
      enabled: typeof input.enabled === 'boolean' ? input.enabled : true,
      importedAt: stamp,
      updatedAt: stamp,
      book: rawBook,
      entryCount: normalized.entries.length,
    }
    atomicWriteJson(worldbookFile(id), record)
    return { ...worldbookSummary(record), book: clone(record.book) }
  }
  function saveWorldbook(input) {
    if (!isObject(input) || typeof input.id !== 'string') throw new StoreError(400, 'tavern/bad-worldbook', '缺少世界书 id')
    const record = getWorldbook(input.id)
    if ('book' in input) {
      const { rawBook, normalized } = normalizeBookOrThrow(input.book)
      record.book = rawBook
      record.entryCount = normalized.entries.length
    }
    if ('name' in input) {
      if (typeof input.name !== 'string' || input.name.trim() === '') throw new StoreError(400, 'tavern/bad-worldbook', '世界书名称不能为空')
      record.name = input.name.trim().slice(0, 120)
    }
    if ('description' in input) {
      if (typeof input.description !== 'string') throw new StoreError(400, 'tavern/bad-worldbook', '世界书说明必须是字符串')
      record.description = input.description.trim().slice(0, 500)
    }
    if ('enabled' in input) {
      if (typeof input.enabled !== 'boolean') throw new StoreError(400, 'tavern/bad-worldbook', 'enabled 必须是布尔值')
      record.enabled = input.enabled
    }
    record.updatedAt = nowIso(now)
    atomicWriteJson(worldbookFile(record.id), record)
    return { ...worldbookSummary(record), book: clone(record.book) }
  }
  function deleteWorldbook(id) {
    const file = worldbookFile(id)
    if (!existsSync(file)) throw new StoreError(404, 'tavern/worldbook-not-found', '找不到这本世界书：' + id)
    unlinkSync(file)
    return { deleted: id, worldbooks: listWorldbooks() }
  }
  function exportWorldbook(id) {
    const record = getWorldbook(id)
    return { filename: record.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 80) + '.json', book: clone(record.book) }
  }

  // ── 提示词预设（内置来自 tavern-context.mjs）───────────────────────────
  function readCustomPresets() {
    const raw = readJson(files.presets, { version: 1, presets: [] })
    const out = []
    const seen = new Set()
    for (const item of Array.isArray(raw?.presets) ? raw.presets : []) {
      try {
        const preset = normalizePromptPreset(item)
        if (seen.has(preset.id)) continue
        seen.add(preset.id)
        out.push({ ...preset, createdAt: typeof item.createdAt === 'string' ? item.createdAt : '', updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : '' })
      } catch { /* 跳过非法旧记录 */ }
      if (out.length >= MAX_CUSTOM_PRESETS) break
    }
    return out
  }
  function listAllPromptPresets() { return listPromptPresets(readCustomPresets()) }
  function savePromptPreset(input) {
    if (!isObject(input)) throw new StoreError(400, 'tavern/bad-prompt-preset', '预设必须是对象')
    let normalized
    try { normalized = normalizePromptPreset(input) } catch (error) { throw new StoreError(400, 'tavern/bad-prompt-preset', String(error?.message ?? error)) }
    const builtinIds = new Set(listPromptPresets([]).map(p => p.id))
    if (builtinIds.has(normalized.id)) throw new StoreError(409, 'tavern/builtin-preset-readonly', '内置预设只读，自定义预设请换一个 id')
    const custom = readCustomPresets()
    const stamp = nowIso(now)
    const index = custom.findIndex(p => p.id === normalized.id)
    let saved
    if (index >= 0) {
      saved = { ...normalized, createdAt: custom[index].createdAt || stamp, updatedAt: stamp }
      custom[index] = saved
    } else {
      if (custom.length >= MAX_CUSTOM_PRESETS) throw new StoreError(409, 'tavern/too-many-prompt-presets', '自定义提示词预设已达上限 ' + MAX_CUSTOM_PRESETS)
      saved = { ...normalized, createdAt: stamp, updatedAt: stamp }
      custom.push(saved)
    }
    atomicWriteJson(files.presets, { version: 1, presets: custom })
    return { preset: clone(saved), promptPresets: clone(listPromptPresets(custom)) }
  }
  function deletePromptPreset(id) {
    const builtinIds = new Set(listPromptPresets([]).map(p => p.id))
    if (builtinIds.has(id)) throw new StoreError(409, 'tavern/builtin-preset-readonly', '内置预设不可删除')
    const custom = readCustomPresets()
    const index = custom.findIndex(p => p.id === id)
    if (index < 0) throw new StoreError(404, 'tavern/prompt-preset-not-found', '找不到这个自定义预设：' + id)
    custom.splice(index, 1)
    atomicWriteJson(files.presets, { version: 1, presets: custom })
    return { deleted: id, promptPresets: clone(listPromptPresets(custom)) }
  }

  // ── 会话绑定 ────────────────────────────────────────────────────────────
  function readBindings() {
    const raw = readJson(files.bindings, { version: 1, sessions: {} })
    const sessions = {}
    let count = 0
    if (isObject(raw?.sessions)) {
      for (const [sid, value] of Object.entries(raw.sessions)) {
        if (!validSessionId(sid) || !isObject(value)) continue
        sessions[sid] = tolerantBinding(value)
        count += 1
        if (count >= MAX_BINDINGS) break
      }
    }
    return sessions
  }
  function writeBindings(sessions) { atomicWriteJson(files.bindings, { version: 1, sessions }) }
  function getBinding(sessionId) {
    assertSessionId(sessionId)
    const sessions = readBindings()
    return Object.hasOwn(sessions, sessionId) ? clone(sessions[sessionId]) : null
  }
  function validatePatch(sessionId, patch) {
    if (!isObject(patch)) throw new StoreError(400, 'tavern/bad-binding', '绑定数据必须是对象')
    const next = defaultBinding()
    next.updatedAt = nowIso(now)
    if ('cardId' in patch) {
      if (typeof patch.cardId !== 'string' || (patch.cardId !== '' && !CARD_ID_RE.test(patch.cardId))) throw new StoreError(400, 'tavern/bad-binding', 'cardId 不合法')
      next.cardId = patch.cardId
    }
    if ('cardVersionId' in patch) {
      if (patch.cardVersionId !== null && (typeof patch.cardVersionId !== 'string' || !VERSION_ID_RE.test(patch.cardVersionId) || patch.cardVersionId.length > 96)) throw new StoreError(400, 'tavern/bad-binding', 'cardVersionId 不合法')
      next.cardVersionId = patch.cardVersionId
    }
    if ('embeddedWorldbook' in patch) {
      if (typeof patch.embeddedWorldbook !== 'boolean') throw new StoreError(400, 'tavern/bad-binding', 'embeddedWorldbook 必须是布尔值')
      next.embeddedWorldbook = patch.embeddedWorldbook
    }
    if ('worldbookIds' in patch) {
      if (!Array.isArray(patch.worldbookIds)) throw new StoreError(400, 'tavern/bad-binding', 'worldbookIds 必须是数组')
      const seen = new Set()
      for (const id of patch.worldbookIds) {
        if (typeof id !== 'string' || !WORLDBOOK_ID_RE.test(id)) throw new StoreError(400, 'tavern/bad-binding', 'worldbookIds 含非法 id')
        if (seen.has(id)) continue
        seen.add(id)
        next.worldbookIds.push(id)
      }
      if (next.worldbookIds.length > MAX_BOUND_WORLDBOOKS) throw new StoreError(400, 'tavern/bad-binding', '一个会话最多绑定 ' + MAX_BOUND_WORLDBOOKS + ' 本世界书')
    }
    if ('personaId' in patch) {
      if (patch.personaId !== null && (typeof patch.personaId !== 'string' || !PERSONA_ID_RE.test(patch.personaId))) throw new StoreError(400, 'tavern/bad-binding', 'personaId 不合法')
      next.personaId = patch.personaId
    }
    if ('personaOverride' in patch) {
      if (patch.personaOverride !== null && typeof patch.personaOverride !== 'string') throw new StoreError(400, 'tavern/bad-binding', 'personaOverride 必须是字符串或 null')
      if (typeof patch.personaOverride === 'string' && patch.personaOverride.length > MAX_PERSONA_TEXT_CHARS) throw new StoreError(413, 'tavern/bad-binding', '人设覆盖文本过长')
      next.personaOverride = patch.personaOverride === null ? null : patch.personaOverride.trim()
    }
    if ('guide' in patch) {
      if (!isObject(patch.guide)) throw new StoreError(400, 'tavern/bad-binding', 'guide 必须是对象')
      if ('enabled' in patch.guide && typeof patch.guide.enabled !== 'boolean') throw new StoreError(400, 'tavern/bad-binding', 'guide.enabled 必须是布尔值')
      if ('text' in patch.guide && typeof patch.guide.text !== 'string') throw new StoreError(400, 'tavern/bad-binding', 'guide.text 必须是字符串')
      const normalized = normalizeGuide(patch.guide)
      next.guide = { enabled: typeof patch.guide.enabled === 'boolean' ? patch.guide.enabled : normalized.enabled, text: normalized.text }
    }
    if ('promptPresetId' in patch) {
      if (typeof patch.promptPresetId !== 'string' || patch.promptPresetId === '') throw new StoreError(400, 'tavern/bad-binding', 'promptPresetId 不合法')
      if (!listPromptPresets(readCustomPresets()).some(preset => preset.id === patch.promptPresetId)) throw new StoreError(400, 'tavern/unknown-prompt-preset', '找不到这个提示词预设：' + patch.promptPresetId)
      next.promptPresetId = patch.promptPresetId
    }
    if ('agentPreset' in patch) {
      if (typeof patch.agentPreset !== 'string') throw new StoreError(400, 'tavern/bad-binding', 'agentPreset 不合法')
      next.agentPreset = patch.agentPreset.slice(0, 80)
    }
    // 引用存在性校验（保存时严格；读取旧数据时宽容）
    if (next.cardId !== '' && readLiveCard(next.cardId).ok === false) throw new StoreError(404, 'tavern/card-not-found', '角色卡不存在：' + next.cardId)
    if (next.cardVersionId !== null) {
      if (next.cardId === '') throw new StoreError(400, 'tavern/bad-binding', '未绑定角色卡时不能固定版本')
      if (readCardVersionFiles(next.cardId, next.cardVersionId) === null) throw new StoreError(404, 'tavern/version-not-found', '找不到这个角色卡版本：' + next.cardVersionId)
    }
    if (next.personaId !== null && getPersona(next.personaId) === null) throw new StoreError(404, 'tavern/persona-not-found', '找不到这个人设：' + next.personaId)
    for (const id of next.worldbookIds) {
      if (!existsSync(worldbookFile(id))) throw new StoreError(404, 'tavern/worldbook-not-found', '找不到这本世界书：' + id)
    }
    return next
  }
  /** fields 为完整期望值（未给出的键回到缺省值）；更新已有绑定时由 Host/调用方先合并。 */
  function putBinding(sessionId, fields) {
    assertSessionId(sessionId)
    const sessions = readBindings()
    const next = validatePatch(sessionId, fields)
    if (!Object.hasOwn(sessions, sessionId) && Object.keys(sessions).length >= MAX_BINDINGS) throw new StoreError(409, 'tavern/too-many-bindings', '会话绑定数量已达上限')
    sessions[sessionId] = next
    writeBindings(sessions)
    return clone(next)
  }
  function saveBinding(sessionId, patch) {
    assertSessionId(sessionId)
    const existing = getBinding(sessionId) ?? defaultBinding()
    if (!isObject(patch)) throw new StoreError(400, 'tavern/bad-binding', '绑定数据必须是对象')
    const merged = { ...existing }
    for (const key of ['cardId', 'cardVersionId', 'embeddedWorldbook', 'worldbookIds', 'personaId', 'personaOverride', 'guide', 'promptPresetId', 'agentPreset']) {
      if (key in patch) merged[key] = patch[key]
    }
    if ('cardId' in patch && patch.cardId !== existing.cardId && !('cardVersionId' in patch)) merged.cardVersionId = null
    return putBinding(sessionId, merged)
  }
  function initBinding(sessionId, input = {}) {
    assertSessionId(sessionId)
    const existing = getBinding(sessionId)
    if (existing !== null) return { binding: existing, created: false }
    const fields = defaultBinding()
    fields.updatedAt = nowIso(now)
    if (isObject(input)) {
      if (typeof input.cardId === 'string') fields.cardId = input.cardId
      if (typeof input.cardVersionId === 'string') fields.cardVersionId = input.cardVersionId
      if (typeof input.agentPreset === 'string') fields.agentPreset = input.agentPreset.slice(0, 80)
    }
    if (fields.cardId !== '' && fields.cardVersionId === null) {
      const active = readLiveCard(fields.cardId).activeVersionId
      if (typeof active === 'string' && VERSION_ID_RE.test(active)) fields.cardVersionId = active
    }
    const binding = putBinding(sessionId, fields)
    return { binding, created: true }
  }
  function deleteBinding(sessionId) {
    assertSessionId(sessionId)
    const sessions = readBindings()
    if (!Object.hasOwn(sessions, sessionId)) return { deleted: false }
    delete sessions[sessionId]
    writeBindings(sessions)
    return { deleted: true }
  }
  function inheritBinding(parentId, childId) {
    assertSessionId(parentId)
    assertSessionId(childId)
    if (parentId === childId) throw new StoreError(400, 'tavern/bad-binding', '不能从自身继承绑定')
    const sessions = readBindings()
    if (Object.hasOwn(sessions, childId)) return { inherited: false, binding: clone(sessions[childId]) }
    if (!Object.hasOwn(sessions, parentId)) return { inherited: false, binding: null }
    const copy = clone(sessions[parentId])
    copy.updatedAt = nowIso(now)
    if (Object.keys(sessions).length >= MAX_BINDINGS) throw new StoreError(409, 'tavern/too-many-bindings', '会话绑定数量已达上限')
    sessions[childId] = copy
    writeBindings(sessions)
    return { inherited: true, binding: clone(copy) }
  }
  function migrateCardId(from, to) {
    if (typeof from !== 'string' || typeof to !== 'string' || from === to || !CARD_ID_RE.test(from) || !CARD_ID_RE.test(to)) return { migrated: 0 }
    const sessions = readBindings()
    let migrated = 0
    for (const binding of Object.values(sessions)) {
      if (binding.cardId === from) { binding.cardId = to; binding.updatedAt = nowIso(now); migrated += 1 }
    }
    if (migrated > 0) writeBindings(sessions)
    return { migrated }
  }

  // ── 角色卡运行时只读（同步；固定版本读快照的 card.md/meta.json，state.json 永远读卡目录当前值）──
  function cardDirOf(cardId) {
    if (typeof cardId !== 'string' || !CARD_ID_RE.test(cardId)) return null
    const dir = resolve(join(cardsRootAbs, cardId))
    if (dirname(dir) !== cardsRootAbs) return null
    return dir
  }
  function readManifestActive(dir) {
    try {
      const raw = JSON.parse(readFileSync(join(dir, 'versions', 'manifest.json'), 'utf8'))
      if (typeof raw?.activeId === 'string' && VERSION_ID_RE.test(raw.activeId)) return raw.activeId
    } catch {}
    return null
  }
  function readLiveCard(cardId) {
    const dir = cardDirOf(cardId)
    if (dir === null) return { ok: false, reason: 'card_missing' }
    let cardMd
    try { cardMd = readFileSync(join(dir, 'card.md'), 'utf8') } catch { return { ok: false, reason: 'card_missing' } }
    let meta = null
    try { meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) } catch { meta = null }
    let stateText = null
    try { stateText = readFileSync(join(dir, 'state.json'), 'utf8') } catch { stateText = null }
    const name = (typeof meta?.name === 'string' && meta.name.trim()) || (cardMd.match(/^#\s+(.+)$/m)?.[1] ?? '').trim() || cardId.replace(/-[0-9a-f]{6}$/, '')
    return { ok: true, dir, cardId, name, activeVersionId: readManifestActive(dir), meta, cardMd, stateText }
  }
  function readCardVersionFiles(cardId, versionId) {
    if (typeof versionId !== 'string' || !VERSION_ID_RE.test(versionId) || versionId.length > 96) return null
    const dir = cardDirOf(cardId)
    if (dir === null) return null
    const snap = join(dir, 'versions', versionId)
    // 防目录穿越：versionId 已由严格正则约束；仍确认 join 结果在 versions 一层内。
    if (dirname(resolve(snap)) !== resolve(join(dir, 'versions'))) return null
    let cardMd
    try { cardMd = readFileSync(join(snap, 'card.md'), 'utf8') } catch { return null }
    let meta = null
    try { meta = JSON.parse(readFileSync(join(snap, 'meta.json'), 'utf8')) } catch { meta = null }
    let liveState = null
    try { liveState = readFileSync(join(dir, 'state.json'), 'utf8') } catch { liveState = null }
    const name = (typeof meta?.name === 'string' && meta.name.trim()) || (cardMd.match(/^#\s+(.+)$/m)?.[1] ?? '').trim() || cardId.replace(/-[0-9a-f]{6}$/, '')
    return { dir, cardId, name, meta, cardMd, stateText: liveState }
  }
  function readRuntimeCard(cardId, versionId = null) {
    const warnings = []
    const live = readLiveCard(cardId)
    if (!live.ok) return { ok: false, reason: live.reason, warnings: [{ code: 'card_missing', message: '绑定的角色卡不存在：' + cardId }] }
    if (versionId === null || versionId === undefined) {
      return { ok: true, cardId: live.cardId, name: live.name, versionId: null, pinned: false, activeVersionId: live.activeVersionId, meta: live.meta, cardMd: live.cardMd, stateText: live.stateText, warnings }
    }
    const snapshot = readCardVersionFiles(cardId, versionId)
    if (snapshot === null) {
      // 固定版本缺失/损坏时绝不回退到可变的当前卡：宁可本轮不注入角色卡内容并明确告警，也不让用户以为在演 A 版本却发出去 B 版本。
      warnings.push({ code: 'version_missing', message: '固定版本 ' + versionId + ' 不存在或不完整；已跳过角色卡内容，不退回当前版本。请在「资料 / 上下文」重选版本或改回跟随当前。' })
      return { ok: false, reason: 'version_missing', requestedVersionId: versionId, warnings }
    }
    return { ok: true, cardId: live.cardId, name: snapshot.name, versionId, versionLabel: versionId, pinned: true, activeVersionId: live.activeVersionId, meta: snapshot.meta, cardMd: snapshot.cardMd, stateText: snapshot.stateText, warnings }
  }
  function listCardVersionsLite(cardId) {
    const live = readLiveCard(cardId)
    if (!live.ok) return []
    let raw
    try { raw = JSON.parse(readFileSync(join(live.dir, 'versions', 'manifest.json'), 'utf8')) } catch { return [] }
    if (!Array.isArray(raw?.versions)) return []
    return raw.versions.filter(v => isObject(v) && typeof v.id === 'string' && VERSION_ID_RE.test(v.id)).map(v => ({ id: v.id, name: typeof v.name === 'string' ? v.name : v.id, isActive: v.id === live.activeVersionId }))
  }

  function diagnostics() { return { contextDir: root, corrupt: [...corrupt] } }

  return {
    contextDir: root,
    files,
    diagnostics,
    listPersonas, getPersona, savePersona, deletePersona,
    listWorldbooks, getWorldbook, getWorldbookPublic, importWorldbook, saveWorldbook, deleteWorldbook, exportWorldbook,
    listPromptPresets: listAllPromptPresets, savePromptPreset, deletePromptPreset,
    getBinding, saveBinding, putBinding, initBinding, deleteBinding, inheritBinding, migrateCardId,
    readRuntimeCard, readLiveCard, listCardVersionsLite,
  }
}
