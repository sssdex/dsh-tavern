/**
 * 酒馆 M1 运行时：把「会话绑定 + 角色卡版本 + 世界书 + 人设 + Guide + 状态」装配成本轮注入文本。
 * 唯一装配函数 buildTavernAssembly 同时服务真实 DSH context provider 与只读预览（pending）。
 * 不读凭据、不调模型、不生成随机数（除时间由调用方写入 meta 外）。
 */
import { createHash } from 'node:crypto'
import { contentText, assistantEventText, userEventText } from './rewind.mjs'
import {
  TAVERN_CONTEXT_SECTION,
  estimateTavernTokens,
  stripWorldbookSection,
  assembleTavernContext,
  resolvePromptPreset,
} from './tavern-context.mjs'
import { normalizeWorldbook, activateWorldbook } from './worldbook.mjs'

export { TAVERN_CONTEXT_SECTION }
export const TAVERN_RUNTIME_PRESETS = Object.freeze(['tavern-play', 'tavern-adult'])
export const DEFAULT_CONTEXT_SETTINGS = Object.freeze({ autoInject: true, defaultPromptPresetId: 'balanced', worldbookBudget: 2048, scanDepth: 4, maxRecursion: 3 })

export function isTavernRuntimePreset(preset) {
  return typeof preset === 'string' && TAVERN_RUNTIME_PRESETS.includes(preset)
}

function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)) }
export function hashText(text) { return createHash('sha256').update(String(text), 'utf8').digest('hex') }

/** 从 DSH 会话事件里提取对世界书扫描有用的用户/助手纯文本消息（排除 runtime-context 等注入）。 */
export function chatMessagesFromEvents(events) {
  const out = []
  if (!Array.isArray(events)) return out
  for (const event of events) {
    if (!event || typeof event !== 'object') continue
    const data = event.data ?? {}
    if (event.type === 'user/message') {
      const text = userEventText(data).trim()
      if (text !== '') out.push({ role: 'user', content: text })
    } else if (event.type === 'assistant/message') {
      const text = assistantEventText(data).trim()
      if (text !== '') out.push({ role: 'assistant', content: text })
    }
  }
  return out
}

/** 从一条 UserMessage 里取纯用户输入文本（用于 pre-step claimed messages / llm 预览）。 */
export function userTextOfMessage(message) {
  if (typeof message === 'string') return message.trim()
  if (!isObject(message)) return ''
  const kind = message.source?.kind
  if (kind !== undefined && kind !== 'user' && kind !== 'user-rpc') return ''
  return contentText(message.content ?? message.message?.content).trim()
}

/**
 * 把会话事件 + 本步新领取的用户消息拆成「历史消息」与「当前用户输入」。
 * 当前输入 = 最后一条用户消息；它之前的 user/assistant 才是扫描历史。
 * 工具续步没有新用户消息时，沿用历史里最后一条用户消息作为当前输入。
 */
export function splitLiveInput(chatHistory, claimedMessages) {
  const history = Array.isArray(chatHistory) ? chatHistory.slice() : []
  const pending = []
  for (const message of Array.isArray(claimedMessages) ? claimedMessages : []) {
    const text = userTextOfMessage(message)
    if (text !== '') pending.push({ role: 'user', content: text })
  }
  if (pending.length > 0) {
    const all = [...history, ...pending]
    const currentInput = all[all.length - 1].content
    return { messages: all.slice(0, -1), currentInput }
  }
  let lastUser = -1
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].role === 'user') { lastUser = i; break }
  }
  if (lastUser < 0) return { messages: history, currentInput: '' }
  return { messages: [...history.slice(0, lastUser), ...history.slice(lastUser + 1)], currentInput: history[lastUser].content }
}

/** 预览「按这句输入预演下一轮」：overrideInput 给出时，全部已落盘历史作为历史；否则用最后一条用户消息演示。 */
export function splitPreviewInput(chatHistory, overrideInput) {
  const history = Array.isArray(chatHistory) ? chatHistory.slice() : []
  if (typeof overrideInput === 'string' && overrideInput.trim() !== '') {
    return { messages: history, currentInput: overrideInput.trim() }
  }
  let lastUser = -1
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].role === 'user') { lastUser = i; break }
  }
  if (lastUser < 0) return { messages: history, currentInput: '' }
  return { messages: history.slice(0, lastUser), currentInput: history[lastUser].content }
}

function entryTitle(entry) {
  if (!isObject(entry)) return ''
  for (const key of ['title', 'comment', 'name', 'memo']) {
    if (typeof entry[key] === 'string' && entry[key].trim() !== '') return entry[key].trim().slice(0, 120)
  }
  const keys = Array.isArray(entry.keys) ? entry.keys : Array.isArray(entry.key) ? entry.key : []
  const first = keys.find(k => typeof k === 'string' && k.trim() !== '')
  return first ? String(first).trim().slice(0, 80) : (typeof entry.id === 'string' ? entry.id : '')
}

function normalizeContextSettings(raw) {
  const base = { ...DEFAULT_CONTEXT_SETTINGS }
  if (!isObject(raw)) return base
  if (typeof raw.autoInject === 'boolean') base.autoInject = raw.autoInject
  if (typeof raw.defaultPromptPresetId === 'string' && raw.defaultPromptPresetId !== '') base.defaultPromptPresetId = raw.defaultPromptPresetId
  if (Number.isInteger(raw.worldbookBudget) && raw.worldbookBudget >= 0 && raw.worldbookBudget <= 1_000_000) base.worldbookBudget = raw.worldbookBudget
  if (Number.isInteger(raw.scanDepth) && raw.scanDepth >= 0 && raw.scanDepth <= 100) base.scanDepth = raw.scanDepth
  if (Number.isInteger(raw.maxRecursion) && raw.maxRecursion >= 0 && raw.maxRecursion <= 10) base.maxRecursion = raw.maxRecursion
  return base
}

/**
 * 解析并激活世界书。多本来愿意图：所有启用来源合并成一个规范化世界书后一次激活，
 * 这样常驻条目全局优先保留，关键词条目在共享预算内按引擎既定优先级竞争。
 */
function resolveWorldbook({ store, binding, runtimeCard, settings, history, currentInput, warnings }) {
  const estimateTokens = estimateTavernTokens
  const budget = settings.worldbookBudget
  const sources = []
  const normalizedSources = []
  if (binding.embeddedWorldbook && runtimeCard && runtimeCard.embeddedBook) {
    normalizedSources.push({ bookId: 'embedded:' + runtimeCard.cardId, bookName: '角色卡内嵌世界书', source: 'embedded', book: runtimeCard.embeddedBook })
    sources.push({ bookId: 'embedded:' + runtimeCard.cardId, bookName: '角色卡内嵌世界书', source: 'embedded', enabled: true })
  } else if (runtimeCard && runtimeCard.embeddedBook && !binding.embeddedWorldbook) {
    sources.push({ bookId: 'embedded:' + runtimeCard.cardId, bookName: '角色卡内嵌世界书', source: 'embedded', enabled: false, reason: 'binding_disabled' })
  }
  for (const id of Array.isArray(binding.worldbookIds) ? binding.worldbookIds : []) {
    let record
    try { record = store.getWorldbook(id) } catch {
      warnings.push({ code: 'worldbook_missing', message: '选中的世界书已不存在：' + id })
      continue
    }
    if (record.enabled !== true) {
      sources.push({ bookId: record.id, bookName: record.name, source: 'library', enabled: false, reason: 'book_disabled' })
      continue
    }
    let normalized
    try { normalized = normalizeWorldbook(record.book) } catch (error) {
      warnings.push({ code: 'worldbook_invalid', message: '世界书《' + record.name + '》无法解析，已跳过：' + String(error?.message ?? error) })
      sources.push({ bookId: record.id, bookName: record.name, source: 'library', enabled: false, reason: 'invalid_book' })
      continue
    }
    normalizedSources.push({ bookId: record.id, bookName: record.name, source: 'library', book: normalized })
    sources.push({ bookId: record.id, bookName: record.name, source: 'library', enabled: true })
  }
  const baseMeta = { enabled: normalizedSources.length > 0, bookCount: normalizedSources.length, budget, usedTokens: 0, active: [], skipped: [], sources }
  if (normalizedSources.length === 0) return { meta: baseMeta, result: { active: [], skipped: [], usedTokens: 0, budget } }

  const mergedEntries = []
  const refMap = new Map()
  const refPairs = []
  normalizedSources.forEach((src, sourceIndex) => {
    const entries = Array.isArray(src.book?.entries) ? src.book.entries : []
    for (const entry of entries) {
      const originalId = typeof entry?.id === 'string' ? entry.id : String(entry?.uid ?? '')
      const mergedId = 's' + sourceIndex + '__' + originalId
      const copy = { ...clone(entry), id: mergedId }
      mergedEntries.push(copy)
      const info = { bookId: src.bookId, bookName: src.bookName, source: src.source, entryId: originalId, title: entryTitle(entry) }
      refMap.set(mergedId, info)
      refPairs.push([mergedId, src.bookName + '#' + originalId])
    }
  })
  refPairs.sort((a, b) => b[0].length - a[0].length)
  const readable = (value) => {
    if (typeof value !== 'string') return value
    let out = value
    for (const [from, to] of refPairs) { if (out.includes(from)) out = out.split(from).join(to) }
    return out
  }
  const mergedBook = { name: '__tavern_merged__', entries: mergedEntries }
  let result
  try {
    result = activateWorldbook(mergedBook, {
      messages: history,
      currentInput,
      scanDepth: settings.scanDepth,
      maxRecursion: settings.maxRecursion,
      budget,
      estimateTokens,
    })
  } catch (error) {
    warnings.push({ code: 'worldbook_activation_failed', message: '世界书激活失败，本轮未注入世界书条目：' + String(error?.message ?? error) })
    return { meta: baseMeta, result: { active: [], skipped: [], usedTokens: 0, budget } }
  }
  const rawActive = Array.isArray(result?.active) ? result.active : []
  const rawSkipped = Array.isArray(result?.skipped) ? result.skipped : []
  const active = rawActive.map(item => {
    const info = refMap.get(item.entryId) ?? { bookId: '', bookName: '', source: '', entryId: String(item.entryId ?? ''), title: '' }
    const reasons = Array.isArray(item.reasons) ? item.reasons.map(readable) : (typeof item.reason === 'string' ? [readable(item.reason)] : [])
    return {
      ...item,
      entryId: info.entryId,
      mergedEntryId: item.entryId,
      bookId: info.bookId,
      bookName: info.bookName,
      bookSource: info.source,
      title: info.title,
      reasons,
    }
  })
  const skipped = rawSkipped.map(item => {
    const info = refMap.get(item.entryId) ?? { bookId: '', bookName: '', source: '', entryId: String(item.entryId ?? ''), title: '' }
    const out = {
      bookId: info.bookId,
      bookName: info.bookName,
      bookSource: info.source,
      entryId: info.entryId,
      title: info.title,
      reason: readable(typeof item.reason === 'string' ? item.reason : 'skipped'),
    }
    if (typeof item.detail === 'string' && item.detail.length <= 300) out.detail = readable(item.detail)
    else if (isObject(item.detail)) {
      // 引擎的 detail 是结构化元信息（key/field/tokenCount…）；只保留短的标量，绝不把正文带进预览。
      const parts = []
      for (const [key, value] of Object.entries(item.detail).slice(0, 8)) {
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') parts.push(key + '=' + readable(String(value)).slice(0, 120))
      }
      if (parts.length > 0) out.detail = parts.join(', ')
    }
    return out
  })
  // 整本被停用/无效的来源不进条目级列表，只留来源摘要，避免把未启用设定的标题或正文带进预览。
  const usedTokens = Number.isFinite(result?.usedTokens) ? result.usedTokens : active.reduce((sum, item) => sum + (Number.isFinite(item.tokenCount) ? item.tokenCount : 0), 0)
  const meta = { ...baseMeta, usedTokens, active, skipped, ...(Number.isInteger(result?.recursiveRounds) ? { recursiveRounds: result.recursiveRounds } : {}) }
  return { meta, result: { active, skipped, usedTokens, budget } }
}

/**
 * 唯一装配入口。
 * @param {object} args
 * @param {object} args.store ContextStore
 * @param {object} args.binding 已解析默认值的会话绑定
 * @param {object} args.settings state.context 原始值（会规范化）
 * @param {Array<{role:string,content:string}>} args.history 历史消息（不含当前用户输入）
 * @param {string} args.currentInput 当前/预演用户输入
 * @param {object} [args.runtimeCard] 已读取的卡（测试可注入）；缺省按 binding 从 store 读
 * @param {number} [args.now] 时间戳仅用于 meta.computedAt 之外的调用方；不进入 hash
 */
export function buildTavernAssembly({ store, binding, settings, history = [], currentInput = '', runtimeCard, oneShotGuidance = '', now = () => new Date().toISOString() }) {
  const ctxSettings = normalizeContextSettings(settings)
  const warnings = []
  const effectiveBinding = { ...binding }
  if (effectiveBinding.promptPresetId === undefined || effectiveBinding.promptPresetId === null || effectiveBinding.promptPresetId === '') effectiveBinding.promptPresetId = ctxSettings.defaultPromptPresetId
  const promptPresets = store.listPromptPresets()
  let promptPreset = resolvePromptPreset(effectiveBinding.promptPresetId, [])
  // store.listPromptPresets() 已合并内置+自定义；若 resolve 只认自定义列表，则直接按 id 查合并结果更稳。
  const mergedPreset = promptPresets.find(p => p.id === effectiveBinding.promptPresetId)
  if (mergedPreset) promptPreset = mergedPreset
  else {
    promptPreset = promptPresets.find(p => p.id === 'balanced') ?? resolvePromptPreset('balanced', [])
    warnings.push({ code: 'prompt_preset_missing', message: '提示词预设 ' + effectiveBinding.promptPresetId + ' 不存在，已回退 balanced' })
  }

  // M2 一次性重写指导独立成 note 块：不并入用户长期 guide，不占其 40000 字上限，也不受自定义预设是否包含 guide 块影响。
  const rewriteGuidance = typeof oneShotGuidance === 'string' ? oneShotGuidance.trim() : ''
  const assemblyPreset = rewriteGuidance === '' ? promptPreset : { ...promptPreset, blocks: [ ...(Array.isArray(promptPreset.blocks) ? promptPreset.blocks : []), { id: 'rewrite-guidance', kind: 'note', enabled: true, title: '本次重写指导', text: rewriteGuidance } ] }

  let card = null
  let cardInfo = runtimeCard
  if (!cardInfo) {
    if (typeof effectiveBinding.cardId === 'string' && effectiveBinding.cardId !== '') cardInfo = store.readRuntimeCard(effectiveBinding.cardId, effectiveBinding.cardVersionId ?? null)
    else cardInfo = { ok: false, reason: 'no_card', warnings: [] }
  }
  if (cardInfo && Array.isArray(cardInfo.warnings)) warnings.push(...cardInfo.warnings)
  let embeddedNormalized = null
  if (cardInfo && cardInfo.ok) {
    const rawBook = cardInfo.meta && cardInfo.meta.character_book != null ? cardInfo.meta.character_book : null
    if (rawBook !== null) {
      try { embeddedNormalized = normalizeWorldbook(rawBook) } catch (error) {
        warnings.push({ code: 'embedded_worldbook_invalid', message: '角色卡内嵌世界书无法解析，已保留卡面静态内容：' + String(error?.message ?? error) })
      }
    }
    const body = embeddedNormalized !== null ? stripWorldbookSection(cardInfo.cardMd) : cardInfo.cardMd
    const versions = store.listCardVersionsLite(cardInfo.cardId)
    const versionLabel = cardInfo.pinned ? (versions.find(v => v.id === cardInfo.versionId)?.name || cardInfo.versionId) : (cardInfo.activeVersionId ? '当前版本（' + (versions.find(v => v.id === cardInfo.activeVersionId)?.name || cardInfo.activeVersionId) + '）' : '当前内容')
    card = {
      id: cardInfo.cardId,
      name: cardInfo.name,
      body,
      hasEmbeddedBook: embeddedNormalized !== null,
      embeddedBook: embeddedNormalized,
      pinned: cardInfo.pinned === true,
      versionId: cardInfo.versionId ?? null,
      versionLabel,
    }
  } else if (cardInfo?.reason === 'card_missing') {
    warnings.push({ code: 'card_missing', message: '绑定的角色卡不存在：' + effectiveBinding.cardId })
  }

  const wb = resolveWorldbook({ store, binding: effectiveBinding, runtimeCard: card, settings: ctxSettings, history, currentInput, warnings })

  let persona = null
  if (effectiveBinding.personaOverride !== null && effectiveBinding.personaOverride !== undefined) {
    const text = String(effectiveBinding.personaOverride).trim()
    if (text !== '') persona = { source: 'override', name: '会话自定义人设', text }
  } else if (typeof effectiveBinding.personaId === 'string' && effectiveBinding.personaId !== '') {
    const record = store.getPersona(effectiveBinding.personaId)
    if (record === null) warnings.push({ code: 'persona_missing', message: '选中的人设已不存在：' + effectiveBinding.personaId })
    else if (record.text.trim() !== '') persona = { source: 'library', id: record.id, name: record.name, text: record.text.trim() }
  }

  const guide = isObject(effectiveBinding.guide) ? { enabled: effectiveBinding.guide.enabled === true, text: typeof effectiveBinding.guide.text === 'string' ? effectiveBinding.guide.text : '' } : null
  const assembled = assembleTavernContext({
    promptPreset: assemblyPreset,
    card: card ? { id: card.id, name: card.name, versionId: card.versionId, versionLabel: card.versionLabel, body: card.body, pinned: card.pinned } : null,
    worldbook: wb.meta,
    persona,
    guide,
    stateText: cardInfo && cardInfo.ok ? cardInfo.stateText ?? null : null,
    estimateTokens: estimateTavernTokens,
  })
  if (Array.isArray(assembled.warnings)) warnings.push(...assembled.warnings)
  const sections = Array.isArray(assembled.sections) ? assembled.sections : []
  const byKind = (kind) => sections.filter(s => s.kind === kind)
  const tokensOf = (list) => list.reduce((sum, s) => sum + (Number.isFinite(s.tokens) ? s.tokens : 0), 0)
  const text = typeof assembled.text === 'string' ? assembled.text.trim() : ''
  const personaSection = byKind('user-persona')
  const guideSection = byKind('guide')
  const stateSection = byKind('state')
  const cardSection = byKind('card')
  const meta = {
    textHash: hashText(text),
    tokens: Number.isFinite(assembled.tokens) ? assembled.tokens : estimateTavernTokens(text),
    computedAt: now(),
    agentPreset: effectiveBinding.agentPreset || '',
    promptPresetId: promptPreset.id,
    promptPresetName: promptPreset.name,
    blocks: (assemblyPreset.blocks ?? []).map(block => {
      const included = sections.some(s => s.blockId === block.id || (s.kind === block.kind && !block.id))
      return { id: block.id, kind: block.kind, title: block.title ?? '', enabled: block.enabled !== false, included }
    }),
    rewriteGuidance: { included: sections.some(s => s.blockId === 'rewrite-guidance'), chars: rewriteGuidance.length },
    card: card ? { id: card.id, name: card.name, versionId: card.versionId, versionLabel: card.versionLabel, pinned: card.pinned, chars: card.body.length, included: cardSection.length > 0, tokens: tokensOf(cardSection) } : null,
    persona: persona ? { id: persona.id ?? null, name: persona.name ?? '', source: persona.source, included: personaSection.length > 0, tokens: tokensOf(personaSection), chars: persona.text.length } : null,
    guide: guide ? { enabled: guide.enabled, included: guideSection.length > 0, chars: guide.text.trim().length, tokens: tokensOf(guideSection) } : null,
    state: { enabled: (promptPreset.blocks ?? []).some(b => b.kind === 'state' && b.enabled !== false), included: stateSection.length > 0, chars: typeof cardInfo?.stateText === 'string' ? cardInfo.stateText.length : 0, tokens: tokensOf(stateSection) },
    worldbook: {
      enabled: wb.meta.enabled,
      bookCount: wb.meta.bookCount,
      usedTokens: wb.meta.usedTokens,
      budget: wb.meta.budget,
      active: wb.meta.active.map(item => ({
        bookId: item.bookId, bookName: item.bookName, bookSource: item.bookSource, entryId: item.entryId, title: item.title,
        order: item.order, position: item.position, depth: item.depth, role: item.role, weight: item.weight,
        tokens: item.tokenCount, reasons: item.reasons, round: item.round,
      })),
      skipped: wb.meta.skipped,
      sources: wb.meta.sources,
      ...(wb.meta.recursiveRounds !== undefined ? { recursiveRounds: wb.meta.recursiveRounds } : {}),
    },
    warnings,
  }
  return { text, hash: meta.textHash, tokens: meta.tokens, meta, sections }
}

export { normalizeContextSettings }
