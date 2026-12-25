/**
 * 角色卡年龄无害化：纯文本确定性改写，不调用模型。
 * 目标：移除卡内未成年年龄与明确的幼态年龄标记，保留其他设定、段落和年龄差。
 * 纯函数，无 I/O；文件读写与备份在 cards.mjs。
 */

import { DEFAULT_PROTECTED_CARD_PREFIXES, resolveProtectedCardPrefixes } from './portability.mjs'

export const ADULT_AGE = 18
// 兼容旧引用：默认名单来自 lib/portability.mjs；实际判定可用第二参数或 DSH_TAVERN_PROTECTED_CARD_PREFIXES 覆盖。
export const PROTECTED_CARD_PREFIXES = DEFAULT_PROTECTED_CARD_PREFIXES

export function isProtectedCard(cardId, prefixes) {
  const list = prefixes === undefined ? resolveProtectedCardPrefixes() : resolveProtectedCardPrefixes(prefixes)
  return typeof cardId === 'string' && list.some(prefix => prefix !== '' && cardId.startsWith(prefix))
}

const CN_DIGIT = { '〇': 0, '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 }
const CN_UNIT = { '十': 10, '百': 100, '千': 1000 }
const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']

function digitsToChinese(n) {
  if (n < 10) return CN_DIGITS[n]
  if (n < 20) return '十' + (n % 10 === 0 ? '' : CN_DIGITS[n % 10])
  if (n < 100) return CN_DIGITS[Math.floor(n / 10)] + '十' + (n % 10 === 0 ? '' : CN_DIGITS[n % 10])
  if (n < 1000) {
    const tens = Math.floor((n % 100) / 10)
    return CN_DIGITS[Math.floor(n / 100)] + '百' + (tens === 0 ? (n % 10 === 0 ? '' : '零' + CN_DIGITS[n % 10]) : CN_DIGITS[tens] + '十' + (n % 10 === 0 ? '' : CN_DIGITS[n % 10]))
  }
  return String(n)
}

function parseChineseBase(raw) {
  let total = 0
  let num = 0
  for (const ch of raw) {
    if (Object.hasOwn(CN_DIGIT, ch)) { num = CN_DIGIT[ch]; continue }
    if (Object.hasOwn(CN_UNIT, ch)) {
      if (num === 0) num = 1
      total += num * CN_UNIT[ch]
      num = 0
      continue
    }
    return null
  }
  return total + num
}

/** 解析中文岁数；约数（十六七、十几）返回 min/max 与 approx。 */
function parseChineseAge(raw) {
  const s = String(raw || '').trim()
  if (s === '') return null
  if (s === '半') return { min: 0.5, max: 0.5, approx: false }
  if (/[万亿元兆]/.test(s)) return { min: 10000, max: 10000, approx: false }
  if (s.includes('几')) {
    const head = s.replace(/几/g, '')
    if (head === '') return { min: 0, max: 9, approx: true }
    const base = parseChineseBase(head)
    if (base === null) return null
    const span = head.endsWith('十') ? 9 : head.endsWith('百') ? 99 : 9
    return { min: base, max: base + span, approx: true }
  }
  // 十六七 / 二十三四：末尾两个相邻数字表示约数范围
  const adjacent = /^(.*[十百千])([一二三四五六七八九])([一二三四五六七八九])$/.exec(s)
  if (adjacent) {
    const base = parseChineseBase(adjacent[1] + adjacent[2])
    const last = CN_DIGIT[adjacent[3]]
    if (base !== null) return { min: base, max: base + (last - CN_DIGIT[adjacent[2]]), approx: true }
  }
  if (!/[十百千]/.test(s)) {
    const nums = []
    for (const ch of s) {
      if (!Object.hasOwn(CN_DIGIT, ch)) return null
      nums.push(CN_DIGIT[ch])
    }
    if (nums.length === 1) return { min: nums[0], max: nums[0], approx: false }
    if (nums.length === 2 && nums[1] - nums[0] === 1) return { min: nums[0], max: nums[1], approx: true }
    return null
  }
  const n = parseChineseBase(s)
  if (n === null) return null
  return { min: n, max: n, approx: false }
}

function isDifferencePrefix(full, offset) {
  const prefix = full.slice(Math.max(0, offset - 22), offset)
  const tail = prefix.split(/[，。；;！？!?\n]/).pop()
  if (/(?:比[^，。；;！？!?\n]{0,14}?)(?:年长|年轻|大|小|多|少|长|晚|早|相差|差)(?:了|她|他|我|你|对方)?\s*$/.test(tail)) return true
  if (/(?:相差|年长|年轻|大|小|长|晚|早|差)(?:了|她|他|我|你|对方)?\s*$/.test(tail)) return true
  return false
}

function mapMinorRange(min, max, separator, chinese, approx = false) {
  const lo0 = Math.min(min, max)
  const hi0 = Math.max(min, max)
  if (lo0 >= ADULT_AGE) return null
  if (chinese) {
    if (separator) {
      const hi = hi0 < ADULT_AGE ? ADULT_AGE + (hi0 - lo0) : hi0
      return '十八' + separator + digitsToChinese(hi)
    }
    // 中文相邻数（十六七/十几）统一写成十八九，保留约数语气；单个年龄写十八
    return approx || max > min ? '十八九' : '十八'
  }
  if (separator) {
    const hi = hi0 < ADULT_AGE ? ADULT_AGE + (hi0 - lo0) : hi0
    return hi === ADULT_AGE ? '18' : '18' + separator + String(hi)
  }
  return '18'
}

const CN_CHARS = '零〇一二两三四五六七八九十百千万亿半几'
const AGE_RE = new RegExp('(?<![0-9.])(?:\\d{1,4}|[' + CN_CHARS + ']{1,8})(?:\\s*[-~～–—至到]\\s*(?:\\d{1,4}|[' + CN_CHARS + ']{1,8}))?(?:\\s*(?:来|多)?\\s*(?:周)?(?:岁|歲))', 'g')

function replaceAges(text) {
  let count = 0
  const out = text.replace(AGE_RE, (match, offset, full) => {
    const m = /^(\d{1,4}|[零〇一二两三四五六七八九十百千万亿半几]{1,8})(?:\s*([-~～–—至到])\s*(\d{1,4}|[零〇一二两三四五六七八九十百千万亿半几]{1,8}))?(\s*(?:来|多)?\s*(?:周)?(?:岁|歲))$/.exec(match)
    if (!m) return match
    if (isDifferencePrefix(full, offset)) return match
    const firstRaw = m[1]
    const sep = m[2] || ''
    const secondRaw = m[3] || ''
    const suffix = m[4] || ''
    const chinese = !/^\d+$/.test(firstRaw)
    const first = chinese ? parseChineseAge(firstRaw) : { min: Number(firstRaw), max: Number(firstRaw), approx: false }
    if (!first) return match
    if (!sep) {
      if (first.min >= ADULT_AGE) return match
      const replacement = mapMinorRange(first.min, first.max, '', chinese, first.approx) + suffix
      if (replacement === match) return match
      count += 1
      return replacement
    }
    const secondChinese = !/^\d+$/.test(secondRaw)
    const second = secondChinese ? parseChineseAge(secondRaw) : { min: Number(secondRaw), max: Number(secondRaw), approx: false }
    if (!second) return match
    if (Math.min(first.min, second.min) >= ADULT_AGE) return match
    // 两端都未成年按原跨度平移，最低为 18；只低不改高
    const lo = Math.min(first.min, second.min)
    const hi = Math.max(first.max, second.max)
    const mappedLo = ADULT_AGE
    const mappedHi = hi < ADULT_AGE ? ADULT_AGE + (hi - lo) : hi
    const joiner = m[0].slice(m[1].length, m[0].length - suffix.length - m[3].length).trim() || sep
    const replacement = (chinese ? digitsToChinese(mappedLo) : String(mappedLo)) + joiner + (chinese ? digitsToChinese(mappedHi) : String(mappedHi)) + suffix
    if (replacement === match) return match
    count += 1
    return replacement
  })
  return { text: out, count }
}

function replaceEnglishAges(text) {
  let count = 0
  let out = text.replace(/\b(age[sd]?)(["']?\s*[:=]\s*["']?\s*)(\d{1,3})(?:\s*([-~～])\s*(\d{1,3}))?/gi, (match, label, mid, aRaw, sep, bRaw, offset, full) => {
    if (isDifferencePrefix(full, offset)) return match
    const a = Number(aRaw)
    if (!bRaw) {
      if (a >= ADULT_AGE) return match
      count += 1
      return label + mid + '18'
    }
    const b = Number(bRaw)
    if (a >= ADULT_AGE && b >= ADULT_AGE) return match
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    const mappedHi = hi < ADULT_AGE ? ADULT_AGE + (hi - lo) : hi
    count += 1
    return label + mid + '18' + (sep || '-') + String(mappedHi)
  })
  out = out.replace(/\b(\d{1,3})\s*(?:years?[\s-]*old|y\/o|yo)\b/gi, (match, aRaw, offset, full) => {
    if (isDifferencePrefix(full, offset)) return match
    const a = Number(aRaw)
    if (a >= ADULT_AGE) return match
    count += 1
    return match.replace(aRaw, '18')
  })
  const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17 }
  out = out.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)\s+years?\s+old\b/gi, (match, word) => {
    if (words[word.toLowerCase()] === undefined) return match
    count += 1
    return '18 years old'
  })
  return { text: out, count }
}

/** 可选处理项：默认只改年龄；幼态词必须显式勾选。 */
export const DEFAULT_SANITIZE_OPTIONS = Object.freeze({ age: true, minorTerms: false })
export function normalizeSanitizeOptions(options) {
  const value = options && typeof options === 'object' ? options : {}
  return { age: value.age !== false, minorTerms: value.minorTerms === true }
}

/** 明确的幼态词 -> 成年表述。只做词级替换，保留体型/性格/语言习惯/爱好/身份等其余原文。 */
const TERM_REPLACEMENTS = [
  ['萝莉和正太', '娇小女性和清秀男性'],
  ['婴儿或幼童形态', '自然形态'],
  ['幼齿女儿', '女儿'],
  ['幼女儿童', '娇小女性'],
  ['偏萝莉的少女', '娇小女性'],
  ['萝莉少女', '娇小女性'],
  ['萝莉体型', '娇小女性体型'],
  ['幼女体型', '娇小女性体型'],
  ['幼女体格', '娇小女性体格'],
  ['幼态体型', '娇小体型'],
  ['超幼体型', '超娇小体型'],
  ['小学生阶段', '娇小女性阶段'],
  ['小学生体型', '娇小女性体型'],
  ['小学生体格', '娇小女性体格'],
  ['学龄前女孩', '年轻女性'],
  ['低龄幼女', '年轻女性'],
  ['年幼男性', '清秀男性'],
  ['幼女穴', '私处'],
  ['儿童小穴', '私处'],
  ['婴儿形态', '自然形态'],
  ['婴儿形象', '自然形象'],
  ['婴儿面容', '柔和面容'],
  ['婴儿体态', '柔和体态'],
  ['幼态感', '娇小感'],
  ['萝莉控', '娇小女性爱好者'],
  ['幼女控', '娇小女性爱好者'],
  ['正太控', '清秀男性爱好者'],
  ['萝莉音', '清亮偏高声线'],
  ['萝莉沧月', '沧月'],
  ['幼体型', '娇小体型'],
  ['低幼化', '幼稚化'],
  ['小萝莉', '娇小女性'],
  ['蘿莉', '娇小女性'],
  ['萝莉', '娇小女性'],
  ['小正太', '清秀男性'],
  ['正太', '清秀男性'],
  ['幼穴', '私处'],
  ['幼屄', '私处'],
  ['幼女', '娇小女性'],
  ['幼妻', '娇妻'],
  ['幼童', '年轻人'],
  ['儿童', '年轻人'],
  ['孩童', '年轻人'],
  ['幼儿', '年轻人'],
  ['女童', '年轻女性'],
  ['男童', '年轻男性'],
  ['小女孩', '年轻女性'],
  ['小男孩', '年轻男性'],
  ['小学生', '学生'],
  ['学龄前', '成长早期'],
  ['幼态', '娇小'],
  ['幼齿', '贝齿'],
  ['幼脸', '年轻面庞'],
  ['幼嫩', '柔嫩'],
  ['幼滑', '柔滑'],
  ['幼肉', '软肉'],
  ['幼臀', '臀部'],
  ['婴儿袜', '短袜'],
].sort((a, b) => b[0].length - a[0].length)

const TERM_MAP = new Map(TERM_REPLACEMENTS)
const TERM_RE = new RegExp(TERM_REPLACEMENTS.map(pair => pair[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')

function isNegatedMinorContext(full, offset) {
  const prefix = full.slice(Math.max(0, offset - 36), offset)
  const clause = prefix.split(/[。；;！？!?\n]/).pop()
  return /(?:不写|不涉及|不包含|不含|禁止|不得|不可|不要|不能|避免|拒绝|杜绝|远离|排除|不接受|不允许|没有|并非|不是)[^。；;！？!?\n]{0,24}$/.test(clause)
}

function guardNegatedMinors(text) {
  const kept = []
  const guarded = text.replace(/未成年/g, (match, offset, full) => {
    if (!isNegatedMinorContext(full, offset)) return match
    const token = '\uE000' + kept.length + '\uE001'
    kept.push(match)
    return token
  })
  return { text: guarded, kept }
}

function restoreGuarded(text, kept) {
  return text.replace(/\uE000(\d+)\uE001/g, (_, index) => kept[Number(index)] || '')
}

function replaceTerms(text) {
  let count = 0
  const out = text.replace(TERM_RE, match => {
    count += 1
    return TERM_MAP.get(match) || match
  })
  return { text: out, count }
}

function replaceAdultAgeNouns(text) {
  let count = 0
  const nouns = { 孩子: '年轻人', 少年: '男性', 少女: '女性', 男孩: '男性', 女孩: '女性' }
  const out = text.replace(/(十八|18)岁的(孩子|少年|少女|男孩|女孩)/g, (_, age, noun) => {
    count += 1
    return age + '岁的' + nouns[noun]
  })
  return { text: out, count }
}

// 年龄选项里的「未成年」状态词；否定性安全边界先保护，不反转。
const AGE_STATUS_REPLACEMENTS = [
  ['未成年的时候', '年轻时'],
  ['未成年时期', '年轻时'],
  ['未成年阶段', '年轻阶段'],
  ['未成年少女', '年轻女性'],
  ['未成年少年', '年轻男性'],
  ['未成年女孩', '年轻女性'],
  ['未成年男孩', '年轻男性'],
  ['未成年女性', '年轻女性'],
  ['未成年男性', '年轻男性'],
  ['未成年孩子', '年轻人'],
  ['未成年小穴', '私处'],
  ['未成年人', '年轻人'],
  ['未成年', '未满18岁'],
]

function replaceAgeStatus(text) {
  let { text: work, kept } = guardNegatedMinors(text)
  let count = 0
  // 若幼态词选项已先把词换成中性表述，去掉前面残留的「未成年」限定
  work = work.replace(/未成年(?:的)?(?=(?:娇小女性|清秀男性|年轻人|年轻(?:女性|男性)|学生|私处|娇妻|自然形态|自然形象|柔和面容|柔和体态|娇小体型|年轻面庞))/g, () => {
    count += 1
    return ''
  })
  for (const [from, to] of AGE_STATUS_REPLACEMENTS) {
    const parts = work.split(from)
    if (parts.length > 1) {
      count += parts.length - 1
      work = parts.join(to)
    }
  }
  return { text: restoreGuarded(work, kept), count }
}

/**
 * 处理一段文本；options = { age, minorTerms }。
 * 默认只处理年龄；幼态词只有 minorTerms === true 才改。返回 {text, count}。
 */
export function sanitizeAgeText(input, options = {}) {
  if (typeof input !== 'string' || input === '') return { text: input, count: 0 }
  const opts = normalizeSanitizeOptions(options)
  let text = input
  let count = 0
  const run = step => { const done = step(text); text = done.text; count += done.count }
  if (opts.age) { run(replaceAges); run(replaceEnglishAges) }
  if (opts.minorTerms) { run(replaceAdultAgeNouns); run(replaceTerms) }
  if (opts.age) run(replaceAgeStatus)
  return { text, count }
}

const SKIP_STRING_KEYS = new Set(['source', 'originalName', 'coverPhoto', 'file', 'id', 'importedAt', 'importKind', 'parsedAt', 'spec'])

/** 递归清洗 JSON 的字符串值（键名、数字、结构与非文本路径字段原样保留）。 */
export function sanitizeAgeJson(value, key = '', options = {}) {
  const opts = normalizeSanitizeOptions(options)
  if (typeof value === 'string') {
    if (SKIP_STRING_KEYS.has(key)) return { value, count: 0 }
    if (opts.age && /^(?:age|年龄|年齡)$/i.test(key) && /^\s*\d{1,3}\s*$/.test(value) && Number(value) < ADULT_AGE) return { value: '18', count: 1 }
    const done = sanitizeAgeText(value, opts)
    return { value: done.text, count: done.count }
  }
  if (opts.age && typeof value === 'number' && /^(?:age|年龄|年齡)$/i.test(key) && Number.isFinite(value) && value < ADULT_AGE) return { value: ADULT_AGE, count: 1 }
  if (Array.isArray(value)) {
    let count = 0
    const next = value.map(item => { const done = sanitizeAgeJson(item, '', opts); count += done.count; return done.value })
    return { value: count > 0 ? next : value, count }
  }
  if (value !== null && typeof value === 'object') {
    let count = 0
    const next = {}
    for (const [k, v] of Object.entries(value)) {
      const done = sanitizeAgeJson(v, k, opts)
      count += done.count
      next[k] = done.value
    }
    return { value: count > 0 ? next : value, count }
  }
  return { value, count: 0 }
}
