/**
 * M2 楼层投影与消息操作规划：纯函数、零外部依赖、无 I/O、不读时间、不修改输入。
 *
 * 固定算法（Host 与测试都依赖这些约定）：
 * - 事件按整数 seq 升序稳定排序；缺少合法 seq 的条目忽略，但所有合法事件（含会话头、注入、工具事件）
 *   的 seq 都参与 boundaryBeforeSeq / startSeq / lastSeq 计算。
 * - turn/start 开 turn；没有 turn/start 的旧格式用 data.turn，缺失时隐式递增分配未占用的 turn。
 * - 每个 turn 至多一个楼层；只有含非空真实用户文本（source.kind 为 user/user-rpc）的 turn 才成为楼层。
 *   同 turn 多条真实用户文本按出现顺序用 '\n\n' 拼接，user.seq/time 取最后一条（此时全部输入已出现，
 *   edit-assistant 的 inclusive forkAtSeq=user.seq 才能保留全部原输入）；旧格式无 turn/start 时边界仍按
 *   首条真实用户 seq 计算。
 * - 助手候选只取 assistant/message：最终正文优先取 data.message.content 的 text 块（其次 data.content），
 *   仅当消息体缺失时才用旧格式 stream 兜底；非空候选按 seq 记入 replies，assistant 取最后一条非空候选。
 *   interrupted:true 的半截回复保留并标注 interrupted。assistant/attempt 不是可见回复，忽略。
 * - 状态：turn/end reason.kind completed→completed、aborted→interrupted、error→failed，其它非空 kind 原样作
 *   status；有 turn/end 但缺失 reason→incomplete；无 turn/end 的最后一个 turn→running，更早的未结束 turn→incomplete。
 *   floor.reason 保留原始 reason.kind（缺失时为 'incomplete'）。
 * - boundaryBeforeSeq：turn/start 之前（旧格式为该 turn 首条真实用户之前）最近一个实际存在的更小 seq；
 *   不存在更小 seq 时，若事件含 seq 0 返回 0 作为哨兵，否则 null。startSeq 用同一规则作用于首个 turn/start；
 *   完全没有 turn/start 的旧格式 startSeq=null。
 * - messages 只渲染每楼一条合并用户消息与最终助手正文；id 固定为 `user:<floor>:<seq>` / `assistant:<floor>:<seq>`，
 *   final 对两者均为 true（都是该楼已完成的最终渲染文本；中断前缀仍是该楼最终可用助手正文）。
 */

import { assistantEventText, contentText, previewText, userEventText } from './rewind.mjs'

export const MESSAGE_VIEW_VERSION = 1

export const CONTINUATION_CUE = '请紧接着上文最后一轮角色的正文继续往下写。不要重复已经写过的内容，不要总结、回顾、重新开场或加标题，直接输出接下来的正文。'

const DEFAULT_PREVIEW_LENGTH = 120
const MAX_GUIDANCE_LENGTH = 4000
const MAX_USER_TEXT_LENGTH = 20000
const MAX_ASSISTANT_TEXT_LENGTH = 200000
const MESSAGE_OPS = new Set(['regenerate', 'edit-user', 'edit-assistant', 'continue'])

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isSeq(value) {
  return Number.isInteger(value) && value >= 0
}

function numericTime(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** 助手最终正文：持久消息体 data.message.content 的 text 块优先；仅消息体缺失时回退旧格式 stream。 */
function assistantBodyText(data) {
  const content = data?.message?.content
  if (typeof content === 'string' || Array.isArray(content)) return contentText(content)
  const legacyContent = data?.content
  if (typeof legacyContent === 'string' || Array.isArray(legacyContent)) return contentText(legacyContent)
  return assistantEventText(data)
}

/** 最近一个严格小于 anchor 的实际 seq；没有时仅在存在 seq 0 时返回哨兵 0，否则 null。 */
function previousActualSeq(sortedSeqs, seqSet, anchor) {
  let lo = 0
  let hi = sortedSeqs.length - 1
  let found = null
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (sortedSeqs[mid] < anchor) {
      found = sortedSeqs[mid]
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  if (found !== null) return found
  return seqSet.has(0) ? 0 : null
}

function endOutcome(reason) {
  let kind = ''
  if (typeof reason === 'string') kind = reason
  else if (reason && typeof reason === 'object' && typeof reason.kind === 'string') kind = reason.kind
  if (kind === 'completed') return { status: 'completed', reason: 'completed' }
  if (kind === 'aborted') return { status: 'interrupted', reason: 'aborted' }
  if (kind === 'error') return { status: 'failed', reason: 'error' }
  if (kind !== '') return { status: kind, reason: kind }
  return { status: 'incomplete', reason: 'incomplete' }
}

/**
 * 把 DSH 持久事件投影成楼层消息视图。
 * @param {Array<object>} events DSH 持久事件（任意顺序，宽容缺字段/旧格式）
 * @param {{previewLength?: number}} [options]
 */
export function buildMessageView(events, options) {
  const requestedPreview = options && typeof options === 'object' ? options.previewLength : undefined
  const previewLength = Number.isInteger(requestedPreview) && requestedPreview > 0
    ? Math.min(requestedPreview, 2000)
    : DEFAULT_PREVIEW_LENGTH

  const valid = []
  if (Array.isArray(events)) {
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index]
      if (!isPlainObject(event) || !isSeq(event.seq)) continue
      valid.push({ event, index })
    }
  }
  valid.sort((a, b) => a.event.seq - b.event.seq || a.index - b.index)

  const actualSeqs = []
  for (const { event } of valid) {
    if (actualSeqs[actualSeqs.length - 1] !== event.seq) actualSeqs.push(event.seq)
  }
  const seqSet = new Set(actualSeqs)

  const buckets = new Map()
  const order = []
  let currentTurn = null
  let firstTurnStartSeq = null
  let implicitTurn = 0

  function createBucket(turn, turnStartSeq = null) {
    const bucket = { turn, turnStartSeq, users: [], replies: [], end: null }
    buckets.set(turn, bucket)
    order.push(bucket)
    return bucket
  }
  function allocImplicitTurn() {
    do { implicitTurn += 1 } while (buckets.has(implicitTurn))
    return implicitTurn
  }
  function appendUser(bucket, seq, text, time) {
    bucket.users.push({ seq, text, time })
  }

  for (const { event } of valid) {
    const type = event.type
    const data = isPlainObject(event.data) ? event.data : {}
    const time = numericTime(event.time)

    if (type === 'turn/start') {
      let turn
      if (Number.isInteger(data.turn)) turn = data.turn
      else if (currentTurn !== null) {
        turn = currentTurn + 1
        while (buckets.has(turn)) turn += 1
      } else turn = allocImplicitTurn()
      if (firstTurnStartSeq === null) firstTurnStartSeq = event.seq
      let bucket = buckets.get(turn)
      if (!bucket) bucket = createBucket(turn, event.seq)
      else if (bucket.turnStartSeq === null) bucket.turnStartSeq = event.seq
      currentTurn = turn
      continue
    }

    if (type === 'user/message') {
      const text = userEventText(data).trim()
      if (text === '') continue
      if (Number.isInteger(data.turn)) {
        const turn = data.turn
        let bucket = buckets.get(turn)
        if (!bucket) bucket = createBucket(turn)
        appendUser(bucket, event.seq, text, time)
        currentTurn = turn
      } else if (currentTurn !== null && buckets.has(currentTurn)) {
        const active = buckets.get(currentTurn)
        if (active.turnStartSeq !== null || active.users.length === 0) {
          appendUser(active, event.seq, text, time)
        } else {
          const turn = allocImplicitTurn()
          const bucket = createBucket(turn)
          appendUser(bucket, event.seq, text, time)
          currentTurn = turn
        }
      } else {
        const turn = allocImplicitTurn()
        const bucket = createBucket(turn)
        appendUser(bucket, event.seq, text, time)
        currentTurn = turn
      }
      continue
    }

    if (type === 'assistant/message') {
      let turn
      if (Number.isInteger(data.turn)) turn = data.turn
      else if (currentTurn !== null) turn = currentTurn
      else continue
      let bucket = buckets.get(turn)
      if (!bucket) bucket = createBucket(turn)
      currentTurn = turn
      const text = assistantBodyText(data).trim()
      if (text === '') continue
      const reply = { seq: event.seq, text, time }
      if (data.interrupted === true) reply.interrupted = true
      bucket.replies.push(reply)
      continue
    }

    if (type === 'turn/end') {
      let turn
      if (Number.isInteger(data.turn)) turn = data.turn
      else if (currentTurn !== null) turn = currentTurn
      else continue
      const bucket = buckets.get(turn)
      if (bucket) bucket.end = { seq: event.seq, ...endOutcome(data.reason) }
      if (turn === currentTurn) currentTurn = null
      continue
    }
  }

  const lastBucket = order.length > 0 ? order[order.length - 1] : null
  const floors = []
  const messages = []
  let lastCompletedSeq = null

  for (const bucket of order) {
    if (bucket.users.length === 0) continue
    const firstUser = bucket.users[0]
    const lastUser = bucket.users[bucket.users.length - 1]
    const userText = bucket.users.map(item => item.text).join('\n\n')
    const user = { seq: lastUser.seq, text: userText, preview: previewText(userText, previewLength) }
    if (lastUser.time !== undefined) user.time = lastUser.time

    const replies = bucket.replies.map(item => {
      const reply = { seq: item.seq, text: item.text, preview: previewText(item.text, previewLength) }
      if (item.interrupted) reply.interrupted = true
      if (item.time !== undefined) reply.time = item.time
      return reply
    })
    const assistant = replies.length > 0 ? { ...replies[replies.length - 1] } : null

    const floorNumber = floors.length + 1
    const anchor = bucket.turnStartSeq !== null ? bucket.turnStartSeq : firstUser.seq
    const boundaryBeforeSeq = previousActualSeq(actualSeqs, seqSet, anchor)
    const floor = {
      floor: floorNumber,
      turn: bucket.turn,
      turnStartSeq: bucket.turnStartSeq,
      boundaryBeforeSeq,
      user,
      assistant,
      replies,
    }
    if (bucket.end) {
      floor.status = bucket.end.status
      floor.turnEndSeq = bucket.end.seq
      floor.reason = bucket.end.reason
      if (bucket.end.status === 'completed') lastCompletedSeq = bucket.end.seq
    } else {
      floor.status = bucket === lastBucket ? 'running' : 'incomplete'
    }
    floors.push(floor)

    messages.push({
      id: `user:${floorNumber}:${user.seq}`,
      role: 'user',
      turn: floor.turn,
      floor: floorNumber,
      seq: user.seq,
      text: user.text,
      preview: user.preview,
      final: true,
    })
    if (assistant) {
      messages.push({
        id: `assistant:${floorNumber}:${assistant.seq}`,
        role: 'assistant',
        turn: floor.turn,
        floor: floorNumber,
        seq: assistant.seq,
        text: assistant.text,
        preview: assistant.preview,
        final: true,
      })
    }
  }

  const startSeq = firstTurnStartSeq === null
    ? null
    : previousActualSeq(actualSeqs, seqSet, firstTurnStartSeq)
  const lastSeq = actualSeqs.length > 0 ? actualSeqs[actualSeqs.length - 1] : null
  const assistants = floors.reduce((count, floor) => count + (floor.assistant ? 1 : 0), 0)

  return {
    version: MESSAGE_VIEW_VERSION,
    startSeq,
    lastSeq,
    lastCompletedSeq,
    floors,
    messages,
    counts: { floors: floors.length, users: floors.length, assistants },
    hasRunning: lastBucket !== null && lastBucket.end === null,
  }
}

function fail(code, message) {
  return { ok: false, code, message }
}

function findFloor(view, turn) {
  return view.floors.find(floor => isPlainObject(floor) && floor.turn === turn) ?? null
}

function normalizeGuidance(value) {
  if (value === undefined || value === null) return { ok: true, value: '' }
  if (typeof value !== 'string') return fail('tavern/bad-request', 'guidance 必须是字符串')
  const trimmed = value.trim()
  if (trimmed.length > MAX_GUIDANCE_LENGTH) {
    return fail('tavern/text-too-long', `guidance 过长（最多 ${MAX_GUIDANCE_LENGTH} 字符）`)
  }
  return { ok: true, value: trimmed }
}

function requireText(request, maxLength, label) {
  const raw = request.text
  if (raw === undefined || raw === null) return fail('tavern/empty-text', `${label}不能为空`)
  if (typeof raw !== 'string') return fail('tavern/bad-request', 'text 必须是字符串')
  const trimmed = raw.trim()
  if (trimmed === '') return fail('tavern/empty-text', `${label}不能为空`)
  if (trimmed.length > maxLength) {
    return fail('tavern/text-too-long', `${label}过长（最多 ${maxLength} 字符）`)
  }
  return { ok: true, value: trimmed }
}

function boundaryError(floor, turn) {
  const forkAtSeq = floor?.boundaryBeforeSeq
  if (!isSeq(forkAtSeq)) return fail('tavern/no-fork-boundary', `第 ${turn} 楼之前没有可用的分叉边界`)
  return null
}

function planContinue(view, request) {
  const forkAtSeq = view.lastSeq
  if (!isSeq(forkAtSeq)) return fail('tavern/no-history', '当前分支没有可续写的对话历史')
  const guidance = normalizeGuidance(request.guidance)
  if (!guidance.ok) return guidance
  return {
    ok: true,
    plan: {
      op: 'continue',
      targetTurn: null,
      forkAtSeq,
      promptText: CONTINUATION_CUE,
      guidance: guidance.value,
      label: '续写当前分支',
    },
  }
}

function planRegenerate(view, request) {
  let targetTurn
  if (request.turn === undefined || request.turn === null) {
    const candidate = [...view.floors].reverse().find(floor => isPlainObject(floor) && floor.assistant)
    if (!candidate) {
      if (view.floors.length === 0) return fail('tavern/no-history', '当前会话没有可重新生成的回复')
      return fail('tavern/turn-not-found', '没有带回复的楼层可供重新生成')
    }
    targetTurn = candidate.turn
  } else {
    if (!Number.isInteger(request.turn)) return fail('tavern/turn-not-found', `找不到第 ${String(request.turn)} 楼`)
    targetTurn = request.turn
  }
  const floor = findFloor(view, targetTurn)
  if (!floor) return fail('tavern/turn-not-found', `找不到第 ${targetTurn} 楼`)
  const userText = floor.user?.text
  if (typeof userText !== 'string' || userText.trim() === '') {
    return fail('tavern/empty-text', `第 ${targetTurn} 楼没有可用的用户输入`)
  }
  const boundary = boundaryError(floor, targetTurn)
  if (boundary) return boundary
  const guidance = normalizeGuidance(request.guidance)
  if (!guidance.ok) return guidance
  return {
    ok: true,
    plan: {
      op: 'regenerate',
      targetTurn,
      forkAtSeq: floor.boundaryBeforeSeq,
      promptText: userText,
      guidance: guidance.value,
      label: `重新生成第 ${targetTurn} 楼`,
    },
  }
}

function planEditUser(view, request) {
  if (!Number.isInteger(request.turn)) return fail('tavern/turn-not-found', `找不到第 ${String(request.turn)} 楼`)
  const targetTurn = request.turn
  const floor = findFloor(view, targetTurn)
  if (!floor) return fail('tavern/turn-not-found', `找不到第 ${targetTurn} 楼`)
  const text = requireText(request, MAX_USER_TEXT_LENGTH, '改写后的用户输入')
  if (!text.ok) return text
  const boundary = boundaryError(floor, targetTurn)
  if (boundary) return boundary
  const guidance = normalizeGuidance(request.guidance)
  if (!guidance.ok) return guidance
  return {
    ok: true,
    plan: {
      op: 'edit-user',
      targetTurn,
      forkAtSeq: floor.boundaryBeforeSeq,
      promptText: text.value,
      guidance: guidance.value,
      label: `改写用户输入（第 ${targetTurn} 楼）`,
    },
  }
}

function planEditAssistant(view, request) {
  if (!Number.isInteger(request.turn)) return fail('tavern/turn-not-found', `找不到第 ${String(request.turn)} 楼`)
  const targetTurn = request.turn
  const floor = findFloor(view, targetTurn)
  if (!floor) return fail('tavern/turn-not-found', `找不到第 ${targetTurn} 楼`)
  const hasAssistant = floor.assistant !== null && floor.assistant !== undefined
  const hasUser = isPlainObject(floor.user) && Number.isInteger(floor.user.seq)
  if (!hasAssistant && !hasUser) return fail('tavern/turn-not-found', `第 ${targetTurn} 楼没有可修订的对话`)
  const text = requireText(request, MAX_ASSISTANT_TEXT_LENGTH, '修订后的角色回复')
  if (!text.ok) return text
  const forkAtSeq = floor.user?.seq
  if (!isSeq(forkAtSeq)) return fail('tavern/no-fork-boundary', `第 ${targetTurn} 楼缺少可保留的用户输入边界`)
  return {
    ok: true,
    plan: {
      op: 'edit-assistant',
      targetTurn,
      forkAtSeq,
      promptText: buildRevisionPrompt(text.value),
      guidance: '',
      label: `按修订后的角色回复续写（第 ${targetTurn} 楼）`,
      editedReply: text.value,
    },
  }
}

/**
 * 规划一次消息操作。永不抛异常：成功返回 {ok:true, plan}，失败返回 {ok:false, code, message}。
 * 错误码：tavern/bad-request、tavern/bad-view、tavern/bad-message-op、tavern/no-history、
 * tavern/turn-not-found、tavern/empty-text、tavern/text-too-long、tavern/no-fork-boundary。
 */
export function planMessageOperation(view, request) {
  if (!isPlainObject(request)) return fail('tavern/bad-request', '消息操作请求必须是对象')
  if (!isPlainObject(view) || !Array.isArray(view.floors)) return fail('tavern/bad-view', '消息视图无效')
  if (typeof request.op !== 'string' || !MESSAGE_OPS.has(request.op)) {
    return fail('tavern/bad-message-op', `不支持的消息操作：${String(request.op ?? '')}`)
  }
  try {
    if (request.op === 'continue') return planContinue(view, request)
    if (request.op === 'regenerate') return planRegenerate(view, request)
    if (request.op === 'edit-user') return planEditUser(view, request)
    return planEditAssistant(view, request)
  } catch {
    return fail('tavern/bad-request', '消息操作请求无效')
  }
}

/**
 * 生成「按修订后的角色回复续写」的中文指令。
 * 修订正文放在成对分隔标记内；若正文本身含标记，则确定性换用未出现在正文中的标记，保证任意正文都不破坏边界。
 */
export function buildRevisionPrompt(text) {
  const body = String(text ?? '').trim()
  let nonce = 0
  let begin = ''
  let end = ''
  do {
    const tag = nonce === 0 ? 'TAVERN_REVISED_REPLY' : `TAVERN_REVISED_REPLY_${nonce}`
    begin = `<<<${tag}_BEGIN>>>`
    end = `<<<${tag}_END>>>`
    nonce += 1
  } while (body.includes(begin) || body.includes(end))
  return [
    '下面是作者为本分支修订的上一轮角色回复。请把它当作已经发生的既成剧情事实，直接从这里接着写角色的下一段正文。',
    '',
    '要求：',
    '1. 不要复述、改写、评价或解释这段修订后的回复本身，也不要提到“修订”“分隔标记”或本说明。',
    '2. 不要重新开场、总结前文、回顾或加标题，直接从修订回复结束的地方往下写。',
    '3. 只输出接下来的角色正文，不要输出分隔标记，也不要输出本说明中的任何文字。',
    '',
    `修订后的上一轮角色回复（仅作为既成剧情事实，位于 ${begin} 与 ${end} 之间）：`,
    begin,
    body,
    end,
    '以上是已经发生的上一轮角色回复。现在请直接从它结束的地方继续写角色的下一段正文，不要重复这段修订回复。',
  ].join('\n')
}

export const revisionPrompt = buildRevisionPrompt

/**
 * 旧回复版本族分组键（确定性、不含新文本/guidance）。
 * regenerate:     regen:<sourceId>:<forkAtSeq>:<targetTurn>
 * edit-user:      edit-user:<sourceId>:<forkAtSeq>:<targetTurn>
 * edit-assistant: edit-assistant:<sourceId>:<forkAtSeq>:<targetTurn>
 * continue:       continue:<sourceId>:<forkAtSeq>（从新 tip 续写因 forkAtSeq 变化而成为新族）
 */
export function familyKeyForPlan(sourceSessionId, plan) {
  if (!isPlainObject(plan)) throw new TypeError('familyKeyForPlan requires a plan object')
  const source = String(sourceSessionId ?? '')
  const { forkAtSeq, targetTurn } = plan
  if (plan.op === 'regenerate') return `regen:${source}:${forkAtSeq}:${targetTurn}`
  if (plan.op === 'edit-user') return `edit-user:${source}:${forkAtSeq}:${targetTurn}`
  if (plan.op === 'edit-assistant') return `edit-assistant:${source}:${forkAtSeq}:${targetTurn}`
  if (plan.op === 'continue') return `continue:${source}:${forkAtSeq}`
  throw new TypeError(`unsupported message op: ${String(plan.op)}`)
}
