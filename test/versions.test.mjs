import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as cards from '../lib/cards.mjs'

test('角色卡版本：修改形成快照、可改名、可预览开场、激活后文件恢复且原图/其他文件不受影响', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-versions-'))
  try {
    const cardsRoot = join(temp, 'cards')
    const backupsRoot = join(temp, 'backups')
    const imageRoots = [join(temp, 'no-images')]
    const id = 'VersionCard-abcdef'
    const dir = join(cardsRoot, id)
    await mkdir(dir, { recursive: true })
    const md1 = '# VersionCard\n\n## 身份档案\n初始设定。\n\n## 开场白\n第一版开场。\n\n## 备选开场\n### 备选 1\n第一版备选。\n'
    const meta1 = JSON.stringify({ name: 'VersionCard', tags: ['初始'] }, null, 2) + '\n'
    const state1 = JSON.stringify({ character: 'VersionCard', affection: 10 }, null, 2) + '\n'
    await writeFile(join(dir, 'card.md'), md1)
    await writeFile(join(dir, 'meta.json'), meta1)
    await writeFile(join(dir, 'state.json'), state1)
    await writeFile(join(dir, 'notes.txt'), '初始笔记\n')
    await writeFile(join(dir, 'original.png'), Buffer.from('fake-original'))

    const listed0 = await cards.listCards(cardsRoot, imageRoots, {})
    assert.equal(listed0[0].versionCount, 0)
    assert.equal(listed0[0].activeVersionId, null)

    const baseline = await cards.listCardVersions(cardsRoot, id)
    assert.equal(baseline.versions.length, 1)
    assert.equal(baseline.versions[0].name, '初始版本')
    assert.equal(baseline.activeId, baseline.versions[0].id)
    assert.equal(baseline.versions[0].isActive, true)
    assert.equal(existsSync(join(dir, 'versions', baseline.activeId, 'notes.txt')), true)

    // 修改正文/资料/状态/额外文本后形成新版本
    const md2 = '# VersionCard\n\n## 身份档案\n第二版设定，更温柔。\n\n## 开场白\n第二版开场。\n'
    await cards.saveCardContent(cardsRoot, backupsRoot, id, md2)
    await cards.saveCardFile(cardsRoot, backupsRoot, id, 'meta.json', JSON.stringify({ name: 'VersionCard', tags: ['第二版'] }, null, 2) + '\n')
    await cards.saveCardFile(cardsRoot, backupsRoot, id, 'state.json', JSON.stringify({ character: 'VersionCard', affection: 99 }, null, 2) + '\n')
    await cards.saveCardFile(cardsRoot, backupsRoot, id, 'notes.txt', '第二版笔记\n')
    const made = await cards.createCardVersion(cardsRoot, id, { source: 'card-edit' })
    assert.equal(made.version.name, '版本 2')
    assert.equal(made.version.isActive, true)
    assert.equal(made.activeId, made.version.id)
    assert.equal(made.versions.length, 2)

    const listed1 = await cards.listCards(cardsRoot, imageRoots, {})
    assert.equal(listed1[0].versionCount, 2)
    assert.equal(listed1[0].activeVersionId, made.version.id)
    assert.equal(listed1[0].activeVersionName, '版本 2')

    // 自定义版本名
    const renamed = await cards.renameCardVersion(cardsRoot, id, made.version.id, '  温柔版  ')
    assert.equal(renamed.renamed.name, '温柔版')
    assert.equal(renamed.activeId, made.version.id)
    assert.equal(renamed.versions.find(v => v.id === made.version.id).name, '温柔版')
    await assert.rejects(() => cards.renameCardVersion(cardsRoot, id, made.version.id, '   '), err => err.code === 'tavern/bad-version-name')
    await assert.rejects(() => cards.renameCardVersion(cardsRoot, id, 'v-missing', '不存在'), err => err.code === 'tavern/version-not-found')

    // 预览各版本的开场，不切换当前版本
    const preview1 = await cards.previewCardVersion(cardsRoot, id, baseline.activeId)
    assert.equal(preview1.name, '初始版本')
    assert.equal(preview1.active, false)
    assert.equal(preview1.openings.length, 2)
    assert.match(preview1.openings[0].text, /第一版开场/)
    const preview2 = await cards.previewCardVersion(cardsRoot, id, made.version.id)
    assert.equal(preview2.name, '温柔版')
    assert.equal(preview2.active, true)
    assert.equal(preview2.openings.length, 1)
    assert.match(preview2.openings[0].text, /第二版开场/)
    assert.equal(await readFile(join(dir, 'card.md'), 'utf8'), md2)

    // 激活旧版本：正文/资料/状态/额外文本全部恢复，原始图片不动
    const activated1 = await cards.activateCardVersion(cardsRoot, backupsRoot, id, baseline.activeId)
    assert.equal(activated1.changed, true)
    assert.equal(activated1.activeId, baseline.activeId)
    assert.equal(await readFile(join(dir, 'card.md'), 'utf8'), md1)
    assert.equal(await readFile(join(dir, 'meta.json'), 'utf8'), meta1)
    assert.equal(await readFile(join(dir, 'state.json'), 'utf8'), state1)
    assert.equal(await readFile(join(dir, 'notes.txt'), 'utf8'), '初始笔记\n')
    assert.equal(await readFile(join(dir, 'original.png'), 'utf8'), 'fake-original')
    assert.equal((await cards.listCards(cardsRoot, imageRoots, {}))[0].activeVersionName, '初始版本')

    // 切回第二版
    const activated2 = await cards.activateCardVersion(cardsRoot, backupsRoot, id, made.version.id)
    assert.equal(activated2.changed, true)
    assert.equal(await readFile(join(dir, 'card.md'), 'utf8'), md2)
    assert.equal(await readFile(join(dir, 'notes.txt'), 'utf8'), '第二版笔记\n')
    assert.equal(JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8')).tags[0], '第二版')
    assert.equal(JSON.parse(await readFile(join(dir, 'state.json'), 'utf8')).affection, 99)
    const noChange = await cards.activateCardVersion(cardsRoot, backupsRoot, id, made.version.id)
    assert.equal(noChange.changed, false)
    await assert.rejects(() => cards.activateCardVersion(cardsRoot, backupsRoot, id, 'v-missing'), err => err.code === 'tavern/version-not-found')
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
