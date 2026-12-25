import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const source = await readFile(new URL('../vendor/render.client.js', import.meta.url), 'utf8')
let captured = null
vm.runInNewContext(source, { window: { __ModuleLoader__: { load(def) { captured = def } } } })
const renderer = captured.factory()
const t = renderer.__test

class FakeElement {
  constructor(tag, attrs = {}, doc = null) {
    this.tagName = tag.toUpperCase()
    this.attrs = { ...attrs }
    this.children = []
    this.parentElement = null
    this.ownerDocument = doc
    this.isConnected = true
    this._text = undefined
    this._innerHTML = ''
  }
  getAttribute(name) { return Object.hasOwn(this.attrs, name) ? String(this.attrs[name]) : null }
  hasAttribute(name) { return Object.hasOwn(this.attrs, name) }
  setAttribute(name, value) { this.attrs[name] = String(value) }
  removeAttribute(name) { delete this.attrs[name] }
  appendChild(child) {
    if (child.parentElement) {
      const old = child.parentElement
      old.children = old.children.filter(c => c !== child)
    }
    child.parentElement = this
    child.isConnected = true
    this.children.push(child)
    return child
  }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(c => c !== this)
    this.parentElement = null
    this.isConnected = false
  }
  get firstElementChild() { return this.children[0] || null }
  get textContent() { return this._text !== undefined ? this._text : this.children.map(c => c.textContent).join('') }
  set textContent(value) { this._text = String(value) }
  get innerHTML() { return this._innerHTML }
  set innerHTML(value) {
    this._innerHTML = String(value)
    if (this._innerHTML.includes('data-dsh-tavern-render')) {
      const child = new FakeElement('div', { 'data-dsh-tavern-render': '1' }, this.ownerDocument)
      child._innerHTML = this._innerHTML
      this.children = []
      this.appendChild(child)
    } else {
      this.children = []
    }
  }
  matches(selector) {
    const attr = /^\[([\w-]+)\]$/.exec(selector)
    return attr ? this.hasAttribute(attr[1]) : false
  }
  closest(selector) {
    let cur = this
    while (cur) {
      if (cur.matches(selector)) return cur
      cur = cur.parentElement
    }
    return null
  }
  contains(node) {
    let cur = node
    while (cur) {
      if (cur === this) return true
      cur = cur.parentElement
    }
    return false
  }
  descendants() {
    const out = []
    const walk = el => {
      for (const child of el.children) {
        out.push(child)
        walk(child)
      }
    }
    walk(this)
    return out
  }
  querySelectorAll(selector) {
    if (selector === ':scope > [data-dsh-tavern-render]') {
      return this.children.filter(c => c.hasAttribute('data-dsh-tavern-render'))
    }
    return this.descendants().filter(el => el.matches(selector))
  }
}

function makeDom() {
  const doc = { createElement(tag) { return new FakeElement(tag, {}, doc) } }
  const host = new FakeElement('div', { 'data-conversation-session': 'sess-1' }, doc)
  const flow = new FakeElement('div', { 'data-chat-flow-kind': 'assistant-step' }, doc)
  const slot = new FakeElement('div', { 'data-slot': 'conversation.chat.node' }, doc)
  const root = new FakeElement('div', { class: 'xMeOpW_root', 'data-streaming': '' }, doc)
  const body = new FakeElement('div', { class: 'xMeOpW_body' }, doc)
  const markdown = new FakeElement('div', { class: '_markdown_rve47_5' }, doc)
  const reasoning = new FakeElement('div', { 'data-turn-process-inline': '' }, doc)
  const reasoningSummary = new FakeElement('span', { class: 'summary', 'data-streaming': '' }, doc)
  host.appendChild(flow)
  flow.appendChild(slot)
  slot.appendChild(root)
  root.appendChild(body)
  body.appendChild(reasoning)
  reasoning.appendChild(reasoningSummary)
  body.appendChild(markdown)
  const ctx = {
    sessions: {
      binding(id) {
        assert.equal(id, 'sess-1')
        return { session: { projections: { faceOf(name) { assert.equal(name, 'agentPreset'); return { getSnapshot() { return 'tavern-play' } } } } } }
      },
    },
  }
  return { doc, host, flow, root, body, markdown, reasoningSummary, ctx, cfg: { enabled: true, presets: ['tavern-play'], minSpeech: 1 } }
}

test('流式DOM：第一个正文片段就接管并在同一节点上增量更新，结束后收敛为最终排版', () => {
  const { body, flow, root, markdown, reasoningSummary, ctx, cfg } = makeDom()

  markdown.textContent = '午后的光落在桌面，房间里一时很安静'
  let found = t.findBodyIn(flow)
  assert.ok(found, 'streaming markdown container should be found')
  assert.equal(found.streaming, true)
  assert.equal(found.body, body)
  assert.equal(found.textHost, markdown)
  assert.equal(reasoningSummary.closest('[data-turn-process-inline]') !== null, true)

  let outcome = t.renderInto(found, cfg, ctx)
  assert.equal(outcome, 'rendered')
  assert.equal(body.getAttribute('data-tt-body'), '1')
  assert.equal(body.getAttribute('data-tt-done'), '1')
  assert.equal(body.getAttribute('data-tt-streaming'), '1')
  assert.equal(body.getAttribute('data-tt-syntax'), 'plain')
  const painted = body.children.find(c => c.hasAttribute('data-dsh-tavern-render'))
  assert.ok(painted)
  assert.match(painted.innerHTML, /午后的光落在桌面/)
  assert.equal(body.children.filter(c => c.hasAttribute('data-dsh-tavern-render')).length, 1)

  markdown.textContent = '午后的光落在桌面，房间里一时很安静。\n\n“你来了。”她轻声说。\n\n<details><summary>状态面板</summary><p><strong>好感:</strong> 12'
  found = t.findBodyIn(flow)
  outcome = t.renderInto(found, cfg, ctx)
  assert.equal(outcome, 'rendered')
  const paintedAgain = body.children.find(c => c.hasAttribute('data-dsh-tavern-render'))
  assert.equal(paintedAgain, painted, 'streaming deltas update the same painted node')
  assert.match(paintedAgain.innerHTML, /你来了/)
  assert.match(paintedAgain.innerHTML, /状态面板/)
  assert.match(paintedAgain.innerHTML, /tt-panel/)
  assert.equal(body.getAttribute('data-tt-streaming'), '1')

  root.removeAttribute('data-streaming')
  markdown.setAttribute('data-text-interaction-source', '')
  markdown.textContent = '午后的光落在桌面，房间里一时很安静。\n\n“你来了。”她轻声说。\n\n<details><summary>状态面板</summary><p><strong>好感:</strong> 12</p></details>'
  found = t.findBodyIn(flow)
  assert.equal(found.streaming, false)
  outcome = t.renderInto(found, cfg, ctx)
  assert.equal(outcome, 'rendered')
  const finalPainted = body.children.find(c => c.hasAttribute('data-dsh-tavern-render'))
  assert.equal(finalPainted, painted)
  assert.equal(body.getAttribute('data-tt-streaming'), null)
  assert.equal(body.getAttribute('data-tt-syntax'), 'rawhtml')
  assert.match(finalPainted.innerHTML, /tt-panel/)
  assert.match(finalPainted.innerHTML, /好感/)
  assert.equal(finalPainted.innerHTML.includes('tt-panel'), true)
})

test('流式DOM：若最终仍是不符合闸4的普通文本，结束时还原原生节点，不留下半成品排版', () => {
  const { body, flow, root, markdown, ctx, cfg } = makeDom()
  markdown.textContent = '普通回复的开头'
  let outcome = t.renderInto(t.findBodyIn(flow), cfg, ctx)
  assert.equal(outcome, 'rendered')
  assert.ok(body.children.some(c => c.hasAttribute('data-dsh-tavern-render')))

  root.removeAttribute('data-streaming')
  markdown.setAttribute('data-text-interaction-source', '')
  markdown.textContent = '普通回复的开头，后面没有酒馆特殊格式。'
  outcome = t.renderInto(t.findBodyIn(flow), cfg, ctx)
  assert.equal(outcome, 'restored')
  assert.equal(body.children.some(c => c.hasAttribute('data-dsh-tavern-render')), false)
  assert.equal(body.getAttribute('data-tt-body'), null)
  assert.equal(body.getAttribute('data-tt-done'), null)
  assert.equal(body.getAttribute('data-tt-streaming'), null)
  assert.equal(body.children.includes(markdown), true)
})
