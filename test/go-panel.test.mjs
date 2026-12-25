import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  TAVERN_MAX_NATIVE_CARDS,
  TAVERN_PANEL_ID,
  buildTavernGoData,
  buildTavernGoErrorData,
  buildTavernGoView,
  createTavernGoActions,
  registerTavernGoPanel,
} from '../lib/go-panel.mjs'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

test('原生酒馆视图使用数据绑定，不含写死卡片内容', () => {
  const view = buildTavernGoView('zh-CN')
  assert.equal(view.type, 'stack')
  const list = view.children.find((node) => node.type === 'list')
  assert.deepEqual(list.items, { $: 'data.cards' })
  const action = view.children.find((node) => node.type === 'actions')
  assert.equal(action.items[0].action, 'refresh')
  const english = buildTavernGoView('en-US')
  assert.match(english.children[0].text, /Tavern/)
})

test('原生数据只保留有界卡片行，每行带选卡动作；空目录给出导入提示', () => {
  const cards = Array.from({ length: TAVERN_MAX_NATIVE_CARDS + 4 }, (_, i) => ({
    id: 'Blanche-' + String(i).padStart(6, '0'),
    name: '角色 ' + i,
    tags: ['奇幻', ' 灯塔 ', ''],
    greetingCount: 2 + (i % 2),
    hasArt: false,
  }))
  const data = buildTavernGoData({ cards, workspace: { presetName: '酒馆·扮演' } }, 'zh-CN')
  assert.equal(data.cardCount, String(cards.length))
  assert.equal(data.presetName, '酒馆·扮演')
  assert.equal(data.cards.length, TAVERN_MAX_NATIVE_CARDS)
  assert.equal(data.cards[0].title, '角色 0')
  assert.equal(data.cards[0].subtitle, '奇幻 · 灯塔 · 2 个开场')
  assert.equal(data.cards[0].trailing, '2 个开场')
  assert.equal(data.cards[0].action.id, 'pick-card')
  assert.equal(data.cards[0].action.args.cardId, 'Blanche-000000')
  assert.match(data.headline, /34/)
  assert.ok(JSON.stringify(data).length < 12 * 1024)
  const empty = buildTavernGoData({ cards: [], workspace: { presetId: 'tavern-play' } }, 'en-US')
  assert.equal(empty.cardCount, '0')
  assert.match(empty.hint, /Import PNG/)
  const failed = buildTavernGoErrorData(new Error('disk offline'), 'zh-CN')
  assert.deepEqual(failed.cards, [])
  assert.match(failed.headline, /失败/)
  assert.equal(failed.hint, 'disk offline')
})

test('点卡动作把加载角色名放进输入框，不自动发送，不写入用户文件', async () => {
  const state = { cards: [{ id: 'Blanche-abcdef', name: 'Blanche', tags: [], greetingCount: 3 }] }
  const actions = createTavernGoActions({ statePayload: async () => state })
  const effects = await actions['pick-card']({}, { value: { cardId: 'Blanche-abcdef' }, locale: 'zh-CN' })
  assert.deepEqual(effects[0], { type: 'insert', text: '加载 Blanche' })
  assert.equal(effects[1].type, 'toast')
  assert.ok(effects[1].text.length <= 40)
  assert.deepEqual(await actions['pick-card']({}, { value: { cardId: 'missing' }, locale: 'en' }), { toast: 'Card not found; refresh and try again' })
  assert.deepEqual(actions.refresh(), { type: 'refresh', id: TAVERN_PANEL_ID })
  const broken = createTavernGoActions({ statePayload: async () => { throw new Error('boom') } })
  assert.match((await broken['pick-card']({}, { value: { cardId: 'x' } })).toast, /boom/)
})

test('registerTavernGoPanel：没有 dshGo 桥接时静默返回，有桥接时声明 view/data/actions', async () => {
  assert.equal(registerTavernGoPanel({}, { statePayload: async () => ({ cards: [] }) }), false)
  let registered = null
  const dshGo = { panel(id, def) { registered = { id, def }; return () => {} } }
  const ok = registerTavernGoPanel({ dshGo }, { statePayload: async () => ({ cards: [{ id: 'c-123456', name: 'C', tags: [], greetingCount: 1 }] }) })
  assert.equal(ok, true)
  assert.equal(registered.id, TAVERN_PANEL_ID)
  assert.equal(registered.def.view({}, { locale: 'zh' }).type, 'stack')
  let pushed = null
  const cleanup = registered.def.data({}, (value) => { pushed = value }, { locale: 'zh' })
  assert.equal(typeof cleanup, 'function')
  await new Promise((resolve) => setImmediate(resolve))
  assert.ok(pushed)
  assert.equal(pushed.cardCount, '1')
  cleanup()
  assert.equal(typeof registered.def.actions['pick-card'], 'function')
})

test('DSH Go 清单：胶囊与面板 id 唯一且指向本插件面板', () => {
  const manifest = pkg.dshGo
  assert.equal(manifest.v, 1)
  const ids = []
  for (const items of Object.values(manifest.contributes)) for (const item of items) ids.push(item.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(manifest.contributes.panels[0].id, TAVERN_PANEL_ID)
  assert.ok(manifest.contributes.panels[0].placement.includes('plugin'))
  assert.equal(manifest.contributes['composer.actions'][0].effect.page, 'panel:' + TAVERN_PANEL_ID)
  assert.ok(pkg.files.includes('prompts'))
  assert.ok(pkg.files.includes('lib/go-panel.mjs'))
  assert.ok(pkg.files.includes('lib/spell-writer.mjs'))
})
