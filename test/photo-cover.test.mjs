import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as cards from '../lib/cards.mjs'

const fakePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64')

test('照片封面：原始封面与历史 AI 图双向切换，删当前 AI 图回退原图且原图字节不变', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-cover-'))
  try {
    const cardsRoot = join(temp, 'cards')
    const backupsRoot = join(temp, 'backups')
    const imageRoots = [join(temp, 'no-images')]
    const id = 'Sample-abcdef'
    const dir = join(cardsRoot, id)
    await mkdir(dir, { recursive: true })
    const originalPath = join(temp, 'original-sample.png')
    const originalBytes = Buffer.concat([fakePng, Buffer.from('original-marker')])
    await writeFile(originalPath, originalBytes)
    const originalHash = createHash('sha256').update(originalBytes).digest('hex')
    await writeFile(join(dir, 'card.md'), '# Sample\n\n## 身份档案\n三十五岁。\n')
    await writeFile(join(dir, 'meta.json'), JSON.stringify({ name: 'Sample', source: originalPath }, null, 2) + '\n')
    await writeFile(join(dir, 'state.json'), JSON.stringify({ character: 'Sample' }, null, 2) + '\n')

    const initial = await cards.listCardPhotos(cardsRoot, imageRoots, id)
    assert.equal(initial.hasOriginal, true)
    assert.equal(initial.cover, '')
    assert.deepEqual(Array.from(initial.photos), [])
    assert.equal((await cards.resolveCardImage(cardsRoot, imageRoots, id)).path, originalPath)

    const first = await cards.addGeneratedPhoto(cardsRoot, backupsRoot, id, fakePng, 'png', { style: 'photo', model: 'gpt-image-2.6-flare', traits: '黑色短发' })
    assert.equal(first.photos.hasOriginal, true)
    assert.equal(first.photos.cover, first.entry.file)
    assert.equal(first.photos.photos.length, 1)
    assert.equal(first.photos.photos[0].isCover, true)
    assert.equal((await cards.resolveCardImage(cardsRoot, imageRoots, id)).path, join(dir, 'photos', first.entry.file))

    const second = await cards.addGeneratedPhoto(cardsRoot, backupsRoot, id, Buffer.concat([fakePng, Buffer.from('second')]), 'png', { style: 'watercolor', model: 'seedream-5-5', traits: '长发' })
    assert.equal(second.photos.cover, second.entry.file)
    assert.equal(second.photos.photos.length, 2)
    assert.equal(second.photos.photos.find(p => p.id === first.entry.id).isCover, false)
    assert.equal(second.photos.photos.find(p => p.id === second.entry.id).isCover, true)

    // 切回卡自带原图：meta.coverPhoto 清掉，但两张 AI 图都留在历史里
    const backOriginal = await cards.setCardPhotoCover(cardsRoot, backupsRoot, imageRoots, id, 'original')
    assert.equal(backOriginal.cover, '')
    assert.equal(backOriginal.hasOriginal, true)
    assert.equal(backOriginal.photos.length, 2)
    assert.equal(backOriginal.photos.some(p => p.isCover), false)
    assert.equal((await cards.resolveCardImage(cardsRoot, imageRoots, id)).path, originalPath)
    assert.equal('coverPhoto' in JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8')), false)

    // 再切回之前第一张 AI 图
    const backFirst = await cards.setCardPhotoCover(cardsRoot, backupsRoot, imageRoots, id, first.entry.id)
    assert.equal(backFirst.cover, first.entry.file)
    assert.equal(backFirst.photos.length, 2)
    assert.equal(backFirst.photos.find(p => p.id === first.entry.id).isCover, true)
    assert.equal(backFirst.photos.find(p => p.id === second.entry.id).isCover, false)
    assert.equal((await cards.resolveCardImage(cardsRoot, imageRoots, id)).path, join(dir, 'photos', first.entry.file))

    // 删除当前 AI 封面 → 回退原图，另一张历史图仍在
    const afterDelete = await cards.deleteCardPhoto(cardsRoot, backupsRoot, imageRoots, id, first.entry.id)
    assert.equal(afterDelete.cover, '')
    assert.equal(afterDelete.hasOriginal, true)
    assert.equal(afterDelete.photos.length, 1)
    assert.equal(afterDelete.photos[0].id, second.entry.id)
    assert.equal(afterDelete.photos[0].isCover, false)
    assert.equal((await cards.resolveCardImage(cardsRoot, imageRoots, id)).path, originalPath)
    assert.equal(existsSync(originalPath), true)
    assert.equal(createHash('sha256').update(await readFile(originalPath)).digest('hex'), originalHash)

    // 切回剩下的历史图后删除它，再切回原图仍然可用
    await cards.setCardPhotoCover(cardsRoot, backupsRoot, imageRoots, id, second.entry.id)
    await cards.deleteCardPhoto(cardsRoot, backupsRoot, imageRoots, id, second.entry.id)
    const finalState = await cards.setCardPhotoCover(cardsRoot, backupsRoot, imageRoots, id, 'original')
    assert.equal(finalState.hasOriginal, true)
    assert.equal(finalState.cover, '')
    assert.equal(finalState.photos.length, 0)
    assert.equal((await cards.resolveOriginalImage(cardsRoot, imageRoots, id)).path, originalPath)
    assert.equal(createHash('sha256').update(await readFile(originalPath)).digest('hex'), originalHash)

    // 没有原图的卡不允许切到 original
    const bareId = 'Bare-123456'
    await mkdir(join(cardsRoot, bareId), { recursive: true })
    await writeFile(join(cardsRoot, bareId, 'card.md'), '# Bare\n')
    await writeFile(join(cardsRoot, bareId, 'meta.json'), JSON.stringify({ name: 'Bare' }, null, 2) + '\n')
    await assert.rejects(() => cards.setCardPhotoCover(cardsRoot, backupsRoot, imageRoots, bareId, 'original'), err => err.code === 'tavern/photo-not-found')
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
