import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const source = await readFile(new URL('../vendor/render.client.js', import.meta.url), 'utf8')
let captured = null
vm.runInNewContext(source, { window: { __ModuleLoader__: { load(def) { captured = def } } } })
const renderer = captured.factory()
const t = renderer.__test

test('无外壳的角色卡状态面板：正文 → details 面板 → 编号选项按原顺序解析并接管', () => {
  const raw = [
    '庙外风雨交加，你听见远处传来一声极轻的枯枝断裂。',
    '',
    '“别出声。”她压低声音说，*手指攥紧了剑柄*。',
    '',
    "<details class='status_panel_modern_tech' open>",
    "<summary style='color: #40E0D0; font-weight: bold; cursor: pointer;'>❖ 穿越者状态面板 ❖</summary>",
    "<div style='border: 1px solid #40E0D0; padding: 10px; background-color: rgba(10, 25, 47, 0.85);'>",
    '    <p><strong>姓名:</strong> 你</p>',
    '    <p><strong>当前状态:</strong> 健康</p>',
    '    <p><strong>武学:</strong> 无</p>',
    '</div>',
    '</details>',
    '',
    '<details class="status_panel_modern_tech">',
    '<summary>❖ 在场人物 ❖</summary>',
    '<div>',
    '    <p> • <strong>田青文:</strong> 孤身一人，受伤，对你抱有警惕。</p>',
    '</div>',
    '</details>',
    '',
    '---',
    '选择你的下一步行动：',
    '1. 检查门窗是否安全。',
    '2. 替她包扎伤口。',
    '3. 去门外看看追兵。',
    '4. 先问她发生了什么。',
    '5. 把门杠抵在门上。',
    '6. 找些干柴添火。',
    '7. 观察神龛后的暗格。',
    '8. 检查她的佩剑。',
    '9. 闭目调息感知内力。',
    '10. 回忆穿越前的线索。',
  ].join('\n')

  const parsed = t.parseMessage(raw)
  assert.equal(parsed.kind, 'structured')
  assert.equal(parsed.syntax, 'rawhtml')
  assert.deepEqual(Array.from(parsed.blocks, b => b.type), ['prose', 'panel', 'panel', 'choices'])
  assert.equal(parsed.blocks[1].variant, 'html')
  assert.equal(parsed.blocks[1].title, '❖ 穿越者状态面板 ❖')
  assert.deepEqual(Array.from(parsed.blocks[1].rows.slice(0, 2), r => ({ label: r.label, value: r.value })), [
    { label: '姓名', value: '你' },
    { label: '当前状态', value: '健康' },
  ])
  assert.equal(parsed.blocks[2].title, '❖ 在场人物 ❖')
  assert.match(parsed.blocks[2].rows[0].label, /田青文/)
  assert.equal(parsed.blocks[3].items.length, 10)
  assert.equal(parsed.blocks[3].items[0], '检查门窗是否安全。')
  assert.equal(parsed.blocks[3].items[9], '回忆穿越前的线索。')

  assert.equal(t.isAcceptable(parsed), true)
  assert.equal(t.passesThreshold(parsed, { minSpeech: 1 }), true)
  const html = t.renderMessage(parsed)
  assert.match(html, /^<div class="tt-root"[^>]*data-tt-syntax="rawhtml"/)
  assert.equal((html.match(/class="tt-panel"/g) || []).length, 2)
  assert.equal((html.match(/class="tt-row-label"/g) || []).length >= 4, true)
  assert.equal((html.match(/class="tt-choice"/g) || []).length, 10)
  assert.equal((html.match(/data-tt-send=/g) || []).length, 10)
  assert.equal(html.includes('&lt;details'), false)
  assert.equal(html.includes('<details'), false)
  assert.equal(html.includes('status_panel_modern_tech'), false)
  assert.ok(html.indexOf('tt-prose') < html.indexOf('穿越者状态面板'))
  assert.ok(html.indexOf('穿越者状态面板') < html.indexOf('class="tt-choices"'))

  // 面板文本只能作为转义后的数据进入输出，不能注入标签或事件
  const evil = raw.replace('健康', '<img src=x onerror=alert(1)><script>alert(2)</script>')
  const evilHtml = t.renderMessage(t.parseMessage(evil))
  assert.equal(evilHtml.includes('<img'), false)
  assert.equal(evilHtml.includes('<script'), false)
  assert.equal(evilHtml.includes('onerror=alert'), false)
})

test('无外壳的其他状态格式：状态 JSON 代码块 / 自定义容器可渲染，普通 loose 仍不接管', () => {
  const fenced = ['先记下当前状况。', '', '```json', '{"好感": 62, "情绪": "紧张", "地点": "山神庙"}', '```'].join('\n')
  const fp = t.parseMessage(fenced)
  assert.equal(fp.syntax, 'rawhtml')
  assert.deepEqual(Array.from(fp.blocks, b => b.type), ['prose', 'panel'])
  assert.equal(fp.blocks[1].variant, 'code')
  assert.ok(fp.blocks[1].rows.some(r => r.label === '好感' && r.value === '62'))
  assert.equal(t.isAcceptable(fp), true)
  assert.match(t.renderMessage(fp), /tt-panel/)

  const custom = ['<yugikoData>', '<statusData>', '情绪|平静', '行为|观察窗外', '</statusData>', '</yugikoData>'].join('\n')
  const cp = t.parseMessage(custom)
  assert.equal(cp.syntax, 'rawhtml')
  assert.equal(cp.blocks.some(b => b.type !== 'prose'), true)
  assert.ok(t.renderMessage(cp).length > 0)

  // 没有特殊格式指纹的普通回复仍保持 loose，闸 4 拒绝接管
  const ordinary = '她说：“今天天气不错。” *她笑了一下*'
  const loose = t.parseMessage(ordinary)
  assert.equal(loose.syntax, 'loose')
  assert.equal(t.isAcceptable(loose), false)
  // 只在说明文字里提到 details 标签、没有真正面板的消息，也不能被当面板接管
  const mention = '写文档时说明一下 <details> 标签的用途。'
  const mp = t.parseMessage(mention)
  assert.notEqual(mp.syntax, 'rawhtml')
  assert.equal(t.isAcceptable(mp), false)
  // 围栏代码里的 HTML 示例不应被误认成角色卡面板
  const codeExample = ['示例：', '```html', '<details><summary>demo</summary><p>hello</p></details>', '```'].join('\n')
  const ep = t.parseMessage(codeExample)
  assert.notEqual(ep.syntax, 'rawhtml')
})

test('流式开场：TRS 正文还没出现对白时就先解析成正文块，结束后仍按原阈值收敛', () => {
  const partial = '<scene><prose>夜色压下来，窗外的雨还没停，她垂着眼没有开口'
  const strict = t.parseMessage(partial)
  assert.equal(strict.syntax, 'trs')
  assert.equal(t.passesThreshold(strict, { minSpeech: 1 }), false)
  const live = t.parseStreamingMessage(partial)
  assert.equal(live.kind, 'structured')
  assert.equal(live.syntax, 'trs')
  assert.equal(live.blocks[0].type, 'prose')
  assert.equal(t.passesThreshold(live, { minSpeech: 1 }, true), true)
  assert.equal(t.passesThreshold(live, { minSpeech: 1 }), false)
  const html = t.renderMessage(live)
  assert.match(html, /data-tt-syntax="trs"/)
  assert.match(html, /tt-prose/)
  assert.match(html, /窗外的雨还没停/)
})

test('流式开场：未闭合 details 临时补齐后先渲染正文与状态面板，不把临时闭合写回正文', () => {
  const partial = '风从门缝钻进来。\n\n<details><summary>状态面板</summary><p><strong>好感:</strong> 10'
  assert.notEqual(t.parseMessage(partial).syntax, 'rawhtml')
  const balanced = t.balanceStreamingMarkup(partial)
  assert.match(balanced, /<\/details>$/)
  assert.equal(partial.endsWith('</details>'), false)
  const live = t.parseStreamingMessage(partial)
  assert.equal(live.kind, 'structured')
  assert.equal(live.syntax, 'rawhtml')
  assert.deepEqual(Array.from(live.blocks, b => b.type), ['prose', 'panel'])
  assert.equal(t.isAcceptable(live), true)
  assert.equal(t.passesThreshold(live, { minSpeech: 1 }, true), true)
  const html = t.renderMessage(live)
  assert.match(html, /tt-prose/)
  assert.match(html, /tt-panel/)
  assert.match(html, /状态面板/)
  assert.match(html, /好感/)
})

test('流式开场：只有旁白、没有标签或对白时先按可见正文显示；结束后的严格闸仍拒绝普通 loose', () => {
  const early = '午后的光落在桌面，房间里一时很安静'
  const live = t.parseStreamingMessage(early)
  assert.equal(live.kind, 'structured')
  assert.equal(live.syntax, 'plain')
  assert.equal(t.isAcceptable(live), false)
  assert.equal(t.passesThreshold(live, { minSpeech: 1 }, true), true)
  const html = t.renderMessage(live)
  assert.match(html, /tt-prose/)
  assert.match(html, /午后的光落在桌面/)

  const finalLoose = t.parseMessage('她说：“今天天气不错。” *她笑了一下*')
  assert.equal(finalLoose.syntax, 'loose')
  assert.equal(t.isAcceptable(finalLoose), false)
})
