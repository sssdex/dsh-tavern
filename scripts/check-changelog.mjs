#!/usr/bin/env node
/**
 * 发布纪律检查：package.json 必须是合法语义化版本，CHANGELOG.md 必须有 [Unreleased] 段落与当前版本条目，
 * 且版本标题不重复。只读校验，不修改版本号、不打包、不提交。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const defaultRoot = path.resolve(here, '..')
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

export function validateChangelog(pkgVersion, text, pkgName = 'package') {
  const errors = []
  if (typeof pkgVersion !== 'string' || !SEMVER_RE.test(pkgVersion)) errors.push(pkgName + ' version 不是合法语义化版本：' + String(pkgVersion))
  if (typeof text !== 'string' || text.trim() === '') return [...errors, 'CHANGELOG.md 为空或不可读']
  const headings = [...text.matchAll(/^## \[([^\]]+)\](?: - (\d{4}-\d{2}-\d{2}))?\s*$/gm)].map(match => ({ label: match[1], date: match[2] || '', index: match.index }))
  if (headings.length === 0) return [...errors, 'CHANGELOG.md 缺少形如 ## [Unreleased] / ## [1.0.0] - YYYY-MM-DD 的版本标题']
  if (headings[0].label !== 'Unreleased') errors.push('CHANGELOG.md 第一个版本标题必须是 [Unreleased]，实际是 [' + headings[0].label + ']')
  if (headings[0].label === 'Unreleased' && headings[0].date !== '') errors.push('[Unreleased] 不应带发布日期')
  const seen = new Set()
  for (const heading of headings) {
    if (seen.has(heading.label)) errors.push('CHANGELOG.md 版本标题重复：[' + heading.label + ']')
    seen.add(heading.label)
    if (heading.label === 'Unreleased') continue
    if (!SEMVER_RE.test(heading.label)) errors.push('CHANGELOG.md 版本标题不是语义化版本：[' + heading.label + ']')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(heading.date)) errors.push('CHANGELOG.md 版本 [' + heading.label + '] 缺少 YYYY-MM-DD 日期')
  }
  if (headings[0].label === 'Unreleased') {
    const body = text.slice(headings[0].index).split('\n').slice(1).join('\n')
    if (!/^###\s+\S+/m.test(body.split(/^## \[/m)[0] || '')) errors.push('[Unreleased] 段落没有任何 ### 变更条目')
  }
  if (typeof pkgVersion === 'string' && !seen.has(pkgVersion)) errors.push('CHANGELOG.md 缺少当前 package.json 版本 [' + pkgVersion + '] 的条目')
  return errors
}

export function checkChangelog({ root = defaultRoot, packageFile = 'package.json', changelogFile = 'CHANGELOG.md' } = {}) {
  const base = path.resolve(root)
  let pkg
  try { pkg = JSON.parse(fs.readFileSync(path.join(base, packageFile), 'utf8')) } catch (error) {
    return { ok: false, errors: ['无法读取 ' + packageFile + '：' + String(error?.message ?? error)], version: '' }
  }
  let text
  try { text = fs.readFileSync(path.join(base, changelogFile), 'utf8') } catch (error) {
    return { ok: false, errors: ['无法读取 ' + changelogFile + '：' + String(error?.message ?? error)], version: String(pkg?.version ?? '') }
  }
  const errors = validateChangelog(pkg?.version, text, pkg?.name || 'package')
  return { ok: errors.length === 0, errors, version: String(pkg?.version ?? '') }
}

function isDirectRun(argv1 = process.argv[1]) {
  if (typeof argv1 !== 'string' || argv1 === '') return false
  const self = path.resolve(fileURLToPath(import.meta.url))
  const invoked = path.resolve(argv1)
  return process.platform === 'win32' ? self.toLowerCase() === invoked.toLowerCase() : self === invoked
}

if (isDirectRun()) {
  const result = checkChangelog({ root: defaultRoot })
  if (!result.ok) {
    for (const error of result.errors) console.error('changelog check failed: ' + error)
    process.exitCode = 1
  } else {
    console.log('changelog OK version=' + result.version + ' (Unreleased + [' + result.version + '])')
  }
}
