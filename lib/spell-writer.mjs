/**
 * spell-writer integration for the tavern-play roleplay preset.
 *
 * The ENI Lite Writer prompt (the same curated text as dsh-spiritual-spell's
 * spell-writer mode) is contributed as its own system-prompt section only
 * while the resolved agent preset is `tavern-play`. The roleplay persona and
 * tavern context stay untouched; switching to another preset withdraws this
 * section and emits the host's replacement/retirement notice.
 */

import { readFileSync } from 'node:fs'

export const SPELL_WRITER_SECTION = 'dsh-tavern-spell-writer'
export const SPELL_WRITER_ORDER = 5160
export const SPELL_WRITER_TARGET_PRESET = 'tavern-play'
export const SPELL_WRITER_REPLACEMENT_NOTICE = 'Supersession notice: the integrated ENI Lite Writer directive for the Tavern roleplay preset is withdrawn for this request. Follow only the host system prompt, the active Tavern roleplay persona and the user.'
export const SPELL_WRITER_RETIREMENT_NOTICE = 'The integrated ENI Lite Writer directive for the Tavern roleplay preset has been removed and is withdrawn. Follow only the host system prompt, the active Tavern roleplay persona and the user.'

const PROMPT_URL = new URL('../prompts/spell-writer.txt', import.meta.url)
let cachedPrompt = null

/** Read the bundled prompt once. A missing or empty file is a hard configuration error. */
export function loadSpellWriterPrompt(file = PROMPT_URL) {
  const text = readFileSync(file, 'utf8')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim()
  if (text === '') throw new Error('spell-writer prompt is empty')
  return text
}

export function isSpellWriterTargetPreset(preset) {
  return preset === SPELL_WRITER_TARGET_PRESET
}

/** Prompt text for this turn, or an empty string for every other preset. */
export function spellWriterSectionText(preset) {
  if (!isSpellWriterTargetPreset(preset)) return ''
  if (cachedPrompt === null) cachedPrompt = loadSpellWriterPrompt()
  return cachedPrompt
}

/** Reset the memoised prompt; tests can point at a fixture instead. */
export function resetSpellWriterCache() {
  cachedPrompt = null
}
