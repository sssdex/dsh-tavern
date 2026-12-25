import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BM25_DEFAULTS,
  CJK_STOPWORDS,
  EN_STOPWORDS,
  MEMORY_KINDS,
  MEMORY_LIMITS,
  MEMORY_VERSION,
  buildIndex,
  makeSnippet,
  normalizeMemoryEntry,
  normalizeMemoryState,
  retrieveMemory,
  searchHistory,
  searchMemory,
  searchTexts,
  splitMemoryByCut,
  tokenize,
  validateSummaryRefs,
} from '../lib/memory.mjs'

/* ────────────────────────── 测试夹具与小工具 ────────────────────────── */

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item)
  } else {
    for (const key of Object.keys(value)) deepFreeze(value[key])
  }
  return Object.freeze(value)
}

function snapshot(value) {
  return structuredClone(value)
}

function hasLoneSurrogate(text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code >= 0xD800 && code <= 0xDBFF) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0
      if (!(next >= 0xDC00 && next <= 0xDFFF)) return true
      i += 1
    } else if (code >= 0xDC00 && code <= 0xDFFF) {
      return true
    }
  }
  return false
}

function memoryFixture() {
  return [
    normalizeMemoryEntry({ id: 'mem-note-0001', kind: 'note', title: '守夜须知', text: '灯塔的守夜人每晚点亮灯火，灯塔不能熄灭。', tags: ['守夜', '规矩'], introducedAtSeq: 2 }),
    normalizeMemoryEntry({ id: 'mem-fact-0001', kind: 'fact', title: '契约', text: '守夜人与灯塔订立契约：dragon 出现时敲钟三次。', tags: ['守夜', '契约'], introducedAtSeq: 1 }),
    normalizeMemoryEntry({ id: 'mem-world-0001', kind: 'world', title: '月蚀', text: '月蚀之夜，灯塔外出现浓雾，守夜人必须留在塔内。', tags: ['月蚀'], introducedAtSeq: 5 }),
    normalizeMemoryEntry({ id: 'mem-sum-0001', kind: 'summary', title: '前情摘要', text: '守夜人在灯塔击退了 dragon，灯塔恢复火光。', tags: ['摘要'], sourceRefs: [{ sessionId: 'session-abc', seq: 12, role: 'assistant', quote: '灯塔恢复火光。' }], introducedAtSeq: 5 }),
    normalizeMemoryEntry({ id: 'mem-note-0002', kind: 'note', title: '无关', text: '集市上出售苹果和蜂蜜。', tags: ['日常'], introducedAtSeq: 0 }),
  ]
}

function historyFixture() {
  return [
    { id: 'msg-u1', role: 'user', seq: 1, turn: 1, floor: 1, text: '我在灯塔下遇见一位守夜人。' },
    { id: 'msg-a1', role: 'assistant', seq: 2, turn: 1, floor: 1, content: '守夜人抬头望向钟楼，说暴风雨要来了。' },
    { role: 'user', seq: 5, turn: 3, floor: 2, content: '灯塔的灯火还亮着吗？' },
    { id: 'msg-a2', role: 'assistant', seq: 6, turn: 3, floor: 2, text: '灯塔的灯火没有熄灭，守夜人正在添油。' },
    { id: 'msg-u2', role: 'user', seq: 9, turn: 4, floor: 3, text: '集市上买了苹果。' },
    { id: 'msg-sys', role: 'narrator', seq: 10, text: '守夜人敲响了午夜的钟。' },
    { id: 'msg-empty', role: 'assistant', seq: 11, text: '   ' },
    { id: 'msg-bad', role: null, seq: 12, text: '守夜人没有角色。' },
  ]
}

function retrieveFixture() {
  return {
    entries: [
      normalizeMemoryEntry({ id: 'mem-fact-0001', kind: 'fact', title: '钟楼', text: '钟楼的铜钟在午夜敲响三次。', tags: ['钟楼'], introducedAtSeq: 1 }),
      normalizeMemoryEntry({ id: 'mem-fact-0002', kind: 'fact', title: '钟楼旧事', text: '钟楼的铜钟曾经在黄昏响起。', tags: ['钟楼'], introducedAtSeq: 2 }),
      normalizeMemoryEntry({ id: 'mem-sum-0001', kind: 'summary', title: '摘要', text: '钟楼铜钟的摘要：守夜人敲钟驱雾。', tags: ['摘要'], sourceRefs: [{ sessionId: 'session-abc', seq: 7, role: 'assistant', quote: '钟声响起。' }], introducedAtSeq: 3 }),
      normalizeMemoryEntry({ id: 'mem-note-0009', kind: 'note', title: '杂记', text: '海风带着盐味。', tags: ['海边'], introducedAtSeq: 0 }),
    ],
    messages: [
      { id: 'msg-u1', role: 'user', seq: 1, turn: 1, floor: 1, text: '钟楼上的铜钟为什么在午夜响起？' },
      { id: 'msg-a1', role: 'assistant', seq: 2, turn: 1, floor: 1, text: '钟楼的铜钟每夜只敲三次。' },
      { id: 'msg-u2', role: 'user', seq: 3, turn: 2, floor: 2, text: '海风很大。' },
    ],
  }
}

/* ────────────────────────── 常量 ────────────────────────── */

test('冻结常量：版本、kind 白名单、默认参数与上限', () => {
  assert.equal(MEMORY_VERSION, 1)
  assert.deepEqual([...MEMORY_KINDS], ['note', 'fact', 'world', 'summary'])
  for (const value of [MEMORY_KINDS, MEMORY_LIMITS, BM25_DEFAULTS, EN_STOPWORDS, CJK_STOPWORDS]) {
    assert.ok(Object.isFrozen(value))
  }
  assert.deepEqual({ ...BM25_DEFAULTS }, { k1: 1.5, b: 0.75 })
  assert.equal(MEMORY_LIMITS.text, 100000)
  assert.equal(MEMORY_LIMITS.title, 120)
  assert.equal(MEMORY_LIMITS.tags, 20)
  assert.equal(MEMORY_LIMITS.tag, 40)
  assert.equal(MEMORY_LIMITS.sourceRefs, 50)
  assert.equal(MEMORY_LIMITS.snippet, 240)
  assert.equal(MEMORY_LIMITS.searchLimit, 8)
  assert.equal(MEMORY_LIMITS.memoryLimit, 5)
  assert.equal(MEMORY_LIMITS.historyLimit, 6)
  assert.ok(EN_STOPWORDS.includes('the') && EN_STOPWORDS.includes('and'))
  assert.ok(CJK_STOPWORDS.includes('的') && CJK_STOPWORDS.includes('了'))
  assert.ok(!EN_STOPWORDS.includes('dragon') && !CJK_STOPWORDS.includes('龙') && !CJK_STOPWORDS.includes('剑'))
})

/* ────────────────────────── tokenize ────────────────────────── */

test('tokenize 中文：连续汉字段切单字 + 相邻二元组，停用单字过滤、二元组保留', () => {
  assert.deepEqual(tokenize('守夜人'), ['守', '夜', '人', '守夜', '夜人'])
  assert.deepEqual(tokenize('灯塔守夜人'), ['灯', '塔', '守', '夜', '人', '灯塔', '塔守', '守夜', '夜人'])
  assert.deepEqual(tokenize('守夜 人'), ['守', '夜', '守夜', '人'])
  assert.deepEqual(tokenize('我的剑'), ['剑', '我的', '的剑'])
  assert.deepEqual(tokenize('蛟龙'), ['蛟', '龙', '蛟龙'])
  // 标点/空白切断汉字段，不跨段组二元组
  assert.deepEqual(tokenize('守，夜'), ['守', '夜'])
  assert.deepEqual(tokenize('守。夜'), ['守', '夜'])
  // 单字停用查询为空；实词单字保留
  assert.deepEqual(tokenize('的'), [])
  assert.deepEqual(tokenize('我 的 了 吗'), [])
  assert.deepEqual(tokenize('龙'), ['龙'])
  assert.deepEqual(tokenize('剑'), ['剑'])
})

test('tokenize 英文/数字/混合/全角：小写、连续词、保留词频重复', () => {
  assert.deepEqual(tokenize('Hello, WORLD!'), ['hello', 'world'])
  assert.deepEqual(tokenize('Hello hello HELLO'), ['hello', 'hello', 'hello'])
  assert.deepEqual(tokenize('GPT-4o mini_1'), ['gpt', '4o', 'mini_1'])
  assert.deepEqual(tokenize('M2记忆芯片'), ['m2', '记', '忆', '芯', '片', '记忆', '忆芯', '芯片'])
  assert.deepEqual(tokenize('第2章 v2.0'), ['第', '2', '章', 'v2', '0'])
  assert.deepEqual(tokenize('2026年12月25日'), ['2026', '年', '12', '月', '25', '日'])
  assert.deepEqual(tokenize('ＡＢＣ１２３，ｄｒａｇｏｎ！'), ['abc123', 'dragon'])
  assert.deepEqual(tokenize('dragon_drums 100%'), ['dragon_drums', '100'])
  // 缩写残片被停用词表清掉
  assert.deepEqual(tokenize("don't stop"), ['don', 'stop'])
})

test('tokenize 停用词/空/非字符串：查询与文档同函数，无词可检', () => {
  assert.deepEqual(tokenize('The AND of'), [])
  assert.deepEqual(tokenize('the a an is are was were'), [])
  for (const query of ['', '   ', String.fromCharCode(10, 9, 32), '，。！？…—', '...', null, undefined, 42, true, {}, ['守夜'], new String('守夜')]) {
    assert.deepEqual(tokenize(query), [], '应无词元: ' + String(query))
  }
  assert.deepEqual(tokenize('守夜人'), tokenize('守夜人'))
})

/* ────────────────────────── normalizeMemoryEntry ────────────────────────── */

test('normalizeMemoryEntry：完整字段清洗、trim、未知字段丢弃、幂等', () => {
  const raw = {
    id: 'mem-fact-a1',
    kind: 'fact',
    title: '  守夜契约  ',
    text: '  灯塔的守夜人，在午夜敲钟。  ',
    tags: [' 人物 ', '人物', '', '   ', '契约'],
    sourceRefs: [{ sessionId: ' s1 ', seq: 0, role: 'user', quote: ' “钟响三次。” ', extra: 'drop-me' }],
    introducedAtSeq: 3,
    createdAt: ' 2026-12-01T00:00:00.000Z ',
    updatedAt: '2026-12-02T00:00:00.000Z',
    pinned: true,
    unknown: 'secret',
    nested: { a: 1 },
  }
  const before = snapshot(raw)
  const out = normalizeMemoryEntry(raw)
  assert.deepEqual(out, {
    id: 'mem-fact-a1',
    kind: 'fact',
    title: '守夜契约',
    text: '灯塔的守夜人，在午夜敲钟。',
    tags: ['人物', '契约'],
    sourceRefs: [{ sessionId: 's1', seq: 0, role: 'user', quote: '“钟响三次。”' }],
    introducedAtSeq: 3,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
    pinned: true,
  })
  assert.deepEqual(raw, before)
  assert.equal(Object.getPrototypeOf(out), Object.prototype)
  for (const key of ['unknown', 'nested', 'extra']) assert.equal(Object.hasOwn(out, key), false)
  assert.deepEqual(Object.keys(out).sort(), ['createdAt', 'id', 'introducedAtSeq', 'kind', 'pinned', 'sourceRefs', 'tags', 'text', 'title', 'updatedAt'].sort())
  // 幂等：已规范化条目再规范化不变
  assert.deepEqual(normalizeMemoryEntry(out), out)
  // 冻结入参可读
  assert.deepEqual(normalizeMemoryEntry(deepFreeze(snapshot(raw))), out)
})

test('normalizeMemoryEntry：kind 白名单保留，未知/非字符串回退 note', () => {
  for (const kind of MEMORY_KINDS) {
    assert.equal(normalizeMemoryEntry({ text: '正文', kind }).kind, kind)
  }
  for (const bad of ['dream', 'FACT', 'Note', '', ' note', 42, null, undefined, true, {}, ['fact']]) {
    assert.equal(normalizeMemoryEntry({ text: '正文', kind: bad }).kind, 'note', 'kind=' + String(bad))
  }
  assert.equal(normalizeMemoryEntry({ text: '正文' }).kind, 'note')
})

test('normalizeMemoryEntry：text 是硬约束，缺失/非串/空白/超长抛 TypeError', () => {
  for (const bad of [null, undefined, [], 'text', 42, true, () => {}]) {
    assert.throws(() => normalizeMemoryEntry(bad), TypeError)
  }
  for (const badText of [undefined, null, 42, true, {}, [], '', '   ', '\n\t ', String.fromCharCode(10, 9, 32)]) {
    assert.throws(() => normalizeMemoryEntry({ text: badText }), TypeError, 'text=' + String(badText))
  }
  assert.throws(() => normalizeMemoryEntry({ text: '龙'.repeat(100001) }), TypeError)
  assert.equal(normalizeMemoryEntry({ text: '龙'.repeat(100000) }).text.length, 100000)
  assert.equal(normalizeMemoryEntry({ text: '  ' + 'x'.repeat(100000) + '  ' }).text.length, 100000)
  // 只 trim 首尾，内部换行与缩进原样保留
  assert.equal(normalizeMemoryEntry({ text: '  a\n  b  ' }).text, 'a\n  b')
})

test('normalizeMemoryEntry：title 截到 120、tags 去空去重截 40 上限 20', () => {
  const out = normalizeMemoryEntry({ text: 'x', title: '  ' + '标'.repeat(130) + '  ', tags: [' a ', 'a', '', '   ', 7, null, 'b'.repeat(60), ' a '] })
  assert.equal(out.title, '标'.repeat(120))
  assert.equal(out.title.length, 120)
  assert.deepEqual(out.tags, ['a', 'b'.repeat(40)])
  assert.equal(normalizeMemoryEntry({ text: 'x', title: 42 }).title, '')
  assert.equal(normalizeMemoryEntry({ text: 'x', title: ' 短 ' }).title, '短')
  assert.equal(normalizeMemoryEntry({ text: 'x', title: 't'.repeat(120) }).title.length, 120)
  assert.deepEqual(normalizeMemoryEntry({ text: 'x', tags: 'a,b' }).tags, [])
  assert.deepEqual(normalizeMemoryEntry({ text: 'x', tags: [] }).tags, [])
  assert.deepEqual(normalizeMemoryEntry({ text: 'x', tags: { 0: 'a' } }).tags, [])
  const many = Array.from({ length: 30 }, (_, i) => 't' + i)
  assert.deepEqual(normalizeMemoryEntry({ text: 'x', tags: many }).tags, many.slice(0, 20))
  // 截到 40 后同值去重
  assert.deepEqual(normalizeMemoryEntry({ text: 'x', tags: ['k'.repeat(41), 'k'.repeat(40)] }).tags, ['k'.repeat(40)])
  // 重复项不占 20 个名额
  const mixed = ['重复', '重复', ...Array.from({ length: 25 }, (_, i) => 'u' + i)]
  const mixedOut = normalizeMemoryEntry({ text: 'x', tags: mixed }).tags
  assert.equal(mixedOut.length, 20)
  assert.equal(mixedOut[0], '重复')
  assert.equal(mixedOut[19], 'u18')
})

test('normalizeMemoryEntry：sourceRefs 只留安全标量、空壳丢弃、上限 50', () => {
  const raw = {
    text: 'x',
    sourceRefs: [
      null, 'str', 7, [],
      { sessionId: '  session-1  ', seq: 0, role: 'user', quote: '  “剑是冷的。”  ', evil: 'drop', nested: { a: 1 }, turn: 99 },
      { sessionId: 's2', seq: -1, role: 'assistant', quote: '' },
      { seq: 1.5, sessionId: '', role: '   ', quote: '   ' },
      { sessionId: 'x'.repeat(300), seq: Number.MAX_SAFE_INTEGER, role: 'r'.repeat(100), quote: 'q'.repeat(600) },
      { seq: '3', role: 123, quote: null, sessionId: 42, quote2: 'x' },
      { seq: 2, turn: 5 },
    ],
  }
  const before = snapshot(raw)
  const out = normalizeMemoryEntry(raw)
  assert.deepEqual(out.sourceRefs, [
    { sessionId: 'session-1', seq: 0, role: 'user', quote: '“剑是冷的。”' },
    { sessionId: 's2', role: 'assistant' },
    { sessionId: 'x'.repeat(200), seq: Number.MAX_SAFE_INTEGER, role: 'r'.repeat(64), quote: 'q'.repeat(500) },
    { seq: 2 },
  ])
  for (const ref of out.sourceRefs) {
    assert.deepEqual(Object.getPrototypeOf(ref), Object.prototype)
    for (const value of Object.values(ref)) assert.ok(['string', 'number'].includes(typeof value))
  }
  assert.deepEqual(raw, before)
  assert.equal(normalizeMemoryEntry({ text: 'x', sourceRefs: 'nope' }).sourceRefs.length, 0)
  assert.equal(normalizeMemoryEntry({ text: 'x', sourceRefs: {} }).sourceRefs.length, 0)
  const refs = Array.from({ length: 60 }, (_, i) => ({ sessionId: 'session-' + String(i).padStart(2, '0') }))
  const capped = normalizeMemoryEntry({ text: 'x', sourceRefs: refs })
  assert.equal(capped.sourceRefs.length, 50)
  assert.equal(capped.sourceRefs[0].sessionId, 'session-00')
  assert.equal(capped.sourceRefs[49].sessionId, 'session-49')
  // 非法项不占 50 个名额：前面 10 个空壳后仍有 50 条有效引用
  const padded = normalizeMemoryEntry({ text: 'x', sourceRefs: [...Array.from({ length: 10 }, () => ({ evil: 1 })), ...refs] })
  assert.equal(padded.sourceRefs.length, 50)
  assert.equal(padded.sourceRefs[0].sessionId, 'session-00')
  assert.equal(padded.sourceRefs[49].sessionId, 'session-49')
})

test('normalizeMemoryEntry：id 白名单保留且不生成，seq/pinned/时间宽容清洗', () => {
  for (const id of ['mem-abcd', 'mem-a-b-c-d', 'mem-' + 'a'.repeat(64), 'mem-0001']) {
    assert.equal(normalizeMemoryEntry({ id, text: 'x' }).id, id)
  }
  for (const badId of ['mem-abc', 'mem-' + 'a'.repeat(65), 'mem-ABCD', 'mem-ab_cd', 'other-1234', 'abcd', ' mem-abcd', 'mem-abcd ', '', 123, {}, null]) {
    const out = normalizeMemoryEntry({ id: badId, text: 'x' })
    assert.equal(Object.hasOwn(out, 'id'), false, '非法 id 不应保留: ' + String(badId))
  }
  assert.equal(Object.hasOwn(normalizeMemoryEntry({ text: 'x' }), 'id'), false)

  const base = normalizeMemoryEntry({ text: 'x' })
  assert.equal(base.kind, 'note')
  assert.equal(base.title, '')
  assert.deepEqual(base.tags, [])
  assert.deepEqual(base.sourceRefs, [])
  assert.equal(base.introducedAtSeq, 0)
  assert.equal(base.pinned, false)
  assert.equal(Object.hasOwn(base, 'createdAt'), false)
  assert.equal(Object.hasOwn(base, 'updatedAt'), false)
  assert.equal(Object.hasOwn(base, 'id'), false)

  const seqCases = [[0, 0], [1, 1], [42, 42], [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER], [-1, 0], [-0, 0], [1.5, 0], [NaN, 0], [Infinity, 0], ['3', 0], [null, 0], [undefined, 0], [Number.MAX_SAFE_INTEGER + 1, 0], [{}, 0]]
  for (const [value, expected] of seqCases) {
    assert.equal(normalizeMemoryEntry({ text: 'x', introducedAtSeq: value }).introducedAtSeq, expected, 'seq=' + String(value))
  }
  assert.equal(normalizeMemoryEntry({ text: 'x', pinned: true }).pinned, true)
  for (const bad of [false, 'true', 1, 0, null, {}, [true]]) {
    assert.equal(normalizeMemoryEntry({ text: 'x', pinned: bad }).pinned, false, 'pinned=' + String(bad))
  }
  const timed = normalizeMemoryEntry({ text: 'x', createdAt: ' 2026-12-01T00:00:00.000Z ', updatedAt: '2026-12-02T08:00:00+08:00' })
  assert.equal(timed.createdAt, '2026-12-01T00:00:00.000Z')
  assert.equal(timed.updatedAt, '2026-12-02T08:00:00+08:00')
  const onlyCreated = normalizeMemoryEntry({ text: 'x', createdAt: '2026-12-01', updatedAt: 'not-a-date' })
  assert.equal(onlyCreated.createdAt, '2026-12-01')
  assert.equal(Object.hasOwn(onlyCreated, 'updatedAt'), false)
  for (const bad of ['', '   ', 'not-a-date', '2026-13-45', 123, null, {}, new Date('2026-12-01T00:00:00.000Z'), 'x'.repeat(100) + '2026-12-01T00:00:00.000Z']) {
    const out = normalizeMemoryEntry({ text: 'x', createdAt: bad, updatedAt: bad })
    assert.equal(Object.hasOwn(out, 'createdAt'), false, 'createdAt=' + String(bad))
    assert.equal(Object.hasOwn(out, 'updatedAt'), false, 'updatedAt=' + String(bad))
  }
})

test('normalizeMemoryEntry：未知字段/原型污染键不进入结果，不污染 Object.prototype', () => {
  const raw = JSON.parse('{"id":"mem-safe-0001","kind":"fact","text":"正文","__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}},"admin":true}')
  deepFreeze(raw)
  const out = normalizeMemoryEntry(raw)
  assert.equal({}.polluted, undefined)
  assert.equal(Object.getPrototypeOf(out), Object.prototype)
  for (const key of ['admin', 'polluted', 'constructor', 'prototype', '__proto__']) {
    assert.equal(Object.hasOwn(out, key), false, '不应带自有键 ' + key)
  }
  assert.deepEqual(Object.keys(out).sort(), ['id', 'introducedAtSeq', 'kind', 'pinned', 'sourceRefs', 'tags', 'text', 'title'].sort())
})

/* ────────────────────────── normalizeMemoryState ────────────────────────── */

test('normalizeMemoryState：对象/数组宽容读取，跳过非法、无 id、重复 id', () => {
  const first = { id: 'mem-note-0001', kind: 'note', title: '一', text: '第一条', tags: ['甲'], introducedAtSeq: 1 }
  const second = { id: 'mem-fact-0002', kind: 'fact', title: '二', text: '第二条', introducedAtSeq: 2 }
  const raw = {
    version: 7,
    entries: [
      first,
      null, 'x',
      { id: 'mem-bad-0003', text: '   ' },
      { kind: 'note', text: '没有 id' },
      { id: 'bad-id', text: 'id 非法' },
      { ...second },
      { id: 'mem-note-0001', text: '重复 id 的后一条' },
      { id: 'mem-world-0004', kind: 'world', text: '新世界', unknown: true },
    ],
    unknownField: true,
  }
  const before = snapshot(raw)
  const state = normalizeMemoryState(raw)
  assert.equal(state.version, MEMORY_VERSION)
  assert.deepEqual(Object.keys(state).sort(), ['entries', 'version'])
  assert.deepEqual(state.entries.map(entry => entry.id), ['mem-note-0001', 'mem-fact-0002', 'mem-world-0004'])
  assert.deepEqual(state.entries[0], normalizeMemoryEntry(first))
  assert.deepEqual(state.entries[1], normalizeMemoryEntry(second))
  assert.equal(Object.hasOwn(state.entries[2], 'unknown'), false)
  assert.deepEqual(raw, before)
  assert.deepEqual(normalizeMemoryState(state), state)

  // 直接数组读取；重复 id 留先出现的合法项
  const arr = normalizeMemoryState([second, null, { id: 'mem-bad-0003', text: '' }, first, { ...first, text: '后到重复' }])
  assert.deepEqual(arr, { version: 1, entries: [normalizeMemoryEntry(second), normalizeMemoryEntry(first)] })

  // 同 id 第一条非法时，保留后面第一条合法记录
  const recovered = normalizeMemoryState([
    { id: 'mem-dup-0001', text: '   ' },
    { id: 'mem-dup-0001', text: '后一条有效' },
    { id: 'mem-dup-0001', text: '再后一条' },
  ])
  assert.equal(recovered.entries.length, 1)
  assert.equal(recovered.entries[0].text, '后一条有效')

  // 空/垃圾输入安全
  for (const bad of [null, undefined, 42, 'x', {}, { entries: 'x' }, { version: 1 }, { entries: [1, 2, 3] }]) {
    assert.deepEqual(normalizeMemoryState(bad), { version: 1, entries: [] })
  }

  // 深独立：结果与入参互不污染
  state.entries[0].tags.push('结果侧污染')
  state.entries[0].title = '结果侧改'
  assert.deepEqual(raw, before)
  first.tags.push('入参侧污染')
  first.title = '入参侧改'
  assert.deepEqual(state.entries[0].tags, ['甲', '结果侧污染'])
  assert.equal(state.entries[0].title, '结果侧改')
})

/* ────────────────────────── splitMemoryByCut ────────────────────────── */

test('splitMemoryByCut：<= 边界、非有限 cut 视为 0、缺省 seq 为 0、非数组安全', () => {
  const entries = [
    { id: 'mem-a-0000', title: '零', text: '0', introducedAtSeq: 0, tags: ['x'] },
    { id: 'mem-b-0001', title: '一', text: '1', introducedAtSeq: 1, tags: ['y'] },
    { id: 'mem-c-0002', title: '二', text: '2', introducedAtSeq: 2, tags: ['z'] },
    { id: 'mem-d-0003', title: '三', text: '3', introducedAtSeq: 3, tags: [] },
    null, 'x', 7, [],
    { id: 'mem-e-0004', title: '缺省', text: '无 seq' },
  ]
  const before = snapshot(entries)
  const ids = (cut) => splitMemoryByCut(entries, cut).map(entry => entry.id)
  assert.deepEqual(ids(0), ['mem-a-0000', 'mem-e-0004'])
  assert.deepEqual(ids(1), ['mem-a-0000', 'mem-b-0001', 'mem-e-0004'])
  assert.deepEqual(ids(2), ['mem-a-0000', 'mem-b-0001', 'mem-c-0002', 'mem-e-0004'])
  assert.deepEqual(ids(3), ['mem-a-0000', 'mem-b-0001', 'mem-c-0002', 'mem-d-0003', 'mem-e-0004'])
  assert.deepEqual(ids(1.5), ['mem-a-0000', 'mem-b-0001', 'mem-e-0004'])
  assert.deepEqual(ids(100), ['mem-a-0000', 'mem-b-0001', 'mem-c-0002', 'mem-d-0003', 'mem-e-0004'])
  assert.deepEqual(ids(-1), [])
  for (const cut of [NaN, Infinity, -Infinity, undefined, null, '2', {}, []]) {
    assert.deepEqual(ids(cut), ['mem-a-0000', 'mem-e-0004'], '非有限 cut 应按 0: ' + String(cut))
  }
  assert.deepEqual(splitMemoryByCut([{ id: 'old', text: '无 seq' }], 0).map(entry => entry.id), ['old'])
  assert.deepEqual(splitMemoryByCut([{ id: 'old', text: '无 seq' }], -1), [])
  assert.deepEqual(splitMemoryByCut([{ id: 'n', text: 'null seq', introducedAtSeq: null }], 0).map(entry => entry.id), ['n'])

  // 保持原相对顺序，不按 seq 排序
  const unordered = [
    { id: 'mem-x-0002', text: '后', introducedAtSeq: 2 },
    { id: 'mem-y-0000', text: '前', introducedAtSeq: 0 },
    { id: 'mem-z-0001', text: '中', introducedAtSeq: 1 },
  ]
  assert.deepEqual(splitMemoryByCut(unordered, 1).map(entry => entry.id), ['mem-y-0000', 'mem-z-0001'])
  assert.deepEqual(splitMemoryByCut(unordered, 2).map(entry => entry.id), ['mem-x-0002', 'mem-y-0000', 'mem-z-0001'])

  for (const bad of [null, undefined, {}, 'abc', 42]) {
    assert.deepEqual(splitMemoryByCut(bad, 5), [])
  }
  assert.deepEqual(entries, before)
})

test('splitMemoryByCut：返回全新数组与深拷贝，切片/原数组后续修改互不污染', () => {
  const original = [
    normalizeMemoryEntry({ id: 'mem-deep-0001', kind: 'fact', title: '原标题', text: '原文', tags: ['原标签'], sourceRefs: [{ sessionId: 's1', seq: 3, role: 'assistant', quote: '原引文' }], introducedAtSeq: 1 }),
    normalizeMemoryEntry({ id: 'mem-deep-0002', text: '副本内第二条', tags: ['乙'], introducedAtSeq: 2 }),
  ]
  const before = snapshot(original)
  const kept = splitMemoryByCut(original, 1)
  const all = splitMemoryByCut(original, 2)
  assert.ok(Array.isArray(kept))
  assert.notEqual(kept, original)
  assert.notEqual(kept[0], original[0])
  assert.notEqual(kept[0].tags, original[0].tags)
  assert.notEqual(kept[0].sourceRefs, original[0].sourceRefs)
  assert.notEqual(kept[0].sourceRefs[0], original[0].sourceRefs[0])
  assert.deepEqual(all, original)
  assert.notEqual(all, original)
  assert.notEqual(all[0], kept[0])
  assert.equal(kept.length, 1)
  assert.equal(all.length, 2)

  // 改切片（含嵌套）不影响原数组，也不影响另一次切片
  kept[0].title = '被改标题'
  kept[0].text = '被改正文'
  kept[0].tags.push('污染')
  kept[0].sourceRefs[0].seq = 999
  kept[0].sourceRefs.push({ quote: '伪造' })
  kept[0].introducedAtSeq = 99
  kept.push({ id: 'mem-fake-0003', text: '伪造条目' })
  assert.deepEqual(original, before)
  assert.deepEqual(all, original)

  // 反向：改原条目/原数组的嵌套，不影响已返回切片
  const all2 = splitMemoryByCut(original, 2)
  const all2Before = snapshot(all2)
  original[0].tags.push('原侧追加')
  original[0].sourceRefs[0].seq = 12345
  original[0].title = '原侧修改'
  original[0].text = '原侧改正文'
  original.push({ id: 'mem-new-0003', text: '追加', introducedAtSeq: 2 })
  assert.deepEqual(all2, all2Before)
  assert.equal(all2.length, 2)

  // 冻结入参仍能正常深拷贝出可写结果
  const frozen = deepFreeze(snapshot(all2Before))
  const fromFrozen = splitMemoryByCut(frozen, 2)
  assert.deepEqual(fromFrozen, all2Before)
  assert.notEqual(fromFrozen[0], frozen[0])
  assert.notEqual(fromFrozen[0].tags, frozen[0].tags)
  fromFrozen[0].tags.push('副本可写')
  assert.equal(frozen[0].tags.includes('副本可写'), false)
})

/* ────────────────────────── BM25 / searchTexts ────────────────────────── */

test('BM25：单文档分数严格符合固定公式，命中字段齐全', () => {
  const hits = searchTexts(['dragon', 'cat'], 'dragon')
  assert.equal(hits.length, 1)
  assert.deepEqual(Object.keys(hits[0]).sort(), ['docIndex', 'id', 'matchedTerms', 'score', 'terms'])
  assert.equal(hits[0].id, 0)
  assert.equal(hits[0].docIndex, 0)
  assert.deepEqual(hits[0].matchedTerms, ['dragon'])
  assert.deepEqual(hits[0].terms, ['dragon'])
  assert.ok(Math.abs(hits[0].score - Math.log(2)) < 1e-12)
  // k1=0 退化为只乘 IDF：单文档语料 idf = ln(1 + 0.5/1.5) = ln(4/3)
  const flat = searchTexts(['dragon'], 'dragon', { k1: 0 })
  assert.ok(Math.abs(flat[0].score - Math.log(4 / 3)) < 1e-12)
  assert.equal(searchTexts(['dragon'], 'dragon', { k1: 0, b: 1 })[0].score, flat[0].score)
})

test('BM25 中文：单字可检、相邻二元组加分、标点不跨段组词', () => {
  const single = searchTexts(['龙', '猫', '蛟龙'], '龙')
  assert.deepEqual(single.map(hit => hit.id), [0, 2])
  assert.deepEqual(single[0].matchedTerms, ['龙'])
  assert.ok(single.every(hit => hit.score > 0))
  assert.ok(single[0].score > single[1].score)

  const bigram = searchTexts(['守，夜', '守夜'], '守夜')
  assert.deepEqual(bigram.map(hit => hit.id), [1, 0])
  assert.deepEqual(bigram[0].matchedTerms, ['守', '夜', '守夜'])
  assert.deepEqual(bigram[1].matchedTerms, ['守', '夜'])
  assert.ok(bigram[0].score > bigram[1].score)

  const only = searchTexts(['灯塔守夜人', '灯塔旁的猫'], '守夜')
  assert.deepEqual(only.map(hit => hit.id), [0])
  assert.deepEqual(only[0].matchedTerms, ['守', '夜', '守夜'])
})

test('BM25 英文：大小写不敏感、停用词不命中、查询词去重、无匹配为空', () => {
  const docs = [{ id: 'a', text: 'The Dragon guards the LANTERN' }, { id: 'b', text: 'a quiet library' }]
  const hits = searchTexts(docs, 'DRAGON lantern')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].id, 'a')
  assert.equal(hits[0].docIndex, 0)
  assert.deepEqual(hits[0].matchedTerms, ['dragon', 'lantern'])
  assert.deepEqual(hits[0].terms, ['dragon', 'lantern'])
  assert.notEqual(hits[0].terms, hits[0].matchedTerms)
  assert.equal(searchTexts(docs, 'the').length, 0)
  assert.equal(searchTexts(docs, 'the and of is').length, 0)
  assert.deepEqual(searchTexts(docs, 'THE dragon').map(hit => hit.id), ['a'])
  assert.deepEqual(searchTexts(docs, 'quiet').map(hit => hit.id), ['b'])
  // 查询内重复词去重，分数与单词查询一致
  assert.deepEqual(searchTexts(docs, 'DRAGON dragon DRAGON'), searchTexts(docs, 'dragon'))
  assert.deepEqual(searchTexts(docs, 'dragon dragon'), searchTexts(docs, 'dragon'))
  // 词序影响 matchedTerms 顺序，不影响命中文档
  assert.deepEqual(searchTexts(docs, 'lantern dragon')[0].matchedTerms, ['lantern', 'dragon'])
  for (const query of ['', '   ', String.fromCharCode(10, 9), '，。！？', 'the', '的', null, undefined, 42, {}]) {
    assert.deepEqual(searchTexts(docs, query), [], '空/停用查询应无命中: ' + String(query))
  }
  assert.deepEqual(searchTexts(docs, 'zzz'), [])
  assert.deepEqual(searchTexts([], 'dragon'), [])
  assert.deepEqual(searchTexts(null, 'dragon'), [])
  assert.deepEqual(searchTexts({}, 'dragon'), [])
  assert.deepEqual(searchTexts([{ id: 'a', text: '   ' }], 'dragon'), [])
  assert.deepEqual(searchTexts([{ id: 'a', text: 'the and of' }], 'dragon'), [])
})

test('BM25 中英数字混合：同一分词函数、数字可检、大小写不敏感', () => {
  const docs = ['M2 记忆芯片 v2.0', 'M1 记忆芯片 v1.0', 'M2 电源模块']
  const hits = searchTexts(docs, 'm2 芯片')
  assert.deepEqual(hits.map(hit => hit.id), [0, 1, 2])
  assert.deepEqual(hits[0].matchedTerms, ['m2', '芯', '片', '芯片'])
  assert.deepEqual(hits[1].matchedTerms, ['芯', '片', '芯片'])
  assert.deepEqual(hits[2].matchedTerms, ['m2'])
  assert.ok(hits[0].score > hits[1].score)
  assert.ok(hits[1].score > hits[2].score)
  assert.deepEqual(searchTexts(docs, 'V2').map(hit => hit.id), [0])
  assert.deepEqual(searchTexts(docs, 'v1').map(hit => hit.id), [1])
  assert.deepEqual(searchTexts(docs, '电源').map(hit => hit.id), [2])
  assert.deepEqual(searchTexts(docs, 'm2 电源')[0].matchedTerms, ['m2', '电', '源', '电源'])
})

test('BM25 排序确定：词频饱和、长度归一、同分按原顺序', () => {
  const docs = ['dragon', 'dragon dragon dragon dragon dragon', 'dragon cat']
  const first = searchTexts(docs, 'dragon')
  const second = searchTexts(docs, 'dragon')
  assert.deepEqual(first, second)
  assert.deepEqual(first.map(hit => hit.id), [1, 0, 2])
  assert.deepEqual(first.map(hit => hit.docIndex), [1, 0, 2])
  for (let i = 1; i < first.length; i += 1) assert.ok(first[i - 1].score > first[i].score)
  // tf 变为 5 倍，分数受饱和约束远不到 5 倍
  assert.ok(first[0].score < first[1].score * 5)
  assert.ok(first[0].score > first[1].score)

  const ties = searchTexts(['alpha', 'alpha', 'alpha', 'alpha'], 'alpha')
  assert.deepEqual(ties.map(hit => hit.id), [0, 1, 2, 3])
  assert.deepEqual(ties.map(hit => hit.docIndex), [0, 1, 2, 3])
  assert.ok(ties.every(hit => hit.score === ties[0].score))
  assert.deepEqual(searchTexts(['alpha', 'alpha', 'alpha', 'alpha'], 'alpha', { limit: 2 }).map(hit => hit.id), [0, 1])
})

test('BM25 文档 id/text/content 回退与 limit 夹取（默认 8，范围 1..50）', () => {
  const docs = [
    { id: 'x1', text: 'red lantern' },
    { id: 'x2', content: 'blue lantern' },
    { id: 7, text: 'green lantern' },
    { text: 'no id lantern' },
    42,
    null,
    { id: '', text: 'empty id lantern' },
    { id: 'no-text', text: 123, content: 'fallback content lantern' },
  ]
  const before = snapshot(docs)
  const hits = searchTexts(docs, 'lantern')
  assert.deepEqual(new Set(hits.map(hit => hit.id)), new Set(['x1', 'x2', 7, 3, 6, 'no-text']))
  const expectedIndex = new Map([['x1', 0], ['x2', 1], [7, 2], [3, 3], [6, 6], ['no-text', 7]])
  for (const hit of hits) {
    assert.equal(hit.docIndex, expectedIndex.get(hit.id))
    assert.equal(hit.id, typeof hit.id === 'string' && hit.id.startsWith('x') ? hit.id : hit.id)
  }
  assert.deepEqual(docs, before)

  const ten = Array.from({ length: 10 }, (_, i) => ({ id: 'd' + i, text: 'alpha' }))
  assert.deepEqual(searchTexts(ten, 'alpha').map(hit => hit.id), ['d0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'])
  assert.deepEqual(searchTexts(ten, 'alpha', { limit: 3 }).map(hit => hit.id), ['d0', 'd1', 'd2'])
  assert.deepEqual(searchTexts(ten, 'alpha', { limit: 2.9 }).map(hit => hit.id), ['d0', 'd1'])
  assert.deepEqual(searchTexts(ten, 'alpha', { limit: 0 }).map(hit => hit.id), ['d0'])
  assert.deepEqual(searchTexts(ten, 'alpha', { limit: -5 }).map(hit => hit.id), ['d0'])
  // 非数字/非有限 limit 回退默认 8
  assert.deepEqual(searchTexts(ten, 'alpha', { limit: '3' }).map(hit => hit.id), ['d0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'])
  assert.deepEqual(searchTexts(ten, 'alpha', { limit: NaN }).map(hit => hit.id), ['d0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'])
  assert.equal(searchTexts(ten, 'alpha', { limit: 100 }).length, 10)
  const sixty = Array.from({ length: 60 }, () => 'alpha')
  assert.equal(searchTexts(sixty, 'alpha', { limit: 1000 }).length, 50)
  assert.equal(searchTexts(sixty, 'alpha', { limit: 50 }).length, 50)
})

test('BM25 buildIndex：索引可复用、参数生效、输入与索引不被修改', () => {
  const docs = deepFreeze([{ id: 'a', text: 'red lantern' }, { id: 'b', text: 'blue lantern lantern' }, { id: 'c', text: 'green box' }])
  const before = snapshot(docs)
  const index = buildIndex(docs)
  assert.equal(index.type, 'dsh-tavern.memory.bm25-index')
  assert.equal(index.version, 1)
  assert.equal(index.k1, 1.5)
  assert.equal(index.b, 0.75)
  assert.equal(index.docCount, 3)
  assert.equal(typeof index.avgdl, 'number')
  assert.deepEqual(searchTexts(index, 'lantern'), searchTexts(docs, 'lantern'))
  assert.deepEqual(searchTexts(index, 'lantern', { limit: 1 }), searchTexts(docs, 'lantern', { limit: 1 }))
  assert.deepEqual(searchTexts(index, 'the lantern'), searchTexts(docs, 'lantern'))

  const custom = buildIndex(docs, { k1: 2.5, b: 0.4 })
  assert.equal(custom.k1, 2.5)
  assert.equal(custom.b, 0.4)
  assert.notDeepEqual(searchTexts(custom, 'lantern').map(hit => hit.score), searchTexts(index, 'lantern').map(hit => hit.score))
  assert.deepEqual(searchTexts(custom, 'lantern', { k1: 1.5, b: 0.75 }), searchTexts(index, 'lantern'))
  // 非法 k1 回退 1.5；b 超出 [0,1] 夹取，非数字回退 0.75
  assert.equal(buildIndex(docs, { k1: -1, b: 7 }).k1, 1.5)
  assert.equal(buildIndex(docs, { k1: -1, b: 7 }).b, 1)
  assert.equal(buildIndex(docs, { k1: NaN, b: -3 }).b, 0)
  assert.equal(buildIndex(docs, { k1: 'x', b: 'y' }).b, 0.75)
  assert.equal(buildIndex(docs, { k1: 'x', b: 'y' }).k1, 1.5)

  const empty = buildIndex([])
  assert.equal(empty.docCount, 0)
  assert.equal(empty.avgdl, 0)
  assert.deepEqual(searchTexts(empty, 'lantern'), [])
  assert.deepEqual(searchTexts(buildIndex(null), 'lantern'), [])

  // 建索引后改原文档数组不影响索引
  const mutable = [{ id: 'a', text: 'dragon' }]
  const built = buildIndex(mutable)
  const first = searchTexts(built, 'dragon')
  mutable[0].text = 'dragon dragon dragon dragon'
  mutable.push({ id: 'b', text: 'dragon' })
  assert.deepEqual(searchTexts(built, 'dragon'), first)
  assert.deepEqual(docs, before)
  // 重复检索不改索引统计
  const stats = snapshot({ k1: index.k1, b: index.b, docCount: index.docCount, avgdl: index.avgdl })
  searchTexts(index, 'lantern white')
  searchTexts(index, 'lantern')
  assert.deepEqual({ k1: index.k1, b: index.b, docCount: index.docCount, avgdl: index.avgdl }, stats)
})

/* ────────────────────────── makeSnippet ────────────────────────── */

test('makeSnippet：短文本原样、非字符串为空、无命中回退开头、预算边界', () => {
  assert.equal(makeSnippet('短文本', ['短'], 240), '短文本')
  assert.equal(makeSnippet('abc', [], 3), 'abc')
  assert.equal(makeSnippet('', ['a']), '')
  for (const bad of [null, undefined, 42, {}, ['x']]) assert.equal(makeSnippet(bad, ['x']), '')
  assert.equal(makeSnippet('abcdefghij', ['zzz'], 5), 'abcd…')
  assert.equal(makeSnippet('abcdefghij', [], 5), 'abcd…')
  assert.equal(makeSnippet('abcdefghij', undefined, 5), 'abcd…')
  assert.equal(makeSnippet('abcdefghij', ['zzz'], 1), '…')
  assert.equal(makeSnippet('abcdefghij', ['abc'], 2), 'a…')
  assert.equal(makeSnippet('abcdefghij', ['abc'], 0), '')
  assert.equal(makeSnippet('abcdefghij', ['abc'], -5), '')
  // max 非有限/非数字回退默认 240
  const long = 'x'.repeat(300)
  for (const badMax of [NaN, Infinity, -Infinity, '20', null, undefined]) {
    const snippet = makeSnippet(long, ['zzz'], badMax)
    assert.equal(snippet.length, 240, 'max=' + String(badMax))
    assert.ok(snippet.endsWith('…'))
  }
  assert.equal(makeSnippet('x'.repeat(240), ['x'], 240).length, 240)
  assert.equal(makeSnippet('x'.repeat(241), ['zzz'], 240).length, 240)
  assert.equal(makeSnippet(long, ['zzz']).length, 240)
  assert.equal(makeSnippet('x'.repeat(240.9), [], 240.1).length, 240)
})

test('makeSnippet：围绕最早命中、按需加双侧省略号、总长不超 max', () => {
  const text = '甲'.repeat(300) + '灯塔守夜人点亮灯火' + '乙'.repeat(300)
  const snippet = makeSnippet(text, ['灯塔守夜'], 40)
  assert.ok(snippet.includes('灯塔守夜'))
  assert.ok(snippet.startsWith('…'))
  assert.ok(snippet.endsWith('…'))
  assert.ok(snippet.length <= 40)
  assert.ok(snippet.length >= 39)
  assert.ok(!snippet.startsWith('……'))
  assert.ok(!snippet.endsWith('……'))

  // 多个命中词取文本里最早出现的（守夜在下标 120，灯塔在 240+）
  const multi = '甲'.repeat(120) + '守夜人' + '乙'.repeat(120) + '灯塔' + '丙'.repeat(120)
  const around = makeSnippet(multi, ['灯塔', '守夜'], 40)
  assert.ok(around.includes('守夜'))
  assert.ok(!around.includes('灯塔'))
  assert.ok(around.startsWith('…') && around.endsWith('…'))
  assert.ok(around.length <= 40)

  // 命中靠近开头：只有尾部省略号
  const nearStart = '守夜' + '后'.repeat(100)
  const s1 = makeSnippet(nearStart, ['守夜人'], 20)
  assert.ok(s1.startsWith('守夜'))
  assert.ok(s1.endsWith('…'))
  assert.ok(!s1.startsWith('…'))
  assert.ok(s1.length <= 20)

  // 命中靠近结尾：只有前部省略号
  const nearEnd = '前'.repeat(100) + '灯火'
  const s2 = makeSnippet(nearEnd, ['灯火'], 20)
  assert.ok(s2.startsWith('…'))
  assert.ok(s2.endsWith('灯火'))
  assert.ok(s2.length <= 20)
  assert.equal(makeSnippet(nearEnd, '灯火', 20), s2)

  // 各种位置与预算：完整保留命中词、不超长、省略号位置正确
  for (const max of [8, 9, 12, 20, 40, 240]) {
    for (const pos of [0, 1, 3, 10, 60, 200]) {
      const source = 'a'.repeat(pos) + ' needle ' + 'b'.repeat(260)
      const s = makeSnippet(source, ['needle'], max)
      assert.ok(s.length <= max, '超长 max=' + max + ' pos=' + pos + ' len=' + s.length)
      assert.ok(s.includes('needle'), '应保留命中词 max=' + max + ' pos=' + pos + ' -> ' + s)
      assert.ok(s.startsWith('…') || s.startsWith('a') || s.startsWith(' '), '开头异常: ' + s)
      if (!s.endsWith('…')) assert.ok(s.endsWith('b'), '结尾应为省略号或正文: ' + s)
    }
  }
})

test('makeSnippet：拉丁整词定位、大小写不敏感、不劈开代理对', () => {
  // scatter 里的 cat 不算整词命中，锚点应落在后面独立的 cat
  const text = 'scatter ' + 'z'.repeat(50) + ' cat ' + 'w'.repeat(80)
  const s = makeSnippet(text, ['cat'], 20)
  assert.ok(s.includes(' cat '))
  assert.ok(!s.includes('scatter'))
  assert.ok(s.startsWith('…'))
  assert.ok(s.endsWith('…'))
  assert.ok(s.length <= 20)

  const upper = 'x'.repeat(40) + ' LANTERN ' + 'y'.repeat(40)
  const su = makeSnippet(upper, ['lantern'], 24)
  assert.ok(su.includes('LANTERN'))
  assert.ok(su.length <= 24)

  // needlefish 里的 needle 不算整词命中
  const word = 'needlefish ' + 'z'.repeat(40) + ' needle ' + 'w'.repeat(40)
  const sw = makeSnippet(word, ['needle'], 16)
  assert.ok(sw.includes(' needle '))
  assert.ok(!sw.includes('needlefish'))
  assert.ok(sw.length <= 16)

  // 代理对（emoji）不被切成孤立代理码元
  const emoji = '😀'.repeat(100) + '灯塔' + '😀'.repeat(100)
  const se = makeSnippet(emoji, ['灯塔'], 30)
  assert.equal(hasLoneSurrogate(se), false)
  assert.ok(se.includes('灯塔'))
  assert.ok(se.startsWith('…') && se.endsWith('…'))
  assert.ok(se.length <= 30)
  assert.equal(hasLoneSurrogate(makeSnippet('a😀b😀c', ['b'], 4)), false)
  for (const max of [5, 6, 7, 8, 15, 16, 17, 31, 32, 33]) {
    assert.equal(hasLoneSurrogate(makeSnippet('😀'.repeat(80) + '灯塔' + '😀'.repeat(80), ['灯塔'], max)), false, 'max=' + max)
  }
})

test('makeSnippet 属性：任意命中位置与预算下不超长，预算足够时保留命中词，不产生孤立代理码元', () => {
  for (let max = 3; max <= 48; max += 1) {
    for (let pos = 0; pos <= 120; pos += 1) {
      const ascii = 'a'.repeat(pos) + ' needle ' + 'b'.repeat(120)
      const sa = makeSnippet(ascii, ['needle'], max)
      assert.ok(sa.length <= max, 'ascii 超长 max=' + max + ' pos=' + pos + ' len=' + sa.length)
      if (max >= 8) assert.ok(sa.includes('needle'), 'ascii 丢失命中词 max=' + max + ' pos=' + pos + ' -> ' + sa)
      // 省略号只能出现在被截断的那一端
      if (sa.startsWith('…')) assert.ok(sa.endsWith('…') || ascii.endsWith(sa.slice(1)), 'ascii 前省略号不应截断尾部: ' + sa)
      else assert.ok(ascii.startsWith(sa.replace(/…$/, '')), 'ascii 无前省略号时必须从开头取: ' + sa)

      const cjk = '甲'.repeat(pos) + '灯塔' + '乙'.repeat(120)
      const sc = makeSnippet(cjk, ['灯塔'], max)
      assert.ok(sc.length <= max, 'cjk 超长 max=' + max + ' pos=' + pos + ' len=' + sc.length)
      if (max >= 4) assert.ok(sc.includes('灯塔'), 'cjk 丢失命中词 max=' + max + ' pos=' + pos + ' -> ' + sc)

      const emoji = '😀'.repeat(pos) + '灯塔' + '😀'.repeat(120)
      const se = makeSnippet(emoji, ['灯塔'], max)
      assert.ok(se.length <= max, 'emoji 超长 max=' + max + ' pos=' + pos + ' len=' + se.length)
      if (max >= 6) assert.ok(se.includes('灯塔'), 'emoji 丢失命中词 max=' + max + ' pos=' + pos + ' -> ' + JSON.stringify(se))
      assert.equal(hasLoneSurrogate(se), false, 'emoji 孤立代理码元 max=' + max + ' pos=' + pos)
    }
  }
})

/* ────────────────────────── searchMemory ────────────────────────── */

test('searchMemory：各 kind 均可命中，字段完整，只索引正文不索引标题/标签', () => {
  const entries = deepFreeze(memoryFixture())
  const before = snapshot(entries)
  const res = searchMemory(entries, '守夜人')
  assert.equal(res.total, 4)
  assert.equal(res.hits.length, 4)
  assert.equal(res.needsOriginalCheck, true)
  assert.deepEqual(new Set(res.hits.map(hit => hit.kind)), new Set(['note', 'fact', 'world', 'summary']))
  assert.deepEqual(new Set(res.hits.map(hit => hit.id)), new Set(['mem-note-0001', 'mem-fact-0001', 'mem-world-0001', 'mem-sum-0001']))
  for (const hit of res.hits) {
    assert.equal(hit.source, 'memory')
    assert.ok(Number.isFinite(hit.score) && hit.score > 0)
    assert.deepEqual(hit.matchedTerms, ['守', '夜', '人', '守夜', '夜人'])
    assert.ok(hit.snippet.length > 0 && hit.snippet.length <= 240)
    assert.ok(hit.snippet.includes('守夜'))
    assert.ok(hit.text.includes('守夜人'))
    assert.equal(hit.needsOriginalCheck, hit.kind === 'summary')
    assert.ok(Array.isArray(hit.tags))
    assert.ok(Array.isArray(hit.sourceRefs))
    assert.equal(typeof hit.pinned, 'boolean')
    assert.equal(typeof hit.introducedAtSeq, 'number')
  }
  for (let i = 1; i < res.hits.length; i += 1) assert.ok(res.hits[i - 1].score >= res.hits[i].score)

  const moon = searchMemory(entries, '月蚀')
  assert.equal(moon.total, 1)
  assert.equal(moon.hits.length, 1)
  const hit = moon.hits[0]
  assert.equal(hit.id, 'mem-world-0001')
  assert.equal(hit.kind, 'world')
  assert.equal(hit.title, '月蚀')
  assert.equal(hit.text, entries[2].text)
  assert.deepEqual(hit.matchedTerms, ['月', '蚀', '月蚀'])
  assert.ok(hit.snippet.includes('月蚀'))
  assert.deepEqual(hit.tags, ['月蚀'])
  assert.deepEqual(hit.sourceRefs, [])
  assert.equal(hit.introducedAtSeq, 5)
  assert.equal(hit.pinned, false)
  assert.equal(hit.needsOriginalCheck, false)
  assert.equal(moon.needsOriginalCheck, false)
  assert.deepEqual(Object.keys(hit).sort(), ['id', 'introducedAtSeq', 'kind', 'matchedTerms', 'needsOriginalCheck', 'pinned', 'score', 'snippet', 'source', 'sourceRefs', 'tags', 'text', 'title'].sort())

  // 「摘要」只出现在 summary 的 title 与 tags 里，正文没有；查它必须无命中
  const titleOrTagOnly = searchMemory(entries, '摘要')
  assert.deepEqual(titleOrTagOnly.hits, [])
  assert.equal(titleOrTagOnly.total, 0)
  assert.equal(titleOrTagOnly.needsOriginalCheck, false)

  // 重复调用确定 & 入参未被修改
  assert.deepEqual(searchMemory(entries, '守夜人'), res)
  assert.deepEqual(entries, before)
})

test('searchMemory：summary 无有效 sourceRefs 不可命中，有来源的可追溯并标记 needsOriginalCheck', () => {
  const withRef = normalizeMemoryEntry({ id: 'mem-sum-0001', kind: 'summary', title: '前情', text: '守夜人击退了 dragon。', sourceRefs: [{ sessionId: 'session-abc', seq: 12, role: 'assistant', quote: '灯塔恢复火光。', extra: 'drop' }] })
  const withoutRefs = normalizeMemoryEntry({ id: 'mem-sum-0002', kind: 'summary', title: '无源', text: '守夜人击退了 dragon，但这段摘要没有来源。' })
  const invalidRefs = normalizeMemoryEntry({ id: 'mem-sum-0003', kind: 'summary', title: '空壳来源', text: '守夜人击退了 dragon，空壳来源不算数。', sourceRefs: [{ sessionId: '', seq: -1, role: '', quote: '' }, 'bad', null, { evil: 1 }] })
  const plain = normalizeMemoryEntry({ id: 'mem-note-0001', kind: 'note', title: '原记录', text: '守夜人在灯塔击退了 dragon，这是原始笔记。' })
  assert.equal(invalidRefs.sourceRefs.length, 0)

  assert.equal(validateSummaryRefs(withRef), true)
  assert.equal(validateSummaryRefs(withoutRefs), false)
  assert.equal(validateSummaryRefs(invalidRefs), false)
  assert.equal(validateSummaryRefs(plain), false)
  assert.equal(validateSummaryRefs({ kind: 'summary', text: '守夜人', sourceRefs: [{ sessionId: 's1' }] }), true)
  assert.equal(validateSummaryRefs({ kind: 'summary', text: '守夜人', sourceRefs: [] }), false)
  assert.equal(validateSummaryRefs({ kind: 'summary', text: '守夜人', sourceRefs: [{ quote: 'x' }] }), true)
  assert.equal(validateSummaryRefs(null), false)
  assert.equal(validateSummaryRefs({ text: '   ' }), false)

  // 只有无来源摘要时：没有可返回的命中，也不要求回查
  assert.deepEqual(searchMemory([withoutRefs, invalidRefs], 'dragon'), { hits: [], total: 0, needsOriginalCheck: false })

  const res = searchMemory([withRef, withoutRefs, invalidRefs, plain], 'dragon')
  assert.equal(res.total, 2)
  assert.equal(res.hits.length, 2)
  assert.deepEqual(new Set(res.hits.map(hit => hit.id)), new Set(['mem-sum-0001', 'mem-note-0001']))
  assert.equal(res.needsOriginalCheck, true)
  const sum = res.hits.find(hit => hit.id === 'mem-sum-0001')
  assert.equal(sum.kind, 'summary')
  assert.equal(sum.needsOriginalCheck, true)
  assert.deepEqual(sum.sourceRefs, [{ sessionId: 'session-abc', seq: 12, role: 'assistant', quote: '灯塔恢复火光。' }])
  const note = res.hits.find(hit => hit.id === 'mem-note-0001')
  assert.equal(note.needsOriginalCheck, false)

  // 命中里的 tags/sourceRefs 是副本，改写不污染入参条目
  sum.sourceRefs[0].sessionId = '被篡改'
  sum.tags.push('伪造')
  sum.title = '改标题'
  sum.sourceRefs.push({ quote: '伪造' })
  assert.deepEqual(withRef.sourceRefs, [{ sessionId: 'session-abc', seq: 12, role: 'assistant', quote: '灯塔恢复火光。' }])
  assert.deepEqual(withRef.tags, [])
  assert.equal(withRef.title, '前情')
})

test('searchMemory：kind/kinds 并集过滤、tag/tags 全具备过滤、limit 截断但 total 为截断前总数', () => {
  const entries = memoryFixture()
  const all = searchMemory(entries, '守夜人')
  assert.equal(all.total, 4)

  const notesWorld = searchMemory(entries, '守夜人', { kinds: ['note', 'world'] })
  assert.deepEqual(new Set(notesWorld.hits.map(hit => hit.id)), new Set(['mem-note-0001', 'mem-world-0001']))
  assert.equal(notesWorld.total, 2)
  assert.equal(notesWorld.needsOriginalCheck, false)

  const sums = searchMemory(entries, '守夜人', { kind: 'summary' })
  assert.deepEqual(sums.hits.map(hit => hit.id), ['mem-sum-0001'])
  assert.equal(sums.needsOriginalCheck, true)
  assert.deepEqual(searchMemory(entries, '守夜人', { kind: 'fact' }).hits.map(hit => hit.id), ['mem-fact-0001'])
  assert.deepEqual(searchMemory(entries, '守夜人', { kind: 'note' }).hits.map(hit => hit.id), ['mem-note-0001'])
  // 同时给 kind 与 kinds 时取并集
  const union = searchMemory(entries, '守夜人', { kinds: ['note', 'world'], kind: 'fact' })
  assert.deepEqual(new Set(union.hits.map(hit => hit.id)), new Set(['mem-note-0001', 'mem-world-0001', 'mem-fact-0001']))
  assert.equal(union.total, 3)
  // 未知 kind 与空数组
  assert.deepEqual(searchMemory(entries, '守夜人', { kind: 'dream' }), { hits: [], total: 0, needsOriginalCheck: false })
  assert.deepEqual(searchMemory(entries, '守夜人', { kinds: [] }), all)

  // tags：必须全部具备（AND）；tag 与 tags 合并要求
  const tagBoth = searchMemory(entries, '守夜人', { tags: ['守夜', '契约'] })
  assert.deepEqual(tagBoth.hits.map(hit => hit.id), ['mem-fact-0001'])
  assert.equal(tagBoth.total, 1)
  assert.deepEqual(new Set(searchMemory(entries, '守夜人', { tags: ['守夜'] }).hits.map(hit => hit.id)), new Set(['mem-note-0001', 'mem-fact-0001']))
  assert.deepEqual(searchMemory(entries, '守夜人', { tag: '月蚀' }).hits.map(hit => hit.id), ['mem-world-0001'])
  assert.deepEqual(searchMemory(entries, '守夜人', { tags: ['守夜', '月蚀'] }).hits, [])
  assert.deepEqual(searchMemory(entries, '守夜人', { tag: '守夜', tags: ['契约'] }).hits.map(hit => hit.id), ['mem-fact-0001'])
  assert.deepEqual(searchMemory(entries, '守夜人', { kind: 'note', tags: ['契约'] }), { hits: [], total: 0, needsOriginalCheck: false })

  // limit：截断命中但 total 保留截断前命中数
  const top2 = searchMemory(entries, '守夜人', { limit: 2 })
  assert.equal(top2.hits.length, 2)
  assert.equal(top2.total, 4)
  assert.deepEqual(top2.hits, all.hits.slice(0, 2))
  assert.equal(searchMemory(entries, '守夜人', { limit: 1 }).hits.length, 1)
  assert.equal(searchMemory(entries, '守夜人', { limit: 100 }).hits.length, 4)
  assert.equal(searchMemory(entries, '守夜人', { limit: 100 }).total, 4)
})

test('searchMemory：跳过非法/无 id/无词元条目，空与无命中安全，长文 text 完整 snippet 受限', () => {
  const good = normalizeMemoryEntry({ id: 'mem-good-0001', text: '守夜人点亮灯塔。' })
  const emojiOnly = normalizeMemoryEntry({ id: 'mem-empty-0001', text: '🌙🌙🌙' })
  const inputs = [
    null, undefined, 'x', 42, {},
    { id: 'mem-noid-0001', text: '   ' },
    { id: 'bad-id', text: '守夜人' },
    { text: '守夜人没有 id' },
    emojiOnly,
    good,
  ]
  deepFreeze(inputs)
  const before = snapshot(inputs)
  const res = searchMemory(inputs, '守夜人')
  assert.deepEqual(res.hits.map(hit => hit.id), ['mem-good-0001'])
  assert.equal(res.total, 1)
  assert.deepEqual(inputs, before)

  for (const query of ['', '   ', '，。！？', 'the and of', '的', 'zzz', null, undefined, 12]) {
    const empty = searchMemory(inputs, query)
    assert.deepEqual(empty.hits, [], 'query=' + String(query))
    assert.equal(empty.total, 0)
    assert.equal(empty.needsOriginalCheck, false)
  }
  assert.deepEqual(searchMemory(inputs, '宇宙飞船'), { hits: [], total: 0, needsOriginalCheck: false })
  assert.deepEqual(searchMemory(null, '守夜人'), { hits: [], total: 0, needsOriginalCheck: false })
  assert.deepEqual(searchMemory(undefined, '守夜人').hits, [])
  assert.deepEqual(searchMemory([], '守夜人'), { hits: [], total: 0, needsOriginalCheck: false })

  // 长文：text 完整返回，snippet 受 snippetLength 约束并围绕命中
  const long = normalizeMemoryEntry({ id: 'mem-long-0001', text: '前'.repeat(200) + '守夜人' + '后'.repeat(200) })
  const short = searchMemory([long], '守夜人', { snippetLength: 30 }).hits[0]
  assert.ok(short.snippet.length <= 30)
  assert.ok(short.snippet.includes('守夜'))
  assert.ok(short.snippet.startsWith('…'))
  assert.ok(short.snippet.endsWith('…'))
  assert.equal(short.text, long.text)
  assert.equal(short.text.length, 403)

  // 缺省 240：超过 240 的正文 text 完整、snippet 不超 240
  const longer = normalizeMemoryEntry({ id: 'mem-long-0002', text: '甲'.repeat(500) + '灯塔' + '乙'.repeat(500) })
  const bigHit = searchMemory([longer], '灯塔').hits[0]
  assert.ok(bigHit.snippet.length <= 240)
  assert.ok(bigHit.snippet.includes('灯塔'))
  assert.equal(bigHit.text.length, 1002)
})

/* ────────────────────────── searchHistory ────────────────────────── */

test('searchHistory：role 过滤、text/content 兼容、seq/turn/floor 与 id 回退、来源字段', () => {
  const messages = deepFreeze(historyFixture())
  const before = snapshot(messages)
  const all = searchHistory(messages, '守夜人')
  assert.equal(all.total, 4)
  assert.equal(all.hits.length, 4)
  assert.deepEqual(new Set(all.hits.map(hit => hit.id)), new Set(['msg-u1', 'msg-a1', 'msg-a2', 'msg-sys']))
  for (const hit of all.hits) {
    assert.equal(hit.source, 'history')
    assert.equal(hit.msgId, hit.id)
    assert.equal(typeof hit.role, 'string')
    assert.ok(Number.isFinite(hit.score) && hit.score > 0)
    assert.ok(hit.snippet.length > 0 && hit.snippet.length <= 240)
    assert.ok(hit.matchedTerms.includes('守夜'))
    assert.ok(hit.text.includes('守夜人'))
  }
  const a1 = all.hits.find(hit => hit.id === 'msg-a1')
  assert.deepEqual(Object.keys(a1).sort(), ['docIndex', 'floor', 'id', 'matchedTerms', 'msgId', 'role', 'score', 'seq', 'snippet', 'source', 'text', 'turn'].sort())
  assert.equal(a1.role, 'assistant')
  assert.equal(a1.seq, 2)
  assert.equal(a1.turn, 1)
  assert.equal(a1.floor, 1)
  assert.equal(a1.docIndex, 1)
  assert.equal(a1.text, messages[1].content)
  const u1 = all.hits.find(hit => hit.id === 'msg-u1')
  assert.equal(u1.text, messages[0].text)
  assert.equal(u1.docIndex, 0)
  assert.equal(u1.seq, 1)
  assert.equal(u1.role, 'user')
  // 任意非空字符串 role（如 narrator）默认也可检索；缺的 turn/floor 不带键
  const sys = all.hits.find(hit => hit.id === 'msg-sys')
  assert.equal(sys.role, 'narrator')
  assert.equal(sys.seq, 10)
  assert.equal(sys.docIndex, 5)
  assert.equal(Object.hasOwn(sys, 'turn'), false)
  assert.equal(Object.hasOwn(sys, 'floor'), false)
  assert.equal(Object.hasOwn(sys, 'sessionId'), false)

  // role 过滤：只留指定角色
  const userHits = searchHistory(messages, '灯塔', { role: 'user' })
  assert.equal(userHits.total, 2)
  assert.equal(userHits.hits.length, 2)
  assert.deepEqual(new Set(userHits.hits.map(hit => hit.id)), new Set(['msg-u1', 'history-2']))
  const fallback = userHits.hits.find(hit => hit.id === 'history-2')
  assert.equal(fallback.msgId, 'history-2')
  assert.equal(fallback.role, 'user')
  assert.equal(fallback.seq, 5)
  assert.equal(fallback.turn, 3)
  assert.equal(fallback.floor, 2)
  assert.equal(fallback.docIndex, 2)
  assert.equal(fallback.text, messages[2].content)
  assert.deepEqual(searchHistory(messages, '灯塔', { role: ' ASSISTANT ' }).hits.map(hit => hit.id), ['msg-a2'])
  assert.equal(searchHistory(messages, '灯塔', { role: ' ASSISTANT ' }).total, 1)
  // role 数组取并集，大小写不敏感
  const mixed = searchHistory(messages, '灯塔', { role: ['User', 'narrator'] })
  assert.deepEqual(new Set(mixed.hits.map(hit => hit.id)), new Set(['msg-u1', 'history-2']))
  assert.equal(mixed.total, 2)
  assert.deepEqual(new Set(searchHistory(messages, '灯塔').hits.map(hit => hit.id)), new Set(['msg-u1', 'history-2', 'msg-a2']))
  assert.deepEqual(searchHistory(messages, '灯塔', { role: 'narrator' }), { hits: [], total: 0 })
  assert.deepEqual(searchHistory(messages, '守夜人', { role: 'user' }).hits.map(hit => hit.id), ['msg-u1'])

  // 不改入参 & 重复调用确定（冻结入参可读）
  assert.deepEqual(messages, before)
  assert.deepEqual(searchHistory(messages, '守夜人'), all)
})

test('searchHistory：默认 limit 6、截断前 total、role 过滤在索引前、长文完整返回、空/非法安全', () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ id: 'm' + i, role: i % 2 === 0 ? 'user' : 'assistant', seq: i + 1, turn: i + 1, floor: i + 1, text: 'alpha 记录 ' + i }))
  const def = searchHistory(many, 'alpha')
  assert.equal(def.hits.length, 6)
  assert.equal(def.total, 8)
  assert.deepEqual(def.hits.map(hit => hit.id), ['m0', 'm1', 'm2', 'm3', 'm4', 'm5'])
  const limited = searchHistory(many, 'alpha', { limit: 3 })
  assert.equal(limited.hits.length, 3)
  assert.equal(limited.total, 8)
  assert.deepEqual(limited.hits.map(hit => hit.id), ['m0', 'm1', 'm2'])
  assert.equal(searchHistory(many, 'alpha', { limit: 100 }).hits.length, 8)
  assert.equal(searchHistory(many, 'alpha', { limit: 0 }).hits.length, 1)

  const users = searchHistory(many, 'alpha', { role: 'user' })
  assert.equal(users.total, 4)
  assert.deepEqual(users.hits.map(hit => hit.id), ['m0', 'm2', 'm4', 'm6'])
  assert.ok(users.hits.every(hit => hit.role === 'user'))
  assert.equal(users.hits[0].score, users.hits[1].score)

  // 长文：text 完整不截断，snippet 受限并围绕命中
  const longText = '前'.repeat(400) + '守夜人点亮灯塔' + '后'.repeat(400)
  const longRes = searchHistory([{ id: 'long-1', role: 'assistant', seq: 3, turn: 2, floor: 1, text: longText }], '守夜人', { snippetLength: 40 })
  assert.equal(longRes.hits.length, 1)
  assert.equal(longRes.hits[0].text, longText)
  assert.ok(longRes.hits[0].text.length > 240)
  assert.ok(longRes.hits[0].snippet.length <= 40)
  assert.ok(longRes.hits[0].snippet.includes('守夜'))
  assert.ok(longRes.hits[0].snippet.startsWith('…'))
  assert.ok(longRes.hits[0].snippet.endsWith('…'))
  assert.equal(longRes.hits[0].seq, 3)
  assert.equal(longRes.hits[0].turn, 2)
  assert.equal(longRes.hits[0].floor, 1)

  // 非法消息被跳过
  const messy = [null, 'text', 42, {}, { role: 'user' }, { role: 'user', text: 42 }, { role: '', text: '守夜人' }, { role: 'user', text: '   ' }, { role: 'assistant', text: '守夜人在这里。' }]
  const messyBefore = snapshot(messy)
  deepFreeze(messy)
  assert.deepEqual(searchHistory(messy, '守夜人').hits.map(hit => hit.id), ['history-8'])
  assert.deepEqual(messy, messyBefore)

  for (const query of ['', '   ', '，。！？', 'the', '的', 'zzz', null, undefined, 7]) {
    assert.deepEqual(searchHistory(many, query), { hits: [], total: 0 }, 'query=' + String(query))
  }
  for (const bad of [null, undefined, {}, 'x', 42]) {
    assert.deepEqual(searchHistory(bad, 'alpha'), { hits: [], total: 0 })
  }

  // 缺省字段的命中不带 seq/turn/floor/sessionId；数字 id 保留
  const bare = searchHistory([{ role: 'user', text: 'alpha bare' }], 'alpha').hits[0]
  assert.deepEqual(Object.keys(bare).sort(), ['docIndex', 'id', 'matchedTerms', 'msgId', 'role', 'score', 'snippet', 'source', 'text'].sort())
  assert.equal(bare.id, 'history-0')
  assert.equal(bare.msgId, 'history-0')
  assert.equal(bare.docIndex, 0)

  const numeric = searchHistory([{ id: 0, role: 'user', text: 'alpha zero' }], 'alpha').hits[0]
  assert.equal(numeric.id, 0)
  assert.equal(numeric.msgId, 0)

  // 可选 sessionId 与非法 seq 的清洗
  const withMeta = searchHistory([{ id: 'm1', role: 'user', sessionId: ' session-1 ', seq: 0, turn: -1, floor: 1.5, text: 'alpha meta' }], 'alpha').hits[0]
  assert.equal(withMeta.sessionId, 'session-1')
  assert.equal(withMeta.seq, 0)
  assert.equal(Object.hasOwn(withMeta, 'turn'), false)
  assert.equal(Object.hasOwn(withMeta, 'floor'), false)
})

/* ────────────────────────── retrieveMemory ────────────────────────── */

test('retrieveMemory：两来源合并、通道内归一化、降序、memory 同分优先、来源字段可分别查看', () => {
  const data = retrieveFixture()
  const entries = deepFreeze(data.entries)
  const messages = deepFreeze(data.messages)
  const entriesBefore = snapshot(entries)
  const messagesBefore = snapshot(messages)
  const res = retrieveMemory({ entries, messages }, '铜钟')
  assert.equal(res.query, '铜钟')
  assert.equal(res.memoryHits.length, 3)
  assert.equal(res.historyHits.length, 2)
  assert.equal(res.hits.length, 5)
  assert.equal(res.total, 5)
  assert.deepEqual(res.counts, { memory: 3, history: 2, total: 5, memoryTotal: 3, historyTotal: 2 })
  assert.equal(res.needsOriginalCheck, true)

  // 通道命中与单通道函数一致（原始 BM25 分）
  const rawMemory = searchMemory(entries, '铜钟')
  const rawHistory = searchHistory(messages, '铜钟')
  assert.deepEqual(res.memoryHits, rawMemory.hits)
  assert.deepEqual(res.historyHits, rawHistory.hits)
  assert.deepEqual(new Set(res.memoryHits.map(hit => hit.id)), new Set(['mem-fact-0001', 'mem-fact-0002', 'mem-sum-0001']))
  assert.deepEqual(new Set(res.historyHits.map(hit => hit.id)), new Set(['msg-u1', 'msg-a1']))

  for (const hit of res.hits) {
    assert.ok(hit.source === 'memory' || hit.source === 'history')
    assert.equal(typeof hit.rawScore, 'number')
    assert.ok(hit.rawScore > 0)
    assert.ok(hit.score > 0 && hit.score <= 1)
    assert.equal(Object.hasOwn(hit, 'channelOrder'), false)
    assert.equal(Object.hasOwn(hit, 'channelIndex'), false)
  }
  // 归一化分降序；归一化同分时 memory 必须排在 history 前
  for (let i = 1; i < res.hits.length; i += 1) {
    const prev = res.hits[i - 1]
    const cur = res.hits[i]
    assert.ok(prev.score >= cur.score)
    if (prev.score === cur.score) assert.ok(!(prev.source === 'history' && cur.source === 'memory'))
  }
  assert.equal(res.hits[0].source, 'memory')
  assert.ok(Math.abs(res.hits[0].score - 1) < 1e-12)

  // 融合分 = 通道原始分 / 通道最高分；rawScore = 通道原始分
  const maxM = Math.max(...res.memoryHits.map(hit => hit.score))
  const maxH = Math.max(...res.historyHits.map(hit => hit.score))
  for (const hit of res.hits.filter(item => item.source === 'memory')) {
    const raw = res.memoryHits.find(item => item.id === hit.id)
    assert.ok(raw)
    assert.equal(hit.rawScore, raw.score)
    assert.equal(hit.score, raw.score / maxM)
  }
  for (const hit of res.hits.filter(item => item.source === 'history')) {
    const raw = res.historyHits.find(item => item.id === hit.id)
    assert.ok(raw)
    assert.equal(hit.rawScore, raw.score)
    assert.equal(hit.score, raw.score / maxH)
  }
  // 两通道各自头条都归一化为 1
  assert.equal(res.hits[0].rawScore, maxM)
  const topHistory = res.hits.find(hit => hit.source === 'history')
  assert.equal(topHistory.rawScore, maxH)
  assert.equal(topHistory.score, 1)

  // memory 元信息、summary 引用、history 来源定位都保留在融合命中里
  const sumFused = res.hits.find(hit => hit.id === 'mem-sum-0001')
  assert.ok(sumFused)
  assert.equal(sumFused.source, 'memory')
  assert.equal(sumFused.kind, 'summary')
  assert.equal(sumFused.needsOriginalCheck, true)
  assert.deepEqual(sumFused.sourceRefs, [{ sessionId: 'session-abc', seq: 7, role: 'assistant', quote: '钟声响起。' }])
  assert.ok(sumFused.snippet.includes('铜钟'))
  assert.ok(sumFused.text.includes('铜钟'))
  assert.deepEqual(sumFused.tags, ['摘要'])
  assert.equal(sumFused.introducedAtSeq, 3)

  const histFused = res.hits.find(hit => hit.id === 'msg-u1')
  assert.ok(histFused)
  assert.equal(histFused.source, 'history')
  assert.equal(histFused.role, 'user')
  assert.equal(histFused.msgId, 'msg-u1')
  assert.equal(histFused.seq, 1)
  assert.equal(histFused.turn, 1)
  assert.equal(histFused.floor, 1)
  assert.equal(histFused.docIndex, 0)
  assert.ok(histFused.snippet.includes('铜钟'))
  assert.ok(histFused.text.includes('铜钟'))

  // 入参未改、重复调用结果一致
  assert.deepEqual(entries, entriesBefore)
  assert.deepEqual(messages, messagesBefore)
  assert.deepEqual(retrieveMemory({ entries, messages }, '铜钟'), res)
})

test('retrieveMemory：两通道最高分同分时 memory 在前；needsOriginalCheck 取决于选中 summary', () => {
  const data = retrieveFixture()
  const sea = retrieveMemory(data, '海风')
  assert.deepEqual(sea.memoryHits.map(hit => hit.id), ['mem-note-0009'])
  assert.deepEqual(sea.historyHits.map(hit => hit.id), ['msg-u2'])
  assert.deepEqual(sea.hits.map(hit => [hit.source, hit.id, hit.score]), [['memory', 'mem-note-0009', 1], ['history', 'msg-u2', 1]])
  assert.equal(sea.total, 2)
  assert.deepEqual(sea.counts, { memory: 1, history: 1, total: 2, memoryTotal: 1, historyTotal: 1 })
  assert.equal(sea.needsOriginalCheck, false)
  assert.equal(sea.memoryHits[0].needsOriginalCheck, false)

  // kind 过滤只取 fact：summary 不进 memory 通道，needsOriginalCheck=false
  const facts = retrieveMemory(data, '铜钟', { kind: 'fact' })
  assert.deepEqual(facts.memoryHits.map(hit => hit.kind), ['fact', 'fact'])
  assert.equal(facts.historyHits.length, 2)
  assert.equal(facts.needsOriginalCheck, false)
  assert.ok(facts.hits.filter(hit => hit.source === 'memory').every(hit => hit.kind === 'fact' && hit.needsOriginalCheck === false))
  assert.equal(facts.hits.some(hit => hit.kind === 'summary'), false)

  // role 过滤只取 user：只影响 history 通道
  const users = retrieveMemory(data, '铜钟', { role: 'user' })
  assert.deepEqual(users.historyHits.map(hit => hit.id), ['msg-u1'])
  assert.equal(users.memoryHits.length, 3)
  assert.equal(users.needsOriginalCheck, true)
  assert.deepEqual(users.hits.filter(hit => hit.source === 'history').map(hit => hit.id), ['msg-u1'])

  // 只看 summary：命中带可追溯引用并要求回查原文
  const sums = retrieveMemory(data, '铜钟', { kind: 'summary' })
  assert.deepEqual(sums.memoryHits.map(hit => hit.id), ['mem-sum-0001'])
  assert.equal(sums.needsOriginalCheck, true)
  const sumHit = sums.hits.find(hit => hit.source === 'memory' && hit.kind === 'summary')
  assert.ok(sumHit)
  assert.equal(sumHit.needsOriginalCheck, true)
  assert.deepEqual(sumHit.sourceRefs, [{ sessionId: 'session-abc', seq: 7, role: 'assistant', quote: '钟声响起。' }])

  // 同一查询被 kind=summary 过滤掉后无 summary 命中：只剩 history，needsOriginalCheck=false
  const none = retrieveMemory(data, '海风', { kind: 'summary' })
  assert.deepEqual(none.memoryHits, [])
  assert.equal(none.needsOriginalCheck, false)
  assert.deepEqual(none.hits.map(hit => hit.source), ['history'])
  assert.equal(none.hits[0].id, 'msg-u2')
  assert.equal(none.hits[0].score, 1)
  assert.deepEqual(none.counts, { memory: 0, history: 1, total: 1, memoryTotal: 0, historyTotal: 1 })

  // tags 过滤只影响 memory：查 铜钟 且 tag=钟楼，摘要被滤掉
  const tagged = retrieveMemory(data, '铜钟', { tags: ['钟楼'] })
  assert.deepEqual(tagged.memoryHits.map(hit => hit.id), ['mem-fact-0001', 'mem-fact-0002'])
  assert.equal(tagged.needsOriginalCheck, false)
  assert.equal(tagged.historyHits.length, 2)
})

test('retrieveMemory：默认 limitMemory=5、limitHistory=6，显式上限与截断前计数', () => {
  const entries = Array.from({ length: 7 }, (_, i) => normalizeMemoryEntry({ id: 'mem-alpha-000' + i, text: 'alpha memory ' + i, tags: ['批量'] }))
  const messages = Array.from({ length: 8 }, (_, i) => ({ id: 'h' + i, role: i % 2 === 0 ? 'user' : 'assistant', seq: i + 1, turn: Math.floor(i / 2) + 1, floor: 1, text: 'alpha history ' + i }))
  const before = snapshot({ entries, messages })
  deepFreeze(entries)
  deepFreeze(messages)

  const res = retrieveMemory({ entries, messages }, 'alpha')
  assert.equal(res.memoryHits.length, 5)
  assert.equal(res.historyHits.length, 6)
  assert.equal(res.hits.length, 11)
  assert.equal(res.total, 11)
  assert.deepEqual(res.counts, { memory: 5, history: 6, total: 11, memoryTotal: 7, historyTotal: 8 })
  assert.deepEqual(res.memoryHits.map(hit => hit.id), ['mem-alpha-0000', 'mem-alpha-0001', 'mem-alpha-0002', 'mem-alpha-0003', 'mem-alpha-0004'])
  assert.deepEqual(res.historyHits.map(hit => hit.id), ['h0', 'h1', 'h2', 'h3', 'h4', 'h5'])
  // 同通道同分按原顺序，归一化后全部为 1：memory 全排在 history 前
  assert.equal(res.memoryHits[0].score, res.memoryHits[1].score)
  for (let i = 1; i < res.hits.length; i += 1) assert.ok(res.hits[i - 1].score >= res.hits[i].score)
  assert.deepEqual(res.hits.map(hit => hit.source), ['memory', 'memory', 'memory', 'memory', 'memory', 'history', 'history', 'history', 'history', 'history', 'history'])
  assert.ok(res.hits.every(hit => hit.score === 1))
  assert.deepEqual(res.hits.slice(0, 5).map(hit => hit.id), res.memoryHits.map(hit => hit.id))
  assert.deepEqual(res.hits.slice(5).map(hit => hit.id), res.historyHits.map(hit => hit.id))
  assert.equal(res.needsOriginalCheck, false)

  // 显式上限
  const small = retrieveMemory({ entries, messages }, 'alpha', { limitMemory: 2, limitHistory: 3 })
  assert.equal(small.memoryHits.length, 2)
  assert.equal(small.historyHits.length, 3)
  assert.equal(small.hits.length, 5)
  assert.deepEqual(small.counts, { memory: 2, history: 3, total: 5, memoryTotal: 7, historyTotal: 8 })
  // 通道限额 0（或负数）表示关闭该通道，不参与融合与计数
  const noMemory = retrieveMemory({ entries, messages }, 'alpha', { limitMemory: 0, limitHistory: 100 })
  assert.equal(noMemory.memoryHits.length, 0)
  assert.equal(noMemory.historyHits.length, 8)
  assert.deepEqual(noMemory.counts, { memory: 0, history: 8, total: 8, memoryTotal: 0, historyTotal: 8 })
  assert.ok(noMemory.hits.every(hit => hit.source === 'history' && hit.score === 1))
  assert.equal(noMemory.needsOriginalCheck, false)
  const noHistory = retrieveMemory({ entries, messages }, 'alpha', { limitMemory: 100, limitHistory: 0 })
  assert.equal(noHistory.memoryHits.length, 7)
  assert.equal(noHistory.historyHits.length, 0)
  assert.deepEqual(noHistory.counts, { memory: 7, history: 0, total: 7, memoryTotal: 7, historyTotal: 0 })
  assert.ok(noHistory.hits.every(hit => hit.source === 'memory' && hit.score === 1))
  const neither = retrieveMemory({ entries, messages }, 'alpha', { limitMemory: 0, limitHistory: 0 })
  assert.deepEqual(neither.hits, [])
  assert.deepEqual(neither.counts, { memory: 0, history: 0, total: 0, memoryTotal: 0, historyTotal: 0 })
  const negative = retrieveMemory({ entries, messages }, 'alpha', { limitMemory: -3, limitHistory: 2 })
  assert.equal(negative.memoryHits.length, 0)
  assert.equal(negative.historyHits.length, 2)
  // 非数字/NaN 限额回退默认 5/6
  const fallback = retrieveMemory({ entries, messages }, 'alpha', { limitMemory: 'x', limitHistory: NaN })
  assert.equal(fallback.memoryHits.length, 5)
  assert.equal(fallback.historyHits.length, 6)

  // role 过滤减少 history 总量；只有历史通道时归一化仍成立
  const onlyUsers = retrieveMemory({ entries: [], messages }, 'alpha', { role: 'user' })
  assert.equal(onlyUsers.memoryHits.length, 0)
  assert.equal(onlyUsers.historyHits.length, 4)
  assert.deepEqual(onlyUsers.counts, { memory: 0, history: 4, total: 4, memoryTotal: 0, historyTotal: 4 })
  assert.ok(onlyUsers.hits.every(hit => hit.source === 'history' && hit.role === 'user'))
  assert.equal(onlyUsers.hits[0].score, 1)

  assert.deepEqual({ entries, messages }, before)
})

test('retrieveMemory：空/非法输入与空查询安全、冻结入参可调用、单来源也可工作', () => {
  const emptyCounts = { memory: 0, history: 0, total: 0, memoryTotal: 0, historyTotal: 0 }
  for (const input of [undefined, null, {}, { entries: [], messages: [] }, { entries: null, messages: 'x' }, [], 'x', 42]) {
    const res = retrieveMemory(input, '守夜人')
    assert.equal(res.query, '守夜人')
    assert.deepEqual(res.hits, [])
    assert.deepEqual(res.memoryHits, [])
    assert.deepEqual(res.historyHits, [])
    assert.deepEqual(res.counts, emptyCounts)
    assert.equal(res.total, 0)
    assert.equal(res.needsOriginalCheck, false)
  }
  const data = deepFreeze(retrieveFixture())
  const before = snapshot(data)
  assert.equal(retrieveMemory(data, null).query, '')
  assert.equal(retrieveMemory(data, 42).query, '')
  for (const query of ['', '   ', '，。！？', 'the and of', '的', '宇宙飞船', null, undefined, 42]) {
    const res = retrieveMemory(data, query)
    assert.deepEqual(res.hits, [], 'query=' + String(query))
    assert.deepEqual(res.memoryHits, [])
    assert.deepEqual(res.historyHits, [])
    assert.deepEqual(res.counts, emptyCounts)
    assert.equal(res.total, 0)
    assert.equal(res.needsOriginalCheck, false)
  }
  // 冻结入参正常命中
  const ok = retrieveMemory(data, '铜钟')
  assert.equal(ok.hits.length, 5)
  assert.deepEqual(data, before)

  const memOnly = retrieveMemory({ entries: data.entries, messages: [] }, '海风')
  assert.deepEqual(memOnly.hits.map(hit => hit.source), ['memory'])
  assert.equal(memOnly.hits[0].score, 1)
  assert.equal(memOnly.counts.historyTotal, 0)
  assert.equal(memOnly.historyHits.length, 0)

  const histOnly = retrieveMemory({ entries: [], messages: data.messages }, '海风')
  assert.deepEqual(histOnly.hits.map(hit => hit.source), ['history'])
  assert.equal(histOnly.hits[0].score, 1)
  assert.equal(histOnly.counts.memoryTotal, 0)
  assert.equal(histOnly.memoryHits.length, 0)
})

/* ────────────────────────── 整体确定性 ────────────────────────── */

test('整体确定性：同一输入多次调用逐字段一致，全部入参保持不变', () => {
  const data = retrieveFixture()
  const entries = deepFreeze(data.entries)
  const messages = deepFreeze(data.messages)
  const before = snapshot({ entries, messages })
  const docs = deepFreeze([{ id: 'd1', text: 'Dragon 与守夜人在灯塔下 M2' }, { id: 'd2', text: '守夜人 lantern' }, '龙的传说'])
  const docsBefore = snapshot(docs)

  const run = () => ({
    terms: tokenize('守夜人 M2记忆芯片，ＤＲＡＧＯＮ the'),
    index: buildIndex(docs).docCount,
    texts: searchTexts(docs, '守夜人 dragon m2', { limit: 5 }),
    textsReuse: searchTexts(buildIndex(docs), '灯塔 lantern', { limit: 5 }),
    snippet: makeSnippet('前'.repeat(300) + '守夜人' + '后'.repeat(300), ['守夜'], 50),
    memory: searchMemory(entries, '铜钟', { limit: 2 }),
    history: searchHistory(messages, '铜钟', { limit: 1 }),
    retrieval: retrieveMemory({ entries, messages }, '铜钟', { limitMemory: 2, limitHistory: 1 }),
    family: normalizeMemoryState({ version: 1, entries }),
  })
  const first = run()
  const second = run()
  assert.deepEqual(first, second)
  assert.deepEqual(snapshot({ entries, messages }), before)
  assert.deepEqual(docs, docsBefore)

  // split 结果不受之后检索等操作影响
  const cut = splitMemoryByCut(entries, 1)
  const cutBefore = snapshot(cut)
  run()
  assert.deepEqual(cut, cutBefore)
})
