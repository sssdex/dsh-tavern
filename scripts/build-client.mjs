#!/usr/bin/env node
/**
 * 构建 lib/client.js：把
 *   vendor/render.client.js（旧 dsh-tavern-render 客户端）
 *   vendor/scene.client.js （旧 dsh-tavern-scene 客户端）
 *   src/client/main.js      （新 UI）
 * 合成一个 __ModuleLoader__ 模块，id 等于包名 @local/dsh-tavern。
 *
 * 两个旧 bundle 的 factory 被取出、做最小「受共享功能开关控制」补丁后内嵌：
 *   · render：scan 入口检查 __tvnFeatures.render；导出 scan 供开关切换时立即重扫
 *   · scene ：refresh 里 allowed 追加 __tvnFeatures.scene；导出 refresh
 * 其余解析器 / 样式 / DOM 叠层逻辑一字不动。
 *
 * 用法：
 *   node scripts/build-client.mjs          重建并写入 lib/client.js
 *   node scripts/build-client.mjs --check  只读校验磁盘产物是否等于当前源码重建结果；漂移时退出码非 0
 * 被测试 import 时只导出函数，不读写任何文件。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const defaultRoot = path.resolve(here, '..')

export const CLIENT_BUNDLE_PATH = ['lib', 'client.js']
export const CLIENT_SOURCE_DIR = ['src', 'client']
// vendor 是只读历史产物，不重写；构建前固定指纹，vendor 被替换时立即失败并给出明确诊断。
export const VENDOR_FINGERPRINTS = Object.freeze({
  'vendor/render.client.js': '4420e7f544b5cbe2212768c8f42b543bd6a3e97990a8477430a9347e181372d1',
  'vendor/scene.client.js': 'ef73c3c39f335744ce69cc00f3a772513c72101e5dbff55bd03c85d649967b21',
})
const CLIENT_INCLUDE_RE = /^[ \t]*\/\/[ \t]*@include[ \t]+(\S+)[ \t]*\r?\n/gm

/**
 * 展开客户端源码里的作用域片段：`// @include ./parts/xxx.js` 会被替换为该文件原文。
 * 片段不是独立模块，它们共享 createTavernClient 的闭包作用域，由构建时按 include 顺序拼回同一函数体。
 * 只允许 src/client 内的相对路径并拒绝循环引用，避免构建期任意读文件。
 */
export function expandClientIncludes(file, { root = defaultRoot, stack = [] } = {}) {
  const base = path.resolve(root)
  const allowedRoot = path.join(base, ...CLIENT_SOURCE_DIR)
  const resolved = path.resolve(file)
  const rel = path.relative(allowedRoot, resolved)
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('client include outside src/client: ' + file)
  if (stack.includes(resolved)) throw new Error('client include cycle: ' + [...stack, resolved].map(item => path.relative(allowedRoot, item)).join(' -> '))
  const raw = fs.readFileSync(resolved, 'utf8')
  // 每次展开用独立 RegExp 实例：嵌套 include 回调里递归调用 replace 时不会共享/重置同一个 g 正则的 lastIndex。
  return raw.replace(new RegExp(CLIENT_INCLUDE_RE.source, CLIENT_INCLUDE_RE.flags), (match, spec) => {
    const target = path.resolve(path.dirname(resolved), spec)
    const targetRel = path.relative(allowedRoot, target)
    if (targetRel === '' || targetRel.startsWith('..') || path.isAbsolute(targetRel)) {
      throw new Error('client include escapes src/client: ' + spec + ' (from ' + path.relative(base, resolved) + ')')
    }
    let fragment
    try { fragment = expandClientIncludes(target, { root: base, stack: [...stack, resolved] }) } catch (error) {
      if (error?.code === 'ENOENT') throw new Error('client include missing: ' + spec + ' (from ' + path.relative(base, resolved) + ')')
      throw error
    }
    return fragment.endsWith('\n') || fragment === '' ? fragment : fragment + '\n'
  })
}

function factoryOf(file) {
  const code = fs.readFileSync(file, 'utf8')
  let registration
  const fakeWindow = { __ModuleLoader__: { load(def) { registration = def } } }
  new Function('window', code)(fakeWindow)
  if (!registration || typeof registration.factory !== 'function') {
    throw new Error('no __ModuleLoader__ factory in ' + file)
  }
  // load({ factory(require) { … } }) 里是方法简写；转成函数表达式才能内嵌调用。
  return registration.factory.toString().replace(/^factory\(/, 'function(')
}

function patchRender(src) {
  const gate = /(const scan = \(\) => \{\n\s*if \(disposed\) return;)/
  if (!gate.test(src)) throw new Error('vendor/render.client.js: scan anchor not found（vendor 已变化：核对 patchRender 锚点并更新 VENDOR_FINGERPRINTS）')
  let out = src.replace(gate,
    '$1\n' +
    '          if (__tvnFeatures.render !== true) {\n' +
    '            for (const body of touched) { try { restoreBody(body); } catch { /* feature off */ } }\n' +
    '            touched.clear();\n' +
    '            releaseScope();\n' +
    '            return;\n' +
    '          }')
  const hook = /return \{ scan \};/
  if (!hook.test(out)) throw new Error('vendor/render.client.js: scan return anchor not found（vendor 已变化：核对 patchRender 锚点并更新 VENDOR_FINGERPRINTS）')
  out = out.replace(hook, '__tvnHooks.renderScan = scan;\n        return { scan };')
  // 开关关闭时选项点击不发送（节点会在重扫时被还原，这里防切换瞬间的点击）。
  const click = /(const choice = target\.closest\('\.tt-choice\[data-tt-send\]'\);\n\s*if \(!choice\) return;)/
  if (!click.test(out)) throw new Error('vendor/render.client.js: choice click anchor not found（vendor 已变化：核对 patchRender 锚点并更新 VENDOR_FINGERPRINTS）')
  out = out.replace(click, '$1\n          if (__tvnFeatures.render !== true) return;')
  return out
}

function patchScene(src) {
  const allowedRe = /const allowed = preset !== null && allowlist\.includes\(preset\)/
  if (!allowedRe.test(src)) throw new Error('vendor/scene.client.js: allowed anchor not found（vendor 已变化：核对 patchScene 锚点并更新 VENDOR_FINGERPRINTS）')
  let out = src.replace(allowedRe, 'const allowed = __tvnFeatures.scene === true && preset !== null && allowlist.includes(preset)')
  const marker = '\n        // 会话列表变化'
  const at = out.indexOf(marker)
  if (at < 0) throw new Error('vendor/scene.client.js: refresh anchor not found（vendor 已变化：核对 patchScene 锚点并更新 VENDOR_FINGERPRINTS）')
  out = out.slice(0, at) + '\n        __tvnHooks.sceneRefresh = refresh\n' + out.slice(at)
  return out
}

/** 在内存中按当前 vendor + src/client/main.js 生成完整 bundle 文本（不写盘）。 */
export function renderClientBundle(root = defaultRoot) {
  const base = path.resolve(root)
  verifyVendorFingerprints(base)
  const renderSrc = patchRender(factoryOf(path.join(base, 'vendor', 'render.client.js')))
  const sceneSrc = patchScene(factoryOf(path.join(base, 'vendor', 'scene.client.js')))
  const mainSrc = expandClientIncludes(path.join(base, 'src', 'client', 'main.js'), { root: base })

  const lines = [
    '/**',
    ' * @local/dsh-tavern —— 客户端统一 bundle（由 scripts/build-client.mjs 生成，勿手改）。',
    ' * 包含：右侧栏角色卡面板、设置页开关、旧 dsh-tavern-render 排版、旧 dsh-tavern-scene 场景背景。',
    ' * 加载契约：window.__ModuleLoader__.load({ id, factory })；id 必须逐字等于 package.json name。',
    ' */',
    ';(() => {',
    '  window.__ModuleLoader__.load({',
    '    id: "@local/dsh-tavern",',
    '    factory(require) {',
    '      "use strict";',
    '      const React = require("react");',
    '      // 未从 Host 读到设置前，排版/场景先保持不接管，避免把「已关闭」误当成开。',
    '      const __tvnFeatures = { presets: true, render: false, scene: false, modelHandoff: false, entries: { leftNav: false, footer: false, guide: false } };',
    '      const __tvnHooks = { renderScan: null, sceneRefresh: null, syncEntries: null };',
    '      const __renderModule = (' + renderSrc + ')(require);',
    '      const __sceneModule = (' + sceneSrc + ')(require);',
    '',
    mainSrc,
    '',
    '      return createTavernClient(React, __renderModule, __sceneModule, __tvnFeatures, __tvnHooks);',
    '    },',
    '  });',
    '})();',
    '',
  ]
  return lines.join('\n')
}

export function clientBundleFile(root = defaultRoot) {
  return path.join(path.resolve(root), ...CLIENT_BUNDLE_PATH)
}

export function sha256Of(data) {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(String(data ?? ''), 'utf8')
  return createHash('sha256').update(buffer).digest('hex')
}

/** vendor 指纹校验：任何字节变化都在进入正则补丁前报错，并带上期望/实际 SHA-256。 */
export function verifyVendorFingerprints(root = defaultRoot) {
  const base = path.resolve(root)
  const checked = {}
  for (const [relative, expected] of Object.entries(VENDOR_FINGERPRINTS)) {
    let buffer
    try { buffer = fs.readFileSync(path.join(base, relative)) } catch (error) {
      throw new Error('vendor 指纹校验失败：无法读取 ' + relative + '（' + String(error?.message ?? error) + '）；期望 sha256 ' + expected)
    }
    const actual = createHash('sha256').update(buffer).digest('hex')
    if (actual !== expected) throw new Error('vendor 指纹不匹配：' + relative + '\n  expected sha256 ' + expected + '\n  actual   sha256 ' + actual + '\n  vendor 已变化：先核对 scripts/build-client.mjs 的 patchRender/patchScene 锚点，再同步更新 VENDOR_FINGERPRINTS')
    checked[relative] = actual
  }
  return checked
}

/** 纯比较：expected 为当前源码重建文本，actual 为磁盘字节（缺失传 null）。 */
export function compareClientBundle(expected, actual) {
  const expectedBuffer = Buffer.isBuffer(expected) ? expected : Buffer.from(String(expected ?? ''), 'utf8')
  const actualBuffer = actual === null || actual === undefined
    ? null
    : (Buffer.isBuffer(actual) ? actual : Buffer.from(String(actual), 'utf8'))
  return {
    ok: actualBuffer !== null && actualBuffer.equals(expectedBuffer),
    expectedSha256: sha256Of(expectedBuffer),
    actualSha256: actualBuffer === null ? null : sha256Of(actualBuffer),
    expectedBytes: expectedBuffer.byteLength,
    actualBytes: actualBuffer === null ? null : actualBuffer.byteLength,
  }
}

/** 只读 freshness 检查：返回比较结果，不写文件、不改 mtime。 */
export function checkClientBundle(root = defaultRoot) {
  const outFile = clientBundleFile(root)
  const expected = renderClientBundle(root)
  let actual = null
  let missing = false
  let readError = ''
  try { actual = fs.readFileSync(outFile) } catch (error) {
    if (error?.code === 'ENOENT') missing = true
    readError = String(error?.message ?? error)
  }
  return { ...compareClientBundle(expected, actual), outFile, missing, readError }
}

function formatStaleMessage(result) {
  const lines = []
  if (result.missing) lines.push('client bundle missing: ' + result.outFile)
  else if (result.actualBytes === null) lines.push('cannot read client bundle: ' + result.outFile + ' (' + result.readError + ')')
  else lines.push('client bundle is out of date: ' + result.outFile)
  lines.push('  expected sha256 ' + result.expectedSha256 + ' (' + result.expectedBytes + ' bytes)')
  lines.push('  actual   sha256 ' + (result.actualSha256 ?? '(none)') + (result.actualBytes === null ? '' : ' (' + result.actualBytes + ' bytes)'))
  lines.push('run: node scripts/build-client.mjs   (or pnpm run build:client)')
  return lines.join('\n')
}

/** CLI 入口；返回退出码，便于测试注入输出流。 */
export function runCli(argv = process.argv.slice(2), { root = defaultRoot, stdout = console.log, stderr = console.error } = {}) {
  try {
    if (argv.includes('--check')) {
      const result = checkClientBundle(root)
      if (!result.ok) {
        stderr(formatStaleMessage(result))
        return 1
      }
      stdout('client bundle ok ' + result.outFile + ' ' + result.actualBytes + ' bytes sha256=' + result.actualSha256)
      return 0
    }
    const outFile = clientBundleFile(root)
    fs.writeFileSync(outFile, renderClientBundle(root), 'utf8')
    stdout('built ' + outFile + ' ' + fs.statSync(outFile).size + ' bytes')
    return 0
  } catch (error) {
    stderr('client bundle build failed: ' + String(error?.message ?? error))
    return 2
  }
}

/** 仅当作为主模块直接运行时才执行 CLI；被 import 时无副作用。 */
export function isDirectRun(metaUrl = import.meta.url, argv1 = process.argv[1]) {
  if (typeof argv1 !== 'string' || argv1 === '') return false
  try {
    const self = path.resolve(fileURLToPath(metaUrl))
    const invoked = path.resolve(argv1)
    return process.platform === 'win32' ? self.toLowerCase() === invoked.toLowerCase() : self === invoked
  } catch { return false }
}

if (isDirectRun()) process.exitCode = runCli()
