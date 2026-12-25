import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as plugin from '../index.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const sample = join(root, 'test', 'fixtures', 'sample-card.json')
const fakePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64')

function makeHarness(temp, initialState) {
  const routes = new Map()
  const effects = []
  const listeners = new Map()
  let finishKind = 'stop'
  const llmCalls = []
  const imageCalls = []

  class SessionController {
    async create(request) { return { ok: true, value: { agentPreset: request?.agentPreset } } }
  }
  const sc = new SessionController()
  const services = {
    llm: {
      stream(options) {
        llmCalls.push(options)
        return (async function* () {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          if (finishKind === 'max-tokens') {
            yield { type: 'text-delta', index: 0, text: '# Blanche\n## 性格\n被截断' }
            yield { type: 'finish', reason: { kind: 'max-tokens' } }
            return
          }
          if (finishKind === 'error') {
            yield { type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: 'slow down' } } }
            return
          }
          yield { type: 'text-delta', index: 0, text: String.fromCharCode(96,96,96) + 'markdown\n# Blanche\n\n## 性格\n被 AI 补充后的性格。\n' + String.fromCharCode(96,96,96) }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    },
    modelController: {
      async catalog() {
        return { default: { provider: 'fake', model: 'fake-model' }, groups: [{ id: 'fake', name: 'Fake Provider', models: [{ id: 'fake-model', name: 'Fake Model' }] }], failures: [] }
      },
    },
    workspaceRegistry: { list: () => [{ id: 'ws-tavern', path: 'E:\\酒馆', title: '酒馆' }] },
    agentPresets: { list: async () => [{ id: 'tavern-play', name: '酒馆·扮演' }, { id: 'tavern-prep', name: '酒馆·备卡' }] },
    sessionController: sc,
  }
  const ctx = {
    logger() { return { info() {}, warn() {} } },
    effect(fn) { const d = fn(); effects.push(typeof d === 'function' ? d : () => {}); return () => {} },
    on(event, fn) { if (!listeners.has(event)) listeners.set(event, []); listeners.get(event).push(fn); return () => {} },
    get(key) { return services[key] },
    inject(deps, cb) {
      if (deps.includes('webServer')) return
      if (deps.includes('sessionController')) {
        cb({ get: key => services[key], effect: fn => { const d = fn(); effects.push(typeof d === 'function' ? d : () => {}); return () => {} } })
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
    imagegen: {
      apiKey: 'test-image-key', apiBase: 'https://image.test', model: 'gpt-image-2.6-flare',
      async fetchImpl(url, init) {
        imageCalls.push({ url: String(url), init })
        return new Response(JSON.stringify({ data: [{ b64_json: fakePng.toString('base64'), revised_prompt: 'safe portrait' }] }), { status: 200, headers: { 'content-type': 'application/json' } })
      },
    },
  })
  async function call(route, request) {
    const def = routes.get('/api/tavern' + route.split('?')[0])
    assert.ok(def, 'route registered: ' + route)
    return def.fetch(request)
  }
  async function callJson(route, options = {}) {
    const headers = { 'content-type': 'application/json' }
    const init = { method: options.method || (options.body ? 'POST' : 'GET'), headers }
    if (options.body !== undefined) init.body = JSON.stringify(options.body)
    const response = await call(route, new Request('http://localhost/api/tavern' + route, init))
    return { status: response.status, body: await response.json(), response }
  }
  return {
    call, callJson, routes, sc, llmCalls, imageCalls, services,
    setFinish(kind) { finishKind = kind },
    dispose() { for (const d of effects.reverse()) { try { d() } catch {} } },
  }
}

test('Host 路由端到端：状态、开关、导入、开场、保存、AI、导出、预设门禁', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-host-'))
  const harness = makeHarness(temp)
  try {
    // 初始状态：四个开关默认值 + 工作区/预设解析
    let state = await harness.callJson('/state')
    assert.equal(state.status, 200)
    assert.deepEqual(state.body.features, { presets: true, render: true, scene: true, modelHandoff: false })
    assert.deepEqual(state.body.entries, { leftNav: true, footer: true, guide: true })
    assert.equal(state.body.workspace.workspaceId, 'ws-tavern')
    assert.equal(state.body.workspace.presetId, 'tavern-play')
    assert.equal(state.body.workspace.presetAvailable, true)
    assert.equal(state.body.workspace.presetAssigned, true)
    assert.deepEqual(state.body.cards, [])
    // 预设桥接文件：stateDir 始终写入，自定义测试目录不碰真实用户目录。
    assert.equal(await readFile(join(temp, 'state', 'cards-root.txt'), 'utf8'), join(temp, 'cards') + '\n')
    assert.ok(existsSync(join(temp, 'state', 'parse-card.cjs')))

    // 模型目录
    const models = await harness.callJson('/models')
    assert.equal(models.body.models.groups[0].id, 'fake')
    assert.deepEqual(models.body.effective, { provider: 'fake', model: 'fake-model' })

    // 设置开关：关 render，再开回；关 presets 进入门禁
    let saved = await harness.callJson('/settings', { body: { features: { render: false } } })
    assert.equal(saved.body.features.render, false)
    assert.equal(saved.body.features.scene, true)
    saved = await harness.callJson('/settings', { body: { features: { render: true } } })
    assert.equal(saved.body.features.render, true)
    let failed = await harness.callJson('/settings', { body: { features: { render: 'yes' } } })
    assert.equal(failed.status, 400)

    // 入口位置多选：可分别关闭，但不能全关
    let ent = await harness.callJson('/settings', { body: { entries: { footer: false } } })
    assert.deepEqual(ent.body.entries, { leftNav: true, footer: false, guide: true })
    ent = await harness.callJson('/settings', { body: { entries: { guide: false } } })
    assert.deepEqual(ent.body.entries, { leftNav: true, footer: false, guide: false })
    const none = await harness.callJson('/settings', { body: { entries: { leftNav: false } } })
    assert.equal(none.status, 400)
    assert.equal(none.body.error.code, 'tavern/entries-required')
    ent = await harness.callJson('/settings', { body: { entries: { footer: true, guide: true } } })
    assert.deepEqual(ent.body.entries, { leftNav: true, footer: true, guide: true })

    const okBefore = await harness.sc.create({ agentPreset: 'tavern-play' })
    assert.equal(okBefore.ok, true)
    await harness.callJson('/settings', { body: { features: { presets: false } } })
    await assert.rejects(() => harness.sc.create({ agentPreset: 'tavern-play' }), err => err.code === 'tavern/preset-disabled')
    await assert.rejects(() => harness.sc.create({ agentPreset: 'tavern-prep' }), err => err.code === 'tavern/preset-disabled')
    const other = await harness.sc.create({ agentPreset: 'standard' })
    assert.equal(other.ok, true)
    await harness.callJson('/settings', { body: { features: { presets: true } } })
    assert.equal((await harness.sc.create({ agentPreset: 'tavern-play' })).ok, true)

    // 导入
    const buffer = await readFile(sample)
    const importedRes = await harness.call('/import', new Request('http://localhost/api/tavern/import?filename=blanche-card.json', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: buffer }))
    const imported = await importedRes.json()
    assert.equal(importedRes.status, 200, JSON.stringify(imported))
    assert.ok(imported.ok)
    assert.match(imported.imported.id, /^Blanche-[0-9a-f]{6}$/)
    const id = imported.imported.id
    assert.equal(imported.cards.length, 1)
    assert.equal(imported.cards[0].hasArt, false)
    assert.equal(imported.cards[0].greetingCount, 3)

    // 读取原文 / 选开场 / 越界拒绝
    const card = await harness.callJson('/card?id=' + encodeURIComponent(id))
    assert.match(card.body.content, /^# Blanche/m)
    const opening = await harness.callJson('/openings', { body: { id, index: 2 } })
    assert.equal(opening.status, 200)
    assert.equal(opening.body.cards[0].selectedOpening, 2)
    const badOpening = await harness.callJson('/openings', { body: { id, index: 99 } })
    assert.equal(badOpening.status, 400)
    assert.equal(badOpening.body.error.code, 'tavern/bad-opening')
    const badId = await harness.callJson('/openings', { body: { id: '../escape', index: 0 } })
    assert.equal(badId.status, 404)

    // 手动保存 + 备份
    const changed = card.body.content.replace('寡言，克制', '寡言、克制、慢热')
    const saveRes = await harness.callJson('/card/save', { body: { id, content: changed } })
    assert.equal(saveRes.status, 200)
    assert.equal(saveRes.body.saved, true)
    assert.match((await harness.callJson('/card?id=' + encodeURIComponent(id))).body.content, /慢热/)
    const badSave = await harness.callJson('/card/save', { body: { id, content: 'no top heading' } })
    assert.equal(badSave.status, 400)

    // AI 补充：返回清洗后的稿，不自动写盘
    const beforeAi = (await harness.callJson('/card?id=' + encodeURIComponent(id))).body.content
    const ai = await harness.callJson('/ai-edit', { body: { id, mode: 'supplement', instruction: '补性格' } })
    assert.equal(ai.status, 200, JSON.stringify(ai.body))
    assert.equal(ai.body.text, '# Blanche\n\n## 性格\n被 AI 补充后的性格。')
    assert.deepEqual(ai.body.model, { provider: 'fake', model: 'fake-model' })
    assert.equal((await harness.callJson('/card?id=' + encodeURIComponent(id))).body.content, beforeAi)
    assert.equal(harness.llmCalls.length, 1)
    assert.match(harness.llmCalls[0].system, /AI 补充/)
    assert.match(harness.llmCalls[0].messages[0].content[0].text, /补性格/)
    assert.equal(harness.llmCalls[0].provider, 'fake')

    const noInstruction = await harness.callJson('/ai-edit', { body: { id, mode: 'modify', instruction: '  ' } })
    assert.equal(noInstruction.status, 400)
    assert.equal(noInstruction.body.error.code, 'tavern/instruction-required')
    harness.setFinish('max-tokens')
    const truncated = await harness.callJson('/ai-edit', { body: { id, mode: 'modify', instruction: '改性格' } })
    assert.equal(truncated.status, 502)
    assert.equal(truncated.body.error.code, 'tavern/ai-truncated')
    harness.setFinish('error')
    const aiErr = await harness.callJson('/ai-edit', { body: { id, mode: 'supplement' } })
    assert.equal(aiErr.status, 502)
    assert.equal(aiErr.body.error.code, 'tavern/ai-failed')
    harness.setFinish('stop')

    // AI 模型设置
    saved = await harness.callJson('/settings', { body: { ai: { provider: 'fake', model: 'fake-model' } } })
    assert.deepEqual(saved.body.ai, { provider: 'fake', model: 'fake-model' })

    // 导出：原始 JSON
    const exported = await harness.call('/export?id=' + encodeURIComponent(id), new Request('http://localhost/api/tavern/export?id=' + encodeURIComponent(id)))
    assert.equal(exported.status, 200)
    assert.equal(exported.headers.get('x-tavern-export-kind'), 'original')
    assert.equal(decodeURIComponent(exported.headers.get('x-tavern-export-name')), 'Blanche.json')
    const exportedJson = JSON.parse(Buffer.from(await exported.arrayBuffer()).toString('utf8'))
    assert.equal(exportedJson.data.name, 'Blanche')

    // 一键导出全部：ZIP，含 manifest 与卡文件
    const zipRes = await harness.call('/export-all', new Request('http://localhost/api/tavern/export-all'))
    assert.equal(zipRes.status, 200)
    assert.equal(zipRes.headers.get('x-tavern-export-kind'), 'all')
    assert.equal(zipRes.headers.get('x-tavern-export-count'), '1')
    const zipBuf = Buffer.from(await zipRes.arrayBuffer())
    assert.equal(zipBuf.readUInt32LE(0), 0x04034b50)
    assert.ok(zipBuf.includes(Buffer.from('manifest.json')))
    assert.ok(zipBuf.includes(Buffer.from('cards/Blanche.json')))

    // 批量删除：移入回收目录，并从 state.openings 清掉
    const del = await harness.callJson('/delete', { body: { ids: [id] } })
    assert.equal(del.status, 200, JSON.stringify(del.body))
    assert.deepEqual(del.body.deleted, [id])
    assert.equal(del.body.cards.length, 0)
    assert.ok(existsSync(join(del.body.trashDir, id, 'card.md')))
    const savedState = JSON.parse(await readFile(join(temp, 'state', 'state.json'), 'utf8'))
    assert.equal(Object.prototype.hasOwnProperty.call(savedState.openings, id), false)

    // 用刚才的导出 ZIP 通过压缩包导入恢复
    const zipImportRes = await harness.call('/import', new Request('http://localhost/api/tavern/import?filename=backup.zip', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: zipBuf }))
    const zipImport = await zipImportRes.json()
    assert.equal(zipImportRes.status, 200, JSON.stringify(zipImport))
    assert.ok(Array.isArray(zipImport.imported))
    assert.equal(zipImport.imported.length, 1)
    assert.equal(zipImport.cards.length, 1)
    assert.equal(zipImport.cards[0].name, 'Blanche')
    assert.deepEqual(zipImport.archive.errors, [])
    assert.ok(zipImport.archive.skipped >= 1)
    assert.ok(existsSync(join(temp, 'cards', zipImport.imported[0].id, 'card.md')))
    const restoredId = zipImport.imported[0].id
    assert.equal(restoredId, id)

    const delBad = await harness.callJson('/delete', { body: { ids: ['missing-abcdef'] } })
    assert.equal(delBad.status, 404)
    const delRestored = await harness.callJson('/delete', { body: { ids: [restoredId] } })
    assert.equal(delRestored.status, 200)
    const delEmpty = await harness.callJson('/delete', { body: { ids: [] } })
    assert.equal(delEmpty.status, 400)

    // 无效路由输入
    const badRoute = await harness.callJson('/ai-edit', { body: { id, mode: 'other' } })
    assert.equal(badRoute.status, 400)
  } finally {
    harness.dispose()
    // 门禁的 override 应被 effect disposer 还原
    assert.equal(harness.sc.create.length >= 1, true)
    await rm(temp, { recursive: true, force: true })
  }
})

test('Host 扩展：接力模型、整卡文件、照片 AI 脱敏生成与对话管理', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-ext-'))
  const harness = makeHarness(temp)
  try {
    const buffer = await readFile(sample)
    const importedRes = await harness.call('/import?filename=blanche-card.json', new Request('http://localhost/api/tavern/import?filename=blanche-card.json', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: buffer }))
    const imported = await importedRes.json()
    assert.equal(importedRes.status, 200, JSON.stringify(imported))
    const id = imported.imported.id
    assert.deepEqual(imported.handoff.opening, { provider: 'workbuddy-global', model: 'deepseek-v4.1-flash' })
    assert.deepEqual(imported.handoff.continuation, { provider: 'workbuddy-global', model: 'kimi-k3.2-flash' })
    assert.equal(imported.handoff.effort, 'off')

    // 分别指定接力模型，并拒绝坏输入
    const h1 = await harness.callJson('/settings', { body: { handoff: { opening: { provider: 'fake', model: 'fake-model' } } } })
    assert.equal(h1.status, 200)
    assert.deepEqual(h1.body.handoff.opening, { provider: 'fake', model: 'fake-model' })
    assert.deepEqual(h1.body.handoff.continuation, { provider: 'workbuddy-global', model: 'kimi-k3.2-flash' })
    const h2 = await harness.callJson('/settings', { body: { handoff: { continuation: { provider: 'workbuddy-global', model: 'other-continue' }, effort: 'high' } } })
    assert.equal(h2.status, 200)
    assert.deepEqual(h2.body.handoff.continuation, { provider: 'workbuddy-global', model: 'other-continue' })
    assert.equal(h2.body.handoff.effort, 'high')
    // 只给一半字段时保留旧值可局部更新，但显式空值必须拒绝
    const badH = await harness.callJson('/settings', { body: { handoff: { opening: { provider: 'fake', model: '' } } } })
    assert.equal(badH.status, 400)
    assert.equal(badH.body.error.code, 'tavern/bad-handoff')
    const badEffort = await harness.callJson('/settings', { body: { handoff: { effort: 'ultra' } } })
    assert.equal(badEffort.status, 400)
    const savedState = JSON.parse(await readFile(join(temp, 'state', 'state.json'), 'utf8'))
    assert.equal(savedState.handoff.opening.provider, 'fake')
    assert.equal(savedState.handoff.continuation.model, 'other-continue')
    const models = await harness.callJson('/models')
    assert.equal(models.body.handoff.effort, 'high')

    // 整卡资料：card.md + meta.json + state.json + 其他文本组成
    const bundle = await harness.callJson('/card/bundle?id=' + encodeURIComponent(id))
    assert.equal(bundle.status, 200)
    assert.match(bundle.body.cardMd, /^# Blanche/m)
    assert.equal(JSON.parse(bundle.body.metaText).name, 'Blanche')
    assert.equal(JSON.parse(bundle.body.stateText).character, 'Blanche')
    // 修改 meta.json（标签）和 state.json（好感），以及新增的其他资料
    const meta = JSON.parse(bundle.body.metaText)
    meta.tags = ['慢热', '灯塔', '已编辑元数据']
    const state = JSON.parse(bundle.body.stateText)
    state.affection = 7
    const s1 = await harness.callJson('/card/file/save', { body: { id, name: 'meta.json', content: JSON.stringify(meta, null, 2) } })
    assert.equal(s1.status, 200)
    assert.equal(s1.body.changed, true)
    const s2 = await harness.callJson('/card/file/save', { body: { id, name: 'state.json', content: JSON.stringify(state, null, 2) } })
    assert.equal(s2.status, 200)
    assert.equal(s2.body.cards[0].tags.includes('已编辑元数据'), true)
    const badJson = await harness.callJson('/card/file/save', { body: { id, name: 'meta.json', content: '{oops' } })
    assert.equal(badJson.status, 400)
    assert.equal(badJson.body.error.code, 'tavern/bad-json')
    // 结构化编辑本质写回 card.md：直接走已有的保存接口，并保留人物/世界树内容
    const cardBefore = await harness.callJson('/card?id=' + encodeURIComponent(id))
    const mdEdited = cardBefore.body.content.replace('寡言，克制', '寡言、克制、沉稳')
    const ms = await harness.callJson('/card/save', { body: { id, content: mdEdited } })
    assert.equal(ms.status, 200)
    const cardAfter = await harness.callJson('/card?id=' + encodeURIComponent(id))
    assert.match(cardAfter.body.content, /沉稳/)
    // 备份里应有旧 meta / state / card.md
    const backupNames = (await import('node:fs/promises')).readdir(join(temp, 'backups'))
    const names = await backupNames
    assert.ok(names.some(n => n.includes('meta_json')) || names.some(n => n.includes('meta.json')))
    assert.ok(names.some(n => n.includes('state_json')) || names.some(n => n.includes('state.json')))

    // 照片：初始无原图；AI 生成必须只发送脱敏外观；生成后成为封面并可删除/切回
    const p0 = await harness.callJson('/photos?id=' + encodeURIComponent(id))
    assert.equal(p0.status, 200)
    assert.equal(p0.body.hasOriginal, false)
    assert.deepEqual(p0.body.photos, [])
    const gen = await harness.callJson('/photo/generate', { body: { id, style: 'photo' } })
    assert.equal(gen.status, 200, JSON.stringify(gen.body))
    assert.equal(harness.imageCalls.length, 1)
    const sent = JSON.parse(harness.imageCalls[0].init.body)
    assert.equal(sent.model, 'gpt-image-2.6-flare')
    assert.match(sent.prompt, /成年人/)
    assert.match(sent.prompt, /二十七八岁/)
    assert.equal(/寡言|灯塔的守夜人|克制/.test(sent.prompt), true) // 安全的具体人设上下文可保留
    assert.equal(/精液|裸|色情|性交|暴力|未成年|幼女|血|杀/.test(sent.prompt), false)
    assert.equal(harness.imageCalls[0].init.headers.authorization, 'Bearer test-image-key')
    assert.equal(gen.body.photos.photos.length, 1)
    assert.equal(gen.body.photos.photos[0].isCover, true)
    assert.equal(gen.body.photos.cover, gen.body.photos.photos[0].file)
    assert.match(gen.body.generated.traits, /二十七八岁/)
    const photoId = gen.body.photos.photos[0].id
    assert.equal(gen.body.cards[0].hasArt, true) // 生成照片立即作为角色卡封面
    const fileRes = await harness.call('/photo/file?id=' + encodeURIComponent(id) + '&photo=' + encodeURIComponent(photoId), new Request('http://localhost/api/tavern/photo/file?id=' + encodeURIComponent(id) + '&photo=' + encodeURIComponent(photoId)))
    assert.equal(fileRes.status, 200)
    assert.equal(fileRes.headers.get('content-type'), 'image/png')
    assert.ok(existsSync(join(temp, 'cards', id, 'photos', gen.body.photos.photos[0].file)))
    // 第二张，再切换封面到第一张，然后删除第一张：封面随之转移或回退
    const gen2 = await harness.callJson('/photo/generate', { body: { id, style: 'watercolor' } })
    assert.equal(gen2.status, 200)
    assert.equal(gen2.body.photos.photos.length, 2)
    const secondId = gen2.body.photos.photos.find(p => p.id !== photoId).id
    assert.equal(gen2.body.photos.photos.find(p => p.id === secondId).isCover, true)
    const coverBack = await harness.callJson('/photo/cover', { body: { id, photoId } })
    assert.equal(coverBack.status, 200)
    assert.equal(coverBack.body.photos.photos.find(p => p.id === photoId).isCover, true)
    const delPhoto = await harness.callJson('/photo/delete', { body: { id, photoId } })
    assert.equal(delPhoto.status, 200)
    assert.equal(delPhoto.body.photos.photos.length, 1)
    assert.equal(delPhoto.body.photos.cover, '')
    const coverOriginal = await harness.callJson('/photo/cover', { body: { id, photoId: 'original' } })
    assert.equal(coverOriginal.status, 404)

    // 对话记录：新增、去重、排序、删除，并随角色卡删除清理
    const add1 = await harness.callJson('/conversations/add', { body: { cardId: id, sessionId: 'session-one', opening: 0 } })
    assert.equal(add1.status, 200, JSON.stringify(add1.body))
    assert.match(add1.body.conversation.id, /^conv-/)
    const c1 = add1.body.conversation.id
    const dup = await harness.callJson('/conversations/add', { body: { cardId: id, sessionId: 'session-one', opening: 0 } })
    assert.equal(dup.body.deduped, true)
    assert.equal(dup.body.conversations[id].length, 1)
    const add2 = await harness.callJson('/conversations/add', { body: { cardId: id, sessionId: 'session-two', opening: 2 } })
    const c2 = add2.body.conversation.id
    const add3 = await harness.callJson('/conversations/add', { body: { cardId: id, sessionId: 'session-three', opening: 1 } })
    const c3 = add3.body.conversation.id
    assert.deepEqual(add3.body.conversations[id].map(x => x.id), [c1, c2, c3])
    assert.equal(add3.body.conversations[id][1].opening, 2)
    const reordered = await harness.callJson('/conversations/reorder', { body: { cardId: id, ids: [c3, c1, c2] } })
    assert.equal(reordered.status, 200)
    assert.deepEqual(reordered.body.conversations[id].map(x => x.id), [c3, c1, c2])
    const badOrder = await harness.callJson('/conversations/reorder', { body: { cardId: id, ids: [c1, c2] } })
    assert.equal(badOrder.status, 400)
    const removed = await harness.callJson('/conversations/delete', { body: { cardId: id, conversationId: c1 } })
    assert.equal(removed.status, 200)
    assert.deepEqual(removed.body.conversations[id].map(x => x.id), [c3, c2])
    const delAgain = await harness.callJson('/conversations/delete', { body: { cardId: id, conversationId: c1 } })
    assert.equal(delAgain.status, 404)
    // 删卡后映射清掉
    const delCard = await harness.callJson('/delete', { body: { ids: [id] } })
    assert.equal(delCard.status, 200)
    assert.equal(Object.hasOwn(delCard.body.conversations, id), false)
    const persist = JSON.parse(await readFile(join(temp, 'state', 'state.json'), 'utf8'))
    assert.equal(Object.hasOwn(persist.conversations, id), false)
  } finally {
    harness.dispose()
    await rm(temp, { recursive: true, force: true })
  }
})

test('Host 从旧 workbuddy 默认状态升级到 v3，且不会覆盖升级后的关闭选择', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-migrate-'))
  const legacy = {
    version: 1,
    features: { presets: true, render: true, scene: true, modelHandoff: false },
    entries: { leftNav: true, footer: false, guide: true },
    workspacePath: 'E:\\酒馆',
    openings: {},
    conversations: {},
    handoff: {
      opening: { provider: 'workbuddy', model: 'deepseek-v4.1-flash' },
      continuation: { provider: 'workbuddy', model: 'kimi-k3.2-flash' },
      effort: 'off',
    },
    ai: { provider: 'workbuddy', model: 'deepseek-v4.1-flash' },
  }
  let harness = makeHarness(temp, legacy)
  try {
    const state = await harness.callJson('/state')
    assert.equal(state.status, 200)
    assert.equal(state.body.features.modelHandoff, true)
    assert.deepEqual(state.body.handoff.opening, { provider: 'workbuddy-global', model: 'deepseek-v4.1-flash' })
    assert.deepEqual(state.body.handoff.continuation, { provider: 'workbuddy-global', model: 'kimi-k3.2-flash' })
    assert.equal(state.body.handoff.effort, 'off')
    const saved = await harness.callJson('/settings', { body: { features: { modelHandoff: false } } })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.features.modelHandoff, false)
    const persisted = JSON.parse(await readFile(join(temp, 'state', 'state.json'), 'utf8'))
    assert.equal(persisted.version, 3)
    assert.equal(persisted.context.autoInject, true)
    assert.equal(persisted.features.modelHandoff, false)
  } finally {
    harness.dispose()
  }
  harness = makeHarness(temp)
  try {
    const reopened = await harness.callJson('/state')
    assert.equal(reopened.body.features.modelHandoff, false)
    assert.deepEqual(reopened.body.handoff.opening, { provider: 'workbuddy-global', model: 'deepseek-v4.1-flash' })
  } finally {
    harness.dispose()
    await rm(temp, { recursive: true, force: true })
  }
})
