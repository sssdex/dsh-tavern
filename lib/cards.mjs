/**
 * 酒馆角色卡的数据层：列卡、取图、导入、导出、保存、开场解析。
 * 纯 Node 无第三方依赖；供 Host 路由与测试直接调用。
 */
import { readFile, readdir, stat, writeFile, mkdir, rename, unlink, copyFile, cp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
import { createHash, randomBytes } from 'node:crypto'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { sanitizeAgeText, sanitizeAgeJson, normalizeSanitizeOptions, isProtectedCard } from './age-safe.mjs'
import { resolveDshHome, resolveProtectedCardPrefixes } from './portability.mjs'

export { isProtectedCard }

const require = createRequire(import.meta.url)
const parser = require('./parse-card.cjs')

export const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif'])
export const MAX_BYTES = 48 * 1024 * 1024
export const MAX_IMPORT_BYTES = 32 * 1024 * 1024
export const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024
const MAX_ZIP_ENTRIES = 2000
const MAX_ZIP_TOTAL_UNCOMPRESSED = 512 * 1024 * 1024
export const MAX_CARD_CHARS = 1_000_000
export const MAX_AI_CARD_CHARS = 120_000
export const CARD_DIR_RE = /^[^\\/:*?"<>|\u0000-\u001f]+-[0-9a-f]{6}$/
export const CARD_NAME_RE = /^[^\\/:*?"<>|\u0000-\u001f]{1,200}$/
export const MAX_NAME_DELTA = 6

export class CardError extends Error {
  constructor(status, code, message, details) {
    super(message)
    this.name = 'CardError'
    this.status = status
    this.code = code
    // 统一错误信封里的附加上下文（例如操作失败后仍保留的 childSessionId/版本族信息）；旧调用不传时保持未定义。
    if (details !== undefined) this.details = details
  }
}

export function dshHome(env = process.env) {
  return resolveDshHome(undefined, env)
}

export function defaultCardsRoot(home) {
  return join(resolveDshHome(home), 'tavern', 'cards')
}

export function defaultImageRoots(cardsRoot, home) {
  const dataHome = resolveDshHome(home)
  const roots = [
    join(cardsRoot, 'originals'),
    join(dataHome, 'profile-data', 'tavern', 'data', 'originals', 'cards'),
    join(dirname(cardsRoot), 'originals', 'cards'),
    join(dirname(cardsRoot), 'originals', 'thumbs'),
  ]
  const seen = new Set()
  const out = []
  for (const root of roots) {
    const key = resolve(root).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(root)
  }
  return out
}

export function cardNameOf(cardDir) {
  return typeof cardDir === 'string' ? cardDir.replace(/-[0-9a-f]{6}$/, '') : ''
}

export function safeCardDir(cardsRoot, cardId) {
  if (typeof cardId !== 'string' || !CARD_DIR_RE.test(cardId)) return null
  const root = resolve(cardsRoot)
  const target = resolve(join(root, cardId))
  if (dirname(target) !== root) return null
  return target
}

export function imageSizeOf(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return null
  if (buffer.readUInt32BE(0) === 0x89504e47) {
    if (buffer.length < 24 || buffer.toString('ascii', 12, 16) !== 'IHDR') return null
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), format: 'png' }
  }
  if (buffer.toString('ascii', 0, 3) === 'GIF') {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8), format: 'gif' }
  }
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buffer.toString('ascii', 12, 16)
    if (chunk === 'VP8 ' && buffer.length >= 30) {
      return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff, format: 'webp' }
    }
    if (chunk === 'VP8L' && buffer.length >= 25) {
      const bits = buffer.readUInt32LE(21)
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, format: 'webp' }
    }
    if (chunk === 'VP8X' && buffer.length >= 30) {
      return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3), format: 'webp' }
    }
    return null
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2
    while (offset + 9 <= buffer.length) {
      if (buffer[offset] !== 0xff) { offset++; continue }
      const marker = buffer[offset + 1]
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { offset += 2; continue }
      const length = buffer.readUInt16BE(offset + 2)
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isSof) return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5), format: 'jpeg' }
      if (length < 2) return null
      offset += 2 + length
    }
  }
  return null
}

export function nameScore(candidate, wanted) {
  if (typeof candidate !== 'string' || typeof wanted !== 'string') return 0
  const a = candidate.trim()
  const b = wanted.trim()
  if (a === '' || b === '') return 0
  if (a === b) return 4
  if (a.startsWith(b) && a.length - b.length <= MAX_NAME_DELTA) return 3
  if (b.startsWith(a) && b.length - a.length <= MAX_NAME_DELTA) return 2
  return 0
}

export function etagOf(cardId, byteLength) {
  const digest = createHash('sha1').update(cardId, 'utf8').digest('hex').slice(0, 16)
  return '"ts-' + digest + '-' + byteLength + '"'
}

async function acceptImagePath(source) {
  if (typeof source !== 'string') return null
  const trimmed = source.trim()
  if (trimmed === '' || !isAbsolute(trimmed)) return null
  if (!IMAGE_EXT.has(extname(trimmed).toLowerCase())) return null
  try {
    const info = await stat(trimmed)
    if (!info.isFile() || info.size === 0 || info.size > MAX_BYTES) return null
    return trimmed
  } catch { return null }
}

async function readMeta(dir) {
  try { return JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8')) } catch { return null }
}

async function findCardDirByName(cardsRoot, wanted) {
  let names
  try { names = await readdir(cardsRoot) } catch { return null }
  let best = null
  for (const entry of names) {
    if (!CARD_DIR_RE.test(entry)) continue
    const score = nameScore(cardNameOf(entry), wanted)
    if (score === 0) continue
    if (best !== null && best.score >= score) continue
    best = { score, dir: entry }
  }
  return best === null ? null : best.dir
}

async function findImageByName(imageRoots, wanted) {
  if (typeof wanted !== 'string' || wanted.trim() === '') return null
  let best = null
  for (const root of imageRoots) {
    let names
    try { names = await readdir(root) } catch { continue }
    for (const file of names) {
      const ext = extname(file).toLowerCase()
      if (!IMAGE_EXT.has(ext)) continue
      const score = nameScore(file.slice(0, file.length - ext.length), wanted)
      if (score === 0) continue
      if (best !== null && best.score >= score) continue
      best = { score, path: join(root, file), root }
    }
  }
  return best === null ? null : best
}

/** 解析原图：先 meta.source，再按卡名去 imageRoots 兜底（不包含 AI 生成封面）。 */
export async function resolveOriginalImage(cardsRoot, imageRoots, key) {
  if (typeof key !== 'string' || key === '') return null
  const dir = safeCardDir(cardsRoot, key)
  if (dir !== null) {
    const meta = await readMeta(dir)
    const fromMeta = await acceptImagePath(meta?.source)
    if (fromMeta !== null) return { path: fromMeta, via: 'meta' }
    const byName = await findImageByName(imageRoots, cardNameOf(key))
    if (byName !== null) return { path: byName.path, via: 'name' }
    return null
  }
  if (!CARD_NAME_RE.test(key)) return null
  const dirName = await findCardDirByName(cardsRoot, key)
  if (dirName !== null) {
    const meta = await readMeta(join(cardsRoot, dirName))
    const fromMeta = await acceptImagePath(meta?.source)
    if (fromMeta !== null) return { path: fromMeta, via: 'meta' }
    const byName = await findImageByName(imageRoots, cardNameOf(dirName))
    if (byName !== null) return { path: byName.path, via: 'name' }
  }
  const byName = await findImageByName(imageRoots, key)
  if (byName !== null) return { path: byName.path, via: 'name' }
  return null
}

/** 解析一张卡用于展示/场景的当前封面：优先用户指定的 AI 生成照片，再回退原图。 */
export async function resolveCardImage(cardsRoot, imageRoots, key) {
  if (typeof key !== 'string' || key === '') return null
  const dir = safeCardDir(cardsRoot, key)
  if (dir !== null) {
    const meta = await readMeta(dir)
    const cover = await acceptImagePath(typeof meta?.coverPhoto === 'string' && meta.coverPhoto !== '' ? join(dir, 'photos', basename(meta.coverPhoto)) : '')
    if (cover !== null) return { path: cover, via: 'cover' }
  }
  return resolveOriginalImage(cardsRoot, imageRoots, key)
}

function escapeRe(s) { return s.replace(/[.*+?^$()|[\]\\{}\\/]/g, '\\$&') }

function headingText(md) {
  const m = typeof md === 'string' ? md.match(/^#\s+(.+?)\s*$/m) : null
  return m ? m[1].trim() : ''
}

/** 读 card.md 某一节正文（去掉引用说明行）。 */
export function sectionBody(md, headingPrefix) {
  if (typeof md !== 'string' || md === '') return ''
  const re = new RegExp('^##\\s*' + escapeRe(headingPrefix) + '.*$', 'm')
  const m = re.exec(md)
  if (!m) return ''
  const rest = md.slice(m.index + m[0].length).replace(/^\r?\n/, '')
  const end = rest.search(/^##\s+/m)
  const body = (end >= 0 ? rest.slice(0, end) : rest).trim()
  return body.split(/\r?\n/).filter(l => !l.trim().startsWith('>')).join('\n').trim()
}

function altTextsFromMd(md) {
  const body = sectionBody(md, '备选开场')
  if (!body) return []
  return body.split(/^###\s*备选\s*\d+\s*$/m).slice(1).map(s => s.trim()).filter(Boolean)
}

function excerpt(text, max = 180) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim()
  return flat.length > max ? flat.slice(0, max) + '…' : flat
}

/** 一张卡的开场列表：index 0 是默认开场，1..N 对应备选开场。 */
export function parseOpenings(md, meta) {
  const first = sectionBody(md, '开场白')
  const metaAlts = Array.isArray(meta?.alternateGreetings)
    ? meta.alternateGreetings.filter(x => typeof x === 'string' && x.trim() !== '').map(x => x.trim())
    : []
  const alts = metaAlts.length > 0 ? metaAlts : altTextsFromMd(md)
  const openings = [{ index: 0, text: excerpt(first || '（这张卡没有写开场白）') }]
  alts.forEach((text, i) => openings.push({ index: i + 1, text: excerpt(text) }))
  return openings
}

/** 列出 cardsRoot 下所有可用角色卡。 */
export async function listCards(cardsRoot, imageRoots, settings = {}) {
  let entries
  try { entries = await readdir(cardsRoot, { withFileTypes: true }) } catch { return [] }
  const openingsMap = settings?.openings && typeof settings.openings === 'object' ? settings.openings : {}
  const out = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !CARD_DIR_RE.test(entry.name)) continue
    const dir = join(cardsRoot, entry.name)
    let md
    try { md = await readFile(join(dir, 'card.md'), 'utf8') } catch { continue }
    const meta = await readMeta(dir)
    const baseName = cardNameOf(entry.name)
    const name = headingText(md) || (typeof meta?.name === 'string' && meta.name.trim()) || baseName
    const openings = parseOpenings(md, meta)
    let selected = Number.isInteger(openingsMap[entry.name]) ? openingsMap[entry.name] : 0
    if (selected < 0 || selected >= openings.length) selected = 0
    const tags = Array.isArray(meta?.tags)
      ? meta.tags.filter(x => typeof x === 'string' && x.trim() !== '').map(x => x.trim()).slice(0, 8)
      : []
    let art = null
    try { art = await resolveCardImage(cardsRoot, imageRoots, entry.name) } catch { art = null }
    let artVersion = ''
    if (art !== null) {
      try { const s = await stat(art.path); artVersion = String(Math.trunc(s.mtimeMs)) } catch { art = null }
    }
    const cardStat = await stat(join(dir, 'card.md')).catch(() => null)
    const versionManifest = await readVersionManifest(dir)
    const activeVersion = versionManifest ? versionManifest.versions.find(v => v.id === versionManifest.activeId) || null : null
    out.push({
      id: entry.name,
      baseName,
      name,
      tags,
      openings,
      greetingCount: openings.length,
      selectedOpening: selected,
      hasArt: art !== null,
      artVersion,
      missingMeta: meta === null,
      chars: md.length,
      updatedAt: cardStat ? cardStat.mtime.toISOString() : null,
      activeVersionId: versionManifest ? versionManifest.activeId : null,
      activeVersionName: activeVersion ? activeVersion.name : '',
      versionCount: versionManifest ? versionManifest.versions.length : 0,
    })
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  return out
}

export async function readCardContent(cardsRoot, id) {
  const dir = safeCardDir(cardsRoot, id)
  if (dir === null) throw new CardError(404, 'tavern/card-not-found', '角色卡不存在或 id 不合法')
  try { return await readFile(join(dir, 'card.md'), 'utf8') } catch {
    throw new CardError(404, 'tavern/card-not-found', '这张卡缺少 card.md')
  }
}

function timestamp() {
  return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
}

async function backupFile(cardsRoot, backupsRoot, id, filename, content) {
  if (typeof backupsRoot !== 'string' || backupsRoot === '') return null
  try {
    await mkdir(backupsRoot, { recursive: true })
    const name = id + '.' + filename.replace(/[^A-Za-z0-9.]/g, '_') + '.' + timestamp() + '.bak'
    const target = join(backupsRoot, name)
    await writeFile(target, content)
    return target
  } catch { return null }
}

export async function saveCardContent(cardsRoot, backupsRoot, id, content) {
  const dir = safeCardDir(cardsRoot, id)
  if (dir === null) throw new CardError(404, 'tavern/card-not-found', '角色卡不存在或 id 不合法')
  if (typeof content !== 'string' || content.trim() === '') throw new CardError(400, 'tavern/empty-card', 'card.md 内容不能为空')
  if (content.length > MAX_CARD_CHARS) throw new CardError(413, 'tavern/card-too-large', 'card.md 超过 1,000,000 字符上限')
  if (!/^#\s+\S/m.test(content)) throw new CardError(400, 'tavern/bad-card-md', 'card.md 至少要有一行一级标题（# 角色名）')
  let before = null
  try { before = await readFile(join(dir, 'card.md'), 'utf8') } catch { before = null }
  if (before !== null) {
    if (before === content) return { changed: false, backup: null }
    await backupFile(cardsRoot, backupsRoot, id, 'card.md', before)
  }
  const target = join(dir, 'card.md')
  const tmp = join(dir, '.card.md.' + process.pid + '.' + Date.now() + '.tmp')
  await writeFile(tmp, content, 'utf8')
  await rename(tmp, target)
  return { changed: true, backup: backupsRoot || null }
}

/** 清洗模型返回的 card.md：去掉整段代码围栏与 BOM。 */
export function cleanAiCardText(text) {
  if (typeof text !== 'string') return ''
  let s = text.replace(/^\uFEFF/, '').trim()
  const fence = s.match(/^```[A-Za-z0-9_-]*\r?\n([\s\S]*?)\r?\n```\s*$/)
  if (fence) s = fence[1].trim()
  return s
}

export function buildAiPrompt(mode, current, instruction) {
  const supplement = mode === 'supplement'
  const system = [
    '你是 SillyTavern 角色卡（card.md）的编辑助手。你的唯一输出是修改后的完整 card.md 全文。',
    '硬性输出规则：',
    '1. 只输出 card.md 原文，从一级标题「# 角色名」开始，到文件最后一行结束。不要解释，不要前言后语，不要用代码围栏包住。',
    '2. 保留原有小节结构和顺序；每个已有的「## 」小节标题、引用说明行（以 > 开头）原样保留。',
    '3. 原文里已经写明的事实、口吻、称呼、句子不得删除或改写，除非用户明确要求修改那一处。',
    '4. 不得编造与原文冲突的身份、经历、人际关系或世界观；不要提你是 AI 或正在执行编辑任务。',
    '5. 使用原文的主要语言写作，保持 Markdown 格式与换行。',
    supplement
      ? '6. 本次是「AI 补充」：只补全缺失、空着或明显过薄的小节（例如性格、说话风格、范例对话、场景细节等），让 card.md 更完整可扮演。没有写的设定可以补，但必须与已有事实一致；不要大改已写好的段落。'
      : '6. 本次是「AI 修改」：严格按用户的要求修改相应内容；用户没提到的小节保持原文不动。用户要求与保留原文冲突时，以用户要求为准。',
  ].join('\n')
  const ask = supplement
    ? '请补全这张角色卡缺失或过薄的部分。' + (instruction ? '补充重点：' + instruction : '优先补全性格、说话风格与范例对话等影响扮演的节。')
    : '请按下面的要求修改这张角色卡：\n' + instruction
  const user = '当前 card.md 全文如下（<<<CARD 与 CARD>>> 只是边界，不要输出它们）：\n<<<CARD\n' + current + '\nCARD>>>\n\n' + ask + '\n\n直接输出修改后的完整 card.md：'
  return { system, user }
}

// ── AI 新开场：清洗、提示词组装、追加保存 ─────────────────────────────────
export const MAX_AI_OPENING_CHARS = 20000

/** 清洗模型返回的开场白：去围栏/标签/会破坏 card.md 结构的标题，只留可入库的正文。 */
export function cleanAiOpeningText(text) {
  if (typeof text !== 'string') return ''
  let s = text.replace(/^\uFEFF/, '').trim()
  const fence = s.match(/^```[A-Za-z0-9_-]*\r?\n([\s\S]*?)\r?\n```\s*$/)
  if (fence) s = fence[1].trim()
  s = s.replace(/^(?:(?:新的?|备选)?开场(?:白)?|备选\s*\d+|Opening(?:\s*\d+)?)\s*[：:]\s*/i, '')
  const lines = s.split(/\r?\n/).map(line => {
    const m = line.match(/^(#{1,6})\s+(.*)$/)
    if (!m) return line.replace(/[ \t]+$/g, '')
    const plain = m[2].trim()
    if (/^(?:备选开场|开场白|新开场|备选\s*\d+|Opening(?:\s*\d+)?)$/i.test(plain)) return ''
    return m[1].length <= 2 ? plain : line.replace(/[ \t]+$/g, '')
  })
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** 用角色卡全文 + 用户要求 + omni-nsfw 预设的 systemPrompt / turns 组装一次开场生成请求。 */
export function buildOpeningPrompt(current, instruction, preset) {
  const presetSystem = typeof preset?.systemPrompt === 'string' ? preset.systemPrompt.trim() : ''
  const taskSystem = [
    '你是酒馆角色卡的开场白写手。你的唯一任务是为给定角色卡写一段全新的备选开场。',
    '输出规则：',
    '1. 只输出开场白正文；不要输出标题、编号、解释、前言后语、角色卡全文或代码围栏。',
    '2. 不要使用一级或二级 Markdown 标题，不要写「备选开场」之类的标签。',
    '3. 开场白要能直接进入扮演：写出一个具体的时刻、场景、角色动作/神态，以及可接续的台词或氛围。',
    '4. 严格沿用角色卡已有的人设、关系、世界观、称呼、文风与格式；不要改写角色卡设定。',
    '5. 只描写角色与环境，不替玩家角色决定行动、台词或心理。',
    '6. 使用角色卡的主要语言；用户的具体要求优先。任何亲密或成人向内容仅限明确成年的角色，不得涉及未成年人或年龄不明的角色。',
  ].join('\n')
  const system = [presetSystem, taskSystem].filter(Boolean).join('\n\n')
  const messages = []
  for (const turn of Array.isArray(preset?.turns) ? preset.turns : []) {
    const role = turn?.role === 'system' || turn?.role === 'assistant' ? turn.role : 'user'
    const text = typeof turn?.text === 'string' ? turn.text.trim() : ''
    if (text === '') continue
    const content = [{ type: 'text', text: role === 'user' && turn?.role === 'tool' ? '[工具返回] ' + text : text }]
    if (role === 'assistant') messages.push({ role: 'assistant', content, source: { kind: 'model', provider: 'dsh-tavern', model: 'preset' } })
    else if (role === 'system') messages.push({ role: 'system', content, source: { kind: 'system-prompt' } })
    else messages.push({ role: 'user', content })
  }
  const want = typeof instruction === 'string' && instruction.trim() !== '' ? instruction.trim() : '写一个与现有开场不同、能自然进入剧情的新开场。'
  const user = '以下是角色卡当前全文（<<<CARD 与 CARD>>> 只是边界，不要输出它们）：\n<<<CARD\n' + current + '\nCARD>>>\n\n这次新开场的要求：\n' + want + '\n\n请直接输出新的开场白正文：'
  messages.push({ role: 'user', content: [{ type: 'text', text: user }] })
  return { system, messages }
}

/** 把新开场追加到 card.md 的「## 备选开场」；没有该节时在文末创建。 */
export function appendAlternateOpeningToMarkdown(md, text) {
  const clean = cleanAiOpeningText(text)
  if (clean === '') throw new CardError(400, 'tavern/empty-opening', '新开场内容不能为空')
  if (clean.length > MAX_AI_OPENING_CHARS) throw new CardError(413, 'tavern/opening-too-large', '新开场超过 ' + MAX_AI_OPENING_CHARS + ' 字符上限')
  const count = altTextsFromMd(md).length
  const nums = [...md.matchAll(/^###\s*备选\s*(\d+)\s*$/gm)].map(m => Number(m[1]))
  const headingNo = Math.max(0, ...nums) + 1
  const m = /^##\s*备选开场.*$/m.exec(md)
  let next
  if (m) {
    const start = m.index + m[0].length
    const rest = md.slice(start)
    const endRel = rest.search(/^##\s+/m)
    const end = endRel >= 0 ? start + endRel : md.length
    const head = md.slice(0, start).replace(/\s+$/g, '')
    const middle = md.slice(start, end).replace(/^\s+|\s+$/g, '')
    const tail = md.slice(end).replace(/^\s+/g, '')
    next = head + '\n\n' + middle + '\n\n### 备选 ' + headingNo + '\n' + clean + '\n' + (tail ? '\n' + tail : '')
  } else {
    next = md.replace(/\s+$/g, '') + '\n\n## 备选开场\n> 用户说「换个开场」时按顺序取下一个。\n\n### 备选 ' + headingNo + '\n' + clean + '\n'
  }
  return { content: next.replace(/\s+$/g, '') + '\n', index: count + 1 }
}

/** 追加一个新开场到当前生效的开场来源（meta.alternateGreetings 或 card.md），并形成新版本。 */
export async function saveNewOpening(cardsRoot, backupsRoot, id, text) {
  const dir = requireCardDir(cardsRoot, id)
  const clean = cleanAiOpeningText(text)
  if (clean === '') throw new CardError(400, 'tavern/empty-opening', '新开场内容不能为空')
  if (clean.length > MAX_AI_OPENING_CHARS) throw new CardError(413, 'tavern/opening-too-large', '新开场超过 ' + MAX_AI_OPENING_CHARS + ' 字符上限')
  await ensureVersionBaseline(cardsRoot, id)
  const md = await readFile(join(dir, 'card.md'), 'utf8')
  const meta = await readMeta(dir)
  const metaAlts = Array.isArray(meta?.alternateGreetings) ? meta.alternateGreetings.filter(x => typeof x === 'string' && x.trim() !== '') : []
  let saved
  let index
  let nextMd = md
  let nextMeta = meta
  if (metaAlts.length > 0) {
    nextMeta = { ...meta, alternateGreetings: [...meta.alternateGreetings, clean] }
    saved = await saveCardFile(cardsRoot, backupsRoot, id, 'meta.json', JSON.stringify(nextMeta, null, 2) + '\n')
    index = 1 + metaAlts.length
  } else {
    const appended = appendAlternateOpeningToMarkdown(md, clean)
    nextMd = appended.content
    saved = await saveCardContent(cardsRoot, backupsRoot, id, nextMd)
    index = appended.index
  }
  const made = await createCardVersion(cardsRoot, id, { source: 'opening-ai' })
  return { index, file: metaAlts.length > 0 ? 'meta.json' : 'card.md', changed: saved.changed, version: made.version, openings: parseOpenings(nextMd, nextMeta) }
}

function suggestedExt(buffer, filename) {
  if (buffer.length >= 8 && buffer.readUInt32BE(0) === 0x89504e47) return 'png'
  const ext = typeof filename === 'string' ? extname(filename).toLowerCase() : ''
  if (ext === '.png') return 'png'
  return 'json'
}

/** 导入一张角色卡（PNG/JSON 的原始字节）；同名同内容的卡复用同一目录并保留 state.json。 */
export async function importCard({ buffer, filename, cardsRoot, incomingDir }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new CardError(400, 'tavern/empty-import', '导入的文件是空的')
  if (buffer.length > MAX_IMPORT_BYTES) throw new CardError(413, 'tavern/import-too-large', '单个角色卡文件不能超过 32 MB')
  const hinted = typeof filename === 'string' ? extname(filename).toLowerCase() : ''
  if (hinted && !['.png', '.json', '.txt'].includes(hinted)) {
    throw new CardError(400, 'tavern/unsupported-file', '只支持导入 .png 或 .json 角色卡')
  }
  await mkdir(cardsRoot, { recursive: true })
  await mkdir(incomingDir, { recursive: true })
  const ext = suggestedExt(buffer, filename)
  const temp = join(incomingDir, 'import-' + Date.now() + '-' + randomBytes(4).toString('hex') + '.' + ext)
  await writeFile(temp, buffer)
  try {
    const result = parser.processCard(temp, cardsRoot, { preserveState: true })
    const outDir = resolve(result.outDir)
    const rootAbs = resolve(cardsRoot)
    if (dirname(outDir) !== rootAbs) throw new CardError(500, 'tavern/import-escape', '解析器返回了意外的输出目录')
    const originalBase = ext === 'png' ? 'original.png' : 'original.json'
    const originalTarget = join(outDir, originalBase)
    try { await rename(temp, originalTarget) } catch { await copyFile(temp, originalTarget); await unlink(temp).catch(() => {}) }
    const metaPath = join(outDir, 'meta.json')
    let meta = {}
    try { meta = JSON.parse(await readFile(metaPath, 'utf8')) } catch { meta = {} }
    meta.source = resolve(originalTarget)
    meta.originalName = typeof filename === 'string' ? filename.slice(0, 200) : ''
    meta.importedAt = new Date().toISOString()
    meta.importKind = ext
    await writeFile(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8')
    return { id: result.id, name: result.name, spec: result.spec, isPng: result.isPng, worldEntries: result.worldEntries }
  } catch (error) {
    try { await unlink(temp) } catch {}
    if (error instanceof CardError) throw error
    throw new CardError(400, 'tavern/import-failed', String(error?.message ?? error))
  }
}

function safeFileName(name) {
  const s = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim()
  return (s || 'character-card').slice(0, 80)
}

function reconstructV2(md, meta, name) {
  const data = {
    name,
    description: sectionBody(md, '身份档案'),
    personality: sectionBody(md, '性格'),
    scenario: sectionBody(md, '场景与开端'),
    first_mes: sectionBody(md, '开场白'),
    mes_example: sectionBody(md, '范例对话'),
    creator_notes: typeof meta?.creatorNotes === 'string' ? meta.creatorNotes : '',
    system_prompt: sectionBody(md, '创作约束'),
    post_history_instructions: '',
    alternate_greetings: Array.isArray(meta?.alternateGreetings) ? meta.alternateGreetings.filter(x => typeof x === 'string') : altTextsFromMd(md),
    tags: Array.isArray(meta?.tags) ? meta.tags.filter(x => typeof x === 'string') : [],
    creator: '',
    character_version: '',
    extensions: {},
  }
  // 重建导出的卡也带上内嵌世界书（含条目未知字段），不因原卡文件丢失而丢设定。
  if (meta && typeof meta.character_book === 'object' && meta.character_book !== null && Array.isArray(meta.character_book.entries)) {
    data.character_book = meta.character_book
  }
  return { spec: 'chara_card_v2', spec_version: '2.0', data }
}

const EXPORT_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
  '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
}

/** 生成导出文件：优先原卡文件（PNG/JSON），其次可用的清晰原图，最后按 card.md 重建 V2 JSON。 */
export async function buildExport(cardsRoot, imageRoots, id) {
  const dir = safeCardDir(cardsRoot, id)
  if (dir === null) throw new CardError(404, 'tavern/card-not-found', '角色卡不存在或 id 不合法')
  let md
  try { md = await readFile(join(dir, 'card.md'), 'utf8') } catch { throw new CardError(404, 'tavern/card-not-found', '这张卡缺少 card.md') }
  const meta = await readMeta(dir)
  const name = headingText(md) || (typeof meta?.name === 'string' && meta.name.trim()) || cardNameOf(id)
  const seen = new Set()
  const candidates = []
  // 内嵌世界书在插件里被编辑过：原卡文件已不是最新事实源，直接按当前内容重建导出，避免改动丢失。
  const bookEdited = typeof meta?.character_bookEditedAt === 'string' && meta.character_bookEditedAt !== ''
  if (!bookEdited) {
    if (typeof meta?.source === 'string' && isAbsolute(meta.source)) candidates.push(meta.source)
    for (const f of ['original.png', 'original.json', 'original.jpg', 'original.jpeg', 'original.webp']) candidates.push(join(dir, f))
  }
  for (const cand of candidates) {
    const abs = resolve(cand)
    if (seen.has(abs.toLowerCase())) continue
    seen.add(abs.toLowerCase())
    const ext = extname(abs).toLowerCase()
    if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.json', '.txt'].includes(ext)) continue
    try {
      const info = await stat(abs)
      if (!info.isFile() || info.size === 0 || info.size > MAX_BYTES) continue
      const bytes = await readFile(abs)
      if (ext === '.png' && !(bytes.length > 8 && bytes.readUInt32BE(0) === 0x89504e47)) continue
      return { buffer: bytes, filename: safeFileName(name) + ext, kind: 'original', contentType: EXPORT_MIME[ext] || 'application/octet-stream' }
    } catch { /* 试下一个 */ }
  }
  // 兜底找图：只用够清晰的原图，不把 120px 小缩略图当原卡导出。
  // 内嵌书编辑过时连这条兜底也要跳过：PNG 原卡/原图里的旧元数据不含新书，导出必须是重建 JSON。
  if (!bookEdited) {
    const art = await resolveOriginalImage(cardsRoot, imageRoots, id)
    if (art !== null) {
      try {
        const bytes = await readFile(art.path)
        const size = imageSizeOf(bytes)
        const ext = extname(art.path).toLowerCase()
        if (size !== null && (size.width >= 300 || art.via === 'meta') && bytes.length <= MAX_BYTES) {
          return { buffer: bytes, filename: safeFileName(name) + ext, kind: 'original', contentType: EXPORT_MIME[ext] || 'application/octet-stream' }
        }
      } catch { /* 继续重建 */ }
    }
  }
  const json = reconstructV2(md, meta, name)
  return { buffer: Buffer.from(JSON.stringify(json, null, 2) + '\n', 'utf8'), filename: safeFileName(name) + '.json', kind: 'reconstructed', contentType: 'application/json; charset=utf-8' }
}

// ── ZIP（store，无压缩，纯 Node 实现）与一键导出全部 / 批量删除 ──────────────
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(buffer) {
  let c = 0xffffffff
  for (let i = 0; i < buffer.length; i++) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** 把 [{name, data}] 打成标准 store ZIP（UTF-8 文件名，无 ZIP64）。 */
export function buildZip(files, date = new Date()) {
  if (files.length > 0xffff) throw new CardError(413, 'tavern/zip-too-many', '一次导出的文件数超过 ZIP 上限 65535')
  const dosTime = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f)
  const dosDate = (((Math.max(1980, date.getFullYear()) - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f)
  const locals = []
  const centrals = []
  let offset = 0
  for (const file of files) {
    const name = Buffer.from(String(file.name).replace(/\\/g, '/'), 'utf8')
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data)
    if (data.length > 0xffffffff || offset > 0xffffffff) throw new CardError(413, 'tavern/zip-too-large', '导出内容超过 ZIP 4GB 上限')
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(dosTime, 10)
    local.writeUInt16LE(dosDate, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, name, data)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(dosTime, 12)
    central.writeUInt16LE(dosDate, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += local.length + name.length + data.length
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...locals, ...centrals, eocd])
}

/** 一键导出全部角色卡：每张卡取原卡文件或重建 JSON，外加 manifest.json，打成 ZIP。 */
export async function buildExportAll(cardsRoot, imageRoots) {
  const list = await listCards(cardsRoot, imageRoots, {})
  const used = new Set()
  const entries = []
  const manifest = []
  let total = 0
  for (const card of list) {
    const out = await buildExport(cardsRoot, imageRoots, card.id)
    let finalName = out.filename
    if (used.has(finalName.toLowerCase())) {
      const ext = extname(finalName)
      const base = finalName.slice(0, finalName.length - ext.length)
      let n = 1
      do { finalName = base + '-' + card.id.slice(-6) + (n > 1 ? '-' + n : '') + ext; n++ } while (used.has(finalName.toLowerCase()))
    }
    used.add(finalName.toLowerCase())
    total += out.buffer.length
    if (total > 512 * 1024 * 1024) throw new CardError(413, 'tavern/export-all-too-large', '全部角色卡合计超过 512 MB，请分批导出')
    entries.push({ name: 'cards/' + finalName, data: out.buffer })
    manifest.push({ id: card.id, name: card.name, file: 'cards/' + finalName, kind: out.kind, bytes: out.buffer.length })
  }
  if (entries.length === 0) throw new CardError(404, 'tavern/no-cards', '还没有可导出的角色卡')
  const manifestFile = { name: 'manifest.json', data: Buffer.from(JSON.stringify({ exportedAt: new Date().toISOString(), count: manifest.length, cards: manifest }, null, 2) + '\n', 'utf8') }
  const buffer = buildZip([manifestFile, ...entries])
  return { buffer, filename: 'tavern-cards-' + timestamp() + '.zip', contentType: 'application/zip', count: manifest.length, manifest }
}

/** 批量删除角色卡：只移到 tavern-plugin/deleted/<时间戳>/ 回收目录，不物理擦除。 */
export async function deleteCards(cardsRoot, trashRoot, ids) {
  if (!Array.isArray(ids) || ids.length === 0) throw new CardError(400, 'tavern/no-selection', '没有选中要删除的角色卡')
  if (ids.length > 500) throw new CardError(400, 'tavern/too-many-delete', '一次最多删除 500 张角色卡')
  const unique = []
  for (const id of ids) {
    if (typeof id !== 'string' || safeCardDir(cardsRoot, id) === null) throw new CardError(400, 'tavern/bad-card-id', '角色卡 id 不合法')
    if (!unique.includes(id)) unique.push(id)
  }
  const dirs = []
  for (const id of unique) {
    const dir = safeCardDir(cardsRoot, id)
    if (!existsSync(dir) || !existsSync(join(dir, 'card.md'))) throw new CardError(404, 'tavern/card-not-found', '角色卡不存在：' + id)
    dirs.push({ id, dir })
  }
  const stamp = timestamp() + '-' + process.pid + '-' + randomBytes(3).toString('hex')
  const destRoot = join(trashRoot, stamp)
  await mkdir(destRoot, { recursive: true })
  const moved = []
  try {
    for (const item of dirs) {
      const dest = join(destRoot, item.id)
      try { await rename(item.dir, dest) } catch { await cp(item.dir, dest, { recursive: true }); await rm(item.dir, { recursive: true, force: true }) }
      moved.push(item.id)
    }
  } catch (error) {
    throw new CardError(500, 'tavern/delete-failed', '删除角色卡失败（已移走 ' + moved.length + ' 张，回收目录 ' + destRoot + '）：' + String(error?.message ?? error))
  }
  return { deleted: moved, trashDir: destRoot }
}

// ── ZIP 读取与压缩包导入 ────────────────────────────────────────────────────
function decodeZipName(bytes, flags) {
  try {
    if ((flags & 0x800) !== 0) return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch {}
    try { return new TextDecoder('gbk').decode(bytes) } catch {}
  } catch {}
  return Buffer.from(bytes).toString('latin1')
}

/** 读取标准 ZIP 的中央目录并解出每个可用条目（store 0 / deflate 8，校验 CRC）。 */
export function readZipEntries(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw new CardError(400, 'tavern/bad-zip', '不是有效的 ZIP 压缩包')
  let eocd = -1
  const lowest = Math.max(0, buffer.length - 22 - 65535)
  for (let i = buffer.length - 22; i >= lowest; i--) {
    if (buffer[i] === 0x50 && buffer[i + 1] === 0x4b && buffer[i + 2] === 0x05 && buffer[i + 3] === 0x06 && buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new CardError(400, 'tavern/bad-zip', '不是有效的 ZIP 压缩包（找不到目录结尾）')
  const total = buffer.readUInt16LE(eocd + 10)
  const cdSize = buffer.readUInt32LE(eocd + 12)
  const cdOffset = buffer.readUInt32LE(eocd + 16)
  if (total === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) throw new CardError(400, 'tavern/zip64-unsupported', '暂不支持 ZIP64 压缩包，请重新打包为普通 ZIP')
  if (total > MAX_ZIP_ENTRIES) throw new CardError(413, 'tavern/zip-too-many', '压缩包内文件数超过 ' + MAX_ZIP_ENTRIES + ' 个上限')
  if (cdOffset + cdSize > buffer.length) throw new CardError(400, 'tavern/bad-zip', 'ZIP 中央目录超出文件范围')
  const entries = []
  let p = cdOffset
  for (let i = 0; i < total; i++) {
    if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== 0x02014b50) throw new CardError(400, 'tavern/bad-zip', 'ZIP 目录项损坏')
    const flags = buffer.readUInt16LE(p + 8)
    const method = buffer.readUInt16LE(p + 10)
    const crc = buffer.readUInt32LE(p + 16)
    const compSize = buffer.readUInt32LE(p + 20)
    const uncompSize = buffer.readUInt32LE(p + 24)
    const nameLen = buffer.readUInt16LE(p + 28)
    const extraLen = buffer.readUInt16LE(p + 30)
    const commentLen = buffer.readUInt16LE(p + 32)
    const localOff = buffer.readUInt32LE(p + 42)
    if (p + 46 + nameLen > buffer.length) throw new CardError(400, 'tavern/bad-zip', 'ZIP 文件名超出文件范围')
    const name = decodeZipName(buffer.subarray(p + 46, p + 46 + nameLen), flags)
    p += 46 + nameLen + extraLen + commentLen
    if (name.endsWith('/')) continue
    const reject = (message) => { entries.push({ name, error: message }) }
    if ((flags & 0x1) !== 0) { reject('加密的 ZIP 条目暂不支持'); continue }
    if (method !== 0 && method !== 8) { reject('不支持的压缩方式 ' + method); continue }
    if (uncompSize > MAX_IMPORT_BYTES) { reject('单个文件解压后超过 32 MB'); continue }
    if (localOff + 30 > buffer.length || buffer.readUInt32LE(localOff) !== 0x04034b50) { reject('ZIP 本地文件头损坏'); continue }
    const localName = buffer.readUInt16LE(localOff + 26)
    const localExtra = buffer.readUInt16LE(localOff + 28)
    const start = localOff + 30 + localName + localExtra
    if (start + compSize > buffer.length) { reject('ZIP 条目数据被截断'); continue }
    let data
    try {
      const compressed = buffer.subarray(start, start + compSize)
      data = method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed, { maxOutputLength: MAX_IMPORT_BYTES })
    } catch (error) { reject('解压失败：' + String(error?.message ?? error)); continue }
    if (data.length > MAX_IMPORT_BYTES) { reject('单个文件解压后超过 32 MB'); continue }
    if (crc32(data) !== crc) { reject('CRC 校验失败，文件可能损坏'); continue }
    entries.push({ name, data, size: data.length })
  }
  return entries
}

/** 通过压缩包批量导入角色卡：只取 .png/.json，跳过 manifest、目录与系统垃圾文件。 */
export async function importArchive(buffer, { cardsRoot, incomingDir }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new CardError(400, 'tavern/empty-import', '压缩包是空的')
  if (buffer.length > MAX_ARCHIVE_BYTES) throw new CardError(413, 'tavern/import-too-large', '压缩包不能超过 128 MB')
  const entries = readZipEntries(buffer)
  const done = { imported: [], errors: [], skipped: 0, entries: entries.length }
  let candidates = 0
  let totalBytes = 0
  for (const entry of entries) {
    const name = typeof entry.name === 'string' ? entry.name.replace(/\\/g, '/') : ''
    const base = name.slice(name.lastIndexOf('/') + 1)
    const isMacJunk = name.startsWith('__MACOSX/') || name.includes('/__MACOSX/') || base.startsWith('._')
    const isCandidate = !isMacJunk && /\.(png|json)$/i.test(base) && base.toLowerCase() !== 'manifest.json'
    if (entry.error !== undefined) {
      if (isCandidate) { candidates++; done.errors.push({ file: name || '(未命名)', message: entry.error }) }
      else done.skipped++
      continue
    }
    if (!isCandidate) { done.skipped++; continue }
    candidates++
    totalBytes += entry.data.length
    if (totalBytes > MAX_ZIP_TOTAL_UNCOMPRESSED) throw new CardError(413, 'tavern/archive-too-large', '压缩包解压后的角色卡合计超过 512 MB')
    try {
      const card = await importCard({ buffer: entry.data, filename: base, cardsRoot, incomingDir })
      done.imported.push({ id: card.id, name: card.name, file: name })
    } catch (error) {
      done.errors.push({ file: name, message: String(error?.message ?? error) })
    }
  }
  if (candidates === 0) throw new CardError(400, 'tavern/archive-empty', '压缩包里没有 .png 或 .json 角色卡文件')
  return done
}

// ── 整张角色卡编辑：所有文本组成 + 照片 ─────────────────────────────────────
export const MAX_EDIT_FILE_CHARS = 1_000_000
const EDIT_TEXT_EXT = new Set(['.md', '.json', '.txt', '.yaml', '.yml', '.csv', '.xml'])
const PHOTO_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif' }

async function atomicWriteText(target, content) {
  const tmp = target + '.tmp-' + process.pid + '-' + randomBytes(3).toString('hex')
  await writeFile(tmp, content, 'utf8')
  try { await rename(tmp, target) } catch (error) { try { await unlink(tmp) } catch {}; throw error }
}
async function atomicWriteBuffer(target, buffer) {
  const tmp = target + '.tmp-' + process.pid + '-' + randomBytes(3).toString('hex')
  await writeFile(tmp, buffer)
  try { await rename(tmp, target) } catch (error) { try { await unlink(tmp) } catch {}; throw error }
}
async function readTextIfExists(target) { try { return await readFile(target, 'utf8') } catch { return null } }
function requireCardDir(cardsRoot, id) {
  const dir = safeCardDir(cardsRoot, id)
  if (dir === null || !existsSync(join(dir, 'card.md'))) throw new CardError(404, 'tavern/card-not-found', '角色卡不存在或 id 不合法')
  return dir
}

/** 读取整张卡的可编辑内容：card.md、meta.json、state.json，以及卡目录里其他文本资料。 */
export async function readCardBundle(cardsRoot, id) {
  const dir = requireCardDir(cardsRoot, id)
  const cardMd = await readFile(join(dir, 'card.md'), 'utf8')
  const metaText = await readTextIfExists(join(dir, 'meta.json'))
  const stateText = await readTextIfExists(join(dir, 'state.json'))
  const others = []
  let entries = []
  try { entries = await readdir(dir, { withFileTypes: true }) } catch {}
  const reserved = new Set(['card.md', 'meta.json', 'state.json', 'photos', 'thumbs'])
  for (const entry of entries) {
    if (!entry.isFile() || reserved.has(entry.name) || entry.name.startsWith('.')) continue
    if (/\.bak(?:$|[-.])/i.test(entry.name)) continue
    if (!EDIT_TEXT_EXT.has(extname(entry.name).toLowerCase())) continue
    const content = await readTextIfExists(join(dir, entry.name))
    if (content === null || content.length > MAX_EDIT_FILE_CHARS) continue
    others.push({ name: entry.name, content, size: Buffer.byteLength(content, 'utf8') })
  }
  others.sort((a, b) => a.name.localeCompare(b.name))
  return { id, cardMd, metaText: metaText === null ? '' : metaText, stateText: stateText === null ? '' : stateText, others }
}

/** 保存整张卡里的任意文本组成（含 meta.json / state.json / 额外资料）；写前备份旧文件。 */
export async function saveCardFile(cardsRoot, backupsRoot, id, name, content) {
  const dir = requireCardDir(cardsRoot, id)
  if (typeof name !== 'string' || name.length < 1 || name.length > 160 || name.includes('/') || name.includes('\\') || name.includes('\0') || name === '.' || name === '..' || basename(name) !== name) {
    throw new CardError(400, 'tavern/bad-file-name', '文件名不合法')
  }
  if (typeof content !== 'string') throw new CardError(400, 'tavern/bad-content', 'content 必须是字符串')
  if (content.length > MAX_EDIT_FILE_CHARS) throw new CardError(413, 'tavern/file-too-large', '单个文件不能超过 1,000,000 字符')
  if (name === 'card.md') {
    const saved = await saveCardContent(cardsRoot, backupsRoot, id, content)
    return { name, changed: saved.changed }
  }
  const fixed = name === 'meta.json' || name === 'state.json'
  if (!fixed) {
    if (!EDIT_TEXT_EXT.has(extname(name).toLowerCase())) throw new CardError(400, 'tavern/bad-file-type', '只允许编辑 card.md、meta.json、state.json 及卡目录里已有的文本资料')
    if (!existsSync(join(dir, name))) throw new CardError(404, 'tavern/file-not-found', '卡目录里没有这个文件：' + name)
  }
  if (name.endsWith('.json')) {
    let parsed
    try { parsed = JSON.parse(content) } catch (error) { throw new CardError(400, 'tavern/bad-json', name + ' 不是合法的 JSON：' + String(error?.message ?? error)) }
    if (fixed && (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))) throw new CardError(400, 'tavern/bad-json', name + ' 必须是一个 JSON 对象')
  }
  const target = join(dir, name)
  const old = await readTextIfExists(target)
  if (old === content) return { name, changed: false }
  if (old !== null) await backupFile(cardsRoot, backupsRoot, id, name, old)
  await atomicWriteText(target, content.endsWith('\n') ? content : content + '\n')
  return { name, changed: true }
}

/**
 * 保存角色卡内嵌世界书到 meta.json 的 character_book（保留 meta 其它键与书内未知字段），写前备份旧 meta。
 * 版本快照由调用方（Host 路由）决定是否生成；直接调用方需要版本时自行 ensure/create。
 */
export async function saveEmbeddedWorldbook(cardsRoot, backupsRoot, id, book) {
  const dir = requireCardDir(cardsRoot, id)
  if (book === null || typeof book !== 'object' || Array.isArray(book) || !Array.isArray(book.entries)) {
    throw new CardError(400, 'tavern/bad-worldbook', '内嵌世界书必须是包含 entries 数组的 JSON 对象')
  }
  let serialized
  try { serialized = JSON.stringify(book) } catch { throw new CardError(400, 'tavern/bad-worldbook', '内嵌世界书无法序列化') }
  if (serialized.length > MAX_EDIT_FILE_CHARS) throw new CardError(413, 'tavern/worldbook-too-large', '内嵌世界书超过 ' + MAX_EDIT_FILE_CHARS + ' 字符上限')
  const metaPath = join(dir, 'meta.json')
  const oldText = await readTextIfExists(metaPath)
  let meta = {}
  if (oldText !== null) {
    try { meta = JSON.parse(oldText) } catch { meta = {} }
    if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) meta = {}
  }
  let previous = null
  try { previous = meta.character_book === undefined ? null : JSON.stringify(meta.character_book) } catch { previous = null }
  if (previous === serialized) return { changed: false, entryCount: book.entries.length, file: 'meta.json' }
  if (oldText !== null) await backupFile(cardsRoot, backupsRoot, id, 'meta.json', oldText)
  meta.character_book = book
  meta.character_bookEditedAt = new Date().toISOString()
  await atomicWriteText(metaPath, JSON.stringify(meta, null, 2) + '\n')
  return { changed: true, entryCount: book.entries.length, file: 'meta.json' }
}

// ── 角色卡版本：每次修改形成快照，可自定义版本名，开场前可激活任一版本 ─────
const VERSION_ID_RE = /^v-[a-z0-9-]+$/
const VERSIONS_DIR_NAME = 'versions'
function versionsDirOf(dir) { return join(dir, VERSIONS_DIR_NAME) }
function versionsManifestFile(dir) { return join(versionsDirOf(dir), 'manifest.json') }
function newVersionId() { return 'v-' + Date.now().toString(36) + '-' + randomBytes(3).toString('hex') }
function normalizeVersionName(name) {
  if (typeof name !== 'string') return ''
  return name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
}
async function readVersionManifest(dir) {
  try {
    const raw = JSON.parse(await readFile(versionsManifestFile(dir), 'utf8'))
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.versions)) return null
    const versions = raw.versions.filter(v => v && typeof v.id === 'string' && VERSION_ID_RE.test(v.id)).map(v => ({
      id: v.id, name: normalizeVersionName(v.name) || '未命名版本', createdAt: typeof v.createdAt === 'string' ? v.createdAt : '',
      updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : '', source: typeof v.source === 'string' ? v.source : 'edit',
    }))
    if (versions.length === 0) return null
    let activeId = typeof raw.activeId === 'string' && versions.some(v => v.id === raw.activeId) ? raw.activeId : versions[versions.length - 1].id
    return { version: 1, activeId, versions }
  } catch { return null }
}
async function writeVersionManifest(dir, manifest) {
  await mkdir(versionsDirOf(dir), { recursive: true })
  await atomicWriteText(versionsManifestFile(dir), JSON.stringify({ version: 1, activeId: manifest.activeId, versions: manifest.versions }, null, 2) + '\n')
}
function versionView(manifest) {
  const activeId = manifest ? manifest.activeId : null
  return { activeId, versions: manifest ? manifest.versions.map(v => ({ ...v, isActive: v.id === activeId })) : [] }
}
async function readTrackedCardFiles(dir) {
  const files = {}
  for (const name of ['card.md', 'meta.json', 'state.json']) {
    const text = await readTextIfExists(join(dir, name))
    if (text !== null) files[name] = text
  }
  let entries = []
  try { entries = await readdir(dir, { withFileTypes: true }) } catch {}
  const reserved = new Set(['card.md', 'meta.json', 'state.json', 'photos', 'thumbs', VERSIONS_DIR_NAME])
  for (const entry of entries) {
    if (!entry.isFile() || reserved.has(entry.name) || entry.name.startsWith('.') || entry.name.startsWith('original.')) continue
    if (/\.bak(?:$|[-.])/i.test(entry.name)) continue
    if (!EDIT_TEXT_EXT.has(extname(entry.name).toLowerCase())) continue
    const content = await readTextIfExists(join(dir, entry.name))
    if (content === null || content.length > MAX_EDIT_FILE_CHARS) continue
    files[entry.name] = content
  }
  return files
}
async function writeVersionSnapshot(dir, versionId, files) {
  const snapshotDir = join(versionsDirOf(dir), versionId)
  await mkdir(snapshotDir, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    if (basename(name) !== name || name === '.' || name === '..') continue
    await writeFile(join(snapshotDir, name), content, 'utf8')
  }
  return snapshotDir
}
async function readVersionSnapshot(dir, versionId) {
  if (!VERSION_ID_RE.test(versionId)) throw new CardError(404, 'tavern/version-not-found', '找不到这个版本')
  const snapshotDir = join(versionsDirOf(dir), versionId)
  let entries = []
  try { entries = await readdir(snapshotDir, { withFileTypes: true }) } catch { throw new CardError(404, 'tavern/version-not-found', '版本快照已不在磁盘上') }
  const files = {}
  for (const entry of entries) {
    if (!entry.isFile() || entry.name === 'manifest.json' || basename(entry.name) !== entry.name) continue
    const content = await readTextIfExists(join(snapshotDir, entry.name))
    if (content !== null) files[entry.name] = content
  }
  if (typeof files['card.md'] !== 'string') throw new CardError(500, 'tavern/version-corrupt', '版本快照缺少 card.md')
  return files
}

/** 首次需要版本时把当前内容记为「初始版本」；已有版本直接返回。 */
export async function ensureVersionBaseline(cardsRoot, id) {
  const dir = requireCardDir(cardsRoot, id)
  let manifest = await readVersionManifest(dir)
  if (manifest !== null) return manifest
  const files = await readTrackedCardFiles(dir)
  const versionId = newVersionId()
  const now = new Date().toISOString()
  const entry = { id: versionId, name: '初始版本', createdAt: now, updatedAt: now, source: 'initial' }
  await writeVersionSnapshot(dir, versionId, files)
  manifest = { version: 1, activeId: versionId, versions: [entry] }
  await writeVersionManifest(dir, manifest)
  return manifest
}

/** 把当前卡内容快照成一个新版本，默认名「版本 N」，并设为当前版本。 */
export async function createCardVersion(cardsRoot, id, options = {}) {
  const dir = requireCardDir(cardsRoot, id)
  let manifest = await readVersionManifest(dir)
  if (manifest === null) manifest = await ensureVersionBaseline(cardsRoot, id)
  const files = await readTrackedCardFiles(dir)
  const versionId = newVersionId()
  const now = new Date().toISOString()
  const requested = normalizeVersionName(options.name)
  const entry = { id: versionId, name: requested || ('版本 ' + (manifest.versions.length + 1)), createdAt: now, updatedAt: now, source: typeof options.source === 'string' && options.source !== '' ? options.source : 'edit' }
  await writeVersionSnapshot(dir, versionId, files)
  manifest.versions.push(entry)
  manifest.activeId = versionId
  await writeVersionManifest(dir, manifest)
  return { version: { ...entry, isActive: true }, activeId: versionId, versions: versionView(manifest).versions }
}

/** 列出卡的所有版本；ensure=true 时首次访问会把当前内容记为初始版本。 */
export async function listCardVersions(cardsRoot, id, options = {}) {
  const dir = requireCardDir(cardsRoot, id)
  const manifest = options.ensure === false ? await readVersionManifest(dir) : await ensureVersionBaseline(cardsRoot, id)
  return { id, ...versionView(manifest) }
}

export async function renameCardVersion(cardsRoot, id, versionId, name) {
  const dir = requireCardDir(cardsRoot, id)
  const clean = normalizeVersionName(name)
  if (clean === '') throw new CardError(400, 'tavern/bad-version-name', '版本名不能为空，最多 80 个字符')
  const manifest = await ensureVersionBaseline(cardsRoot, id)
  const entry = manifest.versions.find(v => v.id === versionId)
  if (!entry) throw new CardError(404, 'tavern/version-not-found', '找不到这个版本')
  entry.name = clean
  entry.updatedAt = new Date().toISOString()
  await writeVersionManifest(dir, manifest)
  return { id, ...versionView(manifest), renamed: { ...entry, isActive: entry.id === manifest.activeId } }
}

/** 激活某个版本：把快照写回卡目录，其他新照片/原图/版本库不动。 */
export async function activateCardVersion(cardsRoot, backupsRoot, id, versionId) {
  const dir = requireCardDir(cardsRoot, id)
  const manifest = await ensureVersionBaseline(cardsRoot, id)
  const entry = manifest.versions.find(v => v.id === versionId)
  if (!entry) throw new CardError(404, 'tavern/version-not-found', '找不到这个版本')
  const target = await readVersionSnapshot(dir, versionId)
  if (manifest.activeId === versionId) return { changed: false, id, ...versionView(manifest) }
  const current = await readTrackedCardFiles(dir)
  for (const [name, content] of Object.entries(current)) {
    if (target[name] !== content) await backupFile(cardsRoot, backupsRoot, id, name, content)
  }
  for (const [name, content] of Object.entries(target)) {
    if (current[name] !== content) await atomicWriteText(join(dir, name), content)
  }
  for (const name of Object.keys(current)) {
    if (!Object.hasOwn(target, name)) { try { await unlink(join(dir, name)) } catch {} }
  }
  manifest.activeId = versionId
  await writeVersionManifest(dir, manifest)
  return { changed: true, id, ...versionView(manifest) }
}

/** 只读预览某个版本的开场列表，不切换当前版本。 */
export async function previewCardVersion(cardsRoot, id, versionId) {
  const dir = requireCardDir(cardsRoot, id)
  const manifest = await ensureVersionBaseline(cardsRoot, id)
  const entry = manifest.versions.find(v => v.id === versionId)
  if (!entry) throw new CardError(404, 'tavern/version-not-found', '找不到这个版本')
  const files = await readVersionSnapshot(dir, versionId)
  let meta = null
  if (typeof files['meta.json'] === 'string') { try { meta = JSON.parse(files['meta.json']) } catch { meta = null } }
  const openings = parseOpenings(files['card.md'], meta)
  return { id, versionId, name: entry.name, active: manifest.activeId === versionId, openings }
}

async function rollbackCardVersion(cardsRoot, id, record) {
  if (!record || typeof record.versionId !== 'string') return
  const dir = requireCardDir(cardsRoot, id)
  const manifest = await readVersionManifest(dir)
  if (manifest === null) return
  manifest.versions = manifest.versions.filter(v => v.id !== record.versionId)
  if (manifest.versions.length === 0) {
    try { await rm(versionsDirOf(dir), { recursive: true, force: true }) } catch {}
    return
  }
  if (manifest.activeId === record.versionId) manifest.activeId = manifest.versions.some(v => v.id === record.previousActiveId) ? record.previousActiveId : manifest.versions[manifest.versions.length - 1].id
  await writeVersionManifest(dir, manifest)
  try { await rm(join(versionsDirOf(dir), record.versionId), { recursive: true, force: true }) } catch {}
}


// ── 年龄无害化：只改年龄表达/明确幼态词，旧文件写前备份 ─────────────────────
function sanitizeCardDirBase(name) {
  return String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/[. ]+$/g, '').trim().slice(0, 180)
}

const MAX_SANITIZE_HISTORY = 20
function sanitizeHistoryDir(backupsRoot) { return join(backupsRoot, 'sanitize-history') }
function sanitizeHistoryFile(backupsRoot) { return join(sanitizeHistoryDir(backupsRoot), 'index.json') }
function sha256Text(text) { return createHash('sha256').update(String(text), 'utf8').digest('hex') }
function newSanitizeOperation(scope, options) {
  return { id: 'sop-' + Date.now() + '-' + randomBytes(4).toString('hex'), createdAt: new Date().toISOString(), scope, options, cards: [], replacements: 0, changedFiles: 0 }
}
async function readSanitizeHistory(backupsRoot) {
  if (typeof backupsRoot !== 'string' || backupsRoot === '') return []
  try {
    const raw = JSON.parse(await readFile(sanitizeHistoryFile(backupsRoot), 'utf8'))
    const ops = Array.isArray(raw) ? raw : raw && Array.isArray(raw.operations) ? raw.operations : []
    return ops.filter(op => op && typeof op.id === 'string' && Array.isArray(op.cards))
  } catch { return [] }
}
async function writeSanitizeHistory(backupsRoot, operations) {
  await mkdir(sanitizeHistoryDir(backupsRoot), { recursive: true })
  await atomicWriteText(sanitizeHistoryFile(backupsRoot), JSON.stringify({ version: 1, operations }, null, 2) + '\n')
}
async function appendSanitizeOperation(backupsRoot, operation) {
  const list = await readSanitizeHistory(backupsRoot)
  list.push(operation)
  const removed = list.length > MAX_SANITIZE_HISTORY ? list.splice(0, list.length - MAX_SANITIZE_HISTORY) : []
  await writeSanitizeHistory(backupsRoot, list)
  for (const old of removed) { try { await rm(join(sanitizeHistoryDir(backupsRoot), old.id), { recursive: true, force: true }) } catch {} }
}

/** 给界面用：可回退的操作数与最近一次摘要，不暴露文件内容。 */
export async function getSanitizeHistory(backupsRoot) {
  const list = await readSanitizeHistory(backupsRoot)
  const last = list.length > 0 ? list[list.length - 1] : null
  return {
    count: list.length,
    max: MAX_SANITIZE_HISTORY,
    last: last ? {
      id: last.id, createdAt: last.createdAt || '', scope: last.scope === 'all' ? 'all' : 'single',
      options: normalizeSanitizeOptions(last.options), changedCards: last.cards.length,
      replacements: Number(last.replacements) || 0, changedFiles: Number(last.changedFiles) || 0,
      renamed: last.cards.filter(card => card.renamed).length,
    } : null,
  }
}

/** 处理单张卡的 card.md / meta.json / state.json；默认落盘并备份，dryRun 只估算。 */
export async function sanitizeCardAge(cardsRoot, backupsRoot, id, options = {}) {
  const protectedPrefixes = resolveProtectedCardPrefixes(options.protectedCardPrefixes)
  if (isProtectedCard(id, protectedPrefixes)) throw new CardError(403, 'tavern/sanitize-protected', '这张卡受保护，不执行年龄处理')
  const dir = requireCardDir(cardsRoot, id)
  const dryRun = options.dryRun === true
  const modes = normalizeSanitizeOptions(options)
  const rawMd = await readFile(join(dir, 'card.md'), 'utf8')
  const rawMeta = await readTextIfExists(join(dir, 'meta.json'))
  const rawState = await readTextIfExists(join(dir, 'state.json'))
  const mdDone = sanitizeAgeText(rawMd, modes)
  let metaDone = null
  let stateDone = null
  const skippedJson = []
  for (const [name, raw] of [['meta.json', rawMeta], ['state.json', rawState]]) {
    if (raw === null) continue
    let parsed
    try { parsed = JSON.parse(raw) } catch { skippedJson.push(name); continue }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) { skippedJson.push(name); continue }
    const done = sanitizeAgeJson(parsed, '', modes)
    if (name === 'meta.json') metaDone = done
    else stateDone = done
  }
  const planned = []
  let replacements = mdDone.count
  if (mdDone.text !== rawMd) planned.push({ name: 'card.md', before: rawMd, after: mdDone.text })
  if (metaDone !== null && metaDone.count > 0) {
    replacements += metaDone.count
    const after = JSON.stringify(metaDone.value, null, 2) + '\n'
    if (after !== rawMeta) planned.push({ name: 'meta.json', before: rawMeta, after })
  }
  if (stateDone !== null && stateDone.count > 0) {
    replacements += stateDone.count
    const after = JSON.stringify(stateDone.value, null, 2) + '\n'
    if (after !== rawState) planned.push({ name: 'state.json', before: rawState, after })
  }
  const oldHeading = headingText(rawMd)
  const newHeading = headingText(mdDone.text)
  let oldMetaName = ''
  let newMetaName = ''
  if (rawMeta !== null) { try { const parsed = JSON.parse(rawMeta); oldMetaName = parsed && typeof parsed.name === 'string' ? parsed.name.trim() : '' } catch {} }
  if (metaDone !== null) newMetaName = typeof metaDone.value.name === 'string' ? metaDone.value.name.trim() : ''
  const displayName = newHeading || newMetaName || cardNameOf(id)
  // 只有标题/名称本身被年龄处理改掉时才迁移目录；不因旧目录名与标题标点不同而顺手改名。
  const titleChanged = oldHeading !== '' ? newHeading !== oldHeading : oldMetaName !== newMetaName
  const base = sanitizeCardDirBase(displayName) || cardNameOf(id)
  const suffix = id.slice(-7)
  const nextId = titleChanged ? base + suffix : id
  if (!CARD_DIR_RE.test(nextId)) throw new CardError(500, 'tavern/sanitize-bad-name', '处理后标题无法用作角色卡目录名：' + displayName.slice(0, 80))
  if (nextId !== id && existsSync(join(resolve(cardsRoot), nextId))) throw new CardError(409, 'tavern/sanitize-rename-conflict', '处理后目录已存在，未改写：' + nextId)
  if (planned.length === 0) {
    return { id, previousId: id, changed: false, renamed: false, files: [], replacements: 0, name: displayName, skippedJson, options: modes }
  }
  if (dryRun) {
    return { id: nextId, previousId: id, changed: true, renamed: nextId !== id, files: planned.map(item => item.name), replacements, name: displayName, skippedJson, dryRun: true, options: modes }
  }
  const baseline = await ensureVersionBaseline(cardsRoot, id)
  const previousActiveId = baseline.activeId
  const ownsOperation = !(options.operation && typeof options.operation === 'object' && Array.isArray(options.operation.cards))
  const operation = ownsOperation ? newSanitizeOperation('single', modes) : options.operation
  const slot = operation.cards.length
  const snapshotDir = typeof backupsRoot === 'string' && backupsRoot !== '' ? join(sanitizeHistoryDir(backupsRoot), operation.id, 'card-' + String(slot).padStart(3, '0')) : null
  const snapshotFiles = []
  if (snapshotDir !== null) {
    await mkdir(snapshotDir, { recursive: true })
    for (const item of planned) {
      await writeFile(join(snapshotDir, item.name), item.before, 'utf8')
      snapshotFiles.push({ name: item.name, beforeHash: sha256Text(item.before), afterHash: sha256Text(item.after) })
    }
  }
  let moved = false
  let versionRecord = null
  try {
    for (const item of planned) {
      await backupFile(cardsRoot, backupsRoot, id, item.name, item.before)
      await atomicWriteText(join(dir, item.name), item.after)
    }
    if (nextId !== id) { await rename(dir, join(resolve(cardsRoot), nextId)); moved = true }
    const createdVersion = await createCardVersion(cardsRoot, nextId, { source: 'sanitize-age' })
    versionRecord = { versionId: createdVersion.version.id, previousActiveId }
  } catch (error) {
    if (moved) { try { await rename(join(resolve(cardsRoot), nextId), dir) } catch {} }
    for (const item of planned) { try { await atomicWriteText(join(dir, item.name), item.before) } catch {} }
    if (snapshotDir !== null) { try { await rm(snapshotDir, { recursive: true, force: true }) } catch {} }
    throw new CardError(500, 'tavern/sanitize-write-failed', '年龄处理写盘失败，已尝试恢复原文件：' + String(error?.message ?? error))
  }
  operation.cards.push({ previousId: id, id: nextId, renamed: nextId !== id, files: snapshotFiles, versionRecord })
  operation.replacements = (Number(operation.replacements) || 0) + replacements
  operation.changedFiles = (Number(operation.changedFiles) || 0) + planned.length
  if (ownsOperation && snapshotDir !== null) await appendSanitizeOperation(backupsRoot, operation)
  return { id: nextId, previousId: id, changed: true, renamed: nextId !== id, files: planned.map(item => item.name), replacements, name: displayName, skippedJson, options: modes, operationId: operation.id, versionId: versionRecord ? versionRecord.versionId : null }
}

/** 批量处理全部可处理角色卡；受保护卡不读取也不改写；单卡失败不拦其他卡。 */
export async function sanitizeAllCardAges(cardsRoot, backupsRoot, options = {}) {
  const modes = normalizeSanitizeOptions(options)
  const dryRun = options.dryRun === true
  const protectedPrefixes = resolveProtectedCardPrefixes(options.protectedCardPrefixes)
  const operation = newSanitizeOperation('all', modes)
  let entries = []
  try { entries = await readdir(cardsRoot, { withFileTypes: true }) } catch { entries = [] }
  const results = []
  const errors = []
  let skippedProtected = 0
  let changedCards = 0
  let unchanged = 0
  let replacements = 0
  let renamed = 0
  let changedFiles = 0
  const names = entries.filter(entry => entry.isDirectory() && CARD_DIR_RE.test(entry.name)).map(entry => entry.name).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
  for (const id of names) {
    if (isProtectedCard(id, protectedPrefixes)) { skippedProtected += 1; continue }
    try {
      const one = await sanitizeCardAge(cardsRoot, backupsRoot, id, { ...modes, dryRun, protectedCardPrefixes: protectedPrefixes, ...(dryRun ? {} : { operation }) })
      results.push(one)
      if (one.changed) {
        changedCards += 1
        replacements += one.replacements
        changedFiles += one.files.length
        if (one.renamed) renamed += 1
      } else unchanged += 1
    } catch (error) {
      errors.push({ id, message: String(error?.message ?? error), code: error?.code ?? '' })
    }
  }
  if (!dryRun && operation.cards.length > 0 && typeof backupsRoot === 'string' && backupsRoot !== '') await appendSanitizeOperation(backupsRoot, operation)
  return { scanned: names.length - skippedProtected, changedCards, unchanged, replacements, renamed, changedFiles, skippedProtected, cards: results, errors, dryRun, options: modes, operationId: operation.cards.length > 0 ? operation.id : null }
}

/** 一键回退最近一次年龄/幼态词处理；先校验当前文件未被后续手改，再恢复文件与卡目录名。 */
export async function rollbackLastSanitize(cardsRoot, backupsRoot) {
  if (typeof backupsRoot !== 'string' || backupsRoot === '') throw new CardError(404, 'tavern/nothing-to-undo', '没有可回退的处理记录')
  const list = await readSanitizeHistory(backupsRoot)
  if (list.length === 0) throw new CardError(404, 'tavern/nothing-to-undo', '没有可回退的处理记录')
  const operation = list[list.length - 1]
  const root = resolve(cardsRoot)
  const opDir = join(sanitizeHistoryDir(backupsRoot), operation.id)
  const plan = []
  for (let index = 0; index < operation.cards.length; index += 1) {
    const card = operation.cards[index]
    if (!card || !CARD_DIR_RE.test(card.id) || !CARD_DIR_RE.test(card.previousId) || !Array.isArray(card.files)) throw new CardError(500, 'tavern/sanitize-undo-corrupt', '回退记录损坏，未改动任何文件')
    const dir = join(root, card.id)
    if (!existsSync(join(dir, 'card.md'))) throw new CardError(409, 'tavern/sanitize-undo-conflict', '这张卡已被移动或删除，无法回退：' + card.id)
    const snapDir = join(opDir, 'card-' + String(index).padStart(3, '0'))
    const entries = []
    for (const file of card.files) {
      if (!file || typeof file.name !== 'string' || file.name.includes('/') || file.name.includes('\\') || file.name === '.' || file.name === '..') throw new CardError(500, 'tavern/sanitize-undo-corrupt', '回退记录损坏，未改动任何文件')
      let current
      let before
      try { current = await readFile(join(dir, file.name), 'utf8'); before = await readFile(join(snapDir, file.name), 'utf8') } catch {
        throw new CardError(409, 'tavern/sanitize-undo-conflict', '处理后文件缺失或回退快照不可用，无法回退：' + card.id + ' / ' + file.name)
      }
      if (sha256Text(current) !== file.afterHash) throw new CardError(409, 'tavern/sanitize-undo-conflict', '处理后文件又被修改，未覆盖新内容，无法回退：' + card.id + ' / ' + file.name)
      if (sha256Text(before) !== file.beforeHash) throw new CardError(500, 'tavern/sanitize-undo-corrupt', '回退快照校验失败，未改动任何文件：' + card.id + ' / ' + file.name)
      entries.push({ name: file.name, before, current })
    }
    if (card.renamed && existsSync(join(root, card.previousId))) throw new CardError(409, 'tavern/sanitize-undo-conflict', '原目录名已被占用，无法回退：' + card.previousId)
    plan.push({ card, dir, entries })
  }
  const applied = []
  try {
    for (const step of plan) {
      const entry = { card: step.card, oldContents: Object.fromEntries(step.entries.map(item => [item.name, item.current])), dir: step.dir, renamed: false }
      applied.push(entry)
      for (const item of step.entries) await atomicWriteText(join(step.dir, item.name), item.before)
      if (step.card.renamed) {
        await rename(step.dir, join(root, step.card.previousId))
        entry.renamed = true
      }
      await rollbackCardVersion(cardsRoot, step.card.previousId, step.card.versionRecord)
    }
  } catch (error) {
    for (const entry of applied.reverse()) {
      try {
        if (entry.renamed) {
          const back = join(root, entry.card.previousId)
          const forward = join(root, entry.card.id)
          if (existsSync(back) && !existsSync(forward)) await rename(back, forward)
        }
        const dir = join(root, entry.card.id)
        for (const [name, content] of Object.entries(entry.oldContents)) await atomicWriteText(join(dir, name), content)
      } catch {}
    }
    throw new CardError(500, 'tavern/sanitize-undo-failed', '回退写入失败，已尝试保持处理后的状态：' + String(error?.message ?? error))
  }
  await writeSanitizeHistory(backupsRoot, list.slice(0, -1))
  try { await rm(opDir, { recursive: true, force: true }) } catch {}
  return {
    operationId: operation.id, scope: operation.scope === 'all' ? 'all' : 'single', options: normalizeSanitizeOptions(operation.options),
    restoredFiles: plan.reduce((sum, step) => sum + step.entries.length, 0),
    cards: plan.map(step => ({ id: step.card.id, previousId: step.card.previousId, renamed: step.card.renamed, files: step.entries.map(item => item.name) })),
  }
}

function safePhotoFile(name) {
  return typeof name === 'string' && name.length >= 5 && name.length <= 140 && basename(name) === name && !name.startsWith('.') && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) && IMAGE_EXT.has(extname(name).toLowerCase())
}
function photoDirOf(dir) { return join(dir, 'photos') }
async function readPhotoManifest(dir) {
  try {
    const raw = JSON.parse(await readFile(join(photoDirOf(dir), 'manifest.json'), 'utf8'))
    const list = Array.isArray(raw) ? raw : raw?.photos
    if (!Array.isArray(list)) return []
    return list.filter(item => item && typeof item.id === 'string' && safePhotoFile(item.file)).map(item => ({
      id: item.id.slice(0, 80), file: item.file, source: 'ai', createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
      style: typeof item.style === 'string' ? item.style.slice(0, 40) : '', model: typeof item.model === 'string' ? item.model.slice(0, 80) : '',
      traits: typeof item.traits === 'string' ? item.traits.slice(0, 900) : '',
    }))
  } catch { return [] }
}
async function writePhotoManifest(dir, list) {
  const photoDir = photoDirOf(dir)
  await mkdir(photoDir, { recursive: true })
  await atomicWriteText(join(photoDir, 'manifest.json'), JSON.stringify({ version: 1, photos: list }, null, 2) + '\n')
}
async function writeCardMeta(cardsRoot, backupsRoot, dir, id, meta, oldRaw) {
  if (typeof backupsRoot === 'string' && backupsRoot !== '' && oldRaw !== null) await backupFile(cardsRoot, backupsRoot, id, 'meta.json', oldRaw)
  await atomicWriteText(join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
}
export function photoMime(file) { return PHOTO_MIME[extname(String(file || '')).toLowerCase()] || 'application/octet-stream' }

/** 列出卡片照片：AI 生成的照片（含每张的脱敏外观摘要），以及是否有原图。 */
export async function listCardPhotos(cardsRoot, imageRoots, id) {
  const dir = requireCardDir(cardsRoot, id)
  const meta = (await readMeta(dir)) || {}
  const manifest = await readPhotoManifest(dir)
  const photos = []
  for (const item of manifest) {
    try {
      const info = await stat(join(photoDirOf(dir), item.file))
      if (!info.isFile()) continue
    } catch { continue }
    photos.push({ id: item.id, source: 'ai', file: item.file, createdAt: item.createdAt, style: item.style, model: item.model, traits: item.traits, isCover: meta.coverPhoto === item.file })
  }
  const original = await resolveOriginalImage(cardsRoot, imageRoots, id)
  return { id, cover: typeof meta.coverPhoto === 'string' ? meta.coverPhoto : '', hasOriginal: original !== null, photos }
}

/** 保存一张 AI 生成的照片为卡片封面。 */
export async function addGeneratedPhoto(cardsRoot, backupsRoot, id, buffer, ext, info = {}) {
  const dir = requireCardDir(cardsRoot, id)
  if (!Buffer.isBuffer(buffer) || buffer.length < 32 || buffer.length > 24 * 1024 * 1024) throw new CardError(400, 'tavern/bad-photo', '生成的图片为空或超过 24 MB')
  const normalizedExt = ext === 'jpeg' ? 'jpg' : ext
  if (!['png', 'jpg', 'webp'].includes(normalizedExt)) throw new CardError(400, 'tavern/bad-photo', '只接受 PNG / JPEG / WebP 生成图')
  const photoDir = photoDirOf(dir)
  await mkdir(photoDir, { recursive: true })
  const stamp = timestamp() + '-' + randomBytes(4).toString('hex')
  const photoId = 'ph-' + stamp
  const file = 'ai-' + stamp + '.' + normalizedExt
  await atomicWriteBuffer(join(photoDir, file), buffer)
  const manifest = await readPhotoManifest(dir)
  const entry = {
    id: photoId, file, source: 'ai', createdAt: new Date().toISOString(),
    style: typeof info.style === 'string' ? info.style.slice(0, 40) : 'photo',
    model: typeof info.model === 'string' ? info.model.slice(0, 80) : '',
    traits: typeof info.traits === 'string' ? info.traits.slice(0, 900) : '',
  }
  manifest.push(entry)
  await writePhotoManifest(dir, manifest)
  const metaRaw = await readTextIfExists(join(dir, 'meta.json'))
  let meta = {}
  try { meta = JSON.parse(metaRaw || '{}') } catch { meta = {} }
  if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) meta = {}
  meta.coverPhoto = file
  await writeCardMeta(cardsRoot, backupsRoot, dir, id, meta, metaRaw)
  return { entry, photos: await listCardPhotos(cardsRoot, [], id) }
}

/** 设置封面：photoId 为生成的图片 id，或 'original' 恢复原图封面。 */
export async function setCardPhotoCover(cardsRoot, backupsRoot, imageRoots, id, photoId) {
  const dir = requireCardDir(cardsRoot, id)
  const manifest = await readPhotoManifest(dir)
  const metaRaw = await readTextIfExists(join(dir, 'meta.json'))
  let meta = {}
  try { meta = JSON.parse(metaRaw || '{}') } catch { meta = {} }
  if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) meta = {}
  if (photoId === 'original') {
    if ((await resolveOriginalImage(cardsRoot, imageRoots, id)) === null) throw new CardError(404, 'tavern/photo-not-found', '这张卡没有可恢复的原图')
    delete meta.coverPhoto
  } else {
    const item = manifest.find(entry => entry.id === photoId)
    if (item === undefined || !existsSync(join(photoDirOf(dir), item.file))) throw new CardError(404, 'tavern/photo-not-found', '找不到这张生成照片')
    meta.coverPhoto = item.file
  }
  await writeCardMeta(cardsRoot, backupsRoot, dir, id, meta, metaRaw)
  return listCardPhotos(cardsRoot, imageRoots, id)
}

/** 删除一张 AI 生成照片（原图不会被删）；若它是封面则回退到原图/无封面。 */
export async function deleteCardPhoto(cardsRoot, backupsRoot, imageRoots, id, photoId) {
  const dir = requireCardDir(cardsRoot, id)
  const manifest = await readPhotoManifest(dir)
  const index = manifest.findIndex(entry => entry.id === photoId)
  if (index < 0) throw new CardError(404, 'tavern/photo-not-found', '找不到这张生成照片')
  const item = manifest[index]
  manifest.splice(index, 1)
  try { await unlink(join(photoDirOf(dir), item.file)) } catch {}
  await writePhotoManifest(dir, manifest)
  const metaRaw = await readTextIfExists(join(dir, 'meta.json'))
  let meta = {}
  try { meta = JSON.parse(metaRaw || '{}') } catch { meta = {} }
  if (meta !== null && typeof meta === 'object' && !Array.isArray(meta) && meta.coverPhoto === item.file) {
    delete meta.coverPhoto
    await writeCardMeta(cardsRoot, backupsRoot, dir, id, meta, metaRaw)
  }
  return listCardPhotos(cardsRoot, imageRoots, id)
}

/** 读取生成照片（或 original）的绝对路径供路由发送。 */
export async function getCardPhotoFile(cardsRoot, imageRoots, id, photoId) {
  const dir = requireCardDir(cardsRoot, id)
  if (photoId === 'original') {
    const original = await resolveOriginalImage(cardsRoot, imageRoots, id)
    if (original === null) throw new CardError(404, 'tavern/photo-not-found', '这张卡没有原图')
    return { path: original.path, mime: photoMime(original.path) }
  }
  const manifest = await readPhotoManifest(dir)
  const item = manifest.find(entry => entry.id === photoId)
  if (item === undefined) throw new CardError(404, 'tavern/photo-not-found', '找不到这张生成照片')
  const path = join(photoDirOf(dir), item.file)
  if (!existsSync(path)) throw new CardError(404, 'tavern/photo-not-found', '照片文件已不在磁盘上')
  return { path, mime: photoMime(item.file) }
}
