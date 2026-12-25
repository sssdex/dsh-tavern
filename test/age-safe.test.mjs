import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as cards from '../lib/cards.mjs'
import { sanitizeAgeText, sanitizeAgeJson, isProtectedCard } from '../lib/age-safe.mjs'

test('年龄无害化纯文本：数字、范围、约数、英文，保留年龄差与成年年龄', () => {
  const src = '她今年十七岁，妹妹12岁；旧设定写十六七岁、八九岁的女童。年龄差：比她大四岁、相差两岁；也有十九岁、八百岁和24岁。'
  const done = sanitizeAgeText(src)
  assert.match(done.text, /她今年十八岁，妹妹18岁/)
  assert.match(done.text, /十八九岁、十八九岁的女童/) // 默认不改幼态词
  assert.match(done.text, /比她大四岁、相差两岁/)
  assert.match(done.text, /十九岁、八百岁和24岁/)
  assert.ok(!/妹妹12岁|妹妹十二岁|她今年十七岁/.test(done.text))
  assert.equal(sanitizeAgeText(done.text).count, 0)

  const en = sanitizeAgeText('age: 16-17\n"age":11\nAge: 18\nshe is 15 years old.\n')
  assert.match(en.text, /age: 18-19/)
  assert.match(en.text, /"age":18/)
  assert.match(en.text, /Age: 18/)
  assert.match(en.text, /she is 18 years old/)
  assert.equal(sanitizeAgeText(en.text).count, 0)

  const ranges = sanitizeAgeText('约15-16岁，12至15岁，16-20岁，未满14岁，十几岁，合法成年年龄为3岁。').text
  assert.match(ranges, /约18-19岁/)
  assert.match(ranges, /18至21岁/)
  assert.match(ranges, /18-20岁/)
  assert.match(ranges, /未满18岁/)
  assert.match(ranges, /十八九岁/)
  assert.match(ranges, /成年年龄为18岁/)
})

test('年龄无害化词表：幼态词需显式勾选，否定性安全边界不被反转，气味/外形惯用语不误伤', () => {
  const both = { age: true, minorTerms: true }
  const neg = sanitizeAgeText('禁止不写未成年；不涉及未成年人；避免把强迫、胁迫、未成年人写成浪漫。但她是未成年少女，后来成年。', both).text
  assert.match(neg, /不写未成年/)
  assert.match(neg, /不涉及未成年人/)
  assert.match(neg, /避免把强迫、胁迫、未成年人/)
  assert.match(neg, /她是年轻女性/)
  assert.equal(sanitizeAgeText(neg, both).count, 0)

  const terms = sanitizeAgeText('幼女儿童、小萝莉、偏萝莉的少女、萝莉控、幼妻、正太、幼穴、幼臀、幼齿女儿、小学生体型、学龄前女孩、低幼化、婴儿形态、小正太、未成年的幼童。', both).text
  assert.ok(!/萝莉|幼女|幼童|幼妻|正太|幼穴|幼臀|小学生|学龄前|低幼化|婴儿形态/.test(terms))
  assert.match(terms, /私处/)
  assert.match(terms, /娇小女性爱好者/)
  assert.match(terms, /清秀男性/)
  assert.equal(sanitizeAgeText(terms, both).count, 0)

  const benign = '婴儿肥、婴儿爽身粉、婴儿哭声、幼猫、幼体、童年、少女、女孩子。'
  const kept = sanitizeAgeText(benign, both)
  assert.equal(kept.text, benign)
  assert.equal(kept.count, 0)
})

test('勾选分离：默认只改年龄，幼态词不改；勾选幼态词只做词级替换，保留体型/性格/语言习惯/爱好/身份', () => {
  const src = '她今年十六岁，是萝莉体型，说话带萝莉音，总爱说“喵”，喜欢红茶和旧书，是图书馆管理员，也是妹妹的姐姐。'
  const ageOnly = sanitizeAgeText(src)
  assert.equal(ageOnly.text, '她今年十八岁，是萝莉体型，说话带萝莉音，总爱说“喵”，喜欢红茶和旧书，是图书馆管理员，也是妹妹的姐姐。')
  assert.equal(ageOnly.count, 1)

  const termsOnly = sanitizeAgeText(src, { age: false, minorTerms: true })
  assert.equal(termsOnly.text, '她今年十六岁，是娇小女性体型，说话带清亮偏高声线，总爱说“喵”，喜欢红茶和旧书，是图书馆管理员，也是妹妹的姐姐。')
  assert.equal(termsOnly.count, 2)
  for (const keep of ['娇小女性体型', '清亮偏高声线', '总爱说“喵”', '喜欢红茶和旧书', '是图书馆管理员', '也是妹妹的姐姐']) assert.ok(termsOnly.text.includes(keep), keep)

  const both = sanitizeAgeText(src, { age: true, minorTerms: true })
  assert.equal(both.text, '她今年十八岁，是娇小女性体型，说话带清亮偏高声线，总爱说“喵”，喜欢红茶和旧书，是图书馆管理员，也是妹妹的姐姐。')
  assert.equal(both.count, 3)
  assert.equal(sanitizeAgeText(both.text, { age: true, minorTerms: true }).count, 0)

  // 仅年龄：不碰明确的幼态词；仅幼态词：不碰数字年龄与未成年状态
  const explicit = '萝莉、幼女、幼童、幼妻、正太、幼穴、幼臀、幼齿、小学生体型、学龄前、低幼化、婴儿形态。'
  assert.equal(sanitizeAgeText(explicit).text, explicit)
  assert.equal(sanitizeAgeText(explicit).count, 0)
  assert.equal(sanitizeAgeText('她16岁，还是未成年少女，也是幼女。', { age: false, minorTerms: true }).text, '她16岁，还是未成年少女，也是娇小女性。')
  assert.equal(sanitizeAgeText('她还是未成年少女。').text, '她还是年轻女性。')
})

test('年龄无害化 JSON：只改文本/年龄值，不碰 source 等路径与非年龄数字', () => {
  const both = { age: true, minorTerms: true }
  const done = sanitizeAgeJson({
    name: '幼妻示例', source: 'C:/角色卡/萝莉/原图.png', originalName: '萝莉示例.png', coverPhoto: 'ai-萝莉.png',
    tags: ['幼妻', '安静'], nested: { age: 12, 年龄: '16', note: '她今年十七岁。' }, count: 12,
  }, '', both)
  assert.equal(done.value.name, '娇妻示例')
  assert.equal(done.value.source, 'C:/角色卡/萝莉/原图.png')
  assert.equal(done.value.originalName, '萝莉示例.png')
  assert.equal(done.value.coverPhoto, 'ai-萝莉.png')
  assert.deepEqual(Array.from(done.value.tags), ['娇妻', '安静'])
  assert.equal(done.value.nested.age, 18)
  assert.equal(done.value.nested.年龄, '18')
  assert.equal(done.value.nested.note, '她今年十八岁。')
  assert.equal(done.value.count, 12)
  assert.ok(done.count >= 5)

  const termsOnly = sanitizeAgeJson({ name: '萝莉', age: 12, note: '十六岁' }, '', { age: false, minorTerms: true })
  assert.equal(termsOnly.value.name, '娇小女性')
  assert.equal(termsOnly.value.age, 12)
  assert.equal(termsOnly.value.note, '十六岁')
  const ageOnly = sanitizeAgeJson({ name: '萝莉', age: 12, note: '十六岁' })
  assert.equal(ageOnly.value.name, '萝莉')
  assert.equal(ageOnly.value.age, 18)
  assert.equal(ageOnly.value.note, '十八岁')
})

test('单卡年龄无害化：备份原文件、标题改名、其他设定原样，第二次幂等', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-age-one-'))
  try {
    const cardsRoot = join(temp, 'cards')
    const backupsRoot = join(temp, 'backups')
    const id = '幼妻示例-a1b2c3'
    const dir = join(cardsRoot, id)
    await mkdir(dir, { recursive: true })
    const md = ['# 幼妻示例', '', '## 身份档案', '十六岁，比妹妹大四岁；妹妹十二岁，仍留着萝莉的称呼。', '喜欢红茶，怕打雷；职业是图书管理员。', '', '## 性格', '安静，其他设定一字不动。'].join('\n') + '\n'
    const meta = { name: '幼妻示例', source: 'C:/originals/萝莉示例.png', tags: ['幼妻', '安静'], alternateGreetings: ['她今年十七岁。'], keep: '元数据照旧' }
    const state = { character: '幼妻示例', affection: 42, mood: '平静', note: '十二岁' }
    const metaRaw = JSON.stringify(meta, null, 2) + '\n'
    const stateRaw = JSON.stringify(state, null, 2) + '\n'
    await writeFile(join(dir, 'card.md'), md)
    await writeFile(join(dir, 'meta.json'), metaRaw)
    await writeFile(join(dir, 'state.json'), stateRaw)

    const both = { age: true, minorTerms: true }
    const dry = await cards.sanitizeCardAge(cardsRoot, backupsRoot, id, { ...both, dryRun: true })
    assert.equal(dry.changed, true)
    assert.equal(dry.renamed, true)
    assert.equal(dry.id, '娇妻示例-a1b2c3')
    assert.equal(existsSync(dir), true)
    assert.equal(existsSync(join(cardsRoot, '娇妻示例-a1b2c3')), false)
    assert.equal(existsSync(backupsRoot), false)

    const done = await cards.sanitizeCardAge(cardsRoot, backupsRoot, id, both)
    assert.equal(done.changed, true)
    assert.equal(done.renamed, true)
    assert.equal(done.id, '娇妻示例-a1b2c3')
    assert.deepEqual(Array.from(done.files).sort(), ['card.md', 'meta.json', 'state.json'])
    const nextDir = join(cardsRoot, done.id)
    assert.equal(existsSync(dir), false)
    assert.equal(existsSync(nextDir), true)

    const nextMd = await readFile(join(nextDir, 'card.md'), 'utf8')
    assert.match(nextMd, /^# 娇妻示例/m)
    assert.match(nextMd, /十八岁，比妹妹大四岁；妹妹十八岁，仍留着娇小女性的称呼。/)
    assert.match(nextMd, /喜欢红茶，怕打雷；职业是图书管理员。/)
    assert.match(nextMd, /安静，其他设定一字不动。/)

    const nextMeta = JSON.parse(await readFile(join(nextDir, 'meta.json'), 'utf8'))
    assert.equal(nextMeta.name, '娇妻示例')
    assert.equal(nextMeta.source, meta.source)
    assert.deepEqual(Array.from(nextMeta.tags), ['娇妻', '安静'])
    assert.deepEqual(Array.from(nextMeta.alternateGreetings), ['她今年十八岁。'])
    assert.equal(nextMeta.keep, '元数据照旧')
    const nextState = JSON.parse(await readFile(join(nextDir, 'state.json'), 'utf8'))
    assert.equal(nextState.character, '娇妻示例')
    assert.equal(nextState.affection, 42)
    assert.equal(nextState.mood, '平静')
    assert.equal(nextState.note, '十八岁')

    const backups = await readdir(backupsRoot)
    assert.equal(backups.filter(name => name.includes('card.md')).length, 1)
    assert.equal(backups.filter(name => name.includes('meta')).length, 1)
    assert.equal(backups.filter(name => name.includes('state')).length, 1)
    const mdBackup = backups.find(name => name.includes('card.md'))
    assert.equal(await readFile(join(backupsRoot, mdBackup), 'utf8'), md)

    const again = await cards.sanitizeCardAge(cardsRoot, backupsRoot, done.id, both)
    assert.equal(again.changed, false)
    assert.equal(again.replacements, 0)

    const history = await cards.getSanitizeHistory(backupsRoot)
    assert.equal(history.count, 1)
    assert.equal(history.last.scope, 'single')
    assert.equal(history.last.changedCards, 1)
    assert.equal(history.last.renamed, 1)
    assert.deepEqual(history.last.options, both)

    // 一键回退：文件、原目录名与三项内容都恢复；历史出栈
    const undo = await cards.rollbackLastSanitize(cardsRoot, backupsRoot)
    assert.equal(undo.scope, 'single')
    assert.equal(undo.restoredFiles, 3)
    assert.equal(undo.cards.length, 1)
    assert.equal(undo.cards[0].id, '娇妻示例-a1b2c3')
    assert.equal(undo.cards[0].previousId, id)
    assert.equal(undo.cards[0].renamed, true)
    assert.equal(existsSync(nextDir), false)
    assert.equal(existsSync(dir), true)
    assert.equal(await readFile(join(dir, 'card.md'), 'utf8'), md)
    assert.equal(await readFile(join(dir, 'meta.json'), 'utf8'), metaRaw)
    assert.equal(await readFile(join(dir, 'state.json'), 'utf8'), stateRaw)
    assert.equal((await cards.getSanitizeHistory(backupsRoot)).count, 0)
    await assert.rejects(() => cards.rollbackLastSanitize(cardsRoot, backupsRoot), err => err.code === 'tavern/nothing-to-undo')
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('全量年龄无害化：跳过受保护卡、只改需要改的卡、失败不拦其他卡', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-age-all-'))
  try {
    const cardsRoot = join(temp, 'cards')
    const backupsRoot = join(temp, 'backups')
    async function makeCard(id, md, meta) {
      const dir = join(cardsRoot, id)
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'card.md'), md)
      await writeFile(join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
    }
    await makeCard('幼妻甲-111111', '# 幼妻甲\n\n年龄：16岁。\n\n爱好：读书。\n', { name: '幼妻甲' })
    await makeCard('丙-333333', '# 丙\n\n年龄：15岁。\n\n喜欢安静。\n', { name: '丙' })
    await makeCard('乙-222222', '# 乙\n\n她三十五岁，喜欢种花。\n', { name: '乙' })
    const protectedId = 'Denise-chan-abcdef'
    await makeCard(protectedId, '# 占位测试卡\n\n年龄：12岁。\n', { name: '占位测试卡' })
    assert.equal(isProtectedCard(protectedId), true)

    const both = { age: true, minorTerms: true }
    const dry = await cards.sanitizeAllCardAges(cardsRoot, backupsRoot, { ...both, dryRun: true })
    assert.equal(dry.scanned, 3)
    assert.equal(dry.skippedProtected, 1)
    assert.equal(dry.changedCards, 2)
    assert.equal(dry.unchanged, 1)
    assert.equal(dry.renamed, 1)
    assert.deepEqual(Array.from(dry.errors), [])
    assert.equal(existsSync(join(cardsRoot, protectedId)), true)
    assert.equal(existsSync(join(cardsRoot, '娇妻甲-111111')), false)
    assert.equal(existsSync(backupsRoot), false)

    const done = await cards.sanitizeAllCardAges(cardsRoot, backupsRoot, both)
    assert.equal(done.changedCards, 2)
    assert.equal(done.replacements, 4)
    assert.equal(done.unchanged, 1)
    assert.equal(done.skippedProtected, 1)
    assert.equal(done.renamed, 1)
    assert.equal(existsSync(join(cardsRoot, '幼妻甲-111111')), false)
    assert.equal(existsSync(join(cardsRoot, '娇妻甲-111111')), true)
    assert.match(await readFile(join(cardsRoot, '娇妻甲-111111', 'card.md'), 'utf8'), /^# 娇妻甲/m)
    assert.match(await readFile(join(cardsRoot, '娇妻甲-111111', 'card.md'), 'utf8'), /年龄：18岁/)
    assert.match(await readFile(join(cardsRoot, '娇妻甲-111111', 'card.md'), 'utf8'), /爱好：读书/)
    assert.match(await readFile(join(cardsRoot, '丙-333333', 'card.md'), 'utf8'), /年龄：18岁/)
    assert.match(await readFile(join(cardsRoot, '丙-333333', 'card.md'), 'utf8'), /喜欢安静/)
    assert.equal(await readFile(join(cardsRoot, '乙-222222', 'card.md'), 'utf8'), '# 乙\n\n她三十五岁，喜欢种花。\n')
    assert.equal(await readFile(join(cardsRoot, protectedId, 'card.md'), 'utf8'), '# 占位测试卡\n\n年龄：12岁。\n')
    await assert.rejects(() => cards.sanitizeCardAge(cardsRoot, backupsRoot, protectedId), err => err.code === 'tavern/sanitize-protected')

    // 批量操作作为一组：一键回退恢复两张卡（含改名那张）且跳过受保护卡
    const history = await cards.getSanitizeHistory(backupsRoot)
    assert.equal(history.count, 1)
    assert.equal(history.last.scope, 'all')
    assert.equal(history.last.changedCards, 2)
    const undo = await cards.rollbackLastSanitize(cardsRoot, backupsRoot)
    assert.equal(undo.scope, 'all')
    assert.equal(undo.cards.length, 2)
    assert.equal(undo.restoredFiles, 3)
    assert.equal(existsSync(join(cardsRoot, '娇妻甲-111111')), false)
    assert.equal(existsSync(join(cardsRoot, '幼妻甲-111111')), true)
    assert.equal(await readFile(join(cardsRoot, '幼妻甲-111111', 'card.md'), 'utf8'), '# 幼妻甲\n\n年龄：16岁。\n\n爱好：读书。\n')
    assert.equal(JSON.parse(await readFile(join(cardsRoot, '幼妻甲-111111', 'meta.json'), 'utf8')).name, '幼妻甲')
    assert.equal(await readFile(join(cardsRoot, '丙-333333', 'card.md'), 'utf8'), '# 丙\n\n年龄：15岁。\n\n喜欢安静。\n')
    assert.equal(await readFile(join(cardsRoot, protectedId, 'card.md'), 'utf8'), '# 占位测试卡\n\n年龄：12岁。\n')
    assert.equal((await cards.getSanitizeHistory(backupsRoot)).count, 0)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('回退可连续撤销多次处理；处理后又被手改的文件拒绝覆盖', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-age-undo-'))
  try {
    const cardsRoot = join(temp, 'cards')
    const backupsRoot = join(temp, 'backups')
    const id = '示例-aabbcc'
    const dir = join(cardsRoot, id)
    await mkdir(dir, { recursive: true })
    const original = '# 示例\n\n她十六岁，是萝莉。\n'
    await writeFile(join(dir, 'card.md'), original)
    await writeFile(join(dir, 'meta.json'), JSON.stringify({ name: '示例' }, null, 2) + '\n')

    await cards.sanitizeCardAge(cardsRoot, backupsRoot, id, { age: true, minorTerms: false })
    assert.equal(await readFile(join(dir, 'card.md'), 'utf8'), '# 示例\n\n她十八岁，是萝莉。\n')
    await cards.sanitizeCardAge(cardsRoot, backupsRoot, id, { age: false, minorTerms: true })
    assert.equal(await readFile(join(dir, 'card.md'), 'utf8'), '# 示例\n\n她十八岁，是娇小女性。\n')
    assert.equal((await cards.getSanitizeHistory(backupsRoot)).count, 2)

    await cards.rollbackLastSanitize(cardsRoot, backupsRoot)
    assert.equal(await readFile(join(dir, 'card.md'), 'utf8'), '# 示例\n\n她十八岁，是萝莉。\n')
    assert.equal((await cards.getSanitizeHistory(backupsRoot)).count, 1)
    await cards.rollbackLastSanitize(cardsRoot, backupsRoot)
    assert.equal(await readFile(join(dir, 'card.md'), 'utf8'), original)
    assert.equal((await cards.getSanitizeHistory(backupsRoot)).count, 0)

    // 处理后又手改：一键回退必须拒绝，不能覆盖手改内容
    await cards.sanitizeCardAge(cardsRoot, backupsRoot, id, { age: true, minorTerms: false })
    const edited = (await readFile(join(dir, 'card.md'), 'utf8')) + '\n手动补充，不能丢。\n'
    await writeFile(join(dir, 'card.md'), edited)
    await assert.rejects(() => cards.rollbackLastSanitize(cardsRoot, backupsRoot), err => err.code === 'tavern/sanitize-undo-conflict')
    assert.equal(await readFile(join(dir, 'card.md'), 'utf8'), edited)
    assert.equal((await cards.getSanitizeHistory(backupsRoot)).count, 1)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
