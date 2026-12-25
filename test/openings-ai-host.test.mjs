import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as plugin from '../index.js'

function makeHarness(temp) {
  const routes = new Map()
  const effects = []
  const llmCalls = []
  let finishKind = 'stop'
  let streamText = '雨点敲着灯塔的玻璃。她停下手中的灯罩，侧过脸看你。\n\n“今天来得早。”'
  const services = {
    llm: {
      stream(options) {
        llmCalls.push(options)
        return (async function* () {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          if (finishKind === 'max-tokens') {
            yield { type: 'text-delta', index: 0, text: '雨点敲着灯塔的玻璃。她停下手中的灯罩，侧过脸看你。' }
            yield { type: 'finish', reason: { kind: 'max-tokens' } }
            return
          }
          yield { type: 'text-delta', index: 0, text: streamText }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    },
    modelController: {
      async catalog() {
        return {
          default: { provider: 'first', model: 'model-a' },
          groups: [
            { id: 'first', name: 'First Provider', models: [{ id: 'model-a', name: 'Model A' }] },
            { id: 'second', name: 'Second Provider', models: [{ id: 'model-b', name: 'Model B' }] },
          ],
          failures: [],
        }
      },
    },
  }
  const ctx = {
    logger() { return { info() {}, warn() {} } },
    effect(fn) { const d = fn(); effects.push(typeof d === 'function' ? d : () => {}); return () => {} },
    on() { return () => {} },
    get(key) { return services[key] },
    inject(deps, cb) { if (!deps.includes('webServer') && !deps.includes('sessionController')) cb({ get: key => services[key], effect: fn => { const d = fn(); effects.push(typeof d === 'function' ? d : () => {}); return () => {} } }) },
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
    const init = { method: options.method || (options.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json' } }
    if (options.body !== undefined) init.body = JSON.stringify(options.body)
    const response = await def.fetch(new Request('http://localhost/api/tavern' + route, init))
    return { status: response.status, body: await response.json() }
  }
  return {
    callJson, llmCalls, services,
    setFinish(kind) { finishKind = kind },
    setStreamText(text) { streamText = text },
    dispose() { for (const d of effects.reverse()) { try { d() } catch {} } },
  }
}

test('Host 创造新开场：选模型、用内置成人向预设生成、预览不写盘、保存追加到 card.md 并形成版本', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-opening-host-'))
  const harness = makeHarness(temp)
  try {
    const root = join(temp, 'cards')
    const id = 'Blanche-abcdef'
    const dir = join(root, id)
    await mkdir(dir, { recursive: true })
    const original = '# Blanche\n\n## 身份档案\n海边灯塔的守夜人，寡言克制。\n\n## 开场白\n默认开场正文。\n'
    await writeFile(join(dir, 'card.md'), original)

    const models = await harness.callJson('/models')
    assert.equal(models.status, 200)
    assert.deepEqual(models.body.openingPreset, { id: 'tavern-adult', sourceId: 'builtin', available: true, reason: '' })

    let res = await harness.callJson('/opening/generate', { body: { id, instruction: '   ', provider: 'second', model: 'model-b' } })
    assert.equal(res.status, 400)
    assert.equal(res.body.error.code, 'tavern/opening-instruction-required')
    res = await harness.callJson('/opening/generate', { body: { id, instruction: '写雨夜重逢', provider: 'missing', model: 'nope' } })
    assert.equal(res.status, 400)
    assert.equal(res.body.error.code, 'tavern/bad-ai-model')
    assert.equal(harness.llmCalls.length, 0)

    harness.setStreamText('```markdown\n开场：雨点敲着灯塔的玻璃。她停下手中的灯罩，侧过脸看你。\n\n“今天来得早。”\n```')
    const generated = await harness.callJson('/opening/generate', { body: { id, instruction: '写雨夜重逢，克制一点', provider: 'second', model: 'model-b' } })
    assert.equal(generated.status, 200, JSON.stringify(generated.body))
    assert.equal(generated.body.text, '雨点敲着灯塔的玻璃。她停下手中的灯罩，侧过脸看你。\n\n“今天来得早。”')
    assert.deepEqual(generated.body.model, { provider: 'second', model: 'model-b' })
    assert.deepEqual(generated.body.preset, { id: 'tavern-adult', sourceId: 'builtin' })
    assert.equal(harness.llmCalls.length, 1)
    const call = harness.llmCalls[0]
    assert.equal(call.provider, 'second')
    assert.equal(call.model, 'model-b')
    assert.match(call.system, /「酒馆·成人向」/)
    assert.match(call.system, /不可覆盖的边界/)
    assert.match(call.system, /只输出开场白正文/)
    assert.equal(call.messages.length, 1)
    assert.equal(call.messages[0].role, 'user')
    assert.match(call.messages.at(-1).content[0].text, /海边灯塔的守夜人/)
    assert.match(call.messages.at(-1).content[0].text, /写雨夜重逢，克制一点/)
    assert.equal(await readFile(join(dir, 'card.md'), 'utf8'), original)
    assert.equal(existsSync(join(dir, 'versions')), false)

    const saved = await harness.callJson('/opening/save', { body: { id, text: generated.body.text } })
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    assert.equal(saved.body.opening.index, 1)
    assert.equal(saved.body.opening.file, 'card.md')
    assert.equal(saved.body.opening.version.source, 'opening-ai')
    assert.equal(saved.body.version.name, '版本 2')
    const card = saved.body.cards.find(item => item.id === id)
    assert.equal(card.openings.length, 2)
    assert.equal(card.selectedOpening, 1)
    assert.equal(card.activeVersionName, '版本 2')
    assert.match(card.openings[1].text, /雨点敲着灯塔的玻璃/)
    const md = await readFile(join(dir, 'card.md'), 'utf8')
    assert.match(md, /### 备选 1\n雨点敲着灯塔的玻璃/)
    assert.match(md, /## 开场白\n默认开场正文。/)
    const versions = await harness.callJson('/versions?id=' + encodeURIComponent(id))
    assert.equal(versions.body.versions.length, 2)
    assert.equal(versions.body.versions.at(-1).source, 'opening-ai')

    harness.setFinish( 'max-tokens' )
    const truncated = await harness.callJson('/opening/generate', { body: { id, instruction: '再来一段', provider: 'first', model: 'model-a' } })
    assert.equal(truncated.status, 502)
    assert.equal(truncated.body.error.code, 'tavern/opening-truncated')
    assert.equal((await harness.callJson('/versions?id=' + encodeURIComponent(id))).body.versions.length, 2)

    const info = await harness.callJson('/models')
    assert.equal(info.body.openingPreset.available, true)
    assert.equal(info.body.openingPreset.id, 'tavern-adult')
  } finally {
    harness.dispose()
    await rm(temp, { recursive: true, force: true })
  }
})

test('Host 创造新开场：meta.alternateGreetings 生效时写回 meta.json，不覆盖 card.md，并形成版本', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-opening-meta-host-'))
  const harness = makeHarness(temp)
  try {
    const root = join(temp, 'cards')
    const id = 'Blanche-123456'
    const dir = join(root, id)
    await mkdir(dir, { recursive: true })
    const original = '# Blanche\n\n## 开场白\n默认开场。\n'
    await writeFile(join(dir, 'card.md'), original)
    await writeFile(join(dir, 'meta.json'), JSON.stringify({ name: 'Blanche', alternateGreetings: ['旧备选开场'] }, null, 2) + '\n')

    const generated = await harness.callJson('/opening/generate', { body: { id, instruction: '写一个安静的清晨', provider: 'first', model: 'model-a' } })
    assert.equal(generated.status, 200, JSON.stringify(generated.body))
    const saved = await harness.callJson('/opening/save', { body: { id, text: generated.body.text } })
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    assert.equal(saved.body.opening.file, 'meta.json')
    assert.equal(saved.body.opening.index, 2)
    const card = saved.body.cards.find(item => item.id === id)
    assert.equal(card.openings.length, 3)
    assert.equal(card.selectedOpening, 2)
    assert.equal(card.activeVersionName, '版本 2')
    assert.equal(await readFile(join(dir, 'card.md'), 'utf8'), original)
    const meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'))
    assert.equal(meta.alternateGreetings.length, 2)
    assert.equal(meta.alternateGreetings[1], generated.body.text)
    const versions = await harness.callJson('/versions?id=' + encodeURIComponent(id))
    assert.equal(versions.body.versions.length, 2)
    assert.equal(versions.body.versions.at(-1).source, 'opening-ai')
  } finally {
    harness.dispose()
    await rm(temp, { recursive: true, force: true })
  }
})
