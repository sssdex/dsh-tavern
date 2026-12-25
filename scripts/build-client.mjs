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
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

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
  if (!gate.test(src)) throw new Error('render: scan anchor not found')
  let out = src.replace(gate,
    '$1\n' +
    '          if (__tvnFeatures.render !== true) {\n' +
    '            for (const body of touched) { try { restoreBody(body); } catch { /* feature off */ } }\n' +
    '            touched.clear();\n' +
    '            releaseScope();\n' +
    '            return;\n' +
    '          }')
  const hook = /return \{ scan \};/
  if (!hook.test(out)) throw new Error('render: scan return anchor not found')
  out = out.replace(hook, '__tvnHooks.renderScan = scan;\n        return { scan };')
  // 开关关闭时选项点击不发送（节点会在重扫时被还原，这里防切换瞬间的点击）。
  const click = /(const choice = target\.closest\('\.tt-choice\[data-tt-send\]'\);\n\s*if \(!choice\) return;)/
  if (!click.test(out)) throw new Error('render: choice click anchor not found')
  out = out.replace(click, '$1\n          if (__tvnFeatures.render !== true) return;')
  return out
}

function patchScene(src) {
  const allowedRe = /const allowed = preset !== null && allowlist\.includes\(preset\)/
  if (!allowedRe.test(src)) throw new Error('scene: allowed anchor not found')
  let out = src.replace(allowedRe, 'const allowed = __tvnFeatures.scene === true && preset !== null && allowlist.includes(preset)')
  const marker = '\n        // 会话列表变化'
  const at = out.indexOf(marker)
  if (at < 0) throw new Error('scene: refresh anchor not found')
  out = out.slice(0, at) + '\n        __tvnHooks.sceneRefresh = refresh\n' + out.slice(at)
  return out
}

const renderSrc = patchRender(factoryOf(path.join(root, 'vendor', 'render.client.js')))
const sceneSrc = patchScene(factoryOf(path.join(root, 'vendor', 'scene.client.js')))
const mainSrc = fs.readFileSync(path.join(root, 'src', 'client', 'main.js'), 'utf8')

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
const outFile = path.join(root, 'lib', 'client.js')
fs.writeFileSync(outFile, lines.join('\n'), 'utf8')
console.log('built', outFile, fs.statSync(outFile).size, 'bytes')
