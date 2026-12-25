/**
 * 酒馆 M2 · 纯函数记忆与检索层（零依赖 ESM，只用 Node 内置能力）。
 *
 * 不读盘、不调模型、不生成随机数/时间、不修改入参：相同输入永远得到相同输出。
 * 只负责记忆条目规范化、分支切点复制、可解释的 BM25 文本检索、历史消息检索、
 * 双来源融合与片段摘录；持久化与 id 生成由 store / Host 负责。
 *
 * 固定约定（Host / store / 测试按此接线）：
 *   - tokenize(text)：先 NFKC + 小写；拉丁词/数字/下划线按连续 [a-z0-9_]+ 成词；
 *     连续汉字段切成「全部单字（按停用字表过滤）+ 全部相邻二元组（一律保留）」；
 *     返回按出现顺序排列的词项数组，保留重复（重复次数即词频）。空/非字符串 → []。
 *   - BM25：k1=1.5、b=0.75、limit 默认 8（夹到 1..50）；IDF = ln(1 + (N - df + 0.5)/(df + 0.5))；
 *     查询词先按首次出现去重；只索引 text（对象文档 text 非字符串时回退 content）；
 *     分数为原始浮点，降序，同分按文档原下标升序；命中里的 terms 与 matchedTerms 都是
 *     「命中的去重查询词，按查询词首次出现顺序」。
 *   - searchMemory / searchHistory 返回 { hits, total }，total 是截断前的命中总数。
 *   - retrieveMemory：各通道先按自己的 limit 取头部（limitMemory/limitHistory 传 0 或负数表示关闭该通道）；
 *     融合时把每条分数除以该通道命中里的
 *     最高分（归一化到 (0,1]），降序排列；归一化同分时 source='memory' 优先，其次按通道内原顺序。
 *     融合命中 score=归一化分，rawScore=原始 BM25 分；memoryHits/historyHits 保留各通道原始命中。
 *   - summary 条目必须有至少一条有效 sourceRefs 才可被检索命中；命中带 needsOriginalCheck:true
 *     和完整 sourceRefs，供 Host 回查原文，绝不作为唯一依据。
 */

export const MEMORY_VERSION = 1

/** 记忆条目 kind 白名单；未知值在规范化时回退为 'note'。 */
export const MEMORY_KINDS = Object.freeze(['note', 'fact', 'world', 'summary'])

/** 规范化/检索相关的固定上限（导出为冻结常量，Host 预览与测试共用）。 */
export const MEMORY_LIMITS = Object.freeze({
  text: 100000,
  title: 120,
  tags: 20,
  tag: 40,
  sourceRefs: 50,
  refSessionId: 200,
  refRole: 64,
  refQuote: 500,
  timeString: 64,
  snippet: 240,
  searchLimit: 8,
  memoryLimit: 5,
  historyLimit: 6,
  maxLimit: 50,
})

/** BM25 缺省参数（冻结）。 */
export const BM25_DEFAULTS = Object.freeze({ k1: 1.5, b: 0.75 })

const MEMORY_ID_RE = /^mem-[a-z0-9-]{4,64}$/
const KIND_SET = new Set(MEMORY_KINDS)
const BM25_INDEX_TYPE = 'dsh-tavern.memory.bm25-index'

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/* ────────────────────────────── 分词 ────────────────────────────── */

/**
 * 英文停用词（冻结）。只去整词；保留 will / may / can 等可作人名的词，避免误伤角色名。
 * 末尾的 t/s/d/m/re/ve/ll 用于清掉 don't、it's、I'm、we'll 这类缩写残片。
 */
export const EN_STOPWORDS = Object.freeze([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'than', 'so', 'as',
  'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with', 'from', 'into', 'onto', 'over', 'under', 'about',
  'after', 'before', 'between', 'during', 'through', 'above', 'below', 'up', 'down', 'out', 'off',
  'again', 'further', 'once', 'here', 'there', 'when', 'where', 'why', 'how',
  'all', 'any', 'both', 'each', 'few', 'more', 'most', 'other', 'some', 'such', 'only', 'own', 'same', 'too', 'very', 'just', 'also',
  'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'having', 'do', 'does', 'did', 'doing',
  'i', 'me', 'my', 'myself', 'we', 'our', 'ours', 'us', 'you', 'your', 'yours', 'he', 'him', 'his', 'she', 'her', 'hers', 'it', 'its', 'itself', 'they', 'them', 'their', 'theirs',
  'what', 'which', 'who', 'whom', 'this', 'that', 'these', 'those', 'not',
  't', 's', 'd', 'm', 're', 've', 'll',
])

/**
 * 汉字单字停用表（冻结）。只过滤单字：虚词、代词、常见介词/连词/语气词。
 * 相邻二元组一律保留（即使含停用字），避免把「不可」「没有」之类否定/情态短语误删，
 * 也让「守夜」「灯塔」这类实词双字组始终可检索。
 */
export const CJK_STOPWORDS = Object.freeze([
  '的', '了', '吗', '呢', '吧', '啊', '呀', '哦', '嗯', '么', '嘛', '啦', '哇',
  '是', '在', '我', '你', '您', '他', '她', '它', '们', '这', '那', '就', '也', '都', '很',
  '和', '与', '及', '或', '而', '但', '却', '之', '其', '被', '把', '给', '让', '对', '向', '从', '到', '于', '以', '为',
  '着', '过', '得', '地', '又', '还', '再', '才', '只', '个',
])

const EN_STOP_SET = new Set(EN_STOPWORDS)
const CJK_STOP_SET = new Set(CJK_STOPWORDS)

// 汉字范围：CJK 扩展 A、基本区、兼容表意文字（均为 BMP，单码元一字）。
const HAN_RANGE = '\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF'
const TOKEN_SCAN_RE = new RegExp('([a-z0-9_]+)|([' + HAN_RANGE + ']+)', 'g')

/**
 * 确定性分词，查询与文档共用同一函数。
 * @param {unknown} text
 * @returns {string[]} 规范化词项数组（保留重复；顺序：按文本出现顺序，同一汉字段先单字后二元组）
 */
export function tokenize(text) {
  if (typeof text !== 'string' || text === '') return []
  const normalized = text.normalize('NFKC').toLowerCase()
  const out = []
  for (const match of normalized.matchAll(TOKEN_SCAN_RE)) {
    if (match[1] !== undefined) {
      if (!EN_STOP_SET.has(match[1])) out.push(match[1])
      continue
    }
    const run = match[2]
    // 单字：过滤停用字
    for (const ch of run) {
      if (!CJK_STOP_SET.has(ch)) out.push(ch)
    }
    // 相邻二元组：一律保留
    for (let i = 0; i + 1 < run.length; i += 1) out.push(run.slice(i, i + 2))
  }
  return out
}

/* ────────────────────────────── 记忆条目规范化 ────────────────────────────── */

function normalizeSeq(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? (value === 0 ? 0 : value) : 0
}

function validTimeString(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed === '' || trimmed.length > MEMORY_LIMITS.timeString) return null
  return Number.isFinite(Date.parse(trimmed)) ? trimmed : null
}

function normalizeTags(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  const seen = new Set()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const tag = item.trim().slice(0, MEMORY_LIMITS.tag)
    if (tag === '' || seen.has(tag)) continue
    seen.add(tag)
    out.push(tag)
    if (out.length >= MEMORY_LIMITS.tags) break
  }
  return out
}

function normalizeSourceRefs(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw) {
    if (!isObject(item)) continue
    const ref = {}
    if (typeof item.sessionId === 'string') {
      const sessionId = item.sessionId.trim().slice(0, MEMORY_LIMITS.refSessionId)
      if (sessionId !== '') ref.sessionId = sessionId
    }
    if (typeof item.seq === 'number' && Number.isSafeInteger(item.seq) && item.seq >= 0) {
      ref.seq = item.seq === 0 ? 0 : item.seq
    }
    if (typeof item.role === 'string') {
      const role = item.role.trim().slice(0, MEMORY_LIMITS.refRole)
      if (role !== '') ref.role = role
    }
    if (typeof item.quote === 'string') {
      const quote = item.quote.trim().slice(0, MEMORY_LIMITS.refQuote)
      if (quote !== '') ref.quote = quote
    }
    // 只保留白名单里的安全标量；纯空壳（没有可用字段）不构成来源，直接丢弃
    if (Object.keys(ref).length === 0) continue
    out.push(ref)
    if (out.length >= MEMORY_LIMITS.sourceRefs) break
  }
  return out
}

/**
 * 校验/规范化单条记忆。宽容字段（title/tags/sourceRefs/seq/时间/pinned）截断、丢弃或回退缺省；
 * 只有 text 是硬约束：必须是字符串、trim 后非空且不超过 100000 字符，否则抛 TypeError（store 转 400）。
 * 不生成 id：只有匹配 /^mem-[a-z0-9-]{4,64}$/ 的 id 才保留；未知字段与 sourceRefs 里的未知字段全部丢弃。
 *
 * @param {object} raw
 * @returns {{id?:string,kind:string,title:string,text:string,tags:string[],sourceRefs:object[],introducedAtSeq:number,createdAt?:string,updatedAt?:string,pinned:boolean}}
 */
export function normalizeMemoryEntry(raw) {
  if (!isObject(raw)) throw new TypeError('记忆条目必须是对象')
  if (typeof raw.text !== 'string') throw new TypeError('记忆条目 text 必填且必须是字符串')
  const text = raw.text.trim()
  if (text === '') throw new TypeError('记忆条目 text 不能为空')
  if (text.length > MEMORY_LIMITS.text) throw new TypeError('记忆条目 text 过长（上限 ' + MEMORY_LIMITS.text + ' 字符）')

  const out = {}
  if (typeof raw.id === 'string' && MEMORY_ID_RE.test(raw.id)) out.id = raw.id
  out.kind = typeof raw.kind === 'string' && KIND_SET.has(raw.kind) ? raw.kind : 'note'
  out.title = typeof raw.title === 'string' ? raw.title.trim().slice(0, MEMORY_LIMITS.title) : ''
  out.text = text
  out.tags = normalizeTags(raw.tags)
  out.sourceRefs = normalizeSourceRefs(raw.sourceRefs)
  out.introducedAtSeq = normalizeSeq(raw.introducedAtSeq)
  const createdAt = validTimeString(raw.createdAt)
  if (createdAt !== null) out.createdAt = createdAt
  const updatedAt = validTimeString(raw.updatedAt)
  if (updatedAt !== null) out.updatedAt = updatedAt
  out.pinned = raw.pinned === true
  return out
}

/**
 * 宽容读取记忆状态：接受 { version, entries:[...] } 或直接数组。
 * 逐条 normalizeMemoryEntry，失败、无合法 id、id 重复（保留先出现的合法项）的记录跳过；
 * 永远返回全新对象 { version:1, entries:[...] }，不修改入参。版本号不参与兼容判断。
 *
 * @param {unknown} raw
 * @returns {{version:1,entries:object[]}}
 */
export function normalizeMemoryState(raw) {
  let list = []
  if (Array.isArray(raw)) list = raw
  else if (isObject(raw) && Array.isArray(raw.entries)) list = raw.entries
  const entries = []
  const seen = new Set()
  for (const item of list) {
    let normalized
    try {
      normalized = normalizeMemoryEntry(item)
    } catch {
      continue
    }
    if (typeof normalized.id !== 'string' || seen.has(normalized.id)) continue
    seen.add(normalized.id)
    entries.push(normalized)
  }
  return { version: MEMORY_VERSION, entries }
}

/**
 * summary 条目的来源校验：仅当规范化后 kind==='summary' 且至少有一条有效 sourceRef 时返回 true；
 * 非 summary、空来源、无效来源或非法条目一律 false。
 */
export function validateSummaryRefs(entry) {
  let normalized
  try {
    normalized = normalizeMemoryEntry(entry)
  } catch {
    return false
  }
  return normalized.kind === 'summary' && normalized.sourceRefs.length > 0
}

/* ────────────────────────────── 分支切点复制 ────────────────────────────── */

function clonePlain(value, seen) {
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return seen.get(value)
  if (Array.isArray(value)) {
    const out = []
    seen.set(value, out)
    for (const item of value) out.push(clonePlain(item, seen))
    return out
  }
  const out = {}
  seen.set(value, out)
  for (const key of Object.keys(value)) {
    const copy = clonePlain(value[key], seen)
    if (key === '__proto__') {
      Object.defineProperty(out, key, { value: copy, enumerable: true, writable: true, configurable: true })
    } else {
      out[key] = copy
    }
  }
  return out
}

/**
 * 分支复制：返回 entry.introducedAtSeq <= cutSeq 的条目全新深拷贝数组，保持原顺序。
 * cutSeq 不是有限数（NaN / ±Infinity / 字符串 / 缺省等）时按 0 处理，即只保留 introducedAtSeq 为 0 的条目；
 * 负数有限 cutSeq 按原值比较（不会保留任何非负 introducedAtSeq 的条目）。
 * 条目缺省/非法的 introducedAtSeq 视为 0；非数组返回 []；非对象元素跳过；不修改入参数组与条目。
 */
export function splitMemoryByCut(entries, cutSeq) {
  if (!Array.isArray(entries)) return []
  const cut = typeof cutSeq === 'number' && Number.isFinite(cutSeq) ? cutSeq : 0
  const out = []
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    const rawSeq = entry.introducedAtSeq
    const seq = typeof rawSeq === 'number' && Number.isSafeInteger(rawSeq) && rawSeq >= 0 ? rawSeq : 0
    if (seq <= cut) out.push(clonePlain(entry, new WeakMap()))
  }
  return out
}

/* ────────────────────────────── BM25 ────────────────────────────── */

function normalizeLimit(value, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const n = Math.floor(value)
  if (n < 1) return 1
  if (n > MEMORY_LIMITS.maxLimit) return MEMORY_LIMITS.maxLimit
  return n
}

// 仅用于 retrieveMemory 的通道限额：允许 0（关闭通道），其余夹到 1..50；非数字/非有限回退缺省。
function normalizeChannelLimit(value, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const n = Math.floor(value)
  if (n < 1) return 0
  if (n > MEMORY_LIMITS.maxLimit) return MEMORY_LIMITS.maxLimit
  return n
}

function normalizeK1(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : BM25_DEFAULTS.k1
}

function normalizeB(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return BM25_DEFAULTS.b
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}

/**
 * 构建 BM25 倒排统计（不可变使用：之后改 documents 原数组不会影响索引）。
 * 文档可为字符串（id 取原下标），或 { id?, text } / { id?, content } 对象。
 * id 接受非空字符串或有限数字，否则回退为原下标。只索引正文 text（无字符串 text 时回退 content）。
 * 所有输入文档都计入 N 与平均长度（空文档不产生词频，不会命中）。
 *
 * @param {Array<string|{id?:string|number,text?:string,content?:string}>} documents
 * @param {{k1?:number,b?:number}} [options]
 * @returns {object} 索引对象，可直接传给 searchTexts
 */
export function buildIndex(documents, options = {}) {
  const opts = isObject(options) ? options : {}
  const k1 = normalizeK1(opts.k1)
  const b = normalizeB(opts.b)
  const list = Array.isArray(documents) ? documents : []
  const docs = []
  const df = new Map()
  let totalLength = 0

  for (let docIndex = 0; docIndex < list.length; docIndex += 1) {
    const raw = list[docIndex]
    let text = ''
    let id = docIndex
    if (typeof raw === 'string') {
      text = raw
    } else if (raw !== null && typeof raw === 'object') {
      if (typeof raw.text === 'string') text = raw.text
      else if (typeof raw.content === 'string') text = raw.content
      const rawId = raw.id
      if ((typeof rawId === 'string' && rawId !== '') || (typeof rawId === 'number' && Number.isFinite(rawId))) id = rawId
    }
    const terms = tokenize(text)
    const tf = new Map()
    for (const term of terms) tf.set(term, (tf.get(term) || 0) + 1)
    for (const term of tf.keys()) df.set(term, (df.get(term) || 0) + 1)
    totalLength += terms.length
    docs.push({ id, docIndex, length: terms.length, tf })
  }

  const docCount = docs.length
  const avgdl = docCount > 0 ? totalLength / docCount : 0
  const idf = new Map()
  for (const [term, freq] of df) idf.set(term, Math.log(1 + (docCount - freq + 0.5) / (freq + 0.5)))
  return { type: BM25_INDEX_TYPE, version: 1, k1, b, docCount, avgdl, df, idf, documents: docs }
}

function uniqueQueryTerms(query) {
  if (typeof query !== 'string' || query === '') return []
  const out = []
  const seen = new Set()
  for (const term of tokenize(query)) {
    if (seen.has(term)) continue
    seen.add(term)
    out.push(term)
  }
  return out
}

function rankIndex(index, queryTerms, k1, b) {
  const hits = []
  if (queryTerms.length === 0) return hits
  const avgdl = index.avgdl
  if (typeof avgdl !== 'number' || !Number.isFinite(avgdl) || avgdl <= 0) return hits
  const docs = index.documents
  const idf = index.idf
  if (!Array.isArray(docs) || !(idf instanceof Map)) return hits

  for (const doc of docs) {
    if (!doc || !(doc.tf instanceof Map)) continue
    const dl = typeof doc.length === 'number' && Number.isFinite(doc.length) && doc.length > 0 ? doc.length : 0
    if (dl <= 0) continue
    const matchedTerms = []
    let score = 0
    for (const term of queryTerms) {
      const tf = doc.tf.get(term)
      if (typeof tf !== 'number' || tf <= 0) continue
      const termIdf = idf.get(term)
      if (typeof termIdf !== 'number' || !Number.isFinite(termIdf) || termIdf <= 0) continue
      matchedTerms.push(term)
      const norm = 1 - b + b * (dl / avgdl)
      score += termIdf * ((tf * (k1 + 1)) / (tf + k1 * norm))
    }
    if (matchedTerms.length === 0) continue
    if (!Number.isFinite(score) || score <= 0) continue
    hits.push({ id: doc.id, score, terms: matchedTerms.slice(), matchedTerms, docIndex: doc.docIndex })
  }
  hits.sort((left, right) => (right.score - left.score) || (left.docIndex - right.docIndex))
  return hits
}

/**
 * BM25 检索。documentsOrIndex 可以是文档数组（内部现场 buildIndex）或 buildIndex 的返回值。
 * options：limit（默认 8，夹到 1..50）、k1、b（传索引时缺省沿用索引值）。
 * 返回 [{ id, score, terms, matchedTerms, docIndex }]；无匹配、空查询、非法输入 → []。
 * score 为原始浮点；同分按 docIndex 升序；不修改文档与索引。
 */
export function searchTexts(documentsOrIndex, query, options = {}) {
  const opts = isObject(options) ? options : {}
  const limit = normalizeLimit(opts.limit, MEMORY_LIMITS.searchLimit)
  const queryTerms = uniqueQueryTerms(query)
  if (queryTerms.length === 0) return []
  let index
  if (Array.isArray(documentsOrIndex)) {
    index = buildIndex(documentsOrIndex, opts)
  } else if (isObject(documentsOrIndex) && documentsOrIndex.type === BM25_INDEX_TYPE && Array.isArray(documentsOrIndex.documents)) {
    index = documentsOrIndex
  } else {
    return []
  }
  if (index.docCount === 0 || index.documents.length === 0) return []
  const k1 = opts.k1 === undefined ? normalizeK1(index.k1) : normalizeK1(opts.k1)
  const b = opts.b === undefined ? normalizeB(index.b) : normalizeB(opts.b)
  return rankIndex(index, queryTerms, k1, b).slice(0, limit)
}

/* ────────────────────────────── 片段摘录 ────────────────────────────── */

const SNIPPET_ELLIPSIS = '…'
const ASCII_TERM_RE = /^[A-Za-z0-9_]+$/

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 在 text 里找 matchedTerms 中最早出现的词（拉丁/数字词要求整词边界，汉字词按字面），
 * 用于把片段窗口对准第一个命中。大小写不敏感；找不到返回 null。
 */
function locateFirstTerm(text, terms) {
  let bestIndex = -1
  let bestLength = 1
  for (const term of terms) {
    if (typeof term !== 'string' || term === '') continue
    let index = -1
    if (ASCII_TERM_RE.test(term)) {
      const re = new RegExp('(^|[^A-Za-z0-9_])' + escapeRegExp(term) + '(?![A-Za-z0-9_])', 'i')
      const match = re.exec(text)
      if (match !== null) index = match.index + match[1].length
    } else {
      const re = new RegExp(escapeRegExp(term), 'i')
      const match = re.exec(text)
      if (match !== null) index = match.index
    }
    if (index < 0) continue
    const length = Math.min(term.length, text.length - index)
    if (bestIndex < 0 || index < bestIndex || (index === bestIndex && length > bestLength)) {
      bestIndex = index
      bestLength = Math.max(1, length)
    }
  }
  return bestIndex >= 0 ? { index: bestIndex, length: bestLength } : null
}

/**
 * 纯函数摘录：text 不超过 max 时原样返回；否则尽量以最早命中词为中心取窗口，
 * 放不下的一侧用单字符省略号 '…' 标记，总长度（UTF-16 码元）不超过 max，且不劈开代理对。
 * 找不到命中时取开头 max-1 个码元加 '…'。非字符串 text → ''；max 非有限数 → 240；
 * max 向下取整，<=0 → ''；text 长于 max 且 max<=2 时只返回开头加省略号。
 *
 * @param {unknown} text
 * @param {string|string[]} [matchedTerms]
 * @param {number} [max=240]
 * @returns {string}
 */
export function makeSnippet(text, matchedTerms, max = MEMORY_LIMITS.snippet) {
  if (typeof text !== 'string' || text === '') return ''
  const budget = typeof max === 'number' && Number.isFinite(max) ? Math.floor(max) : MEMORY_LIMITS.snippet
  if (budget <= 0) return ''
  if (text.length <= budget) return text
  if (budget <= 2) return text.slice(0, budget - 1) + SNIPPET_ELLIPSIS

  const terms = typeof matchedTerms === 'string' ? [matchedTerms] : Array.isArray(matchedTerms) ? matchedTerms : []
  const found = locateFirstTerm(text, terms)
  if (found === null) return text.slice(0, budget - 1) + SNIPPET_ELLIPSIS

  const startFor = contentLen => {
    const effective = Math.min(found.length, contentLen)
    let start = found.index - Math.floor((contentLen - effective) / 2)
    if (start < 0) start = 0
    const maxStart = text.length - contentLen
    if (start > maxStart) start = maxStart
    return start
  }
  const trimSurrogate = (start, end) => {
    if (start > 0 && start < end) {
      const code = text.charCodeAt(start)
      if (code >= 0xDC00 && code <= 0xDFFF) start += 1
    }
    if (end > start && end < text.length) {
      const code = text.charCodeAt(end - 1)
      if (code >= 0xD800 && code <= 0xDBFF) end -= 1
    }
    return [start, end]
  }

  // 先预留 1 个省略号位置；若窗口两侧都要省略号，再让出 1 个码元的内容预算。
  let contentLen = budget - 1
  let start = startFor(contentLen)
  let end = start + contentLen
  ;[start, end] = trimSurrogate(start, end)
  let lead = start > 0
  let trail = end < text.length
  if ((lead ? 1 : 0) + (trail ? 1 : 0) > budget - contentLen) {
    contentLen = budget - 2
    if (contentLen < 1) return SNIPPET_ELLIPSIS
    start = startFor(contentLen)
    end = start + contentLen
    ;[start, end] = trimSurrogate(start, end)
    lead = start > 0
    trail = end < text.length
  }
  if (end <= start) return SNIPPET_ELLIPSIS
  return (lead ? SNIPPET_ELLIPSIS : '') + text.slice(start, end) + (trail ? SNIPPET_ELLIPSIS : '')
}

/* ────────────────────────────── 记忆检索 ────────────────────────────── */

function collectFilterStrings(opts, keys) {
  const out = []
  const seen = new Set()
  for (const key of keys) {
    const value = opts[key]
    const list = typeof value === 'string' ? [value] : Array.isArray(value) ? value : []
    for (const item of list) {
      if (typeof item !== 'string') continue
      const text = item.trim()
      if (text === '' || seen.has(text)) continue
      seen.add(text)
      out.push(text)
    }
  }
  return out
}

function kindsFilter(opts) {
  const values = collectFilterStrings(opts, ['kind', 'kinds'])
  return values.length > 0 ? new Set(values) : null
}

function tagsFilter(opts) {
  // 条目 tag 规范化时截到 40；过滤词同样按 trim + 40 截断，避免长词永远匹配不上
  const values = collectFilterStrings(opts, ['tag', 'tags']).map(value => value.slice(0, MEMORY_LIMITS.tag))
  return values.length > 0 ? values : null
}

function copyEntryForHit(entry, hit) {
  const out = {
    source: 'memory',
    id: entry.id,
    kind: entry.kind,
    title: entry.title,
    snippet: '',
    score: hit.score,
    matchedTerms: hit.matchedTerms,
    text: entry.text,
    introducedAtSeq: entry.introducedAtSeq,
    tags: entry.tags.slice(),
    sourceRefs: entry.sourceRefs.map(ref => ({ ...ref })),
    pinned: entry.pinned,
    needsOriginalCheck: entry.kind === 'summary',
  }
  if (entry.createdAt !== undefined) out.createdAt = entry.createdAt
  if (entry.updatedAt !== undefined) out.updatedAt = entry.updatedAt
  return out
}

/**
 * 在给定记忆条目里检索。每条先 normalizeMemoryEntry（非法条目跳过），无合法 id 的跳过；
 * 无可检索词元的跳过；summary 没有有效 sourceRefs 的跳过（不可见，绝不作为无来源命中）。
 * options：limit（默认 8，夹到 1..50）、kind/kinds（并集，OR）、tag/tags（必须全部具备，AND）、
 *          k1、b、snippetLength（传给 makeSnippet，默认 240）。过滤在建立索引之前生效。
 * 只索引正文 text，不索引 title / tags。
 *
 * @returns {{hits:object[],total:number,needsOriginalCheck:boolean}} total 为截断前命中总数；
 *          每条 hit 含 source:'memory'、id、kind、title、snippet、score、matchedTerms、完整 text、
 *          introducedAtSeq、tags、sourceRefs、pinned、needsOriginalCheck、可选 createdAt/updatedAt。
 */
export function searchMemory(entries, query, options = {}) {
  const opts = isObject(options) ? options : {}
  const limit = normalizeLimit(opts.limit, MEMORY_LIMITS.searchLimit)
  const queryTerms = uniqueQueryTerms(query)
  if (queryTerms.length === 0) return { hits: [], total: 0, needsOriginalCheck: false }

  const list = Array.isArray(entries) ? entries : []
  const kindFilter = kindsFilter(opts)
  const tagFilter = tagsFilter(opts)
  const eligible = []
  for (const raw of list) {
    let entry
    try {
      entry = normalizeMemoryEntry(raw)
    } catch {
      continue
    }
    if (typeof entry.id !== 'string') continue
    if (entry.kind === 'summary' && entry.sourceRefs.length === 0) continue
    if (kindFilter !== null && !kindFilter.has(entry.kind)) continue
    if (tagFilter !== null && !tagFilter.every(tag => entry.tags.includes(tag))) continue
    if (tokenize(entry.text).length === 0) continue
    eligible.push(entry)
  }
  if (eligible.length === 0) return { hits: [], total: 0, needsOriginalCheck: false }

  const index = buildIndex(eligible.map(entry => ({ id: entry.id, text: entry.text })), opts)
  const ranked = rankIndex(index, queryTerms, normalizeK1(index.k1), normalizeB(index.b))
  if (ranked.length === 0) return { hits: [], total: 0, needsOriginalCheck: false }

  const snippetMax = opts.snippetLength === undefined ? MEMORY_LIMITS.snippet : opts.snippetLength
  const hits = ranked.slice(0, limit).map(hit => {
    const entry = eligible[hit.docIndex]
    const out = copyEntryForHit(entry, hit)
    out.snippet = makeSnippet(entry.text, hit.matchedTerms, snippetMax)
    return out
  })
  return { hits, total: ranked.length, needsOriginalCheck: hits.some(hit => hit.needsOriginalCheck) }
}

/* ────────────────────────────── 历史消息检索 ────────────────────────────── */

function normalizeHistoryMessage(raw, messageIndex) {
  if (!isObject(raw)) return null
  if (typeof raw.role !== 'string') return null
  const role = raw.role.trim().toLowerCase()
  if (role === '') return null
  let text
  if (typeof raw.text === 'string') text = raw.text
  else if (typeof raw.content === 'string') text = raw.content
  else return null

  let id
  if (typeof raw.id === 'string' && raw.id.trim() !== '') id = raw.id
  else if (typeof raw.id === 'number' && Number.isFinite(raw.id)) id = raw.id
  else id = 'history-' + messageIndex

  const item = { id, role, text, docIndex: messageIndex }
  for (const key of ['seq', 'turn', 'floor']) {
    const value = raw[key]
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) item[key] = value === 0 ? 0 : value
  }
  if (typeof raw.sessionId === 'string') {
    const sessionId = raw.sessionId.trim().slice(0, MEMORY_LIMITS.refSessionId)
    if (sessionId !== '') item.sessionId = sessionId
  }
  return item
}

function roleFilter(opts) {
  const raw = opts.role
  const list = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : []
  const roles = new Set()
  for (const item of list) {
    if (typeof item !== 'string') continue
    const role = item.trim().toLowerCase()
    if (role !== '') roles.add(role)
  }
  return roles.size > 0 ? roles : null
}

/**
 * 在权威历史消息里检索。每项须是对象且 role 为非空字符串；正文取 text（非字符串时回退 content）；
 * 无可检索词元、role/正文字段非法的消息跳过。role 规范化为 trim+小写。
 * options：limit（默认 6，夹到 1..50）、role（字符串或数组，OR，过滤在建立索引之前生效）、
 *          k1、b、snippetLength（默认 240）。只索引消息正文，不索引 id/role。
 *
 * @returns {{hits:object[],total:number}} total 为截断前命中总数；每条 hit：
 *   { source:'history', id, msgId, role, seq?, turn?, floor?, snippet, score, matchedTerms, text, docIndex, sessionId? }
 *   id/msgId：消息自带非空字符串 id 或有限数字 id，否则为 'history-' + 原消息下标；docIndex 恒为原消息下标；
 *   seq/turn/floor 仅当原消息为非负安全整数时保留。text 为未截断原文。
 */
export function searchHistory(messages, query, options = {}) {
  const opts = isObject(options) ? options : {}
  const limit = normalizeLimit(opts.limit, MEMORY_LIMITS.historyLimit)
  const queryTerms = uniqueQueryTerms(query)
  if (queryTerms.length === 0) return { hits: [], total: 0 }

  const list = Array.isArray(messages) ? messages : []
  const allowedRoles = roleFilter(opts)
  const eligible = []
  for (let index = 0; index < list.length; index += 1) {
    const message = normalizeHistoryMessage(list[index], index)
    if (message === null) continue
    if (allowedRoles !== null && !allowedRoles.has(message.role)) continue
    if (tokenize(message.text).length === 0) continue
    eligible.push(message)
  }
  if (eligible.length === 0) return { hits: [], total: 0 }

  const index = buildIndex(eligible.map(message => ({ id: message.id, text: message.text })), opts)
  const ranked = rankIndex(index, queryTerms, normalizeK1(index.k1), normalizeB(index.b))
  if (ranked.length === 0) return { hits: [], total: 0 }

  const snippetMax = opts.snippetLength === undefined ? MEMORY_LIMITS.snippet : opts.snippetLength
  const hits = ranked.slice(0, limit).map(hit => {
    const message = eligible[hit.docIndex]
    const out = { source: 'history', id: message.id, msgId: message.id, role: message.role }
    if (message.seq !== undefined) out.seq = message.seq
    if (message.turn !== undefined) out.turn = message.turn
    if (message.floor !== undefined) out.floor = message.floor
    out.snippet = makeSnippet(message.text, hit.matchedTerms, snippetMax)
    out.score = hit.score
    out.matchedTerms = hit.matchedTerms
    out.text = message.text
    out.docIndex = message.docIndex
    if (message.sessionId !== undefined) out.sessionId = message.sessionId
    return out
  })
  return { hits, total: ranked.length }
}

/* ────────────────────────────── 双来源融合 ────────────────────────────── */

/**
 * 记忆 + 权威历史两路检索并融合。
 * input：{ entries?: 规范化或可规范化的记忆条目[], messages?: 历史消息[] }，缺失/非数组按 []。
 * options：limitMemory（默认 5）、limitHistory（默认 6），上限夹到 50；传 0 或负数表示关闭该通道
 *          （该通道返回空、总量为 0，不参与融合）；其余检索选项
 *          （kind/kinds/tag/tags/role/k1/b/snippetLength）原样传给对应通道。
 *
 * 返回 {
 *   query, hits, memoryHits, historyHits, counts, total, needsOriginalCheck
 * }
 *   - memoryHits：searchMemory 的原始命中（score 为原始 BM25 分，source:'memory'）；
 *   - historyHits：searchHistory 的原始命中（score 为原始 BM25 分，source:'history'）；
 *   - hits：两通道各自截断后的命中合并。每条把 score 除以本通道最高分做归一化（最高分恒为 1），
 *     再按归一化 score 降序；同分时 memory 在 history 前，同通道内保持原顺序。
 *     融合后的 score 是归一化分，rawScore 是原始 BM25 分，source 标明来源；无整体条数上限（至多两通道 limit 之和）。
 *   - counts：{ memory, history, total, memoryTotal, historyTotal }，前三个是返回条数，
 *     后两个是各通道截断前的命中总数。
 *   - needsOriginalCheck：返回的 memoryHits 里是否含 summary 条目（其自身也带 kind/sourceRefs/needsOriginalCheck）。
 */
export function retrieveMemory(input, query, options = {}) {
  const opts = isObject(options) ? options : {}
  const source = isObject(input) ? input : {}
  const entries = Array.isArray(source.entries) ? source.entries : []
  const messages = Array.isArray(source.messages) ? source.messages : []
  const q = typeof query === 'string' ? query : ''
  const limitMemory = normalizeChannelLimit(opts.limitMemory, MEMORY_LIMITS.memoryLimit)
  const limitHistory = normalizeChannelLimit(opts.limitHistory, MEMORY_LIMITS.historyLimit)

  // 限额为 0 即关闭该通道：不检索、不占用时，也不计入任何总量
  const memory = limitMemory > 0 ? searchMemory(entries, query, { ...opts, limit: limitMemory }) : { hits: [], total: 0, needsOriginalCheck: false }
  const history = limitHistory > 0 ? searchHistory(messages, query, { ...opts, limit: limitHistory }) : { hits: [], total: 0 }

  const normalizeChannel = (hits, channelOrder) => {
    let max = 0
    for (const hit of hits) if (hit.score > max) max = hit.score
    return hits.map((hit, channelIndex) => ({
      ...hit,
      rawScore: hit.score,
      score: max > 0 ? hit.score / max : 0,
      channelOrder,
      channelIndex,
    }))
  }
  const fused = [...normalizeChannel(memory.hits, 0), ...normalizeChannel(history.hits, 1)]
  fused.sort((left, right) => (right.score - left.score) || (left.channelOrder - right.channelOrder) || (left.channelIndex - right.channelIndex))
  const hits = fused.map(item => {
    const { channelOrder, channelIndex, ...hit } = item
    return hit
  })

  const counts = {
    memory: memory.hits.length,
    history: history.hits.length,
    total: hits.length,
    memoryTotal: memory.total,
    historyTotal: history.total,
  }
  return {
    query: q,
    hits,
    memoryHits: memory.hits,
    historyHits: history.hits,
    counts,
    total: hits.length,
    needsOriginalCheck: memory.hits.some(hit => hit.kind === 'summary'),
  }
}
