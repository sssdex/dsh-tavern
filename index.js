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
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs'
import { readFile as readFileBytes } from 'node:fs/promises'
import { dirname, join, resolve, basename, isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { randomBytes, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import * as cards from './lib/cards.mjs'
import * as portrait from './lib/portrait.mjs'
import * as rewind from './lib/rewind.mjs'
import { applyHandoff } from './lib/handoff.mjs'
import { contentText } from './lib/rewind.mjs'
import { BUILTIN_ADULT_PRESET_ID, getBuiltinOpeningPreset } from './lib/presets.mjs'
import { createTavernStore, validSessionId, defaultBinding, MAX_GUIDE_CHARS, MAX_PERSONA_TEXT_CHARS, MAX_BOUND_WORLDBOOKS } from './lib/tavern-store.mjs'
import {
  TAVERN_CONTEXT_SECTION,
  buildTavernAssembly,
  chatMessagesFromEvents,
  splitLiveInput,
  splitPreviewInput,
  normalizeContextSettings,
  isTavernRuntimePreset,
  hashText,
} from './lib/tavern-runtime.mjs'
import { normalizeWorldbook } from './lib/worldbook.mjs'
import { createMemoryStore, createBranchStore } from './lib/tavern-memory-store.mjs'
import { createStateStore, defaultState, FEATURE_KEYS, ENTRY_KEYS, HANDOFF_EFFORTS, MAX_CONVERSATIONS_PER_CARD } from './lib/state-store.mjs'
import { createSessionOpsService } from './lib/session-ops-service.mjs'
import { createKeyedMutex } from './lib/keyed-mutex.mjs'
import { resolveDshHome } from './lib/portability.mjs'
import {
  SPELL_WRITER_REPLACEMENT_NOTICE,
  SPELL_WRITER_RETIREMENT_NOTICE,
  SPELL_WRITER_SECTION,
  SPELL_WRITER_ORDER,
  spellWriterSectionText,
} from './lib/spell-writer.mjs'
import { registerTavernGoPanel } from './lib/go-panel.mjs'
import { antiWithdrawEnabled, keepReplyThroughReview } from './lib/anti-withdraw.mjs'

export const name = 'dsh-tavern'
export const inject = ['connection', 'llm']
// 兼容旧引用：状态默认值/清洗已迁到 lib/state-store.mjs，入口仍导出 defaultState。
export { defaultState }

const ROUTE_PREFIX = '/api/tavern'
const ART_ROUTE = '/dsh-tavern-scene'
const ORIGINAL = Symbol.for('cordis.original')
const TAVERN_PRESETS = new Set(['tavern-play', 'tavern-prep', 'tavern-adult'])
export const OPENING_PRESET_ID = BUILTIN_ADULT_PRESET_ID
export const OPENING_PRESET_SOURCE_ID = 'builtin'

function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }

/** 返回随插件自带的开场写作预设，不读取任何外部插件。 */
export function findOpeningPreset() {
  return getBuiltinOpeningPreset()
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

// 统一错误合同：成功一律 2xx + ok:true；失败一律非 2xx + {ok:false,error:{code,message,details?}}。
// details 只承载失败后仍对调用方有用的结构化上下文（如已创建子分支的 id），不改变 code/message 语义。
function fail(status, code, message, details) {
  return json(status, { ok: false, error: { code, message, ...(isObject(details) ? { details } : {}) } })
}

function errorResponse(error) {
  const status = Number.isInteger(error?.status) ? error.status : 500
  const code = typeof error?.code === 'string' ? error.code : 'tavern/internal-error'
  const message = String(error?.message ?? error)
  return fail(status, code, message, isObject(error?.details) ? error.details : undefined)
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
  // 可移植性：个人环境路径/名单默认值集中在 lib/portability.mjs，可通过 config 或环境变量覆盖，未提供时保持本机默认。
  const dataHome = resolve(resolveDshHome(config.dshHome))
  const stateDir = dirname(resolve(config.stateFile || join(dataHome, 'tavern-plugin', 'state.json')))
  const stateFile = resolve(config.stateFile || join(stateDir, 'state.json'))
  const backupsRoot = resolve(config.backupsRoot || join(stateDir, 'backups'))
  const incomingDir = resolve(config.incomingDir || join(stateDir, 'incoming'))
  const cardsRoot = resolve(config.cardsRoot || process.env.DSH_TAVERN_CARDS_ROOT || cards.defaultCardsRoot(dataHome))
  const imageRoots = Array.isArray(config.imageRoots) && config.imageRoots.length > 0
    ? config.imageRoots.map(r => resolve(String(r)))
    : cards.defaultImageRoots(cardsRoot, dataHome)

  const log = (level, message) => {
    try { ctx.logger('dsh-tavern')[level](message) } catch { /* 日志不可用不影响主流程 */ }
  }
  const warn = (message) => log('warn', message)

  // M1：每会话绑定与素材库落在独立 context 目录，不塞进 state.json；测试用临时目录。
  const contextDir = resolve(config.contextDir || join(stateDir, 'context'))
  const contextStore = createTavernStore({ contextDir, cardsRoot, log: (level, message) => log(level, message) })
  // M2：每分支记忆与消息操作谱系独立落盘在同一 contextDir 下。
  const memoryStore = createMemoryStore({ contextDir, log: (level, message) => log(level, message) })
  const branchStore = createBranchStore({ contextDir, log: (level, message) => log(level, message) })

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

  // 状态持久化细节（默认值/清洗/备份恢复）在 lib/state-store.mjs；这里只注入文件路径与日志。
  const { read: readState, write: writeState } = createStateStore({ stateFile, log, defaultWorkspacePath: config.workspacePath })
  // 按资源 key 的轻量互斥：卡片写路径共用 'cards'，M2 操作按 session/operation/memory 分开排队；不持全局锁。
  const locks = createKeyedMutex()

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
    // 会话绑定同样跟随改名的卡 id，避免年龄处理后旧会话找不到卡。
    for (const pair of pairs) {
      if (!pair || typeof pair.from !== 'string' || typeof pair.to !== 'string') continue
      try { contextStore.migrateCardId(pair.from, pair.to) } catch (error) { warn('迁移会话上下文绑定的角色卡 id 失败：' + String(error?.message ?? error)) }
    }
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
      const disk = JSON.parse(readFileSync(join(dataHome, 'storages', 'workspace.json'), 'utf8'))
      const table = disk?.tables?.workspaces
      if (isObject(table)) {
        return Object.entries(table).map(([id, row]) => ({ id, path: row?.path, title: row?.title }))
      }
    } catch {}
    return []
  }

  function readAssignments() {
    try {
      const disk = JSON.parse(readFileSync(join(dataHome, 'workspace-agent-preset', 'assignments.json'), 'utf8'))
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
      context: settings.context,
      contextDir,
      cards: cardList,
      sanitizeHistory,
      cardsRoot,
      stateFile,
      backupsRoot,
      limits: { aiCardChars: cards.MAX_AI_CARD_CHARS, importBytes: cards.MAX_IMPORT_BYTES, archiveBytes: cards.MAX_ARCHIVE_BYTES },
    }
  }

  // ── M1 会话资料解析、真实注入与请求观测 ────────────────────────────────
  const OBSERVED_SESSIONS_LIMIT = 8
  const OBSERVED_CHAR_LIMIT = 2_000_000
  const MEMO_SESSIONS_LIMIT = 64
  const pendingMessagesBySession = new Map()
  const lastAssemblyBySession = new Map()
  const observedBySession = new Map()
  const livePresetBySession = new Map()

  function rememberBounded(map, key, value, limit) {
    if (map.has(key)) map.delete(key)
    map.set(key, value)
    while (map.size > limit) map.delete(map.keys().next().value)
  }

  function normalizePresetName(name) {
    if (name === '酒馆·扮演') return 'tavern-play'
    if (name === '酒馆·成人向') return 'tavern-adult'
    return typeof name === 'string' ? name : ''
  }

  /** 预设身份：composedPreset → 投影 → header → 日志，四路兜底（与 handoff.mjs 同口径）。 */
  function presetOfAgent(agent) {
    const session = agent?.session
    try {
      const registry = ctx.get('agentPresets')
      const composed = typeof registry?.composedPreset === 'function' ? registry.composedPreset(agent?.ctx) : undefined
      if (typeof composed === 'string' && composed !== '') return composed
      const recorded = typeof registry?.presetForSession === 'function' ? registry.presetForSession(session) : undefined
      if (typeof recorded === 'string' && recorded !== '') return recorded
    } catch {}
    try {
      const headerPreset = session?.header?.agentPreset
      if (typeof headerPreset === 'string' && headerPreset !== '') return headerPreset
    } catch {}
    try {
      const events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : undefined
      if (Array.isArray(events)) {
        let latest
        for (const event of events) {
          if (event?.type === 'agent-preset/selected' && typeof event.data?.agentPreset === 'string') latest = event.data.agentPreset
        }
        if (latest !== undefined) return latest
      }
    } catch {}
    return undefined
  }

  /** 旧会话没有显式绑定：从已有对话映射反查角色卡，给出一份缺省绑定（不写盘，首次保存才固化）。 */
  function legacyBindingForSession(sessionId, conversations) {
    if (!isObject(conversations)) return null
    for (const [cardId, list] of Object.entries(conversations)) {
      if (!Array.isArray(list)) continue
      if (list.some(item => isObject(item) && item.sessionId === sessionId)) {
        const binding = defaultBinding()
        binding.cardId = cardId
        return binding
      }
    }
    return null
  }

  function resolveBindingForSession(sessionId, settings = readState()) {
    let stored = null
    try { stored = contextStore.getBinding(sessionId) } catch (error) { warn('读取会话绑定失败：' + String(error?.message ?? error)) }
    if (stored !== null) return { binding: stored, stored: true, legacy: false }
    const legacy = legacyBindingForSession(sessionId, settings.conversations)
    if (legacy !== null) return { binding: legacy, stored: false, legacy: true }
    return { binding: null, stored: false, legacy: false }
  }

  /** M2 一次性重写指导：独立 note 块进入 runtime-context，不写入长期绑定/guide。 */
  function oneShotGuidanceFor(sessionId) {
    try { return branchStore.guidanceFor(sessionId) } catch { return '' }
  }

  function computeLiveAssembly(sessionId, agent, binding, settings) {
    let events = []
    try { if (typeof agent?.session?.snapshotEvents === 'function') events = agent.session.snapshotEvents() } catch {}
    const chat = chatMessagesFromEvents(events)
    const pending = pendingMessagesBySession.get(sessionId)
    const split = splitLiveInput(chat, pending?.messages ?? [])
    try {
      return buildTavernAssembly({
        store: contextStore,
        binding,
        settings: settings.context,
        history: split.messages,
        currentInput: split.currentInput,
        oneShotGuidance: oneShotGuidanceFor(sessionId),
      })
    } finally {
      // 本步 claimed 输入随本次装配（refreshContext 或首次预览计算）消费即丢；后续尝试从已落盘会话历史取回。
      pendingMessagesBySession.delete(sessionId)
    }
  }

  /**
   * 注册给 DSH systemPrompt 的 required 动态上下文。
   * 只对「预设是 tavern-play/tavern-adult 且存在显式绑定或旧对话映射」的会话返回文字；
   * 其它会话、未绑定会话、读取/装配异常一律返回空串，绝不拖垮宿主装配。
   */
  function tavernProviderText(assembleContext) {
    try {
      const agent = assembleContext?.agent
      const session = assembleContext?.session ?? agent?.session
      const sessionId = session?.id ?? agent?.id
      if (!validSessionId(sessionId)) return ''
      const settings = readState()
      if (settings.context.autoInject !== true) { lastAssemblyBySession.delete(sessionId); return '' }
      const resolved = resolveBindingForSession(sessionId, settings)
      if (resolved.binding === null) { lastAssemblyBySession.delete(sessionId); return '' }
      let preset = normalizePresetName(presetOfAgent(agent))
      if (preset === '') preset = normalizePresetName(resolved.binding.agentPreset)
      if (!isTavernRuntimePreset(preset)) { lastAssemblyBySession.delete(sessionId); return '' }
      rememberBounded(livePresetBySession, sessionId, preset, MEMO_SESSIONS_LIMIT)
      const result = computeLiveAssembly(sessionId, agent, resolved.binding, settings)
      if (result === null || typeof result.text !== 'string' || result.text === '') { lastAssemblyBySession.delete(sessionId); return '' }
      // 只留最近 4 份哈希→解释记录（不保存正文，正文已在 DSH 会话与预览快照里）；
      // 即使宿主/其它插件额外触发一次装配，实际请求里的旧快照仍能按哈希找到对应解释。
      const previousRecords = lastAssemblyBySession.get(sessionId)
      const records = Array.isArray(previousRecords) ? previousRecords.filter(item => item.hash !== result.meta.textHash) : []
      records.push({ hash: result.meta.textHash, meta: result.meta, at: Date.now() })
      rememberBounded(lastAssemblyBySession, sessionId, records.slice(-4), MEMO_SESSIONS_LIMIT)
      return result.text
    } catch (error) {
      try {
        const sid = assembleContext?.session?.id ?? assembleContext?.agent?.session?.id ?? assembleContext?.agent?.id
        if (validSessionId(sid)) lastAssemblyBySession.delete(sid)
      } catch {}
      warn('酒馆上下文装配失败，本轮跳过注入：' + String(error?.message ?? error))
      return ''
    }
  }

  /** llm/stream 观察者：只读记录酒馆会话进入适配器前的最终文本请求（内存有界，不写日志/磁盘）。 */
  function captureStreamRequest(options) {
    if (!isObject(options)) return
    if (options.purpose !== undefined) return
    const sessionId = options.sessionId
    if (!validSessionId(sessionId)) return
    const assemblyRecords = lastAssemblyBySession.get(sessionId) ?? null
    // 只有刚由本插件装配过上下文的会话才记录；普通/后台调用即使带 sessionId 也不进预览。
    if (!Array.isArray(assemblyRecords) || assemblyRecords.length === 0) return
    const rawMessages = Array.isArray(options.messages) ? options.messages : []
    if (!rawMessages.some(message => isObject(message) && message.source?.kind === 'system-prompt')) return
    const capturedAt = new Date().toISOString()
    let remaining = OBSERVED_CHAR_LIMIT
    let truncated = false
    const messages = []
    for (let index = 0; index < rawMessages.length; index += 1) {
      const message = rawMessages[index]
      if (!isObject(message)) continue
      const fullText = contentText(message.content)
      let text = fullText
      let messageTruncated = false
      if (text.length > remaining) {
        text = text.slice(0, Math.max(0, remaining))
        messageTruncated = true
        truncated = true
      }
      remaining -= text.length
      const kind = typeof message.source?.kind === 'string' ? message.source.kind : ''
      const entry = { index, role: typeof message.role === 'string' ? message.role : '', kind, text, chars: fullText.length }
      if (messageTruncated) entry.truncated = true
      if (kind === 'runtime-context' && Array.isArray(message.source?.sections)) {
        const section = message.source.sections.find(item => isObject(item) && item.name === TAVERN_CONTEXT_SECTION)
        if (section !== undefined && typeof section.text === 'string') {
          // 不再复制一份 section 正文（message.text 已含它）；只留定位/校验用的标量与哈希。
          entry.tavernSection = { present: true, chars: section.text.length, hash: hashText(section.text), truncated: messageTruncated }
        }
      }
      messages.push(entry)
    }
    if (remaining <= 0 && messages.length < rawMessages.length) truncated = true
    const tools = Array.isArray(options.tools)
      ? options.tools.map(tool => (typeof tool?.name === 'string' ? tool.name : typeof tool?.function?.name === 'string' ? tool.function.name : '')).filter(name => name !== '')
      : []
    // DSH 语义：最新的 runtime-context 快照整体取代更早快照。只有最新那份里含 tavern:context 才算本轮生效；
    // 注入被关闭后宿主发出的是 cleared/其它必选上下文快照，历史里的旧快照不能冒充当前生效。
    let latestRuntime = null
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].kind === 'runtime-context') { latestRuntime = messages[i]; break }
    }
    const lastTavernSection = latestRuntime?.tavernSection?.present === true ? latestRuntime.tavernSection : null
    // 最新生效快照根本不是酒馆注入（例如关闭注入后发的普通请求）：不记录，保留上一次真正的酒馆实际快照。
    if (lastTavernSection === null) return
    const matchedMeta = assemblyRecords.find(item => item.hash === lastTavernSection.hash)?.meta ?? null
    const metaMatched = Boolean(matchedMeta !== null)
    const meta = metaMatched ? matchedMeta : null
    // 一次性重写指导已随这次真实请求送达：消费掉，避免后续轮次或旧分支重放时重复生效。
    if (metaMatched) { try { branchStore.consumeGuidance(sessionId) } catch {} }
    // meta 引用的是不可变的小型解释记录；正文只在上面的 messages 里存一份，受 OBSERVED_CHAR_LIMIT 约束。
    const snapshot = {
      source: 'llm/stream',
      capturedAt,
      sessionId,
      provider: typeof options.provider === 'string' ? options.provider : '',
      model: typeof options.model === 'string' ? options.model : '',
      messages,
      tools,
      truncated,
      meta,
      metaMatched,
    }
    rememberBounded(observedBySession, sessionId, snapshot, OBSERVED_SESSIONS_LIMIT)
  }

  async function buildPreviewPayload(sessionId, inputOverride = '') {
    const settings = readState()
    const resolved = resolveBindingForSession(sessionId, settings)
    const observed = observedBySession.get(sessionId) ?? null
    const isTavern = resolved.binding !== null || observed !== null
    if (!isTavern) {
      return { ok: true, sessionId, isTavern: false, agentPreset: '', binding: null, lastActual: null, pending: null, settings: normalizeContextSettings(settings.context), warnings: [] }
    }
    const warnings = []
    const binding = resolved.binding !== null ? { ...resolved.binding } : null
    if (binding !== null && (typeof binding.agentPreset !== 'string' || binding.agentPreset === '')) binding.agentPreset = livePresetBySession.get(sessionId) ?? ''
    let lastActual = null
    if (observed !== null) lastActual = JSON.parse(JSON.stringify(observed))
    let pending = null
    if (binding !== null) {
      let events = []
      try { events = await readSessionEventsForRewind(sessionId) } catch (error) {
        warnings.push({ code: 'session_history_unavailable', message: '读取会话历史失败，下一轮预测只能基于空历史：' + String(error?.message ?? error) })
      }
      const chat = chatMessagesFromEvents(events)
      const split = splitPreviewInput(chat, inputOverride)
      const predicted = buildTavernAssembly({
        store: contextStore,
        binding,
        settings: settings.context,
        history: split.messages,
        currentInput: split.currentInput,
        oneShotGuidance: oneShotGuidanceFor(sessionId),
      })
      pending = {
        note: '按与真实注入相同的装配函数预测；未指定输入时用最近一条用户消息演示触发。',
        currentInput: split.currentInput,
        text: predicted.text,
        hash: predicted.hash,
        tokens: predicted.tokens,
        meta: predicted.meta,
      }
      for (const item of predicted.meta.warnings) warnings.push(item)
    }
    return {
      ok: true,
      sessionId,
      isTavern: true,
      agentPreset: binding?.agentPreset ?? livePresetBySession.get(sessionId) ?? '',
      binding,
      lastActual,
      pending,
      settings: normalizeContextSettings(settings.context),
      warnings,
    }
  }

  // 真实注入：DSH 0.3.0 官方 required 动态上下文；persona 的 includeRuntimeContext:false 只抑制可选上下文。
  try {
    ctx.inject(['systemPrompt'], (scope) => {
      try {
        const systemPrompt = scope.systemPrompt ?? (typeof scope.get === 'function' ? scope.get('systemPrompt') : null)
        if (systemPrompt && typeof systemPrompt.context === 'function') {
          systemPrompt.context({
            name: TAVERN_CONTEXT_SECTION,
            order: 1000,
            required: true,
            interpolate: false,
            text: (assembleContext) => tavernProviderText(assembleContext),
          })
        }
        // M3：把 spell-writer（ENI Lite Writer）整合进 tavern-play。只在该
        // 预设生效时贡献独立系统段；其他预设不注入，也不改动角色卡装配正文。
        if (typeof systemPrompt.section === 'function') {
          try {
            systemPrompt.section({
              name: SPELL_WRITER_SECTION,
              order: SPELL_WRITER_ORDER,
              interpolate: false,
              replacement: SPELL_WRITER_REPLACEMENT_NOTICE,
              retirement: SPELL_WRITER_RETIREMENT_NOTICE,
              text: (assembleContext) => {
                try {
                  const agent = assembleContext?.agent ?? (assembleContext?.session
                    ? { id: assembleContext.session.id, session: assembleContext.session }
                    : undefined)
                  return spellWriterSectionText(normalizePresetName(presetOfAgent(agent)))
                } catch (error) {
                  warn('读取 spell-writer 整合稿失败：' + String(error?.message ?? error))
                  return ''
                }
              },
            })
          } catch (error) {
            warn('注册 spell-writer 整合段失败：' + String(error?.message ?? error))
          }
        }
      } catch (error) { warn('注册酒馆动态上下文失败：' + String(error?.message ?? error)) }
    })
  } catch (error) { warn('等待 systemPrompt 服务失败：' + String(error?.message ?? error)) }

  // 本步领取的输入在 assemble 时尚未落盘：pre-step 先暂存 claimed messages，供紧随其后的 provider 刷新读取。
  try {
    ctx.on('agent/pre-step', (payload, next) => {
      try {
        const sessionId = payload?.agent?.session?.id ?? payload?.agent?.id
        if (validSessionId(sessionId)) {
          rememberBounded(pendingMessagesBySession, sessionId, { messages: Array.isArray(payload.messages) ? payload.messages : [], turn: payload.turn, step: payload.step }, MEMO_SESSIONS_LIMIT)
        }
      } catch (error) { warn('暂存本步酒馆输入失败（不影响本轮）：' + String(error?.message ?? error)) }
      return next()
    }, { prepend: true })
  } catch (error) { warn('注册 agent/pre-step 暂存失败：' + String(error?.message ?? error)) }

  try {
    ctx.on('llm/stream', (options, next) => {
      try { captureStreamRequest(options) } catch (error) { warn('记录酒馆实际请求快照失败（不影响发送）：' + String(error?.message ?? error)) }
      return next()
    })
  } catch (error) { warn('注册 llm/stream 观察者失败：' + String(error?.message ?? error)) }

  try {
    ctx.on('agent/disposed', ({ agent }) => {
      const sessionId = agent?.session?.id ?? agent?.id
      if (validSessionId(sessionId)) pendingMessagesBySession.delete(sessionId)
    })
  } catch {}

  // ── 路由 ───────────────────────────────────────────────────────────────
  function register(path, methods, handler, options = {}) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: ROUTE_PREFIX + path,
      methods,
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const invoke = () => handler(request)
          return await (options.lock ? locks.run(options.lock, invoke) : invoke())
        } catch (error) { return errorResponse(error) }
      },
    }), 'dsh-tavern: route ' + path)
  }
  // 卡片文件/版本/照片/年龄处理的写路由统一走 'cards' 资源锁；AI 生成等长耗时外部调用不放进锁内。
  function registerCards(path, methods, handler) { register(path, methods, handler, { lock: 'cards' }) }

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

    if (isObject(body.context)) {
      const rawContext = { ...next.context }
      if ('autoInject' in body.context) {
        if (typeof body.context.autoInject !== 'boolean') throw new cards.CardError(400, 'tavern/bad-context-setting', 'context.autoInject 必须是布尔值')
        rawContext.autoInject = body.context.autoInject
      }
      if ('defaultPromptPresetId' in body.context) {
        if (typeof body.context.defaultPromptPresetId !== 'string' || body.context.defaultPromptPresetId.trim() === '') throw new cards.CardError(400, 'tavern/bad-context-setting', 'context.defaultPromptPresetId 必须是非空字符串')
        rawContext.defaultPromptPresetId = body.context.defaultPromptPresetId.trim().slice(0, 48)
      }
      for (const [key, min, max] of [['worldbookBudget', 0, 1000000], ['scanDepth', 0, 100], ['maxRecursion', 0, 10]]) {
        if (!(key in body.context)) continue
        const value = body.context[key]
        if (!Number.isInteger(value) || value < min || value > max) throw new cards.CardError(400, 'tavern/bad-context-setting', 'context.' + key + ' 必须是 ' + min + '..' + max + ' 的整数')
        rawContext[key] = value
      }
      next.context = normalizeContextSettings(rawContext)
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
    // 分支（回退重开）显式继承父会话的资料绑定：深拷贝，后续改动互不影响。
    const inheritFrom = typeof body.inheritFrom === 'string' ? body.inheritFrom.trim() : (typeof body.parentSessionId === 'string' ? body.parentSessionId.trim() : '')
    if (inheritFrom !== '' && inheritFrom !== sessionId && validSessionId(inheritFrom)) {
      try {
        if (contextStore.getBinding(sessionId) === null) {
          if (contextStore.getBinding(inheritFrom) === null) {
            const legacy = legacyBindingForSession(inheritFrom, readState().conversations)
            if (legacy !== null) {
              try { contextStore.putBinding(inheritFrom, legacy) } catch (error) { warn('父会话旧绑定无法固化：' + String(error?.message ?? error)) }
            }
          }
          const inherited = contextStore.inheritBinding(inheritFrom, sessionId)
          if (inherited.inherited) log('info', '分支会话继承资料绑定：' + inheritFrom + ' → ' + sessionId)
        }
      } catch (error) { warn('继承会话资料绑定失败（新会话将使用默认值）：' + String(error?.message ?? error)) }
      // M2：整轮回退同样从切点复制每分支记忆；旧 client 不带 atSeq 时复制当时全部记忆。
      try {
        const cutSeq = Number.isInteger(body.atSeq) && body.atSeq >= 0 ? body.atSeq : undefined
        memoryStore.copyBranchMemory(inheritFrom, sessionId, { cutSeq })
        branchStore.registerBranch({ sessionId, parentSessionId: inheritFrom, cutSeq: cutSeq ?? null, op: 'rewind', label: '整轮回退' })
      } catch (error) { warn('回退分支复制记忆失败（原分支不受影响）：' + String(error?.message ?? error)) }
    }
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

  registerCards('/card/save', ['POST'], async (request) => {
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

  registerCards('/opening/save', ['POST'], async (request) => {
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

  registerCards('/import', ['POST'], async (request) => {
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

  registerCards('/delete', ['POST'], async (request) => {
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

  registerCards('/card/file/save', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    const saved = await saveCardFilesWithVersion(id, [{ name: body.name, content: body.content }], 'data-edit')
    const result = saved.results[0] || { name: body.name, changed: false }
    log('info', '保存角色卡组成部分：' + id + ' / ' + result.name + '（changed=' + result.changed + '，版本=' + (saved.version ? saved.version.name : '无改动') + '）')
    return json(200, { ...(await statePayload()), saved: true, file: result.name, changed: result.changed, version: saved.version })
  })

  registerCards('/card/files/save', ['POST'], async (request) => {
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

  registerCards('/version/rename', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    const versionId = typeof body.versionId === 'string' ? body.versionId : ''
    const result = await cards.renameCardVersion(cardsRoot, id, versionId, body.name)
    log('info', '重命名角色卡版本：' + id + ' / ' + versionId + ' → ' + result.renamed.name)
    return json(200, { ok: true, ...result })
  })

  registerCards('/version/activate', ['POST'], async (request) => {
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

  registerCards('/sanitize-age', ['POST'], async (request) => {
    const body = await readJson(request)
    const dryRun = body.dryRun === true
    if (body.age !== undefined && typeof body.age !== 'boolean') throw new cards.CardError(400, 'tavern/bad-sanitize-options', 'age 必须是布尔值')
    if (body.minorTerms !== undefined && typeof body.minorTerms !== 'boolean') throw new cards.CardError(400, 'tavern/bad-sanitize-options', 'minorTerms 必须是布尔值')
    const modes = { age: body.age !== false, minorTerms: body.minorTerms === true }
    if (!modes.age && !modes.minorTerms) throw new cards.CardError(400, 'tavern/sanitize-no-options', '至少勾选「年龄」或「幼态词」中的一项')
    if (body.all === true) {
      const summary = await cards.sanitizeAllCardAges(cardsRoot, backupsRoot, { ...modes, dryRun, protectedCardPrefixes: config.protectedCardPrefixes })
      if (!dryRun) {
        migrateCardIds(summary.cards.filter(item => item.renamed).map(item => ({ from: item.previousId, to: item.id })))
        log('info', '全部角色卡年龄无害化（age=' + modes.age + ', minorTerms=' + modes.minorTerms + '）：' + summary.changedCards + ' 张改动、' + summary.replacements + ' 处；跳过受保护卡 ' + summary.skippedProtected + ' 张；失败 ' + summary.errors.length + ' 张')
      }
      return json(200, { ...(await statePayload()), sanitize: summary })
    }
    const id = typeof body.id === 'string' ? body.id : ''
    const result = await cards.sanitizeCardAge(cardsRoot, backupsRoot, id, { ...modes, dryRun, protectedCardPrefixes: config.protectedCardPrefixes })
    if (!dryRun) {
      if (result.renamed) migrateCardIds([{ from: result.previousId, to: result.id }])
      log('info', '单张角色卡年龄无害化（age=' + modes.age + ', minorTerms=' + modes.minorTerms + '）：' + id + ' → ' + result.id + '（' + result.replacements + ' 处，' + result.files.length + ' 个文件，changed=' + result.changed + '）')
    }
    return json(200, { ...(await statePayload()), sanitize: result })
  })

  registerCards('/sanitize-age/undo', ['POST'], async () => {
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
    const built = portrait.buildPortraitPrompt(md, { style: typeof body.style === 'string' ? body.style : 'photo', blockedCards: config.portraitBlockedCards })
    const model = typeof config.imagegen?.model === 'string' && portrait.PORTRAIT_MODELS.includes(config.imagegen.model) ? config.imagegen.model : portrait.DEFAULT_PORTRAIT_MODEL
    const apiKey = config.imagegen?.apiKey || await resolvePortraitKey(model)
    const generated = await portrait.generatePortraitImage({ prompt: built.prompt, model, size: config.imagegen?.size || portrait.DEFAULT_PORTRAIT_SIZE }, { apiKey, apiBase: config.imagegen?.apiBase, fetchImpl: config.imagegen?.fetchImpl })
    // 生图外部调用在锁外；只有落盘与随后的列表读取进入卡片写临界区。
    const { added, photos } = await locks.run('cards', async () => {
      const addedPhoto = await cards.addGeneratedPhoto(cardsRoot, backupsRoot, id, generated.buffer, generated.ext, { style: built.style, model, traits: built.traits })
      const listed = await cards.listCardPhotos(cardsRoot, imageRoots, id)
      return { added: addedPhoto, photos: listed }
    })
    log('info', 'AI 生成角色卡照片：' + id + ' → ' + added.entry.file + '（' + model + '，style=' + built.style + '）')
    return json(200, { ...(await statePayload()), photos, generated: { id: added.entry.id, file: added.entry.file, model, style: built.style, traits: built.traits, prompt: built.prompt } })
  })

  registerCards('/photo/cover', ['POST'], async (request) => {
    const body = await readJson(request)
    const id = typeof body.id === 'string' ? body.id : ''
    const photos = await cards.setCardPhotoCover(cardsRoot, backupsRoot, imageRoots, id, typeof body.photoId === 'string' ? body.photoId : '')
    return json(200, { ...(await statePayload()), photos })
  })

  registerCards('/photo/delete', ['POST'], async (request) => {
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

  // ── M1 资料库、会话绑定与只读预览路由 ────────────────────────────────
  register('/context/libraries', ['GET'], async () => {
    const settings = readState()
    return json(200, {
      ok: true,
      personas: contextStore.listPersonas(),
      worldbooks: contextStore.listWorldbooks(),
      promptPresets: contextStore.listPromptPresets(),
      settings: normalizeContextSettings(settings.context),
      contextDir: contextStore.contextDir,
      limits: { guideChars: MAX_GUIDE_CHARS, personaTextChars: MAX_PERSONA_TEXT_CHARS, boundWorldbooks: MAX_BOUND_WORLDBOOKS },
    })
  })

  register('/context/persona/save', ['POST'], async (request) => {
    const body = await readJson(request)
    const result = contextStore.savePersona({ id: typeof body.id === 'string' && body.id !== '' ? body.id : undefined, name: body.name, description: body.description, text: body.text })
    log('info', '保存用户人设：' + result.persona.id + '（' + result.persona.name + '，' + result.persona.text.length + ' 字符）')
    return json(200, { ok: true, persona: result.persona, personas: result.personas })
  })

  register('/context/persona/delete', ['POST'], async (request) => {
    const body = await readJson(request)
    const result = contextStore.deletePersona(body.id)
    log('info', '删除用户人设：' + result.deleted)
    return json(200, { ok: true, ...result })
  })

  register('/context/worldbook/import', ['POST'], async (request) => {
    const body = await readJson(request)
    const worldbook = contextStore.importWorldbook({ book: body.book, name: body.name, description: body.description, enabled: body.enabled })
    log('info', '导入独立世界书：' + worldbook.id + '（' + worldbook.name + '，' + worldbook.entryCount + ' 条，enabled=' + worldbook.enabled + '）')
    return json(200, { ok: true, worldbook })
  })

  register('/context/worldbook', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const id = url.searchParams.get('id') ?? ''
    return json(200, { ok: true, worldbook: contextStore.getWorldbookPublic(id) })
  })

  register('/context/worldbook/save', ['POST'], async (request) => {
    const body = await readJson(request)
    const input = { id: body.id }
    for (const key of ['book', 'name', 'description', 'enabled']) if (key in body) input[key] = body[key]
    const worldbook = contextStore.saveWorldbook(input)
    log('info', '保存独立世界书：' + worldbook.id + '（enabled=' + worldbook.enabled + '，' + worldbook.entryCount + ' 条）')
    return json(200, { ok: true, worldbook })
  })

  register('/context/worldbook/delete', ['POST'], async (request) => {
    const body = await readJson(request)
    const result = contextStore.deleteWorldbook(body.id)
    log('info', '删除独立世界书：' + result.deleted)
    return json(200, { ok: true, ...result })
  })

  register('/context/worldbook/export', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const id = url.searchParams.get('id') ?? ''
    const result = contextStore.exportWorldbook(id)
    const body = JSON.stringify(result.book, null, 2) + '\n'
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(Buffer.byteLength(body, 'utf8')),
        'content-disposition': 'attachment; filename="worldbook.json"; filename*=UTF-8\'\'' + encodeURIComponent(result.filename),
        'cache-control': 'no-store',
      },
    })
  })

  register('/context/prompt-preset/save', ['POST'], async (request) => {
    const body = await readJson(request)
    const result = contextStore.savePromptPreset(body.preset)
    log('info', '保存自定义提示词预设：' + result.preset.id + '（' + result.preset.name + '）')
    return json(200, { ok: true, ...result })
  })

  register('/context/prompt-preset/delete', ['POST'], async (request) => {
    const body = await readJson(request)
    const result = contextStore.deletePromptPreset(body.id)
    return json(200, { ok: true, ...result })
  })

  registerCards('/context/card-worldbook/save', ['POST'], async (request) => {
    const body = await readJson(request)
    const cardId = typeof body.cardId === 'string' ? body.cardId : ''
    requireCardDir(cardId)
    if (!isObject(body.book) || !Array.isArray(body.book.entries)) throw new cards.CardError(400, 'tavern/bad-worldbook', '内嵌世界书必须是包含 entries 数组的 JSON 对象')
    try { normalizeWorldbook(body.book) } catch (error) { throw new cards.CardError(400, 'tavern/bad-worldbook', '内嵌世界书格式不合法：' + String(error?.message ?? error)) }
    await cards.ensureVersionBaseline(cardsRoot, cardId)
    const saved = await cards.saveEmbeddedWorldbook(cardsRoot, backupsRoot, cardId, body.book)
    let version = null
    if (saved.changed) {
      const made = await cards.createCardVersion(cardsRoot, cardId, { source: 'worldbook-edit' })
      version = made.version
    }
    log('info', '保存内嵌世界书：' + cardId + ' → ' + saved.entryCount + ' 条（changed=' + saved.changed + '，版本=' + (version ? version.name : '无改动') + '）')
    return json(200, { ok: true, cardId, changed: saved.changed, entryCount: saved.entryCount, version })
  })

  register('/context/card-versions', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const id = url.searchParams.get('id') ?? ''
    requireCardDir(id)
    return json(200, { ok: true, id, versions: contextStore.listCardVersionsLite(id) })
  })

  register('/context/session/init', ['POST'], async (request) => {
    const body = await readJson(request)
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
    if (!validSessionId(sessionId)) throw new cards.CardError(400, 'tavern/bad-session', '会话 id 不合法')
    const existing = contextStore.getBinding(sessionId)
    if (existing !== null) return json(200, { ok: true, binding: existing, created: false })
    const cardId = typeof body.cardId === 'string' ? body.cardId : ''
    requireCardDir(cardId)
    const input = { cardId, agentPreset: typeof body.agentPreset === 'string' ? body.agentPreset : '' }
    if (typeof body.cardVersionId === 'string' && body.cardVersionId !== '') input.cardVersionId = body.cardVersionId
    else if (typeof body.versionId === 'string' && body.versionId !== '') input.cardVersionId = body.versionId
    const result = contextStore.initBinding(sessionId, input)
    log('info', '初始化会话资料绑定：' + sessionId + ' ← ' + cardId + (result.binding.cardVersionId ? ' @ ' + result.binding.cardVersionId : '') + '（created=' + result.created + '）')
    return json(200, { ok: true, ...result })
  })

  register('/context/binding/save', ['POST'], async (request) => {
    const body = await readJson(request)
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
    if (!validSessionId(sessionId)) throw new cards.CardError(400, 'tavern/bad-session', '会话 id 不合法')
    const patch = { ...body }
    delete patch.sessionId
    const binding = contextStore.saveBinding(sessionId, patch)
    log('info', '保存会话资料绑定：' + sessionId + ' card=' + (binding.cardId || '无') + ' version=' + (binding.cardVersionId || 'current') + ' embedded=' + binding.embeddedWorldbook + ' worldbooks=' + binding.worldbookIds.length + ' persona=' + (binding.personaOverride !== null ? 'override' : binding.personaId || 'none') + ' guide=' + binding.guide.enabled + ' preset=' + binding.promptPresetId)
    const preview = await buildPreviewPayload(sessionId, '')
    return json(200, { ok: true, binding, preview })
  })

  register('/context/preview', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const sessionId = url.searchParams.get('sessionId') ?? ''
    if (!validSessionId(sessionId)) throw new cards.CardError(400, 'tavern/bad-session', '会话 id 不合法')
    const input = url.searchParams.get('input') ?? ''
    if (input.length > 20000) throw new cards.CardError(413, 'tavern/prompt-too-large', '预演输入不能超过 20000 字符')
    return json(200, await buildPreviewPayload(sessionId, input))
  })

  // ── M2 消息级操作、每分支记忆与检索 ─────────────────────────────────────
  // 编排在 lib/session-ops-service.mjs（工厂 + 依赖注入）；这里只保留 M1 绑定继承与薄路由。

  /** 给新分支复制 M1 绑定：父会话若有旧对话映射先固化，再深拷贝给子。 */
  function inheritContextBinding(parentSessionId, childSessionId) {
    try {
      if (contextStore.getBinding(childSessionId) !== null) return true
      if (contextStore.getBinding(parentSessionId) === null) {
        const legacy = legacyBindingForSession(parentSessionId, readState().conversations)
        if (legacy !== null) {
          try { contextStore.putBinding(parentSessionId, legacy) } catch (error) { warn('父会话旧绑定无法固化：' + String(error?.message ?? error)) }
        }
      }
      return contextStore.inheritBinding(parentSessionId, childSessionId).inherited === true
    } catch (error) {
      warn('分支继承资料绑定失败：' + String(error?.message ?? error))
      return false
    }
  }

  const sessionOps = createSessionOpsService({
    getController: () => ctx.get('sessionController'),
    branchStore,
    memoryStore,
    contextStore,
    readState,
    writeState,
    inheritContextBinding,
    readSessionEvents: readSessionEventsForRewind,
    requireCardDir,
    log,
    withLock: (key, task) => locks.run(key, task),
  })

  register('/session/messages', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const sessionId = url.searchParams.get('sessionId') ?? url.searchParams.get('id') ?? ''
    return json(200, await sessionOps.messages(sessionId))
  })

  register('/session/ops/run', ['POST'], async (request) => {
    const body = await readJson(request)
    return json(200, await sessionOps.run(body))
  })

  register('/session/ops/retry', ['POST'], async (request) => {
    const body = await readJson(request)
    return json(200, await sessionOps.retry(body))
  })

  register('/session/ops/cancel', ['POST'], async (request) => {
    const body = await readJson(request)
    return json(200, await sessionOps.cancel(body))
  })

  register('/session/ops/status', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const operationId = url.searchParams.get('operationId') ?? ''
    return json(200, await sessionOps.status(operationId))
  })

  register('/session/memory', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const sessionId = url.searchParams.get('sessionId') ?? url.searchParams.get('id') ?? ''
    return json(200, sessionOps.memoryList(sessionId))
  })

  register('/session/memory/save', ['POST'], async (request) => {
    const body = await readJson(request)
    return json(200, await sessionOps.saveMemory(body))
  })

  register('/session/memory/delete', ['POST'], async (request) => {
    const body = await readJson(request)
    return json(200, await sessionOps.deleteMemory(body))
  })

  register('/session/memory/search', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const result = await sessionOps.searchMemory({
      sessionId: url.searchParams.get('sessionId') ?? url.searchParams.get('id') ?? '',
      query: url.searchParams.get('q') ?? url.searchParams.get('query') ?? '',
      includeHistory: url.searchParams.get('includeHistory') ?? '1',
      limitMemory: url.searchParams.get('limitMemory') ?? '5',
      limitHistory: url.searchParams.get('limitHistory') ?? '6',
    })
    return json(200, result)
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

  // 防撤回：只把「已流出正文、无工具调用」的内容审核终止改为正常 stop，
  // 让宿主提交已生成的回复；其它错误、中止与无正文拒绝保持原样。
  if (antiWithdrawEnabled(config)) {
    try {
      ctx.on('llm/stream', (_options, next) => {
        const stream = next()
        if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') return stream
        return keepReplyThroughReview(stream, {
          onKept: ({ textChars, reason }) => {
            try { log('info', `防撤回已保留模型回复（${textChars} 字符，${reason}）`) } catch { /* logging is best-effort */ }
          },
        })
      })
    } catch (error) {
      warn('防撤回未挂载：' + String(error?.message ?? error))
    }
  }

  // DSH Go 原生面板：点角色卡把「加载 角色名」填入输入框。桥接不存在时
  // 这个可选注入不会执行，桌面端 / 网页端行为不变。
  try {
    ctx.inject(['dshGo'], (goScope) => {
      registerTavernGoPanel(goScope, { statePayload })
    })
  } catch (error) {
    warn('注册 DSH Go 原生面板失败：' + String(error?.message ?? error))
  }

  log('info', '就绪：cardsRoot=' + cardsRoot + ' state=' + stateFile)
}
