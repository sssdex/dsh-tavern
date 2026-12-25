import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateChangelog, checkChangelog } from '../scripts/check-changelog.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

test('发布纪律：当前 package.json 版本有 CHANGELOG 条目且 [Unreleased] 非空', () => {
  const result = checkChangelog({ root })
  assert.equal(result.ok, true, result.errors.join('; '))
  assert.equal(result.version, '1.1.0')
})

test('发布纪律：validateChangelog 拒绝非法版本号、缺失/重复标题、缺日期、空 Unreleased', () => {
  const good = '## [Unreleased]\n\n### Fixed\n- bug\n\n## [1.2.3] - 2026-12-25\n\n### Added\n- x\n'
  assert.deepEqual(validateChangelog('1.2.3', good), [])
  assert.ok(validateChangelog('v1.2.3', good).some(e => e.includes('不是合法语义化版本')))
  assert.ok(validateChangelog('1.2.3', '## [1.2.3] - 2026-12-25\n\n### Added\n- x\n').some(e => e.includes('第一个版本标题必须是 [Unreleased]')))
  assert.ok(validateChangelog('1.2.3', '## [Unreleased]\n\n### Fixed\n- bug\n').some(e => e.includes('缺少当前 package.json 版本 [1.2.3]')))
  assert.ok(validateChangelog('1.2.3', '## [Unreleased]\n- bug\n\n## [1.2.3] - 2026-12-25\n').some(e => e.includes('没有任何 ### 变更条目')))
  assert.ok(validateChangelog('1.2.3', '## [Unreleased]\n\n### Fixed\n- a\n\n## [1.2.3]\n').some(e => e.includes('缺少 YYYY-MM-DD 日期')))
  assert.ok(validateChangelog('1.2.3', '## [Unreleased]\n\n### Fixed\n- a\n\n## [1.2.3] - 2026-12-25\n\n## [1.2.3] - 2026-12-26\n').some(e => e.includes('版本标题重复')))
  assert.deepEqual(validateChangelog('1.2.3', '## [Unreleased]\n'), ['[Unreleased] 段落没有任何 ### 变更条目', 'CHANGELOG.md 缺少当前 package.json 版本 [1.2.3] 的条目'])
})

test('发布纪律：checkChangelog 对缺失/不可解析文件返回错误而不抛异常', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-release-check-'))
  try {
    let result = checkChangelog({ root: temp })
    assert.equal(result.ok, false)
    assert.ok(result.errors[0].includes('无法读取 package.json'))
    await writeFile(join(temp, 'package.json'), '{bad json', 'utf8')
    result = checkChangelog({ root: temp })
    assert.equal(result.ok, false)
    await writeFile(join(temp, 'package.json'), JSON.stringify({ name: 'x', version: '2.0.0' }), 'utf8')
    result = checkChangelog({ root: temp })
    assert.equal(result.ok, false)
    assert.ok(result.errors[0].includes('无法读取 CHANGELOG.md'))
    await writeFile(join(temp, 'CHANGELOG.md'), '## [Unreleased]\n\n### Fixed\n- bug\n', 'utf8')
    result = checkChangelog({ root: temp })
    assert.equal(result.ok, false)
    assert.ok(result.errors.some(e => e.includes('缺少当前 package.json 版本 [2.0.0]')))
    await writeFile(join(temp, 'CHANGELOG.md'), '## [Unreleased]\n\n### Fixed\n- bug\n\n## [2.0.0] - 2026-12-25\n\n### Added\n- y\n', 'utf8')
    result = checkChangelog({ root: temp })
    assert.equal(result.ok, true, result.errors.join('; '))
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
