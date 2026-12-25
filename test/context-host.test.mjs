import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, mkdir, writeFile, rename } from 'node:fs/promises'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as plugin from '../index.js'
import * as cards from '../lib/cards.mjs'
import { loadSpellWriterPrompt } from '../lib/spell-writer.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const samplePath = join(root, 'test', 'fixtures', 'sample-card.json')

function makeHarness(temp, initialState) {
  const routes = new Map()
  const effects = []
  const listeners = new Map()
  const contextDefs = []
  const sections = []
  const logs = []
  const services = {
    llm: {
      stream() { return (async function* () {})() },
      async resolveModelInfo() { return { reasoning: { efforts: ['off'] } } },
    },
    modelController: { async catalog() { return { default: { provider: 'fake', model: 'fake-model' }, groups: [{ id: 'fake', name: 'Fake', models: [{ id: 'fake-model', name: 'Fake' }] }], failures: [] } } },
    workspaceRegistry: { list: () => [{ id: 'ws-tavern', path: 'E:\\酒馆', title: '酒馆' }] },
    agentPresets: {
      list: async () => [{ id: 'tavern-play', name: '酒馆·扮演' }, { id: 'tavern-adult', name: '酒馆·成人向' }, { id: 'tavern-prep', name: '酒馆·备卡' }],
      composedPreset: (agentCtx) => agentCtx && agentCtx.__preset ? agentCtx.__preset : undefined,
    },
    sessionController: {
      __events: [],
      async create(request) { return { ok: true, value: { agentPreset: request?.agentPreset } } },
      async events() { return { records: services.sessionController.__events.map(event => ({ type: 'event', event })), hasMore: false } },
      async prompt() { return { accepted: true } },
    },
  }
  const ctx = {
    logger() { const push = (level) => (message) => logs.push(level + ': ' + message); return { info: push('info'), warn: push('warn'), error: push('error') } },
    effect(fn) { const d = fn(); if (typeof d === 'function') effects.push(d); return () => {} },
    on(event, fn, options) {
      if (!listeners.has(event)) listeners.set(event, [])
      const entry = { fn, options: options || {} }
      if (options && options.prepend) listeners.get(event).unshift(entry)
      else listeners.get(event).push(entry)
      return () => { const list = listeners.get(event) || []; const at = list.indexOf(entry); if (at >= 0) list.splice(at, 1) }
    },
    get(key) { return services[key] },
    inject(deps, cb) {
      if (deps.includes('webServer')) return
      if (deps.includes('systemPrompt')) {
        const sp = {
          context(def) { contextDefs.push(def); return () => {} },
          section(def) { sections.push(def); return () => {} },
        }
        cb({ systemPrompt: sp, get(key) { return key === 'systemPrompt' ? sp : services[key] }, effect(fn) { const d = fn(); if (typeof d === 'function') effects.push(d); return () => {} } })
      }
      if (deps.includes('sessionController')) {
        cb({ get: key => services[key], effect(fn) { const d = fn(); if (typeof d === 'function') effects.push(d); return () => {} } })
      }
    },
    connection: { fetch: { register(def) { routes.set(def.path, def); return () => routes.delete(def.path) } } },
  }
  if (initialState !== undefined) {
    mkdirSync(join(temp, 'state'), { recursive: true })
    writeFileSync(join(temp, 'state', 'state.json'), JSON.stringify(initialState, null, 2) + '\n', 'utf8')
  }
  plugin.apply(ctx, {
    stateFile: join(temp, 'state', 'state.json'),
    cardsRoot: join(temp, 'cards'),
    incomingDir: join(temp, 'incoming'),
    backupsRoot: join(temp, 'backups'),
    imageRoots: [join(temp, 'no-images')],
    handoff: { enabled: false },
  })
  async function call(route, request) {
    const def = routes.get('/api/tavern' + route.split('?')[0])
    assert.ok(def, 'route registered: ' + route)
    return def.fetch(request)
  }
  async function callJson(route, options = {}) {
    const init = { method: options.method || (options.body !== undefined ? 'POST' : 'GET'), headers: { 'content-type': 'application/json' } }
    if (options.body !== undefined) init.body = JSON.stringify(options.body)
    const response = await call(route, new Request('http://localhost/api/tavern' + route, init))
    let body = null
    try { body = await response.json() } catch {}
    return { status: response.status, body, response }
  }
  async function importSample(mutator) {
    let parsed = JSON.parse(await readFile(samplePath, 'utf8'))
    if (typeof mutator === 'function') parsed = mutator(parsed) || parsed
    const buffer = Buffer.from(JSON.stringify(parsed), 'utf8')
    const response = await call('/import?filename=blanche.json', new Request('http://localhost/api/tavern/import?filename=blanche.json', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: buffer }))
    return { status: response.status, body: await response.json() }
  }
  function provider() {
    const def = contextDefs.find(item => item.name === 'tavern:context')
    assert.ok(def, 'tavern:context prompt context registered')
    return def
  }
  function makeAgent(sessionId, preset, events = []) {
    const session = { id: sessionId, header: { agentPreset: preset }, snapshotEvents: () => events }
    return { id: sessionId, session, ctx: { __preset: preset } }
  }
  async function preStep(agent, messages, nextDecision) {
    const payload = { agent, messages, turn: 1, step: 1, signal: new AbortController().signal }
    const fallback = nextDecision || { kind: 'enter', messages }
    let result = fallback
    for (const entry of listeners.get('agent/pre-step') || []) {
      const next = async () => result
      result = await entry.fn(payload, next)
    }
    return result
  }
  function stream(options) {
    const fallbackResult = { __stream: true }
    let result = fallbackResult
    for (const entry of listeners.get('llm/stream') || []) {
      const next = () => result
      result = entry.fn(options, next)
    }
    return result
  }
  return { call, callJson, importSample, provider, makeAgent, preStep, stream, services, listeners, contextDefs, sections, effects, logs, dispose() { for (const d of effects.reverse()) { try { d() } catch {} } } }
}

const userMessage = (id, text) => ({ id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })

function actualOptions(sessionId, injectedText, userText) {
  return {
    provider: 'fake',
    model: 'fake-model',
    sessionId,
    messages: [
      { role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: '你是这场对话里的角色本人。' }] },
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: userText }] },
      { role: 'user', source: { kind: 'runtime-context', form: 'snapshot', sections: [{ name: 'tavern:context', text: injectedText }] }, content: [{ type: 'text', text: '<system-reminder>\n' + injectedText + '\n</system-reminder>' }] },
    ],
    tools: [{ name: 'read' }, { name: 'edit' }],
    purpose: undefined,
  }
}

test('M1 状态迁移：v2 读取补 context 默认值、保留显式关闭、清洗未知字段；context 设置可校验', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-m1-state-'))
  const v2 = {
    version: 2,
    features: { presets: true, render: false, scene: true, modelHandoff: false },
    entries: { leftNav: true, footer: false, guide: true },
    workspacePath: 'E:\\酒馆',
    openings: {},
    conversations: {},
    handoff: { opening: { provider: 'workbuddy', model: 'deepseek-v4.1-flash' }, continuation: { provider: 'workbuddy', model: 'kimi-k3.2-flash' }, effort: 'off' },
    ai: { provider: '', model: '' },
    context: { autoInject: false, unknownNested: 'drop-me' },
    unknownTop: { secret: true },
  }
  const h = makeHarness(temp, v2)
  try {
    const before = await h.callJson('/state')
    assert.equal(before.status, 200)
    assert.equal(before.body.version, undefined)
    assert.equal(before.body.features.modelHandoff, false, '已保存过 v2 的关闭选择不能被旧版迁移逻辑强行打开')
    assert.equal(before.body.features.render, false)
    assert.equal(before.body.entries.footer, false)
    assert.equal(before.body.context.autoInject, false, '显式关闭 autoInject 保留')
    assert.equal(before.body.context.worldbookBudget, 2048)
    assert.equal(before.body.context.defaultPromptPresetId, 'balanced')
    const bad = await h.callJson('/settings', { body: { context: { autoInject: 'no' } } })
    assert.equal(bad.status, 400)
    assert.equal(bad.body.error.code, 'tavern/bad-context-setting')
    const badBudget = await h.callJson('/settings', { body: { context: { worldbookBudget: -1 } } })
    assert.equal(badBudget.status, 400)
    const good = await h.callJson('/settings', { body: { context: { autoInject: true, worldbookBudget: 512, scanDepth: 6, maxRecursion: 2 } } })
    assert.equal(good.status, 200)
    assert.equal(good.body.context.worldbookBudget, 512)
    assert.equal(good.body.context.scanDepth, 6)
    const persisted = JSON.parse(await readFile(join(temp, 'state', 'state.json'), 'utf8'))
    assert.equal(persisted.version, 3)
    assert.equal(persisted.context.autoInject, true)
    assert.equal(persisted.context.worldbookBudget, 512)
    assert.equal(Object.hasOwn(persisted, 'unknownTop'), false)
    assert.equal(Object.hasOwn(persisted.context, 'unknownNested'), false)
  } finally { h.dispose(); await rm(temp, { recursive: true, force: true }) }
})

test('M1 资料库：人设 CRUD、独立世界书导入/编辑/导出保留未知字段、自定义预设、内嵌书保存与重建导出', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-m1-lib-'))
  const h = makeHarness(temp)
  try {
    const libs0 = await h.callJson('/context/libraries')
    assert.equal(libs0.status, 200)
    assert.deepEqual(libs0.body.personas, [])
    assert.deepEqual(libs0.body.worldbooks, [])
    assert.ok(libs0.body.promptPresets.some(p => p.id === 'balanced' && p.builtin === true))
    assert.ok(libs0.body.promptPresets.some(p => p.id === 'compact' && p.builtin === true))
    assert.equal(libs0.body.contextDir, join(temp, 'state', 'context'))
    // 人设 CRUD
    const badPersona = await h.callJson('/context/persona/save', { body: { name: '   ', text: 'x' } })
    assert.equal(badPersona.status, 400)
    const madePersona = await h.callJson('/context/persona/save', { body: { name: '  旅人  ', description: '第一人称', text: '  一名沉默的旅人  ' } })
    assert.equal(madePersona.status, 200)
    assert.match(madePersona.body.persona.id, /^per-/)
    assert.equal(madePersona.body.persona.name, '旅人')
    assert.equal(madePersona.body.persona.text, '一名沉默的旅人')
    const pid = madePersona.body.persona.id
    const editedPersona = await h.callJson('/context/persona/save', { body: { id: pid, name: '旅人·改', text: '改过的设定' } })
    assert.equal(editedPersona.status, 200)
    assert.equal(editedPersona.body.persona.id, pid)
    assert.equal(editedPersona.body.personas.length, 1)
    const missing = await h.callJson('/context/persona/save', { body: { id: 'per-does-not-exist', name: 'x' } })
    assert.equal(missing.status, 404)
    // 临时人设用于删除
    const tmpPersona = await h.callJson('/context/persona/save', { body: { name: '临时', text: '删掉我' } })
    const delPersona = await h.callJson('/context/persona/delete', { body: { id: tmpPersona.body.persona.id } })
    assert.equal(delPersona.status, 200)
    assert.equal(delPersona.body.personas.length, 1)

    // 独立世界书：未知字段保留
    const rawBook = {
      name: '青石港风物',
      custom_top: { keep: ['书级未知字段'] },
      entries: [
        { uid: 7, keys: ['青石港', '港口'], comment: '港口总纲', content: '青石港常驻总纲-ZH_CONST', constant: true, insertion_order: 5, custom_entry_obj: { nested: '保留我' }, extensions: { position: 0, depth: 4, role: 0, unknownExt: 'ext-keep' } },
        { uid: 8, keys: ['魔杖'], content: '魔杖条目-仅在提及时出现-KW_SECRET', constant: false, insertion_order: 8, extensions: { position: 1, role: 1 } },
        { uid: 9, keys: ['禁词'], content: '被禁用条目的正文-DISABLED_SECRET', enabled: false, constant: true },
      ],
    }
    const imported = await h.callJson('/context/worldbook/import', { body: { book: rawBook } })
    assert.equal(imported.status, 200, JSON.stringify(imported.body))
    const wid = imported.body.worldbook.id
    assert.match(wid, /^wb-/)
    assert.equal(imported.body.worldbook.entryCount, 3)
    const got = await h.callJson('/context/worldbook?id=' + encodeURIComponent(wid))
    assert.deepEqual(got.body.worldbook.book.custom_top, rawBook.custom_top)
    assert.deepEqual(got.body.worldbook.book.entries[0].custom_entry_obj, { nested: '保留我' })
    assert.equal(got.body.worldbook.book.entries[0].extensions.unknownExt, 'ext-keep')
    assert.equal(got.body.worldbook.book.entries[2].enabled, false)
    // 编辑：保留旧未知字段，新增条目，停用
    const editedBook = JSON.parse(JSON.stringify(got.body.worldbook.book))
    editedBook.name = '青石港风物·改'
    editedBook.entries.push({ keys: ['潮汐'], content: '潮汐条目-新增', insertion_order: 12, extraNew: { ok: true } })
    const savedWb = await h.callJson('/context/worldbook/save', { body: { id: wid, name: '青石港·修订', description: '给测试用', enabled: false, book: editedBook } })
    assert.equal(savedWb.status, 200, JSON.stringify(savedWb.body))
    assert.equal(savedWb.body.worldbook.enabled, false)
    assert.equal(savedWb.body.worldbook.entryCount, 4)
    assert.equal(savedWb.body.worldbook.book.entries[3].extraNew.ok, true)
    const badWb = await h.callJson('/context/worldbook/save', { body: { id: wid, enabled: 'yes' } })
    assert.equal(badWb.status, 400)
    const notFound = await h.callJson('/context/worldbook?id=wb-missing')
    assert.equal(notFound.status, 404)
    // 导出原始 book JSON 保留未知字段
    const exported = await h.call('/context/worldbook/export?id=' + encodeURIComponent(wid), new Request('http://localhost/api/tavern/context/worldbook/export?id=' + encodeURIComponent(wid)))
    assert.equal(exported.status, 200)
    const exportedBook = await exported.json()
    assert.deepEqual(exportedBook.custom_top, { keep: ['书级未知字段'] })
    assert.deepEqual(exportedBook.entries[0].custom_entry_obj, { nested: '保留我' })
    assert.equal(exportedBook.entries[3].content, '潮汐条目-新增')
    // 删除临时导入书
    const tempWb = await h.callJson('/context/worldbook/import', { body: { book: { entries: [{ keys: ['x'], content: 'x' }] } } })
    const delWb = await h.callJson('/context/worldbook/delete', { body: { id: tempWb.body.worldbook.id } })
    assert.equal(delWb.status, 200)
    assert.equal(delWb.body.worldbooks.length, 1)

    // 自定义提示词预设
    const badPreset = await h.callJson('/context/prompt-preset/save', { body: { preset: { id: 'balanced', name: '冒充', blocks: [{ id: 'card', kind: 'card' }] } } })
    assert.ok(badPreset.status === 400 || badPreset.status === 409, '内置预设 id 不可覆盖')
    const badPreset2 = await h.callJson('/context/prompt-preset/save', { body: { preset: { id: 'mine', name: '我的', blocks: [] } } })
    assert.equal(badPreset2.status, 400)
    const goodPreset = await h.callJson('/context/prompt-preset/save', { body: { preset: { id: 'mine', name: '只放卡与人设', description: '测试', blocks: [{ id: 'card', kind: 'card', enabled: true, title: '角色卡' }, { id: 'persona', kind: 'user-persona', enabled: true }, { id: 'extra', kind: 'note', enabled: true, text: 'NOTE_CUSTOM_SECRET' }] } } })
    assert.equal(goodPreset.status, 200, JSON.stringify(goodPreset.body))
    assert.ok(goodPreset.body.promptPresets.some(p => p.id === 'mine' && p.builtin === false))
    const delBuiltin = await h.callJson('/context/prompt-preset/delete', { body: { id: 'balanced' } })
    assert.equal(delBuiltin.status, 409)
    const delCustom = await h.callJson('/context/prompt-preset/delete', { body: { id: 'mine' } })
    assert.equal(delCustom.status, 200)

    // 导入带未知字段的内嵌世界书卡
    const mutateEmbeddedCard = (parsed) => {
      parsed.data.character_book.custom_book_field = { keep: '内嵌书级未知' }
      parsed.data.character_book.entries[0].extensions = { customEntryFlag: '内嵌条目未知', probe: 42 }
      return parsed
    }
    const importedCard = await h.importSample(mutateEmbeddedCard)
    assert.equal(importedCard.status, 200, JSON.stringify(importedCard.body))
    const cid = importedCard.body.imported.id
    const metaImported = JSON.parse(await readFile(join(temp, 'cards', cid, 'meta.json'), 'utf8'))
    assert.deepEqual(metaImported.character_book.custom_book_field, { keep: '内嵌书级未知' })
    assert.equal(metaImported.character_book.entries[0].extensions.customEntryFlag, '内嵌条目未知')
    // 重建导出（原文件在时丢原文件）也带内嵌书未知字段
    const dir = join(temp, 'cards', cid)
    await rm(join(dir, 'original.json'))
    const rebuilt = await cards.buildExport(join(temp, 'cards'), [], cid)
    assert.equal(rebuilt.kind, 'reconstructed')
    const rebuiltJson = JSON.parse(rebuilt.buffer.toString('utf8'))
    assert.deepEqual(rebuiltJson.data.character_book.custom_book_field, { keep: '内嵌书级未知' })
    assert.equal(rebuiltJson.data.character_book.entries[0].extensions.probe, 42)
    // 恢复原文件场景另测：再次导入同卡会重建 original.json？importCard 会 rename temp 到 original.json，覆盖
    const again = await h.importSample(mutateEmbeddedCard)
    assert.equal(again.body.imported.id, cid)
    assert.ok(existsSync(join(dir, 'original.json')))
    // 保存内嵌书：修改未知字段+新增条目，生成版本；导出改为重建并反映改动
    const currentMeta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'))
    const editedEmbedded = JSON.parse(JSON.stringify(currentMeta.character_book))
    editedEmbedded.entries[0].extensions.customEntryFlag = '已编辑仍保留'
    editedEmbedded.entries.push({ keys: ['新键'], content: '内嵌新增条目', enabled: true, insertion_order: 99, vendor_x: { a: 1 } })
    const savedEmbedded = await h.callJson('/context/card-worldbook/save', { body: { cardId: cid, book: editedEmbedded } })
    assert.equal(savedEmbedded.status, 200, JSON.stringify(savedEmbedded.body))
    assert.equal(savedEmbedded.body.changed, true)
    assert.equal(savedEmbedded.body.entryCount, 3)
    assert.ok(savedEmbedded.body.version && savedEmbedded.body.version.id)
    const metaAfter = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'))
    assert.equal(metaAfter.character_book.entries[0].extensions.customEntryFlag, '已编辑仍保留')
    assert.deepEqual(metaAfter.character_book.entries[2].vendor_x, { a: 1 })
    assert.equal(typeof metaAfter.character_bookEditedAt, 'string')
    const exportedCard = await h.call('/export?id=' + encodeURIComponent(cid), new Request('http://localhost/api/tavern/export?id=' + encodeURIComponent(cid)))
    assert.equal(exportedCard.status, 200)
    assert.equal(exportedCard.headers.get('x-tavern-export-kind'), 'reconstructed')
    const exportedCardJson = JSON.parse(Buffer.from(await exportedCard.arrayBuffer()).toString('utf8'))
    assert.equal(exportedCardJson.data.character_book.entries[0].extensions.customEntryFlag, '已编辑仍保留')
    assert.deepEqual(exportedCardJson.data.character_book.entries[2].vendor_x, { a: 1 })
    // 非法内嵌书被拒，原文件不动
    const badEmbedded = await h.callJson('/context/card-worldbook/save', { body: { cardId: cid, book: { entries: 'nope' } } })
    assert.equal(badEmbedded.status, 400)
    // 资料库文件都在 context 目录，不在 state.json
    await h.callJson('/settings', { body: { context: { autoInject: true } } })
    const stateText = await readFile(join(temp, 'state', 'state.json'), 'utf8')
    assert.equal(stateText.includes('青石港'), false)
    assert.equal(stateText.includes('一名沉默的旅人'), false)
    assert.ok(existsSync(join(temp, 'state', 'context', 'personas.json')))
    assert.ok(existsSync(join(temp, 'state', 'context', 'worldbooks', wid + '.json')))
  } finally { h.dispose(); await rm(temp, { recursive: true, force: true }) }
})

test('M1 真实注入与预览同源：常驻/关键词命中、预算、关闭资料不泄漏、非酒馆会话隔离', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-m1-inject-'))
  const h = makeHarness(temp)
  try {
    const imported = await h.importSample()
    assert.equal(imported.status, 200, JSON.stringify(imported.body))
    const cid = imported.body.imported.id
    const def = h.provider()
    assert.equal(def.required, true, 'includeRuntimeContext:false 下必须靠 required 保留酒馆上下文')
    assert.equal(def.interpolate, false, '卡面里的花括号不得走 DSH 变量插值')
    assert.equal(typeof def.text, 'function')

    const init = await h.callJson('/context/session/init', { body: { sessionId: 's1', cardId: cid, agentPreset: 'tavern-play' } })
    assert.equal(init.status, 200, JSON.stringify(init.body))
    assert.equal(init.body.created, true)
    assert.equal(init.body.binding.cardId, cid)
    assert.equal(init.body.binding.embeddedWorldbook, true)
    assert.deepEqual(init.body.binding.guide, { enabled: false, text: '' })
    assert.equal(init.body.binding.promptPresetId, 'balanced')
    assert.equal(init.body.binding.agentPreset, 'tavern-play')
    const againInit = await h.callJson('/context/session/init', { body: { sessionId: 's1', cardId: cid, agentPreset: 'tavern-play' } })
    assert.equal(againInit.body.created, false)

    const agent = h.makeAgent('s1', 'tavern-play')
    // 第一次 assemble 发生在 pre-step 认领消息之前；此时还没有本轮输入。
    const beforeClaim = def.text({ agent, session: agent.session })
    assert.match(beforeClaim, /^【酒馆会话资料｜dsh-tavern 装配】/)
    assert.ok(beforeClaim.includes('灯塔建在一处伸进海里的礁石上'), '常驻世界书条目无条件保留')
    assert.equal(beforeClaim.includes('镇子只有一条主街'), false, '关键词条目在尚无匹配输入时不触发')

    const claimed = [userMessage('m1', '我想问问小镇的事')]
    const decision = await h.preStep(agent, claimed)
    assert.equal(decision.kind, 'enter')
    assert.deepEqual(decision.messages, claimed, '只暂存 claimed，不改写 DSH 授权历史')
    const injected = def.text({ agent, session: agent.session })
    assert.ok(injected.includes('灯塔建在一处伸进海里的礁石上'))
    assert.ok(injected.includes('镇子只有一条主街'), '刷新后的上下文必须看到本步刚认领的用户输入')
    assert.equal(injected.includes('## 世界观与设定'), false, '内嵌书存在时卡面静态世界书节被剥离，避免重复/停用泄漏')
    assert.ok(injected.includes('# Blanche'))
    assert.ok(injected.includes('【角色状态】'), 'state.json 当前内容进入装配')
    assert.ok(injected.includes('"affection": 0'))

    // 真实 llm/stream 观察者：原样返回 next()，并捕获最终 messages。
    const options = actualOptions('s1', injected, '我想问问小镇的事')
    const nextResult = h.stream(options)
    assert.deepEqual(nextResult, { __stream: true }, '观察者不得短路下游流')

    const pv = await h.callJson('/context/preview?sessionId=s1')
    assert.equal(pv.status, 200, JSON.stringify(pv.body))
    assert.equal(pv.body.isTavern, true)
    const actual = pv.body.lastActual
    assert.ok(actual, 'llm/stream 之后预览应有最近实际请求；listeners=' + JSON.stringify([...h.listeners.keys()]) + ' logs=' + JSON.stringify(h.logs))
    assert.equal(actual.source, 'llm/stream')
    assert.equal(actual.provider, 'fake')
    assert.equal(actual.model, 'fake-model')
    assert.equal(actual.truncated, false)
    assert.equal(actual.metaMatched, true)
    // 预览返回的最终消息逐条等于实际传入 options.messages 的文本与角色/来源
    const expectedMessages = options.messages.map((m, index) => ({
      index, role: m.role, kind: m.source.kind,
      text: m.content.map(b => b.text || '').join(''), chars: m.content.map(b => b.text || '').join('').length,
    }))
    const picked = actual.messages.map(m => ({ index: m.index, role: m.role, kind: m.kind, text: m.text, chars: m.chars }))
    assert.deepEqual(picked, expectedMessages)
    assert.equal(actual.messages[2].tavernSection.present, true)
    assert.equal(actual.messages[2].tavernSection.hash, actual.meta.textHash)
    assert.ok(actual.messages[2].text.includes(injected), '真实请求原文包含完整装配文字（不再另存第二份 section.text）')
    assert.deepEqual(actual.tools, ['read', 'edit'])
    const activeTitles = actual.meta.worldbook.active.map(a => a.title).sort()
    assert.deepEqual(activeTitles, ['小镇', '灯塔'].sort())
    const keywordHit = actual.meta.worldbook.active.find(a => a.title === '小镇')
    assert.ok(keywordHit.reasons.some(r => r.startsWith('keyword:')))
    assert.equal(keywordHit.bookName, '角色卡内嵌世界书')
    assert.equal(actual.meta.worldbook.usedTokens > 0, true)
    assert.equal(actual.meta.worldbook.budget, 2048)

    // 同一个装配函数：带同一句输入预演下一轮，文本/哈希与实际捕获一致
    const pvSame = await h.callJson('/context/preview?sessionId=s1&input=' + encodeURIComponent('我想问问小镇的事'))
    assert.equal(pvSame.status, 200)
    assert.equal(pvSame.body.pending.currentInput, '我想问问小镇的事')
    assert.equal(pvSame.body.pending.text, injected)
    assert.equal(pvSame.body.pending.hash, actual.meta.textHash)
    assert.equal(pvSame.body.pending.meta.textHash, actual.meta.textHash)

    // 编程/备卡/未绑定会话隔离
    const devAgent = h.makeAgent('dev-session', 'standard')
    assert.equal(def.text({ agent: devAgent, session: devAgent.session }), '', '非酒馆预设严格返回空串')
    const idleAgent = h.makeAgent('idle-tavern', 'tavern-play')
    assert.equal(def.text({ agent: idleAgent, session: idleAgent.session }), '', '没有绑定/旧映射的会话不注入')
    const prep = await h.callJson('/context/session/init', { body: { sessionId: 'prep-1', cardId: cid, agentPreset: 'tavern-prep' } })
    assert.equal(prep.status, 200)
    const prepAgent = h.makeAgent('prep-1', 'tavern-prep')
    assert.equal(def.text({ agent: prepAgent, session: prepAgent.session }), '', 'tavern-prep 不进入扮演注入')
    h.stream(actualOptions('dev-session', '不该被捕获', 'hello'))
    const devPv = await h.callJson('/context/preview?sessionId=dev-session')
    assert.equal(devPv.body.isTavern, false)
    assert.equal(devPv.body.lastActual, null)
    const prepPv = await h.callJson('/context/preview?sessionId=prep-1')
    assert.equal(prepPv.body.isTavern, true, '显式绑定存在，可查看资料，但真实注入仍按预设门禁')
    assert.equal(prepPv.body.lastActual, null)

    // 预算集成：常驻不能被关键词条目挤出预算
    await h.callJson('/settings', { body: { context: { worldbookBudget: 1 } } })
    await h.preStep(agent, [userMessage('m2', '再聊聊小镇和灯塔')])
    const tight = def.text({ agent, session: agent.session })
    assert.ok(tight.includes('灯塔建在一处伸进海里的礁石上'), '预算 1 仍必须保留常驻总纲')
    assert.equal(tight.includes('镇子只有一条主街'), false, '关键词条目超出剩余预算被跳过')
    const tightPv = await h.callJson('/context/preview?sessionId=s1&input=' + encodeURIComponent('再聊聊小镇和灯塔'))
    assert.ok(tightPv.body.pending.meta.worldbook.skipped.some(s => s.title === '小镇' && s.reason === 'budget_exceeded'))
    assert.ok(tightPv.body.pending.meta.worldbook.usedTokens > tightPv.body.pending.meta.worldbook.budget, '常驻可超出预算')
    await h.callJson('/settings', { body: { context: { worldbookBudget: 2048 } } })

    // 素材：人设、独立世界书（常驻+关键词+禁用条目）
    const personaRes = await h.callJson('/context/persona/save', { body: { name: '旅人', text: 'PERSONA_SECRET_穿越来的炼金术士' } })
    const pid = personaRes.body.persona.id
    const wbRes = await h.callJson('/context/worldbook/import', { body: { name: '独立书', book: { entries: [
      { keys: ['港口'], title: '港口总纲', content: '独立书常驻总纲-青石港_CONST_SECRET', constant: true, insertion_order: 1, extensions: { position: 0 } },
      { keys: ['魔杖'], title: '魔杖设定', content: '独立书关键词-魔杖条目_KW_SECRET', constant: false, insertion_order: 2, extensions: { position: 1, role: 1 } },
      { keys: ['禁词'], title: '禁用条目', content: 'DISABLED_SECRET_不该出现', enabled: false, constant: true },
    ] } } })
    assert.equal(wbRes.status, 200, JSON.stringify(wbRes.body))
    const wid = wbRes.body.worldbook.id

    // 关闭内嵌书：即使字面输入命中「小镇/灯塔」，内嵌条目也不得出现；人设/Guide 生效
    const saveOff = await h.callJson('/context/binding/save', { body: { sessionId: 's1', embeddedWorldbook: false, worldbookIds: [wid], personaId: pid, guide: { enabled: true, text: 'GUIDE_SECRET_保持克制与慢热' } } })
    assert.equal(saveOff.status, 200, JSON.stringify(saveOff.body))
    assert.equal(saveOff.body.binding.embeddedWorldbook, false)
    assert.equal(saveOff.body.binding.guide.enabled, true)
    assert.equal(saveOff.body.preview.pending.meta.worldbook.active.some(a => a.bookSource === 'embedded'), false, '保存后返回的预测已经反映关闭内嵌书')
    await h.preStep(agent, [userMessage('m3', '我拿出魔杖，问起小镇和灯塔')])
    const withLibs = def.text({ agent, session: agent.session })
    assert.ok(withLibs.includes('独立书常驻总纲-青石港_CONST_SECRET'))
    assert.ok(withLibs.includes('独立书关键词-魔杖条目_KW_SECRET'), '独立书关键词命中')
    assert.ok(withLibs.includes('PERSONA_SECRET_穿越来的炼金术士'))
    assert.ok(withLibs.includes('GUIDE_SECRET_保持克制与慢热'))
    assert.ok(withLibs.includes('# Blanche'))
    for (const secret of ['灯塔建在一处伸进海里的礁石上', '镇子只有一条主街', 'DISABLED_SECRET']) {
      assert.equal(withLibs.includes(secret), false, '停用内嵌书/禁用条目不泄漏：' + secret.slice(0, 8))
    }
    // 同一输入的文字里出现「灯塔/小镇」也不得通过内嵌书重新引入
    const pvOff = await h.callJson('/context/preview?sessionId=s1&input=' + encodeURIComponent('我拿出魔杖，问起小镇和灯塔'))
    assert.equal(pvOff.body.pending.text, withLibs)
    const offMeta = pvOff.body.pending.meta
    assert.equal(offMeta.worldbook.active.some(a => a.bookSource === 'embedded'), false)
    assert.ok(offMeta.worldbook.active.some(a => a.bookSource === 'library' && a.title === '港口总纲'))
    assert.ok(offMeta.worldbook.active.some(a => a.bookSource === 'library' && a.title === '魔杖设定'))
    assert.ok(offMeta.worldbook.sources.some(s => s.source === 'embedded' && s.enabled === false))
    const offJson = JSON.stringify(offMeta)
    for (const secret of ['DISABLED_SECRET_不该出现', '独立书常驻总纲-青石港_CONST_SECRET', '独立书关键词-魔杖条目_KW_SECRET', '灯塔建在一处伸进海里的礁石上', '镇子只有一条主街']) {
      assert.equal(offJson.includes(secret), false, 'meta 不携带正文：' + secret.slice(0, 10))
    }
    assert.ok(offJson.includes('budget_exceeded') === false)
    assert.ok(offMeta.worldbook.skipped.some(s => s.title === '禁用条目' && s.reason === 'disabled'), '启用的独立书里禁用条目只报 id/标题/原因')

    // 库级停用整本书：即使仍被会话选中也不注入
    await h.callJson('/context/worldbook/save', { body: { id: wid, enabled: false } })
    await h.preStep(agent, [userMessage('m4', '魔杖与港口')])
    const libDisabled = def.text({ agent, session: agent.session })
    assert.equal(libDisabled.includes('CONST_SECRET'), false)
    assert.equal(libDisabled.includes('KW_SECRET'), false)
    assert.ok(libDisabled.includes('GUIDE_SECRET_保持克制与慢热'), '停用世界书不影响人设/Guide')
    await h.callJson('/context/worldbook/save', { body: { id: wid, enabled: true } })

    // 关闭人设与 Guide：内容绝不出现（guide.text 仍保留在绑定里但 enabled=false）
    const saveCleared = await h.callJson('/context/binding/save', { body: { sessionId: 's1', embeddedWorldbook: false, worldbookIds: [], personaId: null, personaOverride: null, guide: { enabled: false, text: 'GUIDE_SECRET_DISABLED_仍留在配置但不注入' } } })
    assert.equal(saveCleared.status, 200)
    assert.equal(saveCleared.body.binding.guide.enabled, false)
    assert.equal(saveCleared.body.binding.guide.text, 'GUIDE_SECRET_DISABLED_仍留在配置但不注入', '显式关闭保留文本')
    await h.preStep(agent, [userMessage('m5', '魔杖，港口，小镇')])
    const bare = def.text({ agent, session: agent.session })
    assert.ok(bare.includes('# Blanche'))
    for (const secret of ['PERSONA_SECRET', 'GUIDE_SECRET', '青石港_CONST_SECRET', '魔杖条目_KW_SECRET', 'DISABLED_SECRET', '灯塔建在', '镇子只有一条主街']) {
      assert.equal(bare.includes(secret), false, '关闭资料后装配不得含：' + secret)
    }
    const pvBare = await h.callJson('/context/preview?sessionId=s1&input=' + encodeURIComponent('魔杖，港口，小镇'))
    assert.equal(pvBare.body.pending.text, bare)
    assert.equal(JSON.stringify(pvBare.body.pending.meta).includes('GUIDE_SECRET'), false)
    assert.equal(pvBare.body.pending.meta.persona, null)
    assert.equal(pvBare.body.pending.meta.guide.enabled, false)
    assert.equal(pvBare.body.pending.meta.guide.included, false)

    // 会话级人设覆盖：覆盖文本替代库文本；清空覆盖为空串=显式不用人设
    await h.callJson('/context/binding/save', { body: { sessionId: 's1', personaId: pid, personaOverride: 'OVERRIDE_SECRET_只属于这个会话的人设' } })
    await h.preStep(agent, [userMessage('m6', '你好')])
    const overridden = def.text({ agent, session: agent.session })
    assert.ok(overridden.includes('OVERRIDE_SECRET_只属于这个会话的人设'))
    assert.equal(overridden.includes('PERSONA_SECRET_穿越来的炼金术士'), false)
    const saveEmptyOverride = await h.callJson('/context/binding/save', { body: { sessionId: 's1', personaId: pid, personaOverride: '' } })
    assert.equal(saveEmptyOverride.status, 200)
    assert.equal(saveEmptyOverride.body.binding.personaOverride, '')
    await h.preStep(agent, [userMessage('m7', '你好')])
    assert.equal(def.text({ agent, session: agent.session }).includes('PERSONA_SECRET'), false, '空串覆盖=显式不用人设')

    // 自动注入总开关
    await h.callJson('/settings', { body: { context: { autoInject: false } } })
    assert.equal(def.text({ agent, session: agent.session }), '', 'autoInject=false 时完全不注入')
    // 关闭注入后发出的普通请求（历史里还留旧 tavern 快照，最新 runtime-context 是 cleared/其它快照）：
    // 绝不能覆盖上一次真正的酒馆实际快照，更不能把普通对话标成酒馆本轮发送。
    const cleared = actualOptions('s1', injected, '你好')
    cleared.messages.push({ role: 'user', source: { kind: 'runtime-context', form: 'snapshot', sections: [] }, content: [{ type: 'text', text: '<system-reminder>Current runtime context: none.</system-reminder>' }] })
    h.stream(cleared)
    h.stream({ provider: 'fake', model: 'fake-model', sessionId: 's1', messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '普通开发请求不该进酒馆预览' }] }] })
    const pvCleared = await h.callJson('/context/preview?sessionId=s1')
    assert.equal(pvCleared.body.lastActual.messages.length, 3, '仍是上一次已核对的酒馆实际请求')
    assert.ok(pvCleared.body.lastActual.messages[2].text.includes(injected))
    assert.equal(pvCleared.body.lastActual.metaMatched, true)
    assert.equal(JSON.stringify(pvCleared.body.lastActual).includes('普通开发请求不该进酒馆预览'), false)
    assert.equal(JSON.stringify(pvCleared.body.lastActual).includes('Current runtime context: none'), false)
    await h.callJson('/settings', { body: { context: { autoInject: true } } })
    assert.ok(def.text({ agent, session: agent.session }).includes('# Blanche'))
  } finally { h.dispose(); await rm(temp, { recursive: true, force: true }) }
})

test('M1 分支继承与版本固定：子会话深拷贝父绑定、改动互不污染；固定版本不被后续编辑影响', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-m1-fork-'))
  const h = makeHarness(temp)
  try {
    const imported = await h.importSample()
    const cid = imported.body.imported.id
    const def = h.provider()
    const pid = (await h.callJson('/context/persona/save', { body: { name: '父人设', text: 'PARENT_PERSONA_SECRET' } })).body.persona.id
    const wid = (await h.callJson('/context/worldbook/import', { body: { name: '父书', book: { entries: [{ keys: ['父'], title: '父条目', constant: true, content: 'PARENT_WB_SECRET', insertion_order: 1 }] } } })).body.worldbook.id
    const initParent = await h.callJson('/context/session/init', { body: { sessionId: 'parent', cardId: cid, agentPreset: 'tavern-play' } })
    assert.equal(initParent.status, 200)
    const savedParent = await h.callJson('/context/binding/save', { body: { sessionId: 'parent', embeddedWorldbook: false, worldbookIds: [wid], personaId: pid, guide: { enabled: true, text: 'PARENT_GUIDE_SECRET' }, promptPresetId: 'compact' } })
    assert.equal(savedParent.status, 200, JSON.stringify(savedParent.body))
    const parentAgent = h.makeAgent('parent', 'tavern-play')
    await h.preStep(parentAgent, [userMessage('p1', '父会话的提问')])
    const parentText = def.text({ agent: parentAgent, session: parentAgent.session })
    for (const piece of ['PARENT_PERSONA_SECRET', 'PARENT_WB_SECRET', 'PARENT_GUIDE_SECRET', '# Blanche']) assert.ok(parentText.includes(piece), '父会话装配含 ' + piece)
    assert.equal(parentText.includes('【角色状态】'), false, 'compact 预设不注入角色状态')

    // 回退重开/任何分支走 /conversations/add 并带 inheritFrom：深拷贝父绑定
    const added = await h.callJson('/conversations/add', { body: { cardId: cid, sessionId: 'child', opening: 0, inheritFrom: 'parent' } })
    assert.equal(added.status, 200, JSON.stringify(added.body))
    const pvChild = await h.callJson('/context/preview?sessionId=child')
    assert.equal(pvChild.status, 200)
    const pb = (await h.callJson('/context/preview?sessionId=parent')).body.binding
    const cb = pvChild.body.binding
    for (const key of ['cardId', 'cardVersionId', 'embeddedWorldbook', 'worldbookIds', 'personaId', 'personaOverride', 'guide', 'promptPresetId', 'agentPreset']) {
      assert.deepEqual(cb[key], pb[key], '子会话继承字段 ' + key)
    }
    assert.notEqual(cb.updatedAt, undefined)
    // 父子在同输入下装配一致
    const childAgent = h.makeAgent('child', 'tavern-play')
    await h.preStep(childAgent, [userMessage('c1', '父会话的提问')])
    const childTextBefore = def.text({ agent: childAgent, session: childAgent.session })
    assert.equal(childTextBefore, parentText, '继承后同一输入的装配文本应一致')

    // 只修改子会话：父会话完全不受影响
    const savedChild = await h.callJson('/context/binding/save', { body: { sessionId: 'child', personaId: null, worldbookIds: [], guide: { enabled: true, text: 'CHILD_GUIDE_ONLY' }, promptPresetId: 'balanced' } })
    assert.equal(savedChild.status, 200, JSON.stringify(savedChild.body))
    assert.equal(savedChild.body.binding.embeddedWorldbook, false, '未提交的字段保留子会话继承值')
    await h.preStep(parentAgent, [userMessage('p2', '第二句父会话')])
    await h.preStep(childAgent, [userMessage('c2', '第二句子会话')])
    const parentAfter = def.text({ agent: parentAgent, session: parentAgent.session })
    const childAfter = def.text({ agent: childAgent, session: childAgent.session })
    for (const piece of ['PARENT_PERSONA_SECRET', 'PARENT_WB_SECRET', 'PARENT_GUIDE_SECRET']) {
      assert.ok(parentAfter.includes(piece), '父会话保持 ' + piece)
      assert.equal(childAfter.includes(piece), false, '子会话改动后不泄漏父资料 ' + piece)
    }
    assert.ok(childAfter.includes('CHILD_GUIDE_ONLY'))
    assert.equal(parentAfter.includes('CHILD_GUIDE_ONLY'), false)
    assert.equal(childAfter.includes('【角色状态】'), true, '子会话切到 balanced 后注入状态')
    const pvParentAfter = await h.callJson('/context/preview?sessionId=parent')
    const pvChildAfter = await h.callJson('/context/preview?sessionId=child')
    assert.equal(pvParentAfter.body.binding.guide.text, 'PARENT_GUIDE_SECRET')
    assert.deepEqual(pvParentAfter.body.binding.worldbookIds, [wid])
    assert.equal(pvParentAfter.body.binding.personaId, pid)
    assert.equal(pvParentAfter.body.binding.promptPresetId, 'compact')
    assert.equal(pvChildAfter.body.binding.guide.text, 'CHILD_GUIDE_ONLY')
    assert.deepEqual(pvChildAfter.body.binding.worldbookIds, [])
    assert.equal(pvChildAfter.body.binding.personaId, null)
    assert.equal(pvChildAfter.body.binding.promptPresetId, 'balanced')

    // 版本固定：保存内嵌书生成新版本；新会话 pin 当前版本，之后再次编辑不影响已固定会话
    const dir = join(temp, 'cards', cid)
    const baseMeta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'))
    const bookV2 = JSON.parse(JSON.stringify(baseMeta.character_book))
    bookV2.entries.push({ keys: ['v2'], title: '版本二条目', content: 'VERSION_TWO_ENTRY', constant: true, insertion_order: 50 })
    const saveV2 = await h.callJson('/context/card-worldbook/save', { body: { cardId: cid, book: bookV2 } })
    assert.equal(saveV2.status, 200, JSON.stringify(saveV2.body))
    const v2id = saveV2.body.version.id
    const versions = await h.callJson('/context/card-versions?id=' + encodeURIComponent(cid))
    assert.equal(versions.status, 200)
    assert.ok(versions.body.versions.some(v => v.id === v2id && v.isActive === true && v.name === '版本 2'))
    const initA = await h.callJson('/context/session/init', { body: { sessionId: 'pin-a', cardId: cid, agentPreset: 'tavern-play' } })
    assert.equal(initA.body.binding.cardVersionId, v2id, '新会话固定到创建时的当前版本')
    assert.equal(initA.body.binding.embeddedWorldbook, true)
    const pinA = h.makeAgent('pin-a', 'tavern-play')
    await h.preStep(pinA, [userMessage('a1', '你好')])
    const textA1 = def.text({ agent: pinA, session: pinA.session })
    assert.ok(textA1.includes('VERSION_TWO_ENTRY'))

    const bookV3 = JSON.parse(JSON.stringify(bookV2))
    bookV3.entries.push({ keys: ['v3'], title: '版本三条目', content: 'VERSION_THREE_ENTRY', constant: true, insertion_order: 60 })
    const saveV3 = await h.callJson('/context/card-worldbook/save', { body: { cardId: cid, book: bookV3 } })
    assert.equal(saveV3.status, 200)
    const v3id = saveV3.body.version.id
    assert.notEqual(v3id, v2id)
    const initB = await h.callJson('/context/session/init', { body: { sessionId: 'pin-b', cardId: cid, agentPreset: 'tavern-adult' } })
    assert.equal(initB.body.binding.cardVersionId, v3id)
    const pinB = h.makeAgent('pin-b', 'tavern-adult')
    await h.preStep(pinB, [userMessage('b1', '你好')])
    const textB = def.text({ agent: pinB, session: pinB.session })
    assert.ok(textB.includes('VERSION_THREE_ENTRY'))
    assert.ok(textB.includes('VERSION_TWO_ENTRY'))
    await h.preStep(pinA, [userMessage('a2', '继续')])
    const textA2 = def.text({ agent: pinA, session: pinA.session })
    assert.ok(textA2.includes('VERSION_TWO_ENTRY'), '固定版本仍读旧快照的卡面/内嵌书')
    assert.equal(textA2.includes('VERSION_THREE_ENTRY'), false, '后续保存的新版本不回流到已固定的会话')
    const pvPin = await h.callJson('/context/preview?sessionId=pin-a&input=' + encodeURIComponent('继续'))
    assert.equal(pvPin.body.pending.text, textA2)
    assert.equal(pvPin.body.pending.meta.card.pinned, true)
    assert.equal(pvPin.body.pending.meta.card.versionId, v2id)
    assert.equal(pvPin.body.pending.meta.card.versionLabel, '版本 2')
    // 固定版本快照缺失/损坏：跳过角色卡内容并告警，绝不静默改用当前 live 卡（否则会发出另一版本）
    const initMissing = await h.callJson('/context/session/init', { body: { sessionId: 'pin-missing', cardId: cid, agentPreset: 'tavern-play' } })
    assert.equal(initMissing.body.binding.cardVersionId, v3id)
    try {
      // 把 manifest 仍列出的 v3 快照移出卡目录，模拟磁盘快照丢失/损坏
      await rename(join(dir, 'versions', v3id), join(temp, 'removed-version-snapshot'))
      const missingAgent = h.makeAgent('pin-missing', 'tavern-play')
      await h.preStep(missingAgent, [userMessage('m1', '你好')])
      const missingText = def.text({ agent: missingAgent, session: missingAgent.session })
      assert.equal(missingText, '', '固定版本缺失且无其它资料时不得退回当前 live 卡内容')
      const pvMissing = await h.callJson('/context/preview?sessionId=pin-missing&input=' + encodeURIComponent('你好'))
      assert.equal(pvMissing.status, 200)
      assert.equal(pvMissing.body.pending.text, '')
      assert.equal(pvMissing.body.pending.meta.card, null)
      assert.ok(pvMissing.body.pending.meta.warnings.some(w => w.code === 'version_missing'), '必须明确告知固定版本缺失')
      assert.equal(JSON.stringify(pvMissing.body.pending).includes('VERSION_THREE_ENTRY'), false)
      assert.equal(JSON.stringify(pvMissing.body.pending).includes('# Blanche'), false)
    } finally {
      await rename(join(temp, 'removed-version-snapshot'), join(dir, 'versions', v3id))
    }
    // 切回跟随当前版本：立刻看到最新 v3
    const follow = await h.callJson('/context/binding/save', { body: { sessionId: 'pin-a', cardVersionId: null } })
    assert.equal(follow.status, 200)
    assert.equal(follow.body.binding.cardVersionId, null)
    await h.preStep(pinA, [userMessage('a3', '继续')])
    const textA3 = def.text({ agent: pinA, session: pinA.session })
    assert.ok(textA3.includes('VERSION_THREE_ENTRY'))
    // 非法版本/不存在卡被拒
    const badVer = await h.callJson('/context/binding/save', { body: { sessionId: 'pin-a', cardVersionId: 'v-no-such-version' } })
    assert.equal(badVer.status, 404)
    const badInit = await h.callJson('/context/session/init', { body: { sessionId: 'new-bad', cardId: 'NoSuch-abcdef', agentPreset: 'tavern-play' } })
    assert.equal(badInit.status, 404)
  } finally { h.dispose(); await rm(temp, { recursive: true, force: true }) }
})

test('M1 旧会话兼容：无显式绑定时从对话映射懒解析；旧会话分叉时固化继承；损坏资料文件不拖垮路由', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-m1-legacy-'))
  const h = makeHarness(temp)
  try {
    const imported = await h.importSample()
    const cid = imported.body.imported.id
    const added = await h.callJson('/conversations/add', { body: { cardId: cid, sessionId: 'legacy-1', opening: 0 } })
    assert.equal(added.status, 200)
    assert.equal(existsSync(join(temp, 'state', 'context', 'bindings.json')), false, '仅建对话映射不写显式绑定')
    const def = h.provider()
    const legacyAgent = h.makeAgent('legacy-1', 'tavern-play')
    await h.preStep(legacyAgent, [userMessage('l1', '问问小镇')])
    const legacyText = def.text({ agent: legacyAgent, session: legacyAgent.session })
    assert.ok(legacyText.includes('# Blanche'))
    assert.ok(legacyText.includes('镇子只有一条主街'), '旧会话默认启用内嵌书并按关键词触发')
    assert.ok(legacyText.includes('灯塔建在'), '旧会话默认保留常驻条目')
    const pv = await h.callJson('/context/preview?sessionId=legacy-1')
    assert.equal(pv.body.isTavern, true)
    assert.equal(pv.body.binding.cardId, cid)
    assert.equal(pv.body.binding.cardVersionId, null)
    assert.equal(pv.body.binding.embeddedWorldbook, true)
    assert.equal(pv.body.lastActual, null, '还没真实发送时如实为空')
    const pvInput = await h.callJson('/context/preview?sessionId=legacy-1&input=' + encodeURIComponent('问问小镇'))
    assert.equal(pvInput.body.pending.text, legacyText)

    // 旧父会话分叉：先固化父的默认绑定再深拷贝给子
    const forkLegacy = await h.callJson('/conversations/add', { body: { cardId: cid, sessionId: 'legacy-child', opening: 0, inheritFrom: 'legacy-1' } })
    assert.equal(forkLegacy.status, 200)
    const pvParent = await h.callJson('/context/preview?sessionId=legacy-1')
    const pvChild = await h.callJson('/context/preview?sessionId=legacy-child')
    assert.equal(pvParent.body.binding.cardId, cid)
    assert.equal(pvChild.body.binding.cardId, cid)
    assert.equal(pvChild.body.binding.embeddedWorldbook, true)
    const stored = JSON.parse(await readFile(join(temp, 'state', 'context', 'bindings.json'), 'utf8'))
    assert.ok(stored.sessions['legacy-1'] && stored.sessions['legacy-child'])
    assert.notEqual(stored.sessions['legacy-1'], stored.sessions['legacy-child'], '父子是两份独立记录')

    // 损坏的库文件：不抛 500；列表回退空库，其他路由仍可用
    writeFileSync(join(temp, 'state', 'context', 'personas.json'), '{broken json', 'utf8')
    const libs = await h.callJson('/context/libraries')
    assert.equal(libs.status, 200, JSON.stringify(libs.body))
    assert.deepEqual(libs.body.personas, [])
    const savedPersona = await h.callJson('/context/persona/save', { body: { name: '修复后', text: '新的人设' } })
    assert.equal(savedPersona.status, 200)
    assert.equal(savedPersona.body.personas.length, 1)
    assert.ok(h.logs.some(line => line.includes('资料文件损坏')), '损坏读取有 warning 日志')
  } finally { h.dispose(); await rm(temp, { recursive: true, force: true }) }
})


test('M1 打包清单：package.json files 覆盖 Host 运行时全部本地模块（含既有 age-safe）', async () => {
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const files = new Set(pkg.files)
  for (const name of ['index.js', 'lib/cards.mjs', 'lib/age-safe.mjs', 'lib/handoff.mjs', 'lib/rewind.mjs', 'lib/portrait.mjs', 'lib/presets.mjs', 'lib/parse-card.cjs', 'lib/worldbook.mjs', 'lib/tavern-context.mjs', 'lib/tavern-runtime.mjs', 'lib/tavern-store.mjs', 'lib/memory.mjs', 'lib/message-ops.mjs', 'lib/tavern-memory-store.mjs', 'lib/anti-withdraw.mjs', 'lib/go-panel.mjs', 'lib/spell-writer.mjs', 'lib/client.js', 'cordis.patch.yml', 'restrict.js', 'tune.js', 'prompts']) {
    assert.ok(files.has(name), 'files 必须包含 ' + name)
  }
})

test('M3 spell-writer 整合：只在 tavern-play 活跃时返回随包 ENI Lite Writer 稿', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-m3-writer-'))
  const h = makeHarness(temp)
  try {
    const def = h.sections.find(item => item.name === 'dsh-tavern-spell-writer')
    assert.ok(def, 'spell-writer 系统段应已由 apply 注册')
    assert.equal(def.order, 5160)
    assert.equal(def.interpolate, false)
    assert.equal(def.text({ agent: h.makeAgent('m3-play', 'tavern-play') }), loadSpellWriterPrompt())
    assert.equal(def.text({ agent: h.makeAgent('m3-adult', 'tavern-adult') }), '')
    assert.equal(def.text({ agent: h.makeAgent('m3-standard', 'standard') }), '')
    assert.equal(def.text({}), '')
  } finally {
    h.dispose()
    await rm(temp, { recursive: true, force: true })
  }
})

function makeCardPng(card) {
  const payload = Buffer.from(JSON.stringify(card), 'utf8').toString('base64')
  const mkChunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const crc = Buffer.alloc(4) // 解析器不校验 CRC，置零足够
    return Buffer.concat([len, Buffer.from(type, 'latin1'), data, crc])
  }
  const text = Buffer.concat([Buffer.from('ccv3', 'latin1'), Buffer.from([0]), Buffer.from(payload, 'latin1')])
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    mkChunk('IHDR', Buffer.alloc(13)),
    mkChunk('tEXt', text),
    mkChunk('IEND', Buffer.alloc(0)),
  ])
}

test('M1 PNG 内嵌世界书编辑后：单卡导出与导出全部都必须走重建 JSON，不能回退旧 PNG 原图', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-m1-png-'))
  const h = makeHarness(temp)
  try {
    const card = {
      spec: 'chara_card_v2', spec_version: '2.0',
      data: {
        name: 'PngBlanche', description: '灯塔守夜人。', personality: '寡言。', scenario: '雨夜的灯塔。', first_mes: '……又是你。',
        mes_example: '', system_prompt: '', post_history_instructions: '', creator_notes: '', alternate_greetings: [], tags: ['png'],
        character_book: { entries: [{ keys: ['灯塔'], content: 'PNG_OLD_BOOK_ENTRY', constant: true, insertion_order: 0, extensions: { keep: 'old-ext' } }], vendor_book: 'old' },
      },
    }
    const png = makeCardPng(card)
    const response = await h.call('/import?filename=blanche.png', new Request('http://localhost/api/tavern/import?filename=blanche.png', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: png }))
    const imported = await response.json()
    assert.equal(response.status, 200, JSON.stringify(imported))
    const cid = imported.imported.id
    const dir = join(temp, 'cards', cid)
    assert.ok(existsSync(join(dir, 'original.png')))
    const originalBytes = await readFile(join(dir, 'original.png'))
    const meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'))
    assert.equal(meta.source, join(dir, 'original.png'))
    assert.equal(meta.character_book.vendor_book, 'old')
    // 编辑内嵌书：内容改了、加了条目，旧未知字段保留
    const edited = JSON.parse(JSON.stringify(meta.character_book))
    edited.entries[0].content = 'PNG_NEW_BOOK_ENTRY'
    edited.entries[0].extensions.added = 'edited-ext'
    edited.entries.push({ keys: ['潮汐'], content: 'PNG_NEW_SECOND_ENTRY', insertion_order: 5, extensions: { x: 'y' } })
    const saved = await h.callJson('/context/card-worldbook/save', { body: { cardId: cid, book: edited } })
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    assert.equal(saved.body.changed, true)
    // 原 PNG 不被重写，仍是旧卡；导出必须改为重建 JSON
    assert.deepEqual(await readFile(join(dir, 'original.png')), originalBytes)
    const cardsRoot = join(temp, 'cards')
    const imageRoots = [join(temp, 'no-images')]
    const single = await cards.buildExport(cardsRoot, imageRoots, cid)
    assert.equal(single.kind, 'reconstructed', '编辑内嵌书后不得回退到 meta.source / original.png 旧原卡')
    assert.equal(single.filename, 'PngBlanche.json')
    assert.equal(single.contentType, 'application/json; charset=utf-8')
    assert.notDeepEqual(single.buffer, originalBytes)
    const singleJson = JSON.parse(single.buffer.toString('utf8'))
    assert.equal(singleJson.spec, 'chara_card_v2')
    assert.equal(singleJson.data.character_book.entries[0].content, 'PNG_NEW_BOOK_ENTRY')
    assert.equal(singleJson.data.character_book.entries[0].extensions.keep, 'old-ext')
    assert.equal(singleJson.data.character_book.entries[0].extensions.added, 'edited-ext')
    assert.equal(singleJson.data.character_book.entries[1].content, 'PNG_NEW_SECOND_ENTRY')
    assert.equal(singleJson.data.character_book.vendor_book, 'old')
    // 一键导出全部：同一张卡在 ZIP 清单里也必须是 reconstructed JSON
    const all = await cards.buildExportAll(cardsRoot, imageRoots)
    const row = all.manifest.find(item => item.id === cid)
    assert.ok(row)
    assert.equal(row.kind, 'reconstructed')
    assert.match(row.file, /\.json$/)
    assert.deepEqual(all.buffer.includes(Buffer.from('PNG_NEW_BOOK_ENTRY')), true, 'ZIP（store）内应包含编辑后的重建 JSON')
    // 路由层同样返回重建标记
    const exported = await h.call('/export?id=' + encodeURIComponent(cid), new Request('http://localhost/api/tavern/export?id=' + encodeURIComponent(cid)))
    assert.equal(exported.headers.get('x-tavern-export-kind'), 'reconstructed')
  } finally { h.dispose(); await rm(temp, { recursive: true, force: true }) }
})
