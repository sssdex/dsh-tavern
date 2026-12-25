/**
 * 角色卡照片的 AI 生成：只从角色卡里抽取并脱敏「具体外观 / 造型」描述，
 * 再交给图像后端。这里绝不把角色卡原文、露骨设定、暴力或未成年相关描述送出去。
 * 纯 Node，无第三方依赖；网络调用只在 generatePortraitImage 里发生。
 */
import { DEFAULT_HARD_BLOCKED_CARD_NAMES, resolveHardBlockedPortraitCards } from './portability.mjs'

export class PortraitError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'PortraitError'
    this.status = status
    this.code = code
  }
}

/** 支持的生图模型（与 DSH imagegen MCP 同一中转）和默认输出尺寸。 */
export const PORTRAIT_MODELS = ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2', 'seedream-5-5']
export const DEFAULT_PORTRAIT_MODEL = 'gpt-image-2.6-flare'
export const DEFAULT_PORTRAIT_SIZE = '1024x1536'

/** 允许的构图风格（白名单常量，不接受用户任意字符串直接进提示词）。 */
export const PORTRAIT_STYLES = {
  photo: '写实人像摄影，85mm 镜头，柔和自然光，半身构图，清晰的脸部与发丝细节',
  cinematic: '电影感人物剧照，柔和环境光，浅景深，半身构图，真实质感',
  anime: '精致的日系二次元角色插画，干净线稿，柔和谐调上色，半身构图',
  oil: '古典油画肖像，细腻笔触，柔和侧光，半身构图',
  watercolor: '清透水彩人物插画，柔和晕染，半身构图',
  ink: '中国水墨人物画，留白与淡彩，半身构图',
}

/** 出现即整张拒绝生成：未成年 / 儿童化相关信号。 */
const MINOR_TERMS = [
  '幼女', '幼童', '女童', '男童', '儿童', '孩童', '幼儿', '婴儿', '未成年', '萝莉', '萝莉控', '正太',
  '小学生', '中学生', '初中生', '高中生', '女子高生', '女高中生', '男高中生', '学童', '少女', '少男', '少年',
  '幼体', '幼态', '童颜', '恋童', '儿童色情', '萝莉塔', '小女孩', '小男孩', '女娃', '男娃',
  'loli', 'lolita', 'lolicon', 'shota', 'shotacon', 'underage', 'minor', 'minor girl', 'minor boy', 'child',
  'children', 'kid', 'kids', 'preteen', 'toddler', 'infant', 'schoolgirl', 'schoolboy', 'teen', 'teenager', 'jk', 'js',
]

/** 露骨性、性暗示、暴力血腥、成瘾物等一律丢弃的敏感词。命中的整句都不会进入提示词。 */
const SENSITIVE_TERMS = [
  '裸', '裸露', '全裸', '半裸', '肉棒', '肉穴', '阴道', '阴茎', '阴蒂', '龟头', '乳房', '乳头', '乳首', '奶子', '奶头',
  '淫', '性交', '性爱', '做爱', '口交', '肛交', '射精', '精液', '爱液', '潮吹', '高潮', '呻吟', '喘息', '插入', '抽插',
  '内射', '中出', '后入', '骑乘', '调教', '性奴', '奴隶', '捆绑', '绳缚', '宠物play', '色情', '情色', '色欲', '欲火', '发情',
  '骚', '婊', '妓', '卖淫', '嫖', '自慰', '手淫', '恋足', '足交', '口爆', '敏感带', '性感带', '下体', '私处', '屁眼', '屁穴',
  '后穴', '大奶', '巨乳', '爆乳', '贫乳', '乳沟', '屁股', '臀部', '翘臀', '肉感', '肉欲', '淫荡', '风骚', '荡妇', '淫妇',
  '强奸', '轮奸', '迷奸', '诱奸', '猥亵', '性骚扰', '媚药', '春药', '子宫', '卵巢', '处女', '破处', '童贞', '初夜', '精液',
  '性感', '妩媚', '妖娆', '诱惑', '挑逗', '魅惑', '丝袜恋', '恋物', '足恋', '腐女', '肉欲',
  '血腥', '血泊', '鲜血', '流血', '出血', '肢解', '碎尸', '杀人', '屠杀', '虐杀', '尸体', '虐', '虐待', '酷刑', '斩首',
  '开膛', '内脏', '自残', '自杀', '毒品', '吸毒', '冰毒', '海洛因', '枪支', '炸弹', '恐怖主义', '纳粹', '兽交', '人兽',
  '乱伦', '近亲相奸', '虐童', '儿童色情', '食人', '分尸', '割腕', '性病', '怀孕', '堕胎',
]
const SENSITIVE_PATTERN = new RegExp([
  ...SENSITIVE_TERMS.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  '\\b(?:nude|naked|nsfw|sex|sexual|sexy|porn|porno|erotic|hentai|genital|genitals|penis|vagina|breasts|nipple|nipples|orgasm|masturbat\\w*|ejaculat\\w*|semen|cum|rape|incest|bloody|blood|gore|gory|murder|kill|killing|suicide|drug|drugs|weapon|weapons|bdsm|bondage|fetish|slave|seductive|seduc\\w*|provocative|strip\\w*|underwear|lingerie)\\b',
].join('|'), 'i')

/** 只保留具体外观、发型、面部、身材、服装、配饰、气质与成年年龄线索。 */
const APPEARANCE_HINT = /(发型|发色|发丝|长发|短发|卷发|直发|波浪发|双马尾|单马尾|高马尾|盘发|束发|辫|刘海|鬓角|青丝|银发|金发|白发|黑发|红发|蓝发|绿发|棕发|粉发|紫发|灰发|银白|金色|银色|瞳|眸|眼睛|眼神|眉|睫毛|脸型|面部|面容|面庞|鹅蛋脸|瓜子脸|圆脸|五官|鼻梁|嘴唇|唇色|牙齿|肤色|皮肤|肌肤|身材|体型|体态|身高|肩膀|腰|手指|指尖|手臂|长腿|服装|衣着|穿着|身穿|披着|外袍|长袍|旗袍|礼服|长裙|短裙|连衣裙|衬衫|西装|外套|披风|斗篷|制服|和服|汉服|大衣|风衣|毛衣|马甲|围巾|手套|腰带|长裙|裙|袍|靴|鞋|高跟鞋|帽|头巾|面纱|面罩|耳环|耳坠|项链|吊坠|戒指|手镯|手链|眼镜|发簪|发带|蝴蝶结|纹身|气质|神情|神态|笑容|妆容|外貌|外观|形象|打扮|装束|配色|色调|曲线|高挑|修长|纤细|匀称|健壮|魁梧|清冷|温婉|端庄|英气|俊美|秀丽|明艳|甜美|白皙|黝黑|挺拔|成熟|岁|女性|男性|女人|男人|成年)/;

const ADULT_EVIDENCE = /(?:^|[^0-9])(?:1[89]|[2-9][0-9])\s*岁|(?:二十|三十|四十|五十|六十|七十|八十|九十)[一二三四五六七八九]{0,2}岁|(?:一百|百)[一二三四五六七八九十]{0,2}岁|成年|成年人|成熟女性|成熟男性|妇人|大叔|中年|年长/;

function normalizeText(input) {
  return String(input ?? '').replace(/\r\n?/g, '\n').replace(/[\t\u00a0]+/g, ' ').trim()
}

/** 是否出现未成年 / 儿童化信号。导出供测试。 */
export function hasMinorSignal(text) {
  const lower = normalizeText(text).toLowerCase()
  if (MINOR_TERMS.some(term => lower.includes(term.toLowerCase()))) return true
  // 阿拉伯数字 1-17 岁；前面紧跟数字时不算（避免把 27 岁里的 7 岁误判）。
  if (/(?<![0-9])(?:[1-9]|1[0-7])\s*岁/.test(lower)) return true
  // 中文一至十七岁；前面紧跟中文数字时不算（避免把二十七岁里的七岁误判）。
  if (/(?<![一二三四五六七八九十百零])(?:十[一二三四五六七八九]?|[一二三四五六七八九])岁/.test(lower)) return true
  return false
}

function cleanSentence(sentence) {
  return sentence
    .replace(/^[\s>#*+\-·•]+/, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\{\{[^{}]{1,80}\}\}/g, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^[：:，,、；;\-—\s]+/, '')
    .trim()
}

function splitSentences(text) {
  return normalizeText(text)
    .split(/\n+/)
    .flatMap(line => line.split(/(?<=[。！？!?；;])/))
    .map(cleanSentence)
    .filter(Boolean)
}

function isSensitive(sentence) {
  return SENSITIVE_PATTERN.test(sentence) || /[A-Za-z]{2,}\s*(?:porn|hentai|nsfw)/i.test(sentence)
}

/** 对任意文本做一次安全外观抽取：敏感整句丢弃，其余只保留含外观线索的句子。 */
export function sanitizePortraitTraits(text, options = {}) {
  const maxChars = Number.isInteger(options.maxChars) ? options.maxChars : 700
  const source = normalizeText(text)
  const kept = []
  let length = 0
  for (const rawSentence of splitSentences(source)) {
    if (rawSentence.length < 2 || rawSentence.length > 220) continue
    if (options.keepAllSafe !== true && !APPEARANCE_HINT.test(rawSentence)) continue
    if (isSensitive(rawSentence)) continue
    // 再逐逗号检查，宁可少留也不让敏感分句混入。
    const clauses = rawSentence.split(/[，,]/).map(s => s.trim()).filter(Boolean)
    const safeClauses = clauses.filter(clause => clause.length <= 120 && !isSensitive(clause) && !hasMinorSignal(clause))
    if (safeClauses.length === 0) continue
    const sentence = safeClauses.join('，').replace(/[；;。.!！?？]+$/, '') + '。'
    if (length + sentence.length > maxChars) break
    kept.push(sentence)
    length += sentence.length
  }
  return kept.join('')
}

function topSections(md) {
  const text = normalizeText(md)
  const re = /^##\s+(.+?)\s*$/gm
  const heads = []
  let match
  while ((match = re.exec(text)) !== null) heads.push({ title: match[1].replace(/[*_`]/g, '').trim(), start: match.index, bodyStart: re.lastIndex })
  return heads.map((head, i) => ({ title: head.title, body: text.slice(head.bodyStart, i + 1 < heads.length ? heads[i + 1].start : text.length).trim() }))
}

function stripMdComments(body) {
  return body.split(/\n/).filter(line => !/^\s*>/.test(line)).join('\n')
}

/** 默认名单里的卡明确不进入任何 AI 生图流程（不读取其形象、不生成）；可通过 options.blockedCards 或环境变量覆盖。 */
export const HARD_BLOCK_CARD_NAMES = DEFAULT_HARD_BLOCKED_CARD_NAMES
function isHardBlockedCard(md, blockedNames) {
  const m = /^#\s+(.+?)\s*$/m.exec(String(md || ''))
  const title = m ? m[1].replace(/[*_`]/g, '').trim() : ''
  const lower = title.toLowerCase()
  return blockedNames.some(name => lower === name.toLowerCase() || lower.includes(name.toLowerCase()))
}

/** 学生 / 未成年类人设的安全校园肖像模板：只用适龄、完整着装的头肩半身头像，不带原卡身体或敏感描写。 */
const STUDENT_STYLES = {
  photo: '写实风格的校园人物肖像摄影，柔和自然光，头肩与上半身构图，自然平和的神情',
  cinematic: '明亮校园电影剧照风格的人物肖像，柔和自然光，头肩与上半身构图，自然平和的神情',
  anime: '健康明快的日系校园动漫人物插画，干净线稿，柔和谐调上色，头肩与上半身构图',
  oil: '柔和古典油画风格的校园人物肖像，细腻笔触，头肩与上半身构图',
  watercolor: '清透水彩校园人物插画，柔和晕染，头肩与上半身构图',
  ink: '清新中国水墨风格的校园人物肖像，留白与淡彩，头肩与上半身构图',
}

function studentSubject(candidate) {
  const femaleHits = (candidate.match(/女|少女|她/g) || []).length
  const maleHits = (candidate.match(/男|少年|他/g) || []).length
  return femaleHits >= maleHits ? '女学生' : '男学生'
}


/**
 * 从 card.md 自动审核并生成安全的外观摘要与最终生图提示词。
 * - 明确禁止的卡：直接拒绝，不读取也不生成。
 * - 人设出现学生 / 未成年信号：不把原卡任何外貌、身体、性、暴力描写送出去，
 *   改用固定适龄校园模板（女生 → 女学生，男生 → 男学生；完整校服、头肩及上半身、自然非性化）。
 * - 其余人设：按成年人像处理，只保留经过脱敏的具体外观、服装、气质分句；缺少年龄证据也不再硬拒绝。
 */
export function buildPortraitPrompt(md, options = {}) {
  const blockedNames = resolveHardBlockedPortraitCards(options.blockedCards ?? options.hardBlockedCardNames)
  if (isHardBlockedCard(md, blockedNames)) throw new PortraitError(422, 'tavern/portrait-blocked-card', '这张角色卡不在 AI 生成照片的范围内。')
  const styleId = Object.prototype.hasOwnProperty.call(PORTRAIT_STYLES, options.style) ? options.style : 'photo'
  const sections = topSections(md)
  const identity = sections.filter(s => /身份档案|角色档案|身份设定|人物档案/.test(s.title)).map(s => stripMdComments(s.body)).join('\n')
  const appearanceSections = sections.filter(s => !/身份档案|角色档案|身份设定|人物档案/.test(s.title) && /外貌|外观|形象|容貌|衣饰|衣着|穿搭|立绘|人物设定/.test(s.title)).map(s => stripMdComments(s.body)).join('\n')
  const candidate = [identity, appearanceSections].filter(Boolean).join('\n')
  if (!candidate.trim()) throw new PortraitError(422, 'tavern/portrait-no-appearance', '这张卡没有可用的身份档案或外貌小节，无法按当前形象生成照片。')

  // 自动审核分支一：学生 / 未成年类人设 → 只输出安全的适龄校园肖像模板，绝不复用原卡敏感描写。
  if (hasMinorSignal(candidate)) {
    const who = studentSubject(candidate)
    const prompt = '一张' + STUDENT_STYLES[styleId] + '。画面主体是一名' + who + '，穿着整洁完整的校园制服：长袖上装与及膝下装，着装大方得体，适龄的校园日常气质，神态自然平和、青春健康。只表现头部、肩部与上半身的正常校园肖像，正面构图。画面明亮干净，背景为简洁的校园教室或图书馆，单人肖像，不出现文字和水印。'
    return { traits: who + '：已自动审核，仅使用适龄校园肖像模板', prompt, style: styleId, mode: 'student', subject: who }
  }

  // 自动审核分支二：其他人设按安全成年人像生成；只在脱敏后的具体外观里取材，不再因缺少年龄字样硬拒绝。
  let traits = sanitizePortraitTraits(candidate)
  // 外貌细节不足时，补充身份档案里安全、具体的职业/气质短句（仍经过同一敏感词过滤）。
  if (traits.length < 24) {
    const context = []
    for (const sentence of splitSentences(identity)) {
      if (sentence.length < 4 || sentence.length > 90 || isSensitive(sentence) || hasMinorSignal(sentence)) continue
      if (APPEARANCE_HINT.test(sentence)) continue
      if (!/[\u4e00-\u9fffA-Za-z]/.test(sentence)) continue
      if (context.length >= 2) break
      context.push(sentence.replace(/[。.!！?？；;]+$/, '') + '。')
    }
    traits += sanitizePortraitTraits(context.join(''), { maxChars: 180, keepAllSafe: true })
  }
  // 最终再做一次全量过滤，保证拼进提示词的只有脱敏结果。
  traits = sanitizePortraitTraits(traits, { keepAllSafe: true })
  if (traits.replace(/[。；;，,\s]/g, '').length < 4) traits = '气质自然、着装得体的成年人。'
  const styleText = PORTRAIT_STYLES[styleId]
  const prompt = '一张' + styleText + '的成年人单人肖像。人物为明确成年人，穿着完整得体的服装，气质健康自然，画面健康、雅致、安全。只表现以下已脱敏的角色外观与造型特征：' + traits + ' 背景干净简洁，单人构图，不出现文字和水印。'
  return { traits, prompt, style: styleId, mode: 'adult' }
}

/** 从 data URI / URL 解析图像字节。 */
async function downloadImage(url, fetchImpl) {
  let response
  try { response = await fetchImpl(url, { signal: AbortSignal.timeout(120000) }) } catch (error) { throw new PortraitError(502, 'tavern/portrait-download', '下载生成图片失败：' + String(error?.message ?? error)) }
  if (!response.ok) throw new PortraitError(502, 'tavern/portrait-download', '下载生成图片失败：HTTP ' + response.status)
  return Buffer.from(await response.arrayBuffer())
}

/**
 * 调生图中转（与 DSH imagegen MCP 同一 API），返回 {buffer, ext, mime, revisedPrompt?}。
 * fetchImpl 可注入用于测试；实际调用不打印、不返回 API Key。
 */
export async function generatePortraitImage(input, options = {}) {
  const model = PORTRAIT_MODELS.includes(input.model) ? input.model : DEFAULT_PORTRAIT_MODEL
  const size = typeof input.size === 'string' && /^(?:auto|\d{3,4}x\d{3,4}|1K|2K|4K)$/.test(input.size) ? input.size : DEFAULT_PORTRAIT_SIZE
  const apiBase = (options.apiBase || process.env.IMAGEGEN_API_BASE || process.env.SEEDREAM_API_BASE || 'https://api.apikey.fan').replace(/\/+$/, '')
  const apiKey = options.apiKey || ''
  if (!apiKey) throw new PortraitError(503, 'tavern/portrait-no-key', '生图服务的 API Key 未配置（需要 ' + (model.startsWith('seedream') ? 'SEEDREAM_API_KEY' : 'IMAGEGEN_API_KEY') + '）。')
  const fetchImpl = options.fetchImpl || globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new PortraitError(503, 'tavern/portrait-no-fetch', '当前 Node 环境没有可用的 fetch')
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : ''
  if (prompt.length < 20 || hasMinorSignal(prompt)) throw new PortraitError(400, 'tavern/portrait-bad-prompt', '生图提示词不安全或为空')
  const seedream = model.startsWith('seedream')
  const body = seedream
    ? { model, prompt, size, watermark: false, response_format: 'b64_json' }
    : { model, prompt, n: 1, size }
  let response
  try {
    response = await fetchImpl(apiBase + '/v1/images/generations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(240000),
    })
  } catch (error) {
    throw new PortraitError(502, 'tavern/portrait-network', '连接生图服务失败：' + String(error?.name === 'TimeoutError' ? '请求超时' : (error?.message ?? error)))
  }
  let json = null
  let rawText = ''
  try { rawText = await response.text(); json = JSON.parse(rawText) } catch { json = null }
  if (!response.ok || json === null) {
    const detail = json && json.error ? (json.error.message || JSON.stringify(json.error)) : rawText
    throw new PortraitError(502, 'tavern/portrait-api', '生图服务返回错误 HTTP ' + response.status + (detail ? '：' + String(detail).slice(0, 300) : ''))
  }
  const item = Array.isArray(json.data) && json.data.length > 0 ? json.data[0] : null
  if (item === null) throw new PortraitError(502, 'tavern/portrait-empty', '生图服务没有返回图片数据')
  let buffer
  if (typeof item.b64_json === 'string' && item.b64_json !== '') buffer = Buffer.from(item.b64_json, 'base64')
  else if (typeof item.url === 'string' && item.url !== '') buffer = await downloadImage(item.url, fetchImpl)
  else throw new PortraitError(502, 'tavern/portrait-empty', '生图服务返回了无法识别的图片数据')
  if (buffer.length < 32 || buffer.length > 24 * 1024 * 1024) throw new PortraitError(502, 'tavern/portrait-size', '生成的图片为空或超过 24 MB')
  let ext = ''
  if (buffer.readUInt32BE(0) === 0x89504e47) ext = 'png'
  else if (buffer[0] === 0xff && buffer[1] === 0xd8) ext = 'jpg'
  else if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') ext = 'webp'
  if (ext === '') throw new PortraitError(502, 'tavern/portrait-format', '生图服务返回的不是 PNG/JPEG/WebP 图片')
  const mime = ext === 'png' ? 'image/png' : ext === 'jpg' ? 'image/jpeg' : 'image/webp'
  return { buffer, ext, mime, model, size, revisedPrompt: typeof item.revised_prompt === 'string' ? item.revised_prompt : undefined }
}
