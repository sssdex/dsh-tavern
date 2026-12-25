  function storyStageLabel(t, stage) {
    const known = ['fork', 'send', 'accepted', 'failed', 'cancelled', 'running', 'generate']
    return known.includes(stage) ? t('story.stage.' + stage) : (stage || t('story.stage.failed'))
  }

  function storyStatusLabel(t, status) {
    const known = ['completed', 'running', 'failed', 'interrupted', 'incomplete', 'pending', 'accepted', 'cancelled', 'done']
    if (status === 'done') return t('story.status.completed')
    return known.includes(status) ? t('story.status.' + status) : String(status || '')
  }

  function storyHrefPart(value) {
    return encodeURIComponent(String(value == null ? '' : value))
  }

  function TavernStoryDialog(props) {
    const t = props && typeof props.t === 'function' ? props.t : translate
    const sessionId = props.sessionId
    const onOpenSession = props.onOpenSession
    const [tab, setTab] = useState('messages')
    const [loading, setLoading] = useState(true)
    const [busy, setBusy] = useState('')
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [view, setView] = useState(null)
    const [branch, setBranch] = useState(null)
    const [families, setFamilies] = useState([])
    const [memory, setMemory] = useState([])
    const [lastOp, setLastOp] = useState(null)
    const [editor, setEditor] = useState(null)
    const [memDraft, setMemDraft] = useState(null)
    const [query, setQuery] = useState('')
    const [searching, setSearching] = useState(false)
    const [searchRes, setSearchRes] = useState(null)
    const [expanded, setExpanded] = useState({})
    const aliveRef = useRef(true)

    async function reloadMessages() {
      let fresh = await tavernFetch('/session/messages?sessionId=' + storyHrefPart(sessionId))
      if (!aliveRef.current) return
      let operationInfo = null
      const branchStatus = fresh.branch ? fresh.branch.status : ''
      if (fresh.branch && fresh.branch.operationId && ['running', 'pending', 'accepted', 'failed', 'interrupted'].includes(branchStatus)) {
        try {
          const statusRes = await tavernFetch('/session/ops/status?operationId=' + storyHrefPart(fresh.branch.operationId))
          operationInfo = statusRes && statusRes.operation ? statusRes.operation : null
          if (operationInfo && operationInfo.status !== branchStatus) {
            // 状态查询已把分支/版本族推进到 done/failed/cancelled；重读消息和版本族，避免界面停留在旧 running。
            fresh = await tavernFetch('/session/messages?sessionId=' + storyHrefPart(sessionId))
            if (!aliveRef.current) return
          }
        } catch (e) { /* 状态查询失败不阻塞消息显示，下次轮询/刷新再试 */ }
      }
      setView(fresh)
      setBranch(fresh.branch || null)
      setFamilies(Array.isArray(fresh.families) ? fresh.families : [])
      setMemory(Array.isArray(fresh.memory) ? fresh.memory : [])
      if (operationInfo) setLastOp(operationInfo)
      setLoading(false)
    }

    useEffect(function () {
      aliveRef.current = true
      setLoading(true)
      reloadMessages().catch(function (err) {
        if (!aliveRef.current) return
        setLoading(false)
        setError(err && err.message ? err.message : String(err))
      })
      return function () { aliveRef.current = false }
    }, [sessionId])

    // 分支在生成中时轮询 Host 状态：完成后自动收敛为 done，失败/取消也能在界面显示，不永久停在「生成中」。
    const pollStatus = branch ? branch.status : ''
    const pollOperationId = branch && branch.operationId ? branch.operationId : ''
    useEffect(function () {
      if (!pollOperationId || !['running', 'pending', 'accepted'].includes(pollStatus)) return undefined
      let cancelled = false
      const timer = setInterval(function () {
        if (cancelled || !aliveRef.current) return
        reloadMessages().catch(function () { /* 下一轮或手动刷新重试 */ })
      }, 2000)
      return function () { cancelled = true; clearInterval(timer) }
    }, [sessionId, pollOperationId, pollStatus])

    function showError(err) { setError(err && err.message ? err.message : String(err)); setNotice('') }
    function clearMessages() { setError(''); setNotice('') }

    async function refresh() {
      if (busy) return
      setBusy('reload'); clearMessages()
      try { await reloadMessages() } catch (err) { showError(err) } finally { if (aliveRef.current) setBusy('') }
    }

    function openEditor(op, floor) {
      clearMessages()
      if (op === 'continue') { setEditor({ op: op, turn: null, text: '', guidance: '' }); return }
      if (!floor) return
      if (op === 'regenerate') { setEditor({ op: op, turn: floor.turn, text: '', guidance: '' }); return }
      if (op === 'edit-user') { setEditor({ op: op, turn: floor.turn, text: floor.user ? floor.user.text : '', guidance: '' }); return }
      if (op === 'edit-assistant') { setEditor({ op: op, turn: floor.turn, text: floor.assistant ? floor.assistant.text : '', guidance: '' }) }
    }

    async function runEditor() {
      if (!editor || busy) return
      if ((editor.op === 'edit-user' || editor.op === 'edit-assistant') && String(editor.text || '').trim() === '') {
        setError(t('story.memory.needText')); return
      }
      setBusy('run'); clearMessages()
      try {
        const body = { sessionId: sessionId, op: editor.op, guidance: editor.op === 'edit-assistant' ? '' : String(editor.guidance || '').trim() }
        if (editor.turn !== null && editor.turn !== undefined) body.turn = editor.turn
        if (editor.op === 'edit-user' || editor.op === 'edit-assistant') body.text = editor.text
        const res = await tavernFetch('/session/ops/run', { method: 'POST', body: JSON.stringify(body) })
        if (!aliveRef.current) return
        setLastOp(res)
        if (res.ok && res.status === 'accepted' && typeof res.childSessionId === 'string') {
          setEditor(null)
          setNotice(storyStageLabel(t, 'accepted'))
          if (typeof onOpenSession === 'function') onOpenSession(res.childSessionId)
          else await reloadMessages()
        } else {
          // 保留编辑器里的输入/改稿/指导草稿，用户可修改后重试；失败响应结构化信息留在 lastOp。
          setError(String(res.message || t('story.stage.failed')))
          try { await reloadMessages() } catch (e) {}
        }
      } catch (err) {
        const failure = opFailureFromError(err)
        if (failure && typeof failure.operationId === 'string') {
          if (aliveRef.current) {
            setLastOp(failure)
            setError(String(failure.message || t('story.stage.failed')))
            try { await reloadMessages() } catch (e) {}
          }
        } else showError(err)
      } finally { if (aliveRef.current) setBusy('') }
    }

    async function retrySend() {
      const opId = lastOp && lastOp.operationId ? lastOp.operationId : (branch && branch.operationId ? branch.operationId : '')
      if (!opId || busy) return
      setBusy('retry'); clearMessages()
      try {
        const res = await tavernFetch('/session/ops/retry', { method: 'POST', body: JSON.stringify({ operationId: opId }) })
        if (!aliveRef.current) return
        setLastOp(res)
        if (res.ok && res.status === 'accepted' && typeof res.childSessionId === 'string') {
          setNotice(storyStageLabel(t, 'accepted'))
          if (typeof onOpenSession === 'function') onOpenSession(res.childSessionId)
        } else setError(String(res.message || t('story.stage.failed')))
      } catch (err) {
        const failure = opFailureFromError(err)
        if (failure && failure.operationId && aliveRef.current) setLastOp(failure)
        showError(failure || err)
      } finally { if (aliveRef.current) setBusy('') }
    }

    async function cancelRun() {
      if (busy) return
      const opId = branch && branch.operationId ? branch.operationId : (lastOp && lastOp.operationId ? lastOp.operationId : '')
      setBusy('cancel'); clearMessages()
      try {
        const payload = opId ? { operationId: opId, sessionId: sessionId } : { sessionId: sessionId }
        const res = await tavernFetch('/session/ops/cancel', { method: 'POST', body: JSON.stringify(payload) })
        if (!aliveRef.current) return
        if (res.ok) { setNotice(t('story.stage.cancelled')); try { await reloadMessages() } catch (e) {} } else setError(String(res.message || t('story.stage.failed')))
      } catch (err) { showError(err) } finally { if (aliveRef.current) setBusy('') }
    }

    function switchVariant(family, index) {
      const item = family && Array.isArray(family.variants) ? family.variants[index] : null
      if (!item || item.sessionId === sessionId) return
      if (typeof onOpenSession === 'function') onOpenSession(item.sessionId)
    }

    function newMemory() {
      clearMessages()
      setMemDraft({ id: '', kind: 'note', title: '', text: '', tags: '', refsText: '', introducedAtSeq: undefined })
    }
    function editMemory(entry) {
      clearMessages()
      setMemDraft({ id: entry.id || '', kind: entry.kind || 'note', title: entry.title || '', text: entry.text || '', tags: Array.isArray(entry.tags) ? entry.tags.join(', ') : '', refsText: Array.isArray(entry.sourceRefs) ? entry.sourceRefs.map(function (r) { return (r.seq !== undefined ? String(r.seq) : '') + '|' + String(r.quote || '') }).join('\n') : '', introducedAtSeq: entry.introducedAtSeq })
    }
    function parseRefs(text) {
      return String(text || '').split('\n').map(function (line) { return line.trim() }).filter(function (line) { return line !== '' }).slice(0, 50).map(function (line) {
        const at = line.indexOf('|')
        const head = (at >= 0 ? line.slice(0, at) : line).trim()
        const quote = (at >= 0 ? line.slice(at + 1) : '').trim().slice(0, 500)
        const ref = { sessionId: sessionId }
        const seq = Number(head)
        if (head !== '' && Number.isInteger(seq) && seq >= 0) ref.seq = seq
        if (quote !== '') ref.quote = quote
        return ref
      }).filter(function (ref) { return ref.seq !== undefined || ref.quote !== undefined })
    }
    async function saveMemory() {
      if (!memDraft || busy) return
      const text = String(memDraft.text || '').trim()
      if (text === '') { setError(t('story.memory.needText')); return }
      setBusy('memory'); clearMessages()
      try {
        const body = { sessionId: sessionId, kind: memDraft.kind || 'note', title: String(memDraft.title || '').trim(), text: text, tags: String(memDraft.tags || '').split(/[,，]/).map(function (v) { return v.trim() }).filter(function (v) { return v !== '' }) }
        if (memDraft.id) body.id = memDraft.id
        if (memDraft.kind === 'summary') body.sourceRefs = parseRefs(memDraft.refsText)
        if (Number.isInteger(memDraft.introducedAtSeq) && memDraft.introducedAtSeq >= 0) body.introducedAtSeq = memDraft.introducedAtSeq
        else body.atSeq = view && Number.isInteger(view.lastSeq) ? view.lastSeq : 0
        const res = await tavernFetch('/session/memory/save', { method: 'POST', body: JSON.stringify(body) })
        if (!aliveRef.current) return
        setMemory(Array.isArray(res.memory && res.memory.entries) ? res.memory.entries : [])
        setMemDraft(null); setNotice(t('story.memory.saved'))
      } catch (err) { showError(err) } finally { if (aliveRef.current) setBusy('') }
    }
    async function deleteMemory(entry) {
      if (busy || !entry || !entry.id) return
      setBusy('memory'); clearMessages()
      try {
        const res = await tavernFetch('/session/memory/delete', { method: 'POST', body: JSON.stringify({ sessionId: sessionId, id: entry.id }) })
        if (!aliveRef.current) return
        setMemory(Array.isArray(res.memory && res.memory.entries) ? res.memory.entries : [])
        if (memDraft && memDraft.id === entry.id) setMemDraft(null)
        setNotice(t('story.memory.deleted'))
      } catch (err) { showError(err) } finally { if (aliveRef.current) setBusy('') }
    }
    async function runSearch() {
      const q = String(query || '').trim()
      if (q === '' || searching) return
      setSearching(true); clearMessages()
      try {
        const res = await tavernFetch('/session/memory/search?sessionId=' + storyHrefPart(sessionId) + '&q=' + storyHrefPart(q))
        if (!aliveRef.current) return
        setSearchRes(res)
      } catch (err) { showError(err) } finally { if (aliveRef.current) setSearching(false) }
    }
    function toggleExpanded(key) {
      setExpanded(function (prev) { const next = Object.assign({}, prev); next[key] = !prev[key]; return next })
    }
    function updateMemoryDraft(key, value) { setMemDraft(function (prev) { return Object.assign({}, prev, { [key]: value }) }) }
    function updateEditor(key, value) { setEditor(function (prev) { return Object.assign({}, prev, { [key]: value }) }) }

    const floors = view && Array.isArray(view.floors) ? view.floors : []
    const canOpen = typeof onOpenSession === 'function'
    const running = branch ? ['running', 'pending', 'accepted'].includes(branch.status) : Boolean(view && view.hasRunning)
    const memoryKinds = ['note', 'fact', 'world', 'summary']

    function renderVariantBar() {
      if (families.length === 0) return null
      return h('div', { className: 'tvn-storyPanel' },
        h('div', { className: 'tvn-ctxPreviewLabel' }, t('story.variants')),
        h('div', { className: 'tvn-ctxHint' }, t('story.variantHint')),
        families.map(function (family) {
          const list = Array.isArray(family.variants) ? family.variants : []
          const idx = Number.isInteger(family.currentIndex) && family.currentIndex >= 0 ? family.currentIndex : 0
          return h('div', { key: family.id, className: 'tvn-storyVariantRow' },
            h('div', { className: 'tvn-storyVariantNav' },
              h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: !canOpen || idx <= 0 || busy, title: t('story.variantPrev'), onClick: function () { switchVariant(family, idx - 1) } }, '‹'),
              h('span', { className: 'tvn-storyPosition', title: t('story.variantPosition', { index: idx + 1, count: list.length }) }, '‹ ' + (idx + 1) + '/' + list.length + ' ›'),
              h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: !canOpen || idx >= list.length - 1 || busy, title: t('story.variantNext'), onClick: function () { switchVariant(family, idx + 1) } }, '›'),
              h('span', { className: 'tvn-ctxHint' }, ' floor ' + (family.targetTurn !== null && family.targetTurn !== undefined ? family.targetTurn : '—') + ' · ' + (family.op || ''))),
            list.length > 1 ? h('div', { className: 'tvn-storyVariantList' }, list.map(function (item, i) {
              const current = item.sessionId === sessionId
              const label = item.origin === 'original' ? t('story.variantOriginal') : t('story.variantGenerated', { n: i + 1, label: item.label || item.op || '' })
              return h('div', { key: item.sessionId + ':' + i, className: 'tvn-storyVariantItem' + (current ? ' isCurrent' : '') },
                h('span', null, label + (item.status && item.status !== 'ready' ? ' · ' + storyStatusLabel(t, item.status) : '')),
                current ? h('span', { className: 'tvn-ctxBadge' }, t('story.variantCurrent')) : h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: !canOpen || busy, onClick: function () { switchVariant(family, i) } }, t('story.variantOpen')),
                h('code', { className: 'tvn-ctxCode' }, item.sessionId))
            })) : null)
        }))
    }

    function renderEditor() {
      if (!editor) return null
      const op = editor.op
      const hintKey = op === 'regenerate' ? 'story.regenerateHint' : op === 'edit-user' ? 'story.editUserHint' : op === 'edit-assistant' ? 'story.editAssistantHint' : 'story.continueHint'
      return h('div', { className: 'tvn-storyPanel tvn-storyEditor' },
        h('div', { className: 'tvn-ctxPreviewLabel' }, storyStageLabel(t, 'running') + ' · ' + op),
        h('div', { className: 'tvn-ctxHint' }, t(hintKey)),
        op === 'edit-user' ? h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.editUserLabel')), h('textarea', { className: 'tvn-textarea', rows: 6, value: editor.text || '', disabled: Boolean(busy), onChange: function (e) { updateEditor('text', e.target.value) } })) : null,
        op === 'edit-assistant' ? h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.editAssistantLabel')), h('textarea', { className: 'tvn-textarea', rows: 10, value: editor.text || '', disabled: Boolean(busy), onChange: function (e) { updateEditor('text', e.target.value) } })) : null,
        op !== 'edit-assistant' ? h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.guidance')), h('textarea', { className: 'tvn-textarea', rows: 3, placeholder: t('story.guidancePlaceholder'), value: editor.guidance || '', disabled: Boolean(busy), onChange: function (e) { updateEditor('guidance', e.target.value) } })) : null,
        h('div', { className: 'tvn-storyButtonRow' },
          h('button', { type: 'button', className: 'tvn-btn tvn-btnPrimary', disabled: Boolean(busy), onClick: runEditor }, busy === 'run' ? '…' : t('story.confirmRun')),
          h('button', { type: 'button', className: 'tvn-btn', disabled: Boolean(busy), onClick: function () { setEditor(null); clearMessages() } }, t('story.memory.cancel'))))
    }

    function renderMessagesTab() {
      return h('div', null,
        h('div', { className: 'tvn-storyButtonRow' },
          h('button', { type: 'button', className: 'tvn-btn', disabled: Boolean(busy), onClick: refresh }, busy === 'reload' ? '…' : t('story.refresh')),
          h('button', { type: 'button', className: 'tvn-btn tvn-btnPrimary', disabled: Boolean(busy), onClick: function () { openEditor('continue', null) } }, t('story.action.continue')),
          running ? h('button', { type: 'button', className: 'tvn-btn tvn-btnDanger', disabled: Boolean(busy), onClick: cancelRun }, t('story.action.cancelRun')) : null),
        h('div', { className: 'tvn-ctxHint' }, t('story.continueHint')),
        branch ? h('div', { className: 'tvn-ctxMeta' }, h('div', null, branch.parentSessionId ? t('story.branchInfo', { sessionId: branch.sessionId, parent: branch.parentSessionId, cut: branch.cutSeq == null ? '—' : String(branch.cutSeq) }) : t('story.branchRoot')), h('div', null, storyStatusLabel(t, branch.status) + (branch.op ? ' · ' + branch.op : '') + (branch.label ? ' · ' + branch.label : ''))) : h('div', { className: 'tvn-ctxHint' }, t('story.branchRoot')),
        view && view.guidancePending ? h('div', { className: 'tvn-ctxWarning' }, t('story.guidancePending')) : null,
        lastOp && lastOp.status === 'failed' ? h('div', { className: 'tvn-ctxWarning' }, h('div', null, storyStageLabel(t, lastOp.stage || 'failed') + '：' + String(lastOp.message || lastOp.error || '')), (lastOp.stage === 'send' && !lastOp.acceptedAt) ? h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: Boolean(busy), onClick: retrySend }, t('story.action.retrySend')) : null) : null,
        renderVariantBar(),
        renderEditor(),
        floors.length === 0 ? h('div', { className: 'tvn-ctxHint' }, t('story.noFloors')) : h('div', { className: 'tvn-ctxList' }, floors.map(function (floor) {
          return h('div', { key: 'floor-' + floor.turn, className: 'tvn-storyFloor' },
            h('div', { className: 'tvn-storyFloorHead' },
              h('strong', null, t('story.floor', { floor: floor.floor, turn: floor.turn })),
              h('span', { className: 'tvn-ctxBadge' }, storyStatusLabel(t, floor.status)),
              floor.user ? h('span', { className: 'tvn-ctxHint' }, 'seq ' + floor.user.seq) : null),
            floor.user ? h('div', { className: 'tvn-storyMsg isUser' }, h('div', { className: 'tvn-storyRole' }, t('story.roleUser')), h('div', { className: 'tvn-ctxPre' }, floor.user.text)) : null,
            floor.assistant ? h('div', { className: 'tvn-storyMsg isAssistant' }, h('div', { className: 'tvn-storyRole' }, t('story.roleAssistant') + (floor.assistant.interrupted ? ' · ' + t('story.status.interrupted') : '')), h('div', { className: 'tvn-ctxPre' }, floor.assistant.text)) : h('div', { className: 'tvn-ctxHint' }, t('story.status.incomplete')),
            h('div', { className: 'tvn-storyActions' },
              floor.user ? h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: Boolean(busy), onClick: function () { openEditor('regenerate', floor) } }, t('story.action.regenerate')) : null,
              floor.user ? h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: Boolean(busy), onClick: function () { openEditor('edit-user', floor) } }, t('story.action.editUser')) : null,
              floor.assistant || floor.user ? h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: Boolean(busy), onClick: function () { openEditor('edit-assistant', floor) } }, t('story.action.editAssistant')) : null))
        })))
    }

    function renderMemoryTab() {
      const memResult = searchRes
      const memHits = memResult && Array.isArray(memResult.memoryHits) ? memResult.memoryHits : []
      const histHits = memResult && Array.isArray(memResult.historyHits) ? memResult.historyHits : []
      const hasSearched = Boolean(memResult)
      const refsLabel = function (refs) { return Array.isArray(refs) ? refs.map(function (r) { return (r.sessionId || sessionId) + (r.seq !== undefined ? '#' + r.seq : '') + (r.quote ? ' “' + r.quote + '”' : '') }).join('；') : '' }
      return h('div', null,
        h('div', { className: 'tvn-ctxLibSection' },
          h('div', { className: 'tvn-ctxPreviewLabel' }, t('story.memory.title')),
          h('div', { className: 'tvn-ctxHint' }, sessionId + ' · ' + memory.length),
          h('div', { className: 'tvn-storyButtonRow' }, h('button', { type: 'button', className: 'tvn-btn tvn-btnPrimary', disabled: Boolean(busy), onClick: newMemory }, t('story.memory.add')), h('button', { type: 'button', className: 'tvn-btn', disabled: Boolean(busy), onClick: refresh }, t('story.refresh'))),
          memDraft ? h('div', { className: 'tvn-storyPanel' },
            h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.memory.kind')), h('select', { className: 'tvn-input', value: memDraft.kind || 'note', disabled: Boolean(busy), onChange: function (e) { updateMemoryDraft('kind', e.target.value) } }, memoryKinds.map(function (kind) { return h('option', { key: kind, value: kind }, t('story.memory.kind.' + kind)) }))),
            h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.memory.entryTitle')), h('input', { type: 'text', className: 'tvn-input', maxLength: 120, value: memDraft.title || '', disabled: Boolean(busy), onChange: function (e) { updateMemoryDraft('title', e.target.value) } })),
            h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.memory.tags')), h('input', { type: 'text', className: 'tvn-input', value: memDraft.tags || '', disabled: Boolean(busy), onChange: function (e) { updateMemoryDraft('tags', e.target.value) } })),
            h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.memory.text')), h('textarea', { className: 'tvn-textarea', rows: 8, value: memDraft.text || '', disabled: Boolean(busy), onChange: function (e) { updateMemoryDraft('text', e.target.value) } })),
            memDraft.kind === 'summary' ? h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.memory.refs')), h('textarea', { className: 'tvn-textarea', rows: 3, placeholder: t('story.memory.refsPlaceholder'), value: memDraft.refsText || '', disabled: Boolean(busy), onChange: function (e) { updateMemoryDraft('refsText', e.target.value) } }), h('span', { className: 'tvn-ctxHint' }, t('story.memory.refsHint'))) : null,
            h('div', { className: 'tvn-storyButtonRow' }, h('button', { type: 'button', className: 'tvn-btn tvn-btnPrimary', disabled: Boolean(busy), onClick: saveMemory }, t('story.memory.save')), h('button', { type: 'button', className: 'tvn-btn', disabled: Boolean(busy), onClick: function () { setMemDraft(null); clearMessages() } }, t('story.memory.cancel')))) : null,
          memory.length === 0 ? h('div', { className: 'tvn-ctxHint' }, t('story.memory.empty')) : h('div', { className: 'tvn-ctxList' }, memory.map(function (entry) {
            return h('div', { key: entry.id, className: 'tvn-ctxItem tvn-storyMemoryItem' },
              h('div', { className: 'tvn-ctxItemHead' }, h('span', { className: 'tvn-ctxBadge' }, t('story.memory.kind.' + (entry.kind || 'note'))), entry.title ? h('strong', null, entry.title) : null, h('code', { className: 'tvn-ctxCode' }, entry.id)),
              h('div', { className: 'tvn-ctxPre' }, entry.text || ''),
              h('div', { className: 'tvn-ctxMeta' }, h('span', null, t('story.memory.introduced', { seq: entry.introducedAtSeq == null ? 0 : entry.introducedAtSeq })), Array.isArray(entry.tags) && entry.tags.length ? h('span', null, entry.tags.join(' · ')) : null, entry.kind === 'summary' && Array.isArray(entry.sourceRefs) && entry.sourceRefs.length ? h('div', null, t('story.search.refs', { refs: refsLabel(entry.sourceRefs) })) : null),
              h('div', { className: 'tvn-storyActions' }, h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: Boolean(busy), onClick: function () { editMemory(entry) } }, t('story.memory.edit')), h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall tvn-btnDanger', disabled: Boolean(busy), onClick: function () { deleteMemory(entry) } }, t('story.memory.delete'))))
          }))),
        h('div', { className: 'tvn-ctxLibSection' },
          h('div', { className: 'tvn-ctxPreviewLabel' }, t('story.search.title')),
          h('div', { className: 'tvn-storySearchRow' },
            h('input', { type: 'text', className: 'tvn-input tvn-storySearchInput', placeholder: t('story.search.placeholder'), value: query, disabled: searching, onChange: function (e) { setQuery(e.target.value) }, onKeyDown: function (e) { if (e.key === 'Enter') { e.preventDefault(); runSearch() } } }),
            h('button', { type: 'button', className: 'tvn-btn tvn-btnPrimary', disabled: searching || String(query || '').trim() === '', onClick: runSearch }, searching ? t('story.search.running') : t('story.search.run'))),
          !hasSearched ? h('div', { className: 'tvn-ctxHint' }, t('story.search.empty')) : (memHits.length === 0 && histHits.length === 0) ? h('div', { className: 'tvn-ctxHint' }, t('story.search.noHits')) : h('div', null,
            h('div', { className: 'tvn-ctxPreviewLabel' }, t('story.search.memoryHits', { count: memHits.length })),
            memHits.length === 0 ? h('div', { className: 'tvn-ctxHint' }, '—') : memHits.map(function (hit, i) {
              const key = 'm:' + (hit.id || i)
              const open = Boolean(expanded[key])
              return h('div', { key: key + ':' + i, className: 'tvn-storyHit' },
                h('div', { className: 'tvn-ctxItemHead' }, h('span', { className: 'tvn-ctxBadge' }, t('story.search.sourceMemory')), h('span', { className: 'tvn-ctxBadge' }, t('story.memory.kind.' + (hit.kind || 'note'))), hit.title ? h('strong', null, hit.title) : null, h('span', { className: 'tvn-ctxHint' }, t('story.search.score', { score: typeof hit.score === 'number' ? hit.score.toFixed(3) : String(hit.score ?? '') }))),
                h('div', { className: 'tvn-storySnippet' }, hit.snippet || hit.text || ''),
                Array.isArray(hit.matchedTerms) && hit.matchedTerms.length ? h('div', { className: 'tvn-ctxHint' }, t('story.search.terms', { terms: hit.matchedTerms.join(' · ') })) : null,
                hit.kind === 'summary' ? h('div', { className: 'tvn-ctxWarning' }, t('story.search.summaryWarn') + (Array.isArray(hit.sourceRefs) && hit.sourceRefs.length ? ' ' + t('story.search.refs', { refs: refsLabel(hit.sourceRefs) }) : '')) : null,
                open ? h('pre', { className: 'tvn-ctxPre isTavern' }, hit.text || '') : null,
                h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', onClick: function () { toggleExpanded(key) } }, open ? t('story.search.collapse') : t('story.search.expand')))
            }),
            h('div', { className: 'tvn-ctxPreviewLabel' }, t('story.search.historyHits', { count: histHits.length })),
            histHits.length === 0 ? h('div', { className: 'tvn-ctxHint' }, '—') : histHits.map(function (hit, i) {
              const key = 'h:' + (hit.id || i)
              const open = Boolean(expanded[key])
              return h('div', { key: key + ':' + i, className: 'tvn-storyHit' },
                h('div', { className: 'tvn-ctxItemHead' }, h('span', { className: 'tvn-ctxBadge' }, t('story.search.sourceHistory')), h('span', { className: 'tvn-ctxBadge' }, hit.role === 'assistant' ? t('story.roleAssistant') : t('story.roleUser')), hit.floor !== undefined ? h('span', { className: 'tvn-ctxHint' }, t('story.floor', { floor: hit.floor, turn: hit.turn !== undefined ? hit.turn : hit.floor })) : null, hit.seq !== undefined ? h('code', { className: 'tvn-ctxCode' }, 'seq ' + hit.seq) : null, h('span', { className: 'tvn-ctxHint' }, t('story.search.score', { score: typeof hit.score === 'number' ? hit.score.toFixed(3) : String(hit.score ?? '') }))),
                h('div', { className: 'tvn-storySnippet' }, hit.snippet || ''),
                Array.isArray(hit.matchedTerms) && hit.matchedTerms.length ? h('div', { className: 'tvn-ctxHint' }, t('story.search.terms', { terms: hit.matchedTerms.join(' · ') })) : null,
                open ? h('pre', { className: 'tvn-ctxPre isTavern' }, hit.text || '') : null,
                h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', onClick: function () { toggleExpanded(key) } }, open ? t('story.search.collapse') : t('story.search.expand')))
            }),
            memResult.historyError ? h('div', { className: 'tvn-ctxWarning' }, String(memResult.historyError)) : null)))
    }

    return h('div', { className: 'tvn-rewindMask tvn-ctxMask', onClick: function () { if (!busy) props.onClose() } },
      h('div', { className: 'tvn-rewindDialog tvn-ctxDialog tvn-storyDialog', role: 'dialog', 'aria-label': t('story.title'), onClick: function (e) { e.stopPropagation() } },
        h('div', { className: 'tvn-ctxHead' },
          h('div', null, h('strong', null, t('story.title')), h('div', { className: 'tvn-ctxHint' }, sessionId)),
          h('button', { type: 'button', className: 'tvn-btn', disabled: Boolean(busy), onClick: props.onClose }, t('story.close'))),
        h('div', { className: 'tvn-ctxTabs' },
          h('button', { type: 'button', className: 'tvn-ctxTab' + (tab === 'messages' ? ' on' : ''), onClick: function () { setTab('messages'); clearMessages() } }, t('story.tab.messages')),
          h('button', { type: 'button', className: 'tvn-ctxTab' + (tab === 'memory' ? ' on' : ''), onClick: function () { setTab('memory'); clearMessages() } }, t('story.tab.memory'))),
        h('div', { className: 'tvn-ctxBody' },
          error ? h('div', { className: 'tvn-ctxError', role: 'alert' }, t('story.failed', { message: error })) : null,
          notice ? h('div', { className: 'tvn-ctxNotice', role: 'status' }, notice) : null,
          loading ? h('div', { className: 'tvn-ctxHint' }, t('story.loading')) : h('div', null, tab === 'messages' ? renderMessagesTab() : renderMemoryTab()))))
  }

  function TavernStoryButton(props) {
    const t = props && typeof props.t === 'function' ? props.t : translate
    const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
    const [open, setOpen] = useState(false)
    if (!sessionId) return null
    let preset = null
    try {
      const sessions = pluginCtx.get('sessions')
      const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : null
      preset = binding && binding.session && binding.session.projections && typeof binding.session.projections.faceOf === 'function'
        ? binding.session.projections.faceOf('agentPreset').getSnapshot() : null
    } catch {}
    const tavernSession = tavernNav.originOf(sessionId) !== null || ['tavern-play', 'tavern-adult', '酒馆·扮演', '酒馆·成人向'].includes(preset)
    if (!tavernSession) return null
    function openChild(childId) {
      try {
        const uiWorkspace = pluginCtx.get('uiWorkspace')
        if (uiWorkspace && typeof uiWorkspace.openSession === 'function') {
          uiWorkspace.openSession(childId)
          setOpen(false)
        }
      } catch (err) { /* 留在弹窗，用户可以刷新或手动打开分支会话 */ }
    }
    return h(React.Fragment, null,
      h('button', {
        type: 'button', className: 'tvn-headerBack tvn-headerStory', title: t('story.buttonTip'), 'aria-label': t('story.button'),
        onClick: function () { setOpen(true) },
      }, h(IconSparkle, { size: 15 }), h('span', { className: 'tvn-headerBackLabel' }, t('story.button'))),
      open ? h(TavernStoryDialog, { sessionId: sessionId, t: t, onOpenSession: openChild, onClose: function () { setOpen(false) } }) : null)
  }

  function TavernContextButton(props) {
    const t = props && typeof props.t === 'function' ? props.t : translate
    const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
    const [open, setOpen] = useState(false)
    if (!sessionId) return null
    let preset = null
    try {
      const sessions = pluginCtx.get('sessions')
      const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : null
      preset = binding && binding.session && binding.session.projections && typeof binding.session.projections.faceOf === 'function'
        ? binding.session.projections.faceOf('agentPreset').getSnapshot() : null
    } catch {}
    const tavernSession = tavernNav.originOf(sessionId) !== null || ['tavern-play', 'tavern-adult', '酒馆·扮演', '酒馆·成人向'].includes(preset)
    if (!tavernSession) return null
    const presetId = preset === '酒馆·扮演' || preset === 'tavern-play' ? 'tavern-play' : preset === '酒馆·成人向' || preset === 'tavern-adult' ? 'tavern-adult' : 'tavern-play'
    return h(React.Fragment, null,
      h('button', {
        type: 'button', className: 'tvn-headerBack tvn-headerContext', title: t('ctx.buttonTip'), 'aria-label': t('ctx.button'),
        onClick: function () { setOpen(true) },
      }, h(IconSparkle, { size: 15 }), h('span', { className: 'tvn-headerBackLabel' }, t('ctx.button'))),
      open ? h(TavernContextDialog, { sessionId: sessionId, t: t, presetId: presetId, onClose: function () { setOpen(false) } }) : null)
  }

  function TavernRewindButton(props) {
    const t = props && typeof props.t === 'function' ? props.t : translate
    const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
    const [open, setOpen] = useState(false)
    if (!sessionId) return null
    let preset = null
    try {
      const sessions = pluginCtx.get('sessions')
      const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : null
      preset = binding && binding.session && binding.session.projections && typeof binding.session.projections.faceOf === 'function'
        ? binding.session.projections.faceOf('agentPreset').getSnapshot() : null
    } catch {}
    const tavernSession = tavernNav.originOf(sessionId) !== null || ['tavern-play', 'tavern-adult', '酒馆·扮演', '酒馆·成人向'].includes(preset)
    if (!tavernSession) return null
    return h(React.Fragment, null,
      h('button', {
        type: 'button', className: 'tvn-headerBack tvn-headerRewind', title: t('rewind.buttonTip'), 'aria-label': t('rewind.button'),
        onClick: function () { setOpen(true) },
      }, h(IconRefresh, { size: 15 }), h('span', { className: 'tvn-headerBackLabel' }, t('rewind.button'))),
      open ? h(TavernRewindDialog, { sessionId: sessionId, t: t, onClose: function () { setOpen(false) }, onDone: function () { setOpen(false) } }) : null)
  }

  function TavernMainPanel() {
    return h('div', { className: 'tvn-mainPanel' }, h(TavernPanel, { surface: 'main' }))
  }

  function TavernSidebarPanel() {
    return h(TavernPanel, { surface: 'sidebar' })
  }

