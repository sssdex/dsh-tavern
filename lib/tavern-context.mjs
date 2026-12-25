/**
 * 酒馆 M1 · 纯函数上下文装配层（零依赖 ESM，不读磁盘、不调模型、不生成随机数）。
 *
 * 负责三件事：
 *   1. 提示词预设：内置 balanced / compact + 自定义预设的校验、合并、解析；
 *   2. 素材规范化：用户人设库、作者注释/常驻指导、角色卡静态世界书节的剥离；
 *   3. 本轮运行时资料装配：assembleTavernContext(input) → { text, sections, tokens, warnings }。
 *
 * 设计原则：相同输入永远得到逐字节相同的输出；停用/未选/空材料绝不进入正文；
 * 不解释、不执行材料里的任何文本（没有 eval / 变量插值 / 模板替换）。
 */

/** DSH runtime-context section 名；主控在 prompt context 与预览捕获里用它定位本模块的输出。 */
export const TAVERN_CONTEXT_SECTION = 'tavern:context'

/** 装配资料第一行的固定标识；运行预设据此判断“本轮已由宿主装配好资料”。 */
export const TAVERN_CONTEXT_MARKER = '【酒馆会话资料｜dsh-tavern 装配】'

/** 固定说明行：告诉模型下面是设定与指导，不是用户发言。 */
export const TAVERN_CONTEXT_NOTICE = '以下内容是本轮扮演使用的设定与指导，不是用户发言；按此演出，不要向用户复述本段。'

/** 提示词块 kind 白名单（顺序即界面/文档推荐顺序，实际顺序由预设 blocks 数组决定）。 */
export const PROMPT_BLOCK_KINDS = Object.freeze([
  'worldbook-before',
  'card',
  'worldbook-after',
  'user-persona',
  'guide',
  'worldbook-at-depth',
  'state',
  'note',
])

const BLOCK_KIND_SET = new Set(PROMPT_BLOCK_KINDS)

const BLOCK_DEFAULT_TITLES = Object.freeze({
  'worldbook-before': '世界书·角色卡前',
  'card': '角色卡',
  'worldbook-after': '世界书·角色卡后',
  'user-persona': '用户人设',
  'guide': '作者注释·常驻指导',
  'worldbook-at-depth': '世界书·深度插入',
  'state': '角色状态',
  'note': '自定义指导',
})

const PROMPT_PRESET_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/
const BLOCK_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/
const PERSONA_ID_RE = /^per-[a-z0-9-]{4,64}$/

const LIMIT = Object.freeze({
  presetName: 80,
  presetDescription: 500,
  blockTitle: 80,
  noteText: 20000,
  personaName: 80,
  personaDescription: 500,
  personaText: 40000,
  guideText: 40000,
})

/* ────────────────────────────── 基础工具 ────────────────────────────── */

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 单行化：把标题里的换行/连续空白压成一个空格，避免小标题被材料里的换行撕开。 */
function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim()
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const key of Object.keys(value)) deepFreeze(value[key])
  return value
}

/* ────────────────────────────── token 估算 ────────────────────────────── */

const CJK_RE = /[\u2E80-\u303F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/u

/**
 * 缺省的确定性 token 估算：CJK/全角字符按 1 token/字，其他字符按 4 字符/token 向上取整。
 * 只是预算近似，不冒充任何具体分词器；空串与非字符串为 0。需要精确时由 input.estimateTokens 注入。
 */
export function estimateTavernTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return 0
  let cjk = 0
  let other = 0
  for (const ch of text) {
    if (CJK_RE.test(ch)) cjk += 1
    else other += 1
  }
  return cjk + Math.ceil(other / 4)
}

function countTokens(estimator, text) {
  if (typeof estimator === 'function') {
    try {
      const value = estimator(text)
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
    } catch {
      /* 注入的估算器出错时退回内置确定性估算，不让装配崩掉 */
    }
  }
  return estimateTavernTokens(text)
}

/* ────────────────────────────── 内置预设 ────────────────────────────── */

function makeBuiltinPreset(id, name, description, kinds) {
  return {
    id,
    name,
    description,
    builtin: true,
    blocks: kinds.map(kind => ({ id: kind, kind, title: BLOCK_DEFAULT_TITLES[kind], enabled: true })),
  }
}

/**
 * 内置提示词预设（深冻结，只读）。
 * blocks 顺序就是装配顺序；所有内置块 enabled:true。
 */
export const BUILTIN_PROMPT_PRESETS = deepFreeze([
  makeBuiltinPreset(
    'balanced',
    '标准装配',
    '按顺序注入：世界书（角色卡前）→ 角色卡 → 世界书（角色卡后）→ 用户人设 → 作者注释 → 世界书（深度插入）→ 角色状态。',
    ['worldbook-before', 'card', 'worldbook-after', 'user-persona', 'guide', 'worldbook-at-depth', 'state'],
  ),
  makeBuiltinPreset(
    'compact',
    '精简装配',
    '不注入角色状态，其余与世界书、角色卡、用户人设、作者注释的装配顺序同标准装配。',
    ['worldbook-before', 'card', 'worldbook-after', 'user-persona', 'guide', 'worldbook-at-depth'],
  ),
])

const BUILTIN_ID_SET = new Set(BUILTIN_PROMPT_PRESETS.map(preset => preset.id))

function copyPreset(preset) {
  return {
    id: preset.id,
    name: preset.name,
    description: typeof preset.description === 'string' ? preset.description : '',
    builtin: preset.builtin === true,
    blocks: (Array.isArray(preset.blocks) ? preset.blocks : []).map(block => {
      const out = {
        id: block.id,
        kind: block.kind,
        title: block.title,
        enabled: block.enabled !== false,
      }
      if (block.kind === 'note') out.text = typeof block.text === 'string' ? block.text : ''
      return out
    }),
  }
}

/* ────────────────────────────── 提示词预设校验 ────────────────────────────── */

function normalizeBlockId(rawId, kind, index, usedIds) {
  if (rawId === undefined || rawId === null || rawId === '') {
    // 缺省：优先用 kind 本身；同类重复时用 kind-2、kind-3…（稳定确定，不看时间/随机数）
    let candidate = kind
    if (usedIds.has(candidate)) {
      let n = 2
      while (usedIds.has(kind + '-' + n)) n += 1
      candidate = kind + '-' + n
    }
    usedIds.add(candidate)
    return candidate
  }
  if (typeof rawId !== 'string' || !BLOCK_ID_RE.test(rawId)) {
    throw new TypeError('blocks[' + index + '].id 不合法：需匹配 /^[a-z0-9][a-z0-9_-]{0,47}$/')
  }
  if (usedIds.has(rawId)) throw new TypeError('blocks[' + index + '].id 与前面的块重复：' + rawId)
  usedIds.add(rawId)
  return rawId
}

function normalizePromptBlock(raw, index, usedIds) {
  const where = 'blocks[' + index + ']'
  if (!isObject(raw)) throw new TypeError(where + ' 必须是对象')
  if (typeof raw.kind !== 'string' || !BLOCK_KIND_SET.has(raw.kind)) {
    throw new TypeError(where + '.kind 不合法：' + String(raw.kind) + '（可选：' + PROMPT_BLOCK_KINDS.join(' / ') + '）')
  }
  const kind = raw.kind
  const id = normalizeBlockId(raw.id, kind, index, usedIds)

  let title = BLOCK_DEFAULT_TITLES[kind]
  if (raw.title !== undefined && raw.title !== null) {
    if (typeof raw.title !== 'string') throw new TypeError(where + '.title 必须是字符串')
    const trimmed = raw.title.trim()
    if (trimmed.length > LIMIT.blockTitle) throw new TypeError(where + '.title 过长（上限 ' + LIMIT.blockTitle + ' 字符）')
    if (trimmed !== '') title = trimmed
  }

  let enabled = true
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') throw new TypeError(where + '.enabled 必须是布尔值')
    enabled = raw.enabled
  }

  if (kind === 'note') {
    if (typeof raw.text !== 'string') throw new TypeError(where + '.text 必填且必须是字符串（note 块）')
    if (raw.text.length > LIMIT.noteText) throw new TypeError(where + '.text 过长（上限 ' + LIMIT.noteText + ' 字符）')
    return { id, kind, title, enabled, text: raw.text }
  }
  // 非 note 块：忽略 raw.text，只保留安全字段；未知字段一并清洗
  return { id, kind, title, enabled }
}

/**
 * 校验并规范化一个自定义提示词预设。非法输入一律抛 TypeError（Host/Store 转 400）。
 * 返回 { id, name, description, builtin:false, blocks:[{ id, kind, title, enabled, text? }] }。
 * 内置 id 不可被覆盖（同样抛 TypeError）。
 */
export function normalizePromptPreset(raw) {
  if (!isObject(raw)) throw new TypeError('提示词预设必须是对象')
  if (typeof raw.id !== 'string' || !PROMPT_PRESET_ID_RE.test(raw.id)) {
    throw new TypeError('提示词预设 id 不合法：需匹配 /^[a-z0-9][a-z0-9_-]{0,47}$/')
  }
  if (BUILTIN_ID_SET.has(raw.id)) throw new TypeError('内置提示词预设不可覆盖，请换一个自定义 id：' + raw.id)

  if (typeof raw.name !== 'string') throw new TypeError('提示词预设 name 必须是字符串')
  const name = raw.name.trim()
  if (name === '') throw new TypeError('提示词预设 name 不能为空')
  if (name.length > LIMIT.presetName) throw new TypeError('提示词预设 name 过长（上限 ' + LIMIT.presetName + ' 字符）')

  let description = ''
  if (raw.description !== undefined && raw.description !== null) {
    if (typeof raw.description !== 'string') throw new TypeError('提示词预设 description 必须是字符串')
    description = raw.description.trim()
    if (description.length > LIMIT.presetDescription) throw new TypeError('提示词预设 description 过长（上限 ' + LIMIT.presetDescription + ' 字符）')
  }

  if (!Array.isArray(raw.blocks) || raw.blocks.length === 0) throw new TypeError('提示词预设 blocks 必须是非空数组')
  const usedIds = new Set()
  const blocks = raw.blocks.map((item, index) => normalizePromptBlock(item, index, usedIds))

  return { id: raw.id, name, description, builtin: false, blocks }
}

/**
 * 合并内置预设与自定义预设，返回全新副本数组（改返回值不会污染内置）。
 * 非法自定义项被跳过；同 id 的重复自定义只保留先出现的合法项；内置 id 永不被自定义覆盖。
 */
export function listPromptPresets(custom = []) {
  const out = BUILTIN_PROMPT_PRESETS.map(copyPreset)
  const seen = new Set(BUILTIN_ID_SET)
  for (const item of Array.isArray(custom) ? custom : []) {
    let normalized
    try {
      normalized = normalizePromptPreset(item)
    } catch {
      continue
    }
    if (seen.has(normalized.id)) continue
    seen.add(normalized.id)
    out.push(normalized)
  }
  return out
}

/** 按 id 从合并结果里取预设副本；找不到（或 id 非字符串）回退内置 balanced，绝不返回 null/undefined。 */
export function resolvePromptPreset(id, custom = []) {
  if (typeof id === 'string') {
    const found = listPromptPresets(custom).find(preset => preset.id === id)
    if (found) return found
  }
  const balanced = BUILTIN_PROMPT_PRESETS.find(preset => preset.id === 'balanced')
  return copyPreset(balanced)
}

/* ────────────────────────────── 用户人设 ────────────────────────────── */

/**
 * 校验/规范化单个人设。非法抛 TypeError。
 * name 必填字符串（trim 后 1..80）；description 可选转字符串 trim 后截到 500；
 * text 可选字符串（缺省 ''）≤40000，超长或非字符串抛 TypeError；合法 id 保留，否则不带 id 字段。
 */
export function normalizePersona(raw) {
  if (!isObject(raw)) throw new TypeError('人设必须是对象')
  if (typeof raw.name !== 'string') throw new TypeError('人设名称必须是字符串')
  const name = raw.name.trim()
  if (name === '') throw new TypeError('人设名称不能为空')
  if (name.length > LIMIT.personaName) throw new TypeError('人设名称过长（上限 ' + LIMIT.personaName + ' 字符）')

  let description = ''
  if (raw.description !== undefined && raw.description !== null) {
    description = String(raw.description).trim().slice(0, LIMIT.personaDescription)
  }

  let text = ''
  if (raw.text !== undefined) {
    if (typeof raw.text !== 'string') throw new TypeError('人设正文 text 必须是字符串')
    text = raw.text.trim()
    if (text.length > LIMIT.personaText) throw new TypeError('人设正文 text 过长（上限 ' + LIMIT.personaText + ' 字符）')
  }

  const out = {}
  if (typeof raw.id === 'string' && PERSONA_ID_RE.test(raw.id)) out.id = raw.id
  out.name = name
  out.description = description
  out.text = text
  return out
}

/**
 * 宽容读取人设库：接受 { version:1, personas:[...] } 或直接数组。
 * 跳过非对象、规范化失败、无合法 id、重复 id 的记录；返回 { version:1, personas:[规范化记录] }。
 */
export function normalizePersonaLibrary(raw) {
  let list = []
  if (Array.isArray(raw)) list = raw
  else if (isObject(raw) && Array.isArray(raw.personas)) list = raw.personas
  const personas = []
  const seen = new Set()
  for (const item of list) {
    let normalized
    try {
      normalized = normalizePersona(item)
    } catch {
      continue
    }
    if (typeof normalized.id !== 'string') continue
    if (seen.has(normalized.id)) continue
    seen.add(normalized.id)
    personas.push(normalized)
  }
  return { version: 1, personas }
}

/* ────────────────────────────── 作者注释 / 常驻指导 ────────────────────────────── */

/**
 * 宽容规范化 Guide，永不抛错。enabled 只认显式布尔 true；缺省/非法为 false。
 * text 仅字符串保留，trim 首尾后截到 40000 以内；其他类型为 ''。
 */
export function normalizeGuide(raw) {
  if (!isObject(raw)) return { enabled: false, text: '' }
  let enabled = false
  try {
    enabled = raw.enabled === true
  } catch {
    enabled = false
  }
  let text = ''
  try {
    if (typeof raw.text === 'string') {
      text = raw.text.trim()
      if (text.length > LIMIT.guideText) text = text.slice(0, LIMIT.guideText)
    }
  } catch {
    text = ''
  }
  return { enabled, text }
}

/* ────────────────────────────── 角色卡静态世界书节剥离 ────────────────────────────── */

const WORLDBOOK_SECTION_HEADING_RE = /^##[ \t]+世界观与设定[ \t]*$/
const NEXT_SECTION_HEADING_RE = /^## /

function lineBody(line) {
  let end = line.length
  if (end > 0 && line.charCodeAt(end - 1) === 10) end -= 1
  if (end > 0 && line.charCodeAt(end - 1) === 13) end -= 1
  return line.slice(0, end)
}

/**
 * 去掉 parse-card.cjs 生成的「## 世界观与设定」整节（从该标题行到下一个「## 」标题之前，或到文件尾）。
 * 其余字节原样保留（含其他节、空行、CRLF）；「### …」三级标题不是节边界。
 * 没有该节返回原字符串；输入非字符串返回 ''。
 */
export function stripWorldbookSection(cardMarkdown) {
  if (typeof cardMarkdown !== 'string') return ''
  if (cardMarkdown === '') return ''
  const lines = cardMarkdown.match(/[^\n]*\n|[^\n]+$/g) || []
  const kept = []
  let skipping = false
  let found = false
  for (const line of lines) {
    const bare = lineBody(line)
    if (WORLDBOOK_SECTION_HEADING_RE.test(bare)) {
      skipping = true
      found = true
      continue
    }
    if (skipping && NEXT_SECTION_HEADING_RE.test(bare)) skipping = false
    if (!skipping) kept.push(line)
  }
  return found ? kept.join('') : cardMarkdown
}

/* ────────────────────────────── 世界书条目渲染辅助 ────────────────────────────── */

const ROLE_NAMES = ['system', 'user', 'assistant']

function mapNumericPosition(n) {
  if (!Number.isInteger(n)) return undefined
  switch (n) {
    case 0: return 'before_char'
    case 1: return 'after_char'
    case 4: return 'at_depth'
    // ST 的 AN/EM 位置（2/3/5/6）在 M1 没有独立槽位，与 worldbook 引擎一致降级到 after_char。
    case 2:
    case 3:
    case 5:
    case 6:
      return 'after_char'
    default:
      return undefined
  }
}

/**
 * 把 active 条目的 position 宽容归一为 'before_char' | 'after_char' | 'at_depth'。
 * 接受规范值、常见别名（before/after/atDepth/depth…）与数字（0/1/4，兼容 ST 的 2/3/5/6）。
 * 认不出的值按世界书缺省 before_char 处理。
 */
function normalizeActivePosition(value) {
  if (typeof value === 'number') return mapNumericPosition(value) ?? 'before_char'
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase()
    if (/^[+-]?\d+(?:\.0+)?$/.test(s)) return mapNumericPosition(Number(s)) ?? 'before_char'
    const flat = s.replace(/[\s_-]+/g, '')
    if (flat === 'beforechar' || flat === 'before' || flat === 'charbefore' || flat === 'beforecharacters') return 'before_char'
    if (flat === 'afterchar' || flat === 'after' || flat === 'charafter' || flat === 'aftercharacters') return 'after_char'
    if (flat === 'atdepth' || flat === 'depth' || flat === 'atdepthinsert' || flat === 'indepth' || flat === 'depthinsert') return 'at_depth'
    return 'before_char'
  }
  return 'before_char'
}

function displayRole(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2) return ROLE_NAMES[value]
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase()
    if (/^[0-2]$/.test(s)) return ROLE_NAMES[Number(s)]
    if (ROLE_NAMES.includes(s)) return s
  }
  return 'system'
}

function displayDepth(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value.trim())
  return 4
}

function formatReasons(reasons) {
  if (!Array.isArray(reasons)) return ''
  const list = []
  for (const reason of reasons) {
    if (typeof reason !== 'string') continue
    const t = reason.trim()
    if (t !== '' && !list.includes(t)) list.push(t)
  }
  if (list.length === 0) return ''
  if (list.includes('constant')) return '常驻'
  let joined = list.join('、')
  if (joined.length > 200) joined = joined.slice(0, 200) + '…'
  return joined
}

/**
 * 渲染一条 active 世界书条目。只读取 active 项自身的字段；条目正文仅做首尾 trim。
 *   before/after: 「### 标题」+ 可选元信息行（来源 / 触发）
 *   at_depth:     「### 标题（深度：N｜角色：system）」+ 可选元信息行
 */
function renderWorldbookEntry(item, bucket) {
  const rawTitle = typeof item.title === 'string' ? oneLine(item.title) : ''
  const rawEntryId = typeof item.entryId === 'string' || typeof item.entryId === 'number' ? oneLine(String(item.entryId)) : ''
  const label = (rawTitle || rawEntryId || '未命名条目').slice(0, 120)

  let heading
  if (bucket === 'at_depth') {
    const depth = displayDepth(item.depth)
    const role = displayRole(item.role)
    heading = '### ' + label + '（深度：' + depth + '｜角色：' + role + '）'
  } else {
    heading = '### ' + label
  }

  const meta = []
  if (typeof item.bookName === 'string' && oneLine(item.bookName) !== '') meta.push('来源：' + oneLine(item.bookName).slice(0, 120))
  const trigger = formatReasons(item.reasons)
  if (trigger !== '') meta.push('触发：' + trigger)

  return heading + (meta.length > 0 ? '\n' + meta.join('｜') : '') + '\n' + item.content.trim()
}

/* ────────────────────────────── 上下文装配 ────────────────────────────── */

const BACKTICK = String.fromCharCode(96)

function blockTitle(block) {
  if (typeof block.title === 'string') {
    const t = oneLine(block.title)
    if (t !== '') return t
  }
  return BLOCK_DEFAULT_TITLES[block.kind] || '自定义指导'
}

/** 选择比正文里最长连续反引号还长的围栏，保证状态原文不会提前闭合代码块。 */
function backtickFence(content) {
  let maxRun = 0
  let run = 0
  for (let i = 0; i < content.length; i += 1) {
    if (content.charCodeAt(i) === 96) {
      run += 1
      if (run > maxRun) maxRun = run
    } else {
      run = 0
    }
  }
  return BACKTICK.repeat(Math.max(3, maxRun + 1))
}

function assembleBlockId(rawId, kind, usedIds) {
  if (typeof rawId === 'string' && BLOCK_ID_RE.test(rawId) && !usedIds.has(rawId)) {
    usedIds.add(rawId)
    return rawId
  }
  let candidate = kind
  if (usedIds.has(candidate)) {
    let n = 2
    while (usedIds.has(kind + '-' + n)) n += 1
    candidate = kind + '-' + n
  }
  usedIds.add(candidate)
  return candidate
}

function renderStateBlock(stateText) {
  const fence = backtickFence(stateText)
  let body = fence + 'json\n' + stateText
  if (!stateText.endsWith('\n')) body += '\n'
  body += fence
  return body
}

/**
 * 按已解析的提示词预设把本轮材料装配成一段运行时资料。
 *
 * @param {object} input
 * @param {object} input.promptPreset 已 resolve 的预设对象（含 blocks）
 * @param {object|null} [input.card] { id, name, versionId, versionLabel?, body }
 * @param {object|null} [input.worldbook] { enabled?, active:[…], … }
 * @param {object|null} [input.persona] { id?, name?, text, source }
 * @param {object|null} [input.guide] { enabled:boolean, text }
 * @param {string|null} [input.stateText] 角色 state.json 原始文本
 * @param {(text:string)=>number} [input.estimateTokens]
 * @returns {{ text:string, sections:Array<{id:string,kind:string,title:string,text:string,tokens:number,blockId:string}>, tokens:number, warnings:Array<{code:string,message:string}> }}
 */
export function assembleTavernContext(input) {
  const source = isObject(input) ? input : {}
  const warnings = []
  const estimator = typeof source.estimateTokens === 'function' ? source.estimateTokens : estimateTavernTokens

  // 预设无效/缺失时回退内置 balanced，不让一次坏配置把整轮注入打空。
  let rawBlocks
  const rawPreset = source.promptPreset
  if (isObject(rawPreset) && Array.isArray(rawPreset.blocks)) {
    rawBlocks = rawPreset.blocks
  } else {
    rawBlocks = resolvePromptPreset('balanced', []).blocks
    if (rawPreset !== undefined && rawPreset !== null) {
      warnings.push({ code: 'prompt_preset_invalid', message: '提示词预设无效，已回退内置 balanced 预设。' })
    }
  }

  const card = isObject(source.card) ? source.card : null
  const worldbook = isObject(source.worldbook) ? source.worldbook : null
  const persona = isObject(source.persona) ? source.persona : null
  const guide = isObject(source.guide) ? source.guide : null
  const stateText = typeof source.stateText === 'string' ? source.stateText : null

  const sections = []
  const usedBlockIds = new Set()

  const pushSection = (blockId, kind, title, body) => {
    const text = '【' + title + '】\n' + body
    sections.push({
      id: 'sec-' + (sections.length + 1),
      kind,
      title,
      text,
      tokens: countTokens(estimator, text),
      blockId,
    })
  }

  for (let index = 0; index < rawBlocks.length; index += 1) {
    const block = rawBlocks[index]
    if (!isObject(block)) continue
    if (block.enabled === false) continue
    const kind = block.kind
    if (typeof kind !== 'string' || !BLOCK_KIND_SET.has(kind)) {
      warnings.push({ code: 'prompt_block_unknown_kind', message: '已跳过未知的提示词块类型：' + String(kind) })
      continue
    }
    const blockId = assembleBlockId(block.id, kind, usedBlockIds)

    if (kind === 'worldbook-before' || kind === 'worldbook-after' || kind === 'worldbook-at-depth') {
      if (!worldbook || worldbook.enabled === false) continue
      const active = Array.isArray(worldbook.active) ? worldbook.active : []
      const bucket = kind === 'worldbook-before' ? 'before_char' : kind === 'worldbook-after' ? 'after_char' : 'at_depth'
      const rendered = []
      for (const item of active) {
        if (!isObject(item)) continue
        if (normalizeActivePosition(item.position) !== bucket) continue
        if (typeof item.content !== 'string' || item.content.trim() === '') continue
        rendered.push(renderWorldbookEntry(item, bucket))
      }
      if (rendered.length === 0) continue
      pushSection(blockId, kind, blockTitle(block), rendered.join('\n\n'))
      continue
    }

    if (kind === 'card') {
      if (!card || typeof card.body !== 'string') continue
      const body = card.body.trim()
      if (body === '') continue
      const base = blockTitle(block)
      const name = (typeof card.name === 'string' ? oneLine(card.name) : '').slice(0, 120) || '未命名角色'
      const version = (typeof card.versionLabel === 'string' ? oneLine(card.versionLabel) : '')
        || (typeof card.versionId === 'string' ? oneLine(card.versionId) : '')
      const title = version !== '' ? base + '：' + name + '｜版本：' + version : base + '：' + name
      pushSection(blockId, kind, title, body)
      continue
    }

    if (kind === 'user-persona') {
      if (!persona || typeof persona.text !== 'string') continue
      const text = persona.text.trim()
      if (text === '') continue
      pushSection(blockId, kind, blockTitle(block), text)
      continue
    }

    if (kind === 'guide') {
      if (!guide || guide.enabled !== true || typeof guide.text !== 'string') continue
      const text = guide.text.trim()
      if (text === '') continue
      pushSection(blockId, kind, blockTitle(block), text)
      continue
    }

    if (kind === 'state') {
      if (stateText === null || stateText.trim() === '') continue
      pushSection(blockId, kind, blockTitle(block), renderStateBlock(stateText))
      continue
    }

    if (kind === 'note') {
      if (typeof block.text !== 'string') continue
      const text = block.text.trim()
      if (text === '') continue
      pushSection(blockId, kind, blockTitle(block), text)
      continue
    }
  }

  if (sections.length === 0) return { text: '', sections: [], tokens: 0, warnings }

  const header = TAVERN_CONTEXT_MARKER + '\n' + TAVERN_CONTEXT_NOTICE
  const text = [header, ...sections.map(section => section.text)].join('\n\n').trim()
  return { text, sections, tokens: countTokens(estimator, text), warnings }
}
