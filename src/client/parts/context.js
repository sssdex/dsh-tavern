  // ── M1: session materials, library management, read-only context preview ──
  function contextBindingToDraft(binding, fallbackPreset) {
    const b = binding || {}
    const guide = b.guide && typeof b.guide === 'object' ? b.guide : { enabled: false, text: '' }
    return {
      cardId: typeof b.cardId === 'string' ? b.cardId : '',
      cardVersionId: typeof b.cardVersionId === 'string' ? b.cardVersionId : null,
      embeddedWorldbook: b.embeddedWorldbook !== false,
      worldbookIds: Array.isArray(b.worldbookIds) ? b.worldbookIds.slice() : [],
      personaId: typeof b.personaId === 'string' ? b.personaId : null,
      personaOverride: typeof b.personaOverride === 'string' ? b.personaOverride : null,
      guide: { enabled: guide.enabled === true, text: typeof guide.text === 'string' ? guide.text : '' },
      promptPresetId: typeof b.promptPresetId === 'string' && b.promptPresetId !== '' ? b.promptPresetId : 'balanced',
      agentPreset: typeof b.agentPreset === 'string' && b.agentPreset !== '' ? b.agentPreset : (fallbackPreset || ''),
    }
  }

  function formatContextTime(value) {
    if (typeof value !== 'string' || value === '') return ''
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
  }

  function ContextMetaView(props) {
    const t = props.t
    const meta = props.meta
    if (!meta) return h('div', { className: 'tvn-aiHint' }, t('ctx.preview.noMeta'))
    const wb = meta.worldbook || { active: [], skipped: [], sources: [], usedTokens: 0, budget: 0 }
    const active = Array.isArray(wb.active) ? wb.active : []
    const skipped = Array.isArray(wb.skipped) ? wb.skipped : []
    const sources = Array.isArray(wb.sources) ? wb.sources : []
    const blocks = Array.isArray(meta.blocks) ? meta.blocks : []
    const warnings = Array.isArray(meta.warnings) ? meta.warnings : []
    const personaLabel = meta.persona ? ((meta.persona.name || meta.persona.id || '') + ' · ' + (meta.persona.source === 'override' ? t('ctx.personaOverride') : t('ctx.preview.sourceLibrary'))) : '—'
    return h('div', { className: 'tvn-ctxMeta' },
      h('div', { className: 'tvn-ctxMetaRow' }, meta.card ? t('ctx.preview.cardInfo', { name: meta.card.name, version: meta.card.versionLabel || meta.card.versionId || '' }) : t('ctx.preview.noCard')),
      h('div', { className: 'tvn-ctxMetaRow' }, t('ctx.preview.persona', { value: personaLabel })),
      h('div', { className: 'tvn-ctxMetaRow' }, meta.guide && meta.guide.enabled ? t('ctx.preview.guideOn') : t('ctx.preview.guideOff')),
      blocks.length ? h('div', { className: 'tvn-ctxMetaRow' },
        h('span', { className: 'tvn-ctxMetaLabel' }, t('ctx.preview.blocks') + '：'),
        blocks.map(function (b) {
          const state = b.included ? t('ctx.preview.blockOn') : (b.enabled ? t('ctx.preview.blockEmpty') : t('ctx.preview.blockOff'))
          return h('span', { key: b.id, className: 'tvn-ctxChip' + (b.included ? ' on' : '') }, (b.title || b.kind) + ' · ' + state)
        })) : null,
      h('div', { className: 'tvn-ctxWb' },
        h('div', { className: 'tvn-ctxMetaTitle' }, t('ctx.preview.breakdown', { used: wb.usedTokens || 0, budget: wb.budget || 0 })),
        sources.length ? h('div', { className: 'tvn-ctxSources' },
          h('span', { className: 'tvn-ctxMetaLabel' }, t('ctx.preview.sources') + '：'),
          sources.map(function (s, i) {
            return h('span', { key: String(s.bookId || i), className: 'tvn-ctxChip' + (s.enabled ? ' on' : '') },
              s.bookName + (s.enabled ? '' : ' · ' + (s.reason || 'disabled')))
          })) : null,
        h('div', { className: 'tvn-ctxSubTitle' }, t('ctx.preview.active', { count: active.length })),
        active.length ? h('ul', { className: 'tvn-ctxList' }, active.map(function (a, i) {
          const where = String(a.position || '') + (a.position === 'at_depth' ? ' @' + String(a.depth) + ' / ' + String(a.role) : '')
          const reason = Array.isArray(a.reasons) ? a.reasons.join(', ') : ''
          return h('li', { key: String(a.bookId || '') + ':' + String(a.entryId || i), className: 'tvn-ctxItem' },
            h('div', { className: 'tvn-ctxItemHead' },
              h('span', { className: 'tvn-ctxItemName' }, a.title || a.entryId || ('#' + i)),
              h('span', { className: 'tvn-ctxBadge' }, (a.bookName ? a.bookName + ' · ' : '') + where + ' · ' + t('ctx.preview.tokens', { tokens: a.tokens == null ? 0 : a.tokens }))),
            h('div', { className: 'tvn-ctxMetaRow' }, t('ctx.preview.reasons', { reasons: reason || '—' }) + (Number.isInteger(a.round) ? ' · ' + t('ctx.preview.round', { round: a.round }) : '')))
        })) : h('div', { className: 'tvn-aiHint' }, t('ctx.preview.noActive')),
        h('div', { className: 'tvn-ctxSubTitle' }, t('ctx.preview.skipped', { count: skipped.length })),
        skipped.length ? h('ul', { className: 'tvn-ctxList' }, skipped.map(function (s, i) {
          let detail = ''
          if (typeof s.detail === 'string') detail = s.detail
          else if (typeof s.detail === 'number' || typeof s.detail === 'boolean') detail = String(s.detail)
          return h('li', { key: String(s.bookId || '') + ':' + String(s.entryId || '') + ':' + i, className: 'tvn-ctxItem isSkipped' },
            h('div', { className: 'tvn-ctxItemHead' },
              h('span', { className: 'tvn-ctxItemName' }, (s.title || s.entryId || '(整本)')),
              h('span', { className: 'tvn-ctxBadge' }, s.bookName || '')),
            h('div', { className: 'tvn-ctxMetaRow' }, t('ctx.preview.skippedReason', { reason: String(s.reason || 'skipped') + (detail ? ' (' + detail + ')' : '') })))
        })) : h('div', { className: 'tvn-aiHint' }, t('ctx.preview.noSkipped'))),
      warnings.length ? h('div', { className: 'tvn-ctxWarnings' },
        h('div', { className: 'tvn-ctxMetaTitle' }, t('ctx.preview.warnings', { count: warnings.length })),
        warnings.map(function (w, i) { return h('div', { key: w.code + ':' + i, className: 'tvn-inlineWarn' }, String(w.code || '') + '：' + String(w.message || '')) })) : null)
  }

  function TavernContextDialog(props) {
    const t = props.t
    const sessionId = props.sessionId
    const aliveRef = useRef(true)
    const fileRef = useRef(null)
    const [tab, setTab] = useState('binding')
    const [lib, setLib] = useState(null)
    const [preview, setPreview] = useState(null)
    const [draft, setDraft] = useState(null)
    const [versions, setVersions] = useState({ cardId: '', list: [], loading: false, error: '' })
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState('')
    const [expanded, setExpanded] = useState({})
    const [expandedPending, setExpandedPending] = useState(false)
    const [simInput, setSimInput] = useState('')
    const [personaDraft, setPersonaDraft] = useState(null)
    const [wbDraft, setWbDraft] = useState(null)
    const storeView = useStore()
    const cardsList = (storeView.data && Array.isArray(storeView.data.cards)) ? storeView.data.cards : []
    const personas = lib && Array.isArray(lib.personas) ? lib.personas : []
    const worldbooks = lib && Array.isArray(lib.worldbooks) ? lib.worldbooks : []
    const promptPresets = lib && Array.isArray(lib.promptPresets) ? lib.promptPresets : []

    async function loadVersions(cardId) {
      if (!cardId) { if (aliveRef.current) setVersions({ cardId: '', list: [], loading: false, error: '' }); return }
      if (aliveRef.current) setVersions({ cardId: cardId, list: [], loading: true, error: '' })
      try {
        const res = await tavernFetch('/context/card-versions?id=' + encodeURIComponent(cardId))
        if (aliveRef.current) setVersions({ cardId: cardId, list: Array.isArray(res.versions) ? res.versions : [], loading: false, error: '' })
      } catch (err) {
        if (aliveRef.current) setVersions({ cardId: cardId, list: [], loading: false, error: err && err.message ? err.message : String(err) })
      }
    }

    function adoptPreview(p, resetVersions) {
      setPreview(p)
      if (p && p.binding) {
        const nextDraft = contextBindingToDraft(p.binding, props.presetId || '')
        setDraft(nextDraft)
        if (nextDraft.cardId && (resetVersions || versions.cardId !== nextDraft.cardId)) loadVersions(nextDraft.cardId)
      } else if (p && !p.binding) {
        setDraft(contextBindingToDraft(null, props.presetId || ''))
      }
    }

    async function loadPreviewOnly(input) {
      const query = '/context/preview?sessionId=' + encodeURIComponent(sessionId) + (input ? '&input=' + encodeURIComponent(input) : '')
      const p = await tavernFetch(query)
      if (aliveRef.current) setPreview(p)
      return p
    }

    useEffect(function () {
      aliveRef.current = true
      setLoading(true); setError(''); setNotice('')
      Promise.all([tavernFetch('/context/libraries'), tavernFetch('/context/preview?sessionId=' + encodeURIComponent(sessionId))]).then(function (results) {
        if (!aliveRef.current) return
        setLib(results[0])
        adoptPreview(results[1], true)
        setLoading(false)
      }).catch(function (err) {
        if (!aliveRef.current) return
        setError(t('ctx.loadFailed', { message: err && err.message ? err.message : String(err) }))
        setLoading(false)
      })
      return function () { aliveRef.current = false }
    }, [sessionId])

    function updateDraft(patch) {
      setDraft(function (prev) { return Object.assign({}, prev || contextBindingToDraft(null, props.presetId || ''), patch) })
    }

    function chooseCard(value) {
      setDraft(function (prev) { return Object.assign({}, prev || {}, { cardId: value, cardVersionId: null }) })
      setNotice(''); setError('')
      loadVersions(value)
    }

    function toggleWorldbook(id) {
      const current = draft && Array.isArray(draft.worldbookIds) ? draft.worldbookIds.slice() : []
      const at = current.indexOf(id)
      if (at >= 0) current.splice(at, 1)
      else current.push(id)
      updateDraft({ worldbookIds: current })
    }

    async function saveBinding() {
      if (!draft || busy) return
      setBusy('save'); setError(''); setNotice('')
      try {
        const payload = {
          sessionId: sessionId,
          cardId: draft.cardId || '',
          cardVersionId: draft.cardVersionId || null,
          embeddedWorldbook: draft.embeddedWorldbook === true,
          worldbookIds: Array.isArray(draft.worldbookIds) ? draft.worldbookIds : [],
          personaId: draft.personaId || null,
          personaOverride: draft.personaOverride === null ? null : String(draft.personaOverride),
          guide: { enabled: !!draft.guide && draft.guide.enabled === true, text: draft.guide && typeof draft.guide.text === 'string' ? draft.guide.text : '' },
          promptPresetId: draft.promptPresetId || 'balanced',
          agentPreset: draft.agentPreset || props.presetId || 'tavern-play',
        }
        const res = await tavernFetch('/context/binding/save', { method: 'POST', body: JSON.stringify(payload) })
        if (!aliveRef.current) return
        setDraft(contextBindingToDraft(res.binding, props.presetId || ''))
        if (res.preview) setPreview(res.preview)
        setNotice(t('ctx.saved'))
        setTab('preview')
      } catch (err) {
        if (aliveRef.current) setError(t('ctx.saveFailed', { message: err && err.message ? err.message : String(err) }))
      } finally {
        if (aliveRef.current) setBusy('')
      }
    }

    async function runSimulation() {
      if (busy) return
      setBusy('sim'); setError(''); setNotice('')
      try {
        await loadPreviewOnly(simInput.trim())
        if (aliveRef.current) setExpandedPending(true)
      } catch (err) {
        if (aliveRef.current) setError(err && err.message ? err.message : String(err))
      } finally {
        if (aliveRef.current) setBusy('')
      }
    }

    async function refreshPreview() {
      if (busy) return
      setBusy('preview'); setError('')
      try { await loadPreviewOnly(simInput.trim()) } catch (err) { if (aliveRef.current) setError(err && err.message ? err.message : String(err)) }
      finally { if (aliveRef.current) setBusy('') }
    }

    async function reloadLibraries(message) {
      const fresh = await tavernFetch('/context/libraries')
      if (!aliveRef.current) return null
      setLib(fresh)
      if (message) setNotice(message)
      return fresh
    }

    async function savePersona() {
      if (!personaDraft || busy) return
      if (typeof personaDraft.name !== 'string' || personaDraft.name.trim() === '') { setError(t('ctx.library.personaNeedName')); return }
      setBusy('persona'); setError(''); setNotice('')
      try {
        const res = await tavernFetch('/context/persona/save', { method: 'POST', body: JSON.stringify({ id: personaDraft.id || undefined, name: personaDraft.name, description: personaDraft.description || '', text: personaDraft.text || '' }) })
        await reloadLibraries(t('ctx.library.personaSaved', { name: res.persona.name }))
        setPersonaDraft(null)
      } catch (err) { if (aliveRef.current) setError(err && err.message ? err.message : String(err)) }
      finally { if (aliveRef.current) setBusy('') }
    }

    async function deletePersona(id) {
      if (busy) return
      setBusy('persona-delete'); setError(''); setNotice('')
      try {
        await tavernFetch('/context/persona/delete', { method: 'POST', body: JSON.stringify({ id: id }) })
        if (draft && draft.personaId === id) updateDraft({ personaId: null })
        if (personaDraft && personaDraft.id === id) setPersonaDraft(null)
        await reloadLibraries(t('ctx.library.personaDeleted'))
      } catch (err) { if (aliveRef.current) setError(err && err.message ? err.message : String(err)) }
      finally { if (aliveRef.current) setBusy('') }
    }

    async function editWorldbook(id) {
      if (busy) return
      setBusy('wb-load'); setError(''); setNotice('')
      try {
        const res = await tavernFetch('/context/worldbook?id=' + encodeURIComponent(id))
        if (!aliveRef.current) return
        const wb = res.worldbook
        setWbDraft({ id: wb.id, name: wb.name || '', description: wb.description || '', enabled: wb.enabled === true, bookText: JSON.stringify(wb.book, null, 2) })
      } catch (err) { if (aliveRef.current) setError(err && err.message ? err.message : String(err)) }
      finally { if (aliveRef.current) setBusy('') }
    }

    async function saveWorldbookDraft() {
      if (!wbDraft || busy) return
      let parsed
      try { parsed = JSON.parse(wbDraft.bookText) } catch (err) { setError(t('ctx.library.wbBadJson', { message: err && err.message ? err.message : String(err) })); return }
      if (parsed === null || typeof parsed !== 'object') { setError(t('ctx.library.wbNeedJson')); return }
      setBusy('wb-save'); setError(''); setNotice('')
      try {
        const res = await tavernFetch('/context/worldbook/save', { method: 'POST', body: JSON.stringify({ id: wbDraft.id, name: wbDraft.name, description: wbDraft.description || '', enabled: wbDraft.enabled === true, book: parsed }) })
        setWbDraft(null)
        await reloadLibraries(t('ctx.library.wbSaved', { name: res.worldbook.name }))
      } catch (err) { if (aliveRef.current) setError(err && err.message ? err.message : String(err)) }
      finally { if (aliveRef.current) setBusy('') }
    }

    async function toggleWorldbookEnabled(wb) {
      if (busy) return
      setBusy('wb-toggle'); setError(''); setNotice('')
      try {
        await tavernFetch('/context/worldbook/save', { method: 'POST', body: JSON.stringify({ id: wb.id, enabled: wb.enabled !== true }) })
        await reloadLibraries(t('ctx.library.wbEnabled'))
      } catch (err) { if (aliveRef.current) setError(err && err.message ? err.message : String(err)) }
      finally { if (aliveRef.current) setBusy('') }
    }

    async function deleteWorldbook(wb) {
      if (busy) return
      setBusy('wb-delete'); setError(''); setNotice('')
      try {
        await tavernFetch('/context/worldbook/delete', { method: 'POST', body: JSON.stringify({ id: wb.id }) })
        if (draft && Array.isArray(draft.worldbookIds) && draft.worldbookIds.indexOf(wb.id) >= 0) updateDraft({ worldbookIds: draft.worldbookIds.filter(function (x) { return x !== wb.id }) })
        if (wbDraft && wbDraft.id === wb.id) setWbDraft(null)
        await reloadLibraries(t('ctx.library.wbDeleted'))
      } catch (err) { if (aliveRef.current) setError(err && err.message ? err.message : String(err)) }
      finally { if (aliveRef.current) setBusy('') }
    }

    async function exportWorldbook(wb) {
      if (busy) return
      setBusy('wb-export'); setError(''); setNotice('')
      try {
        const response = await fetch(API + '/context/worldbook/export?id=' + encodeURIComponent(wb.id), { credentials: 'same-origin', cache: 'no-store' })
        if (!response.ok) throw new Error('HTTP ' + response.status)
        const blob = await response.blob()
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = String(wb.name || 'worldbook').replace(/[\\/:*?"<>|]+/g, '_') + '.json'
        document.body.appendChild(a)
        a.click()
        a.remove()
        window.setTimeout(function () { try { URL.revokeObjectURL(url) } catch {} }, 1000)
      } catch (err) { if (aliveRef.current) setError(t('ctx.library.wbExportFailed', { message: err && err.message ? err.message : String(err) })) }
      finally { if (aliveRef.current) setBusy('') }
    }

    async function importWorldbookFile(event) {
      const file = event.target && event.target.files && event.target.files[0]
      if (event.target) event.target.value = ''
      if (!file || busy) return
      setBusy('wb-import'); setError(''); setNotice('')
      try {
        let parsed
        try { parsed = JSON.parse(await file.text()) } catch (err) { throw new Error(t('ctx.library.wbImportBad', { message: err && err.message ? err.message : String(err) })) }
        if (parsed === null || typeof parsed !== 'object') throw new Error(t('ctx.library.wbNeedJson'))
        const suggested = parsed && typeof parsed.name === 'string' && parsed.name.trim() !== '' ? parsed.name.trim() : String(file.name || 'worldbook').replace(/\.[^.]+$/, '')
        const res = await tavernFetch('/context/worldbook/import', { method: 'POST', body: JSON.stringify({ book: parsed, name: suggested }) })
        await reloadLibraries(t('ctx.library.wbImported', { name: res.worldbook.name }))
      } catch (err) { if (aliveRef.current) setError(err && err.message ? err.message : String(err)) }
      finally { if (aliveRef.current) setBusy('') }
    }

    async function deleteCustomPreset(id) {
      if (busy) return
      setBusy('preset-delete'); setError(''); setNotice('')
      try {
        await tavernFetch('/context/prompt-preset/delete', { method: 'POST', body: JSON.stringify({ id: id }) })
        await reloadLibraries('')
      } catch (err) { if (aliveRef.current) setError(err && err.message ? err.message : String(err)) }
      finally { if (aliveRef.current) setBusy('') }
    }

    function renderBinding() {
      if (!draft) return h('div', { className: 'tvn-aiHint' }, t('ctx.library.personaEmpty'))
      const cardKnown = cardsList.some(function (c) { return c.id === draft.cardId })
      const verState = versions && versions.cardId === draft.cardId ? versions : { list: [], loading: true, error: '' }
      const personaMode = draft.personaOverride !== null ? '__override__' : (draft.personaId || '')
      const personaKnown = !draft.personaId || personas.some(function (p) { return p.id === draft.personaId })
      const preset = promptPresets.find(function (p) { return p.id === draft.promptPresetId })
      return h('div', { className: 'tvn-ctxBody' },
        preview && preview.isTavern === false ? h('div', { className: 'tvn-openNote' }, t('ctx.nonTavern')) : null,
        h('label', { className: 'tvn-openingField' },
          h('span', { className: 'tvn-selectCaption' }, t('ctx.card')),
          h('select', { className: 'tvn-select', value: draft.cardId || '', onChange: function (e) { chooseCard(e.target.value) } },
            h('option', { value: '' }, t('ctx.cardNone')),
            cardsList.map(function (c) { return h('option', { key: c.id, value: c.id }, c.name || c.baseName || c.id) }),
            draft.cardId && !cardKnown ? h('option', { value: draft.cardId }, draft.cardId + '（已不在角色卡库）') : null)),
        h('label', { className: 'tvn-openingField' },
          h('span', { className: 'tvn-selectCaption' }, t('ctx.version')),
          h('select', { className: 'tvn-select', value: draft.cardVersionId || '', disabled: !draft.cardId || verState.loading, onChange: function (e) { updateDraft({ cardVersionId: e.target.value || null }) } },
            h('option', { value: '' }, t('ctx.versionFollow')),
            (verState.list || []).map(function (v) { return h('option', { key: v.id, value: v.id }, t('ctx.versionPinned') + ' · ' + (v.name || v.id) + (v.isActive ? '（当前）' : '')) }),
            draft.cardVersionId && !(verState.list || []).some(function (v) { return v.id === draft.cardVersionId }) ? h('option', { value: draft.cardVersionId }, t('ctx.versionPinned') + ' · ' + draft.cardVersionId) : null),
          verState.loading ? h('span', { className: 'tvn-aiHint' }, t('ctx.versionsLoading')) : (verState.error ? h('span', { className: 'tvn-inlineWarn' }, verState.error) : null)),
        h('label', { className: 'tvn-ctxCheck' },
          h('input', { type: 'checkbox', checked: draft.embeddedWorldbook === true, onChange: function (e) { updateDraft({ embeddedWorldbook: e.target.checked }) } }),
          h('span', { className: 'tvn-ctxCheckText' }, h('span', null, t('ctx.embedded')), h('span', { className: 'tvn-aiHint' }, t('ctx.embeddedHint')))),
        h('div', { className: 'tvn-openingField' },
          h('span', { className: 'tvn-selectCaption' }, t('ctx.worldbooks')),
          !worldbooks.length ? h('div', { className: 'tvn-aiHint' }, t('ctx.worldbooksEmpty')) : h('div', { className: 'tvn-ctxChecks' }, worldbooks.map(function (wb) {
            const checked = Array.isArray(draft.worldbookIds) && draft.worldbookIds.indexOf(wb.id) >= 0
            return h('label', { key: wb.id, className: 'tvn-ctxCheck' },
              h('input', { type: 'checkbox', checked: checked, onChange: function () { toggleWorldbook(wb.id) } }),
              h('span', { className: 'tvn-ctxCheckText' }, h('span', null, wb.name + ' · ' + t('ctx.wbEntries', { count: wb.entryCount })),
                wb.enabled === true ? null : h('span', { className: 'tvn-inlineWarn' }, t('ctx.wbDisabled'))))
          }))),
        h('label', { className: 'tvn-openingField' },
          h('span', { className: 'tvn-selectCaption' }, t('ctx.persona')),
          h('select', { className: 'tvn-select', value: personaMode, onChange: function (e) {
            const value = e.target.value
            if (value === '__override__') updateDraft({ personaId: null, personaOverride: draft.personaOverride !== null ? draft.personaOverride : '' })
            else if (value === '') updateDraft({ personaId: null, personaOverride: null })
            else updateDraft({ personaId: value, personaOverride: null })
          } },
            h('option', { value: '' }, t('ctx.personaNone')),
            personas.map(function (p) { return h('option', { key: p.id, value: p.id }, p.name) }),
            !personaKnown ? h('option', { value: draft.personaId }, draft.personaId + '（已不存在）') : null,
            h('option', { value: '__override__' }, t('ctx.personaOverride'))),
          draft.personaOverride !== null ? h(React.Fragment, null,
            h('textarea', { className: 'tvn-textarea', rows: 4, value: draft.personaOverride, placeholder: t('ctx.library.personaText'), 'aria-label': t('ctx.personaOverride'), onChange: function (e) { updateDraft({ personaOverride: e.target.value }) } }),
            h('span', { className: 'tvn-aiHint' }, t('ctx.personaOverrideHint'))) : null),
        h('div', { className: 'tvn-ctxGuide' },
          h('label', { className: 'tvn-ctxCheck' },
            h('input', { type: 'checkbox', checked: !!draft.guide && draft.guide.enabled === true, onChange: function (e) { updateDraft({ guide: { enabled: e.target.checked, text: draft.guide ? draft.guide.text : '' } }) } }),
            h('span', { className: 'tvn-ctxCheckText' }, h('span', null, t('ctx.guideEnable')))),
          h('textarea', { className: 'tvn-textarea', rows: 4, value: draft.guide ? draft.guide.text : '', placeholder: t('ctx.guidePlaceholder'), 'aria-label': t('ctx.guide'), onChange: function (e) { updateDraft({ guide: { enabled: !!draft.guide && draft.guide.enabled === true, text: e.target.value } }) } })),
        h('label', { className: 'tvn-openingField' },
          h('span', { className: 'tvn-selectCaption' }, t('ctx.promptPreset')),
          h('select', { className: 'tvn-select', value: draft.promptPresetId || 'balanced', onChange: function (e) { updateDraft({ promptPresetId: e.target.value }) } },
            promptPresets.map(function (p) { return h('option', { key: p.id, value: p.id }, p.name + ' · ' + (p.builtin ? t('ctx.presetBuiltin') : t('ctx.presetCustom')) + '（' + p.id + '）') })),
          preset ? h('span', { className: 'tvn-aiHint' }, t('ctx.presetBlocks', { blocks: (preset.blocks || []).map(function (b) { return b.title || b.kind }).join(' → ') })) : null),
        h('div', { className: 'tvn-rewindActions' },
          h('button', { type: 'button', className: 'tvn-btn', disabled: !!busy, onClick: function () { setNotice(''); setError(''); setTab('preview') } }, t('ctx.toPreview')),
          h('button', { type: 'button', className: 'tvn-btn primary', disabled: !!busy, onClick: saveBinding }, busy === 'save' ? t('ctx.saving') : t('ctx.save'))))
    }

    function renderLibrary() {
      return h('div', { className: 'tvn-ctxBody' },
        h('div', { className: 'tvn-ctxLibSection' },
          h('div', { className: 'tvn-setHead' }, t('ctx.library.personas')),
          personaDraft ? h('div', { className: 'tvn-ctxEditor' },
            h('label', { className: 'tvn-openingField' }, h('span', { className: 'tvn-selectCaption' }, t('ctx.library.personaName')),
              h('input', { className: 'tvn-versionInput', value: personaDraft.name || '', maxLength: 80, onChange: function (e) { setPersonaDraft(Object.assign({}, personaDraft, { name: e.target.value })) } })),
            h('label', { className: 'tvn-openingField' }, h('span', { className: 'tvn-selectCaption' }, t('ctx.library.personaDesc')),
              h('input', { className: 'tvn-versionInput', value: personaDraft.description || '', maxLength: 500, onChange: function (e) { setPersonaDraft(Object.assign({}, personaDraft, { description: e.target.value })) } })),
            h('label', { className: 'tvn-openingField' }, h('span', { className: 'tvn-selectCaption' }, t('ctx.library.personaText')),
              h('textarea', { className: 'tvn-textarea', rows: 5, maxLength: 40000, value: personaDraft.text || '', onChange: function (e) { setPersonaDraft(Object.assign({}, personaDraft, { text: e.target.value })) } })),
            h('div', { className: 'tvn-rewindActions' },
              h('button', { type: 'button', className: 'tvn-btn', disabled: !!busy, onClick: function () { setPersonaDraft(null) } }, t('ctx.library.wbCancel')),
              h('button', { type: 'button', className: 'tvn-btn primary', disabled: !!busy, onClick: savePersona }, busy === 'persona' ? t('ctx.saving') : t('ctx.library.personaSave')))) : null,
          personas.length ? h('div', { className: 'tvn-ctxLibList' }, personas.map(function (p) {
            return h('div', { key: p.id, className: 'tvn-ctxLibRow' },
              h('div', { className: 'tvn-ctxLibText' }, h('div', { className: 'tvn-ctxItemName' }, p.name), p.description ? h('div', { className: 'tvn-aiHint' }, p.description) : null, h('div', { className: 'tvn-ctxSnippet' }, p.text.length > 140 ? p.text.slice(0, 140) + '…' : p.text)),
              h('div', { className: 'tvn-ctxLibActions' },
                h('button', { type: 'button', className: 'tvn-btn', disabled: !!busy, onClick: function () { setPersonaDraft({ id: p.id, name: p.name, description: p.description || '', text: p.text || '' }) } }, t('ctx.library.personaEdit')),
                h('button', { type: 'button', className: 'tvn-btn danger', disabled: !!busy, onClick: function () { deletePersona(p.id) } }, t('ctx.library.personaDelete'))))
          })) : h('div', { className: 'tvn-aiHint' }, t('ctx.library.personaEmpty')),
          h('div', { className: 'tvn-rewindActions' },
            h('button', { type: 'button', className: 'tvn-btn', disabled: !!busy, onClick: function () { setPersonaDraft({ name: '', description: '', text: '' }) } }, t('ctx.library.personaAdd')))),
        h('div', { className: 'tvn-ctxLibSection' },
          h('div', { className: 'tvn-setHead' }, t('ctx.library.worldbooks')),
          wbDraft ? h('div', { className: 'tvn-ctxEditor' },
            h('label', { className: 'tvn-ctxCheck' }, h('input', { type: 'checkbox', checked: wbDraft.enabled === true, onChange: function (e) { setWbDraft(Object.assign({}, wbDraft, { enabled: e.target.checked })) } }), h('span', null, t('ctx.library.wbEnabledLabel'))),
            h('label', { className: 'tvn-openingField' }, h('span', { className: 'tvn-selectCaption' }, t('ctx.library.wbName')),
              h('input', { className: 'tvn-versionInput', value: wbDraft.name || '', maxLength: 120, onChange: function (e) { setWbDraft(Object.assign({}, wbDraft, { name: e.target.value })) } })),
            h('label', { className: 'tvn-openingField' }, h('span', { className: 'tvn-selectCaption' }, t('ctx.library.wbDesc')),
              h('input', { className: 'tvn-versionInput', value: wbDraft.description || '', maxLength: 500, onChange: function (e) { setWbDraft(Object.assign({}, wbDraft, { description: e.target.value })) } })),
            h('label', { className: 'tvn-openingField' }, h('span', { className: 'tvn-selectCaption' }, t('ctx.library.wbJson')),
              h('textarea', { className: 'tvn-textarea tvn-mdInput tvn-ctxJson', rows: 12, spellCheck: false, value: wbDraft.bookText || '', onChange: function (e) { setWbDraft(Object.assign({}, wbDraft, { bookText: e.target.value })) } })),
            h('div', { className: 'tvn-rewindActions' },
              h('button', { type: 'button', className: 'tvn-btn', disabled: !!busy, onClick: function () { setWbDraft(null) } }, t('ctx.library.wbCancel')),
              h('button', { type: 'button', className: 'tvn-btn primary', disabled: !!busy, onClick: saveWorldbookDraft }, busy === 'wb-save' ? t('ctx.saving') : t('ctx.library.wbSave')))) : null,
          h('input', { ref: fileRef, type: 'file', accept: '.json,application/json', style: { display: 'none' }, onChange: importWorldbookFile }),
          h('div', { className: 'tvn-rewindActions' },
            h('button', { type: 'button', className: 'tvn-btn', disabled: !!busy, onClick: function () { if (fileRef.current) fileRef.current.click() } }, busy === 'wb-import' ? t('ctx.refreshing') : t('ctx.library.wbImport'))),
          worldbooks.length ? h('div', { className: 'tvn-ctxLibList' }, worldbooks.map(function (wb) {
            return h('div', { key: wb.id, className: 'tvn-ctxLibRow' },
              h('div', { className: 'tvn-ctxLibText' },
                h('div', { className: 'tvn-ctxItemName' }, wb.name + ' · ' + t('ctx.wbEntries', { count: wb.entryCount })),
                h('div', { className: 'tvn-aiHint' }, (wb.description ? wb.description + ' · ' : '') + (wb.enabled === true ? t('ctx.library.wbEnabledLabel') : t('ctx.wbDisabled')) + ' · ' + wb.id)),
              h('div', { className: 'tvn-ctxLibActions' },
                h('button', { type: 'button', className: 'tvn-btn', disabled: !!busy, onClick: function () { editWorldbook(wb.id) } }, t('ctx.library.wbEdit')),
                h('button', { type: 'button', className: 'tvn-btn', disabled: !!busy, onClick: function () { toggleWorldbookEnabled(wb) } }, wb.enabled === true ? t('ctx.library.wbDisable') : t('ctx.library.wbEnable')),
                h('button', { type: 'button', className: 'tvn-btn', disabled: !!busy, onClick: function () { exportWorldbook(wb) } }, t('ctx.library.wbExport')),
                h('button', { type: 'button', className: 'tvn-btn danger', disabled: !!busy, onClick: function () { deleteWorldbook(wb) } }, t('ctx.library.wbDelete'))))
          })) : h('div', { className: 'tvn-aiHint' }, t('ctx.library.wbEmpty'))),
        h('div', { className: 'tvn-ctxLibSection' },
          h('div', { className: 'tvn-setHead' }, t('ctx.library.presets')),
          h('div', { className: 'tvn-aiHint' }, t('ctx.library.presetsHint')),
          h('div', { className: 'tvn-ctxLibList' }, promptPresets.map(function (p) {
            return h('div', { key: p.id, className: 'tvn-ctxLibRow' },
              h('div', { className: 'tvn-ctxLibText' },
                h('div', { className: 'tvn-ctxItemName' }, p.name + ' · ' + (p.builtin ? t('ctx.presetBuiltin') : t('ctx.presetCustom')) + ' · ' + p.id),
                h('div', { className: 'tvn-aiHint' }, p.description || ''),
                h('div', { className: 'tvn-ctxSnippet' }, (p.blocks || []).map(function (b) { return (b.title || b.kind) + (b.enabled === false ? '（关）' : '') }).join(' → '))),
              p.builtin ? null : h('div', { className: 'tvn-ctxLibActions' }, h('button', { type: 'button', className: 'tvn-btn danger', disabled: !!busy, onClick: function () { deleteCustomPreset(p.id) } }, t('ctx.library.wbDelete'))))
          }))))
    }

    function renderPreview() {
      const actual = preview && preview.lastActual ? preview.lastActual : null
      const pending = preview && preview.pending ? preview.pending : null
      const messages = actual && Array.isArray(actual.messages) ? actual.messages : []
      const warnings = preview && Array.isArray(preview.warnings) ? preview.warnings : []
      const pendingText = pending && typeof pending.text === 'string' ? pending.text : ''
      return h('div', { className: 'tvn-ctxBody' },
        warnings.length ? h('div', { className: 'tvn-ctxWarnings' }, h('div', { className: 'tvn-ctxMetaTitle' }, t('ctx.preview.warnings', { count: warnings.length })),
          warnings.map(function (w, i) { return h('div', { key: w.code + ':' + i, className: 'tvn-inlineWarn' }, String(w.code || '') + '：' + String(w.message || '')) })) : null,
        h('div', { className: 'tvn-ctxLibSection' },
          h('div', { className: 'tvn-setHead' }, t('ctx.preview.actual')),
          h('div', { className: 'tvn-rewindActions', style: { marginTop: '0' } },
            h('button', { type: 'button', className: 'tvn-btn', disabled: !!busy, onClick: refreshPreview }, busy === 'preview' ? t('ctx.refreshing') : t('ctx.preview.reload'))),
          !actual ? h('div', { className: 'tvn-aiHint' }, t('ctx.preview.noActual')) : h(React.Fragment, null,
            h('div', { className: 'tvn-ctxMetaRow' }, t('ctx.preview.model', { model: (actual.provider || '?') + '/' + (actual.model || '?') }) + ' · ' + t('ctx.preview.capturedAt', { time: formatContextTime(actual.capturedAt) })),
            actual.truncated ? h('div', { className: 'tvn-inlineWarn' }, t('ctx.preview.truncated')) : null,
            actual.metaMatched ? h('div', { className: 'tvn-setSaved' }, t('ctx.preview.matched')) : h('div', { className: 'tvn-inlineWarn' }, t('ctx.preview.unmatched')),
            h('div', { className: 'tvn-ctxSubTitle' }, t('ctx.preview.messages', { count: messages.length })),
            h('div', { className: 'tvn-ctxMessages' }, messages.map(function (m) {
              const isOpen = expanded[m.index] === true
              const full = typeof m.text === 'string' ? m.text : ''
              const shown = isOpen || full.length <= 240 ? full : full.slice(0, 240) + '…'
              return h('div', { key: m.index, className: 'tvn-ctxMsg' + (m.tavernSection ? ' isTavern' : '') },
                h('div', { className: 'tvn-ctxMsgHead' },
                  h('span', { className: 'tvn-ctxMsgRole' }, m.role || '?'),
                  h('span', { className: 'tvn-ctxMsgKind' }, m.kind || ''),
                  m.tavernSection ? h('span', { className: 'tvn-ctxBadge on' }, t('ctx.preview.tavernSection')) : null,
                  h('span', { className: 'tvn-ctxMsgChars' }, String(m.chars == null ? full.length : m.chars) + ' chars'),
                  m.truncated ? h('span', { className: 'tvn-inlineWarn' }, 'truncated') : null,
                  h('button', { type: 'button', className: 'tvn-btn tvn-ctxExpand', onClick: function () { setExpanded(function (prev) { const next = Object.assign({}, prev); if (isOpen) delete next[m.index]; else next[m.index] = true; return next }) } }, isOpen ? t('ctx.preview.collapse') : t('ctx.preview.expand'))),
                h('pre', { className: 'tvn-ctxPre' }, shown))
            })),
            actual.meta ? ContextMetaView({ meta: actual.meta, t: t }) : null)),
        h('div', { className: 'tvn-ctxLibSection' },
          h('div', { className: 'tvn-setHead' }, t('ctx.preview.pending')),
          h('div', { className: 'tvn-aiHint' }, t('ctx.preview.pendingHint')),
          h('label', { className: 'tvn-openingField' }, h('span', { className: 'tvn-selectCaption' }, t('ctx.preview.pendingInput')),
            h('textarea', { className: 'tvn-textarea', rows: 2, maxLength: 20000, value: simInput, onChange: function (e) { setSimInput(e.target.value) } })),
          h('div', { className: 'tvn-rewindActions' }, h('button', { type: 'button', className: 'tvn-btn', disabled: !!busy, onClick: runSimulation }, busy === 'sim' ? t('ctx.refreshing') : t('ctx.preview.pendingRun'))),
          !pending ? h('div', { className: 'tvn-aiHint' }, t('ctx.preview.pendingEmpty')) : h(React.Fragment, null,
            h('div', { className: 'tvn-ctxMetaRow' }, t('ctx.preview.pendingCurrent', { text: pending.currentInput || '（空）' })),
            pending.text === '' || pending.text === null || pending.text === undefined ? h('div', { className: 'tvn-aiHint' }, t('ctx.preview.pendingEmpty')) : h(React.Fragment, null,
              h('div', { className: 'tvn-ctxSubTitle' }, t('ctx.preview.pendingText', { tokens: pending.tokens || 0, chars: String(pending.text).length }),
                h('button', { type: 'button', className: 'tvn-btn tvn-ctxExpand', onClick: function () { setExpandedPending(!expandedPending) } }, expandedPending ? t('ctx.preview.collapse') : t('ctx.preview.expand'))),
              h('pre', { className: 'tvn-ctxPre' }, expandedPending ? pending.text : (pending.text.length > 240 ? pending.text.slice(0, 240) + '…' : pending.text))),
            pending.meta ? ContextMetaView({ meta: pending.meta, t: t }) : null)))
    }

    const tabs = [['binding', t('ctx.tab.binding')], ['library', t('ctx.tab.library')], ['preview', t('ctx.tab.preview')]]
    return h('div', {
      className: 'tvn-rewindMask tvn-ctxMask', role: 'presentation',
      onClick: function (event) { if (event.target === event.currentTarget && !busy) props.onClose() },
    }, h('div', {
      className: 'tvn-rewindDialog tvn-ctxDialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('ctx.title'),
      onKeyDown: function (event) { if (event.key === 'Escape' && !busy) props.onClose() },
    },
      h('div', { className: 'tvn-ctxHead' },
        h('div', { className: 'tvn-rewindTitle' }, t('ctx.title')),
        h('button', { type: 'button', className: 'tvn-iconBtn', title: t('ctx.close'), 'aria-label': t('ctx.close'), disabled: !!busy, onClick: function () { props.onClose() } }, '×')),
      h('div', { className: 'tvn-ctxTabs', role: 'tablist' }, tabs.map(function (item) {
        return h('button', { key: item[0], type: 'button', role: 'tab', 'aria-selected': tab === item[0], className: 'tvn-ctxTab' + (tab === item[0] ? ' on' : ''), disabled: !!busy, onClick: function () { setError(''); setNotice(''); setTab(item[0]); if (item[0] === 'preview' && !busy) { loadPreviewOnly(simInput.trim()).catch(function (err) { if (aliveRef.current) setError(err && err.message ? err.message : String(err)) }) } } }, item[1])
      })),
      notice ? h('div', { className: 'tvn-setSaved', role: 'status' }, notice) : null,
      error ? h('div', { className: 'tvn-inlineError', role: 'alert' }, error) : null,
      loading ? h('div', { className: 'tvn-openBusy', role: 'status' }, h('span', { className: 'tvn-spinner small' }), t('ctx.loading'))
        : tab === 'binding' ? renderBinding() : tab === 'library' ? renderLibrary() : renderPreview(),
      busy ? h('div', { className: 'tvn-openBusy', role: 'status' }, h('span', { className: 'tvn-spinner small' }), busy === 'save' ? t('ctx.saving') : t('ctx.refreshing')) : null))
  }

