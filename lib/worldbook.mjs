/**
 * 世界书（World Info / Lorebook）纯函数运行时 —— M1。
 *
 * 零依赖、纯同步、纯函数：不读磁盘、不调模型、不用随机数、不读时间、不改输入。
 * 同一份 (世界书, input) 永远得到同一份结果。概率/分组/粘滞/冷却等随机或带状态的
 * ST 特性在 M1 不参与求值（字段仍原样保留在条目里）。
 *
 * ── 导出 ────────────────────────────────────────────────────────────────
 *   normalizeWorldbook(raw)                 -> 规范化后的世界书对象（幂等）
 *   activateWorldbook(bookOrEntries, input) -> { active, skipped, usedTokens, ... }
 *   estimateTokens(text)                    -> 默认的确定性 token 估算
 *   DEFAULT_* / SELECTIVE_LOGIC             -> 常量与 ST 的逻辑编号映射
 *
 * ── 规范化（normalizeWorldbook） ────────────────────────────────────────
 * 输入可以是：
 *   · character_book 形状 { name, description, entries: [...] , extensions?, ... }
 *   · SillyTavern 原生世界书 { entries: { "0": {...}, "1": {...} } }
 *   · 条目数组 [...]
 *   · 完整角色卡（自动取 data.character_book / character_book）
 * 输出保留书级与条目级的所有未知字段（含原始别名，如 key / uid / insertion_order /
 * comment / extensions 等），并补齐下列规范字段：
 *
 *   条目：
 *     id                 字符串，唯一。已有字符串 id 原样保留；数字 id 转字符串；
 *                        否则由 uid 派生 "uid-<uid>"；再否则 "auto-<sha256 前 12 位>"
 *                        （哈希自 keys/secondaryKeys/content）。重复 id 按输入顺序
 *                        保留首个，后续稳定消歧为 "<id>#2"、"<id>#3"…
 *     keys               主关键词数组（去首尾空白、丢空串）
 *     secondaryKeys      次级关键词数组（同上）
 *     content            原样字符串（不做 trim；缺失/非字符串 -> ""）
 *     enabled            布尔；显式 false 保留。读 enabled，其次取 disable 的反值
 *     constant           布尔，默认 false
 *     selective          布尔，默认 false（是否启用次级关键词门控）。自有简化条目
 *                        写了非空 secondaryKeys 却没写 selective 时默认 true；
 *                        显式 false 永远尊重
 *     selectiveLogic     'AND_ANY' | 'NOT_ALL' | 'NOT_ANY' | 'AND_ALL'，默认 AND_ANY。
 *                        输入接受 ST 数字 0/1/2/3（或数字字符串）与名称（大小写不敏感）
 *     caseSensitive     布尔，默认 false（英文默认大小写不敏感）
 *     matchWholeWords   布尔，默认 false（只对拉丁词生效，中文关键词仍按子串匹配）
 *     useRegex          布尔，默认 false
 *     order             数字，默认 100。读 order，其次 insertion_order
 *     weight            数字，默认 100。读 weight，其次 priority（预算优先级）
 *     position          'before_char' | 'after_char' | 'at_depth'，默认 before_char
 *     depth             非负整数，默认 4（仅 at_depth 时有定位意义）
 *     role              'system' | 'user' | 'assistant'，默认 system（ST 0/1/2）
 *     scanDepth         非负整数或 null（条目级扫描深度覆盖，null=跟随全局）
 *     excludeRecursion  布尔，默认 false（不能被其他条目递归激活）
 *     preventRecursion  布尔，默认 false（激活后其内容不再触发别的条目）
 *     delayUntilRecursion 非负整数，默认 0（0=不延迟；true 规范为 1；仅递归第 N 轮起可激活）
 *     extensions        对象；原样保留全部已知/未知内容，缺失补 {}
 *
 *   书级：{ ...未知字段, name: string, description: string, entries: [...] }
 *   entries 顺序 = 输入顺序（对象映射按 JS 枚举顺序，如 "0","1",… 即升序）。
 *
 * position 取值规则（为兼容 ST 导出卡：顶层是 V2 字符串，extensions.position 才是真实数字）：
 *   1) 合法数字的 extensions.position 优先（0 before_char，1 after_char，4 at_depth）
 *   2) 其次顶层 position 为数字（ST 原生）时按同一映射
 *   3) 再其次顶层 position 为字符串（before_char / after_char / at_depth，大小写与下划线宽容）
 *   4) 默认 before_char
 *   ST 的 2/3（AN 顶/底）、5/6（EM 前/后）在 M1 降级为 after_char（原值仍在 extensions 里）。
 *   该优先级保证 normalize(normalize(x)) 与 normalize(x) 深相等（含冲突字段场景）。
 *
 * ── 激活（activateWorldbook） ────────────────────────────────────────────
 * input:
 *   messages       最近消息数组；每项为字符串或 { role, content }。只扫描 content，role 不参与匹配
 *   currentInput   当前用户输入字符串，可为空
 *   scanDepth      默认 4。扫描窗口 = currentInput（非空白时占一个名额） + 最近的历史消息，
 *                  总条数不超过 scanDepth。currentInput 总被扫描：即使 scanDepth 为 0 也扫描它。
 *                  例：scanDepth=4 且输入非空 -> 最近 3 条历史 + currentInput。
 *                  条目级 scanDepth 非 null 时覆盖全局值（仅影响 round 0）。
 *   maxRecursion   默认 3；0 表示不递归（也不做递归前瞻诊断）
 *   budget         token 预算，默认 2048；非负数，允许 Infinity；负数按 0
 *   estimateTokens 依赖注入的估算函数 (text) => number；缺省 estimateTokens。
 *                  每个"已保留或参与预算竞争的条目"只调用一次（按其 content），
 *                  结果向上取整为非负整数 tokenCount；返回非有限/负数时退回默认估算。
 *   enabled        世界书级开关，默认 true；false 时所有条目 skipped / book_disabled
 *   excludeRecursion 可选全局开关（true：禁止递归激活，等价于不进行递归扩展）
 *   preventRecursion 可选全局开关（true：任何已激活条目的内容都不再触发别的条目）
 *
 * 匹配语义：
 *   · 常驻：enabled && constant && 内容非空白 -> 无条件下保留，不看 keys/正则/预算。
 *   · 主关键词：任一命中即可（OR）。useRegex 时所有主关键词按正则处理；任一主键正则
 *     非法则整条 skipped / invalid_regex（不抛到调用方）。
 *   · 次级关键词：仅当 selective === true 且 secondaryKeys 非空时门控。
 *       主键命中后，次级键各自独立测试（同一正则/大小写/整词规则），再按 selectiveLogic：
 *         AND_ANY (0)  任一一次级命中            -> 通过
 *         AND_ALL (3)  全部次级命中              -> 通过
 *         NOT_ANY (2)  一个次级都没命中          -> 通过
 *         NOT_ALL (1)  并非全部次级命中（至少一个没命中）-> 通过
 *       注意：这是 SillyTavern 的真实语义——selectiveLogic 组合的是次级键，主键永远是 OR。
 *   · 普通关键词大小写：caseSensitive=false 时用 toLowerCase 后子串匹配；true 时区分。
 *   · matchWholeWords：只对纯拉丁词（/^[\p{Script=Latin}\p{N}_]+$/u）加整词边界
 *     （前后不能再是拉丁字母/数字/下划线；中文等非拉丁字符视为边界）。含中文、空格、
 *     连字符、符号的关键词自动退回普通子串匹配，因此中文关键词不会因整词选项失效。
 *   · useRegex：关键词形如 "/body/flags" 时取 body 与 flags（显式 flags 决定是否忽略大小写）；
 *     否则把整个关键词当 pattern，caseSensitive=false 时附 'i'。g/y 标志会被剥除（无状态 test）；
 *     其他非法标志或非法 pattern 抛错 -> skipped / invalid_regex。每次 test 最多检查前
 *     100000 个 UTF-16 码元（极长文本保护；不提供正则超时，模式应可信）。
 *   · 正则/整词等所有匹配规则对主键与次级键一致。
 *
 * 预算与递归（按轮进行，预算只减不增）：
 *   1. 先无条件纳入全部合法常驻条目（round 0，reasons: ['constant']），不受预算限制，
 *      永不截断、永不因预算被丢；即使 budget=0 或常驻本身已超预算也全部保留。
 *      常驻条目消耗后剩余可用 = max(0, budget - 常驻 token 总和)。
 *   2. round 0：用对话扫描文本评估所有可直扫的非重点关注条目。命中且通过次级门控的成为候选。
 *      候选按 (weight 降序, order 降序, id 升序) 贪心：放得下就纳入；单条放不下就
 *      skipped / budget_exceeded 并继续看后面的小条目（不截断内容）。round 0 未命中的条目
 *      仍保持待定，后续递归轮可凭递归文本命中。
 *      delayUntilRecursion > 0 的条目跳过直扫（不占直扫候选）。
 *   3. 递归第 r 轮（r = 1..maxRecursion）：扫描文本 = 上一轮"新纳入"条目中未设
 *      preventRecursion 的内容，以 "\n" 连接；不含更早轮次，也不含对话原文。
 *      评估所有仍待定的条目（含 round 0 次级未通过或主键未命中的条目）：
 *        - excludeRecursion：若本会命中则 skipped / exclude_recursion，不激活；
 *        - 完全命中且 delayUntilRecursion <= r：进入本轮候选；候选同样按
 *          (weight 降序, order 降序, id 升序) 贪心占用剩余预算，放不下的 budget_exceeded；
 *        - 完全命中但 delayUntilRecursion > r：继续等待更深的递归轮；
 *        - 已激活（含常驻）的条目不重复评估、不重复输出。
 *      本轮新纳入的条目（未设 preventRecursion）成为下一轮递归文本来源；
 *      本轮没有新纳入条目（或来源全被 preventRecursion 挡住）即停止。
 *      excludeRecursion 只禁止"被递归激活"，它在 round 0 直扫命中时照常激活并照常可触发别人；
 *      preventRecursion 只禁止"激活后触发别人"，不影响自己被直扫或递归激活。
 *      常驻条目的内容也参与第 1 轮递归文本（除非 preventRecursion / 全局 preventRecursion）。
 *      环路由"已激活不再候选 + 轮数上限"保证终止。
 *   4. 递归上限耗尽时做一次只读前瞻：若第 maxRecursion 轮有新纳入且可继续触发的条目，
 *      用它们的内容按 round maxRecursion+1 试扫待定条目；完全命中者标
 *      skipped / recursion_limit（说明本会被递归触发但被深度上限挡住），绝不激活。
 *      自然断链（没有新条目）时不前瞻。maxRecursion=0 时不递归也不前瞻。
 *      前瞻不改变预算，不计入 recursiveRounds。
 *
 * 优先级：常驻 > 直接命中(round 0) > 递归命中(round r>0)；同一类内 weight 大者优先，
 *   再 order 大者优先，再 id 字典序小者优先。直接命中整体先于任何递归命中（符合 ST）。
 *
 * active 每项：
 *   { entryId, content, order, position, depth, role, weight, tokenCount, reasons, round }
 *   content 是唯一文本字段（不另设 text 别名）；round 0=常驻或直扫，>0=递归轮次。
 *   reasons 例：'constant'、'keyword:灯塔'、'regex:^甲'、'secondary:乙'、
 *   'secondaryRegex:...'、'secondaryLogic:NOT_ANY'、'recursion:<来源条目 id>'（来源按
 *   输入顺序逐个列出）。reasons 去重且保持稳定顺序。
 *
 * active 最终顺序（即交给拼接层的顺序）：
 *   position 桶：before_char -> after_char -> at_depth。
 *   同一 before_char / after_char 桶内：order 升序（小者在前，大者更靠近拼接末尾、影响更大，
 *     与 ST "Order 更大的更靠后"一致）；order 相同按 id 字典序升序。weight 不影响最终顺序。
 *   at_depth 内：depth 降序（depth 大的离对话末尾更远、在提示词中更靠前），
 *     同 depth 再 order 升序、id 升序。role 不参与排序。
 *   拼接关系：active 本身已按最终出现顺序排列。
 *     · before_char：插在角色卡定义（description/scenario 等）之前；
 *     · after_char：插在角色卡定义之后；
 *     · at_depth：由宿主按 depth 从对话末尾倒数插入历史消息，role 指定插入角色。
 *       active 中 at_depth 桶的排列即提示词里从上到下的顺序（depth 大在前）。
 *
 * skipped 每项：{ entryId, reason, ...detail }，按规范化后的条目输入顺序排列。
 * active.length + skipped.length === 世界书条目总数；每个条目恰出现一次。
 * reason 取值：book_disabled / disabled / empty_content / missing_keys / invalid_regex /
 *   no_match / secondary_no_match / budget_exceeded / exclude_recursion /
 *   delay_until_recursion / recursion_limit。
 * detail：invalid_regex -> { key, field: 'keys'|'secondaryKeys', message }；
 *   secondary_no_match -> { round, logic }；
 *   budget_exceeded -> { tokenCount, remainingBudget, round }；
 *   exclude_recursion -> { round }；
 *   recursion_limit -> { maxRecursion, wouldActivateRound, requiredDelay? }；
 *   delay_until_recursion -> { requiredDelay, maxRecursion }。
 *
 * 返回值：{ active, skipped, usedTokens, budget, recursiveRounds, constantTokens, overBudget }
 *   usedTokens = 所有 active 的 tokenCount 之和（含常驻；常量超预算时 usedTokens > budget）；
 *   budget = 解析后的预算；recursiveRounds = 实际执行扫描的递归轮数（0..maxRecursion）；
 *   constantTokens = 常驻 active 的 token 总和；overBudget = usedTokens > budget。
 *   skipped 中理由优先级：book_disabled > disabled > empty_content > missing_keys >
 *   invalid_regex；其余在求值过程中确定。
 */

import { createHash } from 'node:crypto'

export const DEFAULT_BUDGET = 2048
export const DEFAULT_SCAN_DEPTH = 4
export const DEFAULT_MAX_RECURSION = 3
export const DEFAULT_ORDER = 100
export const DEFAULT_WEIGHT = 100
export const DEFAULT_DEPTH = 4
export const DEFAULT_ROLE = 'system'
export const SELECTIVE_LOGIC = Object.freeze({ AND_ANY: 0, NOT_ALL: 1, NOT_ANY: 2, AND_ALL: 3 })

const LOGIC_NAMES = ['AND_ANY', 'NOT_ALL', 'NOT_ANY', 'AND_ALL']
const ROLE_NAMES = ['system', 'user', 'assistant']
const POSITION_RANK = { before_char: 0, after_char: 1, at_depth: 2 }
const REGEX_TEST_TEXT_LIMIT = 100000

const CJK_RE = /[\u2E80-\u303F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/u
const LATIN_WORD_KEY_RE = /^[\p{Script=Latin}\p{N}_]+$/u
const LATIN_WORD_CHAR_RE = /[\p{Script=Latin}\p{N}_]/u

/* ────────────────────────── 默认估算与基础工具 ────────────────────────── */

/**
 * 缺省的确定性 token 估算：CJK/全角字符按 1 token/字，其他字符按 4 字符/token 向上取整。
 * 只是预算近似，不冒充任何具体分词器；需要精确时由 input.estimateTokens 注入。
 */
export function estimateTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return 0
  let cjk = 0
  let other = 0
  for (const ch of text) {
    if (CJK_RE.test(ch)) cjk += 1
    else other += 1
  }
  return cjk + Math.ceil(other / 4)
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function toFiniteNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    if (Number.isFinite(n)) return n
  }
  return undefined
}

function firstFinite() {
  for (let i = 0; i < arguments.length; i++) {
    const n = toFiniteNumber(arguments[i])
    if (n !== undefined) return n
  }
  return undefined
}

function firstBool() {
  for (let i = 0; i < arguments.length; i++) {
    if (typeof arguments[i] === 'boolean') return arguments[i]
  }
  return undefined
}

function cmpId(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

/* ────────────────────────── 规范化 ────────────────────────── */

function normalizeKeyList(value) {
  let arr
  if (Array.isArray(value)) arr = value
  else if (typeof value === 'string') arr = [value]
  else return undefined
  const out = []
  for (const k of arr) {
    if (typeof k !== 'string') continue
    const t = k.trim()
    if (t !== '') out.push(t)
  }
  return out
}

function pickKeyList(raw, fields) {
  for (const f of fields) {
    const list = normalizeKeyList(raw[f])
    if (list !== undefined) return list
  }
  return []
}

function parseSelectiveLogic(v) {
  if (typeof v === 'number') {
    return Number.isInteger(v) && v >= 0 && v <= 3 ? LOGIC_NAMES[v] : undefined
  }
  if (typeof v === 'string') {
    const s = v.trim()
    if (/^[0-3]$/.test(s)) return LOGIC_NAMES[Number(s)]
    const name = s.toUpperCase().replace(/[\s-]+/g, '_')
    if (Object.prototype.hasOwnProperty.call(SELECTIVE_LOGIC, name)) return name
  }
  return undefined
}

function parseRole(v) {
  if (typeof v === 'number') {
    return Number.isInteger(v) && v >= 0 && v <= 2 ? ROLE_NAMES[v] : undefined
  }
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase()
    if (/^[0-2]$/.test(s)) return ROLE_NAMES[Number(s)]
    if (ROLE_NAMES.indexOf(s) !== -1) return s
  }
  return undefined
}

function mapNumericPosition(n) {
  if (!Number.isInteger(n)) return undefined
  switch (n) {
    case 0:
      return 'before_char'
    case 1:
      return 'after_char'
    case 4:
      return 'at_depth'
    case 2:
    case 3:
    case 5:
    case 6:
      // ST 的 AN/EM 位置在 M1 没有独立槽位，统一降级到 after_char。
      return 'after_char'
    default:
      return undefined
  }
}

function positionFromName(v) {
  if (typeof v !== 'string') return undefined
  const flat = v.trim().toLowerCase().replace(/[\s_-]+/g, '')
  if (flat === 'beforechar' || flat === 'before') return 'before_char'
  if (flat === 'afterchar' || flat === 'after') return 'after_char'
  if (flat === 'atdepth' || flat === 'depth') return 'at_depth'
  return undefined
}

function resolvePosition(rawPos, extPos) {
  // V2 角色卡顶层 position 只是 "before_char"/"after_char"，真实语义在 extensions.position
  // （数字）。因此合法数字的 extensions.position 优先于顶层字符串；顶层数字（ST 原生）次之。
  const extNum = toFiniteNumber(extPos)
  if (extNum !== undefined) {
    const p = mapNumericPosition(extNum)
    if (p) return p
  }
  const rawNum = toFiniteNumber(rawPos)
  if (rawNum !== undefined) {
    const p = mapNumericPosition(rawNum)
    if (p) return p
  }
  const rawName = positionFromName(rawPos)
  if (rawName) return rawName
  const extName = positionFromName(extPos)
  if (extName) return extName
  return 'before_char'
}

function parseDelay(value) {
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'number') return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : undefined
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase()
    if (s === 'true') return 1
    if (s === 'false') return 0
    if (s === '') return undefined
    const n = Number(s)
    if (Number.isFinite(n)) return Math.max(0, Math.floor(n))
  }
  return undefined
}

function parseEntryScanDepth(value) {
  if (value === null || value === undefined || value === '') return undefined
  const n = toFiniteNumber(value)
  if (n === undefined || n < 0) return undefined
  return Math.floor(n)
}

function deriveBaseId(raw, keys, secondaryKeys, content) {
  if (typeof raw.id === 'string' && raw.id.trim() !== '') return raw.id
  if (typeof raw.id === 'number' && Number.isFinite(raw.id)) return String(raw.id)
  if (typeof raw.uid === 'number' && Number.isFinite(raw.uid)) return 'uid-' + raw.uid
  if (typeof raw.uid === 'string' && raw.uid.trim() !== '') return 'uid-' + raw.uid.trim()
  const hash = createHash('sha256')
    .update(JSON.stringify([keys, secondaryKeys, content]))
    .digest('hex')
    .slice(0, 12)
  return 'auto-' + hash
}

function normalizeEntry(raw) {
  const ext = isObject(raw.extensions) ? raw.extensions : {}

  const keys = pickKeyList(raw, ['keys', 'key', 'keywords'])
  const secondaryKeys = pickKeyList(raw, ['secondaryKeys', 'secondary_keys', 'keysecondary'])
  const content = typeof raw.content === 'string' ? raw.content : ''

  const enabledRaw = firstBool(raw.enabled, ext.enabled)
  const disableRaw = firstBool(raw.disable, ext.disable)
  const enabled = enabledRaw !== undefined ? enabledRaw : disableRaw !== undefined ? !disableRaw : true

  const constant = firstBool(raw.constant, ext.constant) ?? false

  const explicitSelective = firstBool(raw.selective, ext.selective)
  const selective =
    explicitSelective !== undefined
      ? explicitSelective
      : Array.isArray(raw.secondaryKeys) && secondaryKeys.length > 0

  let selectiveLogic
  for (const v of [raw.selectiveLogic, raw.selective_logic, ext.selectiveLogic, ext.selective_logic]) {
    const parsed = parseSelectiveLogic(v)
    if (parsed) {
      selectiveLogic = parsed
      break
    }
  }
  if (!selectiveLogic) selectiveLogic = 'AND_ANY'

  const caseSensitive = firstBool(raw.caseSensitive, raw.case_sensitive, ext.caseSensitive, ext.case_sensitive) ?? false
  const matchWholeWords =
    firstBool(raw.matchWholeWords, raw.match_whole_words, ext.matchWholeWords, ext.match_whole_words) ?? false
  const useRegex = firstBool(raw.useRegex, raw.use_regex, ext.useRegex, ext.use_regex) ?? false

  const order = firstFinite(raw.order, raw.insertion_order, ext.order, ext.insertion_order) ?? DEFAULT_ORDER
  const weight = firstFinite(raw.weight, raw.priority, ext.weight, ext.priority) ?? DEFAULT_WEIGHT

  const position = resolvePosition(raw.position, ext.position)

  const depthRaw = firstFinite(raw.depth, ext.depth)
  const depth = depthRaw === undefined ? DEFAULT_DEPTH : Math.max(0, Math.floor(depthRaw))

  let role
  for (const v of [raw.role, ext.role]) {
    const parsed = parseRole(v)
    if (parsed) {
      role = parsed
      break
    }
  }
  if (!role) role = DEFAULT_ROLE

  let scanDepth = null
  for (const v of [raw.scanDepth, raw.scan_depth, ext.scanDepth, ext.scan_depth]) {
    const parsed = parseEntryScanDepth(v)
    if (parsed !== undefined) {
      scanDepth = parsed
      break
    }
  }

  const excludeRecursion =
    firstBool(raw.excludeRecursion, raw.exclude_recursion, ext.excludeRecursion, ext.exclude_recursion) ?? false
  const preventRecursion =
    firstBool(raw.preventRecursion, raw.prevent_recursion, ext.preventRecursion, ext.prevent_recursion) ?? false

  let delayUntilRecursion = 0
  for (const v of [raw.delayUntilRecursion, raw.delay_until_recursion, ext.delayUntilRecursion, ext.delay_until_recursion]) {
    const parsed = parseDelay(v)
    if (parsed !== undefined) {
      delayUntilRecursion = parsed
      break
    }
  }

  const baseId = deriveBaseId(raw, keys, secondaryKeys, content)

  return {
    ...raw,
    id: baseId,
    keys,
    secondaryKeys,
    content,
    enabled,
    constant,
    selective,
    selectiveLogic,
    caseSensitive,
    matchWholeWords,
    useRegex,
    order,
    weight,
    position,
    depth,
    role,
    scanDepth,
    excludeRecursion,
    preventRecursion,
    delayUntilRecursion,
    extensions: isObject(raw.extensions) ? { ...raw.extensions } : {},
  }
}

function resolveBookSource(raw) {
  if (Array.isArray(raw)) return { book: {}, rawEntries: raw }
  if (!isObject(raw)) return { book: {}, rawEntries: [] }
  let book = raw
  if (!Object.prototype.hasOwnProperty.call(raw, 'entries')) {
    // 便利：直接把完整角色卡 / 包装对象传进来时，自动取出内嵌 character_book。
    if (isObject(raw.character_book) && Object.prototype.hasOwnProperty.call(raw.character_book, 'entries')) {
      book = raw.character_book
    } else if (
      isObject(raw.data) &&
      isObject(raw.data.character_book) &&
      Object.prototype.hasOwnProperty.call(raw.data.character_book, 'entries')
    ) {
      book = raw.data.character_book
    }
  }
  const er = book.entries
  let list = []
  if (Array.isArray(er)) list = er
  else if (isObject(er)) list = Object.values(er)
  return { book, rawEntries: list.filter(isObject) }
}

/**
 * 把任意支持的世界书输入规范化为统一形状。纯函数、幂等、不修改输入。
 * @param {unknown} raw
 * @returns {{ name: string, description: string, entries: object[] } & Record<string, any>}
 */
export function normalizeWorldbook(raw) {
  const { book, rawEntries } = resolveBookSource(raw)
  const used = new Set()
  const entries = []
  for (const rawEntry of rawEntries) {
    const entry = normalizeEntry(rawEntry)
    let id = entry.id
    if (used.has(id)) {
      let n = 2
      while (used.has(id + '#' + n)) n += 1
      id = id + '#' + n
    }
    used.add(id)
    entry.id = id
    entries.push(entry)
  }
  return {
    ...book,
    name: typeof book.name === 'string' ? book.name : '',
    description: typeof book.description === 'string' ? book.description : '',
    entries,
  }
}

/* ────────────────────────── 匹配器 ────────────────────────── */

function makePlainMatcher(key, caseSensitive, matchWholeWords) {
  const fold = !caseSensitive
  const whole = matchWholeWords && LATIN_WORD_KEY_RE.test(key)
  if (!whole) {
    const needle = fold ? key.toLowerCase() : key
    return {
      kind: 'plain',
      key,
      test(text) {
        const hay = fold ? text.toLowerCase() : text
        return hay.indexOf(needle) !== -1
      },
    }
  }
  const needle = fold ? key.toLowerCase() : key
  return {
    kind: 'plain',
    key,
    test(text) {
      const hay = fold ? text.toLowerCase() : text
      let from = 0
      for (;;) {
        const idx = hay.indexOf(needle, from)
        if (idx === -1) return false
        const before = idx > 0 ? hay[idx - 1] : ''
        const afterIdx = idx + needle.length
        const after = afterIdx < hay.length ? hay[afterIdx] : ''
        const beforeOk = before === '' || !LATIN_WORD_CHAR_RE.test(before)
        const afterOk = after === '' || !LATIN_WORD_CHAR_RE.test(after)
        if (beforeOk && afterOk) return true
        from = idx + 1
      }
    },
  }
}

function compileRegexKey(key, caseSensitive) {
  let pattern = key
  let flags = caseSensitive ? '' : 'i'
  const m = /^\/([\s\S]+)\/([A-Za-z]*)$/.exec(key)
  if (m) {
    pattern = m[1]
    flags = m[2] // 显式分隔符形式：flags 自己决定大小写，不再叠加 caseSensitive
  }
  flags = flags.replace(/[gy]/g, '') // 无状态 test：剥掉会维护 lastIndex 的标志
  return new RegExp(pattern, flags)
}

function makeRegexMatcher(key, caseSensitive) {
  const re = compileRegexKey(key, caseSensitive)
  return {
    kind: 'regex',
    key,
    test(text) {
      const hay = text.length > REGEX_TEST_TEXT_LIMIT ? text.slice(0, REGEX_TEST_TEXT_LIMIT) : text
      return re.test(hay)
    },
  }
}

function compileMatchers(entry) {
  const fields = [{ field: 'keys', keys: entry.keys, target: 'primary' }]
  const gated = entry.selective === true && entry.secondaryKeys.length > 0
  if (gated) fields.push({ field: 'secondaryKeys', keys: entry.secondaryKeys, target: 'secondary' })
  const primary = []
  const secondary = []
  for (const f of fields) {
    for (const key of f.keys) {
      try {
        const m = entry.useRegex
          ? makeRegexMatcher(key, entry.caseSensitive)
          : makePlainMatcher(key, entry.caseSensitive, entry.matchWholeWords)
        if (f.target === 'primary') primary.push(m)
        else secondary.push(m)
      } catch (err) {
        return {
          error: {
            key,
            field: f.field,
            message: err && err.message ? String(err.message) : String(err),
          },
        }
      }
    }
  }
  return { primary, secondary, gated }
}

function dedupeReasons(list) {
  const seen = new Set()
  const out = []
  for (const r of list) {
    if (!seen.has(r)) {
      seen.add(r)
      out.push(r)
    }
  }
  return out
}

function evaluateEntry(state, text) {
  const entry = state.entry
  const matchers = state.matchers
  const reasons = []
  let primaryMatched = false
  for (const m of matchers.primary) {
    if (m.test(text)) {
      primaryMatched = true
      reasons.push((m.kind === 'regex' ? 'regex:' : 'keyword:') + m.key)
    }
  }
  if (!primaryMatched) return { pass: false, primaryMatched: false, reasons: [] }
  if (!matchers.gated) {
    return { pass: true, primaryMatched: true, reasons: dedupeReasons(reasons) }
  }
  let matchedCount = 0
  const secondaryReasons = []
  for (const m of matchers.secondary) {
    if (m.test(text)) {
      matchedCount += 1
      secondaryReasons.push((m.kind === 'regex' ? 'secondaryRegex:' : 'secondary:') + m.key)
    }
  }
  const total = matchers.secondary.length
  let pass = false
  switch (entry.selectiveLogic) {
    case 'AND_ALL':
      pass = matchedCount === total
      break
    case 'NOT_ANY':
      pass = matchedCount === 0
      break
    case 'NOT_ALL':
      pass = matchedCount < total
      break
    case 'AND_ANY':
    default:
      pass = matchedCount >= 1
      break
  }
  if (!pass) {
    return { pass: false, primaryMatched: true, reasons: [], failReason: 'secondary_no_match' }
  }
  reasons.push(...secondaryReasons, 'secondaryLogic:' + entry.selectiveLogic)
  return { pass: true, primaryMatched: true, reasons: dedupeReasons(reasons) }
}

/* ────────────────────────── 激活 ────────────────────────── */

function readNonNegativeInt(value, fallback) {
  if (value === undefined || value === null) return fallback
  const n = toFiniteNumber(value)
  if (n === undefined) return fallback
  return Math.max(0, Math.floor(n))
}

function readBudget(value) {
  if (value === undefined || value === null) return DEFAULT_BUDGET
  if (value === Infinity) return Infinity
  if (typeof value !== 'number' && typeof value !== 'string') return DEFAULT_BUDGET
  const n = toFiniteNumber(value)
  if (n === undefined) return DEFAULT_BUDGET
  return Math.max(0, n)
}

function messageTexts(messages) {
  const out = []
  if (!Array.isArray(messages)) return out
  for (const m of messages) {
    if (typeof m === 'string') out.push(m)
    else if (isObject(m) && typeof m.content === 'string') out.push(m.content)
  }
  return out
}

/**
 * 按确定性规则激活世界书。纯函数：不修改 worldbookOrEntries 与 input。
 * @param {unknown} worldbookOrEntries 规范化后的世界书、原始 character_book、或条目数组
 * @param {object} [input]
 * @returns {{ active: object[], skipped: object[], usedTokens: number, budget: number, recursiveRounds: number, constantTokens: number, overBudget: boolean }}
 */
export function activateWorldbook(worldbookOrEntries, input) {
  const opts = isObject(input) ? input : {}
  const book = normalizeWorldbook(worldbookOrEntries)
  const entries = book.entries
  const budget = readBudget(opts.budget)
  const estimate = typeof opts.estimateTokens === 'function' ? opts.estimateTokens : estimateTokens

  if (opts.enabled !== undefined && !opts.enabled) {
    return {
      active: [],
      skipped: entries.map(e => ({ entryId: e.id, reason: 'book_disabled' })),
      usedTokens: 0,
      budget,
      recursiveRounds: 0,
      constantTokens: 0,
      overBudget: false,
    }
  }

  const scanDepth = readNonNegativeInt(opts.scanDepth, DEFAULT_SCAN_DEPTH)
  const maxRecursion = readNonNegativeInt(opts.maxRecursion, DEFAULT_MAX_RECURSION)
  const globalExcludeRecursion = opts.excludeRecursion === true
  const globalPreventRecursion = opts.preventRecursion === true

  const history = messageTexts(opts.messages)
  const currentInput = typeof opts.currentInput === 'string' ? opts.currentInput : ''
  const currentHasContent = currentInput.trim() !== ''

  const directTextCache = new Map()
  function directScanText(entryScanDepth) {
    const eff = entryScanDepth === null || entryScanDepth === undefined ? scanDepth : entryScanDepth
    if (directTextCache.has(eff)) return directTextCache.get(eff)
    let historySlots = eff
    if (eff > 0) historySlots = Math.max(0, eff - (currentHasContent ? 1 : 0))
    const parts = historySlots > 0 ? history.slice(-historySlots) : []
    if (currentInput !== '') parts.push(currentInput)
    const text = parts.join('\n')
    directTextCache.set(eff, text)
    return text
  }

  const states = entries.map((entry, index) => ({ entry, index, status: 'pending' }))

  const tokenCounts = new Array(entries.length)
  function getTokenCount(index) {
    if (tokenCounts[index] !== undefined) return tokenCounts[index]
    const entry = entries[index]
    let raw = estimate(entry.content)
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) raw = estimateTokens(entry.content)
    const count = raw <= 0 ? 0 : Math.ceil(raw)
    tokenCounts[index] = count
    return count
  }

  const skippedByIndex = new Map()
  const activeStates = []
  function markSkipped(state, reason, detail) {
    state.status = 'skipped'
    skippedByIndex.set(state.index, { entryId: state.entry.id, reason, ...(detail || {}) })
  }
  function admit(state, round, reasons, tokenCount) {
    state.status = 'active'
    state.round = round
    state.reasons = reasons
    state.tokenCount = tokenCount
    activeStates.push(state)
  }

  const effectiveExclude = entry => entry.excludeRecursion === true || globalExcludeRecursion
  const effectivePrevent = entry => entry.preventRecursion === true || globalPreventRecursion

  // ── 静态分类：disabled / empty_content / constant / missing_keys / invalid_regex ──
  const constantStates = []
  let constantTokens = 0
  for (const state of states) {
    const entry = state.entry
    if (!entry.enabled) {
      markSkipped(state, 'disabled')
      continue
    }
    if (entry.content.trim() === '') {
      markSkipped(state, 'empty_content')
      continue
    }
    if (entry.constant) {
      const tokenCount = getTokenCount(state.index)
      constantTokens += tokenCount
      admit(state, 0, ['constant'], tokenCount)
      constantStates.push(state)
      continue
    }
    if (entry.keys.length === 0) {
      markSkipped(state, 'missing_keys')
      continue
    }
    const matchers = compileMatchers(entry)
    if (matchers.error) {
      markSkipped(state, 'invalid_regex', matchers.error)
      continue
    }
    state.matchers = matchers
  }

  let remainingBudget = budget === Infinity ? Infinity : Math.max(0, budget - constantTokens)

  function allocate(candidates, round) {
    candidates.sort(
      (a, b) =>
        b.state.entry.weight - a.state.entry.weight ||
        b.state.entry.order - a.state.entry.order ||
        cmpId(a.state.entry.id, b.state.entry.id)
    )
    const newly = []
    for (const c of candidates) {
      const state = c.state
      const tokenCount = getTokenCount(state.index)
      if (tokenCount <= remainingBudget) {
        if (remainingBudget !== Infinity) remainingBudget -= tokenCount
        admit(state, round, c.reasons, tokenCount)
        newly.push(state)
      } else {
        markSkipped(state, 'budget_exceeded', {
          tokenCount,
          remainingBudget,
          round,
        })
      }
    }
    return newly
  }

  // ── round 0：直接扫描对话窗口 ──
  const directCandidates = []
  for (const state of states) {
    if (state.status !== 'pending') continue
    const entry = state.entry
    if (entry.delayUntilRecursion > 0) continue // 只能由递归激活
    const result = evaluateEntry(state, directScanText(entry.scanDepth))
    if (result.pass) {
      directCandidates.push({ state, reasons: result.reasons })
    } else if (result.failReason) {
      state.fail = { reason: result.failReason, round: 0 }
    }
  }
  const newlyDirect = allocate(directCandidates, 0)

  // ── 递归轮 ──
  let recursiveRounds = 0
  let depthLimited = false

  function contributorsOf(list) {
    return list.filter(s => !effectivePrevent(s.entry)).sort((a, b) => a.index - b.index)
  }

  function lookahead(contributors, wouldRound) {
    const text = contributors.map(s => s.entry.content).join('\n')
    for (const state of states) {
      if (state.status !== 'pending') continue
      const entry = state.entry
      const result = evaluateEntry(state, text)
      if (effectiveExclude(entry)) {
        if (result.pass) markSkipped(state, 'exclude_recursion', { round: wouldRound })
        else if (result.failReason) state.fail = { reason: result.failReason, round: wouldRound }
        continue
      }
      if (result.pass) {
        const detail = { maxRecursion, wouldActivateRound: wouldRound }
        if (entry.delayUntilRecursion > 0) detail.requiredDelay = entry.delayUntilRecursion
        markSkipped(state, 'recursion_limit', detail)
      } else if (result.failReason) {
        state.fail = { reason: result.failReason, round: wouldRound }
      }
    }
  }

  if (maxRecursion > 0 && !globalExcludeRecursion) {
    let previousNew = constantStates.concat(newlyDirect)
    for (let round = 1; round <= maxRecursion; round++) {
      const sources = contributorsOf(previousNew)
      if (sources.length === 0) break
      if (!states.some(s => s.status === 'pending')) break // 没有待定条目，无需再扫
      const text = sources.map(s => s.entry.content).join('\n')
      const sourceReasons = sources.map(s => 'recursion:' + s.entry.id)
      recursiveRounds += 1

      const candidates = []
      for (const state of states) {
        if (state.status !== 'pending') continue
        const entry = state.entry
        const delay = entry.delayUntilRecursion
        if (delay > 0 && round >= delay) state.pendingDelay = null // 已到可激活层级，不再是"等待中"
        const result = evaluateEntry(state, text)
        if (effectiveExclude(entry)) {
          if (result.pass) markSkipped(state, 'exclude_recursion', { round })
          else if (result.failReason) state.fail = { reason: result.failReason, round }
          continue
        }
        if (delay === 0 || round >= delay) state.eligibleRecursionSeen = true
        if (!result.primaryMatched) continue
        if (result.pass) {
          if (delay > round) {
            state.pendingDelay = { matchedAtRound: round, requiredDelay: delay }
            continue
          }
          candidates.push({
            state,
            reasons: dedupeReasons(result.reasons.concat(sourceReasons)),
          })
        } else if (result.failReason) {
          state.fail = { reason: result.failReason, round }
        }
      }

      const admitted = allocate(candidates, round)
      previousNew = admitted
      if (admitted.length === 0) break
      if (round === maxRecursion) {
        const nextSources = contributorsOf(admitted)
        if (nextSources.length > 0) {
          depthLimited = true
          lookahead(nextSources, round + 1)
        }
      }
    }
  }

  // ── 收尾：其余待定条目定性 ──
  for (const state of states) {
    if (state.status !== 'pending') continue
    const entry = state.entry
    if (state.fail) {
      markSkipped(state, 'secondary_no_match', { round: state.fail.round, logic: entry.selectiveLogic })
      continue
    }
    if (entry.delayUntilRecursion > 0) {
      if (state.pendingDelay) {
        if (depthLimited && entry.delayUntilRecursion > maxRecursion) {
          markSkipped(state, 'recursion_limit', {
            maxRecursion,
            requiredDelay: entry.delayUntilRecursion,
            matchedAtRound: state.pendingDelay.matchedAtRound,
          })
        } else {
          markSkipped(state, 'delay_until_recursion', {
            requiredDelay: entry.delayUntilRecursion,
            maxRecursion,
            matchedAtRound: state.pendingDelay.matchedAtRound,
          })
        }
      } else if (!state.eligibleRecursionSeen) {
        markSkipped(state, 'delay_until_recursion', {
          requiredDelay: entry.delayUntilRecursion,
          maxRecursion,
        })
      } else {
        markSkipped(state, 'no_match')
      }
      continue
    }
    markSkipped(state, 'no_match')
  }

  // ── 输出：active 按最终拼接顺序，skipped 按条目输入顺序 ──
  function compareActive(a, b) {
    const ea = a.entry
    const eb = b.entry
    const pa = POSITION_RANK[ea.position]
    const pb = POSITION_RANK[eb.position]
    if (pa !== pb) return pa - pb
    if (pa === POSITION_RANK.at_depth && ea.depth !== eb.depth) return eb.depth - ea.depth
    if (ea.order !== eb.order) return ea.order - eb.order
    return cmpId(ea.id, eb.id)
  }

  const active = activeStates.slice().sort(compareActive).map(s => ({
    entryId: s.entry.id,
    content: s.entry.content,
    order: s.entry.order,
    position: s.entry.position,
    depth: s.entry.depth,
    role: s.entry.role,
    weight: s.entry.weight,
    tokenCount: s.tokenCount,
    reasons: s.reasons,
    round: s.round,
  }))

  const skipped = []
  for (const state of states) {
    const item = skippedByIndex.get(state.index)
    if (item) skipped.push(item)
  }

  const usedTokens = activeStates.reduce((sum, s) => sum + s.tokenCount, 0)

  return {
    active,
    skipped,
    usedTokens,
    budget,
    recursiveRounds,
    constantTokens,
    overBudget: usedTokens > budget,
  }
}
