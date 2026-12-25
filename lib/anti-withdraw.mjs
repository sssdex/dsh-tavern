/**
 * Anti-withdraw ("防撤回") stream guard.
 *
 * Some providers finish a normal-looking text reply and then terminate the
 * stream with a content-safety refusal (DeepSeek Messages: stop_reason
 * "refusal" after the text blocks, reported by the adapter as CONTENT_REFUSED;
 * OpenAI-compatible gateways: finish_reason "content_filter"). The DSH agent
 * loop treats that terminal failure as an aborted attempt and discards the
 * already streamed blocks.
 *
 * This wrapper forwards every chunk unchanged. Only when a stream ends in a
 * recognised content-review failure after emitting non-whitespace reply text
 * (and no tool call), it replaces that terminal failure with a normal stop so
 * the host commits the text the model already produced. It never invents text,
 * never retries the model, and never touches aborts or other errors.
 */

export const REVIEW_FAILURE_CODES = Object.freeze([
  'CONTENT_REFUSED',
  'CONTENT_FILTERED',
  'CONTENT_FILTER',
  'CONTENT_BLOCKED',
])

const REVIEW_MESSAGE = /(?:^|[^a-z])(CONTENT_REFUSED|CONTENT_FILTERED|CONTENT_FILTER|CONTENT_BLOCKED)(?:[^a-z]|$)|finish[_ ]?reason\s*[:=]?\s*['"]?content[_ -]?filter|content[_ -]?filter(?:ed|ing)?\b|content[_ -]?safety(?:\s+review)?|refused to answer under (?:its|the) content|content moderation|sensitive content|内容(?:安全)?审核|审核(?:拒绝|未通过|不通过)/i

/** True when a thrown error or a finish failure denotes provider content review. */
export function isContentReviewFailure(value) {
  if (!value || typeof value !== 'object') return false
  const code = String(value.code ?? value.failure?.code ?? value.cause?.code ?? '')
  if (REVIEW_FAILURE_CODES.includes(code)) return true
  const message = String(value.message ?? value.failure?.message ?? '')
  return REVIEW_MESSAGE.test(message) || REVIEW_MESSAGE.test(code)
}

/** True when a finish chunk is an error terminal caused by content review. */
export function isContentReviewFinish(chunk) {
  if (!chunk || typeof chunk !== 'object' || chunk.type !== 'finish') return false
  const reason = chunk.reason
  if (!reason || typeof reason !== 'object' || reason.kind !== 'error') return false
  return isContentReviewFailure(reason.failure ?? reason)
}

export function antiWithdrawEnabled(rawConfig) {
  const value = rawConfig && typeof rawConfig.get === 'function' ? rawConfig.get() : rawConfig
  const setting = value && typeof value === 'object' && 'antiWithdraw' in value ? value.antiWithdraw : undefined
  const unwrapped = setting && typeof setting.get === 'function' ? setting.get() : setting
  return unwrapped !== false
}

/**
 * Wrap a StreamChunk async iterable. All chunks pass through in order.
 * Returns the number of visible non-whitespace characters preserved via hooks.
 */
export async function* keepReplyThroughReview(stream, hooks = {}) {
  let textChars = 0
  let replyChars = 0
  let reasoningChars = 0
  let sawToolCall = false

  const salvageable = () => replyChars > 0 && !sawToolCall
  const kept = () => {
    try {
      hooks.onKept?.({ textChars, replyChars, reasoningChars, reason: 'content-review' })
    } catch {
      // Observability hooks must never break the stream.
    }
  }

  try {
    for await (const chunk of stream) {
      if (chunk && typeof chunk === 'object') {
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
          textChars += chunk.text.length
          replyChars += chunk.text.replace(/\s+/g, '').length
        } else if (chunk.type === 'reasoning-delta' && typeof chunk.text === 'string') {
          reasoningChars += chunk.text.length
        } else if (chunk.type === 'tool-call-delta' || chunk.type === 'tool-call' || chunk.type === 'tool-use') {
          sawToolCall = true
        } else if (chunk.type === 'block-end' && chunk.block?.type === 'tool-call') {
          sawToolCall = true
        } else if (chunk.type === 'finish' && isContentReviewFinish(chunk)) {
          if (!salvageable()) {
            yield chunk
            return
          }
          kept()
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
      }
      yield chunk
    }
  } catch (error) {
    if (!isContentReviewFailure(error) || !salvageable()) throw error
    kept()
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
