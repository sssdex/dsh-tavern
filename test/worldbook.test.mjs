import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  normalizeWorldbook,
  activateWorldbook,
  estimateTokens,
  SELECTIVE_LOGIC,
  DEFAULT_BUDGET,
  DEFAULT_ORDER,
  DEFAULT_WEIGHT,
} from '../lib/worldbook.mjs'

/* ────────────────────────── 测试辅助 ────────────────────────── */

function run(entries, input) {
  return activateWorldbook({ entries }, input)
}

const activeIds = r => r.active.map(a => a.entryId)
const skipMap = r => Object.fromEntries(r.skipped.map(s => [s.entryId, s]))
const byId = r => Object.fromEntries(r.active.map(a => [a.entryId, a]))

function makeEstimator(sizes) {
  const calls = []
  const fn = text => {
    calls.push(text)
    return Object.prototype.hasOwnProperty.call(sizes, text) ? sizes[text] : 1
  }
  fn.calls = calls
  return fn
}

function deepFreeze(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const k of Object.keys(v)) deepFreeze(v[k])
  }
  return v
}

function assertPartition(entries, result) {
  const all = normalizeWorldbook({ entries }).entries.map(e => e.id)
  const seen = activeIds(result).concat(result.skipped.map(s => s.entryId))
  assert.equal(seen.length, all.length)
  assert.deepEqual(seen.slice().sort(), all.slice().sort())
  assert.equal(new Set(seen).size, seen.length)
}

/* ────────────────────────── 规范化 ────────────────────────── */

test('normalize：空输入与非法输入得到空世界书', () => {
  const empty = { name: '', description: '', entries: [] }
  for (const raw of [undefined, null, {}, [], 42, 'text', { entries: 'bad' }]) {
    assert.deepEqual(normalizeWorldbook(raw), empty)
  }
  const b = normalizeWorldbook({ name: '书', description: '描述', entries: [], foo: { a: 1 } })
  assert.equal(b.name, '书')
  assert.equal(b.description, '描述')
  assert.deepEqual(b.entries, [])
  assert.deepEqual(b.foo, { a: 1 })
})

test('normalize：SillyTavern V2 character_book 字段与 extensions', () => {
  const ext = {
    position: 1,
    depth: 7,
    role: 1,
    selectiveLogic: 3,
    exclude_recursion: true,
    prevent_recursion: true,
    delay_until_recursion: 2,
    scan_depth: 6,
    case_sensitive: true,
    match_whole_words: true,
    custom_flag: 'keep-me',
    nested: { a: [1, 2] },
  }
  const raw = {
    name: '书',
    description: '描',
    extensions: { bookLevel: true },
    entries: [
      {
        id: 'v2-entry',
        keys: ['灯塔', ' 塔 '],
        secondary_keys: ['夜晚'],
        content: ' 塔高七层。 ',
        constant: false,
        selective: true,
        insertion_order: 25,
        enabled: true,
        position: 'after_char',
        use_regex: false,
        extensions: ext,
        comment: '备注',
      },
    ],
  }
  const out = normalizeWorldbook(raw)
  assert.equal(out.name, '书')
  assert.equal(out.description, '描')
  assert.deepEqual(out.extensions, { bookLevel: true })
  const e = out.entries[0]
  assert.equal(e.id, 'v2-entry')
  assert.deepEqual(e.keys, ['灯塔', '塔'])
  assert.deepEqual(e.secondaryKeys, ['夜晚'])
  assert.equal(e.content, ' 塔高七层。 ')
  assert.equal(e.enabled, true)
  assert.equal(e.constant, false)
  assert.equal(e.selective, true)
  assert.equal(e.selectiveLogic, 'AND_ALL')
  assert.equal(e.caseSensitive, true)
  assert.equal(e.matchWholeWords, true)
  assert.equal(e.useRegex, false)
  assert.equal(e.order, 25)
  assert.equal(e.weight, DEFAULT_WEIGHT)
  assert.equal(e.position, 'after_char')
  assert.equal(e.depth, 7)
  assert.equal(e.role, 'user')
  assert.equal(e.scanDepth, 6)
  assert.equal(e.excludeRecursion, true)
  assert.equal(e.preventRecursion, true)
  assert.equal(e.delayUntilRecursion, 2)
  assert.deepEqual(e.extensions, ext)
  assert.equal(e.comment, '备注')
  assert.deepEqual(normalizeWorldbook(out), out)
})

test('normalize：SillyTavern 原生世界书（uid/key/disable/数字位置/对象映射）', () => {
  const raw = {
    name: 'native',
    entries: {
      '0': {
        uid: 0,
        key: ['A'],
        keysecondary: ['B'],
        content: '第一',
        constant: false,
        selective: true,
        selectiveLogic: 2,
        order: 5,
        position: 4,
        depth: 2,
        role: 2,
        disable: false,
        excludeRecursion: true,
        preventRecursion: false,
        caseSensitive: true,
        matchWholeWords: true,
        extensions: {},
      },
      '1': { uid: 7, key: [], content: '第二', disable: true, position: 0, role: 0, extensions: {} },
    },
  }
  const out = normalizeWorldbook(raw)
  assert.equal(out.name, 'native')
  assert.deepEqual(out.entries.map(e => e.id), ['uid-0', 'uid-7'])

  const e0 = out.entries[0]
  assert.equal(e0.uid, 0)
  assert.deepEqual(e0.keys, ['A'])
  assert.deepEqual(e0.secondaryKeys, ['B'])
  assert.equal(e0.selective, true)
  assert.equal(e0.selectiveLogic, 'NOT_ANY')
  assert.equal(e0.order, 5)
  assert.equal(e0.weight, DEFAULT_WEIGHT)
  assert.equal(e0.position, 'at_depth')
  assert.equal(e0.depth, 2)
  assert.equal(e0.role, 'assistant')
  assert.equal(e0.enabled, true)
  assert.equal(e0.excludeRecursion, true)
  assert.equal(e0.preventRecursion, false)
  assert.equal(e0.caseSensitive, true)
  assert.equal(e0.matchWholeWords, true)
  assert.equal(e0.useRegex, false)
  assert.equal(e0.delayUntilRecursion, 0)
  assert.equal(e0.scanDepth, null)

  const e1 = out.entries[1]
  assert.equal(e1.enabled, false)
  assert.equal(e1.disable, true)
  assert.deepEqual(e1.keys, [])
  assert.equal(e1.constant, false)
  assert.equal(e1.position, 'before_char')
  assert.equal(e1.role, 'system')
  assert.equal(e1.order, DEFAULT_ORDER)
  assert.equal(e1.depth, 4)
})

test('normalize：自有简化字段、enabled 显式 false、priority 别名', () => {
  const out = normalizeWorldbook([
    {
      id: 'own',
      enabled: false,
      constant: true,
      keys: ['甲'],
      secondaryKeys: ['乙'],
      content: '文本',
      order: 42,
      weight: 77,
      priority: 10,
      position: 'at_depth',
      depth: 3,
      role: 'assistant',
      caseSensitive: true,
      matchWholeWords: true,
      useRegex: true,
      excludeRecursion: true,
      preventRecursion: true,
      delayUntilRecursion: true,
      extensions: { foo: 1 },
    },
    { id: 'p', keys: ['k'], content: 'c', priority: 9, extensions: { weight: 55 } },
  ])
  const e = out.entries[0]
  assert.equal(e.enabled, false)
  assert.equal(e.constant, true)
  assert.deepEqual(e.keys, ['甲'])
  assert.deepEqual(e.secondaryKeys, ['乙'])
  assert.equal(e.selective, true) // 自有字段 secondaryKeys 非空且未显式写 selective
  assert.equal(e.selectiveLogic, 'AND_ANY')
  assert.equal(e.order, 42)
  assert.equal(e.weight, 77) // weight 优先于 priority
  assert.equal(e.position, 'at_depth')
  assert.equal(e.depth, 3)
  assert.equal(e.role, 'assistant')
  assert.equal(e.caseSensitive, true)
  assert.equal(e.matchWholeWords, true)
  assert.equal(e.useRegex, true)
  assert.equal(e.excludeRecursion, true)
  assert.equal(e.preventRecursion, true)
  assert.equal(e.delayUntilRecursion, 1)
  assert.deepEqual(e.extensions, { foo: 1 })

  const p = out.entries[1]
  assert.equal(p.enabled, true)
  assert.equal(p.constant, false)
  assert.equal(p.selective, false)
  assert.equal(p.weight, 9) // 顶层 priority 先于 extensions.weight
  assert.equal(p.order, DEFAULT_ORDER)
  assert.equal(p.position, 'before_char')
  assert.equal(p.depth, 4)
  assert.equal(p.role, 'system')
  assert.equal(p.scanDepth, null)
  assert.equal(p.delayUntilRecursion, 0)
})

test('normalize：selectiveLogic 数字/名称解析与非法回退 AND_ANY', () => {
  const values = ['AND_ANY', 0, '0', 'and_all', 3, 'not-all', 1, 'NOT ANY', 2, 9, 'bogus', undefined]
  const entries = values.map((v, i) => ({ id: 'e' + i, keys: ['k'], content: 'c', selectiveLogic: v }))
  const out = normalizeWorldbook(entries)
  const expected = [
    'AND_ANY',
    'AND_ANY',
    'AND_ANY',
    'AND_ALL',
    'AND_ALL',
    'NOT_ALL',
    'NOT_ALL',
    'NOT_ANY',
    'NOT_ANY',
    'AND_ANY',
    'AND_ANY',
    'AND_ANY',
  ]
  assert.deepEqual(out.entries.map(e => e.selectiveLogic), expected)
  assert.deepEqual(SELECTIVE_LOGIC, { AND_ANY: 0, NOT_ALL: 1, NOT_ANY: 2, AND_ALL: 3 })
})

test('normalize：id 保留、派生、重复消歧与幂等', () => {
  const raw = [
    { id: 'keep me', content: '甲' },
    { id: 123, content: '乙' },
    { uid: 9, content: '丙' },
    { uid: 0, content: '丁' },
    { content: '戊' },
    { content: '戊' },
    { content: '己' },
  ]
  const once = normalizeWorldbook(raw)
  const ids = once.entries.map(e => e.id)
  assert.equal(ids[0], 'keep me')
  assert.equal(ids[1], '123')
  assert.equal(ids[2], 'uid-9')
  assert.equal(ids[3], 'uid-0')
  assert.match(ids[4], /^auto-[0-9a-f]{12}$/)
  assert.equal(ids[5], ids[4] + '#2')
  assert.match(ids[6], /^auto-[0-9a-f]{12}$/)
  assert.notEqual(ids[6], ids[4])
  assert.deepEqual(normalizeWorldbook(once), once)
  assert.deepEqual(normalizeWorldbook(raw).entries.map(e => e.id), ids)

  const dupRaw = [
    { id: 'x', content: '1' },
    { id: 'x', content: '2' },
    { id: 'x#2', content: '3' },
    { id: 'x', content: '4' },
  ]
  const dup = normalizeWorldbook(dupRaw)
  assert.deepEqual(dup.entries.map(e => e.id), ['x', 'x#2', 'x#2#2', 'x#3'])
  assert.deepEqual(dup.entries.map(e => e.content), ['1', '2', '3', '4'])
  assert.deepEqual(normalizeWorldbook(dup), dup)
})

test('normalize：position 映射、V2 extensions.position 优先、冲突场景仍幂等', () => {
  const raw = [
    { id: 'p0', position: 0 },
    { id: 'p1', position: 1 },
    { id: 'p4', position: 4 },
    { id: 'pstr', position: 'at_depth' },
    { id: 'pnumstr', position: '4' },
    { id: 'pEX', position: 'before_char', extensions: { position: 4 } },
    { id: 'p2', position: 2 },
    { id: 'p6', position: 6 },
    { id: 'pnone' },
    { id: 'pbad', position: 'weird' },
    { id: 'pnative', position: 4, extensions: { position: 1 } },
    { id: 'pstrExt', position: 'at_depth', extensions: { position: 1 } },
  ]
  const expected = {
    p0: 'before_char',
    p1: 'after_char',
    p4: 'at_depth',
    pstr: 'at_depth',
    pnumstr: 'at_depth',
    pEX: 'at_depth',
    p2: 'after_char',
    p6: 'after_char',
    pnone: 'before_char',
    pbad: 'before_char',
    pnative: 'after_char',
    pstrExt: 'after_char',
  }
  const out = normalizeWorldbook(raw)
  for (const e of out.entries) assert.equal(e.position, expected[e.id], e.id)
  assert.equal(out.entries.find(e => e.id === 'pEX').extensions.position, 4)
  assert.deepEqual(normalizeWorldbook(out), out)
})

test('normalize：extensions 别名、role/depth/scanDepth 与默认值', () => {
  const out = normalizeWorldbook([
    {
      id: 'd',
      keys: ['k'],
      content: 'c',
      selective: true,
      secondary_keys: ['s'],
      extensions: {
        depth: 9,
        role: 2,
        scan_depth: 0,
        case_sensitive: true,
        match_whole_words: true,
        exclude_recursion: true,
        prevent_recursion: true,
        delay_until_recursion: false,
        selectiveLogic: 1,
      },
    },
    { id: 'min', keys: ['k'], content: 'c' },
  ])
  const e = out.entries[0]
  assert.equal(e.depth, 9)
  assert.equal(e.role, 'assistant')
  assert.equal(e.scanDepth, 0)
  assert.equal(e.caseSensitive, true)
  assert.equal(e.matchWholeWords, true)
  assert.equal(e.excludeRecursion, true)
  assert.equal(e.preventRecursion, true)
  assert.equal(e.delayUntilRecursion, 0)
  assert.equal(e.selectiveLogic, 'NOT_ALL')
  assert.equal(e.selective, true)
  assert.deepEqual(e.secondaryKeys, ['s'])

  const m = out.entries[1]
  assert.equal(m.depth, 4)
  assert.equal(m.role, 'system')
  assert.equal(m.scanDepth, null)
  assert.equal(m.caseSensitive, false)
  assert.equal(m.matchWholeWords, false)
  assert.equal(m.excludeRecursion, false)
  assert.equal(m.preventRecursion, false)
  assert.equal(m.delayUntilRecursion, 0)
  assert.equal(m.selectiveLogic, 'AND_ANY')
})

test('normalize：未知字段保留、entries 顺序、整卡/嵌套 character_book 提取', () => {
  const bookRaw = {
    name: 'N',
    description: 'D',
    entries: [
      { id: 'b', keys: ['k'], content: 'c', myEntry: { x: 1 } },
      { id: 'a', keys: ['k'], content: 'c2' },
    ],
    myBook: { y: 2 },
    extensions: { z: 3 },
  }
  const out = normalizeWorldbook(bookRaw)
  assert.equal(out.name, 'N')
  assert.equal(out.description, 'D')
  assert.deepEqual(out.myBook, { y: 2 })
  assert.deepEqual(out.extensions, { z: 3 })
  assert.deepEqual(out.entries.map(e => e.id), ['b', 'a'])
  assert.deepEqual(out.entries[0].myEntry, { x: 1 })
  assert.deepEqual(normalizeWorldbook(out), out)

  const mapped = normalizeWorldbook({
    entries: {
      '2': { uid: 2, content: 'c2' },
      '0': { uid: 0, content: 'c0' },
      '1': { uid: 1, content: 'c1' },
    },
  })
  assert.deepEqual(mapped.entries.map(e => e.id), ['uid-0', 'uid-1', 'uid-2'])
  assert.deepEqual(mapped.entries.map(e => e.content), ['c0', 'c1', 'c2'])

  const embedded = { name: '内嵌', extensions: { e: 1 }, entries: [{ id: 'in1', keys: ['k'], content: 'c' }] }
  const expected = normalizeWorldbook(embedded)
  assert.deepEqual(normalizeWorldbook({ spec: 'chara_card_v2', data: { character_book: embedded } }), expected)
  assert.deepEqual(normalizeWorldbook({ character_book: embedded }), expected)
})

/* ────────────────────────── 匹配语义 ────────────────────────── */

test('activate：空世界书、无消息与默认参数', () => {
  const expected = {
    active: [],
    skipped: [],
    usedTokens: 0,
    budget: DEFAULT_BUDGET,
    recursiveRounds: 0,
    constantTokens: 0,
    overBudget: false,
  }
  assert.deepEqual(activateWorldbook([], {}), expected)
  assert.deepEqual(activateWorldbook(undefined, {}), expected)
  assert.deepEqual(activateWorldbook({}, undefined), expected)
  assert.equal(DEFAULT_BUDGET, 2048)

  const r = activateWorldbook([{ id: 'k', keys: ['甲'], content: '条目' }], {})
  assert.deepEqual(r.active, [])
  assert.deepEqual(r.skipped, [{ entryId: 'k', reason: 'no_match' }])
  assert.equal(r.usedTokens, 0)
  assert.equal(r.budget, 2048)
  assert.equal(r.recursiveRounds, 0)
  assert.equal(r.constantTokens, 0)
  assert.equal(r.overBudget, false)
})

test('activate：中文关键词（当前输入、消息、整词选项）与 active 形状', () => {
  const entries = [
    { id: 'a', keys: ['灯塔'], content: '灯塔设定' },
    { id: 'b', keys: ['灯塔'], content: '带整词', matchWholeWords: true },
  ]
  let r = run(entries, { currentInput: '远处的灯塔亮了' })
  assert.deepEqual(activeIds(r), ['a', 'b'])
  assert.deepEqual(r.active[0], {
    entryId: 'a',
    content: '灯塔设定',
    order: 100,
    position: 'before_char',
    depth: 4,
    role: 'system',
    weight: 100,
    tokenCount: 4,
    reasons: ['keyword:灯塔'],
    round: 0,
  })
  assert.deepEqual(r.active[1].reasons, ['keyword:灯塔'])
  assert.equal(r.skipped.length, 0)
  assert.equal(r.recursiveRounds, 0)

  r = run(entries, { messages: [{ role: 'assistant', content: '灯塔很高' }, '小镇下雨'], currentInput: '你好' })
  assert.deepEqual(activeIds(r), ['a', 'b'])
  assert.deepEqual(r.active[0].reasons, ['keyword:灯塔'])

  r = run(entries, { messages: ['无关'], currentInput: '' })
  assert.deepEqual(r.active, [])
  assert.deepEqual(r.skipped, [
    { entryId: 'a', reason: 'no_match' },
    { entryId: 'b', reason: 'no_match' },
  ])
})

test('activate：英文默认大小写不敏感，caseSensitive 区分大小写', () => {
  const entries = [
    { id: 'a', keys: ['Dragon'], content: '龙设定' },
    { id: 'b', keys: ['Magic'], content: '魔法设定', caseSensitive: true },
  ]
  let r = run(entries, { currentInput: 'a DRAGON appeared with magic' })
  assert.deepEqual(activeIds(r), ['a'])
  assert.deepEqual(r.active[0].reasons, ['keyword:Dragon'])
  assert.deepEqual(skipMap(r).b, { entryId: 'b', reason: 'no_match' })

  r = run(entries, { currentInput: 'Magic and DRAGON' })
  assert.deepEqual(activeIds(r), ['a', 'b'])
  assert.deepEqual(r.active[0].reasons, ['keyword:Dragon'])
  assert.deepEqual(r.active[1].reasons, ['keyword:Magic'])

  r = run(entries, { currentInput: 'magic only' })
  assert.deepEqual(r.active, [])
  assert.deepEqual(r.skipped.map(s => s.reason), ['no_match', 'no_match'])
})

test('activate：matchWholeWords 只约束拉丁词，中文关键词仍按子串命中', () => {
  const entries = [
    { id: 'w', keys: ['cat'], content: '猫', matchWholeWords: true },
    { id: 'wc', keys: ['灯塔'], content: '中文整词选项', matchWholeWords: true },
    { id: 'wcaps', keys: ['Blanche'], content: '英文人名', matchWholeWords: true },
    { id: 'wsub', keys: ['cat'], content: '默认子串', matchWholeWords: false },
  ]
  const sortedActive = input => activeIds(run(entries, { currentInput: input })).sort()

  let r = run(entries, { currentInput: 'concatenate cats cat_1' })
  assert.deepEqual(sortedActive('concatenate cats cat_1'), ['wsub'])
  assert.equal(skipMap(r).w.reason, 'no_match')

  r = run(entries, { currentInput: '一只cat跑过' })
  assert.deepEqual(sortedActive('一只cat跑过'), ['w', 'wsub'])
  assert.deepEqual(byId(r).w.reasons, ['keyword:cat'])

  r = run(entries, { currentInput: '灯塔很高，Blanche的灯塔也亮着，CAT!' })
  assert.deepEqual(sortedActive('灯塔很高，Blanche的灯塔也亮着，CAT!'), ['w', 'wc', 'wcaps', 'wsub'])
  assert.equal(byId(r).w.reasons[0], 'keyword:cat')
  assert.equal(byId(r).wcaps.reasons[0], 'keyword:Blanche')

  r = run(entries, { currentInput: 'Blanchet arrives' })
  assert.equal(skipMap(r).wcaps.reason, 'no_match')
  assert.deepEqual(activeIds(r), [])
})

test('activate：主关键词 OR、selective=false 忽略次级、自有字段默认开启次级', () => {
  const entries = [
    { id: 'eOr', keys: ['甲', '乙', '丙'], content: '多主键' },
    { id: 'eFalse', keys: ['甲'], secondaryKeys: ['丁'], selective: false, content: '显式关闭次级' },
    { id: 'eEmpty', keys: ['甲'], selective: true, secondaryKeys: [], content: '空次级' },
    { id: 'eOwn', keys: ['甲'], secondaryKeys: ['丁'], content: '自有默认开启' },
  ]
  assert.equal(normalizeWorldbook(entries).entries.find(e => e.id === 'eOwn').selective, true)

  let r = run(entries, { currentInput: '乙出现了' })
  assert.deepEqual(activeIds(r), ['eOr'])
  assert.deepEqual(r.active[0].reasons, ['keyword:乙'])
  assert.equal(skipMap(r).eOwn.reason, 'no_match')

  r = run(entries, { currentInput: '甲' })
  assert.deepEqual(activeIds(r), ['eEmpty', 'eFalse', 'eOr'])
  assert.deepEqual(skipMap(r).eOwn, {
    entryId: 'eOwn',
    reason: 'secondary_no_match',
    round: 0,
    logic: 'AND_ANY',
  })
  const m1 = byId(r)
  assert.deepEqual(m1.eOr.reasons, ['keyword:甲'])
  assert.deepEqual(m1.eFalse.reasons, ['keyword:甲'])
  assert.deepEqual(m1.eEmpty.reasons, ['keyword:甲'])
  assert.equal(m1.eFalse.reasons.some(x => x.startsWith('secondary')), false)

  r = run(entries, { currentInput: '甲 丁' })
  assert.deepEqual(activeIds(r), ['eEmpty', 'eFalse', 'eOr', 'eOwn'])
  assert.deepEqual(byId(r).eOwn.reasons, ['keyword:甲', 'secondary:丁', 'secondaryLogic:AND_ANY'])
})

test('selectiveLogic AND_ANY（0）：任一次级命中才通过', () => {
  const entries = [
    { id: 'e', keys: ['甲'], secondaryKeys: ['乙', '丙'], selective: true, selectiveLogic: 'AND_ANY', content: '设定' },
  ]
  let r = run(entries, { currentInput: '甲' })
  assert.deepEqual(r.active, [])
  assert.deepEqual(r.skipped, [{ entryId: 'e', reason: 'secondary_no_match', round: 0, logic: 'AND_ANY' }])

  r = run(entries, { currentInput: '甲 丙' })
  assert.deepEqual(r.active[0].reasons, ['keyword:甲', 'secondary:丙', 'secondaryLogic:AND_ANY'])

  r = run(entries, { currentInput: '甲 乙 丙' })
  assert.deepEqual(r.active[0].reasons, ['keyword:甲', 'secondary:乙', 'secondary:丙', 'secondaryLogic:AND_ANY'])
})

test('selectiveLogic AND_ALL（3）：全部次级命中才通过', () => {
  const entries = [
    { id: 'e', keys: ['甲'], secondaryKeys: ['乙', '丙'], selective: true, selectiveLogic: 3, content: '设定' },
  ]
  let r = run(entries, { currentInput: '甲 丙' })
  assert.deepEqual(r.active, [])
  assert.deepEqual(r.skipped, [{ entryId: 'e', reason: 'secondary_no_match', round: 0, logic: 'AND_ALL' }])

  r = run(entries, { currentInput: '甲 乙 丙' })
  assert.deepEqual(r.active[0].reasons, ['keyword:甲', 'secondary:乙', 'secondary:丙', 'secondaryLogic:AND_ALL'])

  r = run(entries, { currentInput: '甲' })
  assert.equal(skipMap(r).e.reason, 'secondary_no_match')
})

test('selectiveLogic NOT_ANY（2）：一个次级都不命中才通过', () => {
  const entries = [
    { id: 'e', keys: ['甲'], secondaryKeys: ['乙', '丙'], selective: true, selectiveLogic: 2, content: '设定' },
  ]
  let r = run(entries, { currentInput: '甲' })
  assert.deepEqual(r.active[0].reasons, ['keyword:甲', 'secondaryLogic:NOT_ANY'])

  r = run(entries, { currentInput: '甲 丙' })
  assert.deepEqual(r.active, [])
  assert.deepEqual(r.skipped, [{ entryId: 'e', reason: 'secondary_no_match', round: 0, logic: 'NOT_ANY' }])

  r = run(entries, { currentInput: '甲 乙 丙' })
  assert.equal(skipMap(r).e.reason, 'secondary_no_match')
})

test('selectiveLogic NOT_ALL（1）：并非全部次级命中即通过', () => {
  const entries = [
    { id: 'e', keys: ['甲'], secondaryKeys: ['乙', '丙'], selective: true, selectiveLogic: 1, content: '设定' },
  ]
  let r = run(entries, { currentInput: '甲' })
  assert.deepEqual(r.active[0].reasons, ['keyword:甲', 'secondaryLogic:NOT_ALL'])

  r = run(entries, { currentInput: '甲 乙' })
  assert.deepEqual(r.active[0].reasons, ['keyword:甲', 'secondary:乙', 'secondaryLogic:NOT_ALL'])

  r = run(entries, { currentInput: '甲 乙 丙' })
  assert.deepEqual(r.active, [])
  assert.deepEqual(r.skipped, [{ entryId: 'e', reason: 'secondary_no_match', round: 0, logic: 'NOT_ALL' }])
})

/* ────────────────────────── 常驻、禁用、正则 ────────────────────────── */

test('activate：常驻条目无条件激活（不看关键词/预算），禁用与空内容常驻被跳过', () => {
  const entries = [
    { id: 'c', content: '总纲：世界规则', constant: true },
    { id: 'ck', keys: ['不存在'], content: '常驻有键', constant: true },
    { id: 'creg', keys: ['('], content: '常驻坏正则', constant: true, useRegex: true },
    { id: 'off', content: '禁用的常驻', constant: true, enabled: false },
    { id: 'emp', content: '   \n ', constant: true },
  ]
  const r = run(entries, { currentInput: '', budget: 1000 })
  assert.deepEqual(activeIds(r), ['c', 'ck', 'creg'])
  for (const a of r.active) {
    assert.deepEqual(a.reasons, ['constant'])
    assert.equal(a.round, 0)
  }
  assert.deepEqual(skipMap(r), {
    off: { entryId: 'off', reason: 'disabled' },
    emp: { entryId: 'emp', reason: 'empty_content' },
  })
  assert.equal(normalizeWorldbook(entries).entries.find(e => e.id === 'off').enabled, false)
  assert.equal(r.constantTokens, r.usedTokens)
  assert.equal(r.recursiveRounds, 0)
  assertPartition(entries, r)
})

test('activate：禁用、空内容、缺主键的跳过原因与优先级', () => {
  const entries = [
    { id: 'dis', enabled: false, keys: ['甲'], content: '禁用的关键词' },
    { id: 'disEmpty', enabled: false, keys: ['甲'], content: '   ' },
    { id: 'disConst', enabled: false, constant: true, content: '禁用常驻' },
    { id: 'empty', keys: ['甲'], content: ' \n\t ' },
    { id: 'miss', keys: [], content: '缺主键' },
    { id: 'missBlank', keys: ['   '], content: '空白主键' },
    { id: 'missRegex', keys: [], useRegex: true, content: '缺主键且正则标志' },
  ]
  const r = run(entries, { currentInput: '甲' })
  assert.deepEqual(r.active, [])
  assert.deepEqual(r.skipped, [
    { entryId: 'dis', reason: 'disabled' },
    { entryId: 'disEmpty', reason: 'disabled' },
    { entryId: 'disConst', reason: 'disabled' },
    { entryId: 'empty', reason: 'empty_content' },
    { entryId: 'miss', reason: 'missing_keys' },
    { entryId: 'missBlank', reason: 'missing_keys' },
    { entryId: 'missRegex', reason: 'missing_keys' },
  ])
  assert.equal(r.usedTokens, 0)
  assertPartition(entries, r)
})

test('activate：useRegex 正常匹配、显式 flags、默认 i、分隔符与裸模式', () => {
  const entries = [
    { id: 'r1', keys: ['^灯塔.+亮$'], content: '正则一', useRegex: true },
    { id: 'r2', keys: ['/^Dragon/i'], content: '正则二', useRegex: true },
    { id: 'r3', keys: ['/Magic/'], content: '正则三', useRegex: true },
    { id: 'r4', keys: ['dragon'], content: '正则四', useRegex: true },
    { id: 'r5', keys: ['/^abc$/g'], content: '正则五', useRegex: true },
    { id: 'r6', keys: ['触发'], content: '正则六', useRegex: true, selective: true, secondaryKeys: ['/秘.*密/'] },
    { id: 'r7', keys: ['^灯塔$'], content: '字面量', useRegex: false },
  ]
  let r = run(entries, { currentInput: '灯塔在夜里亮' })
  assert.deepEqual(activeIds(r), ['r1'])
  assert.deepEqual(r.active[0].reasons, ['regex:^灯塔.+亮$'])

  r = run(entries, { currentInput: 'dragon fire' })
  assert.deepEqual(activeIds(r), ['r2', 'r4'])
  assert.deepEqual(r.active[0].reasons, ['regex:/^Dragon/i'])
  assert.deepEqual(r.active[1].reasons, ['regex:dragon'])

  r = run(entries, { currentInput: 'Magic' })
  assert.deepEqual(activeIds(r), ['r3'])

  r = run(entries, { currentInput: 'magic' })
  assert.deepEqual(r.active, [])
  assert.equal(skipMap(r).r3.reason, 'no_match') // /Magic/ 显式无 i，保持大小写敏感

  r = run(entries, { currentInput: 'abc' })
  assert.deepEqual(activeIds(r), ['r5'])
  assert.deepEqual(r.active[0].reasons, ['regex:/^abc$/g'])
  assert.deepEqual(run(entries, { currentInput: 'abc' }), r) // g 被剥除，多次调用一致

  r = run(entries, { currentInput: '触发 秘而不宣的秘密' })
  assert.deepEqual(activeIds(r), ['r6'])
  assert.deepEqual(r.active[0].reasons, ['regex:触发', 'secondaryRegex:/秘.*密/', 'secondaryLogic:AND_ANY'])

  r = run(entries, { currentInput: '^灯塔$' })
  assert.deepEqual(activeIds(r), ['r7'])
  assert.deepEqual(r.active[0].reasons, ['keyword:^灯塔$'])
})

test('activate：非法正则不抛出，整条 skipped invalid_regex；未启用的次级非法正则被忽略', () => {
  const entries = [
    { id: 'bad', keys: ['('], content: '坏一', useRegex: true },
    { id: 'mixed', keys: ['灯塔', '('], content: '好坏混合', useRegex: true },
    {
      id: 'badSec',
      keys: ['灯塔'],
      content: '坏次级',
      useRegex: true,
      selective: true,
      secondaryKeys: ['[a-'],
    },
    {
      id: 'ignoredSec',
      keys: ['灯塔'],
      content: '忽略坏次级',
      useRegex: true,
      selective: false,
      secondaryKeys: ['[a-'],
    },
    { id: 'badFlag', keys: ['/foo/z'], content: '坏标志', useRegex: true },
    { id: 'ok', keys: ['灯塔'], content: '正常条目', useRegex: true },
  ]
  let r
  assert.doesNotThrow(() => {
    r = run(entries, { currentInput: '灯塔', budget: 100 })
  })
  assert.deepEqual(activeIds(r), ['ignoredSec', 'ok'])
  assert.deepEqual(r.active[0].reasons, ['regex:灯塔'])

  const sk = skipMap(r)
  assert.equal(sk.bad.reason, 'invalid_regex')
  assert.equal(sk.bad.key, '(')
  assert.equal(sk.bad.field, 'keys')
  assert.equal(typeof sk.bad.message, 'string')
  assert.ok(sk.bad.message.length > 0)

  assert.equal(sk.mixed.reason, 'invalid_regex')
  assert.equal(sk.mixed.key, '(')
  assert.equal(sk.mixed.field, 'keys')

  assert.equal(sk.badSec.reason, 'invalid_regex')
  assert.equal(sk.badSec.key, '[a-')
  assert.equal(sk.badSec.field, 'secondaryKeys')

  assert.equal(sk.badFlag.reason, 'invalid_regex')
  assert.equal(sk.badFlag.key, '/foo/z')
  assert.equal(sk.badFlag.field, 'keys')

  assert.equal(sk.ok, undefined)
  assert.equal(sk.ignoredSec, undefined)
  assertPartition(entries, r)
})

/* ────────────────────────── 预算与排序 ────────────────────────── */

test('预算：budget=0 时仍保留常驻；关键词条目 budget_exceeded；exactly-fit', () => {
  const entries = [
    { id: 'c', constant: true, content: '总纲' },
    { id: 'k', keys: ['甲'], content: '甲条目' },
  ]
  let r = run(entries, { currentInput: '甲', budget: 0 })
  assert.deepEqual(activeIds(r), ['c'])
  assert.equal(r.active[0].tokenCount, 2)
  assert.equal(r.usedTokens, 2)
  assert.equal(r.budget, 0)
  assert.equal(r.constantTokens, 2)
  assert.equal(r.overBudget, true)
  assert.deepEqual(r.skipped, [{ entryId: 'k', reason: 'budget_exceeded', tokenCount: 3, remainingBudget: 0, round: 0 }])
  assertPartition(entries, r)

  r = run(entries, { currentInput: '甲', budget: 5 })
  assert.deepEqual(activeIds(r), ['c', 'k'])
  assert.deepEqual(r.active.map(a => a.tokenCount), [2, 3])
  assert.equal(r.usedTokens, 5)
  assert.equal(r.budget, 5)
  assert.equal(r.constantTokens, 2)
  assert.equal(r.overBudget, false)
  assert.deepEqual(r.active[1].reasons, ['keyword:甲'])
  assert.equal(r.active[1].round, 0)
  assert.deepEqual(r.skipped, [])

  r = run(entries, { currentInput: '甲', budget: 4 })
  assert.deepEqual(activeIds(r), ['c'])
  assert.deepEqual(r.skipped, [{ entryId: 'k', reason: 'budget_exceeded', tokenCount: 3, remainingBudget: 2, round: 0 }])
  assert.equal(r.usedTokens, 2)
  assert.equal(r.overBudget, false)

  r = run(entries, { currentInput: '甲', budget: Infinity })
  assert.deepEqual(activeIds(r), ['c', 'k'])
  assert.equal(r.budget, Infinity)
  assert.equal(r.usedTokens, 5)
  assert.equal(r.overBudget, false)
  assert.deepEqual(r.skipped, [])

  r = run(entries, { currentInput: '甲', budget: -3 })
  assert.equal(r.budget, 0)
  assert.deepEqual(activeIds(r), ['c'])
  assert.equal(r.overBudget, true)
  assert.equal(skipMap(r).k.reason, 'budget_exceeded')
})

test('预算：高权重关键词不能挤掉常驻；常驻本身超预算时完整保留不截断', () => {
  const est = makeEstimator({ 总纲: 2, 大条目: 5 })
  const entries = [
    { id: 'c', constant: true, content: '总纲' },
    { id: 'hi', keys: ['甲'], content: '大条目', weight: 999, order: 999 },
  ]
  let r = run(entries, { currentInput: '甲', budget: 5, estimateTokens: est })
  assert.deepEqual(activeIds(r), ['c'])
  assert.equal(r.active[0].content, '总纲')
  assert.equal(r.active[0].tokenCount, 2)
  assert.equal(r.usedTokens, 2)
  assert.equal(r.overBudget, false)
  assert.equal(r.constantTokens, 2)
  assert.deepEqual(r.skipped, [{ entryId: 'hi', reason: 'budget_exceeded', tokenCount: 5, remainingBudget: 3, round: 0 }])
  assert.deepEqual(est.calls, ['总纲', '大条目'])

  const entries2 = [
    { id: 'c1', constant: true, content: '总纲' },
    { id: 'c2', constant: true, content: '核心规则' },
  ]
  r = run(entries2, { currentInput: '', budget: 1 })
  assert.deepEqual(activeIds(r), ['c1', 'c2'])
  assert.deepEqual(r.active.map(a => a.content), ['总纲', '核心规则'])
  assert.deepEqual(r.active.map(a => a.tokenCount), [2, 4])
  assert.equal(r.usedTokens, 6)
  assert.equal(r.constantTokens, 6)
  assert.equal(r.overBudget, true)
  assert.deepEqual(r.skipped, [])
  assertPartition(entries2, r)
})

test('预算：贪心跳过放不下的大条目、继续纳入后续小条目，内容不截断', () => {
  const est = makeEstimator({ H: 6, M: 5, L: 4 })
  const entries = [
    { id: 'h', keys: ['触发'], content: 'H', weight: 10 },
    { id: 'm', keys: ['触发'], content: 'M', weight: 5 },
    { id: 'l', keys: ['触发'], content: 'L', weight: 1 },
  ]
  const r = run(entries, { currentInput: '触发', budget: 10, estimateTokens: est })
  assert.deepEqual(activeIds(r), ['h', 'l'])
  assert.deepEqual(r.active.map(a => a.content), ['H', 'L'])
  assert.deepEqual(r.active.map(a => a.tokenCount), [6, 4])
  assert.deepEqual(r.skipped, [{ entryId: 'm', reason: 'budget_exceeded', tokenCount: 5, remainingBudget: 4, round: 0 }])
  assert.equal(r.usedTokens, 10)
  assert.equal(r.overBudget, false)
  assert.equal(r.constantTokens, 0)
  assert.equal(r.recursiveRounds, 0)
  assert.deepEqual(est.calls, ['H', 'M', 'L'])
  assertPartition(entries, r)
})

test('预算优先级：weight 降序 -> order 降序 -> id 升序', () => {
  const est = makeEstimator({ A: 6, B: 6, C: 6, D: 6 })
  const entries = [
    { id: 'a', keys: ['触发'], content: 'A', weight: 10, order: 500 },
    { id: 'b', keys: ['触发'], content: 'B', weight: 10, order: 500 },
    { id: 'c', keys: ['触发'], content: 'C', weight: 10, order: 400 },
    { id: 'd', keys: ['触发'], content: 'D', weight: 5, order: 999 },
  ]
  const r = run(entries, { currentInput: '触发', budget: 6, estimateTokens: est })
  assert.deepEqual(activeIds(r), ['a'])
  assert.deepEqual(r.active[0].reasons, ['keyword:触发'])
  assert.deepEqual(r.skipped, [
    { entryId: 'b', reason: 'budget_exceeded', tokenCount: 6, remainingBudget: 0, round: 0 },
    { entryId: 'c', reason: 'budget_exceeded', tokenCount: 6, remainingBudget: 0, round: 0 },
    { entryId: 'd', reason: 'budget_exceeded', tokenCount: 6, remainingBudget: 0, round: 0 },
  ])
  assert.equal(r.usedTokens, 6)
  assert.equal(r.overBudget, false)
  assertPartition(entries, r)
})

test('预算：直接命中整体优先于递归命中（即使递归条目权重/order 更高）', () => {
  const entries = [
    { id: 'a', keys: ['启动'], content: '触发B', weight: 1, order: 1 },
    { id: 'b', keys: ['触发B'], content: '递归B', weight: 999, order: 999 },
  ]
  const est = makeEstimator({ 触发B: 6, 递归B: 6 })
  let r = run(entries, { currentInput: '启动', budget: 10, estimateTokens: est })
  assert.deepEqual(activeIds(r), ['a'])
  assert.equal(r.active[0].round, 0)
  assert.deepEqual(r.skipped, [{ entryId: 'b', reason: 'budget_exceeded', tokenCount: 6, remainingBudget: 4, round: 1 }])
  assert.equal(r.recursiveRounds, 1)
  assert.equal(r.usedTokens, 6)
  assert.equal(r.overBudget, false)
  assert.deepEqual(est.calls, ['触发B', '递归B'])
  assertPartition(entries, r)

  const est2 = makeEstimator({ 触发B: 6, 递归B: 6 })
  r = run(entries, { currentInput: '启动', budget: 12, maxRecursion: 1, estimateTokens: est2 })
  assert.deepEqual(activeIds(r), ['a', 'b'])
  const m = byId(r)
  assert.equal(m.a.round, 0)
  assert.equal(m.b.round, 1)
  assert.deepEqual(m.b.reasons, ['keyword:触发B', 'recursion:a'])
  assert.equal(r.usedTokens, 12)
  assert.equal(r.budget, 12)
  assert.equal(r.overBudget, false)
  assert.equal(r.recursiveRounds, 1)
  assert.deepEqual(r.skipped, [])
})

test('预算：递归候选同样按 weight/order/id 贪心', () => {
  const est = makeEstimator({ '种子 beta gamma': 4, 伽马内容: 6, 贝塔内容: 6 })
  const entries = [
    { id: 'a', keys: ['起点'], content: '种子 beta gamma', order: 10 },
    { id: 'b', keys: ['beta'], content: '贝塔内容', order: 20, weight: 1 },
    { id: 'c', keys: ['gamma'], content: '伽马内容', order: 30, weight: 9 },
  ]
  const r = run(entries, { currentInput: '起点', budget: 10, estimateTokens: est })
  assert.deepEqual(activeIds(r), ['a', 'c'])
  const m = byId(r)
  assert.equal(m.a.round, 0)
  assert.equal(m.c.round, 1)
  assert.deepEqual(m.c.reasons, ['keyword:gamma', 'recursion:a'])
  assert.deepEqual(r.skipped, [{ entryId: 'b', reason: 'budget_exceeded', tokenCount: 6, remainingBudget: 0, round: 1 }])
  assert.equal(r.usedTokens, 10)
  assert.equal(r.recursiveRounds, 1)
  assert.deepEqual(est.calls, ['种子 beta gamma', '伽马内容', '贝塔内容'])
  assertPartition(entries, r)
})

test('active 最终顺序：position 桶 -> order 升序 -> id 升序；at_depth 按 depth 降序；weight 不影响排序', () => {
  const entries = [
    { id: 'd2', constant: true, content: '设定d2', position: 'at_depth', depth: 2, order: 100, weight: 999 },
    { id: 'b2', constant: true, content: '设定b2', position: 'before_char', order: 20 },
    { id: 'a2', constant: true, content: '设定a2', position: 'after_char', order: 5 },
    { id: 'd4', constant: true, content: '设定d4', position: 'at_depth', depth: 4, order: 50 },
    { id: 'b1', constant: true, content: '设定b1', position: 'before_char', order: 10 },
    { id: 'a0', constant: true, content: '设定a0', position: 'after_char', order: 1 },
    { id: 'd1', constant: true, content: '设定d1', position: 'at_depth', depth: 1, order: 100, weight: 500, role: 'user' },
    { id: 'b3', constant: true, content: '设定b3', position: 'before_char', order: 20 },
    { id: 'a1', constant: true, content: '设定a1', position: 'after_char', order: 1 },
    { id: 'd4b', constant: true, content: '设定d4b', position: 'at_depth', depth: 4, order: 10, role: 'assistant', weight: 1 },
    { id: 'd4c', constant: true, content: '设定d4c', position: 'at_depth', depth: 4, order: 10, role: 'user' },
  ]
  const r = run(entries, { budget: 1000 })
  assert.deepEqual(activeIds(r), ['b1', 'b2', 'b3', 'a0', 'a1', 'a2', 'd4b', 'd4c', 'd4', 'd2', 'd1'])
  const m = byId(r)
  assert.equal(m.d4b.position, 'at_depth')
  assert.equal(m.d4b.depth, 4)
  assert.equal(m.d4b.role, 'assistant')
  assert.equal(m.d4b.weight, 1)
  assert.equal(m.d2.depth, 2)
  assert.equal(m.d2.weight, 999)
  assert.equal(m.d1.role, 'user')
  assert.equal(m.a2.position, 'after_char')
  assert.equal(m.a2.order, 5)
  assert.equal(m.b1.position, 'before_char')
  assert.equal(r.usedTokens, r.active.reduce((s, a) => s + a.tokenCount, 0))
  assert.equal(r.recursiveRounds, 0)
  assertPartition(entries, r)
})

/* ────────────────────────── 递归 ────────────────────────── */

const chain = [
  { id: 'a', keys: ['起点'], content: 'A 提到 beta', order: 10 },
  { id: 'b', keys: ['beta'], content: 'B 提到 gamma', order: 20 },
  { id: 'c', keys: ['gamma'], content: 'C 到此为止', order: 30 },
  { id: 'd', keys: ['无人提及'], content: 'D 无关', order: 40 },
]

test('递归：A→B→C 逐轮触发并标注 recursion 来源、轮次与来源顺序', () => {
  const r = run(chain, { currentInput: '起点', maxRecursion: 3 })
  assert.deepEqual(activeIds(r), ['a', 'b', 'c'])
  const m = byId(r)
  assert.equal(m.a.round, 0)
  assert.deepEqual(m.a.reasons, ['keyword:起点'])
  assert.equal(m.b.round, 1)
  assert.deepEqual(m.b.reasons, ['keyword:beta', 'recursion:a'])
  assert.equal(m.c.round, 2)
  assert.deepEqual(m.c.reasons, ['keyword:gamma', 'recursion:b'])
  assert.deepEqual(r.skipped, [{ entryId: 'd', reason: 'no_match' }])
  assert.equal(r.recursiveRounds, 3)
  assert.equal(r.usedTokens, r.active.reduce((s, a) => s + a.tokenCount, 0))
  assert.equal(r.overBudget, false)
  assertPartition(chain, r)
})

test('递归：maxRecursion=1 阻止更深链条并只对会命中者标 recursion_limit', () => {
  const r = run(chain, { currentInput: '起点', maxRecursion: 1 })
  assert.deepEqual(activeIds(r), ['a', 'b'])
  const m = byId(r)
  assert.equal(m.b.round, 1)
  assert.deepEqual(m.b.reasons, ['keyword:beta', 'recursion:a'])
  assert.equal(r.recursiveRounds, 1)
  assert.deepEqual(r.skipped, [
    { entryId: 'c', reason: 'recursion_limit', maxRecursion: 1, wouldActivateRound: 2 },
    { entryId: 'd', reason: 'no_match' },
  ])
  assertPartition(chain, r)
})

test('递归：maxRecursion=0 不递归、不前瞻，后续条目为 no_match', () => {
  const r = run(chain, { currentInput: '起点', maxRecursion: 0 })
  assert.deepEqual(activeIds(r), ['a'])
  assert.equal(r.recursiveRounds, 0)
  assert.deepEqual(r.skipped, [
    { entryId: 'b', reason: 'no_match' },
    { entryId: 'c', reason: 'no_match' },
    { entryId: 'd', reason: 'no_match' },
  ])
  assertPartition(chain, r)
})

test('递归：环路不会无限扩展，已激活条目不会重复', () => {
  const entries = [
    { id: 'a', keys: ['开始', 'alpha'], content: 'A 里有 beta', order: 10 },
    { id: 'b', keys: ['beta', 'alpha'], content: 'B 里有 alpha', order: 20 },
    { id: 'c', keys: ['不会出现'], content: 'C 旁观', order: 30 },
  ]
  const r = run(entries, { currentInput: '开始', maxRecursion: 9 })
  assert.deepEqual(activeIds(r), ['a', 'b'])
  assert.equal(r.active.length, 2)
  assert.equal(new Set(activeIds(r)).size, 2)
  const m = byId(r)
  assert.equal(m.a.round, 0)
  assert.equal(m.b.round, 1)
  assert.deepEqual(m.b.reasons, ['keyword:beta', 'recursion:a'])
  assert.equal(r.recursiveRounds, 2) // 第 2 轮仍扫描 B 的 alpha，但 A/B 已激活不再入选
  assert.deepEqual(r.skipped, [{ entryId: 'c', reason: 'no_match' }])
})

test('递归：preventRecursion 阻断自身内容继续触发，但自身可被递归激活', () => {
  const entries = [
    { id: 'a', keys: ['起点'], content: 'A 提到 beta', order: 10 },
    { id: 'b', keys: ['beta'], content: 'B 提到 gamma', order: 20, preventRecursion: true },
    { id: 'c', keys: ['gamma'], content: 'C 不应出场', order: 30 },
  ]
  const r = run(entries, { currentInput: '起点', maxRecursion: 5 })
  assert.deepEqual(activeIds(r), ['a', 'b'])
  assert.equal(byId(r).b.round, 1)
  assert.equal(r.recursiveRounds, 1)
  assert.deepEqual(r.skipped, [{ entryId: 'c', reason: 'no_match' }])
  assertPartition(entries, r)
})

test('递归：excludeRecursion 禁止被递归激活，但直扫命中仍可正常激活', () => {
  const entries = [
    { id: 'a', keys: ['起点'], content: 'A 提到 beta', order: 10 },
    { id: 'b', keys: ['beta'], content: 'B 内容', order: 20, excludeRecursion: true },
  ]
  let r = run(entries, { currentInput: '起点', maxRecursion: 5 })
  assert.deepEqual(activeIds(r), ['a'])
  assert.equal(r.recursiveRounds, 1)
  assert.deepEqual(r.skipped, [{ entryId: 'b', reason: 'exclude_recursion', round: 1 }])
  assertPartition(entries, r)

  r = run(entries, { currentInput: '起点 beta', maxRecursion: 5 })
  assert.deepEqual(activeIds(r), ['a', 'b'])
  assert.equal(byId(r).b.round, 0)
  assert.deepEqual(byId(r).b.reasons, ['keyword:beta'])
  assert.equal(r.recursiveRounds, 0)
  assert.deepEqual(r.skipped, [])
})

test('递归：常驻条目的内容可触发关键词条目；常驻设 preventRecursion 后不触发', () => {
  const base = { id: 'c', constant: true, content: '常驻里埋着 beta 线索' }
  let r = run([base, { id: 'b', keys: ['beta'], content: 'B 被常驻触发' }], { currentInput: '' })
  const m = byId(r)
  assert.equal(m.c.round, 0)
  assert.deepEqual(m.c.reasons, ['constant'])
  assert.equal(m.b.round, 1)
  assert.deepEqual(m.b.reasons, ['keyword:beta', 'recursion:c'])
  assert.equal(r.recursiveRounds, 1)

  r = run(
    [{ ...base, preventRecursion: true }, { id: 'b', keys: ['beta'], content: 'B 不应被触发' }],
    { currentInput: '' }
  )
  assert.deepEqual(activeIds(r), ['c'])
  assert.equal(r.recursiveRounds, 0)
  assert.deepEqual(r.skipped, [{ entryId: 'b', reason: 'no_match' }])
})

test('递归：delayUntilRecursion 仅从指定递归轮起可激活，直扫跳过', () => {
  const entries = [
    { id: 'a', keys: ['开场'], content: '第一轮文本：小镇', order: 10 },
    { id: 'c', keys: ['小镇'], content: '第二轮文本：又提到小镇', order: 20 },
    { id: 'b', keys: ['小镇'], content: 'B 延迟到第二轮', order: 30, delayUntilRecursion: 2 },
  ]
  let r = run(entries, { currentInput: '开场' })
  assert.deepEqual(activeIds(r), ['a', 'c', 'b'])
  const m = byId(r)
  assert.equal(m.a.round, 0)
  assert.equal(m.c.round, 1)
  assert.deepEqual(m.c.reasons, ['keyword:小镇', 'recursion:a'])
  assert.equal(m.b.round, 2)
  assert.deepEqual(m.b.reasons, ['keyword:小镇', 'recursion:c'])
  assert.equal(r.recursiveRounds, 2)
  assert.deepEqual(r.skipped, [])

  r = run(entries, { currentInput: '开场', maxRecursion: 1 })
  assert.deepEqual(activeIds(r), ['a', 'c'])
  assert.equal(r.recursiveRounds, 1)
  assert.deepEqual(r.skipped, [
    { entryId: 'b', reason: 'recursion_limit', maxRecursion: 1, wouldActivateRound: 2, requiredDelay: 2 },
  ])

  r = run(entries, { currentInput: '开场', maxRecursion: 0 })
  assert.deepEqual(activeIds(r), ['a'])
  assert.equal(r.recursiveRounds, 0)
  assert.deepEqual(skipMap(r), {
    b: { entryId: 'b', reason: 'delay_until_recursion', requiredDelay: 2, maxRecursion: 0 },
    c: { entryId: 'c', reason: 'no_match' },
  })
})

test('递归：delayUntilRecursion=true 规范为 1，第 1 轮递归即可激活', () => {
  const entries = [
    { id: 'a', keys: ['起点'], content: '提到 beta', order: 10 },
    { id: 'b', keys: ['beta'], content: 'B 内容', order: 20, delayUntilRecursion: true },
  ]
  assert.equal(normalizeWorldbook(entries).entries[1].delayUntilRecursion, 1)

  let r = run(entries, { currentInput: '起点 beta', maxRecursion: 0 })
  assert.deepEqual(activeIds(r), ['a'])
  assert.deepEqual(r.skipped, [{ entryId: 'b', reason: 'delay_until_recursion', requiredDelay: 1, maxRecursion: 0 }])

  r = run(entries, { currentInput: '起点', maxRecursion: 1 })
  assert.deepEqual(activeIds(r), ['a', 'b'])
  assert.equal(byId(r).b.round, 1)
  assert.deepEqual(byId(r).b.reasons, ['keyword:beta', 'recursion:a'])
  assert.equal(r.recursiveRounds, 1)
})

test('递归：input.excludeRecursion / preventRecursion 全局开关', () => {
  const entries = [
    { id: 'a', keys: ['起点'], content: '提到 beta', order: 10 },
    { id: 'b', keys: ['beta'], content: 'B 内容', order: 20 },
  ]
  let r = run(entries, { currentInput: '起点', excludeRecursion: true })
  assert.deepEqual(activeIds(r), ['a'])
  assert.equal(r.recursiveRounds, 0)
  assert.deepEqual(r.skipped, [{ entryId: 'b', reason: 'no_match' }])

  r = run(entries, { currentInput: '起点', preventRecursion: true })
  assert.deepEqual(activeIds(r), ['a'])
  assert.equal(r.recursiveRounds, 0)
  assert.deepEqual(r.skipped, [{ entryId: 'b', reason: 'no_match' }])
})

/* ────────────────────────── 扫描窗口与 token 估算 ────────────────────────── */

test('扫描窗口：currentInput 占一个名额且总被扫描；scanDepth 也限制历史消息', () => {
  const entries = [{ id: 'e', keys: ['关键'], content: '设定' }]
  let r = run(entries, { messages: ['旧的关键记录', '最近无关'], currentInput: '关键提问', scanDepth: 2 })
  assert.deepEqual(activeIds(r), ['e']) // 最近 1 条历史 + currentInput

  r = run(entries, { messages: ['旧的关键记录', '最近无关'], currentInput: '完全无关', scanDepth: 1 })
  assert.deepEqual(r.active, []) // 只扫 currentInput（不含"关键"）
  assert.deepEqual(r.skipped, [{ entryId: 'e', reason: 'no_match' }])
})

test('扫描窗口：scanDepth 边界（currentInput 占名额、空输入、scanDepth=0、默认 4、role 忽略）', () => {
  const entries = [{ id: 'e', keys: ['关键'], content: '设定' }]
  let r = run(entries, { messages: ['旧的关键记录', '最近无关'], currentInput: '完全无关', scanDepth: 1 })
  assert.deepEqual(r.active, []) // 只扫 currentInput

  r = run(entries, { messages: ['旧的关键记录'], currentInput: '', scanDepth: 1 })
  assert.deepEqual(activeIds(r), ['e']) // 空 currentInput 不占名额

  r = run(entries, { messages: ['旧的关键记录'], currentInput: '关键提问', scanDepth: 0 })
  assert.deepEqual(activeIds(r), ['e']) // scanDepth=0 仍扫描 currentInput

  r = run(entries, { messages: ['旧的关键记录'], currentInput: '', scanDepth: 0 })
  assert.deepEqual(r.active, [])

  r = run(entries, { messages: [{ role: 'system', content: '关键设定' }], currentInput: '', scanDepth: 1 })
  assert.deepEqual(activeIds(r), ['e']) // 只扫 content，role 不参与匹配

  r = run(entries, { messages: ['关键0', '无关1', '无关2', '无关3', '无关4'], currentInput: '' })
  assert.deepEqual(r.active, []) // 默认 scanDepth=4：最旧的"关键0"不在窗口

  r = run(entries, { messages: ['关键0', '无关1', '无关2', '无关3'], currentInput: '' })
  assert.deepEqual(activeIds(r), ['e'])

  r = run(entries, { messages: ['关键0', '无关1', '无关2', '无关3', '无关4'], currentInput: '' , scanDepth: 5 })
  assert.deepEqual(activeIds(r), ['e'])
})

test('扫描窗口：条目级 scanDepth / extensions.scan_depth 覆盖全局', () => {
  const entries = [
    { id: 'e1', keys: ['alpha'], content: '条目一', scanDepth: 3 },
    { id: 'e2', keys: ['alpha'], content: '条目二' },
    { id: 'e3', keys: ['beta'], content: '条目三', extensions: { scan_depth: 2 } },
  ]
  const norm = normalizeWorldbook(entries)
  assert.equal(norm.entries[0].scanDepth, 3)
  assert.equal(norm.entries[1].scanDepth, null)
  assert.equal(norm.entries[2].scanDepth, 2)

  const r = run(entries, { messages: ['alpha', 'beta'], currentInput: 'gamma', scanDepth: 1 })
  assert.deepEqual(activeIds(r), ['e1', 'e3'])
  assert.deepEqual(r.skipped, [{ entryId: 'e2', reason: 'no_match' }])
})

test('estimateTokens：默认确定性中英混合估算', () => {
  assert.equal(estimateTokens(''), 0)
  assert.equal(estimateTokens('灯塔'), 2)
  assert.equal(estimateTokens('abcd'), 1)
  assert.equal(estimateTokens('abcde'), 2)
  assert.equal(estimateTokens('灯塔abcde'), 4)
  assert.equal(estimateTokens('，。'), 2)
  assert.equal(estimateTokens('a b'), 1)
  assert.equal(estimateTokens(undefined), 0)
  assert.equal(estimateTokens('灯塔'), estimateTokens('灯塔'))
})

test('estimateTokens 依赖注入：只对已保留/参与预算竞争的条目调用一次，tokenCount=ceil', () => {
  const est = makeEstimator({ 常驻: 20, 命中: 20 })
  const entries = [
    { id: 'c', constant: true, content: '常驻' },
    { id: 'k', keys: ['甲'], content: '命中' },
    { id: 'n', keys: ['乙'], content: '未命中' },
    { id: 'd', keys: ['甲'], content: '禁用', enabled: false },
    { id: 'm', keys: [], content: '缺键' },
    { id: 'e', keys: ['甲'], content: '   ' },
  ]
  const r = run(entries, { currentInput: '甲', estimateTokens: est })
  assert.deepEqual(activeIds(r), ['c', 'k'])
  assert.deepEqual(r.active.map(a => a.tokenCount), [20, 20])
  assert.equal(r.usedTokens, 40)
  assert.equal(r.constantTokens, 20)
  assert.deepEqual(est.calls, ['常驻', '命中'])
  assert.deepEqual(r.skipped.map(s => [s.entryId, s.reason]), [
    ['n', 'no_match'],
    ['d', 'disabled'],
    ['m', 'missing_keys'],
    ['e', 'empty_content'],
  ])
})

test('estimateTokens 注入异常返回值时回退默认估算，0 合法', () => {
  const est = text => {
    if (text === '负') return -5
    if (text === '非数') return NaN
    if (text === '小数') return 2.3
    if (text === '零') return 0
    return 999
  }
  const entries = [
    { id: 'neg', constant: true, content: '负' },
    { id: 'nan', constant: true, content: '非数' },
    { id: 'frac', constant: true, content: '小数' },
    { id: 'zero', constant: true, content: '零' },
  ]
  const r = run(entries, { estimateTokens: est, budget: 0 })
  const m = byId(r)
  assert.equal(m.neg.tokenCount, 1) // 回退默认：单汉字 1
  assert.equal(m.nan.tokenCount, 2) // 回退默认：两汉字 2
  assert.equal(m.frac.tokenCount, 3) // ceil(2.3)
  assert.equal(m.zero.tokenCount, 0)
  assert.equal(r.usedTokens, 6)
  assert.equal(r.constantTokens, 6)
  assert.equal(r.overBudget, true)
  assert.deepEqual(r.skipped, [])
})

/* ────────────────────────── 开关、确定性、夹具 ────────────────────────── */

test('activate：世界书级 enabled=false 全部 skipped book_disabled，不调用估算器', () => {
  const est = makeEstimator({ 总纲: 2, 命中: 2 })
  const entries = [
    { id: 'c', constant: true, content: '总纲' },
    { id: 'k', keys: ['甲'], content: '命中' },
  ]
  const r = run(entries, { enabled: false, currentInput: '甲', budget: 0, estimateTokens: est })
  assert.deepEqual(r, {
    active: [],
    skipped: [
      { entryId: 'c', reason: 'book_disabled' },
      { entryId: 'k', reason: 'book_disabled' },
    ],
    usedTokens: 0,
    budget: 0,
    recursiveRounds: 0,
    constantTokens: 0,
    overBudget: false,
  })
  assert.deepEqual(est.calls, [])
})

test('确定性：两次调用深相等、已规范化输入等价、输入不被修改且可冻结', () => {
  const rawBook = {
    name: '确定',
    unknownBook: { a: 1 },
    entries: [
      { id: 'c', content: '常驻内容', constant: true, order: 5 },
      {
        id: 'k1',
        keys: ['触发'],
        content: '命中内容',
        order: 10,
        weight: 50,
        extensions: { custom: { deep: [1, 2] } },
      },
      { id: 'k2', keys: ['命中'], content: '递归内容', order: 20 },
      { id: 'off', keys: ['触发'], content: '禁用', enabled: false },
    ],
  }
  const input = {
    messages: [{ role: 'user', content: '触发' }],
    currentInput: '触发',
    scanDepth: 2,
    maxRecursion: 1,
    budget: 1000,
  }
  deepFreeze(rawBook)
  deepFreeze(input)
  const beforeBook = JSON.stringify(rawBook)
  const beforeInput = JSON.stringify(input)

  const r1 = activateWorldbook(rawBook, input)
  const r2 = activateWorldbook(JSON.parse(beforeBook), JSON.parse(beforeInput))
  assert.deepEqual(r1, r2)
  assert.deepEqual(activeIds(r1), ['c', 'k1', 'k2'])
  assert.deepEqual(r1.active.map(a => a.round), [0, 0, 1])
  assert.deepEqual(r1.active[2].reasons, ['keyword:命中', 'recursion:c', 'recursion:k1'])

  const n1 = normalizeWorldbook(rawBook)
  assert.deepEqual(normalizeWorldbook(n1), n1)
  assert.deepEqual(JSON.parse(JSON.stringify(n1)), n1)

  const frozenNormalized = deepFreeze(JSON.parse(JSON.stringify(n1)))
  assert.deepEqual(activateWorldbook(frozenNormalized, input), r1)

  assert.equal(JSON.stringify(rawBook), beforeBook)
  assert.equal(JSON.stringify(input), beforeInput)
})

test('夹具卡 sample-card.json：内嵌 character_book 规范化并激活（不依赖真实用户卡）', () => {
  const card = JSON.parse(readFileSync(new URL('./fixtures/sample-card.json', import.meta.url), 'utf8'))
  const book = normalizeWorldbook(card.data.character_book)
  const whole = normalizeWorldbook(card)
  assert.deepEqual(whole, book)
  assert.equal(book.entries.length, 2)

  const [first, second] = book.entries
  assert.match(first.id, /^auto-[0-9a-f]{12}$/)
  assert.deepEqual(first.keys, ['灯塔', '塔'])
  assert.deepEqual(first.secondaryKeys, [])
  assert.equal(first.constant, true)
  assert.equal(first.order, 0)
  assert.equal(first.enabled, true)
  assert.equal(first.position, 'before_char')
  assert.equal(first.depth, 4)
  assert.equal(first.role, 'system')
  assert.equal(first.comment, '灯塔')
  assert.match(second.id, /^auto-[0-9a-f]{12}$/)
  assert.notEqual(first.id, second.id)
  assert.deepEqual(second.keys, ['小镇', '镇子'])
  assert.equal(second.constant, false)
  assert.equal(second.order, 10)
  assert.equal(second.comment, '小镇')
  assert.deepEqual(normalizeWorldbook(book), book)

  const r = activateWorldbook(card.data.character_book, { currentInput: '今晚的小镇很安静' })
  assert.equal(r.active.length, 2)
  assert.equal(r.active[0].entryId, first.id)
  assert.equal(r.active[0].content, first.content)
  assert.deepEqual(r.active[0].reasons, ['constant'])
  assert.equal(r.active[0].round, 0)
  assert.equal(r.active[0].order, 0)
  assert.equal(r.active[1].entryId, second.id)
  assert.deepEqual(r.active[1].reasons, ['keyword:小镇'])
  assert.equal(r.active[1].round, 0)
  assert.equal(r.active[1].order, 10)
  assert.equal(r.usedTokens, r.active.reduce((s, a) => s + a.tokenCount, 0))
  assert.equal(r.overBudget, false)
  assert.deepEqual(r.skipped, [])

  const r2 = activateWorldbook(card.data.character_book, { currentInput: '灯塔' })
  assert.equal(r2.active.length, 1)
  assert.equal(r2.active[0].entryId, first.id)
  assert.deepEqual(r2.active[0].reasons, ['constant'])
  assert.deepEqual(r2.skipped, [{ entryId: second.id, reason: 'no_match' }])
})
