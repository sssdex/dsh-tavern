/**
 * @local/dsh-tavern —— Host 入口（统一酒馆插件）。
 *
 * 一份 Host 进程能力：
 *   · 角色卡数据与 AI 编辑接口：/api/tavern/*
 *   · 角色卡图路由：/dsh-tavern-scene/<卡 id>（沿用原场景插件的相对地址）
 *   · 酒馆预设门禁：设置页关掉「预设」后拒绝新建 tavern-play / tavern-prep 会话
 *   · 模型接力：按设置页「模型接力」开关动态启用
 *
 * 预设声明在 cordis.patch.yml；回话排版与场景背景的 DOM 逻辑在 lib/client.js。
 * 这里只注入 connection 与 llm；webServer / sessionController 用可选注入，
 * 拿不到就不注册对应能力，不让整个插件失活。
 */
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync, copyFileSync } from 'node:fs'
import { readFile as readFileBytes } from 'node:fs/promises'
import { dirname, join, resolve, basename, isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { randomBytes, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import * as cards from './lib/cards.mjs'
import * as portrait from './lib/portrait.mjs'
import * as rewind from './lib/rewind.mjs'
import { applyHandoff, DEFAULT_HANDOFF_ROUTES } from './lib/handoff.mjs'
import { BUILTIN_ADULT_PRESET_ID, getBuiltinOpeningPreset } from './lib/presets.mjs'

export const name = 'dsh-tavern'
export const inject = ['connection', 'llm']

const ROUTE_PREFIX = '/api/tavern'
const ART_ROUTE = '/dsh-tavern-scene'
const ORIGINAL = Symbol.for('cordis.original')
const TAVERN_PRESETS = new Set(['tavern-play', 'tavern-prep', 'tavern-adult'])
const FEATURE_KEYS = ['presets', 'render', 'scene', 'modelHandoff']
const ENTRY_KEYS = ['leftNav', 'footer', 'guide']
const HANDOFF_EFFORTS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const STATE_VERSION = 2
const MAX_CONVERSATIONS_PER_CARD = 200
export const OPENING_PRESET_ID = BUILTIN_ADULT_PRESET_ID
export const OPENING_PRESET_SOURCE_ID = 'builtin'

function cloneHandoffDefaults() {
  return {
    opening: { ...DEFAULT_HANDOFF_ROUTES.opening },
    continuation: { ...DEFAULT_HANDOFF_ROUTES.continuation },
    effort: DEFAULT_HANDOFF_ROUTES.effort,
  }
}

export function defaultState() {
  return {
    version: STATE_VERSION,
    features: { presets: true, render: true, scene: true, modelHandoff: false },
    entries: { leftNav: true, footer: true, guide: true },
    workspacePath: 'E:\\酒馆',
    openings: {},
    conversations: {},
    handoff: cloneHandoffDefaults(),
    ai: { provider: '', model: '' },
  }
}

function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }

/** 返回随插件自带的开场写作预设，不读取任何外部插件。 */
export function findOpeningPreset() {
  return getBuiltinOpeningPreset()
}

function sanitizeState(raw) {
  const base = defaultState()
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
      if (cards.CARD_DIR_RE.test(id) && Number.isInteger(index) && index >= 0 && index <= 500) openings[id] = index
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
  const isLegacyHandoff = (!Number.isInteger(raw.version) || raw.version < STATE_VERSION)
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
      if (!cards.CARD_DIR_RE.test(cardId) || !Array.isArray(list)) continue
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
  }
}

function normalizePathKey(input) {
  return String(input ?? '').replace(/\//g, '\\').replace(/\\+$/g, '').toLowerCase()
}

function json(status, value) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

async function readJson(request) {
  try {
    const value = await request.json()
    return isObject(value) ? value : {}
  } catch { return {} }
}

function fail(status, code, message) {
  return json(status, { ok: false, error: { code, message } })
}

function errorResponse(error) {
  const status = Number.isInteger(error?.status) ? error.status : 500
  const code = typeof error?.code === 'string' ? error.code : 'tavern/internal-error'
  const message = String(error?.message ?? error)
  return fail(status, code, message)
}

function overrideMethod(service, method, wrap) {
  const target = service?.[ORIGINAL] ?? service
  if (target === null || typeof target !== 'object') throw new TypeError('service is unavailable')
  let found
  for (let proto = target; proto !== null && found === undefined; proto = Object.getPrototypeOf(proto)) {
    found = Reflect.getOwnPropertyDescriptor(proto, method)
  }
  if (found === undefined || typeof found.value !== 'function') throw new TypeError('service has no callable ' + method + '()')
  const own = Reflect.getOwnPropertyDescriptor(target, method)
  const installed = wrap(found.value)
  Object.defineProperty(target, method, {
    value: installed,
    writable: true,
    configurable: true,
    enumerable: own?.enumerable ?? found?.enumerable ?? false,
  })
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (target[method] !== installed) return
    if (own !== undefined) Object.defineProperty(target, method, own)
    else delete target[method]
  }
}

function normalizeSelection(value) {
  if (!isObject(value)) return undefined
  if (typeof value.provider !== 'string' || value.provider === '' || typeof value.model !== 'string' || value.model === '') return undefined
  return {
    provider: value.provider,
    model: value.model,
    ...(typeof value.reasoningEffort === 'string' && value.reasoningEffort !== '' ? { reasoningEffort: value.reasoningEffort } : {}),
  }
}

export function apply(ctx, config = {}) {
  const stateDir = dirname(resolve(config.stateFile || join(cards.dshHome(), 'tavern-plugin', 'state.json')))
  const stateFile = resolve(config.stateFile || join(stateDir, 'state.json'))
  const backupsRoot = resolve(config.backupsRoot || join(stateDir, 'backups'))
  const incomingDir = resolve(config.incomingDir || join(stateDir, 'incoming'))
  const cardsRoot = resolve(config.cardsRoot || process.env.DSH_TAVERN_CARDS_ROOT || cards.defaultCardsRoot())
  const imageRoots = Array.isArray(config.imageRoots) && config.imageRoots.length > 0
    ? config.imageRoots.map(r => resolve(String(r)))
    : cards.defaultImageRoots(cardsRoot)

  const log = (level, message) => {
    try { ctx.logger('dsh-tavern')[level](message) } catch { /* 日志不可用不影响主流程 */ }
  }
  const warn = (message) => log('warn', message)

  // 供内置预设用稳定、与安装路径无关的位置找到解析器与实际卡目录。
  // stateDir 是 Host 此刻真正使用的 DSH 数据目录；再镜像一份到用户主目录的
  // ~/.dsh，因为预设里运行代码的子进程未必继承 DSH_HOME。两份缺一不可。
  const parserSource = fileURLToPath(new URL('./lib/parse-card.cjs', import.meta.url))
  const bridgeDirs = [stateDir]
  if (!config.stateFile) {
    const userBridgeDir = join(homedir(), '.dsh', 'tavern-plugin')
    if (resolve(userBridgeDir) !== resolve(stateDir)) bridgeDirs.push(userBridgeDir)
  }
  for (const dir of bridgeDirs) {
    try {
      mkdirSync(dir, { recursive: true })
      copyFileSync(parserSource, join(dir, 'parse-card.cjs'))
      writeFileSync(join(dir, 'cards-root.txt'), cardsRoot + '\n', 'utf8')
    } catch (error) {
      warn('写入便携解析器/卡目录指针失败（' + dir + '）：' + String(error?.message ?? error))
    }
  }

  function readState() {
    try { return sanitizeState(JSON.parse(readFileSync(stateFile, 'utf8'))) } catch { return defaultState() }
  }

  function writeState(next) {
    const clean = sanitizeState(next)
    mkdirSync(dirname(stateFile), { recursive: true })
    try { if (existsSync(stateFile)) copyFileSync(stateFile, stateFile + '.bak') } catch { /* 备份失败不拦保存 */ }
    const tmp = stateFile + '.' + process.pid + '.' + Date.now() + '.tmp'
    writeFileSync(tmp, JSON.stringify(clean, null, 2) + '\n', 'utf8')
    renameSync(tmp, stateFile)
    return clean
  }

  // 年龄处理若把标题里的幼态词换掉，目录 id 会变化；开场选择与对话记录跟着迁移。
  function migrateCardIds(pairs) {
    if (!Array.isArray(pairs) || pairs.length === 0) return
    const next = readState()
    let touched = false
    for (const pair of pairs) {
      const from = pair && typeof pair.from === 'string' ? pair.from : ''
      const to = pair && typeof pair.to === 'string' ? pair.to : ''
      if (from === '' || to === '' || from === to || !cards.CARD_DIR_RE.test(from) || !cards.CARD_DIR_RE.test(to)) continue
      if (Object.hasOwn(next.openings, from)) {
        if (!Object.hasOwn(next.openings, to)) next.openings[to] = next.openings[from]
        delete next.openings[from]
        touched = true
      }
      if (Object.hasOwn(next.conversations, from)) {
        if (!Object.hasOwn(next.conversations, to)) next.conversations[to] = next.conversations[from]
        delete next.conversations[from]
        touched = true
      }
    }
    if (touched) writeState(next)
  }

  // ── 工作区 → 预设：读工作区注册表 + workspace-agent-preset 的指派文件 ────────
  function readRegistryWorkspaces() {
    try {
      const registry = ctx.get('workspaceRegistry')
      if (registry && typeof registry.list === 'function') {
        const list = registry.list()
        if (Array.isArray(list)) return list
      }
    } catch { /* 回退读 storages/workspace.json */ }
    try {
      const disk = JSON.parse(readFileSync(join(cards.dshHome(), 'storages', 'workspace.json'), 'utf8'))
      const table = disk?.tables?.workspaces
      if (isObject(table)) {
        return Object.entries(table).map(([id, row]) => ({ id, path: row?.path, title: row?.title }))
      }
    } catch {}
    return []
  }

  function readAssignments() {
    try {
      const disk = JSON.parse(readFileSync(join(cards.dshHome(), 'workspace-agent-preset', 'assignments.json'), 'utf8'))
      return isObject(disk?.assignments) ? disk.assignments : {}
    } catch { return {} }
  }

  async function resolveWorkspace(settings) {
    const want = normalizePathKey(settings.workspacePath)
    const list = readRegistryWorkspaces()
    const row = list.find(item => normalizePathKey(item?.path) === want)
    let presetId = 'tavern-play'
    let presetAssigned = false
    const assignments = readAssignments()
    for (const [key, value] of Object.entries(assignments)) {
      if (normalizePathKey(key) !== want) continue
      if (typeof value?.presetId === 'string' && value.presetId !== '') {
        presetId = value.presetId
        presetAssigned = true
      }
      break
    }
    let presetRow = null
    try {
      const registry = ctx.get('agentPresets')
      if (registry && typeof registry.list === 'function') {
        const rows = await registry.list()
        presetRow = rows.find(r => r?.id === presetId) ?? null
      }
    } catch (error) { warn('读取预设目录失败：' + String(error?.message ?? error)) }
    return {
      path: settings.workspacePath,
      workspaceId: typeof row?.id === 'string' ? row.id : (typeof row?.workspaceId === 'string' ? row.workspaceId : null),
      title: typeof row?.title === 'string' ? row.title : basename(settings.workspacePath),
      known: row !== undefined,
      presetId,
      presetAssigned,
      presetName: typeof presetRow?.name === 'string' && presetRow.name !== '' ? presetRow.name : presetId,
      presetAvailable: presetRow !== null && !presetRow.broken,
      presetBroken: typeof presetRow?.broken === 'string' ? presetRow.broken : null,
    }
  }

  async function modelCatalog() {
    let raw
    try {
      const modelController = ctx.get('modelController')
      if (modelController && typeof modelController.catalog === 'function') raw = await modelController.catalog()
      else {
        const sc = ctx.get('sessionController')
        if (sc && typeof sc.modelCatalog === 'function') raw = await sc.modelCatalog()
      }
    } catch (error) { return { default: null, groups: [], failures: [{ id: 'catalog', message: String(error?.message ?? error) }] } }
    const groups = Array.isArray(raw?.groups) ? raw.groups.map(group => ({
      id: String(group?.id ?? ''),
      name: typeof group?.name === 'string' && group.name !== '' ? group.name : String(group?.id ?? ''),
      models: Array.isArray(group?.models) ? group.models.map(model => ({
        id: String(model?.id ?? ''),
        name: typeof model?.name === 'string' && model.name !== '' ? model.name : String(model?.id ?? ''),
      })).filter(model => model.id !== '') : [],
    })).filter(group => group.id !== '') : []
    return {
      default: normalizeSelection(raw?.default) ?? null,
      groups,
      failures: Array.isArray(raw?.failures) ? raw.failures.map(f => ({ id: String(f?.id ?? ''), message: String(f?.message ?? '') })) : [],
    }
  }

  async function resolveAiModel(settings) {
    let provider = settings.ai.provider
    let model = settings.ai.model
    const catalog = await modelCatalog()
    const inCatalog = (p, m) => catalog.groups.some(g => g.id === p && g.models.some(x => x.id === m))
    if (provider !== '' && model !== '' && (inCatalog(provider, model) || catalog.groups.length === 0)) return { provider, model }
    if (catalog.default !== null && catalog.default !== undefined) return catalog.default
    for (const group of catalog.groups) {
      if (group.models.length > 0) return { provider: group.id, model: group.models[0].id }
    }
    if (provider !== '' && model !== '') return { provider, model }
    return null
  }

  function openingPresetInfo() {
    const preset = findOpeningPreset(ctx.get('loader'))
    return {
      id: preset.id,
      sourceId: preset.sourceId,
      available: preset.available,
      reason: preset.available ? '' : preset.reason,
    }
  }

  async function resolveRequestedAiModel(settings, providerInput, modelInput) {
    const provider = typeof providerInput === 'string' ? providerInput.trim() : ''
    const model = typeof modelInput === 'string' ? modelInput.trim() : ''
    if (provider === '' && model === '') return resolveAiModel(settings)
    if (provider === '' || model === '') throw new cards.CardError(400, 'tavern/bad-ai-model', '请同时选择模型提供商和模型')
    const catalog = await modelCatalog()
    if (catalog.groups.length > 0 && !catalog.groups.some(group => group.id === provider && group.models.some(item => item.id === model))) {
      throw new cards.CardError(400, 'tavern/bad-ai-model', '所选模型不在当前模型目录中：' + provider + '/' + model)
    }
    return { provider, model }
  }

  async function streamOpeningText(selection, prompt) {
    const llm = ctx.get('llm')
    if (!llm || typeof llm.stream !== 'function') throw new cards.CardError(503, 'tavern/no-llm', 'Host 没有可用的模型服务')
    let text = ''
    let finish
    try {
      const stream = llm.stream({
        provider: selection.provider,
        model: selection.model,
        system: prompt.system,
        messages: prompt.messages,
        maxTokens: 8192,
        temperature: 0.9,
      })
      for await (const chunk of stream) {
        if (chunk?.type === 'text-delta') text += typeof chunk.text === 'string' ? chunk.text : ''
        else if (chunk?.type === 'finish') {
          finish = chunk.reason
          if (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted') {
            const failure = chunk.reason.failure ?? {}
            throw new cards.CardError(502, 'tavern/ai-failed', 'AI 调用失败（' + String(failure.code ?? chunk.reason.kind) + '）：' + String(failure.message ?? '未知错误'))
          }
        }
      }
    } catch (error) {
      if (error instanceof cards.CardError) throw error
      throw new cards.CardError(502, 'tavern/ai-failed', 'AI 调用失败：' + String(error?.message ?? error))
    }
    if (finish?.kind === 'max-tokens') throw new cards.CardError(502, 'tavern/opening-truncated', 'AI 输出达到长度上限，开场白被截断，未返回。请换输出上限更大的模型或把要求写短一些。')
    if (finish === undefined) throw new cards.CardError(502, 'tavern/ai-no-finish', 'AI 流没有正常结束，开场稿不可信，已丢弃。')
    const cleaned = cards.cleanAiOpeningText(text)
    if (cleaned.length < 10) throw new cards.CardError(502, 'tavern/ai-bad-opening', 'AI 返回的开场白太短或为空，已丢弃。可以重试或换个模型。')
    if (cleaned.length > cards.MAX_AI_OPENING_CHARS) throw new cards.CardError(502, 'tavern/opening-too-large', 'AI 返回的开场白超过 ' + cards.MAX_AI_OPENING_CHARS + ' 字符上限，已丢弃。')
    return cleaned
  }

  async function readSessionEventsForRewind(sessionId) {
    const controller = ctx.get('sessionController')
    if (!controller || typeof controller.events !== 'function') {
      throw new cards.CardError(503, 'tavern/session-reader-unavailable', 'Host 没有可用的会话历史读取服务')
    }
    const collected = []
    let beforeSeq
    for (let pageNo = 0; pageNo < 20; pageNo += 1) {
      const request = { address: { kind: 'session', sessionId }, maxMessages: 2000 }
      if (beforeSeq !== undefined) request.beforeSeq = beforeSeq
      let page
      try {
        page = await controller.events(request, new AbortController().signal)
      } catch (error) {
        if (error?.code === 'session/not-found' || error?.code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
          throw new cards.CardError(404, 'tavern/session-not-found', '找不到这条会话：' + sessionId)
        }
        throw new cards.CardError(502, 'tavern/session-checkpoints-failed', '读取会话历史失败：' + String(error?.message ?? error))
      }
      const events = Array.isArray(page?.records) ? page.records.map(record => record?.event).filter(event => event && typeof event === 'object') : []
      if (events.length === 0) break
      collected.unshift(...events)
      if (page.hasMore !== true) break
      const firstSeq = events[0]?.seq
      if (!Number.isInteger(firstSeq) || firstSeq <= 0) break
      beforeSeq = firstSeq
    }
    return collected
  }

  async function statePayload() {
    const settings = readState()
    const [workspace, cardList, sanitizeHistory] = await Promise.all([
      resolveWorkspace(settings),
      cards.listCards(cardsRoot, imageRoots, settings),
      cards.getSanitizeHistory(backupsRoot),
    ])
    return {
      ok: true,
      features: settings.features,
      entries: settings.entries,
      workspace,
      handoff: settings.handoff,
      conversations: settings.conversations,
      ai: settings.ai,
      cards: cardList,
      sanitizeHistory,
      cardsRoot,
      stateFile,
      backupsRoot,
      limits: { aiCardChars: cards.MAX_AI_CARD_CHARS, importBytes: cards.MAX_IMPORT_BYTES, archiveBytes: cards.MAX_ARCHIVE_BYTES },
    }
  }

  // ── 路由 ───────────────────────────────────────────────────────────────
  function register(path, methods, handler) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: ROUTE_PREFIX + path,
      methods,
      requestBody: 'buffered',
      fetch: async (request) => {
        try { return await handler(request) } catch (error) { return errorResponse(error) }
      },
    }), 'dsh-tavern: route ' + path)
  }

  register('/state', ['GET'], async () => json(200, await statePayload()))

  register('/models', ['GET'], async () => {
    const settings = readState()
    return json(200, {
      ok: true,
      models: await modelCatalog(),
      ai: settings.ai,
      handoff: settings.handoff,
      effective: await resolveAiModel(settings),
      openingPreset: openingPresetInfo(),
    })
  })

  register('/settings', ['POST'], async (request) => {
    const body = await readJson(request)
    const next = readState()
    if (isObject(body.features)) {
      for (const key of FEATURE_KEYS) {
        if (key in body.features) {
          if (typeof body.features[key] !== 'boolean') throw new cards.CardError(400, 'tavern/bad-feature', 'features.' + key + ' 必须是布尔值')
          next.features[key] = body.features[key]
        }
      }
    }
    if (isObject(body.entries)) {
      for (const key of ENTRY_KEYS) {
        if (key in body.entries) {
          if (typeof body.entries[key] !== 'boolean') throw new cards.CardError(400, 'tavern/bad-entry', 'entries.' + key + ' 必须是布尔值')
          next.entries[key] = body.entries[key]
        }
      }
      if (!ENTRY_KEYS.some(key => next.entries[key] === true)) {
        throw new cards.CardError(400, 'tavern/entries-required', '至少保留一个酒馆入口')
      }
    }
    if (isObject(body.ai)) {
      if ('provider' in body.ai) {
        if (typeof body.ai.provider !== 'string') throw new cards.CardError(400, 'tavern/bad-ai', 'ai.provider 必须是字符串')
        next.ai.provider = body.ai.provider.trim().slice(0, 120)
      }
      if ('model' in body.ai) {
        if (typeof body.ai.model !== 'string') throw new cards.CardError(400, 'tavern/bad-ai', 'ai.model 必须是字符串')
        next.ai.model = body.ai.model.trim().slice(0, 160)
      }
    }
    if (isObject(body.handoff)) {
      for (const key of ['opening', 'continuation']) {
        if (!(key in body.handoff)) continue
        const value = body.handoff[key]
        if (!isObject(value) || typeof value.provider !== 'string' || value.provider.trim() === '' || typeof value.model !== 'string' || value.model.trim() === '') {
          throw new cards.CardError(400, 'tavern/bad-handoff', 'handoff.' + key + ' 需要非空的 provider 和 model')
        }
        next.handoff[key] = { provider: value.provider.trim().slice(0, 120), model: value.model.trim().slice(0, 160) }
      }
      if ('effort' in body.handoff) {
        if (typeof body.handoff.effort !== 'string' || !HANDOFF_EFFORTS.includes(body.handoff.effort)) {
          throw new cards.CardError(400, 'tavern/bad-handoff-effort', 'handoff.effort 只能是 ' + HANDOFF_EFFORTS.join(' / '))
        }
        next.handoff.effort = body.handoff.effort
      }
    }

    if (typeof body.workspacePath === 'string') {
      const value = body.workspacePath.trim()
      if (value === '' || value.length > 400 || !isAbsolute(value)) throw new cards.CardError(400, 'tavern/bad-workspace', '酒馆工作区必须是绝对路径')
      next.workspacePath = value
    }
    writeState(next)
    log('info', '设置已更新：' + JSON.stringify(next.features) + ' entries=' + JSON.stringify(next.entries) + ' handoff=' + next.handoff.opening.provider + '/' + next.handoff.opening.model + ' → ' + next.handoff.continuation.provider + '/' + next.handoff.continuation.model + '(' + next.handoff.effort + ') AI=' + (next.ai.provider || 'auto') + '/' + (next.ai.model || 'auto'))
    return json(200, await statePayload())
  })

  register('/openings', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    const index = body.index
    const dir = cards.safeCardDir(cardsRoot, id)
    if (dir === null) throw new cards.CardError(404, 'tavern/card-not-found', '角色卡不存在或 id 不合法')
    const md = await cards.readCardContent(cardsRoot, id)
    let meta = null
    try { meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) } catch { meta = null }
    const openings = cards.parseOpenings(md, meta)
    if (!Number.isInteger(index) || index < 0 || index >= openings.length) {
      throw new cards.CardError(400, 'tavern/bad-opening', '这张卡没有这个开场（有效范围 0..' + (openings.length - 1) + '）')
    }
    const next = readState()
    if (index === 0) delete next.openings[id]
    else next.openings[id] = index
    writeState(next)
    return json(200, await statePayload())
  })

  // ── 每张卡的开场对话记录：新增 / 排序 / 移除映射 ─────────────────────────
  function requireCardDir(cardId) {
    const dir = cards.safeCardDir(cardsRoot, cardId)
    if (dir === null || !existsSync(join(dir, 'card.md'))) throw new cards.CardError(404, 'tavern/card-not-found', '角色卡不存在：' + cardId)
    return dir
  }

  register('/conversations/add', ['POST'], async (request) => {
    const body = await readJson(request)
    const cardId = typeof body.cardId === 'string' ? body.cardId : ''
    requireCardDir(cardId)
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
    if (sessionId === '' || sessionId.length > 200) throw new cards.CardError(400, 'tavern/bad-session', '会话 id 不合法')
    const opening = body.opening === undefined ? 0 : body.opening
    if (!Number.isInteger(opening) || opening < 0 || opening > 500) throw new cards.CardError(400, 'tavern/bad-opening', '开场序号不合法')
    const next = readState()
    const list = Array.isArray(next.conversations[cardId]) ? next.conversations[cardId].slice() : []
    const existing = list.find(item => item.sessionId === sessionId)
    if (existing !== undefined) {
      if (existing.opening !== opening) { existing.opening = opening; writeState(next) }
      return json(200, { ...(await statePayload()), conversation: existing, deduped: true })
    }
    if (list.length >= MAX_CONVERSATIONS_PER_CARD) throw new cards.CardError(409, 'tavern/too-many-conversations', '这张卡的开场对话已达上限 ' + MAX_CONVERSATIONS_PER_CARD + ' 个，请先在对话管理里删除不用的对话')
    const conversation = { id: 'conv-' + randomUUID(), sessionId, opening, createdAt: new Date().toISOString() }
    list.push(conversation)
    next.conversations[cardId] = list
    writeState(next)
    log('info', '记录角色卡对话：' + cardId + ' ← ' + sessionId + '（' + (opening === 0 ? '默认开场' : '备选开场 ' + opening) + '）')
    return json(200, { ...(await statePayload()), conversation })
  })

  register('/conversations/reorder', ['POST'], async (request) => {
    const body = await readJson(request)
    const cardId = typeof body.cardId === 'string' ? body.cardId : ''
    requireCardDir(cardId)
    const ids = body.ids
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new cards.CardError(400, 'tavern/bad-conversation-order', 'ids 必须是对话 id 数组')
    const next = readState()
    const list = Array.isArray(next.conversations[cardId]) ? next.conversations[cardId] : []
    const byId = new Map(list.map(item => [item.id, item]))
    if (ids.length !== list.length || new Set(ids).size !== ids.length || ids.some(id => !byId.has(id))) {
      throw new cards.CardError(400, 'tavern/bad-conversation-order', '对话顺序与当前记录不一致，请刷新后重试')
    }
    next.conversations[cardId] = ids.map(id => byId.get(id))
    writeState(next)
    log('info', '调整角色卡对话顺序：' + cardId + ' → ' + ids.length + ' 条')
    return json(200, await statePayload())
  })

  register('/conversations/delete', ['POST'], async (request) => {
    const body = await readJson(request)
    const cardId = typeof body.cardId === 'string' ? body.cardId : ''
    requireCardDir(cardId)
    const conversationId = typeof body.conversationId === 'string' ? body.conversationId : ''
    const next = readState()
    const list = Array.isArray(next.conversations[cardId]) ? next.conversations[cardId].slice() : []
    const index = list.findIndex(item => item.id === conversationId)
    if (index < 0) throw new cards.CardError(404, 'tavern/conversation-not-found', '找不到这条对话记录，可能已被删除')
    list.splice(index, 1)
    if (list.length === 0) delete next.conversations[cardId]
    else next.conversations[cardId] = list
    writeState(next)
    log('info', '从角色卡对话列表移除：' + cardId + ' → ' + conversationId)
    return json(200, { ...(await statePayload()), deleted: conversationId })
  })

  register('/card', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const id = url.searchParams.get('id') ?? ''
    const content = await cards.readCardContent(cardsRoot, id)
    return json(200, { ok: true, id, content })
  })

  register('/card/save', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    await cards.ensureVersionBaseline(cardsRoot, id)
    const result = await cards.saveCardContent(cardsRoot, backupsRoot, id, body.content)
    let version = null
    if (result.changed) {
      const made = await cards.createCardVersion(cardsRoot, id, { source: 'card-edit' })
      version = made.version
    }
    log('info', '保存 card.md：' + id + '（' + String(body.content?.length ?? 0) + ' 字符，版本=' + (version ? version.name : '无改动') + '）')
    return json(200, { ...(await statePayload()), saved: true, changed: result.changed, version })
  })

  register('/ai-edit', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    const mode = body.mode === 'supplement' ? 'supplement' : body.mode === 'modify' ? 'modify' : null
    if (mode === null) throw new cards.CardError(400, 'tavern/bad-ai-mode', 'AI 编辑模式只能是 supplement（补充）或 modify（修改）')
    const instruction = typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 2000) : ''
    if (mode === 'modify' && instruction === '') throw new cards.CardError(400, 'tavern/instruction-required', 'AI 修改需要先写下你的要求')
    const current = await cards.readCardContent(cardsRoot, id)
    if (current.length > cards.MAX_AI_CARD_CHARS) {
      throw new cards.CardError(413, 'tavern/card-too-long-for-ai', '这张卡有 ' + current.length + ' 字符，超过 AI 编辑上限 ' + cards.MAX_AI_CARD_CHARS + ' 字符；直接手改更稳妥')
    }
    const llm = ctx.get('llm')
    if (!llm || typeof llm.stream !== 'function') throw new cards.CardError(503, 'tavern/no-llm', 'Host 没有可用的模型服务')
    const selection = await resolveAiModel(readState())
    if (selection === null) throw new cards.CardError(503, 'tavern/no-ai-model', '没有可用的 AI 模型：请在「设置 → 酒馆」里选择 AI 编辑模型')
    const prompt = cards.buildAiPrompt(mode, current, instruction)
    let text = ''
    let finish
    try {
      const stream = llm.stream({
        provider: selection.provider,
        model: selection.model,
        system: prompt.system,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt.user }] }],
        maxTokens: 8192,
        temperature: mode === 'supplement' ? 0.45 : 0.25,
      })
      for await (const chunk of stream) {
        if (chunk?.type === 'text-delta') text += typeof chunk.text === 'string' ? chunk.text : ''
        else if (chunk?.type === 'finish') {
          finish = chunk.reason
          if (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted') {
            const failure = chunk.reason.failure ?? {}
            throw new cards.CardError(502, 'tavern/ai-failed', 'AI 调用失败（' + String(failure.code ?? chunk.reason.kind) + '）：' + String(failure.message ?? '未知错误'))
          }
        }
      }
    } catch (error) {
      if (error instanceof cards.CardError) throw error
      throw new cards.CardError(502, 'tavern/ai-failed', 'AI 调用失败：' + String(error?.message ?? error))
    }
    if (finish?.kind === 'max-tokens') {
      throw new cards.CardError(502, 'tavern/ai-truncated', 'AI 输出达到长度上限，修改稿被截断，未返回。请把要求拆小或换输出上限更大的模型。')
    }
    if (finish === undefined) throw new cards.CardError(502, 'tavern/ai-no-finish', 'AI 流没有正常结束，修改稿不可信，已丢弃。')
    const cleaned = cards.cleanAiCardText(text)
    if (cleaned.length < 10 || !/^#\s+\S/m.test(cleaned)) {
      throw new cards.CardError(502, 'tavern/ai-bad-output', 'AI 返回的内容不像完整的 card.md（缺少一级标题），已丢弃。可以重试或换个模型。')
    }
    if (cleaned.length > cards.MAX_CARD_CHARS) throw new cards.CardError(502, 'tavern/ai-too-large', 'AI 返回内容超过 1,000,000 字符上限，已丢弃。')
    log('info', 'AI ' + mode + ' 完成：' + id + ' → ' + selection.provider + '/' + selection.model + '（' + cleaned.length + ' 字符）')
    return json(200, { ok: true, text: cleaned, model: selection, mode, chars: cleaned.length })
  })

  register('/opening/generate', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    const instruction = typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 4000) : ''
    if (instruction === '') throw new cards.CardError(400, 'tavern/opening-instruction-required', '请先写下新开场的要求')
    const current = await cards.readCardContent(cardsRoot, id)
    if (current.length > cards.MAX_AI_CARD_CHARS) {
      throw new cards.CardError(413, 'tavern/card-too-long-for-ai', '这张卡有 ' + current.length + ' 字符，超过 AI 编辑上限 ' + cards.MAX_AI_CARD_CHARS + ' 字符；直接手改更稳妥')
    }
    const selection = await resolveRequestedAiModel(readState(), body.provider, body.model)
    if (selection === null) throw new cards.CardError(503, 'tavern/no-ai-model', '没有可用的 AI 模型：请在「设置 → 酒馆」里选择 AI 编辑模型，或在生成窗口里选一个模型')
    const preset = findOpeningPreset(ctx.get('loader'))
    if (!preset.available) throw new cards.CardError(503, 'tavern/opening-preset-missing', '找不到 omni-nsfw 预设：请确认 DSH 已加载 dsh-omnipurge，并且配置里有 id 为 nsfw 的预设')
    const prompt = cards.buildOpeningPrompt(current, instruction, preset)
    const cleaned = await streamOpeningText(selection, prompt)
    log('info', 'AI 生成新开场：' + id + ' → ' + selection.provider + '/' + selection.model + '，预设=' + preset.id + '（' + cleaned.length + ' 字符）')
    return json(200, { ok: true, text: cleaned, model: selection, preset: { id: preset.id, sourceId: preset.sourceId }, chars: cleaned.length })
  })

  register('/opening/save', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    const text = typeof body.text === 'string' ? body.text : ''
    const result = await cards.saveNewOpening(cardsRoot, backupsRoot, id, text)
    const next = readState()
    if (result.index === 0) delete next.openings[id]
    else next.openings[id] = result.index
    writeState(next)
    log('info', '保存 AI 新开场：' + id + ' → 备选开场 ' + result.index + '，写入 ' + result.file + '，版本=' + (result.version ? result.version.name : '无改动'))
    return json(200, { ...(await statePayload()), saved: true, opening: result, version: result.version })
  })

  register('/import', ['POST'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const filename = url.searchParams.get('filename') ?? ''
    let buffer
    try { buffer = Buffer.from(await request.arrayBuffer()) } catch { buffer = Buffer.alloc(0) }
    const isZip = /\.zip$/i.test(filename) || (buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50)
    if (isZip) {
      if (buffer.length > cards.MAX_ARCHIVE_BYTES) throw new cards.CardError(413, 'tavern/import-too-large', '压缩包不能超过 128 MB')
      const archive = await cards.importArchive(buffer, { cardsRoot, incomingDir })
      log('info', '从压缩包导入角色卡：' + filename + ' → ' + archive.imported.length + ' 张成功，' + archive.errors.length + ' 个失败，跳过 ' + archive.skipped)
      return json(200, { ...(await statePayload()), imported: archive.imported, archive: { entries: archive.entries, skipped: archive.skipped, errors: archive.errors } })
    }
    if (buffer.length > cards.MAX_IMPORT_BYTES) throw new cards.CardError(413, 'tavern/import-too-large', '单个角色卡文件不能超过 32 MB')
    const imported = await cards.importCard({ buffer, filename, cardsRoot, incomingDir })
    log('info', '导入角色卡：' + filename + ' → ' + imported.id)
    return json(200, { ...(await statePayload()), imported })
  })

  register('/export', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const id = url.searchParams.get('id') ?? ''
    const result = await cards.buildExport(cardsRoot, imageRoots, id)
    const fallback = 'character-card' + (result.filename.match(/\.[A-Za-z0-9]+$/) ?? [''])[0]
    return new Response(result.buffer, {
      status: 200,
      headers: {
        'content-type': result.contentType,
        'content-length': String(result.buffer.byteLength),
        'content-disposition': 'attachment; filename="' + fallback + '"; filename*=UTF-8\'\'' + encodeURIComponent(result.filename),
        'cache-control': 'no-store',
        'x-tavern-export-kind': result.kind,
        'x-tavern-export-name': encodeURIComponent(result.filename),
      },
    })
  })

  register('/export-all', ['GET'], async () => {
    const result = await cards.buildExportAll(cardsRoot, imageRoots)
    log('info', '一键导出全部角色卡：' + result.count + ' 张 → ' + result.filename + '（' + result.buffer.byteLength + ' 字节）')
    return new Response(result.buffer, {
      status: 200,
      headers: {
        'content-type': 'application/zip',
        'content-length': String(result.buffer.byteLength),
        'content-disposition': 'attachment; filename="' + result.filename + '"; filename*=UTF-8\'\'' + encodeURIComponent(result.filename),
        'cache-control': 'no-store',
        'x-tavern-export-kind': 'all',
        'x-tavern-export-name': encodeURIComponent(result.filename),
        'x-tavern-export-count': String(result.count),
      },
    })
  })

  register('/delete', ['POST'], async (request) => {
    const body = await readJson(request)
    const result = await cards.deleteCards(cardsRoot, join(stateDir, 'deleted'), body.ids)
    const next = readState()
    let touched = false
    for (const id of result.deleted) {
      if (Object.hasOwn(next.openings, id)) { delete next.openings[id]; touched = true }
      if (Object.hasOwn(next.conversations, id)) { delete next.conversations[id]; touched = true }
    }
    if (touched) writeState(next)
    log('info', '批量删除角色卡：' + result.deleted.length + ' 张 → 回收目录 ' + result.trashDir)
    return json(200, { ...(await statePayload()), deleted: result.deleted, trashDir: result.trashDir })
  })

  async function saveCardFilesWithVersion(id, files, source) {
    await cards.ensureVersionBaseline(cardsRoot, id)
    const results = []
    let changed = false
    let failure = null
    for (const item of files) {
      try {
        const saved = await cards.saveCardFile(cardsRoot, backupsRoot, id, item && item.name, item && item.content)
        results.push(saved)
        if (saved.changed) changed = true
      } catch (error) {
        failure = error
        break
      }
    }
    let version = null
    if (changed) {
      const made = await cards.createCardVersion(cardsRoot, id, { source: source || 'data-edit' })
      version = made.version
    }
    if (failure) throw failure
    return { results, changed, version }
  }

  // ── 整张角色卡编辑：全部文本组成 + 照片（AI 生成） ─────────────────────
  register('/card/bundle', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const id = url.searchParams.get('id') ?? ''
    const bundle = await cards.readCardBundle(cardsRoot, id)
    return json(200, { ok: true, ...bundle })
  })

  register('/card/file/save', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    const saved = await saveCardFilesWithVersion(id, [{ name: body.name, content: body.content }], 'data-edit')
    const result = saved.results[0] || { name: body.name, changed: false }
    log('info', '保存角色卡组成部分：' + id + ' / ' + result.name + '（changed=' + result.changed + '，版本=' + (saved.version ? saved.version.name : '无改动') + '）')
    return json(200, { ...(await statePayload()), saved: true, file: result.name, changed: result.changed, version: saved.version })
  })

  register('/card/files/save', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    if (!Array.isArray(body.files) || body.files.length === 0) throw new cards.CardError(400, 'tavern/bad-files', 'files 必须是非空数组')
    const saved = await saveCardFilesWithVersion(id, body.files, 'data-edit')
    log('info', '批量保存角色卡资料：' + id + ' / ' + saved.results.map(item => item.name).join(',') + '（版本=' + (saved.version ? saved.version.name : '无改动') + '）')
    return json(200, { ...(await statePayload()), saved: true, files: saved.results, changed: saved.changed, version: saved.version })
  })

  register('/session/checkpoints', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const sessionId = (url.searchParams.get('id') ?? url.searchParams.get('sessionId') ?? '').trim()
    if (sessionId === '' || sessionId.length > 200 || /[\s\u0000-\u001f]/.test(sessionId)) {
      throw new cards.CardError(400, 'tavern/bad-session', '会话 id 不合法')
    }
    const events = await readSessionEventsForRewind(sessionId)
    const data = rewind.buildSessionCheckpoints(events)
    return json(200, { ok: true, sessionId, ...data })
  })

  register('/session/send', ['POST'], async (request) => {
    const body = await readJson(request)
    const sessionId = typeof body.id === 'string' ? body.id.trim() : ''
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (sessionId === '' || sessionId.length > 200) throw new cards.CardError(400, 'tavern/bad-session', '会话 id 不合法')
    if (text === '') throw new cards.CardError(400, 'tavern/empty-prompt', '回退后要发送的消息不能为空')
    if (text.length > 20000) throw new cards.CardError(413, 'tavern/prompt-too-large', '消息不能超过 20000 字符')
    const controller = ctx.get('sessionController')
    if (!controller || typeof controller.prompt !== 'function') throw new cards.CardError(503, 'tavern/session-sender-unavailable', 'Host 没有可用的会话发送服务')
    try {
      const result = await controller.prompt({ requestId: randomUUID(), sessionId, mode: 'queue', content: [{ type: 'text', text }] }, new AbortController().signal)
      return json(200, { ok: true, accepted: result?.accepted === true })
    } catch (error) {
      throw new cards.CardError(502, 'tavern/session-send-failed', '发送消息失败：' + String(error?.message ?? error))
    }
  })

  register('/versions', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const id = url.searchParams.get('id') ?? ''
    return json(200, { ok: true, ...(await cards.listCardVersions(cardsRoot, id)) })
  })

  register('/version/rename', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    const versionId = typeof body.versionId === 'string' ? body.versionId : ''
    const result = await cards.renameCardVersion(cardsRoot, id, versionId, body.name)
    log('info', '重命名角色卡版本：' + id + ' / ' + versionId + ' → ' + result.renamed.name)
    return json(200, { ok: true, ...result })
  })

  register('/version/activate', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    const versionId = typeof body.versionId === 'string' ? body.versionId : ''
    const result = await cards.activateCardVersion(cardsRoot, backupsRoot, id, versionId)
    log('info', '切换角色卡当前版本：' + id + ' → ' + versionId + '（changed=' + result.changed + '）')
    return json(200, { ...(await statePayload()), version: result })
  })

  register('/version/preview', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const id = url.searchParams.get('id') ?? ''
    const versionId = url.searchParams.get('versionId') ?? ''
    return json(200, { ok: true, ...(await cards.previewCardVersion(cardsRoot, id, versionId)) })
  })

  register('/sanitize-age', ['POST'], async (request) => {
    const body = await readJson(request)
    const dryRun = body.dryRun === true
    if (body.age !== undefined && typeof body.age !== 'boolean') throw new cards.CardError(400, 'tavern/bad-sanitize-options', 'age 必须是布尔值')
    if (body.minorTerms !== undefined && typeof body.minorTerms !== 'boolean') throw new cards.CardError(400, 'tavern/bad-sanitize-options', 'minorTerms 必须是布尔值')
    const modes = { age: body.age !== false, minorTerms: body.minorTerms === true }
    if (!modes.age && !modes.minorTerms) throw new cards.CardError(400, 'tavern/sanitize-no-options', '至少勾选「年龄」或「幼态词」中的一项')
    if (body.all === true) {
      const summary = await cards.sanitizeAllCardAges(cardsRoot, backupsRoot, { ...modes, dryRun })
      if (!dryRun) {
        migrateCardIds(summary.cards.filter(item => item.renamed).map(item => ({ from: item.previousId, to: item.id })))
        log('info', '全部角色卡年龄无害化（age=' + modes.age + ', minorTerms=' + modes.minorTerms + '）：' + summary.changedCards + ' 张改动、' + summary.replacements + ' 处；跳过受保护卡 ' + summary.skippedProtected + ' 张；失败 ' + summary.errors.length + ' 张')
      }
      return json(200, { ...(await statePayload()), sanitize: summary })
    }
    const id = typeof body.id === 'string' ? body.id : ''
    const result = await cards.sanitizeCardAge(cardsRoot, backupsRoot, id, { ...modes, dryRun })
    if (!dryRun) {
      if (result.renamed) migrateCardIds([{ from: result.previousId, to: result.id }])
      log('info', '单张角色卡年龄无害化（age=' + modes.age + ', minorTerms=' + modes.minorTerms + '）：' + id + ' → ' + result.id + '（' + result.replacements + ' 处，' + result.files.length + ' 个文件，changed=' + result.changed + '）')
    }
    return json(200, { ...(await statePayload()), sanitize: result })
  })

  register('/sanitize-age/undo', ['POST'], async () => {
    const undo = await cards.rollbackLastSanitize(cardsRoot, backupsRoot)
    migrateCardIds(undo.cards.filter(item => item.renamed).map(item => ({ from: item.id, to: item.previousId })))
    log('info', '回退上次年龄/幼态词处理：' + undo.operationId + '，恢复 ' + undo.cards.length + ' 张卡、' + undo.restoredFiles + ' 个文件')
    return json(200, { ...(await statePayload()), undo })
  })

  async function resolvePortraitKey(model) {
    const envName = model.startsWith('seedream') ? 'SEEDREAM_API_KEY' : 'IMAGEGEN_API_KEY'
    if (typeof config.imagegen?.apiKey === 'string' && config.imagegen.apiKey !== '') return config.imagegen.apiKey
    if (typeof process.env[envName] === 'string' && process.env[envName] !== '') return process.env[envName]
    try {
      const provider = ctx.get('credentials')
      if (provider && typeof provider.resolve === 'function') {
        const resolved = await provider.resolve(envName)
        if (resolved && typeof resolved.value === 'string' && resolved.value !== '') return resolved.value
      }
    } catch {}
    return ''
  }

  register('/photos', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const id = url.searchParams.get('id') ?? ''
    return json(200, { ok: true, ...(await cards.listCardPhotos(cardsRoot, imageRoots, id)) })
  })

  register('/photo/generate', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    const md = await cards.readCardContent(cardsRoot, id)
    const built = portrait.buildPortraitPrompt(md, { style: typeof body.style === 'string' ? body.style : 'photo' })
    const model = typeof config.imagegen?.model === 'string' && portrait.PORTRAIT_MODELS.includes(config.imagegen.model) ? config.imagegen.model : portrait.DEFAULT_PORTRAIT_MODEL
    const apiKey = config.imagegen?.apiKey || await resolvePortraitKey(model)
    const generated = await portrait.generatePortraitImage({ prompt: built.prompt, model, size: config.imagegen?.size || portrait.DEFAULT_PORTRAIT_SIZE }, { apiKey, apiBase: config.imagegen?.apiBase, fetchImpl: config.imagegen?.fetchImpl })
    const added = await cards.addGeneratedPhoto(cardsRoot, backupsRoot, id, generated.buffer, generated.ext, { style: built.style, model, traits: built.traits })
    const photos = await cards.listCardPhotos(cardsRoot, imageRoots, id)
    log('info', 'AI 生成角色卡照片：' + id + ' → ' + added.entry.file + '（' + model + '，style=' + built.style + '）')
    return json(200, { ...(await statePayload()), photos, generated: { id: added.entry.id, file: added.entry.file, model, style: built.style, traits: built.traits, prompt: built.prompt } })
  })

  register('/photo/cover', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    const photos = await cards.setCardPhotoCover(cardsRoot, backupsRoot, imageRoots, id, typeof body.photoId === 'string' ? body.photoId : '')
    return json(200, { ...(await statePayload()), photos })
  })

  register('/photo/delete', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    const photos = await cards.deleteCardPhoto(cardsRoot, backupsRoot, imageRoots, id, typeof body.photoId === 'string' ? body.photoId : '')
    return json(200, { ...(await statePayload()), photos })
  })

  register('/photo/file', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const id = url.searchParams.get('id') ?? ''
    const photoId = url.searchParams.get('photo') ?? ''
    const file = await cards.getCardPhotoFile(cardsRoot, imageRoots, id, photoId)
    const bytes = await readFileBytes(file.path)
    return new Response(bytes, { status: 200, headers: { 'content-type': file.mime, 'content-length': String(bytes.byteLength), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
  })

  // ── 卡图路由（沿用原场景插件的相对地址） ─────────────────────────────────
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.get('webServer').register({
      kind: 'prefix',
      path: ART_ROUTE,
      async handler(req, res) {
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return }
        let pathname
        let originalOnly = false
        try { const parsedUrl = new URL(req.url ?? '/', 'http://localhost'); pathname = decodeURIComponent(parsedUrl.pathname); originalOnly = parsedUrl.searchParams.get('original') === '1' } catch { res.writeHead(400).end(); return }
        const suffix = pathname.slice(ART_ROUTE.length)
        const key = suffix.startsWith('/') ? suffix.slice(1) : ''
        if (key === '') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ plugin: name, cardsRoot, imageRoots, route: ART_ROUTE }))
          return
        }
        const image = originalOnly ? await cards.resolveOriginalImage(cardsRoot, imageRoots, key) : await cards.resolveCardImage(cardsRoot, imageRoots, key)
        if (image === null) { res.writeHead(404).end(); return }
        let bytes
        try { bytes = await readFileBytes(image.path) } catch { res.writeHead(404).end(); return }
        const ext = image.path.slice(image.path.lastIndexOf('.')).toLowerCase()
        const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif' }[ext] ?? 'application/octet-stream'
        const etag = cards.etagOf(key, bytes.byteLength)
        const headers = { 'Content-Type': mime, 'Cache-Control': 'public, max-age=604800', 'X-Content-Type-Options': 'nosniff', ETag: etag }
        const inm = req.headers['if-none-match']
        if (typeof inm === 'string' && inm.split(',').some(v => v.trim() === etag || v.trim() === '*')) { res.writeHead(304, headers).end(); return }
        res.writeHead(200, { ...headers, 'Content-Length': String(bytes.byteLength) })
        res.end(req.method === 'HEAD' ? undefined : bytes)
      },
    }), 'dsh-tavern: card art route')
  })

  // ── 预设门禁：设置页关掉「预设」后拒绝新建酒馆预设会话 ─────────────────────
  ctx.inject(['sessionController'], (scope) => {
    scope.effect(() => {
      try {
        return overrideMethod(scope.get('sessionController'), 'create', (original) => {
          return function gatedCreate(request, ...rest) {
            const preset = request?.agentPreset
            if (typeof preset === 'string' && TAVERN_PRESETS.has(preset) && readState().features.presets !== true) {
              const error = new Error('酒馆预设已在「设置 → 酒馆」中关闭；重新打开「酒馆预设与备卡」后再新建会话。')
              error.code = 'tavern/preset-disabled'
              error.status = 403
              return Promise.reject(error)
            }
            return original.call(this, request, ...rest)
          }
        })
      } catch (error) {
        warn('安装预设门禁失败：' + String(error?.message ?? error))
        return () => {}
      }
    }, 'dsh-tavern: preset create gate')
  })

  // ── 模型接力（读取同一个动态开关） ───────────────────────────────────────
  applyHandoff(ctx, config.handoff ?? {}, () => readState().features.modelHandoff === true, () => {
    const handoff = readState().handoff
    return { opening: handoff.opening, continuation: handoff.continuation, effort: handoff.effort }
  })

  log('info', '就绪：cardsRoot=' + cardsRoot + ' state=' + stateFile)
}
