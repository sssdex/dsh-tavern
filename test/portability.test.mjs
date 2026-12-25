import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as portability from '../lib/portability.mjs'
import { defaultState, sanitizeState, createStateStore } from '../lib/state-store.mjs'
import * as cards from '../lib/cards.mjs'
import { isProtectedCard, PROTECTED_CARD_PREFIXES } from '../lib/age-safe.mjs'
import * as portrait from '../lib/portrait.mjs'

test('portability 默认值保持本机原行为，解析顺序为显式 config → 环境变量 → 默认值', () => {
  assert.equal(portability.DEFAULT_WORKSPACE_PATH, 'E:\\酒馆')
  assert.equal(portability.DEFAULT_DSH_HOME, 'D:\\DeepSeek-DSH')
  assert.equal(portability.resolveWorkspacePath(undefined, {}), 'E:\\酒馆')
  assert.equal(portability.resolveWorkspacePath('  D:/Portable/Work  ', { DSH_TAVERN_WORKSPACE_PATH: 'E:/FromEnv' }), 'D:/Portable/Work')
  assert.equal(portability.resolveWorkspacePath(undefined, { DSH_TAVERN_WORKSPACE_PATH: ' E:/FromEnv ' }), 'E:/FromEnv')
  assert.equal(portability.resolveDshHome(undefined, {}), 'D:\\DeepSeek-DSH')
  assert.equal(portability.resolveDshHome('E:/Explicit', { DSH_HOME: 'F:/Env' }), 'E:/Explicit')
  assert.equal(portability.resolveDshHome(undefined, { DSH_HOME: ' F:/Env ' }), 'F:/Env')
  assert.deepEqual([...portability.DEFAULT_PROTECTED_CARD_PREFIXES], ['Denise-chan-', '老父亲和三个肥O幼女'])
  assert.deepEqual([...portability.DEFAULT_HARD_BLOCKED_CARD_NAMES], ['Denise-chan', '老父亲和三个肥O幼女的O乱日常'])
})

test('portability 名单解析：显式数组/JSON/分隔列表/环境变量/空数组语义', () => {
  assert.deepEqual(portability.resolveProtectedCardPrefixes([' Foo- ', '', 'Bar-'], {}), ['Foo-', 'Bar-'])
  assert.deepEqual(portability.resolveProtectedCardPrefixes([], {}), [], '显式空数组表示不保护任何卡')
  assert.deepEqual(portability.resolveProtectedCardPrefixes('Foo-, Bar-', {}), ['Foo-', 'Bar-'])
  assert.deepEqual(portability.resolveProtectedCardPrefixes(undefined, { DSH_TAVERN_PROTECTED_CARD_PREFIXES: '["EnvA-","EnvB-"]' }), ['EnvA-', 'EnvB-'])
  assert.deepEqual(portability.resolveProtectedCardPrefixes(undefined, {}), ['Denise-chan-', '老父亲和三个肥O幼女'])
  assert.deepEqual(portability.resolveHardBlockedPortraitCards(['Special-Card'], {}), ['Special-Card'])
  assert.deepEqual(portability.resolveHardBlockedPortraitCards([], {}), [])
  assert.deepEqual(portability.resolveHardBlockedPortraitCards(undefined, { DSH_TAVERN_PORTRAIT_BLOCKED_CARDS: 'Blocked-A, Blocked-B' }), ['Blocked-A', 'Blocked-B'])
  assert.deepEqual(portability.resolveHardBlockedPortraitCards(undefined, {}), ['Denise-chan', '老父亲和三个肥O幼女的O乱日常'])
  assert.throws(() => portability.resolveProtectedCardPrefixes(undefined, { DSH_TAVERN_PROTECTED_CARD_PREFIXES: '[not-json' }), /DSH_TAVERN_PROTECTED_CARD_PREFIXES 必须是/)
  assert.throws(() => portability.resolveHardBlockedPortraitCards(undefined, { DSH_TAVERN_PORTRAIT_BLOCKED_CARDS: '{"a":1}' }), /DSH_TAVERN_PORTRAIT_BLOCKED_CARDS 必须是 JSON 字符串数组/)
})

test('cards.dshHome / defaultCardsRoot：保留环境变量与默认行为，也接受显式 home 注入', () => {
  const original = process.env.DSH_HOME
  try {
    delete process.env.DSH_HOME
    assert.equal(cards.dshHome(), 'D:\\DeepSeek-DSH')
    assert.equal(cards.defaultCardsRoot(), join('D:\\DeepSeek-DSH', 'tavern', 'cards'))
    process.env.DSH_HOME = ' F:/EnvHome '
    assert.equal(cards.dshHome(), 'F:/EnvHome')
    assert.equal(cards.defaultCardsRoot(), join('F:/EnvHome', 'tavern', 'cards'))
    assert.equal(cards.defaultCardsRoot('G:/Injected'), join('G:/Injected', 'tavern', 'cards'))
    assert.deepEqual(cards.defaultImageRoots('G:/Cards', 'G:/Injected'), [
      join('G:/Cards', 'originals'),
      join('G:/Injected', 'profile-data', 'tavern', 'data', 'originals', 'cards'),
      join('G:/Cards', '..', 'originals', 'cards'),
      join('G:/Cards', '..', 'originals', 'thumbs'),
    ].map(p => p))
  } finally {
    if (original === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = original
  }
})

test('state-store 默认工作区可注入：缺文件默认值与状态缺省回退使用配置，已有显式路径不被覆盖', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-portability-state-'))
  try {
    const stateFile = join(temp, 'state.json')
    const store = createStateStore({ stateFile, defaultWorkspacePath: 'D:/Portable/Workspace' })
    assert.equal(store.read().workspacePath, 'D:/Portable/Workspace')
    assert.deepEqual(await readdir(temp), [], '缺文件读取不得落盘')
    assert.equal(defaultState({ defaultWorkspacePath: 'D:/Portable/Workspace' }).workspacePath, 'D:/Portable/Workspace')
    assert.equal(sanitizeState({}, { defaultWorkspacePath: 'D:/Portable/Workspace' }).workspacePath, 'D:/Portable/Workspace')
    assert.equal(defaultState().workspacePath, portability.resolveWorkspacePath(undefined))
    await writeFile(stateFile, JSON.stringify({ version: 3, workspacePath: 'X:/Explicit' }, null, 2) + '\n', 'utf8')
    assert.equal(store.read().workspacePath, 'X:/Explicit')
    await writeFile(stateFile, JSON.stringify({ version: 3, features: { render: false } }, null, 2) + '\n', 'utf8')
    const fallback = store.read()
    assert.equal(fallback.workspacePath, 'D:/Portable/Workspace')
    assert.equal(fallback.features.render, false)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('年龄处理受保护名单可注入：默认保护名单不变；自定义名单/空名单按配置生效（仅临时目录 dryRun）', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-portability-age-'))
  try {
    const cardsRoot = join(temp, 'cards')
    const backupsRoot = join(temp, 'backups')
    async function makeCard(id, title) {
      const dir = join(cardsRoot, id)
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'card.md'), '# ' + title + '\n\n年龄：15岁。\n', 'utf8')
      await writeFile(join(dir, 'meta.json'), JSON.stringify({ name: title }, null, 2) + '\n', 'utf8')
    }
    const protectedId = 'Denise-chan-abcdef'
    const customId = 'Custom-111111'
    await makeCard(protectedId, 'Denise-chan')
    await makeCard(customId, 'Custom')
    assert.deepEqual([...PROTECTED_CARD_PREFIXES], ['Denise-chan-', '老父亲和三个肥O幼女'])
    assert.equal(isProtectedCard(protectedId), true)
    assert.equal(isProtectedCard(customId), false)
    assert.equal(isProtectedCard(customId, ['Custom-']), true)
    await assert.rejects(() => cards.sanitizeCardAge(cardsRoot, backupsRoot, protectedId), err => err.code === 'tavern/sanitize-protected' && err.status === 403)
    await assert.rejects(() => cards.sanitizeCardAge(cardsRoot, backupsRoot, customId, { dryRun: true, protectedCardPrefixes: ['Custom-'] }), err => err.code === 'tavern/sanitize-protected')
    const deniseUnderCustom = await cards.sanitizeCardAge(cardsRoot, backupsRoot, protectedId, { dryRun: true, protectedCardPrefixes: ['Custom-'] })
    assert.equal(deniseUnderCustom.previousId, protectedId)
    assert.equal(deniseUnderCustom.dryRun, true)
    const allCustom = await cards.sanitizeAllCardAges(cardsRoot, backupsRoot, { age: true, dryRun: true, protectedCardPrefixes: ['Custom-'] })
    assert.equal(allCustom.skippedProtected, 1)
    assert.deepEqual(allCustom.cards.map(item => item.previousId), [protectedId])
    const allDefault = await cards.sanitizeAllCardAges(cardsRoot, backupsRoot, { age: true, dryRun: true })
    assert.equal(allDefault.skippedProtected, 1)
    assert.deepEqual(allDefault.cards.map(item => item.previousId), [customId])
    const allNone = await cards.sanitizeAllCardAges(cardsRoot, backupsRoot, { age: true, dryRun: true, protectedCardPrefixes: [] })
    assert.equal(allNone.skippedProtected, 0)
    assert.deepEqual(allNone.cards.map(item => item.previousId).sort(), [customId, protectedId].sort())
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('AI 生图硬拦截名单可注入：默认 Denise-chan 仍 422；显式空名单/自定义名单按配置生效', () => {
  const denise = '# Denise-chan\n\n## 身份档案\n二十八岁成年女性，黑色长发，常穿深蓝外套。\n'
  assert.throws(() => portrait.buildPortraitPrompt(denise), err => err.status === 422 && err.code === 'tavern/portrait-blocked-card')
  assert.deepEqual([...portrait.HARD_BLOCK_CARD_NAMES], ['Denise-chan', '老父亲和三个肥O幼女的O乱日常'])
  const allowed = portrait.buildPortraitPrompt(denise, { style: 'photo', blockedCards: [] })
  assert.equal(typeof allowed.prompt, 'string')
  assert.ok(allowed.prompt.length > 0)
  const special = '# Special-Card\n\n## 身份档案\n三十五岁成年男性，短发，戴眼镜。\n'
  assert.doesNotThrow(() => portrait.buildPortraitPrompt(special, { blockedCards: [] }))
  assert.throws(() => portrait.buildPortraitPrompt(special, { blockedCards: ['Special-Card'] }), err => err.code === 'tavern/portrait-blocked-card')
})
