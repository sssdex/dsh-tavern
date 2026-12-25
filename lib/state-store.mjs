/**
 * 酒馆设置状态（state.json）的独立持久化层：默认值、形状清洗、读写、备份与损坏恢复。
 *
 * 为什么不放在 index.js 的闭包里：状态里有用户设置、开场选择、对话映射，丢一次不是小事。
 * 这里用同步 read/write 保持 Host 既有调用语义，并把文件 I/O 与 fs 做成可注入依赖，
 * 从而能在纯 Node 测试里模拟损坏、恢复与备份失败，而不碰真实用户数据。
 *
 * 恢复与备份规则：
 *   · 主文件不存在 = 首次使用，返回默认值，不告警、不落盘。
 *   · 主文件读/解析/清洗失败：告警并尝试 .bak；备份有效则用备份（只读恢复，不立即改写主文件）。
 *   · 备份也无效才回退默认值并告警。
 *   · 写入前只有「当前主文件健康」才把它轮转为 .bak；损坏主文件绝不覆盖有效备份。
 *   · 备份复制失败只告警，不阻断主文件保存。
 */
import * as nodeFs from 'node:fs'
import { dirname } from 'node:path'
import { randomBytes } from 'node:crypto'
import { CARD_DIR_RE } from './cards.mjs'
import { DEFAULT_HANDOFF_ROUTES } from './handoff.mjs'
import { DEFAULT_CONTEXT_SETTINGS, normalizeContextSettings } from './tavern-runtime.mjs'
import { resolveWorkspacePath } from './portability.mjs'

export const STATE_VERSION = 3
export const FEATURE_KEYS = ['presets', 'render', 'scene', 'modelHandoff']
export const ENTRY_KEYS = ['leftNav', 'footer', 'guide']
export const HANDOFF_EFFORTS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
export const MAX_CONVERSATIONS_PER_CARD = 200

function cloneHandoffDefaults() {
  return {
    opening: { ...DEFAULT_HANDOFF_ROUTES.opening },
    continuation: { ...DEFAULT_HANDOFF_ROUTES.continuation },
    effort: DEFAULT_HANDOFF_ROUTES.effort,
  }
}

export function defaultState(options = {}) {
  return {
    version: STATE_VERSION,
    features: { presets: true, render: true, scene: true, modelHandoff: false },
    entries: { leftNav: true, footer: true, guide: true },
    workspacePath: resolveWorkspacePath(options.defaultWorkspacePath ?? options.workspacePath),
    openings: {},
    conversations: {},
    handoff: cloneHandoffDefaults(),
    ai: { provider: '', model: '' },
    context: { ...DEFAULT_CONTEXT_SETTINGS },
  }
}

function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }

/** 旧版 state.json → 当前形状。字段规则沿用原 index.js，不在此处加入 /settings 的业务校验。 */
export function sanitizeState(raw, options = {}) {
  const base = defaultState(options)
  if (!isObject(raw)) return base
  const features = {}
  for (const key of FEATURE_KEYS) {
    const value = isObject(raw.features) ? raw.features[key] : undefined
    features[key] = typeof value === 'boolean' ? value : base.features[key]
  }
  const entries = {}
  for (const key of ENTRY_KEYS) {
    const value = isObject(raw.entries) ? raw.entries[key] : undefined
    entries[key] = typeof value === 'boolean' ? value : base.entries[key]
  }
  const openings = {}
  if (isObject(raw.openings)) {
    for (const [id, index] of Object.entries(raw.openings)) {
      if (CARD_DIR_RE.test(id) && Number.isInteger(index) && index >= 0 && index <= 500) openings[id] = index
    }
  }
  const handoff = cloneHandoffDefaults()
  if (isObject(raw.handoff)) {
    for (const key of ['opening', 'continuation']) {
      const value = raw.handoff[key]
      if (!isObject(value)) continue
      if (typeof value.provider === 'string' && value.provider.trim() !== '') handoff[key].provider = value.provider.trim().slice(0, 120)
      if (typeof value.model === 'string' && value.model.trim() !== '') handoff[key].model = value.model.trim().slice(0, 160)
    }
    if (typeof raw.handoff.effort === 'string' && HANDOFF_EFFORTS.includes(raw.handoff.effort)) handoff.effort = raw.handoff.effort
  }
  // v1 的旧默认值仍指向已失效的 workbuddy。旧 Host 退出前会用内存快照把已保存的
  // v2 外观写回 v1；这里按内容识别那一版默认值，让新 Host 启动时自动恢复接力设置。
  // 用户主动修改过路由或已在 v2 关闭开关时一律不动。
  const isLegacyHandoff = (!Number.isInteger(raw.version) || raw.version < 2)
    && raw.features?.modelHandoff === false
    && raw.handoff?.opening?.provider === 'workbuddy' && raw.handoff?.opening?.model === 'deepseek-v4.1-flash'
    && raw.handoff?.continuation?.provider === 'workbuddy' && raw.handoff?.continuation?.model === 'kimi-k3.2-flash'
  if (isLegacyHandoff) {
    features.modelHandoff = true
    handoff.opening = { ...DEFAULT_HANDOFF_ROUTES.opening }
    handoff.continuation = { ...DEFAULT_HANDOFF_ROUTES.continuation }
    handoff.effort = DEFAULT_HANDOFF_ROUTES.effort
  }
  const conversations = {}
  if (isObject(raw.conversations)) {
    for (const [cardId, list] of Object.entries(raw.conversations)) {
      if (!CARD_DIR_RE.test(cardId) || !Array.isArray(list)) continue
      const seen = new Set()
      const clean = []
      for (const item of list) {
        if (clean.length >= MAX_CONVERSATIONS_PER_CARD) break
        if (!isObject(item) || typeof item.id !== 'string' || item.id.length < 1 || item.id.length > 80 || seen.has(item.id)) continue
        if (typeof item.sessionId !== 'string' || item.sessionId.length < 1 || item.sessionId.length > 200) continue
        if (!Number.isInteger(item.opening) || item.opening < 0 || item.opening > 500) continue
        seen.add(item.id)
        clean.push({ id: item.id, sessionId: item.sessionId, opening: item.opening, createdAt: typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt)) ? item.createdAt : new Date().toISOString() })
      }
      if (clean.length > 0) conversations[cardId] = clean
    }
  }
  return {
    version: STATE_VERSION,
    features,
    entries,
    workspacePath: typeof raw.workspacePath === 'string' && raw.workspacePath.trim() !== '' ? raw.workspacePath.trim() : base.workspacePath,
    openings,
    conversations,
    handoff,
    ai: {
      provider: typeof raw.ai?.provider === 'string' ? raw.ai.provider.trim().slice(0, 120) : '',
      model: typeof raw.ai?.model === 'string' ? raw.ai.model.trim().slice(0, 160) : '',
    },
    // v1/v2 没有 context：补缺省值；显式 false/数值选择保留，未知字段不进入结果。
    context: normalizeContextSettings(raw.context),
  }
}

function errorText(error) {
  return String(error?.message ?? error)
}

export function createStateStore({
  stateFile,
  log = () => {},
  fs = nodeFs,
  now = Date.now,
  pid = process.pid,
  randomHex = () => randomBytes(3).toString('hex'),
  sanitize,
  defaultWorkspacePath,
} = {}) {
  if (typeof stateFile !== 'string' || stateFile === '') throw new TypeError('stateFile is required')
  const backupFile = stateFile + '.bak'
  // 未注入自定义清洗时按默认工作区配置清洗；显式传入的 defaultWorkspacePath 优先于环境变量与内置默认。
  const sanitizeValue = typeof sanitize === 'function' ? sanitize : (raw) => sanitizeState(raw, { defaultWorkspacePath })
  const warn = (message) => { try { log('warn', message) } catch {} }

  /** 读一份状态文件：missing 只代表 ENOENT；解析/清洗失败都归为 invalid。 */
  function load(file) {
    let text
    try { text = fs.readFileSync(file, 'utf8') } catch (error) {
      if (error?.code === 'ENOENT') return { status: 'missing' }
      return { status: 'unreadable', reason: '读取失败：' + errorText(error) }
    }
    let raw
    try { raw = JSON.parse(text) } catch (error) {
      return { status: 'invalid', reason: 'JSON 解析失败：' + errorText(error) }
    }
    if (!isObject(raw)) return { status: 'invalid', reason: '顶层不是 JSON 对象' }
    try { return { status: 'ok', state: sanitizeValue(raw) } } catch (error) {
      return { status: 'invalid', reason: '清洗失败：' + errorText(error) }
    }
  }

  function read() {
    const main = load(stateFile)
    if (main.status === 'ok') return main.state
    // 缺文件是首次使用的正常情况：不告警、不写盘，也不拿来历不明的旧备份冒充。
    if (main.status === 'missing') return defaultState({ defaultWorkspacePath })
    warn('状态文件损坏或无法读取：' + stateFile + '（' + main.reason + '）；尝试从备份恢复')
    const backup = load(backupFile)
    if (backup.status === 'ok') {
      warn('已从备份恢复状态：' + backupFile + '（主文件 ' + stateFile + ' 暂未改写，下次保存会写回；有效备份不会被损坏主文件覆盖）')
      return backup.state
    }
    const backupIssue = backup.status === 'missing' ? '备份不存在' : backup.status === 'unreadable' ? backup.reason : '备份也已损坏（' + backup.reason + '）'
    warn('状态备份不可用，已回退默认状态：' + backupFile + '（' + backupIssue + '）；主文件：' + stateFile)
    return defaultState({ defaultWorkspacePath })
  }

  function write(next) {
    const clean = sanitizeValue(next)
    fs.mkdirSync(dirname(stateFile), { recursive: true })
    const main = load(stateFile)
    if (main.status === 'ok') {
      try { fs.copyFileSync(stateFile, backupFile) } catch (error) {
        // 备份失败不拦保存，但必须留下可见告警，不能再空 catch 吞掉。
        warn('状态备份写入失败（不阻断本次保存）：' + stateFile + ' → ' + backupFile + '：' + errorText(error))
      }
    } else if (main.status !== 'missing') {
      // 损坏主文件若复制进 .bak，会覆盖掉唯一可用的旧备份；这里只告警并跳过轮转。
      warn('当前状态主文件损坏，跳过备份轮转以保护已有备份：' + stateFile + '（' + (main.reason ?? main.status) + '）')
    }
    const tmp = stateFile + '.' + pid + '.' + now() + '.' + randomHex() + '.tmp'
    try {
      fs.writeFileSync(tmp, JSON.stringify(clean, null, 2) + '\n', 'utf8')
      fs.renameSync(tmp, stateFile)
    } catch (error) {
      try { fs.unlinkSync(tmp) } catch { /* 清理失败不掩盖原始写盘错误 */ }
      throw error
    }
    return clean
  }

  return { stateFile, backupFile, read, write }
}
