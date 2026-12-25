import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as plugin from '../index.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const sample = join(root, 'test', 'fixtures', 'sample-card.json')

function makeHarness(temp) {
  const routes = new Map()
  const effects = []
  const services = {
    llm: { stream() { throw new Error('not used') } },
    modelController: { async catalog() { return { default: { provider: 'fake', model: 'fake-model' }, groups: [{ id: 'fake', name: 'Fake', models: [{ id: 'fake-model', name: 'Fake Model' }] }], failures: [] } } },
    workspaceRegistry: { list: () => [{ id: 'ws-tavern', path: 'E:\\酒馆', title: '酒馆' }] },
    agentPresets: { list: async () => [{ id: 'tavern-play', name: 'Tavern Play' }, { id: 'tavern-prep', name: 'Tavern Prep' }] },
    sessionController: { async create() { return { ok: true } } },
  }
  const ctx = {
    logger() { return { info() {}, warn() {} } },
    effect(fn) { const d = fn(); effects.push(typeof d === 'function' ? d : () => {}); return () => {} },
    on() { return () => {} },
    get(key) { return services[key] },
    inject(deps, cb) { if (deps.includes('webServer')) return; if (deps.includes('sessionController')) cb(ctx) },
    connection: { fetch: { register(def) { routes.set(def.path, def); return () => routes.delete(def.path) } } },
  }
  plugin.apply(ctx, {
    stateFile: join(temp, 'state', 'state.json'),
    cardsRoot: join(temp, 'cards'),
    incomingDir: join(temp, 'incoming'),
    backupsRoot: join(temp, 'backups'),
    imageRoots: [join(temp, 'no-images')],
  })
  async function callJson(route, options = {}) {
    const def = routes.get('/api/tavern' + route.split('?')[0])
    assert.ok(def, 'route registered: ' + route)
    const init = { method: options.method || (options.body !== undefined ? 'POST' : 'GET'), headers: { 'content-type': 'application/json' } }
    if (options.body !== undefined) init.body = JSON.stringify(options.body)
    const response = await def.fetch(new Request('http://localhost/api/tavern' + route, init))
    return { status: response.status, body: await response.json() }
  }
  return { routes, callJson, dispose() { for (const d of effects.reverse()) { try { d() } catch {} } } }
}

test('Host /sanitize-age：预览不写盘、单卡落盘改名、开场与对话键迁移、同卡再跑幂等', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-age-host-'))
  const harness = makeHarness(temp)
  try {
    const def = harness.routes.get('/api/tavern/import')
    const importedRes = await def.fetch(new Request('http://localhost/api/tavern/import?filename=sample.json', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: await readFile(sample) }))
    const imported = await importedRes.json()
    assert.equal(importedRes.status, 200, JSON.stringify(imported))
    const id = imported.imported.id
    const suffix = id.slice(-7)
    const nextId = '娇妻示例' + suffix

    const dir = join(temp, 'cards', id)
    const md = (await readFile(join(dir, 'card.md'), 'utf8')).replace(/^# Blanche/m, '# 幼妻示例') + '\n## 年龄\n十六岁，还是萝莉的称呼；喜欢灯塔，其他设定不改。\n'
    await writeFile(join(dir, 'card.md'), md)
    const meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'))
    meta.name = '幼妻示例'
    meta.tags = ['幼妻', '灯塔']
    await writeFile(join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')

    const opening = await harness.callJson('/openings', { body: { id, index: 2 } })
    assert.equal(opening.status, 200)
    const conv = await harness.callJson('/conversations/add', { body: { cardId: id, sessionId: 'session-age-one', opening: 2 } })
    assert.equal(conv.status, 200)

    // 默认只处理年龄：标题/标签/萝莉等幼态词原样，不改目录
    const preview = await harness.callJson('/sanitize-age', { body: { id, dryRun: true } })
    assert.equal(preview.status, 200, JSON.stringify(preview.body))
    assert.equal(preview.body.sanitize.changed, true)
    assert.equal(preview.body.sanitize.renamed, false)
    assert.equal(preview.body.sanitize.id, id)
    assert.deepEqual(preview.body.sanitize.options, { age: true, minorTerms: false })
    assert.deepEqual(Array.from(preview.body.sanitize.files), ['card.md'])
    assert.equal(existsSync(dir), true)
    assert.equal(existsSync(join(temp, 'cards', nextId)), false)
    assert.equal(existsSync(join(temp, 'backups')), false)
    assert.equal((await readFile(join(dir, 'card.md'), 'utf8')), md)

    // 仅幼态词：不碰数字年龄，但会预览到改名与 meta 变化；仍是 dryRun 不写盘
    const termsPreview = await harness.callJson('/sanitize-age', { body: { id, dryRun: true, age: false, minorTerms: true } })
    assert.equal(termsPreview.status, 200, JSON.stringify(termsPreview.body))
    assert.equal(termsPreview.body.sanitize.changed, true)
    assert.equal(termsPreview.body.sanitize.renamed, true)
    assert.equal(termsPreview.body.sanitize.id, nextId)
    assert.deepEqual(termsPreview.body.sanitize.options, { age: false, minorTerms: true })
    assert.ok(Array.from(termsPreview.body.sanitize.files).includes('meta.json'))
    assert.equal(existsSync(dir), true)
    assert.equal(existsSync(join(temp, 'cards', nextId)), false)
    assert.equal(existsSync(join(temp, 'backups')), false)
    assert.equal((await readFile(join(dir, 'card.md'), 'utf8')), md)

    const noOptions = await harness.callJson('/sanitize-age', { body: { id, dryRun: true, age: false, minorTerms: false } })
    assert.equal(noOptions.status, 400)
    assert.equal(noOptions.body.error.code, 'tavern/sanitize-no-options')
    const badOptions = await harness.callJson('/sanitize-age', { body: { id, dryRun: true, minorTerms: 'yes' } })
    assert.equal(badOptions.status, 400)
    assert.equal(badOptions.body.error.code, 'tavern/bad-sanitize-options')

    // 两项都勾选：落盘、改名、迁移状态
    const done = await harness.callJson('/sanitize-age', { body: { id, age: true, minorTerms: true } })
    assert.equal(done.status, 200, JSON.stringify(done.body))
    assert.equal(done.body.sanitize.id, nextId)
    assert.equal(done.body.sanitize.previousId, id)
    assert.equal(existsSync(dir), false)
    assert.equal(existsSync(join(temp, 'cards', nextId)), true)
    assert.equal(done.body.cards.length, 1)
    assert.equal(done.body.cards[0].id, nextId)
    assert.equal(done.body.cards[0].name, '娇妻示例')
    assert.equal(Object.hasOwn(done.body.conversations, id), false)
    assert.equal(done.body.conversations[nextId].length, 1)
    assert.equal(done.body.conversations[nextId][0].sessionId, 'session-age-one')
    assert.equal(done.body.sanitizeHistory.count, 1)
    assert.equal(done.body.sanitizeHistory.last.scope, 'single')
    assert.equal(done.body.sanitizeHistory.last.renamed, 1)

    const persisted = JSON.parse(await readFile(join(temp, 'state', 'state.json'), 'utf8'))
    assert.equal(Object.hasOwn(persisted.openings, id), false)
    assert.equal(persisted.openings[nextId], 2)
    assert.equal(Object.hasOwn(persisted.conversations, id), false)
    assert.equal(persisted.conversations[nextId][0].sessionId, 'session-age-one')

    const card = await harness.callJson('/card?id=' + encodeURIComponent(nextId))
    assert.equal(card.status, 200)
    assert.match(card.body.content, /^# 娇妻示例/m)
    assert.match(card.body.content, /十八岁，还是娇小女性的称呼；喜欢灯塔，其他设定不改。/)
    assert.ok(!/十六岁|萝莉/.test(card.body.content))
    const backups = await readdir(join(temp, 'backups'))
    assert.ok(backups.some(name => name.includes(id) && name.includes('card.md')))
    assert.ok(backups.some(name => name.includes(id) && name.includes('meta')))
    const photoList = await harness.callJson('/photos?id=' + encodeURIComponent(nextId))
    assert.equal(photoList.status, 200)

    const again = await harness.callJson('/sanitize-age', { body: { id: nextId, dryRun: true, age: true, minorTerms: true } })
    assert.equal(again.status, 200)
    assert.equal(again.body.sanitize.changed, false)
    assert.equal(again.body.sanitize.replacements, 0)

    const protectedId = 'Denise-chan-000001'
    await mkdir(join(temp, 'cards', protectedId), { recursive: true })
    await writeFile(join(temp, 'cards', protectedId, 'card.md'), '# 占位测试卡\n\n年龄：12岁。\n')
    await writeFile(join(temp, 'cards', protectedId, 'meta.json'), JSON.stringify({ name: '占位测试卡' }, null, 2) + '\n')
    const allPreview = await harness.callJson('/sanitize-age', { body: { all: true, dryRun: true } })
    assert.equal(allPreview.status, 200, JSON.stringify(allPreview.body))
    assert.equal(allPreview.body.sanitize.skippedProtected, 1)
    assert.equal(allPreview.body.sanitize.changedCards, 0)
    assert.equal(allPreview.body.sanitize.unchanged, 1)
    assert.equal(await readFile(join(temp, 'cards', protectedId, 'card.md'), 'utf8'), '# 占位测试卡\n\n年龄：12岁。\n')

    const forbidden = await harness.callJson('/sanitize-age', { body: { id: protectedId, dryRun: true } })
    assert.equal(forbidden.status, 403)
    assert.equal(forbidden.body.error.code, 'tavern/sanitize-protected')

    const missing = await harness.callJson('/sanitize-age', { body: {} })
    assert.equal(missing.status, 404)

    // 一键回退最近一次处理：目录名、文件内容、开场与对话键全部迁回
    const undo = await harness.callJson('/sanitize-age/undo', { body: {} })
    assert.equal(undo.status, 200, JSON.stringify(undo.body))
    assert.equal(undo.body.undo.cards.length, 1)
    assert.equal(undo.body.undo.restoredFiles, 2)
    assert.equal(undo.body.undo.cards[0].id, nextId)
    assert.equal(undo.body.undo.cards[0].previousId, id)
    assert.equal(undo.body.undo.cards[0].renamed, true)
    assert.equal(undo.body.sanitizeHistory.count, 0)
    assert.equal(existsSync(join(temp, 'cards', nextId)), false)
    assert.equal(existsSync(dir), true)
    assert.equal(await readFile(join(dir, 'card.md'), 'utf8'), md)
    assert.equal(await readFile(join(dir, 'meta.json'), 'utf8'), JSON.stringify(meta, null, 2) + '\n')
    const restoredEntry = undo.body.cards.find(item => item.id === id)
    assert.ok(restoredEntry)
    assert.equal(restoredEntry.name, '幼妻示例')
    assert.ok(!undo.body.cards.some(item => item.id === nextId))
    assert.equal(Object.hasOwn(undo.body.conversations, nextId), false)
    assert.equal(undo.body.conversations[id][0].sessionId, 'session-age-one')
    const restoredState = JSON.parse(await readFile(join(temp, 'state', 'state.json'), 'utf8'))
    assert.equal(restoredState.openings[id], 2)
    assert.equal(Object.hasOwn(restoredState.openings, nextId), false)
    assert.equal(restoredState.conversations[id][0].sessionId, 'session-age-one')
    assert.equal(Object.hasOwn(restoredState.conversations, nextId), false)
    const restoredCard = await harness.callJson('/card?id=' + encodeURIComponent(id))
    assert.equal(restoredCard.status, 200)
    assert.equal(restoredCard.body.content, md)
    const undoAgain = await harness.callJson('/sanitize-age/undo', { body: {} })
    assert.equal(undoAgain.status, 404)
    assert.equal(undoAgain.body.error.code, 'tavern/nothing-to-undo')
  } finally {
    harness.dispose()
    await rm(temp, { recursive: true, force: true })
  }
})
