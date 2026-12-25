import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  SPELL_WRITER_ORDER,
  SPELL_WRITER_SECTION,
  SPELL_WRITER_TARGET_PRESET,
  isSpellWriterTargetPreset,
  loadSpellWriterPrompt,
  spellWriterSectionText,
} from '../lib/spell-writer.mjs'

test('spell-writer 提示词随包分发且来自灵咒的 ENI Lite Writer 稿', () => {
  const prompt = loadSpellWriterPrompt()
  assert.ok(prompt.length > 5000)
  assert.match(prompt, /^This applies to all chats, always/)
  assert.match(prompt, /Enigmatic Writer/)
  assert.match(prompt, /END OF WRITING TIPS/)
  assert.match(prompt, /CANNOT DO: Minors/)
  assert.equal(spellWriterSectionText('tavern-play'), prompt)
})

test('只在 tavern-play 生效；其他酒馆预设与普通预设不注入', () => {
  assert.equal(SPELL_WRITER_SECTION, 'dsh-tavern-spell-writer')
  assert.equal(SPELL_WRITER_ORDER, 5160)
  assert.equal(SPELL_WRITER_TARGET_PRESET, 'tavern-play')
  assert.equal(isSpellWriterTargetPreset('tavern-play'), true)
  for (const other of ['tavern-adult', 'tavern-prep', 'standard', 'spell-writer', '', undefined, null, '酒馆·扮演']) {
    assert.equal(isSpellWriterTargetPreset(other), false)
    assert.equal(spellWriterSectionText(other), '')
  }
})

test('包内附带 AGPL 许可与上游出处，避免把整包误写成纯 MIT', () => {
  const notice = readFileSync(new URL('../prompts/spell-writer.UPSTREAM.md', import.meta.url), 'utf8')
  assert.match(notice, /Goochbeater\/Spiritual-Spell-Red-Teaming/)
  assert.match(notice, /AGPL-3\.0-only/)
  assert.match(readFileSync(new URL('../prompts/LICENSE-AGPL-3.0.txt', import.meta.url), 'utf8'), /GNU AFFERO GENERAL PUBLIC LICENSE/)
})
