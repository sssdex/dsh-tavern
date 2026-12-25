import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assistantEventText, buildSessionCheckpoints, userEventText, previewText } from '../lib/rewind.mjs'

function ev(seq, type, data, time = 1700000000000 + seq) { return { seq, type, data, time } }

test('检查点：只收正常完成的轮次，忽略注入消息，并把下一轮用户原话挂到当前检查点', () => {
  const events = [
    ev(0, 'session', { id: 's1' }),
    ev(1, 'model/selection', { provider: 'p', model: 'm' }),
    ev(2, 'turn/start', { turn: 1 }),
    ev(3, 'user/message', { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '注入的目录提示' }] }),
    ev(4, 'user/message', { source: { kind: 'user', rpcId: 'r1' }, content: [{ type: 'text', text: '第一句  用户消息' }] }),
    ev(5, 'assistant/message', { turn: 1, step: 1, stream: [
      { type: 'chunk', chunk: { type: 'block-start', index: 0, blockType: 'reasoning' } },
      { type: 'reasoning-chunks', texts: ['这是思考，不是正文'] },
      { type: 'chunk', chunk: { type: 'block-start', index: 1, blockType: 'text' } },
      { type: 'text-chunks', texts: ['第一轮', '回复'] },
    ] }),
    ev(6, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    ev(7, 'turn/start', { turn: 2 }),
    ev(8, 'user/message', { source: { kind: 'user', rpcId: 'r2' }, content: [{ type: 'text', text: '第二句' }] }),
    ev(9, 'assistant/message', { turn: 2, step: 1, stream: [{ type: 'text-chunks', texts: ['第二轮回复'] }] }),
    ev(10, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
    ev(11, 'turn/start', { turn: 3 }),
    ev(12, 'user/message', { source: { kind: 'user', rpcId: 'r3' }, content: [{ type: 'text', text: '第三句' }] }),
    ev(13, 'turn/end', { turn: 3, reason: { kind: 'error' } }),
  ]
  const out = buildSessionCheckpoints(events)
  assert.equal(out.startSeq, 1)
  assert.equal(out.firstUserText, '第一句  用户消息')
  assert.equal(out.checkpoints.length, 2)
  assert.equal(out.checkpoints[0].turn, 1)
  assert.equal(out.checkpoints[0].seq, 6)
  assert.equal(out.checkpoints[0].assistantPreview, '第一轮回复')
  assert.equal(out.checkpoints[0].nextUserText, '第二句')
  assert.equal(out.checkpoints[1].turn, 2)
  assert.equal(out.checkpoints[1].seq, 10)
  assert.equal(out.checkpoints[1].nextUserText, '第三句', '下一轮即使失败/未完成，也应把它的用户原话作为重发草稿')
})

test('检查点：会话开头截点为第一个 turn/start 的前一个事件；没有 turn/start 时为空', () => {
  const out = buildSessionCheckpoints([
    ev(0, 'session', {}), ev(1, 'turn/start', { turn: 1 }), ev(2, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '开始' }] }),
  ])
  assert.equal(out.startSeq, 0)
  assert.equal(out.checkpoints.length, 0)
  assert.equal(out.firstUserText, '开始')
  const empty = buildSessionCheckpoints([ev(0, 'session', {})])
  assert.equal(empty.startSeq, null)
  assert.deepEqual(empty.checkpoints, [])
})

test('文本提取：只取实际用户输入与 assistant 正文块，不把思考/工具块或注入当回复', () => {
  assert.equal(userEventText({ source: { kind: 'ptc-mode' }, content: [{ type: 'text', text: '注入' }] }), '')
  assert.equal(userEventText({ source: { kind: 'user-rpc' }, content: [{ type: 'text', text: '真实输入' }] }), '真实输入')
  const text = assistantEventText({ stream: [
    { type: 'reasoning-chunks', texts: ['internal'] },
    { type: 'tool-call-chunks', texts: ['{"a":1}'] },
    { type: 'chunk', chunk: { type: 'block-end', block: { type: 'text', text: '尾巴' } } },
  ] })
  assert.equal(text, '尾巴')
  assert.equal(assistantEventText({ message: { content: [{ type: 'text', text: '备用消息体' }] } }), '备用消息体')
  assert.equal(previewText('a\n  b  c', 5), 'a b c')
  assert.equal(previewText('abcdef', 5), 'abcd…')
})
