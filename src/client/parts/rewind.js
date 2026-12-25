  // ── conversation rewind: fork at an earlier completed turn and re-send ──
  function TavernRewindDialog(props) {
    const t = props.t
    const sessionId = props.sessionId
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState('')
    const [data, setData] = useState(null)
    const [quick, setQuick] = useState(null)
    const [target, setTarget] = useState(null)
    const [prompt, setPrompt] = useState('')
    const [busy, setBusy] = useState('')
    const childRef = useRef('')

    function choose(option) {
      if (!option) return
      setTarget(option)
      setPrompt(option.prompt || '')
    }

    useEffect(function () {
      let alive = true
      setLoading(true); setError(''); setData(null); setTarget(null); setQuick(null); setPrompt(''); childRef.current = ''
      tavernFetch('/session/checkpoints?id=' + encodeURIComponent(sessionId)).then(function (result) {
        if (!alive) return
        const cps = Array.isArray(result.checkpoints) ? result.checkpoints : []
        const startSeq = Number.isInteger(result.startSeq) ? result.startSeq : null
        const toTurn = function (cp) {
          return {
            kind: 'turn', seq: cp.seq, turn: cp.turn,
            title: t('rewind.turn', { turn: cp.turn }),
            hint: cp.assistantPreview || cp.userPreview || '',
            prompt: cp.nextUserText || '',
          }
        }
        const start = startSeq === null ? null : {
          kind: 'start', seq: startSeq,
          title: t('rewind.start'), hint: result.firstUserPreview || t('rewind.startHint'), prompt: result.firstUserText || '',
        }
        let running = false
        try {
          const sessions = pluginCtx.get('sessions')
          const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : null
          running = binding && binding.session && typeof binding.session.getSnapshot === 'function' ? binding.session.getSnapshot().running === true : false
        } catch {}
        let q = null
        if (cps.length >= 2 && !running) q = toTurn(cps[cps.length - 2])
        else if (cps.length >= 1 && running) q = toTurn(cps[cps.length - 1])
        else if (start) q = start
        else if (cps.length >= 1) q = toTurn(cps[cps.length - 1])
        if (q) q = Object.assign({}, q, { title: q.kind === 'start' ? t('rewind.start') : t('rewind.quick') })
        setData({ checkpoints: cps, start: start })
        setQuick(q)
        if (q) choose(q)
        setLoading(false)
      }).catch(function (err) {
        if (!alive) return
        setError(t('rewind.loadFailed', { message: err && err.message ? err.message : String(err) })); setLoading(false)
      })
      return function () { alive = false }
    }, [sessionId])

    async function rollback(sendAfter) {
      if (!target || busy) return
      if (sendAfter && prompt.trim() === '') return
      const uiWs = pluginCtx.get('uiWorkspace')
      if (!uiWs || typeof uiWs.forkSession !== 'function' || typeof uiWs.openSession !== 'function') {
        setError(t('rewind.failed', { message: 'uiWorkspace.forkSession unavailable' })); return
      }
      setBusy(sendAfter ? 'send' : 'fork'); setError('')
      try {
        let childId = childRef.current
        if (childId === '') {
          childId = await uiWs.forkSession(sessionId, undefined, { atSeq: target.seq })
          if (typeof childId !== 'string' || childId === '') throw new Error('fork returned no session id')
          childRef.current = childId
          const stateData = store.state.data || {}
          let record = null
          for (const [cardId, list] of Object.entries(stateData.conversations || {})) {
            if (!Array.isArray(list)) continue
            const found = list.find(function (item) { return item && item.sessionId === sessionId })
            if (found) { record = { cardId: cardId, opening: Number.isInteger(found.opening) ? found.opening : 0 }; break }
          }
          if (record) {
            try {
              const added = await tavernFetch('/conversations/add', { method: 'POST', body: JSON.stringify({ cardId: record.cardId, sessionId: childId, opening: record.opening, inheritFrom: sessionId, atSeq: target.seq }) })
              adoptServerState(added)
            } catch (error) { console.warn('[dsh-tavern] recording forked conversation failed', error) }
          }
          const origin = cloneTavernView(tavernNav.originOf(sessionId))
          if (origin) tavernNav.rememberOrigin(childId, origin)
          else if (record) {
            const card = (stateData.cards || []).find(function (item) { return item.id === record.cardId })
            if (card) tavernNav.rememberOrigin(childId, { name: 'conversations', card: card, surface: 'main' })
          }
        }
        if (sendAfter) await tavernFetch('/session/send', { method: 'POST', body: JSON.stringify({ id: childId, text: prompt.trim() }) })
        uiWs.openSession(childId)
        props.onDone(childId)
      } catch (err) {
        const forked = childRef.current !== ''
        setError(t(forked ? 'rewind.sendFailed' : 'rewind.failed', { message: err && err.message ? err.message : String(err) }))
        setBusy('')
      }
    }

    const cps = data && Array.isArray(data.checkpoints) ? data.checkpoints : []
    const start = data ? data.start : null
    const options = []
    for (let i = cps.length - 1; i >= 0; i -= 1) {
      const cp = cps[i]
      options.push({ kind: 'turn', seq: cp.seq, turn: cp.turn, title: t('rewind.turn', { turn: cp.turn }), hint: cp.assistantPreview || cp.userPreview || '', prompt: cp.nextUserText || '' })
    }
    if (start) options.push(start)
    const same = function (a, b) { return !!(a && b && a.kind === b.kind && a.seq === b.seq) }
    return h('div', {
      className: 'tvn-rewindMask', role: 'presentation',
      onClick: function (event) { if (event.target === event.currentTarget && !busy) props.onClose() },
    }, h('div', {
      className: 'tvn-rewindDialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('rewind.title'),
      onKeyDown: function (event) { if (event.key === 'Escape' && !busy) props.onClose() },
    },
      h('div', { className: 'tvn-rewindTitle' }, t('rewind.title')),
      h('div', { className: 'tvn-aiHint' }, t('rewind.hint')),
      loading ? h('div', { className: 'tvn-openBusy', role: 'status' }, h('span', { className: 'tvn-spinner small' }), t('rewind.loading')) : null,
      error ? h('div', { className: 'tvn-inlineError', role: 'alert' }, error) : null,
      !loading && data ? h(React.Fragment, null,
        quick ? h('button', {
          type: 'button', className: 'tvn-rewindQuick' + (same(target, quick) ? ' isSelected' : ''), disabled: !!busy, onClick: function () { choose(quick) },
        },
          h('div', { className: 'tvn-rewindOptionTitle' }, quick.title),
          h('div', { className: 'tvn-rewindOptionMeta' }, quick.kind === 'start' ? t('rewind.startHint') : t('rewind.quickHint')),
          quick.hint ? h('div', { className: 'tvn-rewindPreview' }, quick.hint) : null) : null,
        options.length > 0 ? h('div', { className: 'tvn-rewindSectionLabel' }, t('rewind.choose')) : null,
        options.length > 0 ? h('div', { className: 'tvn-rewindList', role: 'group', 'aria-label': t('rewind.choose') }, options.map(function (opt) {
          const selected = same(target, opt)
          return h('button', {
            key: opt.kind + ':' + opt.seq, type: 'button', className: 'tvn-rewindOption' + (selected ? ' isSelected' : ''), disabled: !!busy, onClick: function () { choose(opt) },
          },
            h('div', { className: 'tvn-rewindOptionHead' },
              h('span', { className: 'tvn-rewindOptionTitle' }, opt.title),
              selected ? h('span', { className: 'tvn-currentPill' }, t('rewind.selected')) : null),
            opt.hint ? h('div', { className: 'tvn-rewindPreview' }, opt.hint) : null,
            opt.prompt ? h('div', { className: 'tvn-rewindOptionMeta' }, t('rewind.nextPrompt', { text: opt.prompt })) : null)
        })) : h('div', { className: 'tvn-aiHint' }, t('rewind.none')),
        target ? h('label', { className: 'tvn-openingField' },
          h('span', { className: 'tvn-selectCaption' }, t('rewind.promptLabel')),
          h('textarea', {
            className: 'tvn-textarea tvn-rewindPrompt', rows: 4, value: prompt, maxLength: 20000, disabled: !!busy,
            placeholder: t('rewind.promptPlaceholder'), 'aria-label': t('rewind.promptLabel'),
            onChange: function (event) { setPrompt(event.target.value) },
          })) : null,
        h('div', { className: 'tvn-rewindActions' },
          h('button', { type: 'button', className: 'tvn-btn', disabled: !!busy, onClick: function () { props.onClose() } }, t('rewind.cancel')),
          h('button', { type: 'button', className: 'tvn-btn', disabled: !!busy || !target, onClick: function () { rollback(false) } }, busy === 'fork' ? t('rewind.working') : t('rewind.only')),
          h('button', { type: 'button', className: 'tvn-btn primary', disabled: !!busy || !target || prompt.trim() === '', onClick: function () { rollback(true) } }, busy === 'send' ? t('rewind.sending') : t('rewind.send'))) ) : null,
      busy ? h('div', { className: 'tvn-openBusy', role: 'status' }, h('span', { className: 'tvn-spinner small' }), busy === 'send' ? t('rewind.sending') : t('rewind.working')) : null))
  }

