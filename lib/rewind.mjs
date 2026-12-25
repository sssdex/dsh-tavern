/**
 * 对话回退检查点：从 DSH 持久事件构建「每轮正常结束」的可选截点。
 * 纯函数，无 I/O，便于测试；Host 负责分页读取事件，客户端负责 fork。
 */

/** 从消息 content 块中提取纯文本。 */
export function contentText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') out += block.text
  }
  return out
}

/** 从持久 assistant/message 的紧凑 stream 恢复最终正文文本。 */
export function assistantEventText(data) {
  let out = ''
  if (Array.isArray(data?.stream)) {
    for (const item of data.stream) {
      if (!item || typeof item !== 'object') continue
      if (item.type === 'text-chunks' && Array.isArray(item.texts)) {
        for (const piece of item.texts) if (typeof piece === 'string') out += piece
      } else if (item.type === 'text-delta' && typeof item.text === 'string') {
        out += item.text
      } else if (item.type === 'chunk' && item.chunk && typeof item.chunk === 'object') {
        const chunk = item.chunk
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') out += chunk.text
        else if (chunk.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string') out += chunk.block.text
      } else if (item.type === 'block-end' && item.block?.type === 'text' && typeof item.block.text === 'string') {
        out += item.block.text
      }
    }
  }
  if (out === '' && data?.message) out = contentText(data.message.content)
  return out
}

/** 用户实际输入（排除 runtime-context / ptc-mode 等注入消息）。 */
export function userEventText(data) {
  const kind = data?.source?.kind
  if (kind !== 'user' && kind !== 'user-rpc') return ''
  return contentText(data?.content ?? data?.message?.content)
}

export function previewText(text, max = 120) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  return flat.length > max ? flat.slice(0, max - 1) + '…' : flat
}

/**
 * 构建可选回退截点。
 * @param {Array<{type:string,seq:number,time?:number,data?:any}>} events 按 seq 升序的会话事件
 * @returns {{startSeq:number|null, checkpoints:Array}}
 */
export function buildSessionCheckpoints(events) {
  const list = Array.isArray(events) ? events.filter(e => e && typeof e === 'object') : []
  const users = new Map()
  const latestAssistant = new Map()
  const completed = []
  let currentTurn = null
  let firstTurnStartSeq = null

  for (const event of list) {
    const type = event.type
    const data = event.data ?? {}
    if (type === 'turn/start') {
      const turn = Number.isInteger(data.turn) ? data.turn : currentTurn === null ? 1 : currentTurn + 1
      currentTurn = turn
      if (firstTurnStartSeq === null && Number.isInteger(event.seq)) firstTurnStartSeq = event.seq
      continue
    }
    if (type === 'user/message') {
      const text = userEventText(data)
      if (text.trim() !== '') {
        const turn = Number.isInteger(data.turn) ? data.turn : currentTurn
        if (turn !== null) users.set(turn, text.trim())
      }
      continue
    }
    if (type === 'assistant/message') {
      const turn = Number.isInteger(data.turn) ? data.turn : currentTurn
      if (turn === null) continue
      const text = assistantEventText(data).trim()
      if (text !== '') latestAssistant.set(turn, text)
      continue
    }
    if (type === 'turn/end') {
      const turn = Number.isInteger(data.turn) ? data.turn : currentTurn
      const reason = data.reason?.kind ?? data.reason
      if (reason === 'completed' && turn !== null) {
        completed.push({
          turn,
          seq: event.seq,
          time: typeof event.time === 'number' ? event.time : null,
          userText: users.get(turn) ?? '',
          assistantText: latestAssistant.get(turn) ?? '',
        })
      }
      if (turn === currentTurn) currentTurn = null
    }
  }

  const turns = [...users.keys()].sort((a, b) => a - b)
  function nextUserText(turn) {
    if (users.has(turn + 1)) return users.get(turn + 1)
    const next = turns.find(t => t > turn)
    return next === undefined ? '' : users.get(next)
  }

  const kept = completed.length > 80 ? completed.slice(-80) : completed
  const checkpoints = kept.map((cp) => {
    const next = nextUserText(cp.turn)
    return {
      turn: cp.turn,
      seq: cp.seq,
      time: cp.time,
      userPreview: previewText(cp.userText, 110),
      assistantPreview: previewText(cp.assistantText, 180),
      nextUserPreview: previewText(next, 110),
      nextUserText: next.length > 8000 ? next.slice(0, 8000) : next,
    }
  })
  const startSeq = firstTurnStartSeq === null ? null : Math.max(0, firstTurnStartSeq - 1)
  const firstTurn = turns.length > 0 ? turns[0] : null
  const firstUserText = firstTurn === null ? '' : users.get(firstTurn)
  return {
    startSeq,
    firstUserText: firstUserText.length > 8000 ? firstUserText.slice(0, 8000) : firstUserText,
    firstUserPreview: previewText(firstUserText, 110),
    checkpoints,
  }
}
