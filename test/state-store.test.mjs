import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, rm, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import * as nodeFs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStateStore, defaultState, sanitizeState } from '../lib/state-store.mjs'
import * as plugin from '../index.js'

function collectLogs() {
  const entries = []
  return {
    entries,
    log(level, message) { entries.push({ level, message: String(message) }) },
    warnings() { return entries.filter(e => e.level === 'warn').map(e => e.message) },
  }
}

async function withTemp(fn) {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-state-'))
  try { await fn(temp, join(temp, 'state.json')) } finally { await rm(temp, { recursive: true, force: true }) }
}

function backupRaw() {
  return {
    version: 3,
    features: { presets: true, render: false, scene: true, modelHandoff: false },
    entries: { leftNav: true, footer: true, guide: false },
    workspacePath: 'D:/Recovered',
    openings: { 'Blanche-abc123': 2 },
    conversations: { 'Blanche-abc123': [{ id: 'conv-keep', sessionId: 'sess-keep', opening: 2, createdAt: '2026-12-01T00:00:00.000Z' }] },
    handoff: { opening: { provider: 'p-open', model: 'm-open' }, continuation: { provider: 'p-cont', model: 'm-cont' }, effort: 'low' },
    ai: { provider: 'p-ai', model: 'm-ai' },
    context: { autoInject: false, defaultPromptPresetId: 'balanced', worldbookBudget: 4096, scanDepth: 7, maxRecursion: 2 },
    unknownField: 'must be dropped by sanitizeState',
  }
}

test('index.js 保留兼容导出：defaultState 与状态模块同一实现，name/inject/apply 不变', () => {
  assert.equal(plugin.defaultState, defaultState)
  assert.deepEqual(plugin.defaultState(), defaultState())
  assert.equal(plugin.name, 'dsh-tavern')
  assert.deepEqual(plugin.inject, ['connection', 'llm'])
  assert.equal(typeof plugin.apply, 'function')
})

test('状态主文件不存在：返回默认值、无告警、不落盘、不创建备份', async () => {
  await withTemp(async (temp, stateFile) => {
    const logger = collectLogs()
    const store = createStateStore({ stateFile, log: logger.log })
    assert.deepEqual(store.read(), defaultState())
    assert.equal(logger.entries.length, 0, '首次使用不应有告警噪音')
    assert.deepEqual(await readdir(temp), [])
    assert.equal(existsSync(stateFile + '.bak'), false)
  })
})

test('主文件截断且无备份：告警带路径、回退默认值不抛错、不改写损坏现场', async () => {
  await withTemp(async (temp, stateFile) => {
    const broken = '{"version":3,"features":{"presets":'
    await writeFile(stateFile, broken, 'utf8')
    const logger = collectLogs()
    const store = createStateStore({ stateFile, log: logger.log })
    assert.deepEqual(store.read(), defaultState())
    const warnings = logger.warnings()
    assert.ok(warnings.length >= 1, '必须打 warning')
    assert.ok(warnings.some(line => line.includes(stateFile) && line.includes('损坏')), warnings.join(' | '))
    assert.ok(warnings.some(line => line.includes(stateFile + '.bak') && line.includes('默认状态')), warnings.join(' | '))
    assert.equal(await readFile(stateFile, 'utf8'), broken, 'read 不得顺手重写主文件')
    assert.deepEqual(await readdir(temp), ['state.json'])
  })
})

test('主文件损坏但 .bak 有效：返回备份内容与恢复日志，读取阶段不写盘', async () => {
  await withTemp(async (temp, stateFile) => {
    const backup = backupRaw()
    const backupText = JSON.stringify(backup, null, 2) + '\n'
    const broken = '{"version":3,"ai":'
    await writeFile(stateFile + '.bak', backupText, 'utf8')
    await writeFile(stateFile, broken, 'utf8')
    const logger = collectLogs()
    const store = createStateStore({ stateFile, log: logger.log })
    const state = store.read()
    assert.deepEqual(state, sanitizeState(backup))
    assert.equal(state.features.render, false)
    assert.equal(state.entries.guide, false)
    assert.equal(state.workspacePath, 'D:/Recovered')
    assert.equal(state.openings['Blanche-abc123'], 2)
    assert.equal(state.conversations['Blanche-abc123'][0].sessionId, 'sess-keep')
    assert.equal(state.handoff.opening.provider, 'p-open')
    assert.equal(state.handoff.effort, 'low')
    assert.equal(state.ai.model, 'm-ai')
    assert.equal(state.context.worldbookBudget, 4096)
    assert.equal(Object.hasOwn(state, 'unknownField'), false)
    const warnings = logger.warnings()
    assert.ok(warnings.some(line => line.includes(stateFile) && line.includes('损坏')), warnings.join(' | '))
    assert.ok(warnings.some(line => line.includes('已从备份恢复') && line.includes(stateFile + '.bak')), warnings.join(' | '))
    assert.equal(await readFile(stateFile, 'utf8'), broken)
    assert.equal(await readFile(stateFile + '.bak', 'utf8'), backupText)
  })
})

test('主文件损坏 + .bak 有效：随后保存写回新主文件，损坏原文绝不覆盖有效 .bak', async () => {
  await withTemp(async (temp, stateFile) => {
    const backup = backupRaw()
    const backupText = JSON.stringify(backup, null, 2) + '\n'
    const broken = '{"version":3,"features":{"render":false'
    await writeFile(stateFile + '.bak', backupText, 'utf8')
    await writeFile(stateFile, broken, 'utf8')
    const logger = collectLogs()
    const store = createStateStore({ stateFile, log: logger.log })
    const state = store.read()
    state.features.render = true
    state.workspacePath = 'E:/AfterSave'
    state.openings['Blanche-abc123'] = 3
    const saved = store.write(state)
    assert.equal(saved.features.render, true)
    assert.equal(saved.workspacePath, 'E:/AfterSave')
    const onDisk = JSON.parse(await readFile(stateFile, 'utf8'))
    assert.equal(onDisk.features.render, true)
    assert.equal(onDisk.workspacePath, 'E:/AfterSave')
    assert.equal(onDisk.openings['Blanche-abc123'], 3)
    const backupAfter = await readFile(stateFile + '.bak', 'utf8')
    assert.notEqual(backupAfter, broken)
    assert.equal(backupAfter, backupText, '.bak 应保持原有效内容')
    assert.deepEqual(sanitizeState(JSON.parse(backupAfter)), sanitizeState(backup))
    assert.ok(logger.warnings().some(line => line.includes('跳过备份轮转') && line.includes(stateFile)), logger.warnings().join(' | '))
    const reread = createStateStore({ stateFile }).read()
    assert.equal(reread.features.render, true)
    assert.equal(reread.workspacePath, 'E:/AfterSave')
    assert.deepEqual((await readdir(temp)).filter(name => name.endsWith('.tmp')), [])
    assert.deepEqual((await readdir(temp)).sort(), ['state.json', 'state.json.bak'])
  })
})

test('主文件正常再次保存：.bak 成为上一版有效主文件（保留原备份语义）', async () => {
  await withTemp(async (temp, stateFile) => {
    const first = backupRaw()
    first.ai.model = 'first-model'
    const firstText = JSON.stringify(first, null, 2) + '\n'
    await writeFile(stateFile, firstText, 'utf8')
    const logger = collectLogs()
    const store = createStateStore({ stateFile, log: logger.log })
    const next = store.read()
    next.ai.model = 'second-model'
    const saved = store.write(next)
    assert.equal(saved.ai.model, 'second-model')
    assert.equal(await readFile(stateFile + '.bak', 'utf8'), firstText, '.bak 应逐字节等于上一版主文件')
    const onDisk = JSON.parse(await readFile(stateFile, 'utf8'))
    assert.equal(onDisk.ai.model, 'second-model')
    assert.equal(onDisk.features.render, false)
    assert.deepEqual(saved, sanitizeState(onDisk))
    assert.equal(logger.entries.length, 0)
    assert.deepEqual((await readdir(temp)).filter(name => name.endsWith('.tmp')), [])
  })
})

test('备份复制失败：打 warning 但不阻断保存，主文件仍正确写盘', async () => {
  await withTemp(async (temp, stateFile) => {
    const first = backupRaw()
    const firstText = JSON.stringify(first, null, 2) + '\n'
    await writeFile(stateFile, firstText, 'utf8')
    const logger = collectLogs()
    const failingFs = {
      ...nodeFs,
      copyFileSync() {
        const error = new Error('simulated EACCES while copying backup')
        error.code = 'EACCES'
        throw error
      },
    }
    const store = createStateStore({ stateFile, log: logger.log, fs: failingFs })
    const next = store.read()
    next.ai.model = 'saved-despite-backup-failure'
    const saved = store.write(next)
    assert.equal(saved.ai.model, 'saved-despite-backup-failure')
    assert.equal(JSON.parse(await readFile(stateFile, 'utf8')).ai.model, 'saved-despite-backup-failure')
    assert.equal(existsSync(stateFile + '.bak'), false)
    const warnings = logger.warnings()
    assert.ok(warnings.some(line => line.includes('状态备份写入失败') && line.includes('simulated EACCES while copying backup') && line.includes(stateFile)), warnings.join(' | '))
    assert.deepEqual((await readdir(temp)).filter(name => name.endsWith('.tmp')), [])
  })
})

test('主文件与备份都损坏：回退默认值并同时告警两份路径', async () => {
  await withTemp(async (temp, stateFile) => {
    await writeFile(stateFile, 'not-json', 'utf8')
    await writeFile(stateFile + '.bak', '{"version":3,', 'utf8')
    const logger = collectLogs()
    const store = createStateStore({ stateFile, log: logger.log })
    assert.deepEqual(store.read(), defaultState())
    const warnings = logger.warnings()
    assert.ok(warnings.some(line => line.includes(stateFile)), warnings.join(' | '))
    assert.ok(warnings.some(line => line.includes(stateFile + '.bak') && line.includes('备份也已损坏')), warnings.join(' | '))
    assert.ok(warnings.some(line => line.includes('已回退默认状态')), warnings.join(' | '))
  })
})

test('主文件 JSON 合法但清洗失败：同样告警并尝试从有效备份恢复', async () => {
  await withTemp(async (temp, stateFile) => {
    const backup = { good: true }
    const rawBackup = JSON.stringify({ version: 3, workspacePath: 'D:/FromBackupDuringSanitize' })
    await writeFile(stateFile + '.bak', rawBackup, 'utf8')
    await writeFile(stateFile, JSON.stringify(backup), 'utf8')
    const logger = collectLogs()
    const store = createStateStore({
      stateFile,
      log: logger.log,
      sanitize(raw) {
        if (raw.good === true) throw new Error('simulated sanitize failure')
        return sanitizeState(raw)
      },
    })
    const state = store.read()
    assert.equal(state.workspacePath, 'D:/FromBackupDuringSanitize')
    const warnings = logger.warnings()
    assert.ok(warnings.some(line => line.includes('清洗失败：simulated sanitize failure') && line.includes(stateFile)), warnings.join(' | '))
    assert.ok(warnings.some(line => line.includes('已从备份恢复') && line.includes(stateFile + '.bak')), warnings.join(' | '))
  })
})
