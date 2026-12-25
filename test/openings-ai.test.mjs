import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as cards from '../lib/cards.mjs'

test('开场稿清洗：去围栏、标签与破坏结构的标题，保留正文', () => {
  const raw = '```markdown\n开场：雨点砸在玻璃上。\n## 塔顶\n### 备选 9\n### 场景一\n她没回头。\n```'
  const clean = cards.cleanAiOpeningText(raw)
  assert.equal(clean, '雨点砸在玻璃上。\n塔顶\n\n### 场景一\n她没回头。')
  assert.equal(cards.cleanAiOpeningText('  \n  '), '')
})

test('开场提示词：拼入内置预设的 systemPrompt 与构造回合，并附角色卡和用户要求', () => {
  const preset = {
    systemPrompt: 'PRESET_SYSTEM_TEXT',
    turns: [
      { role: 'system', text: 'TURN_SYSTEM_TEXT' },
      { role: 'user', text: 'TURN_USER_TEXT' },
      { role: 'assistant', text: 'TURN_ASSISTANT_TEXT' },
    ],
  }
  const prompt = cards.buildOpeningPrompt('# Blanche\n## 身份档案\n守夜人', '写雨夜重逢', preset)
  assert.match(prompt.system, /^PRESET_SYSTEM_TEXT/)
  assert.match(prompt.system, /只输出开场白正文/)
  assert.match(prompt.system, /明确成年的角色/)
  assert.deepEqual(prompt.messages.slice(0, 3).map(m => [m.role, m.content[0].text]), [
    ['system', 'TURN_SYSTEM_TEXT'],
    ['user', 'TURN_USER_TEXT'],
    ['assistant', 'TURN_ASSISTANT_TEXT'],
  ])
  assert.equal(prompt.messages[0].source.kind, 'system-prompt')
  assert.deepEqual(prompt.messages[2].source, { kind: 'model', provider: 'dsh-tavern', model: 'preset' })
  assert.equal(prompt.messages.at(-1).role, 'user')
  assert.match(prompt.messages.at(-1).content[0].text, /# Blanche/)
  assert.match(prompt.messages.at(-1).content[0].text, /写雨夜重逢/)
})

test('card.md 追加新开场：插在备选开场末尾、保留下一个二级小节，编号连续', () => {
  const md = '# Blanche\n\n## 身份档案\n守夜人\n\n## 开场白\n> 第一段\n\n原始开场\n\n## 备选开场\n> 按顺序\n\n### 备选 1\n旧开场一\n\n### 备选 2\n旧开场二\n\n## 后记\n保留我\n'
  const out = cards.appendAlternateOpeningToMarkdown(md, '新开场正文')
  assert.equal(out.index, 3)
  assert.match(out.content, /### 备选 2\n旧开场二\n\n### 备选 3\n新开场正文\n\n## 后记\n保留我/)
  assert.equal(cards.parseOpenings(out.content, null).length, 4)
  assert.match(cards.parseOpenings(out.content, null)[3].text, /新开场正文/)
})

test('card.md 追加新开场：没有备选小节时在文末创建', () => {
  const out = cards.appendAlternateOpeningToMarkdown('# Test\n\n## 开场白\n默认开场\n', '新场景')
  assert.equal(out.index, 1)
  assert.match(out.content, /## 备选开场[\s\S]*### 备选 1\n新场景/)
  assert.equal(cards.parseOpenings(out.content, null).length, 2)
})

test('saveNewOpening：写入 card.md 并形成 opening-ai 版本，连续添加顺序递增', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-opening-core-'))
  try {
    const root = join(temp, 'cards')
    const id = 'Blanche-abcdef'
    const dir = join(root, id)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'card.md'), '# Blanche\n\n## 身份档案\n守夜人\n\n## 开场白\n默认开场正文\n')
    const first = await cards.saveNewOpening(root, join(temp, 'backups'), id, '第一段新开场，雨夜灯塔。')
    assert.equal(first.file, 'card.md')
    assert.equal(first.index, 1)
    assert.equal(first.version.source, 'opening-ai')
    assert.equal(first.openings.length, 2)
    assert.match(await readFile(join(dir, 'card.md'), 'utf8'), /### 备选 1\n第一段新开场/)
    const second = await cards.saveNewOpening(root, join(temp, 'backups'), id, '第二段新开场，清晨海边。')
    assert.equal(second.index, 2)
    assert.equal(second.openings.length, 3)
    const versions = await cards.listCardVersions(root, id)
    assert.equal(versions.versions.length, 3)
    assert.equal(versions.activeId, second.version.id)
  } finally { await rm(temp, { recursive: true, force: true }) }
})

test('saveNewOpening：meta.alternateGreetings 生效时写回 meta.json，不改 card.md，并形成版本', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-opening-meta-'))
  try {
    const root = join(temp, 'cards')
    const id = 'Blanche-123456'
    const dir = join(root, id)
    await mkdir(dir, { recursive: true })
    const md = '# Blanche\n\n## 开场白\n默认开场\n'
    await writeFile(join(dir, 'card.md'), md)
    await writeFile(join(dir, 'meta.json'), JSON.stringify({ name: 'Blanche', alternateGreetings: ['旧备选'] }, null, 2))
    const saved = await cards.saveNewOpening(root, join(temp, 'backups'), id, '元数据新开场')
    assert.equal(saved.file, 'meta.json')
    assert.equal(saved.index, 2)
    assert.equal(saved.openings.length, 3)
    assert.equal(await readFile(join(dir, 'card.md'), 'utf8'), md)
    const meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'))
    assert.deepEqual(meta.alternateGreetings, ['旧备选', '元数据新开场'])
    const versions = await cards.listCardVersions(root, id)
    assert.equal(versions.versions.length, 2)
    assert.equal(versions.versions.at(-1).source, 'opening-ai')
  } finally { await rm(temp, { recursive: true, force: true }) }
})
