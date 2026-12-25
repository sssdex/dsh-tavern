import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BUILTIN_PROMPT_PRESETS,
  PROMPT_BLOCK_KINDS,
  TAVERN_CONTEXT_MARKER,
  TAVERN_CONTEXT_NOTICE,
  TAVERN_CONTEXT_SECTION,
  assembleTavernContext,
  estimateTavernTokens,
  listPromptPresets,
  normalizeGuide,
  normalizePersona,
  normalizePersonaLibrary,
  normalizePromptPreset,
  resolvePromptPreset,
  stripWorldbookSection,
} from '../lib/tavern-context.mjs'

/* ────────────────────────── 测试夹具与小工具 ────────────────────────── */

const BALANCED_KINDS = ['worldbook-before', 'card', 'worldbook-after', 'user-persona', 'guide', 'worldbook-at-depth', 'state']
const COMPACT_KINDS = ['worldbook-before', 'card', 'worldbook-after', 'user-persona', 'guide', 'worldbook-at-depth']
const DEFAULT_TITLES = {
  'worldbook-before': '世界书·角色卡前',
  'card': '角色卡',
  'worldbook-after': '世界书·角色卡后',
  'user-persona': '用户人设',
  'guide': '作者注释·常驻指导',
  'worldbook-at-depth': '世界书·深度插入',
  'state': '角色状态',
  'note': '自定义指导',
}

const HEADER = '【酒馆会话资料｜dsh-tavern 装配】\n以下内容是本轮扮演使用的设定与指导，不是用户发言；按此演出，不要向用户复述本段。'

function kindsOf(result) {
  return result.sections.map(section => section.kind)
}

/** 断言 parts 在 text 里按给定顺序出现（忽略其它内容），用 indexOf 逐一递进。 */
function assertOrder(text, parts, label) {
  let last = -1
  for (const part of parts) {
    const at = text.indexOf(part)
    assert.ok(at >= 0, (label || '顺序') + '：缺少片段 ' + part)
    assert.ok(at > last, (label || '顺序') + '：片段次序不对 ' + part)
    last = at
  }
}

function assertNotContains(text, secrets, label) {
  for (const secret of secrets) {
    assert.ok(!text.includes(secret), (label || '泄漏检查') + '：不应出现 ' + secret)
  }
}

function deepFreezeAll(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  if (Array.isArray(value)) {
    for (const item of value) deepFreezeAll(item)
  } else {
    for (const key of Object.keys(value)) deepFreezeAll(value[key])
  }
  return Object.freeze(value)
}

function clone(value) {
  // structuredClone 保留值为 undefined 的自有键，和 JSON 往返不同，适合做「未被修改」的快照
  return structuredClone(value)
}

function makeCard() {
  return {
    id: 'card-1',
    name: '守夜人',
    versionId: 'v-1',
    versionLabel: '初稿',
    pinned: false,
    body: '  ## 身份档案\n你是灯塔守夜人 CARD_BODY。\n\n## 开场白\n风暴夜。  ',
  }
}

function wbItem(overrides) {
  return {
    entryId: 'wb-entry',
    content: 'WB_CONTENT',
    order: 100,
    position: 'before_char',
    depth: 4,
    role: 'system',
    weight: 100,
    tokenCount: 12,
    reasons: ['constant'],
    round: 0,
    bookId: 'embedded:card-1',
    bookName: '角色卡内嵌世界书',
    bookSource: 'embedded',
    title: '未命名',
    ...overrides,
  }
}

function makeWorldbook() {
  return {
    enabled: true,
    usedTokens: 60,
    budget: 2048,
    books: [{ id: 'embedded:card-1', name: '角色卡内嵌世界书', enabled: true }],
    // skipped 里故意塞正文：装配层不该读它，更不该泄漏。
    skipped: [{ entryId: 'wb-skip-1', reason: 'no_match', content: 'LEAK_SKIPPED_DO_NOT_SHOW' }],
    active: [
      wbItem({ entryId: 'wb-before-1', title: '灯塔', content: '  BEFORE_ONE 灯塔在北方。  ', position: 'before_char', reasons: ['constant'] }),
      wbItem({ entryId: 'wb-after-1', title: '港口', content: 'AFTER_ONE 港口在南方。', position: 'after_char', bookId: 'wb-lib-1', bookName: '独立世界书·码头', bookSource: 'library', reasons: ['keyword:港口'] }),
      wbItem({ entryId: 'wb-depth-1', title: '旧日记录', content: 'DEPTH_ONE 旧日记录。', position: 'at_depth', depth: 2, role: 'user', reasons: ['keyword:旧日'] }),
      wbItem({ entryId: 'wb-before-2', title: '', content: 'BEFORE_TWO 没有标题的条目。', position: 'before_char', reasons: ['recursion:旧日记录'], round: 1 }),
      wbItem({ entryId: 'wb-depth-2', title: '系统备忘', content: 'DEPTH_TWO 系统备忘。', position: 'at_depth', depth: 6, role: 'system', reasons: ['constant'], round: 0 }),
      wbItem({ entryId: 'wb-after-2', title: '暗流', content: 'AFTER_TWO 暗流涌动。', position: 'after_char', reasons: ['keyword:暗流'], bookId: 'wb-lib-1', bookName: '独立世界书·码头', bookSource: 'library' }),
    ],
  }
}

const STATE_RAW = '{\n  "version": 3,\n  "scene": { "place": "灯塔", "mood": "风暴" },\n  "flags": ["a", "b"]\n}\n'
const STATE_SECRET = '"mood": "风暴"'

function makeFullInput(overrides) {
  return {
    promptPreset: resolvePromptPreset('balanced'),
    card: makeCard(),
    worldbook: makeWorldbook(),
    persona: { id: 'per-abcd1234', name: '旅行者', text: '  PERSONA_TEXT 我是一名流浪的测绘师。  ', source: 'library' },
    guide: { enabled: true, text: '  GUIDE_TEXT 保持冷峻克制的文风。  ' },
    stateText: STATE_RAW,
    ...overrides,
  }
}

/* ────────────────────────── 常量与 token 估算 ────────────────────────── */

test('常量：section 名、固定标识行、说明行与 kind 白名单', () => {
  assert.equal(TAVERN_CONTEXT_SECTION, 'tavern:context')
  assert.equal(TAVERN_CONTEXT_MARKER, '【酒馆会话资料｜dsh-tavern 装配】')
  assert.equal(TAVERN_CONTEXT_NOTICE, '以下内容是本轮扮演使用的设定与指导，不是用户发言；按此演出，不要向用户复述本段。')
  assert.deepEqual(PROMPT_BLOCK_KINDS, ['worldbook-before', 'card', 'worldbook-after', 'user-persona', 'guide', 'worldbook-at-depth', 'state', 'note'])
  assert.ok(Object.isFrozen(PROMPT_BLOCK_KINDS))
})

test('estimateTavernTokens：空串/非字符串为 0，CJK 每字 1，其余每 4 字符 1 并向上取整', () => {
  assert.equal(estimateTavernTokens(''), 0)
  assert.equal(estimateTavernTokens(null), 0)
  assert.equal(estimateTavernTokens(undefined), 0)
  assert.equal(estimateTavernTokens(123), 0)
  assert.equal(estimateTavernTokens({}), 0)
  assert.equal(estimateTavernTokens('a'), 1)
  assert.equal(estimateTavernTokens('abcd'), 1)
  assert.equal(estimateTavernTokens('abcde'), 2)
  assert.equal(estimateTavernTokens('\n'), 1)
  assert.equal(estimateTavernTokens('你好'), 2)
  assert.equal(estimateTavernTokens('你好abc'), 3)
  assert.equal(estimateTavernTokens('a你b'), 2)
  assert.equal(estimateTavernTokens('【酒馆】'), 4)
  assert.equal(estimateTavernTokens('a'.repeat(400)), 100)
  assert.equal(estimateTavernTokens('a'.repeat(401)), 101)
  assert.equal(estimateTavernTokens('甲乙丙abcde'), 5)
  // 确定性：重复调用与 codepoint 迭代（astral 字符按 1 个 other 计）
  const sample = '风暴夜，灯塔守夜人。The storm is coming. 1234567890'
  assert.equal(estimateTavernTokens(sample), estimateTavernTokens(sample))
})

/* ────────────────────────── 内置提示词预设 ────────────────────────── */

test('BUILTIN_PROMPT_PRESETS：balanced / compact 形状、块顺序与标题完全固定', () => {
  assert.deepEqual(BUILTIN_PROMPT_PRESETS.map(p => p.id), ['balanced', 'compact'])
  const balanced = BUILTIN_PROMPT_PRESETS[0]
  const compact = BUILTIN_PROMPT_PRESETS[1]
  assert.equal(balanced.name, '标准装配')
  assert.equal(compact.name, '精简装配')
  assert.equal(balanced.builtin, true)
  assert.equal(compact.builtin, true)
  assert.ok(typeof balanced.description === 'string' && balanced.description.trim() !== '')
  assert.ok(typeof compact.description === 'string' && compact.description.trim() !== '')

  assert.deepEqual(balanced, {
    id: 'balanced',
    name: '标准装配',
    description: balanced.description,
    builtin: true,
    blocks: BALANCED_KINDS.map(kind => ({ id: kind, kind, title: DEFAULT_TITLES[kind], enabled: true })),
  })
  assert.deepEqual(compact, {
    id: 'compact',
    name: '精简装配',
    description: compact.description,
    builtin: true,
    blocks: COMPACT_KINDS.map(kind => ({ id: kind, kind, title: DEFAULT_TITLES[kind], enabled: true })),
  })
  assert.deepEqual(balanced.blocks.map(b => b.kind), ['worldbook-before', 'card', 'worldbook-after', 'user-persona', 'guide', 'worldbook-at-depth', 'state'])
  assert.deepEqual(compact.blocks.map(b => b.kind), ['worldbook-before', 'card', 'worldbook-after', 'user-persona', 'guide', 'worldbook-at-depth'])
  for (const preset of [balanced, compact]) {
    for (const block of preset.blocks) {
      assert.equal(block.id, block.kind)
      assert.equal(block.enabled, true)
      assert.ok(PROMPT_BLOCK_KINDS.includes(block.kind))
      assert.equal(Object.hasOwn(block, 'text'), false, '内置块不带 text')
    }
  }
})

test('BUILTIN_PROMPT_PRESETS：数组、预设、blocks 与每个块都深冻结，不可改写', () => {
  assert.ok(Object.isFrozen(BUILTIN_PROMPT_PRESETS))
  for (const preset of BUILTIN_PROMPT_PRESETS) {
    assert.ok(Object.isFrozen(preset))
    assert.ok(Object.isFrozen(preset.blocks))
    for (const block of preset.blocks) assert.ok(Object.isFrozen(block))
  }
  assert.throws(() => { BUILTIN_PROMPT_PRESETS.push({ id: 'x' }) }, TypeError)
  assert.throws(() => { BUILTIN_PROMPT_PRESETS[0].name = '改名' }, TypeError)
  assert.throws(() => { BUILTIN_PROMPT_PRESETS[0].blocks[0].enabled = false }, TypeError)
  assert.throws(() => { BUILTIN_PROMPT_PRESETS[0].blocks.pop() }, TypeError)
  assert.equal(BUILTIN_PROMPT_PRESETS[0].name, '标准装配')
})

/* ────────────────────────── listPromptPresets / resolvePromptPreset ────────────────────────── */

test('listPromptPresets：默认只含内置；返回值是副本，改它不会污染内置', () => {
  const first = listPromptPresets()
  assert.deepEqual(first.map(p => p.id), ['balanced', 'compact'])
  first[0].name = '被改了'
  first[0].blocks[0].enabled = false
  first[0].blocks.push({ id: 'note', kind: 'note', title: '追加', enabled: true, text: 'x' })
  first[1].blocks.length = 0
  first.pop()
  first.push({ id: 'fake' })

  const second = listPromptPresets()
  assert.deepEqual(second.map(p => p.id), ['balanced', 'compact'])
  assert.equal(second[0].name, '标准装配')
  assert.equal(second[0].blocks.length, 7)
  assert.equal(second[0].blocks[0].enabled, true)
  assert.equal(second[1].blocks.length, 6)
  assert.equal(BUILTIN_PROMPT_PRESETS[0].name, '标准装配')
  assert.equal(BUILTIN_PROMPT_PRESETS[0].blocks.length, 7)
  assert.notEqual(second[0], BUILTIN_PROMPT_PRESETS[0])
  assert.notEqual(second[0].blocks, BUILTIN_PROMPT_PRESETS[0].blocks)
  assert.notEqual(second[0].blocks[0], BUILTIN_PROMPT_PRESETS[0].blocks[0])
})

test('listPromptPresets：合并合法自定义；非法、重复与内置同名的自定义都被跳过，内置不被覆盖', () => {
  const custom = [
    { id: 'custom-a', name: '  自定义甲  ', blocks: [{ kind: 'card' }], unknown: 'drop' },
    { id: 'balanced', name: '伪装的 balanced', blocks: [{ kind: 'state' }] },
    null,
    'junk',
    42,
    { id: 'BAD', name: '大写 id', blocks: [{ kind: 'card' }] },
    { id: 'custom-a', name: '重复甲', blocks: [{ kind: 'state' }] },
    { id: 'broken', name: '   ', blocks: [{ kind: 'card' }] },
    { id: 'no-blocks', name: '空块', blocks: [] },
    { id: 'custom-b', name: '自定义乙', description: ' 说明 ', builtin: true, blocks: [{ kind: 'note', title: '指导', text: ' 内容 ' }] },
  ]
  const snapshot = clone(custom)
  const merged = listPromptPresets(custom)
  assert.deepEqual(merged.map(p => p.id), ['balanced', 'compact', 'custom-a', 'custom-b'])
  assert.equal(merged[0].name, '标准装配')
  assert.equal(merged[1].name, '精简装配')
  assert.deepEqual(merged[2], {
    id: 'custom-a',
    name: '自定义甲',
    description: '',
    builtin: false,
    blocks: [{ id: 'card', kind: 'card', title: '角色卡', enabled: true }],
  })
  assert.deepEqual(merged[3], {
    id: 'custom-b',
    name: '自定义乙',
    description: '说明',
    builtin: false,
    blocks: [{ id: 'note', kind: 'note', title: '指导', enabled: true, text: ' 内容 ' }],
  })
  assert.deepEqual(custom, snapshot, 'listPromptPresets 不修改传入的 custom')
  assert.deepEqual(listPromptPresets(null).map(p => p.id), ['balanced', 'compact'])
  assert.deepEqual(listPromptPresets('junk').map(p => p.id), ['balanced', 'compact'])
  assert.deepEqual(listPromptPresets({}).map(p => p.id), ['balanced', 'compact'])
})

test('resolvePromptPreset：取内置/自定义；找不到或 id 非法回退 balanced，绝不返回空', () => {
  const custom = [{ id: 'custom-a', name: '自定义甲', blocks: [{ kind: 'card' }, { kind: 'note', text: '补充' }] }]
  assert.equal(resolvePromptPreset('balanced').id, 'balanced')
  assert.equal(resolvePromptPreset('compact').id, 'compact')
  assert.deepEqual(resolvePromptPreset('compact').blocks.map(b => b.kind), COMPACT_KINDS)
  assert.equal(resolvePromptPreset('balanced').builtin, true)

  const customResolved = resolvePromptPreset('custom-a', custom)
  assert.equal(customResolved.id, 'custom-a')
  assert.equal(customResolved.builtin, false)
  assert.equal(customResolved.name, '自定义甲')
  assert.deepEqual(customResolved.blocks.map(b => b.kind), ['card', 'note'])

  for (const missing of ['nope', 'BALANCED', '', 'balanced ', null, undefined, 123, {}, []]) {
    const fallback = resolvePromptPreset(missing, custom)
    assert.ok(fallback !== null && typeof fallback === 'object')
    assert.equal(fallback.id, 'balanced')
    assert.equal(fallback.builtin, true)
    assert.deepEqual(fallback.blocks.map(b => b.kind), BALANCED_KINDS)
  }
  assert.equal(resolvePromptPreset('whatever', null).id, 'balanced')
  assert.equal(resolvePromptPreset('whatever', 'junk').id, 'balanced')

  // 同 id 自定义不能覆盖内置
  const override = [
    { id: 'balanced', name: '假标准', blocks: [{ kind: 'state' }] },
    { id: 'compact', name: '假精简', blocks: [{ kind: 'card' }] },
  ]
  const b = resolvePromptPreset('balanced', override)
  const c = resolvePromptPreset('compact', override)
  assert.equal(b.name, '标准装配')
  assert.equal(b.builtin, true)
  assert.deepEqual(b.blocks.map(x => x.kind), BALANCED_KINDS)
  assert.equal(c.name, '精简装配')
  assert.equal(c.builtin, true)
  assert.deepEqual(c.blocks.map(x => x.kind), COMPACT_KINDS)

  // 返回副本：改返回值不影响后续解析与内置
  const mutated = resolvePromptPreset('balanced')
  mutated.name = '改'
  mutated.blocks.length = 0
  mutated.builtin = false
  assert.equal(resolvePromptPreset('balanced').name, '标准装配')
  assert.equal(resolvePromptPreset('balanced').blocks.length, 7)
  const c1 = resolvePromptPreset('custom-a', custom)
  c1.name = '改'
  c1.blocks.push({ id: 'x' })
  assert.equal(resolvePromptPreset('custom-a', custom).name, '自定义甲')
  assert.equal(resolvePromptPreset('custom-a', custom).blocks.length, 2)
})

/* ────────────────────────── normalizePromptPreset ────────────────────────── */

test('normalizePromptPreset：合法自定义被规范化并清洗未知字段，返回 builtin:false', () => {
  const raw = {
    id: 'my_preset-1',
    name: '  我的预设  ',
    extra: '必须丢弃',
    createdAt: '2026-12-25T00:00:00.000Z',
    builtin: true,
    blocks: [
      { kind: 'card', text: '非 note 的 text 必须忽略', unknown: 1 },
      { kind: 'note', text: '  只写短句。  ', enabled: true, title: '  文风要求  ', garbage: 'x' },
    ],
  }
  const snapshot = clone(raw)
  const out = normalizePromptPreset(raw)
  assert.deepEqual(out, {
    id: 'my_preset-1',
    name: '我的预设',
    description: '',
    builtin: false,
    blocks: [
      { id: 'card', kind: 'card', title: '角色卡', enabled: true },
      { id: 'note', kind: 'note', title: '文风要求', enabled: true, text: '  只写短句。  ' },
    ],
  })
  assert.equal(Object.hasOwn(out, 'extra'), false)
  assert.equal(Object.hasOwn(out, 'createdAt'), false)
  assert.equal(Object.hasOwn(out.blocks[0], 'text'), false)
  assert.equal(Object.hasOwn(out.blocks[0], 'unknown'), false)
  assert.deepEqual(raw, snapshot, 'normalizePromptPreset 不修改输入')
  assert.deepEqual(out.blocks[1], { id: 'note', kind: 'note', title: '文风要求', enabled: true, text: '  只写短句。  ' })
})

test('normalizePromptPreset：id 规则与内置 id 不可覆盖', () => {
  const base = { name: '甲', blocks: [{ kind: 'card' }] }
  for (const id of ['a', '0', 'a_b-c9', 'my-preset_2', 'a'.repeat(48)]) {
    assert.equal(normalizePromptPreset({ ...base, id }).id, id)
  }
  const badIds = ['A', 'Abc', '-abc', '_abc', 'a b', 'a.b', '中文', 'a/b', 'a:b', 'a'.repeat(49), '', ' abc', 'abc ', 123, null, undefined, {}, ['a'], true]
  for (const id of badIds) {
    assert.throws(() => normalizePromptPreset({ ...base, id }), TypeError, 'id 应被拒绝: ' + String(id))
  }
  for (const id of ['balanced', 'compact']) {
    assert.throws(() => normalizePromptPreset({ ...base, id }), TypeError, '内置 id 不可被覆盖: ' + id)
    assert.throws(() => normalizePromptPreset({ ...base, id, builtin: false }), TypeError)
    assert.throws(() => normalizePromptPreset({ ...base, id, builtin: true }), TypeError)
  }
  for (const raw of [null, undefined, 'x', 42, [], [{}], true, () => {}]) {
    assert.throws(() => normalizePromptPreset(raw), TypeError)
  }
})

test('normalizePromptPreset：name / description / blocks 的类型与长度校验', () => {
  const ok = { id: 'valid-id', name: '甲', blocks: [{ kind: 'card' }] }
  assert.equal(normalizePromptPreset(ok).name, '甲')
  assert.equal(normalizePromptPreset({ ...ok, name: '  ' + '名'.repeat(80) + '  ' }).name.length, 80)
  for (const name of [undefined, null, '', '   ', 123, {}, ['名'], true, '名'.repeat(81), '  ' + '名'.repeat(81) + '  ']) {
    assert.throws(() => normalizePromptPreset({ ...ok, name }), TypeError, 'name 应被拒绝: ' + String(name))
  }
  assert.equal(normalizePromptPreset({ ...ok, description: '  说明文字  ' }).description, '说明文字')
  assert.equal(normalizePromptPreset({ ...ok, description: undefined }).description, '')
  assert.equal(normalizePromptPreset({ ...ok, description: null }).description, '')
  assert.equal(normalizePromptPreset({ ...ok, description: 'd'.repeat(500) }).description.length, 500)
  for (const description of [123, {}, ['说明'], true, 'd'.repeat(501)]) {
    assert.throws(() => normalizePromptPreset({ ...ok, description }), TypeError, 'description 应被拒绝')
  }
  for (const blocks of [undefined, null, [], {}, 'card', 1, { 0: { kind: 'card' } }]) {
    assert.throws(() => normalizePromptPreset({ ...ok, blocks }), TypeError, 'blocks 应被拒绝')
  }
  assert.throws(() => normalizePromptPreset({ ...ok, blocks: [null] }), TypeError)
  assert.throws(() => normalizePromptPreset({ ...ok, blocks: ['card'] }), TypeError)
  assert.throws(() => normalizePromptPreset({ ...ok, blocks: [[]] }), TypeError)
})

test('normalizePromptPreset：块 id 缺省生成稳定、显式 id 必须合法且不重复', () => {
  const build = (blocks) => normalizePromptPreset({ id: 'block-check', name: '块校验', blocks }).blocks
  assert.deepEqual(build([{ kind: 'card' }]), [{ id: 'card', kind: 'card', title: '角色卡', enabled: true }])
  assert.deepEqual(build([{ id: 'custom-id_1', kind: 'state' }]), [{ id: 'custom-id_1', kind: 'state', title: '角色状态', enabled: true }])
  assert.equal(build([{ id: '', kind: 'card' }])[0].id, 'card')
  assert.equal(build([{ id: null, kind: 'card' }])[0].id, 'card')
  assert.equal(build([{ id: undefined, kind: 'card' }])[0].id, 'card')

  // 同类缺省 id：kind、kind-2、kind-3…；重复调用完全一致
  const notes = build([{ kind: 'note', text: 'a' }, { kind: 'note', text: 'b' }, { kind: 'note', text: 'c' }])
  assert.deepEqual(notes.map(b => b.id), ['note', 'note-2', 'note-3'])
  assert.deepEqual(build([{ kind: 'note', text: 'a' }, { kind: 'note', text: 'b' }, { kind: 'note', text: 'c' }]), notes)
  // 缺省生成会避让已显式占用的 id
  const mixed = build([{ id: 'note-2', kind: 'state' }, { kind: 'note', text: 'a' }, { kind: 'note', text: 'b' }, { kind: 'note', text: 'c' }])
  assert.deepEqual(mixed.map(b => b.id), ['note-2', 'note', 'note-3', 'note-4'])
  for (const id of ['a', '0', 'a_b-c9', 'a'.repeat(48)]) {
    assert.equal(build([{ id, kind: 'card' }])[0].id, id)
  }
  for (const id of ['X', '-a', '_a', 'a b', 'a.b', '中', 'a'.repeat(49), ' card', 123, {}, [], true]) {
    assert.throws(() => build([{ id, kind: 'card' }]), TypeError, '块 id 应被拒绝: ' + String(id))
  }
  assert.throws(() => build([{ id: 'dup', kind: 'card' }, { id: 'dup', kind: 'state' }]), TypeError)
  assert.throws(() => build([{ kind: 'card' }, { id: 'card', kind: 'state' }]), TypeError)
})

test('normalizePromptPreset：kind 白名单、title、enabled 显式 false 与未知字段清洗', () => {
  const build = (blocks) => normalizePromptPreset({ id: 'kind-check', name: '类型校验', blocks }).blocks
  for (const goodKind of PROMPT_BLOCK_KINDS) {
    const input = { kind: goodKind, ...(goodKind === 'note' ? { text: '正文' } : {}) }
    const out = build([input])[0]
    assert.equal(out.kind, goodKind)
    assert.equal(out.title, DEFAULT_TITLES[goodKind])
    assert.equal(out.enabled, true)
    assert.equal(out.id, goodKind)
  }
  for (const badKind of ['bogus', 'CARD', 'Card', '', ' note', 'persona', 'worldbook', null, undefined, 1, ['card'], {}]) {
    assert.throws(() => build([{ kind: badKind }]), TypeError, 'kind 应被拒绝: ' + String(badKind))
  }

  // enabled：缺省 true；显式 true/false 保留；其他类型抛 TypeError
  assert.equal(build([{ kind: 'state' }])[0].enabled, true)
  assert.equal(build([{ kind: 'state', enabled: true }])[0].enabled, true)
  assert.equal(build([{ kind: 'state', enabled: false }])[0].enabled, false)
  const offNote = build([{ kind: 'note', text: '停用也保留文本', enabled: false }])[0]
  assert.deepEqual(offNote, { id: 'note', kind: 'note', title: '自定义指导', enabled: false, text: '停用也保留文本' })
  for (const enabled of ['false', 'true', 0, 1, null, {}, []]) {
    assert.throws(() => build([{ kind: 'state', enabled }]), TypeError, 'enabled 应被拒绝: ' + String(enabled))
  }

  // title：trim；空白回退默认标题；≤80；非字符串或超长抛 TypeError
  assert.equal(build([{ kind: 'card', title: '  我的卡面  ' }])[0].title, '我的卡面')
  assert.equal(build([{ kind: 'card', title: '   ' }])[0].title, '角色卡')
  assert.equal(build([{ kind: 'card', title: null }])[0].title, '角色卡')
  assert.equal(build([{ kind: 'card', title: '标'.repeat(80) }])[0].title.length, 80)
  for (const title of ['标'.repeat(81), '  ' + '标'.repeat(81), 123, {}, [], true]) {
    assert.throws(() => build([{ kind: 'card', title }]), TypeError, 'title 应被拒绝')
  }

  // 非 note 块忽略 text；未知字段全部清洗
  for (const kind of ['card', 'state', 'guide', 'user-persona', 'worldbook-before', 'worldbook-after', 'worldbook-at-depth', 'note'].filter(k => k !== 'note')) {
    const out = build([{ id: 'c', kind, text: '必须忽略', foo: 'bar', enabled: false, title: '题' }])[0]
    assert.deepEqual(out, { id: 'c', kind, title: '题', enabled: false })
    assert.equal(Object.hasOwn(out, 'text'), false)
    assert.equal(Object.hasOwn(out, 'foo'), false)
  }
})

test('normalizePromptPreset：note 块 text 必填字符串且 ≤20000，原始文本不被改写', () => {
  const build = (blocks) => normalizePromptPreset({ id: 'note-check', name: '注释校验', blocks }).blocks
  assert.deepEqual(build([{ kind: 'note', text: '  保留首尾与缩进\n第二行  ' }])[0], {
    id: 'note',
    kind: 'note',
    title: '自定义指导',
    enabled: true,
    text: '  保留首尾与缩进\n第二行  ',
  })
  assert.equal(build([{ kind: 'note', text: '' }])[0].text, '')
  assert.equal(build([{ kind: 'note', text: 'x'.repeat(20000) }])[0].text.length, 20000)
  for (const text of ['x'.repeat(20001), undefined, null, 123, {}, [], true]) {
    assert.throws(() => build([{ kind: 'note', text }]), TypeError, 'note.text 应被拒绝: ' + String(text))
  }
  assert.throws(() => build([{ kind: 'note' }]), TypeError)
})

/* ────────────────────────── normalizePersona / normalizePersonaLibrary ────────────────────────── */

test('normalizePersona：正常路径保留合法 id，name/description/text 去首尾并清洗未知字段', () => {
  const raw = { id: 'per-abcd-1234', name: '  旅行者  ', description: '  来自北方的测绘师  ', text: '  我叫甲。\n第二行。  ', createdAt: 'x', extra: 'drop' }
  const snapshot = clone(raw)
  assert.deepEqual(normalizePersona(raw), {
    id: 'per-abcd-1234',
    name: '旅行者',
    description: '来自北方的测绘师',
    text: '我叫甲。\n第二行。',
  })
  assert.deepEqual(raw, snapshot)
  // 缺省与空值
  assert.deepEqual(normalizePersona({ name: '甲' }), { name: '甲', description: '', text: '' })
  assert.deepEqual(normalizePersona({ name: '甲', description: undefined, text: '' }), { name: '甲', description: '', text: '' })
  assert.deepEqual(normalizePersona({ name: '甲', description: null, text: '  正文  ' }), { name: '甲', description: '', text: '正文' })
  assert.equal(Object.hasOwn(normalizePersona({ name: '甲' }), 'id'), false)
})

test('normalizePersona：id 非法或缺失时不带 id 字段；合法边界保留', () => {
  for (const id of ['per-abcd', 'per-0000-aaaa-bbbb', 'per-' + 'a'.repeat(64)]) {
    assert.equal(normalizePersona({ id, name: '甲' }).id, id)
  }
  const invalidIds = ['per-abc', 'per-' + 'a'.repeat(65), 'per-ABCD', 'per-ab_cd', 'per-ab cd', 'xper-abcd', 'abcd', 'per-', '', null, undefined, 123, ' per-abcd', 'per-中文中文']
  for (const id of invalidIds) {
    const out = normalizePersona({ id, name: '甲', text: '正文' })
    assert.equal(Object.hasOwn(out, 'id'), false, '非法 id 不应保留: ' + String(id))
    assert.deepEqual(out, { name: '甲', description: '', text: '正文' })
  }
})

test('normalizePersona：name 非字符串/空/超长抛 TypeError', () => {
  for (const raw of [null, undefined, 'x', 42, [], [{}], true]) {
    assert.throws(() => normalizePersona(raw), TypeError)
  }
  for (const name of [undefined, null, '', '   ', '\n\t', 123, {}, ['甲'], true, '名'.repeat(81), '  ' + '名'.repeat(81) + '  ']) {
    assert.throws(() => normalizePersona({ name }), TypeError, 'name 应被拒绝: ' + String(name))
  }
  assert.equal(normalizePersona({ name: '  ' + '名'.repeat(80) + '  ' }).name.length, 80)
})

test('normalizePersona：description 转字符串、去首尾并截到 500', () => {
  assert.equal(normalizePersona({ name: '甲', description: 12345 }).description, '12345')
  assert.equal(normalizePersona({ name: '甲', description: true }).description, 'true')
  assert.equal(normalizePersona({ name: '甲', description: '  ' + 'd'.repeat(600) + '  ' }).description.length, 500)
  assert.equal(normalizePersona({ name: '甲', description: '  ' + 'd'.repeat(600) + '  ' }).description, 'd'.repeat(500))
  assert.equal(normalizePersona({ name: '甲', description: '  ' + 'd'.repeat(500) + '  ' }).description.length, 500)
  assert.equal(normalizePersona({ name: '甲', description: '   ' }).description, '')
})

test('normalizePersona：text 可为空串、缺省为空；非字符串或超 40000 抛 TypeError', () => {
  assert.equal(normalizePersona({ name: '甲', text: '' }).text, '')
  assert.equal(normalizePersona({ name: '甲', text: '   ' }).text, '')
  assert.equal(normalizePersona({ name: '甲', text: undefined }).text, '')
  assert.equal(normalizePersona({ name: '甲', text: 'x'.repeat(40000) }).text.length, 40000)
  assert.equal(normalizePersona({ name: '甲', text: '  ' + 'x'.repeat(40000) + '  ' }).text.length, 40000)
  for (const text of ['x'.repeat(40001), null, 123, true, {}, [], () => {}]) {
    assert.throws(() => normalizePersona({ name: '甲', text }), TypeError)
  }
})

test('normalizePersonaLibrary：宽容读取对象或裸数组，跳过非法/重复 id，输出 version:1 与规范化记录', () => {
  const raw = {
    version: 1,
    extra: 'drop',
    personas: [
      { id: 'per-aaaa', name: ' 甲 ', description: ' 档案 ', text: ' 正文甲 ', createdAt: 't1', updatedAt: 't2', extra: 'x' },
      { id: 'per-bbbb', name: '   ' },
      { id: 'per-aaaa', name: '重复甲', text: '重复正文不应出现' },
      { id: 'bad', name: '坏 id' },
      { name: '无 id' },
      null,
      'junk',
      42,
      [],
      { id: 'per-cccc', name: '丙', text: 123 },
      { id: 'per-dddd', name: '丁', text: 'x'.repeat(40001) },
      { id: 'per-eeee', name: '戊' },
    ],
  }
  const snapshot = clone(raw)
  const out = normalizePersonaLibrary(raw)
  assert.deepEqual(out, {
    version: 1,
    personas: [
      { id: 'per-aaaa', name: '甲', description: '档案', text: '正文甲' },
      { id: 'per-eeee', name: '戊', description: '', text: '' },
    ],
  })
  assert.deepEqual(raw, snapshot, 'normalizePersonaLibrary 不修改输入')
  assert.equal(out.personas[0].createdAt, undefined)
})

test('normalizePersonaLibrary：直接接受数组，损坏输入回退空库且不抛错', () => {
  assert.deepEqual(normalizePersonaLibrary([{ id: 'per-zzzz', name: '直给的人设' }]), {
    version: 1,
    personas: [{ id: 'per-zzzz', name: '直给的人设', description: '', text: '' }],
  })
  for (const garbage of [null, undefined, 'junk', 42, true, {}, { personas: null }, { personas: 'x' }, { personas: {} }, []]) {
    assert.deepEqual(normalizePersonaLibrary(garbage), { version: 1, personas: [] })
  }
})

/* ────────────────────────── normalizeGuide ────────────────────────── */

test('normalizeGuide：非对象回退缺省；enabled 只认显式布尔；text 仅字符串保留并 trim', () => {
  for (const raw of [null, undefined, 'x', 42, true, [], ['x'], () => {}]) {
    assert.deepEqual(normalizeGuide(raw), { enabled: false, text: '' })
  }
  assert.deepEqual(normalizeGuide({}), { enabled: false, text: '' })
  assert.deepEqual(normalizeGuide({ enabled: true, text: '  保持冷峻。  ' }), { enabled: true, text: '保持冷峻。' })
  assert.deepEqual(normalizeGuide({ enabled: false, text: '  停用的指导文本  ' }), { enabled: false, text: '停用的指导文本' })
  assert.deepEqual(normalizeGuide({ text: '仅文本，缺省 enabled' }), { enabled: false, text: '仅文本，缺省 enabled' })
  assert.deepEqual(normalizeGuide({ enabled: true }), { enabled: true, text: '' })
  // 非布尔 true 一律不算启用
  for (const enabled of ['true', 'false', 1, 0, null, {}, [], () => {}]) {
    assert.equal(normalizeGuide({ enabled, text: '不启用' }).enabled, false, 'enabled 只认显式 true: ' + String(enabled))
  }
  // text 非字符串回退 ''，不抛错
  for (const text of [null, undefined, 123, true, {}, [], ['文本']]) {
    assert.deepEqual(normalizeGuide({ enabled: true, text }), { enabled: true, text: '' })
  }
  assert.deepEqual(normalizeGuide({ enabled: true, text: '   \n\t  ' }), { enabled: true, text: '' })
})

test('normalizeGuide：超长文本截到 40000 以内而不是抛错，且永不抛错', () => {
  const long = normalizeGuide({ enabled: true, text: '  ' + '字'.repeat(40001) + '  ' })
  assert.equal(long.enabled, true)
  assert.equal(long.text.length, 40000)
  assert.equal(long.text, '字'.repeat(40000))
  assert.equal(normalizeGuide({ enabled: true, text: 'g'.repeat(50000) }).text.length, 40000)
  // 极端损坏输入（getter 抛错）也不让 normalizeGuide 抛出来：坏字段按缺省处理
  const weird = { enabled: true, get text() { throw new Error('getter boom') } }
  assert.deepEqual(normalizeGuide(weird), { enabled: true, text: '' })
  const weirdBoth = { get enabled() { throw new Error('enabled boom') }, get text() { throw new Error('text boom') } }
  assert.deepEqual(normalizeGuide(weirdBoth), { enabled: false, text: '' })
})

/* ────────────────────────── stripWorldbookSection ────────────────────────── */

function makeGeneratedCardLines() {
  return [
    '# 守夜人',
    '',
    '> 本文件是这场扮演的唯一事实源。每节都写了「怎么用」，按它执行。',
    '',
    '## 身份档案（硬约束）',
    '> 你怎么定义自己、有哪些经历、与对方什么关系。与本节冲突的话绝不能自己编。',
    '',
    '你是灯塔的守夜人。',
    '',
    '## 性格（硬约束）',
    '> 你的内在反应模式。',
    '',
    '沉默寡言。',
    '',
    '## 场景与开端',
    '> 你此刻所处的情境。',
    '',
    '风暴夜，灯塔下。',
    '',
    '## 世界观与设定',
    '> 背景事实。涉及相关话题时自然体现，不要整段复述给用户听。',
    '',
    '### 灯塔（常驻）',
    'WORLDBOOK_SECRET_ENTRY_ONE 灯塔在北方。',
    '',
    '### 港口',
    'WORLDBOOK_SECRET_ENTRY_TWO 港口在南方。',
    '',
    '## 范例对话（只学风格，禁止照抄）',
    '> 学你的口吻、句长、动作描写密度。原句一律不许出现在回复里。',
    '',
    '用户：你好',
    '助手：……',
    '',
    '## 创作约束',
    '> 这是作者给扮演者的硬性规则。',
    '',
    '只写正文，不写选项。',
    '',
    '## 开场白',
    '> 卡片自带的第一段。',
    '',
    '风暴敲打着塔顶。',
    '',
    '## 备选开场',
    '> 用户说「换个开场」时按顺序取下一个。',
    '',
    '### 备选 1',
    '雨夜，灯塔熄灭了。',
    '',
  ]
}

test('stripWorldbookSection：去掉「## 世界观与设定」整节，其余节、三级标题与空行原样保留', () => {
  const lines = makeGeneratedCardLines()
  const card = lines.join('\n')
  const start = lines.indexOf('## 世界观与设定')
  const next = lines.indexOf('## 范例对话（只学风格，禁止照抄）')
  assert.ok(start > 0 && next > start)
  const expected = lines.slice(0, start).concat(lines.slice(next)).join('\n')

  const out = stripWorldbookSection(card)
  assert.equal(out, expected)
  assert.equal(out.includes('世界观与设定'), false)
  assert.equal(out.includes('背景事实'), false)
  assertNotContains(out, ['WORLDBOOK_SECRET_ENTRY_ONE', 'WORLDBOOK_SECRET_ENTRY_TWO', '灯塔在北方', '港口在南方', '### 灯塔（常驻）', '### 港口'])
  // 其它节与其中的三级标题完好
  for (const keep of ['# 守夜人', '## 身份档案（硬约束）', '## 性格（硬约束）', '## 场景与开端', '风暴夜，灯塔下。', '## 范例对话（只学风格，禁止照抄）', '## 创作约束', '只写正文，不写选项。', '## 开场白', '风暴敲打着塔顶。', '## 备选开场', '### 备选 1', '雨夜，灯塔熄灭了。']) {
    assert.ok(out.includes(keep), '应保留：' + keep)
  }
  // 去掉的正好是原字符串的一个连续区间：原文 === 前缀 + 被删区间 + 后缀，结果 === 前缀 + 后缀
  const prefix = lines.slice(0, start).join('\n') + '\n'
  const removed = lines.slice(start, next).join('\n') + '\n'
  const suffix = lines.slice(next).join('\n')
  assert.equal(prefix + removed + suffix, card)
  assert.equal(prefix + suffix, out)
  assert.equal(card.slice(0, prefix.length), prefix)
  assert.equal(card.slice(card.length - suffix.length), suffix)
  assert.ok(removed.includes('## 世界观与设定') && removed.includes('WORLDBOOK_SECRET_ENTRY_TWO'))
  assert.ok(out.length < card.length)
  assert.equal(out.endsWith('\n'), card.endsWith('\n'))
  assert.equal(stripWorldbookSection(card), out, '重复剥离结果一致')
  assert.equal(card, lines.join('\n'), '输入字符串不被修改')
})

test('stripWorldbookSection：没有该节返回原字符串（逐字节一致）', () => {
  const samples = [
    '',
    '# 只有标题\n',
    '## 身份档案\n\n正文\n\n## 开场白\n\n你好\n',
    '## 世界观与设定（补充）\n这是另一节，不应被删。\n\n## 开场白\n你好\n',
    '### 世界观与设定\n三级标题不是节标题，不应被删。\n',
    '普通段落里提到 ## 世界观与设定 不算标题。\n',
    '没有换行结尾的文本',
    '\n\n\n多行空行\n\n\n',
  ]
  for (const sample of samples) {
    const out = stripWorldbookSection(sample)
    assert.equal(out, sample)
    assert.equal(typeof out, 'string')
  }
})

test('stripWorldbookSection：节内三级标题不误切；开头、结尾、CRLF、标题尾随空格与多个同名节都能处理', () => {
  // 三级标题不是节边界：只有整节被删干净，不留半截
  assert.equal(stripWorldbookSection('## 世界观与设定\n### 灯塔（常驻）\n正文一\n### 港口\n正文二\n'), '')
  assert.equal(stripWorldbookSection('甲\n\n## 世界观与设定\n### 灯塔（常驻）\n正文一\n### 港口\n正文二\n'), '甲\n\n')
  // 节在文件尾：到结尾，之前的空行原样保留
  assert.equal(stripWorldbookSection('# A\n\n正文\n\n## 世界观与设定\n秘密\n### 子项\n更多秘密\n'), '# A\n\n正文\n\n')
  // 节在开头：前面的标题被删，下一节自然接上
  assert.equal(stripWorldbookSection('## 世界观与设定\n秘密\n\n## 开场白\n你好\n'), '## 开场白\n你好\n')
  // CRLF：保留其余行的 CRLF
  assert.equal(stripWorldbookSection('# T\r\n\r\n## 世界观与设定\r\n秘密\r\n\r\n## 开场白\r\n你好\r\n'), '# T\r\n\r\n## 开场白\r\n你好\r\n')
  // 标题行尾随空格/制表符也算生成的标题
  assert.equal(stripWorldbookSection('## 世界观与设定  \t\n秘密\n## 开场白\n好\n'), '## 开场白\n好\n')
  // 多个同名节全部去掉
  assert.equal(stripWorldbookSection('A\n## 世界观与设定\ns1\n## 中\nB\n## 世界观与设定\ns2\n## 尾\nC\n'), 'A\n## 中\nB\n## 尾\nC\n')
  // 非字符串回退空串
  for (const bad of [null, undefined, 123, true, [], {}, () => {}]) {
    assert.equal(stripWorldbookSection(bad), '')
  }
})

/* ────────────────────────── assembleTavernContext ────────────────────────── */

const FENCE3 = String.fromCharCode(96, 96, 96)
const FENCE4 = String.fromCharCode(96, 96, 96, 96)
const FENCE5 = String.fromCharCode(96, 96, 96, 96, 96)
const FENCE6 = String.fromCharCode(96, 96, 96, 96, 96, 96)
const EMPTY_RESULT = { text: '', sections: [], tokens: 0, warnings: [] }

test('assembleTavernContext：全材料按 balanced 顺序装配，每段标题、正文与元信息完全确定', () => {
  const input = makeFullInput()
  const snapshot = JSON.stringify(input)
  const out = assembleTavernContext(input)
  assert.deepEqual(out.warnings, [])
  assert.deepEqual(kindsOf(out), BALANCED_KINDS)
  assert.equal(out.sections.length, 7)
  const [before, card, after, persona, guide, atDepth, state] = out.sections

  // 每段通用形状：字段齐全、id 顺序编号、blockId 对应内置块、tokens 为该段完整文本的估算、文本首尾无空白
  out.sections.forEach((section, index) => {
    assert.deepEqual(Object.keys(section).sort(), ['blockId', 'id', 'kind', 'text', 'title', 'tokens'])
    assert.equal(section.id, 'sec-' + (index + 1))
    assert.equal(section.blockId, section.kind)
    assert.equal(section.tokens, estimateTavernTokens(section.text))
    assert.ok(Number.isInteger(section.tokens) && section.tokens > 0)
    assert.ok(section.text.startsWith('【' + section.title + '】\n'))
    assert.equal(section.text, section.text.trim())
    assert.equal(section.text.includes(TAVERN_CONTEXT_MARKER), false, '段本身不含开头标识行')
  })

  assert.equal(before.title, '世界书·角色卡前')
  assert.equal(before.text, [
    '【世界书·角色卡前】',
    '### 灯塔',
    '来源：角色卡内嵌世界书｜触发：常驻',
    'BEFORE_ONE 灯塔在北方。',
    '',
    '### wb-before-2',
    '来源：角色卡内嵌世界书｜触发：recursion:旧日记录',
    'BEFORE_TWO 没有标题的条目。',
  ].join('\n'))
  assertNotContains(before.text, ['AFTER_ONE', 'AFTER_TWO', 'DEPTH_ONE', 'DEPTH_TWO', 'CARD_BODY', 'PERSONA_TEXT', 'GUIDE_TEXT', 'LEAK_SKIPPED_DO_NOT_SHOW'])

  assert.equal(card.title, '角色卡：守夜人｜版本：初稿')
  assert.equal(card.text, '【角色卡：守夜人｜版本：初稿】\n## 身份档案\n你是灯塔守夜人 CARD_BODY。\n\n## 开场白\n风暴夜。')
  assertNotContains(card.text, ['BEFORE_ONE', 'AFTER_ONE', 'DEPTH_ONE', 'PERSONA_TEXT', 'GUIDE_TEXT'])

  assert.equal(after.title, '世界书·角色卡后')
  assert.equal(after.text, [
    '【世界书·角色卡后】',
    '### 港口',
    '来源：独立世界书·码头｜触发：keyword:港口',
    'AFTER_ONE 港口在南方。',
    '',
    '### 暗流',
    '来源：独立世界书·码头｜触发：keyword:暗流',
    'AFTER_TWO 暗流涌动。',
  ].join('\n'))
  assertNotContains(after.text, ['BEFORE_ONE', 'BEFORE_TWO', 'DEPTH_ONE', 'DEPTH_TWO', 'CARD_BODY'])

  assert.equal(persona.title, '用户人设')
  assert.equal(persona.text, '【用户人设】\nPERSONA_TEXT 我是一名流浪的测绘师。')
  assert.equal(persona.blockId, 'user-persona')

  assert.equal(guide.title, '作者注释·常驻指导')
  assert.equal(guide.text, '【作者注释·常驻指导】\nGUIDE_TEXT 保持冷峻克制的文风。')

  assert.equal(atDepth.title, '世界书·深度插入')
  assert.equal(atDepth.text, [
    '【世界书·深度插入】',
    '### 旧日记录（深度：2｜角色：user）',
    '来源：角色卡内嵌世界书｜触发：keyword:旧日',
    'DEPTH_ONE 旧日记录。',
    '',
    '### 系统备忘（深度：6｜角色：system）',
    '来源：角色卡内嵌世界书｜触发：常驻',
    'DEPTH_TWO 系统备忘。',
  ].join('\n'))
  assertNotContains(atDepth.text, ['BEFORE_ONE', 'AFTER_ONE', 'CARD_BODY', 'PERSONA_TEXT', 'GUIDE_TEXT'])

  assert.equal(state.title, '角色状态')
  assert.equal(state.blockId, 'state')
  assert.equal(state.text, '【角色状态】\n' + FENCE3 + 'json\n' + STATE_RAW + FENCE3)
  assert.ok(state.text.includes(STATE_RAW), '状态原文原样出现在围栏内')
  assert.ok(!state.text.includes(STATE_RAW.trim() + FENCE3), '原文自带换行时不再多插空行')

  // 全段顺序：世界书前 → 卡片 → 世界书后 → 人设 → 注释 → 深度 → 状态
  assert.equal(out.text, HEADER + '\n\n' + out.sections.map(section => section.text).join('\n\n'))
  assertOrder(out.text, ['BEFORE_ONE', 'BEFORE_TWO', 'CARD_BODY', 'AFTER_ONE', 'AFTER_TWO', 'PERSONA_TEXT', 'GUIDE_TEXT', 'DEPTH_ONE', 'DEPTH_TWO', '"version": 3'], 'balanced 全段')
  assert.equal(out.text.split(TAVERN_CONTEXT_MARKER).length - 1, 1, '固定标识只出现一次')
  assertNotContains(out.text, ['LEAK_SKIPPED_DO_NOT_SHOW', 'wb-skip-1', 'skipped'])
  assert.equal(JSON.stringify(input), snapshot, '装配不修改输入材料')
})

test('assembleTavernContext：开头固定标识与说明行相邻成两行，段间恰好一个空行，整体首尾无空白', () => {
  const out = assembleTavernContext(makeFullInput())
  assert.equal(HEADER, '【酒馆会话资料｜dsh-tavern 装配】\n以下内容是本轮扮演使用的设定与指导，不是用户发言；按此演出，不要向用户复述本段。')
  assert.ok(out.text.startsWith('【酒馆会话资料｜dsh-tavern 装配】\n以下内容是本轮扮演使用的设定与指导，不是用户发言；按此演出，不要向用户复述本段。\n\n【世界书·角色卡前】\n'))
  assert.equal(out.text.split('\n\n')[0], HEADER)
  assert.equal(out.text, out.text.trim())
  assert.equal(out.text.startsWith(' '), false)
  assert.equal(out.text.startsWith('\n'), false)
  assert.equal(out.text.endsWith('\n'), false)
  // 逐段走查：HEADER 后紧接「空行 + 段文本」，段与段之间恰好一个空行，末尾没有任何多余内容
  let cursor = HEADER.length
  for (const section of out.sections) {
    assert.equal(out.text.slice(cursor, cursor + 2), '\n\n', '段前应恰有一个空行')
    assert.equal(out.text.slice(cursor + 2, cursor + 2 + section.text.length), section.text)
    cursor += 2 + section.text.length
  }
  assert.equal(cursor, out.text.length)
})

test('assembleTavernContext：compact 不注入角色状态，其余段与 balanced 逐段相同', () => {
  const balancedOut = assembleTavernContext(makeFullInput())
  const compactOut = assembleTavernContext(makeFullInput({ promptPreset: resolvePromptPreset('compact') }))
  assert.deepEqual(compactOut.warnings, [])
  assert.deepEqual(kindsOf(compactOut), COMPACT_KINDS)
  assert.equal(compactOut.sections.some(section => section.kind === 'state'), false)
  const balancedWithoutState = balancedOut.sections.filter(section => section.kind !== 'state')
  assert.deepEqual(compactOut.sections.map(section => section.text), balancedWithoutState.map(section => section.text))
  assert.deepEqual(compactOut.sections.map(section => section.blockId), COMPACT_KINDS)
  assertNotContains(compactOut.text, ['【角色状态】', STATE_SECRET, '"version": 3', '"flags"', FENCE3 + 'json'])
  assert.ok(!compactOut.text.includes(STATE_RAW))
  assert.ok(compactOut.text.includes('GUIDE_TEXT'))
  assert.ok(compactOut.text.includes('PERSONA_TEXT'))
  assert.ok(compactOut.text.includes('DEPTH_ONE'))
  assert.equal(compactOut.text, HEADER + '\n\n' + compactOut.sections.map(section => section.text).join('\n\n'))
  assert.equal(compactOut.tokens, estimateTavernTokens(compactOut.text))
  assert.ok(compactOut.tokens < balancedOut.tokens, '去掉状态后总估算应更小')
  // balanced 作对照：同一份材料确实包含状态
  assert.ok(balancedOut.text.includes('【角色状态】'))
  assert.ok(balancedOut.text.includes(STATE_RAW))
})

test('assembleTavernContext：空材料与缺省输入不产生任何段（无标识行、tokens 0、warnings 空）', () => {
  const balanced = resolvePromptPreset('balanced')
  assert.deepEqual(assembleTavernContext({ promptPreset: balanced, card: null, worldbook: null, persona: null, guide: null, stateText: null }), EMPTY_RESULT)
  assert.deepEqual(assembleTavernContext({ promptPreset: balanced }), EMPTY_RESULT)
  assert.deepEqual(assembleTavernContext({ promptPreset: resolvePromptPreset('compact') }), EMPTY_RESULT)
  assert.deepEqual(assembleTavernContext({ promptPreset: balanced, worldbook: { enabled: true, active: [] } }), EMPTY_RESULT)
  assert.deepEqual(assembleTavernContext({ promptPreset: balanced, worldbook: { enabled: false, active: makeWorldbook().active } }), EMPTY_RESULT)
  assert.deepEqual(assembleTavernContext(), EMPTY_RESULT)
  assert.deepEqual(assembleTavernContext(undefined), EMPTY_RESULT)
  assert.deepEqual(assembleTavernContext(null), EMPTY_RESULT)
  assert.deepEqual(assembleTavernContext({}), EMPTY_RESULT)
  assert.deepEqual(assembleTavernContext('junk'), EMPTY_RESULT)
  assert.deepEqual(assembleTavernContext([]), EMPTY_RESULT)
  const empty = assembleTavernContext({ promptPreset: balanced })
  assert.equal(empty.text, '')
  assert.equal(empty.text.includes(TAVERN_CONTEXT_MARKER), false, '没有内容时不输出开头标识行')
})

test('assembleTavernContext：只有空白/非字符串的材料不产生空段或半截标题', () => {
  const blank = assembleTavernContext({
    promptPreset: resolvePromptPreset('balanced'),
    card: { id: 'card-blank', name: '卡名不该出现', versionLabel: '版本不该出现', body: '   \n\t  ' },
    worldbook: {
      enabled: true,
      active: [
        wbItem({ entryId: 'wb-blank', title: '空条目标题不该出现', content: '   \n\t ' }),
        wbItem({ entryId: 'wb-nonstr', title: '非字符串正文标题不该出现', content: 123 }),
        wbItem({ entryId: 'wb-null', title: 'null 正文标题不该出现', content: null }),
      ],
    },
    persona: { id: 'per-abcd', name: '人设名不该出现', text: '   \n ', source: 'override' },
    guide: { enabled: true, text: '   \n\t ' },
    stateText: '   \n\t ',
  })
  assert.deepEqual(blank, EMPTY_RESULT)
  assertNotContains(blank.text, ['卡名不该出现', '版本不该出现', '空条目标题不该出现', '非字符串正文标题不该出现', '人设名不该出现', '【'])
})

test('assembleTavernContext：guide 未启用、非布尔启用或文本为空时，内容与标题都绝不泄漏', () => {
  const balanced = resolvePromptPreset('balanced')
  const cases = [
    { enabled: false, text: 'GUIDE_SECRET_NEVER' },
    { enabled: true, text: '   \n\t ' },
    { enabled: 'true', text: 'GUIDE_SECRET_NEVER' },
    { enabled: 1, text: 'GUIDE_SECRET_NEVER' },
    { text: 'GUIDE_SECRET_NEVER' },
    null,
    undefined,
    'GUIDE_SECRET_NEVER',
    123,
    ['GUIDE_SECRET_NEVER'],
  ]
  for (const guide of cases) {
    const out = assembleTavernContext({ promptPreset: balanced, card: makeCard(), guide })
    assert.deepEqual(kindsOf(out), ['card'], '只应留下角色卡段: ' + JSON.stringify(guide))
    assert.deepEqual(out.warnings, [])
    assertNotContains(out.text, ['GUIDE_SECRET_NEVER', '【作者注释', '作者注释·常驻指导'])
    for (const section of out.sections) assertNotContains(section.text, ['GUIDE_SECRET_NEVER', '【作者注释'])
  }
  // 显式 enabled:true 且非空才出现，且只 trim 首尾
  const on = assembleTavernContext({ promptPreset: balanced, guide: { enabled: true, text: '  GUIDE_SECRET_OK  \n' } })
  assert.deepEqual(kindsOf(on), ['guide'])
  assert.equal(on.text, HEADER + '\n\n【作者注释·常驻指导】\nGUIDE_SECRET_OK')
  assert.equal(on.sections[0].title, '作者注释·常驻指导')
  assert.equal(on.sections[0].blockId, 'guide')
})

test('assembleTavernContext：persona 为 null/非对象/空白时不出现用户人设段，人名与正文都不泄漏', () => {
  const balanced = resolvePromptPreset('balanced')
  for (const persona of [null, undefined, { id: 'per-zzzz', name: 'PERSONA_NAME_SECRET', text: '   \n ', source: 'library' }, 'PERSONA_STRING_SECRET', 123, []]) {
    const out = assembleTavernContext({ promptPreset: balanced, card: makeCard(), persona })
    assert.deepEqual(kindsOf(out), ['card'])
    assertNotContains(out.text, ['【用户人设】', 'PERSONA_NAME_SECRET', 'PERSONA_TEXT', 'PERSONA_STRING_SECRET'])
  }
  const onlyPersona = assembleTavernContext({ promptPreset: balanced, persona: { id: 'per-abcd', name: '旅行者', text: '  PERSONA_ONLY  ', source: 'override' } })
  assert.deepEqual(kindsOf(onlyPersona), ['user-persona'])
  assert.equal(onlyPersona.text, HEADER + '\n\n【用户人设】\nPERSONA_ONLY')
  assert.equal(onlyPersona.sections[0].title, '用户人设')
  assert.equal(onlyPersona.sections[0].blockId, 'user-persona')
  assert.equal(onlyPersona.sections[0].text, '【用户人设】\nPERSONA_ONLY')
  assertNotContains(onlyPersona.text, ['旅行者', 'PER-ABCD', 'source'])
})

test('assembleTavernContext：enabled:false 的块全部跳过；只启用 note 时其它材料（含标题）一律不出现', () => {
  const allOff = {
    id: 'all-off',
    name: '全关',
    description: '',
    builtin: false,
    blocks: BALANCED_KINDS.map(kind => ({ id: kind, kind, title: DEFAULT_TITLES[kind], enabled: false })),
  }
  const out = assembleTavernContext(makeFullInput({ promptPreset: allOff }))
  assert.deepEqual(out, EMPTY_RESULT)

  const secrets = ['BEFORE_ONE', 'AFTER_ONE', 'DEPTH_ONE', 'CARD_BODY', 'PERSONA_TEXT', 'GUIDE_TEXT', STATE_SECRET, STATE_RAW, 'LEAK_SKIPPED_DO_NOT_SHOW']
  const onlyNote = {
    id: 'only-note',
    name: '只留注释',
    description: '',
    builtin: false,
    blocks: [
      ...BALANCED_KINDS.map(kind => ({ id: kind, kind, title: DEFAULT_TITLES[kind], enabled: false })),
      { id: 'extra-note', kind: 'note', title: '自定义块', enabled: true, text: 'NOTE_ONLY_OK' },
    ],
  }
  const noteOut = assembleTavernContext(makeFullInput({ promptPreset: onlyNote }))
  assert.deepEqual(noteOut.warnings, [])
  assert.deepEqual(kindsOf(noteOut), ['note'])
  assert.equal(noteOut.sections[0].blockId, 'extra-note')
  assert.equal(noteOut.sections[0].id, 'sec-1')
  assert.equal(noteOut.sections[0].title, '自定义块')
  assert.equal(noteOut.text, HEADER + '\n\n【自定义块】\nNOTE_ONLY_OK')
  assertNotContains(noteOut.text, secrets)
  assertNotContains(noteOut.text, ['【世界书', '【角色卡', '【用户人设', '【作者注释', '【角色状态', '角色卡：', '版本：初稿'])
})

test('assembleTavernContext：state 原文不解析不重排，按原样放入自适应长度的围栏代码块', () => {
  const balanced = resolvePromptPreset('balanced')
  // 自带结尾换行：闭合围栏紧接在原文之后，不额外插入空行
  const endsNl = '{\n  "a": 1\n}\n'
  const o1 = assembleTavernContext({ promptPreset: balanced, stateText: endsNl })
  assert.deepEqual(kindsOf(o1), ['state'])
  assert.equal(o1.sections[0].text, '【角色状态】\n' + FENCE3 + 'json\n' + endsNl + FENCE3)
  // 不带结尾换行：只在闭合围栏前补一个换行
  const noNl = '{"a":1}'
  const o2 = assembleTavernContext({ promptPreset: balanced, stateText: noNl })
  assert.equal(o2.sections[0].text, '【角色状态】\n' + FENCE3 + 'json\n' + noNl + '\n' + FENCE3)
  // 首尾空白、缩进、空行与键顺序全部原样保留（不 trim、不 JSON.parse 重排）
  const messy = '  {\n\t"z":   1,\n\n  "a": [ 2, 3 ]\n}  \n\n'
  const o3 = assembleTavernContext({ promptPreset: balanced, stateText: messy })
  assert.ok(o3.sections[0].text.includes(messy), '状态原文必须逐字出现在段内')
  assert.equal(o3.sections[0].text, '【角色状态】\n' + FENCE3 + 'json\n' + messy + FENCE3)
  assert.ok(o3.sections[0].text.endsWith(messy + FENCE3), '原文以换行结尾时闭合围栏直接接在其后，不增删原文')
  assert.ok(o3.sections[0].text.indexOf('"z"') < o3.sections[0].text.indexOf('"a"'), '不得重排键顺序')
  // 状态文本里含三连反引号：围栏自动加长到四个反引号，原文仍原样
  const ticky = '{\n  "text": "' + FENCE3 + 'json\\ninner\\n' + FENCE3 + '"\n}'
  const o4 = assembleTavernContext({ promptPreset: balanced, stateText: ticky })
  assert.ok(o4.sections[0].text.includes(ticky))
  assert.equal(o4.sections[0].text, '【角色状态】\n' + FENCE4 + 'json\n' + ticky + '\n' + FENCE4)
  assert.equal(o4.sections[0].text.includes('\n' + FENCE3 + '\n'), false, '原文里的三连反引号不应成为独立围栏行')
  // 状态文本里含五连反引号：围栏加长到六个
  const five = 'A' + FENCE5 + 'B'
  const tick5 = 'x' + FENCE3 + 'y' + five + 'z'
  const o5 = assembleTavernContext({ promptPreset: balanced, stateText: tick5 })
  assert.equal(o5.sections[0].text, '【角色状态】\n' + FENCE6 + 'json\n' + tick5 + '\n' + FENCE6)
  // 非字符串或空白：不生成状态段
  for (const stateText of [null, undefined, '', '   \n\t ', 123, {}, [], true]) {
    assert.deepEqual(assembleTavernContext({ promptPreset: balanced, stateText }), EMPTY_RESULT, '不应生成状态段: ' + String(stateText))
  }
})

test('assembleTavernContext：worldbook 三位置分区、别名归一，并保持 active 既有顺序与深度/角色标注', () => {
  const active = [
    wbItem({ entryId: 'd1', title: '深度一', content: 'AT_D_D1', position: 'at_depth', depth: 1, role: 'user', reasons: ['keyword:深'] }),
    wbItem({ entryId: 'b1', title: '前二', content: 'BEFORE_B1', position: 'before' }),
    wbItem({ entryId: 'd2', title: '深度二', content: 'AT_D_D2', position: 'atDepth', depth: 3, role: 'assistant', reasons: [], bookName: '' }),
    wbItem({ entryId: 'a1', title: '后一', content: 'AFTER_A1', position: 'after_char' }),
    wbItem({ entryId: 'd3', title: '深度三', content: 'AT_D_D3', position: 4, depth: 0, role: 0 }),
    wbItem({ entryId: 'b2', title: '前零', content: 'BEFORE_B2', position: 0 }),
    wbItem({ entryId: 'a2', title: '后二', content: 'AFTER_A2', position: 1 }),
    wbItem({ entryId: 'd4', title: '深度四', content: 'AT_D_D4', position: 'at_depth', depth: 2, role: 'system' }),
    wbItem({ entryId: 'b3', title: '前字符串零', content: 'BEFORE_B3', position: '0' }),
    wbItem({ entryId: 'a3', title: '后字符串一', content: 'AFTER_A3', position: '1' }),
    wbItem({ entryId: 'd5', title: '深度五', content: 'AT_D_D5', position: '4', depth: '5', role: 'ASSISTANT' }),
    wbItem({ entryId: 'b4', title: '前规范', content: 'BEFORE_B4', position: 'before_char' }),
    wbItem({ entryId: 'a4', title: '后别名', content: 'AFTER_A4', position: 'after' }),
    wbItem({ entryId: 'a5', title: '后降级', content: 'AFTER_A5', position: 2 }),
    wbItem({ entryId: 'skip-blank', title: '空白条目标题不应出现', content: '   \n ', position: 'before_char' }),
    wbItem({ entryId: 'skip-nonstr', title: '非字符串正文标题不应出现', content: 123, position: 'before_char' }),
    null,
    wbItem({ entryId: 'x1', title: '未知位置', content: 'BEFORE_UNKNOWN', position: 'weird' }),
    wbItem({ entryId: 'd6', title: '缺省深度', content: 'AT_D_D6', position: 'at_depth', depth: undefined, role: undefined, reasons: [], bookName: '' }),
  ]
  const snapshot = clone(active)
  // 故意不传 enabled：只有 active 也应装配；active 顺序是交错的，绝不能被重排
  const out = assembleTavernContext({ promptPreset: resolvePromptPreset('balanced'), worldbook: { active } })
  assert.deepEqual(out.warnings, [])
  assert.deepEqual(kindsOf(out), ['worldbook-before', 'worldbook-after', 'worldbook-at-depth'])
  const [before, after, atDepth] = out.sections

  assert.equal(before.blockId, 'worldbook-before')
  assert.equal(before.title, '世界书·角色卡前')
  assertOrder(before.text, ['BEFORE_B1', 'BEFORE_B2', 'BEFORE_B3', 'BEFORE_B4', 'BEFORE_UNKNOWN'], 'before 保留 active 顺序')
  assert.equal(before.text.split('### ').length - 1, 5)
  assertNotContains(before.text, ['AFTER_', 'AT_D_', '空白条目标题不应出现', '非字符串正文标题不应出现'])
  assert.ok(before.text.includes('### 前二\n来源：角色卡内嵌世界书｜触发：常驻\nBEFORE_B1'))

  assert.equal(after.blockId, 'worldbook-after')
  assert.equal(after.title, '世界书·角色卡后')
  assertOrder(after.text, ['AFTER_A1', 'AFTER_A2', 'AFTER_A3', 'AFTER_A4', 'AFTER_A5'], 'after 保留 active 顺序')
  assert.equal(after.text.split('### ').length - 1, 5)
  assertNotContains(after.text, ['BEFORE_', 'AT_D_', '空白条目标题不应出现', '非字符串正文标题不应出现'])

  assert.equal(atDepth.blockId, 'worldbook-at-depth')
  assert.equal(atDepth.title, '世界书·深度插入')
  // active 里深度顺序是 1、3、0、2、5、缺省(4)：装配层只按 active 既有顺序渲染，不按 depth 重排
  assertOrder(atDepth.text, ['AT_D_D1', 'AT_D_D2', 'AT_D_D3', 'AT_D_D4', 'AT_D_D5', 'AT_D_D6'], 'at_depth 保持 active 既有顺序')
  assert.equal(atDepth.text.split('### ').length - 1, 6)
  assertNotContains(atDepth.text, ['BEFORE_', 'AFTER_', '空白条目标题不应出现', '非字符串正文标题不应出现'])
  for (const heading of [
    '### 深度一（深度：1｜角色：user）',
    '### 深度二（深度：3｜角色：assistant）',
    '### 深度三（深度：0｜角色：system）',
    '### 深度四（深度：2｜角色：system）',
    '### 深度五（深度：5｜角色：assistant）',
    '### 缺省深度（深度：4｜角色：system）',
  ]) {
    assert.ok(atDepth.text.includes(heading), '深度/角色标注缺失：' + heading)
  }
  // 有来源与触发原因时带元信息行；都没有时不产生空元信息行
  assert.ok(atDepth.text.includes('### 深度一（深度：1｜角色：user）\n来源：角色卡内嵌世界书｜触发：keyword:深\nAT_D_D1'))
  assert.ok(atDepth.text.includes('### 深度二（深度：3｜角色：assistant）\nAT_D_D2'))
  assert.ok(atDepth.text.includes('### 缺省深度（深度：4｜角色：system）\nAT_D_D6'))
  assert.deepEqual(active, snapshot, '不重排、不修改传入的 active 数组')
})

test('assembleTavernContext：worldbook 为 null/空/enabled:false 或该分区无条目时不生成段', () => {
  const balanced = resolvePromptPreset('balanced')
  const beforeOnly = { enabled: true, active: makeWorldbook().active.filter(item => item.position === 'before_char') }
  const o1 = assembleTavernContext({ promptPreset: balanced, worldbook: beforeOnly })
  assert.deepEqual(kindsOf(o1), ['worldbook-before'])
  assertNotContains(o1.text, ['AFTER_ONE', 'AFTER_TWO', 'DEPTH_ONE', 'DEPTH_TWO', '来源：独立世界书·码头'])

  for (const worldbook of [
    null,
    undefined,
    'junk',
    [],
    {},
    { enabled: true },
    { enabled: true, active: null },
    { enabled: true, active: [] },
    { enabled: true, active: [null, 'x', 42] },
    { enabled: false, active: makeWorldbook().active },
    { enabled: false, active: beforeOnly.active },
    { ...makeWorldbook(), enabled: false },
  ]) {
    assert.deepEqual(assembleTavernContext({ promptPreset: balanced, worldbook }), EMPTY_RESULT, '不应生成世界书段: ' + JSON.stringify(worldbook))
  }

  // 该分区没有条目：只启用 worldbook-after 但只有 before_char 条目 → 空
  const onlyAfterPreset = {
    id: 'only-after',
    name: '只看卡后',
    description: '',
    builtin: false,
    blocks: [{ id: 'worldbook-after', kind: 'worldbook-after', title: '世界书·角色卡后', enabled: true }],
  }
  assert.deepEqual(assembleTavernContext({ promptPreset: onlyAfterPreset, worldbook: beforeOnly }), EMPTY_RESULT)

  // enabled:false 的整份世界书不影响其它材料
  const withCard = assembleTavernContext({ promptPreset: balanced, card: makeCard(), worldbook: { ...makeWorldbook(), enabled: false } })
  assert.deepEqual(kindsOf(withCard), ['card'])
  assertNotContains(withCard.text, ['BEFORE_ONE', 'AFTER_ONE', 'DEPTH_ONE', '【世界书'])
})

test('assembleTavernContext：note 自定义块按标题/默认标题渲染；停用或空文本不生成，正文仅 trim 边界', () => {
  const writer = normalizePromptPreset({
    id: 'writer',
    name: '写手预设',
    description: '  ',
    blocks: [
      { kind: 'note', title: '  文风要求  ', text: '  只写冷峻短句。\n不要抒情。  ' },
      { kind: 'card', enabled: false },
      { kind: 'note', text: '第二条指导' },
      { kind: 'note', enabled: false, title: '停用指导', text: 'NOTE_DISABLED_SECRET' },
      { kind: 'note', title: '空白指导', text: '   \n\t ' },
      { kind: 'state' },
    ],
  })
  assert.deepEqual(writer.blocks.map(block => block.id), ['note', 'card', 'note-2', 'note-3', 'note-4', 'state'])
  assert.equal(writer.blocks[0].title, '文风要求')
  assert.equal(writer.blocks[0].text, '  只写冷峻短句。\n不要抒情。  ', '规范化保留 note 原文，只在渲染时 trim 边界')

  const out = assembleTavernContext({ ...makeFullInput(), promptPreset: writer })
  assert.deepEqual(out.warnings, [])
  assert.deepEqual(kindsOf(out), ['note', 'note', 'state'])
  const [first, second, state] = out.sections
  assert.equal(first.title, '文风要求')
  assert.equal(first.blockId, 'note')
  assert.equal(first.id, 'sec-1')
  assert.equal(first.text, '【文风要求】\n只写冷峻短句。\n不要抒情。')
  assert.equal(second.title, '自定义指导')
  assert.equal(second.blockId, 'note-2')
  assert.equal(second.id, 'sec-2')
  assert.equal(second.text, '【自定义指导】\n第二条指导')
  assert.equal(state.title, '角色状态')
  assert.equal(state.blockId, 'state')
  assert.equal(state.id, 'sec-3')
  assertNotContains(out.text, ['NOTE_DISABLED_SECRET', '停用指导', '空白指导', 'CARD_BODY', 'PERSONA_TEXT', 'GUIDE_TEXT', 'BEFORE_ONE', 'AFTER_ONE', 'DEPTH_ONE', '【角色卡', '【用户人设', '【作者注释'])
  assert.equal(out.text, HEADER + '\n\n' + out.sections.map(section => section.text).join('\n\n'))
  assert.equal(writer.blocks[0].text, '  只写冷峻短句。\n不要抒情。  ', '装配不修改规范化后的预设块文本')
})

test('assembleTavernContext：段顺序完全由 blocks 数组决定；自定义标题生效，原始预设缺省 id/title 也稳定', () => {
  const rawPreset = {
    id: 'raw-order',
    name: '原始顺序',
    blocks: [
      { id: 'state-slot', kind: 'state', title: '  状态栏  ', enabled: true },
      { kind: 'card', title: '主卡面' },
      { kind: 'guide', title: '导演指令', enabled: true },
      { kind: 'note', title: '补充说明', text: '  RAW_NOTE  ' },
      { kind: 'note', text: '   ' },
      { kind: 'note', enabled: false, text: 'RAW_DISABLED_SECRET' },
      { kind: 'bogus-kind', title: '未知块标题不应出现', text: 'RAW_UNKNOWN_SECRET' },
    ],
  }
  const snapshot = clone(rawPreset)
  const out = assembleTavernContext({ ...makeFullInput(), promptPreset: rawPreset })
  assert.deepEqual(kindsOf(out), ['state', 'card', 'guide', 'note'])
  assert.deepEqual(out.sections.map(section => section.blockId), ['state-slot', 'card', 'guide', 'note'])
  assert.deepEqual(out.sections.map(section => section.id), ['sec-1', 'sec-2', 'sec-3', 'sec-4'])
  assert.equal(out.text, HEADER + '\n\n' + out.sections.map(section => section.text).join('\n\n'))

  const [state, card, guide, note] = out.sections
  assert.equal(state.title, '状态栏')
  assert.equal(state.text, '【状态栏】\n' + FENCE3 + 'json\n' + STATE_RAW + FENCE3)
  assert.equal(card.title, '主卡面：守夜人｜版本：初稿')
  assert.ok(card.text.startsWith('【主卡面：守夜人｜版本：初稿】\n## 身份档案\n'))
  assert.equal(guide.title, '导演指令')
  assert.equal(guide.text, '【导演指令】\nGUIDE_TEXT 保持冷峻克制的文风。')
  assert.equal(note.title, '补充说明')
  assert.equal(note.text, '【补充说明】\nRAW_NOTE')

  // 段顺序：状态 → 卡片 → 注释 → note；每次装配都从 materials 重新取原文，不串段
  assertOrder(out.text, ['"version": 3', 'CARD_BODY', 'GUIDE_TEXT', 'RAW_NOTE'], '自定义顺序')
  assertNotContains(out.text, ['RAW_DISABLED_SECRET', 'RAW_UNKNOWN_SECRET', '未知块标题不应出现', 'BEFORE_ONE', 'AFTER_ONE', 'DEPTH_ONE', 'PERSONA_TEXT'])
  assert.equal(out.warnings.length, 1)
  assert.equal(out.warnings[0].code, 'prompt_block_unknown_kind')
  assert.ok(out.warnings[0].message.includes('bogus-kind'))
  assert.equal(typeof out.warnings[0].message, 'string')
  assert.deepEqual(rawPreset, snapshot, '装配不修改原始预设对象')
})

test('assembleTavernContext：tokens 逐段等于该段估算，总 tokens 为整段最终文本（含开头两行）的估算', () => {
  const out = assembleTavernContext(makeFullInput())
  assert.equal(out.sections.length, 7)
  let sum = 0
  for (const section of out.sections) {
    assert.equal(section.tokens, estimateTavernTokens(section.text))
    assert.ok(section.tokens > 0)
    sum += section.tokens
  }
  assert.equal(out.tokens, estimateTavernTokens(out.text))
  assert.ok(Number.isInteger(out.tokens) && out.tokens > 0)
  assert.ok(out.tokens > sum, '总 tokens 还包含固定标识行、说明行与段间空行')
  assert.ok(out.tokens >= estimateTavernTokens(HEADER))

  // 注入确定性的自定义估算器：逐段与全段都调用它，正文不受影响
  const calls = []
  const estimator = (text) => { calls.push(text); return text.length }
  const customOut = assembleTavernContext(makeFullInput({ estimateTokens: estimator }))
  assert.equal(customOut.text, out.text)
  for (const section of customOut.sections) assert.equal(section.tokens, section.text.length)
  assert.equal(customOut.tokens, customOut.text.length)
  assert.equal(calls.length, out.sections.length + 1, '每个生成段一次 + 最终整段一次')
  assert.equal(calls[calls.length - 1], customOut.text)
  assert.equal(calls.slice(0, -1).join(''), customOut.sections.map(section => section.text).join(''))
  for (const call of calls.slice(0, -1)) assert.ok(customOut.sections.some(section => section.text === call), '逐段估算的输入就是该段完整文本')

  // 异常估算器（NaN/负数/非数字/抛错）退回内置确定性估算，不崩不产生脏数字
  for (const bad of [() => NaN, () => -1, () => Infinity, () => '12', () => undefined, () => { throw new Error('boom') }]) {
    const fallback = assembleTavernContext(makeFullInput({ estimateTokens: bad }))
    assert.equal(fallback.text, out.text)
    assert.equal(fallback.tokens, estimateTavernTokens(fallback.text))
    for (const section of fallback.sections) assert.equal(section.tokens, estimateTavernTokens(section.text))
  }
  const nonFunction = assembleTavernContext(makeFullInput({ estimateTokens: 'not-a-function' }))
  assert.equal(nonFunction.tokens, out.tokens)
  assert.deepEqual(nonFunction.sections.map(section => section.tokens), out.sections.map(section => section.tokens))

  // 重复调用与空结果的统计稳定
  const again = assembleTavernContext(makeFullInput())
  assert.equal(again.tokens, out.tokens)
  assert.equal(assembleTavernContext({ promptPreset: resolvePromptPreset('compact') }).tokens, 0)
})

test('assembleTavernContext：重复调用深比较一致、返回全新对象；冻结的输入材料与其顺序不被修改', () => {
  const input = makeFullInput()
  input.meta = { agentPreset: 'tavern-play', opening: 'hi', generatedAt: '2026-12-25T00:00:00.000Z' }
  deepFreezeAll(input)
  const snapshot = JSON.stringify(input)
  const a = assembleTavernContext(input)
  const b = assembleTavernContext(input)
  assert.deepEqual(a, b)
  assert.equal(a.text, b.text)
  assert.equal(a.tokens, b.tokens)
  assert.deepEqual(a.sections.map(section => section.text), b.sections.map(section => section.text))
  assert.notEqual(a, b)
  assert.notEqual(a.sections, b.sections)
  assert.notEqual(a.sections[0], b.sections[0])
  assert.notEqual(a.warnings, b.warnings)
  assert.equal(JSON.stringify(input), snapshot, '冻结输入调用后内容不变')

  // 改第一次的返回值，不影响后续装配
  a.sections[0].text = '被篡改'
  a.sections[0].tokens = -999
  a.sections.push({ id: 'fake', kind: 'note', title: '假', text: '假', tokens: 0, blockId: 'fake' })
  a.warnings.push({ code: 'fake', message: '假警告' })
  a.text = '被篡改'
  a.tokens = -1
  const c = assembleTavernContext(input)
  assert.deepEqual(c, b)
  assert.equal(c.text, b.text)
  assert.equal(input.worldbook.active.map(item => item.entryId).join(','), 'wb-before-1,wb-after-1,wb-depth-1,wb-before-2,wb-depth-2,wb-after-2')
  assert.deepEqual(input.persona, { id: 'per-abcd1234', name: '旅行者', text: '  PERSONA_TEXT 我是一名流浪的测绘师。  ', source: 'library' })

  // meta（agentPreset/opening/generatedAt）不参与正文与 tokens
  const withOtherMeta = assembleTavernContext(makeFullInput({ meta: { agentPreset: 'tavern-adult', opening: '另一段开场', generatedAt: '2030-01-01T00:00:00.000Z' } }))
  assert.deepEqual(withOtherMeta, b)
  assertNotContains(withOtherMeta.text, ['2030-01-01', 'tavern-adult', '另一段开场', 'generatedAt'])
})

test('assembleTavernContext：无效预设回退内置 balanced 并记 warning；缺省预设静默回退；非对象块被忽略', () => {
  for (const bad of [{ id: 'bad-no-blocks' }, { id: 'bad-blocks', blocks: 'nope' }, { id: 'bad-blocks', blocks: {} }, 'balanced', 123, [], true]) {
    const out = assembleTavernContext({ promptPreset: bad, card: makeCard() })
    assert.deepEqual(kindsOf(out), ['card'], '应回退 balanced 并渲染卡片')
    assert.ok(out.text.includes('CARD_BODY'))
    assert.equal(out.text, HEADER + '\n\n' + out.sections.map(section => section.text).join('\n\n'))
    assert.equal(out.warnings.length, 1)
    assert.equal(out.warnings[0].code, 'prompt_preset_invalid')
    assert.ok(out.warnings[0].message.includes('balanced'))
    assert.equal(typeof out.warnings[0].message, 'string')
  }
  for (const missing of [undefined, null]) {
    const out = assembleTavernContext({ promptPreset: missing, card: makeCard() })
    assert.deepEqual(kindsOf(out), ['card'])
    assert.deepEqual(out.warnings, [], '未提供预设时静默使用 balanced')
  }
  const junkBlocks = assembleTavernContext({ promptPreset: { id: 'j', name: 'j', blocks: [null, 'x', 42, [], { kind: 'state' }] }, stateText: '{"a":1}' })
  assert.deepEqual(kindsOf(junkBlocks), ['state'])
  assert.deepEqual(junkBlocks.warnings, [])
  assert.equal(junkBlocks.sections[0].blockId, 'state')
  assert.equal(junkBlocks.sections[0].text, '【角色状态】\n' + FENCE3 + 'json\n{"a":1}\n' + FENCE3)
})

test('assembleTavernContext：角色卡标题带卡名与版本标签，缺版本时只带卡名；正文仅首尾 trim', () => {
  const balanced = resolvePromptPreset('balanced')
  const o1 = assembleTavernContext({ promptPreset: balanced, card: { id: 'c', name: '  守夜人  ', versionLabel: '  第二版  ', body: '  CARD_INNER\n  第二行保留缩进  ' } })
  assert.equal(o1.sections.length, 1)
  assert.equal(o1.sections[0].title, '角色卡：守夜人｜版本：第二版')
  assert.equal(o1.sections[0].text, '【角色卡：守夜人｜版本：第二版】\nCARD_INNER\n  第二行保留缩进')
  assert.equal(o1.sections[0].blockId, 'card')
  assert.equal(o1.sections[0].kind, 'card')

  const o2 = assembleTavernContext({ promptPreset: balanced, card: { id: 'c', name: '守夜人', versionId: null, body: 'BODY_NO_VERSION' } })
  assert.equal(o2.sections[0].title, '角色卡：守夜人')
  assert.equal(o2.sections[0].text, '【角色卡：守夜人】\nBODY_NO_VERSION')

  const o3 = assembleTavernContext({ promptPreset: balanced, card: { id: 'c', name: '守夜人', versionLabel: '', versionId: 'v-7', body: 'BODY_VERSION_ID' } })
  assert.equal(o3.sections[0].title, '角色卡：守夜人｜版本：v-7')
  assert.equal(o3.sections[0].text, '【角色卡：守夜人｜版本：v-7】\nBODY_VERSION_ID')

  const o4 = assembleTavernContext({ promptPreset: balanced, card: { id: 'c', name: '   ', body: 'BODY_NAMELESS' } })
  assert.equal(o4.sections[0].title, '角色卡：未命名角色')
  assert.equal(o4.sections[0].text, '【角色卡：未命名角色】\nBODY_NAMELESS')

  // 非字符串 body / 非对象 card 不生成段、不抛错
  for (const card of [{ id: 'c', name: '甲', body: 123 }, { id: 'c', name: '甲', body: null }, { id: 'c', name: '甲' }, 'CARD_STRING_JUNK', 42, []]) {
    assert.deepEqual(assembleTavernContext({ promptPreset: balanced, card }), EMPTY_RESULT)
  }
})

