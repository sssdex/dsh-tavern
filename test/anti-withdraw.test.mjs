import test from 'node:test'
import assert from 'node:assert/strict'

import { antiWithdrawEnabled, isContentReviewFailure, isContentReviewFinish, keepReplyThroughReview } from '../lib/anti-withdraw.mjs'

async function* source(chunks, error) {
  for (const chunk of chunks) yield chunk
  if (error) throw error
}
async function collect(iterable) {
  const out = []
  for await (const chunk of iterable) out.push(chunk)
  return out
}
const refusal = () => Object.assign(new Error('DeepSeek refused to answer under its content safety review: blocked'), { code: 'CONTENT_REFUSED' })
const text = { type: 'text-delta', index: 0, text: '已经写完的正文' }
const blockEnd = { type: 'block-end', index: 0, block: { type: 'text', text: '已经写完的正文' } }
const usage = { type: 'usage', usage: { inputTokens: 10, outputTokens: 7 } }

test('CONTENT_REFUSED after a complete text stream is turned into a normal stop', async () => {
  const kept = []
  const out = await collect(keepReplyThroughReview(source([text, blockEnd, usage], refusal()), { onKept: (info) => kept.push(info) }))
  assert.deepEqual(out, [text, blockEnd, usage, { type: 'finish', reason: { kind: 'stop' } }])
  assert.equal(kept.length, 1)
  assert.equal(kept[0].textChars, '已经写完的正文'.length)
  assert.equal(kept[0].reason, 'content-review')
})

test('an error finish chunk from content_filter is replaced only after visible reply text', async () => {
  const finish = { type: 'finish', reason: { kind: 'error', failure: { code: 'PI_AI_ERROR', message: 'Provider finish_reason: content_filter' } } }
  const out = await collect(keepReplyThroughReview(source([{ type: 'text-delta', index: 0, text: 'Partial reply' }, finish])))
  assert.deepEqual(out.at(-1), { type: 'finish', reason: { kind: 'stop' } })
  assert.equal(out[0].text, 'Partial reply')
})

test('a refusal with no reply text is left untouched so the host can retry or report it', async () => {
  await assert.rejects(collect(keepReplyThroughReview(source([], refusal()))), (error) => error.code === 'CONTENT_REFUSED')
  const finish = { type: 'finish', reason: { kind: 'error', failure: { code: 'CONTENT_FILTERED', message: 'blocked' } } }
  const out = await collect(keepReplyThroughReview(source([{ type: 'reasoning-delta', index: 0, text: 'thinking' }, finish])))
  assert.deepEqual(out.at(-1), finish)
})

test('ordinary errors, aborts, and interrupted tool calls are not rewritten', async () => {
  const other = Object.assign(new Error('rate limited'), { code: 'RATE_LIMIT' })
  await assert.rejects(collect(keepReplyThroughReview(source([text], other))), (error) => error.code === 'RATE_LIMIT')
  await assert.rejects(collect(keepReplyThroughReview(source([
    text,
    { type: 'tool-call-delta', index: 1, id: 't1', name: 'bash', argumentsDelta: '{"command":' },
  ], refusal()))), (error) => error.code === 'CONTENT_REFUSED')
  const aborted = { type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'user aborted' } } }
  const out = await collect(keepReplyThroughReview(source([text, aborted])))
  assert.deepEqual(out.at(-1), aborted)
})

test('review detection covers codes and provider wordings without matching normal stops', () => {
  assert.equal(isContentReviewFailure(refusal()), true)
  assert.equal(isContentReviewFailure({ code: 'CONTENT_FILTERED' }), true)
  assert.equal(isContentReviewFailure({ message: 'Provider finish_reason: content_filter' }), true)
  assert.equal(isContentReviewFailure({ failure: { code: 'PI_AI_ERROR', message: 'Provider finish_reason: content_filter' } }), true)
  assert.equal(isContentReviewFailure({ code: 'RATE_LIMIT', message: 'too many requests' }), false)
  assert.equal(isContentReviewFinish({ type: 'finish', reason: { kind: 'stop' } }), false)
  assert.equal(isContentReviewFinish({ type: 'finish', reason: { kind: 'error', failure: { code: 'CONTENT_REFUSED', message: 'refused' } } }), true)
})

test('antiWithdraw defaults on and can be switched off explicitly', () => {
  assert.equal(antiWithdrawEnabled({}), true)
  assert.equal(antiWithdrawEnabled({ antiWithdraw: true }), true)
  assert.equal(antiWithdrawEnabled({ antiWithdraw: false }), false)
  assert.equal(antiWithdrawEnabled({ get: () => ({ antiWithdraw: false }) }), false)
})
