import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    stateFile: join(temp, 'state', 'state.json'), cardsRoot: join(temp, 'cards'), incomingDir: join(temp, 'incoming'),
    backupsRoot: join(temp, 'backups'), imageRoots: [join(temp, 'no-images')],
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

test('Host 版本路由：保存自动形成版本、批量资料保存只出一版、自定义改名、预览与激活、年龄处理形成版本且回退移除', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-versions-host-'))
  const harness = makeHarness(temp)
  try {
    const def = harness.routes.get('/api/tavern/import')
    const importedRes = await def.fetch(new Request('http://localhost/api/tavern/import?filename=sample.json', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: await readFile(sample) }))
    const imported = await importedRes.json()
    assert.equal(importedRes.status, 200, JSON.stringify(imported))
    const id = imported.imported.id
    const originalMd = await readFile(join(temp, 'cards', id, 'card.md'), 'utf8')

    const initial = await harness.callJson('/versions?id=' + encodeURIComponent(id))
    assert.equal(initial.status, 200, JSON.stringify(initial.body))
    assert.equal(initial.body.versions.length, 1)
    assert.equal(initial.body.versions[0].name, '初始版本')
    const initialId = initial.body.activeId

    // 保存正文 → 自动形成版本 2 并设为当前
    const md2 = originalMd + '\n## 版本二\n这是第二个版本。\n'
    const saved = await harness.callJson('/card/save', { body: { id, content: md2 } })
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    assert.equal(saved.body.changed, true)
    assert.equal(saved.body.version.name, '版本 2')
    assert.equal(saved.body.cards[0].versionCount, 2)
    assert.equal(saved.body.cards[0].activeVersionName, '版本 2')
    const version2Id = saved.body.version.id

    // 自定义改名
    const renamed = await harness.callJson('/version/rename', { body: { id, versionId: version2Id, name: '暗夜版' } })
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body))
    assert.equal(renamed.body.renamed.name, '暗夜版')
    assert.equal(renamed.body.versions.find(v => v.id === version2Id).name, '暗夜版')
    const listed = await harness.callJson('/versions?id=' + encodeURIComponent(id))
    assert.equal(listed.body.versions.find(v => v.id === version2Id).name, '暗夜版')

    // 一次保存多份资料只形成一个版本（版本 3）
    const meta = JSON.parse(await readFile(join(temp, 'cards', id, 'meta.json'), 'utf8'))
    meta.tags = ['测试标签']
    const state = JSON.parse(await readFile(join(temp, 'cards', id, 'state.json'), 'utf8'))
    state.affection = 77
    const savedFiles = await harness.callJson('/card/files/save', { body: { id, files: [
      { name: 'meta.json', content: JSON.stringify(meta, null, 2) + '\n' },
      { name: 'state.json', content: JSON.stringify(state, null, 2) + '\n' },
    ] } })
    assert.equal(savedFiles.status, 200, JSON.stringify(savedFiles.body))
    assert.equal(savedFiles.body.changed, true)
    assert.equal(savedFiles.body.version.name, '版本 3')
    assert.equal(savedFiles.body.files.length, 2)
    const afterFiles = await harness.callJson('/versions?id=' + encodeURIComponent(id))
    assert.equal(afterFiles.body.versions.length, 3)
    const version3Id = savedFiles.body.version.id

    // 预览旧版本开场不切换当前版本
    const previewInitial = await harness.callJson('/version/preview?id=' + encodeURIComponent(id) + '&versionId=' + encodeURIComponent(initialId))
    assert.equal(previewInitial.status, 200, JSON.stringify(previewInitial.body))
    assert.equal(previewInitial.body.name, '初始版本')
    assert.equal(previewInitial.body.active, false)
    assert.equal(previewInitial.body.openings.length, 3)
    assert.equal((await harness.callJson('/card?id=' + encodeURIComponent(id))).body.content, md2)

    // 激活旧版本：正文/资料/状态恢复
    const activeInitial = await harness.callJson('/version/activate', { body: { id, versionId: initialId } })
    assert.equal(activeInitial.status, 200, JSON.stringify(activeInitial.body))
    assert.equal(activeInitial.body.version.changed, true)
    assert.equal(activeInitial.body.cards[0].activeVersionId, initialId)
    assert.equal(activeInitial.body.cards[0].activeVersionName, '初始版本')
    assert.equal((await harness.callJson('/card?id=' + encodeURIComponent(id))).body.content, originalMd)
    assert.equal(JSON.parse(await readFile(join(temp, 'cards', id, 'meta.json'), 'utf8')).tags.includes('测试标签'), false)

    // 切回自定义版本
    const activeCustom = await harness.callJson('/version/activate', { body: { id, versionId: version2Id } })
    assert.equal(activeCustom.status, 200, JSON.stringify(activeCustom.body))
    assert.equal(activeCustom.body.cards[0].activeVersionName, '暗夜版')
    assert.equal((await harness.callJson('/card?id=' + encodeURIComponent(id))).body.content, md2)
    assert.equal((await harness.callJson('/version/activate', { body: { id, versionId: version3Id } })).status, 200)
    assert.equal(JSON.parse(await readFile(join(temp, 'cards', id, 'meta.json'), 'utf8')).tags[0], '测试标签')
    assert.equal(JSON.parse(await readFile(join(temp, 'cards', id, 'state.json'), 'utf8')).affection, 77)

    // 修改出含未成年年龄的版本 4，再年龄处理形成版本 5；回退后移除版本 5 并恢复版本 4 为当前
    const md4 = md2 + '\n年龄：十六岁。\n'
    const saved4 = await harness.callJson('/card/save', { body: { id, content: md4 } })
    assert.equal(saved4.body.version.name, '版本 4')
    const sanitized = await harness.callJson('/sanitize-age', { body: { id, age: true, minorTerms: false } })
    assert.equal(sanitized.status, 200, JSON.stringify(sanitized.body))
    assert.equal(sanitized.body.sanitize.versionId !== null, true)
    const versionsAfterSanitize = await harness.callJson('/versions?id=' + encodeURIComponent(id))
    assert.equal(versionsAfterSanitize.body.versions.length, 5)
    assert.equal(versionsAfterSanitize.body.activeId, sanitized.body.sanitize.versionId)
    assert.match((await harness.callJson('/card?id=' + encodeURIComponent(id))).body.content, /年龄：十八岁/)
    const undone = await harness.callJson('/sanitize-age/undo', { body: {} })
    assert.equal(undone.status, 200, JSON.stringify(undone.body))
    const versionsAfterUndo = await harness.callJson('/versions?id=' + encodeURIComponent(id))
    assert.equal(versionsAfterUndo.body.versions.length, 4)
    assert.equal(versionsAfterUndo.body.activeId, saved4.body.version.id)
    assert.equal((await harness.callJson('/card?id=' + encodeURIComponent(id))).body.content, md4)
  } finally {
    harness.dispose()
    await rm(temp, { recursive: true, force: true })
  }
})
