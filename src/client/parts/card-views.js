  // ── structured views of card.md (same source of truth as the raw editor) ──
  function classifyDocSection(title) {
    if (/世界观|世界书|世界树|world\s*(?:book|info|lore)/i.test(title)) return 'world'
    if (/^开场白|^备选开场/.test(title)) return 'opening'
    return 'persona'
  }
  function parseDocSections(md) {
    const text = String(md || '').replace(/\r\n?/g, '\n')
    const lines = text.split('\n')
    const prefix = []
    const raw = []
    let cur = null
    for (const line of lines) {
      const m = /^##\s+(.+?)\s*$/.exec(line)
      if (m) {
        if (cur) raw.push(cur)
        cur = { heading: line, title: m[1].replace(/[*_`]/g, '').trim(), lines: [] }
      } else if (cur) cur.lines.push(line)
      else prefix.push(line)
    }
    if (cur) raw.push(cur)
    return {
      prefix: prefix.join('\n'),
      sections: raw.map(function (s, i) {
        return { index: i, heading: s.heading, title: s.title, body: s.lines.join('\n').replace(/^\n+/, '').replace(/\s+$/, ''), kind: classifyDocSection(s.title) }
      }),
    }
  }
  function replaceDocSection(md, index, nextBody) {
    const parsed = parseDocSections(md)
    if (!parsed.sections.some(function (s) { return s.index === index })) return md
    const prefix = parsed.prefix.replace(/\s+$/, '')
    let out = prefix ? prefix + '\n\n' : ''
    for (const section of parsed.sections) {
      const body = (section.index === index ? String(nextBody == null ? '' : nextBody).replace(/\r\n?/g, '\n') : section.body).trim()
      out += section.heading + '\n' + (body ? '\n' + body + '\n\n' : '\n')
    }
    return out.replace(/\s+$/, '') + '\n'
  }

  // ── edit / AI view ────────────────────────────────────────────────────
  function EditorView(props) {
    const card = props.card
    const t = props.t
    const [content, setContent] = useState('')
    const [loaded, setLoaded] = useState(false)
    const [loading, setLoading] = useState(true)
    const [loadError, setLoadError] = useState('')
    const [dirty, setDirty] = useState(false)
    const [saving, setSaving] = useState(false)
    const [aiMode, setAiMode] = useState('supplement')
    const [instruction, setInstruction] = useState('')
    const [aiBusy, setAiBusy] = useState(false)
    const [aiError, setAiError] = useState('')
    const [aiNote, setAiNote] = useState('')
    const [tab, setTab] = useState(props.initialTab || 'markdown')
    const [dataDirty, setDataDirty] = useState(false)
    const docParsed = useMemo(function () { return parseDocSections(content) }, [content])

    useEffect(function () {
      let alive = true
      setLoading(true)
      setLoadError('')
      tavernFetch('/card?id=' + encodeURIComponent(card.id)).then(function (result) {
        if (!alive) return
        setContent(typeof result.content === 'string' ? result.content : '')
        setLoaded(true)
        setDirty(false)
        setLoading(false)
      }).catch(function (error) {
        if (!alive) return
        setLoadError(error && error.message ? error.message : String(error))
        setLoading(false)
      })
      return function () { alive = false }
    }, [card.id])

    function goBack() {
      if ((dirty || dataDirty) && !window.confirm(t('editor.discardConfirm'))) return
      props.onBack()
    }

    function onContentChange(event) {
      setContent(event.target.value)
      setDirty(true)
      setAiNote('')
    }

    async function runAi() {
      if (aiBusy || loading) return
      if (aiMode === 'modify' && instruction.trim() === '') {
        setAiError(t('editor.aiNeedsInstruction'))
        setAiNote('')
        return
      }
      setAiBusy(true)
      setAiError('')
      setAiNote('')
      try {
        const result = await tavernFetch('/ai-edit', {
          method: 'POST',
          body: JSON.stringify({ id: card.id, mode: aiMode, instruction: instruction.trim() }),
        })
        setContent(result.text)
        setDirty(true)
        const modelName = result.model ? result.model.provider + '/' + result.model.model : ''
        setAiNote(t('editor.aiPreviewNote', { model: modelName }))
      } catch (error) {
        setAiError(t('toast.aiFailed', { message: error && error.message ? error.message : String(error) }))
      } finally {
        setAiBusy(false)
      }
    }

    async function save() {
      if (saving || !loaded) return
      setSaving(true)
      try {
        const result = await tavernFetch('/card/save', { method: 'POST', body: JSON.stringify({ id: card.id, content: content }) })
        setDirty(false)
        props.onSaved(result)
      } catch (error) {
        props.notify('error', t('toast.saveFailed', { message: error && error.message ? error.message : String(error) }))
      } finally {
        setSaving(false)
      }
    }

    function renderDocSections(sections) {
      const introKey = tab === 'persona' ? 'editor.personaIntro' : tab === 'world' ? 'editor.worldIntro' : 'editor.openingIntro'
      const emptyKey = tab === 'persona' ? 'editor.noPersona' : tab === 'world' ? 'editor.noWorld' : 'editor.noOpening'
      return h('div', { className: 'tvn-docSections' },
        h('div', { className: 'tvn-openIntro' }, t(introKey)),
        sections.length === 0 ? h('div', { className: 'tvn-openNote' }, t(emptyKey)) : sections.map(function (section) {
          return h('section', { key: section.index, className: 'tvn-docSection' },
            h('div', { className: 'tvn-docSectionHead' },
              h('span', { className: 'tvn-docSectionTitle' }, section.title),
              h('span', { className: 'tvn-docSectionOrder' }, '§' + (section.index + 1))),
            h('textarea', {
              className: 'tvn-textarea tvn-sectionInput', value: section.body, spellCheck: false, disabled: saving || aiBusy,
              'aria-label': section.title,
              onChange: function (event) {
                const nextBody = event.target.value
                setContent(function (prev) { return replaceDocSection(prev, section.index, nextBody) })
                setDirty(true)
                setAiNote('')
              },
            }))
        }))
    }

    const docTabs = [
      { id: 'markdown', label: t('editor.tabMarkdown') },
      { id: 'persona', label: t('editor.tabPersona'), count: docParsed.sections.filter(function (s) { return s.kind === 'persona' }).length },
      { id: 'world', label: t('editor.tabWorld'), count: docParsed.sections.filter(function (s) { return s.kind === 'world' }).length },
      { id: 'opening', label: t('editor.tabOpening'), count: docParsed.sections.filter(function (s) { return s.kind === 'opening' }).length },
      { id: 'data', label: t('editor.tabData') },
      { id: 'versions', label: t('editor.tabVersions') },
      { id: 'photos', label: t('editor.tabPhotos') },
    ]
    const isDocTab = tab === 'markdown' || tab === 'persona' || tab === 'world' || tab === 'opening'
    const tabSections = docParsed.sections.filter(function (s) { return s.kind === tab })

    return h('div', { className: 'tvn-editor', onKeyDown: function (event) { if (event.key === 'Escape' && !aiBusy && isDocTab) goBack() } },
      h('div', { className: 'tvn-subHead' },
        h('button', { type: 'button', className: 'tvn-iconBtn', title: t('editor.back'), 'aria-label': t('editor.back'), onClick: goBack }, h(IconBack, { size: 16 })),
        h('div', { className: 'tvn-subTitles' },
          h('div', { className: 'tvn-subTitle' }, t('editor.title')),
          h('div', { className: 'tvn-subSub', title: card.name }, t('editor.subtitle', { name: card.name })))),
      h('div', { className: 'tvn-editTabs', role: 'tablist', 'aria-label': t('editor.tabsLabel') }, docTabs.map(function (item) {
        const on = tab === item.id
        return h('button', { key: item.id, type: 'button', role: 'tab', 'aria-selected': on ? 'true' : 'false', className: 'tvn-editTab' + (on ? ' on' : ''), disabled: aiBusy || saving, onClick: function () { setTab(item.id); setAiError('') } },
          h('span', null, item.label), item.count === undefined ? null : h('span', { className: 'tvn-editTabCount' }, String(item.count)))
      })),
      h('div', { className: 'tvn-editorScroll' },
        h('div', { className: 'tvn-tabPane', style: { display: isDocTab ? 'flex' : 'none' } },
          tab === 'markdown' ? h('section', { className: 'tvn-aiBox', 'aria-label': t('editor.aiTitle') },
            h('div', { className: 'tvn-aiHead' },
              h('span', { className: 'tvn-aiIcon' }, h(IconSparkle, { size: 15 })),
              h('span', { className: 'tvn-aiTitle' }, t('editor.aiTitle')),
              h('div', { className: 'tvn-seg', role: 'group', 'aria-label': t('editor.aiTitle') },
                h('button', { type: 'button', className: 'tvn-segBtn' + (aiMode === 'supplement' ? ' on' : ''), 'aria-pressed': aiMode === 'supplement', disabled: aiBusy, onClick: function () { setAiMode('supplement'); setAiError('') } }, t('editor.modeSupplement')),
                h('button', { type: 'button', className: 'tvn-segBtn' + (aiMode === 'modify' ? ' on' : ''), 'aria-pressed': aiMode === 'modify', disabled: aiBusy, onClick: function () { setAiMode('modify'); setAiError('') } }, t('editor.modeModify')))),
            h('textarea', {
              className: 'tvn-textarea tvn-aiInput', rows: 2, value: instruction, disabled: aiBusy,
              placeholder: aiMode === 'supplement' ? t('editor.instructionSupplement') : t('editor.instructionModify'),
              'aria-label': aiMode === 'supplement' ? t('editor.instructionSupplement') : t('editor.instructionModify'),
              onChange: function (event) { setInstruction(event.target.value) },
            }),
            h('div', { className: 'tvn-aiActions' },
              h('button', { type: 'button', className: 'tvn-btn primary', disabled: aiBusy || loading || !loaded || (aiMode === 'modify' && instruction.trim() === ''), onClick: runAi },
                h(IconSparkle, { size: 14 }),
                h('span', null, aiBusy ? t('editor.aiBusy') : (aiMode === 'supplement' ? t('editor.aiRunSupplement') : t('editor.aiRunModify')))),
              aiBusy ? h('span', { className: 'tvn-spinner small' }) : null),
            h('div', { className: 'tvn-aiHint' }, t('editor.aiHint')),
            aiError ? h('div', { className: 'tvn-inlineError', role: 'alert' }, aiError) : null,
            aiNote ? h('div', { className: 'tvn-aiNote', role: 'status' }, aiNote) : null) : null,
          loading ? h('div', { className: 'tvn-state' }, h('div', { className: 'tvn-spinner' }), h('span', null, t('editor.loading'))) : null,
          loadError ? h('div', { className: 'tvn-state isError', role: 'alert' }, loadError) : null,
          loaded && tab === 'markdown' ? h(React.Fragment, null,
            h('div', { className: 'tvn-mdHead' },
              h('span', { className: 'tvn-mdLabel' }, t('editor.mdLabel')),
              h('span', { className: 'tvn-mdMeta' }, t('editor.charCount', { n: content.length }))),
            h('textarea', {
              className: 'tvn-textarea tvn-mdInput', value: content, spellCheck: false, disabled: saving || aiBusy,
              'aria-label': t('editor.mdLabel'),
              onChange: onContentChange,
            })) : null,
          loaded && (tab === 'persona' || tab === 'world' || tab === 'opening') ? renderDocSections(tabSections) : null),
        h('div', { className: 'tvn-tabPane', style: { display: tab === 'data' ? 'flex' : 'none' } },
          h(DataEditor, { card: card, t: t, notify: props.notify, onDirtyChange: setDataDirty })),
        tab === 'versions' ? h('div', { className: 'tvn-tabPane isVersions' }, h(VersionManager, { card: card, t: t, notify: props.notify, onActivated: props.onVersionActivated })) : null,
        tab === 'photos' ? h('div', { className: 'tvn-tabPane isPhotos' }, h(PhotoManager, { card: card, t: t, notify: props.notify })) : null),
      isDocTab ? h('div', { className: 'tvn-footBar' },
        h('span', { className: 'tvn-footNote' + (dirty ? ' isDirty' : '') }, dirty ? t('editor.dirty') : t('editor.clean')),
        h('button', { type: 'button', className: 'tvn-btn', disabled: saving || aiBusy || !loaded || dirty || dataDirty || !props.canUndo || props.undoing, title: !props.canUndo ? t('sanitize.undoNone') : (dirty || dataDirty ? t('sanitize.dirty') : t('sanitize.undoTip')), onClick: props.onUndoSanitize }, h(IconUndo, { size: 14 }), h('span', null, props.undoing ? t('sanitize.undoing') : t('sanitize.undo'))),
        h('button', { type: 'button', className: 'tvn-btn', disabled: saving || aiBusy || !loaded || dirty || dataDirty || props.undoing, title: dirty || dataDirty ? t('sanitize.dirty') : t('sanitize.singleTip'), onClick: props.onOpenSanitize }, h(IconShield, { size: 14 }), h('span', null, t('sanitize.single'))),
        h('button', { type: 'button', className: 'tvn-btn', disabled: saving || aiBusy, onClick: function () { exportCard(card, props.notify, t) } }, h(IconDownload, { size: 14 }), h('span', null, t('card.export'))),
        h('button', { type: 'button', className: 'tvn-btn primary', disabled: !dirty || saving || aiBusy || !loaded, onClick: save }, h('span', null, saving ? t('editor.saving') : t('editor.save')))) : null)
  }

  // ── opening picker view ───────────────────────────────────────────────
  function OpeningCreator(props) {
    const t = props.t
    const [models, setModels] = useState(null)
    const [modelsLoading, setModelsLoading] = useState(true)
    const [modelsError, setModelsError] = useState('')
    const [provider, setProvider] = useState('')
    const [model, setModel] = useState('')
    const [instruction, setInstruction] = useState('')
    const [draft, setDraft] = useState('')
    const [generating, setGenerating] = useState(false)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')
    const [note, setNote] = useState('')
    const busy = generating || saving

    useEffect(function () {
      let alive = true
      setModelsLoading(true); setModelsError('')
      tavernFetch('/models').then(function (result) {
        if (!alive) return
        const raw = result && result.models ? result.models : {}
        const groups = Array.isArray(raw.groups) ? raw.groups : []
        const valid = function (sel) {
          return !!(sel && sel.provider && sel.model && groups.some(function (g) { return g.id === sel.provider && Array.isArray(g.models) && g.models.some(function (m) { return m.id === sel.model }) }))
        }
        let chosen = null
        if (valid(result.effective)) chosen = result.effective
        else if (valid(result.ai)) chosen = result.ai
        else {
          const first = groups.find(function (g) { return Array.isArray(g.models) && g.models.length > 0 })
          if (first) chosen = { provider: first.id, model: first.models[0].id }
        }
        if (chosen) { setProvider(chosen.provider); setModel(chosen.model) }
        setModels({ groups: groups, preset: result.openingPreset || null })
        setModelsLoading(false)
      }).catch(function (err) {
        if (!alive) return
        setModelsError(err && err.message ? err.message : String(err)); setModelsLoading(false)
      })
      return function () { alive = false }
    }, [])

    const groups = models && Array.isArray(models.groups) ? models.groups : []
    const currentGroup = groups.find(function (g) { return g.id === provider }) || null
    const modelList = currentGroup && Array.isArray(currentGroup.models) ? currentGroup.models : []
    const preset = models ? models.preset : null
    const presetMissing = !!(models && (!preset || preset.available === false))
    const canGenerate = !busy && !modelsLoading && !presetMissing && instruction.trim() !== '' && provider !== '' && model !== ''

    async function generate() {
      if (!canGenerate) return
      setGenerating(true); setError(''); setNote('')
      try {
        const result = await tavernFetch('/opening/generate', { method: 'POST', body: JSON.stringify({ id: props.card.id, instruction: instruction.trim(), provider: provider, model: model }) })
        setDraft(typeof result.text === 'string' ? result.text : '')
        const modelName = result.model ? result.model.provider + '/' + result.model.model : provider + '/' + model
        const presetId = result.preset && result.preset.id ? result.preset.id : 'tavern-adult'
        setNote(t('openingCreator.generated', { model: modelName, preset: presetId }))
      } catch (err) {
        setError(t('openingCreator.failed', { message: err && err.message ? err.message : String(err) }))
      } finally { setGenerating(false) }
    }

    async function save() {
      if (busy || draft.trim() === '') return
      setSaving(true); setError('')
      try {
        const result = await tavernFetch('/opening/save', { method: 'POST', body: JSON.stringify({ id: props.card.id, text: draft }) })
        props.onSaved(result)
      } catch (err) {
        setError(t('openingCreator.saveFailed', { message: err && err.message ? err.message : String(err) }))
        setSaving(false)
      }
    }

    return h('div', {
      className: 'tvn-sanitizeMask', role: 'presentation',
      onClick: function (event) { if (event.target === event.currentTarget && !busy) props.onCancel() },
    },
      h('div', {
        className: 'tvn-sanitizeDialog tvn-openingDialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('openingCreator.title'),
        onKeyDown: function (event) { if (event.key === 'Escape' && !busy) props.onCancel() },
      },
        h('div', { className: 'tvn-sanitizeTitle' }, t('openingCreator.title')),
        h('div', { className: 'tvn-aiHint' }, t('openingCreator.hint', { name: props.card.name || '' })),
        modelsLoading ? h('div', { className: 'tvn-openBusy', role: 'status' }, h('span', { className: 'tvn-spinner small' }), t('openingCreator.loadingModels')) : null,
        modelsError ? h('div', { className: 'tvn-inlineError', role: 'alert' }, t('openingCreator.modelsFailed', { message: modelsError })) : null,
        !modelsLoading && !modelsError ? h(React.Fragment, null,
          h('div', { className: 'tvn-selectRow' },
            h('label', { className: 'tvn-selectLabel' }, h('span', { className: 'tvn-selectCaption' }, t('settings.aiProvider')),
              h('select', {
                className: 'tvn-select', value: provider, disabled: busy || groups.length === 0, 'aria-label': t('openingCreator.provider'),
                onChange: function (event) {
                  const next = groups.find(function (g) { return g.id === event.target.value })
                  if (!next) return
                  setProvider(next.id); setModel(next.models && next.models[0] ? next.models[0].id : ''); setNote('')
                },
              }, groups.length === 0 ? h('option', { value: '' }, t('settings.aiNone')) : null, groups.map(function (g) { return h('option', { key: g.id, value: g.id }, g.name + ' (' + g.id + ')') }))),
            h('label', { className: 'tvn-selectLabel' }, h('span', { className: 'tvn-selectCaption' }, t('settings.aiModel')),
              h('select', {
                className: 'tvn-select', value: model, disabled: busy || modelList.length === 0, 'aria-label': t('openingCreator.model'),
                onChange: function (event) { setModel(event.target.value); setNote('') },
              }, modelList.length === 0 ? h('option', { value: '' }, t('openingCreator.noModels')) : null, modelList.map(function (m) { return h('option', { key: m.id, value: m.id }, m.name + ' (' + m.id + ')') })))),
          h('div', { className: 'tvn-openingPreset' },
            h(IconSparkle, { size: 14 }),
            h('span', { className: 'tvn-openingPresetName' }, t('openingCreator.preset', { id: preset && preset.id ? preset.id : 'tavern-adult' })),
            presetMissing ? h('span', { className: 'tvn-inlineError' }, t('openingCreator.presetMissing')) : h('span', { className: 'tvn-openingPresetOk' }, t('openingCreator.presetReady'))),
          h('label', { className: 'tvn-openingField' },
            h('span', { className: 'tvn-selectCaption' }, t('openingCreator.instruction')),
            h('textarea', {
              className: 'tvn-textarea tvn-openingInstruction', rows: 4, value: instruction, maxLength: 4000, disabled: busy,
              placeholder: t('openingCreator.placeholder'), 'aria-label': t('openingCreator.instruction'),
              onChange: function (event) { setInstruction(event.target.value); setNote('') },
            })),
          h('div', { className: 'tvn-aiActions' },
            h('button', { type: 'button', className: 'tvn-btn primary', disabled: !canGenerate, onClick: generate },
              h(IconSparkle, { size: 14 }), h('span', null, generating ? t('openingCreator.generating') : (draft ? t('openingCreator.regenerate') : t('openingCreator.generate')))),
            generating ? h('span', { className: 'tvn-spinner small' }) : null),
          generating ? h('div', { className: 'tvn-aiHint', role: 'status' }, t('openingCreator.waiting')) : null,
          note ? h('div', { className: 'tvn-aiNote', role: 'status' }, note) : null,
          draft ? h('label', { className: 'tvn-openingField' },
            h('span', { className: 'tvn-selectCaption' }, t('openingCreator.preview')),
            h('textarea', {
              className: 'tvn-textarea tvn-openingDraft', rows: 10, value: draft, disabled: busy,
              'aria-label': t('openingCreator.preview'), onChange: function (event) { setDraft(event.target.value) },
            })) : null,
          draft ? h('div', { className: 'tvn-aiHint' }, t('openingCreator.saveHint')) : null) : null,
        error ? h('div', { className: 'tvn-inlineError', role: 'alert' }, error) : null,
        h('div', { className: 'tvn-sanitizeActions' },
          h('button', { type: 'button', className: 'tvn-btn', disabled: busy, onClick: props.onCancel }, t('sanitize.cancel')),
          draft ? h('button', { type: 'button', className: 'tvn-btn primary', disabled: busy || draft.trim() === '', onClick: save }, h(IconCheck, { size: 14 }), h('span', null, saving ? t('openingCreator.saving') : t('openingCreator.save'))) : null)))
  }

  function OpeningView(props) {
    const card = props.card
    const t = props.t
    const [selected, setSelected] = useState(card.selectedOpening || 0)
    const [starting, setStarting] = useState(null)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')
    const [versions, setVersions] = useState([])
    const [versionId, setVersionId] = useState(card.activeVersionId || '')
    const [activeVersionId, setActiveVersionId] = useState(card.activeVersionId || '')
    const [versionsLoading, setVersionsLoading] = useState(true)
    const [versionsError, setVersionsError] = useState('')
    const [versionOpenings, setVersionOpenings] = useState(Array.isArray(card.openings) ? card.openings : [])
    const [previewLoading, setPreviewLoading] = useState(true)
    const [creatorOpen, setCreatorOpen] = useState(false)
    const selectAfterLoadRef = useRef(null)

    useEffect(function () {
      let alive = true
      setVersionsLoading(true); setVersionsError('')
      tavernFetch('/versions?id=' + encodeURIComponent(card.id)).then(function (result) {
        if (!alive) return
        const list = Array.isArray(result.versions) ? result.versions : []
        const active = result.activeId || (list[0] && list[0].id) || ''
        setVersions(list); setActiveVersionId(active); setVersionId(active); setVersionsLoading(false)
        if (!active) { setVersionOpenings(Array.isArray(card.openings) ? card.openings : []); setPreviewLoading(false) }
      }).catch(function (err) {
        if (!alive) return
        setVersionsError(err && err.message ? err.message : String(err)); setVersionsLoading(false); setPreviewLoading(false)
      })
      return function () { alive = false }
    }, [card.id])

    useEffect(function () {
      if (!versionId) return undefined
      let alive = true
      setPreviewLoading(true); setVersionsError('')
      tavernFetch('/version/preview?id=' + encodeURIComponent(card.id) + '&versionId=' + encodeURIComponent(versionId)).then(function (result) {
        if (!alive) return
        setVersionOpenings(Array.isArray(result.openings) ? result.openings : [])
        const preferred = selectAfterLoadRef.current !== null ? selectAfterLoadRef.current : (card.selectedOpening || 0)
        selectAfterLoadRef.current = null
        setSelected(versionId === activeVersionId ? preferred : 0)
        setPreviewLoading(false)
      }).catch(function (err) {
        if (!alive) return
        setVersionsError(err && err.message ? err.message : String(err)); setPreviewLoading(false)
      })
      return function () { alive = false }
    }, [card.id, versionId, activeVersionId])

    const openings = versionOpenings
    const busy = versionsLoading || previewLoading
    const selectedVersion = versions.find(function (v) { return v.id === versionId }) || null

    async function pick(index) {
      if (saving || busy) return
      setSaving(true)
      setStarting(index)
      setError('')
      try {
        // 父级会先激活所选版本、把该开场设为当前，再按酒馆预设开演。
        const ok = await props.onStart(index, versionId || undefined)
        if (ok && typeof props.onDone === 'function') props.onDone(index)
      } catch (err) {
        setError(t('opening.startFailed', { message: err && err.message ? err.message : String(err) }))
      } finally {
        setStarting(null)
        setSaving(false)
      }
    }

    async function handleCreated(result) {
      const opening = result && result.opening ? result.opening : null
      const savedIndex = opening && Number.isInteger(opening.index) ? opening.index : 0
      selectAfterLoadRef.current = savedIndex
      setCreatorOpen(false)
      setError('')
      if (props.onOpeningSaved) props.onOpeningSaved(result)
      props.notify('ok', t('openingCreator.saved', { opening: openingLabel(t, savedIndex), version: result && result.version ? result.version.name : '' }))
      try {
        const list = await tavernFetch('/versions?id=' + encodeURIComponent(card.id))
        const listVersions = Array.isArray(list.versions) ? list.versions : []
        const active = list.activeId || (listVersions[0] && listVersions[0].id) || ''
        setVersions(listVersions); setActiveVersionId(active); setVersionId(active)
        setVersionOpenings(opening && Array.isArray(opening.openings) ? opening.openings : [])
        setVersionsError('')
      } catch (err) {
        setVersionsError(err && err.message ? err.message : String(err))
      }
    }

    const canCreate = !busy && versionId !== '' && versionId === activeVersionId

    return h('div', { className: 'tvn-editor', onKeyDown: function (event) { if (event.key === 'Escape' && !saving) props.onBack() } },
      h('div', { className: 'tvn-subHead' },
        h('button', { type: 'button', className: 'tvn-iconBtn', title: t('opening.back'), 'aria-label': t('opening.back'), disabled: saving, onClick: props.onBack }, h(IconBack, { size: 16 })),
        h('div', { className: 'tvn-subTitles' },
          h('div', { className: 'tvn-subTitle' }, t('opening.title')),
          h('div', { className: 'tvn-subSub', title: card.name }, t('opening.subtitle', { name: card.name, count: openings.length })))),
      h('div', { className: 'tvn-openScroll' },
        h('div', { className: 'tvn-openIntro' }, t('opening.intro')),
        h('section', { className: 'tvn-versionPicker', 'aria-label': t('opening.versionTitle') },
          h('div', { className: 'tvn-openVersionHead' },
            h('div', { className: 'tvn-openVersionCopy' },
              h('div', { className: 'tvn-setBlockTitle' }, t('opening.versionTitle')),
              h('div', { className: 'tvn-aiHint' }, t('opening.versionHint'))),
            h('button', {
              type: 'button', className: 'tvn-btn primary', disabled: saving || !canCreate,
              title: !canCreate && !busy ? t('openingCreator.needActive') : t('openingCreator.buttonTip'),
              onClick: function () { setError(''); setCreatorOpen(true) },
            }, h(IconSparkle, { size: 14 }), h('span', null, t('openingCreator.button')))),
          versions.length > 0 ? h('select', {
            className: 'tvn-select tvn-versionSelect', value: versionId, disabled: saving || busy, 'aria-label': t('opening.versionTitle'),
            onChange: function (event) { setVersionId(event.target.value); setError('') },
          }, versions.map(function (version) {
            return h('option', { key: version.id, value: version.id }, version.name + (version.isActive ? ' · ' + t('version.activeShort') : ''))
          })) : null,
          selectedVersion && selectedVersion.id !== activeVersionId ? h('div', { className: 'tvn-aiHint' }, t('opening.versionSwitchNote')) : null,
          !busy && !canCreate ? h('div', { className: 'tvn-aiHint' }, t('openingCreator.needActive')) : null,
          versionsError ? h('div', { className: 'tvn-inlineError', role: 'alert' }, versionsError) : null),
        busy ? h('div', { className: 'tvn-openBusy', role: 'status' }, h('span', { className: 'tvn-spinner small' }), t('opening.versionLoading')) : null,
        !busy && openings.length <= 1 ? h('div', { className: 'tvn-openNote' }, t('opening.defaultNote')) : null,
        !busy ? h('div', { className: 'tvn-openList', role: 'group', 'aria-label': t('opening.title') },
          openings.map(function (item) {
            const on = item.index === selected
            const isBusy = starting === item.index
            return h('button', {
              key: item.index, type: 'button', 'aria-pressed': on ? 'true' : 'false',
              className: 'tvn-openCard' + (on ? ' on' : '') + (isBusy ? ' isStarting' : ''), disabled: saving,
              onClick: function () { pick(item.index) },
            },
              isBusy ? h('span', { className: 'tvn-radio tvn-radioBusy' }, h('span', { className: 'tvn-spinner small' })) : h('span', { className: 'tvn-radio' }, on ? h(IconCheck, { size: 11 }) : null),
              h('span', { className: 'tvn-openText' },
                h('span', { className: 'tvn-openTitle' },
                  h('span', null, openingLabel(t, item.index)),
                  on ? h('span', { className: 'tvn-currentPill' }, t('opening.current')) : null),
                h('span', { className: 'tvn-openExcerpt' }, item.text || '')))
          })) : null,
        error ? h('div', { className: 'tvn-inlineError', role: 'alert' }, error) : null,
        saving ? h('div', { className: 'tvn-openBusy', role: 'status' }, h('span', { className: 'tvn-spinner small' }), t('opening.starting')) : null),
      creatorOpen ? h(OpeningCreator, { card: card, t: t, onCancel: function () { setCreatorOpen(false) }, onSaved: handleCreated }) : null)
  }

  // ── conversations of one card: open / reorder / delete ─────────────────
  function ConversationView(props) {
    const card = props.card
    const t = props.t
    const conversations = Array.isArray(props.conversations) ? props.conversations : []
    const [busyId, setBusyId] = useState(null)
    const [busyKind, setBusyKind] = useState('')
    const [error, setError] = useState('')

    function formatTime(iso) {
      try {
        const d = new Date(iso)
        if (Number.isNaN(d.getTime())) return String(iso || '')
        return d.toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      } catch { return String(iso || '') }
    }

    function openRecord(record) {
      setError('')
      try {
        const uiWs = pluginCtx.get('uiWorkspace')
        if (!uiWs || typeof uiWs.openSession !== 'function') throw new Error('uiWorkspace.openSession unavailable')
        const origin = { name: 'conversations', card: card, surface: props.surface === 'sidebar' ? 'sidebar' : 'main' }
        tavernNav.rememberOrigin(record.sessionId, origin)
        tavernNav.setLastView(origin)
        uiWs.openSession(record.sessionId)
        try {
          const layout = pluginCtx.get('layout')
          if (layout && layout.panelInfo && layout.panelInfo.getSnapshot && layout.panelInfo.getSnapshot().activePanelId === PANEL_ID) layout.selectPanel(null)
        } catch {}
      } catch (err) {
        setError(t('conv.openFailed', { message: err && err.message ? err.message : String(err) }))
      }
    }

    async function moveRecord(record, delta) {
      if (busyId) return
      const index = conversations.findIndex(function (item) { return item.id === record.id })
      const target = index + delta
      if (index < 0 || target < 0 || target >= conversations.length) return
      const ids = conversations.map(function (item) { return item.id })
      const tmp = ids[index]; ids[index] = ids[target]; ids[target] = tmp
      setBusyId(record.id); setBusyKind('move'); setError('')
      try {
        const result = await tavernFetch('/conversations/reorder', { method: 'POST', body: JSON.stringify({ cardId: card.id, ids: ids }) })
        adoptServerState(result)
        props.notify('ok', t('conv.reorderSaved'))
      } catch (err) {
        const message = err && err.message ? err.message : String(err)
        setError(t('conv.reorderFailed', { message: message }))
      } finally {
        setBusyId(null); setBusyKind('')
      }
    }

    async function removeRecord(record) {
      if (busyId) return
      const label = openingLabel(t, record.opening)
      if (!window.confirm(t('conv.deleteConfirm', { name: card.name, opening: label }))) return
      setBusyId(record.id); setBusyKind('delete'); setError('')
      try {
        const uiWs = pluginCtx.get('uiWorkspace')
        const layout = pluginCtx.get('layout')
        const surface = props.surface === 'sidebar' ? 'sidebar' : 'main'
        const wasMainPanel = surface === 'main' && !!(layout && layout.panelInfo && layout.panelInfo.getSnapshot && layout.panelInfo.getSnapshot().activePanelId === PANEL_ID)
        tavernNav.setLastView({ name: 'conversations', card: card, surface: surface })
        const ensureTavernPanel = function () {
          if (!wasMainPanel) return
          try {
            if (layout && layout.panelInfo && layout.panelInfo.getSnapshot && layout.panelInfo.getSnapshot().activePanelId !== PANEL_ID) layout.selectPanel(PANEL_ID)
          } catch {}
        }
        let archived = false
        let archiveError = ''
        if (uiWs && typeof uiWs.archiveSession === 'function') {
          try {
            await uiWs.archiveSession(record.sessionId, { stopActivity: true })
            archived = true
            // 归档的是当前会话时，DSH 会清空主视图；把酒馆对话列表重新选回来，保持当前界面。
            ensureTavernPanel()
          } catch (archiveErr) {
            archiveError = archiveErr && archiveErr.message ? archiveErr.message : String(archiveErr)
          }
        } else {
          archiveError = t('conv.unavailable')
        }
        // 归档接口真的报错时保留记录，让用户能重试；旧客户端没有归档接口时只移除卡片记录并明确警告。
        if (!archived && archiveError !== t('conv.unavailable')) {
          setError(t('conv.deleteFailed', { message: archiveError }))
          return
        }
        const result = await tavernFetch('/conversations/delete', { method: 'POST', body: JSON.stringify({ cardId: card.id, conversationId: record.id }) })
        adoptServerState(result)
        tavernNav.forgetOrigin(record.sessionId)
        ensureTavernPanel()
        if (wasMainPanel) window.setTimeout(ensureTavernPanel, 0)
        if (archived) props.notify('ok', t('conv.deleted'))
        else props.notify('warn', t('conv.archiveWarn', { message: archiveError }))
      } catch (err) {
        const message = err && err.message ? err.message : String(err)
        setError(t('conv.deleteFailed', { message: message }))
        props.notify('error', t('conv.deleteFailed', { message: message }))
      } finally {
        setBusyId(null); setBusyKind('')
      }
    }

    return h('div', { className: 'tvn-editor', onKeyDown: function (event) { if (event.key === 'Escape' && !busyId) props.onBack() } },
      h('div', { className: 'tvn-subHead' },
        h('button', { type: 'button', className: 'tvn-iconBtn', title: t('opening.back'), 'aria-label': t('opening.back'), disabled: !!busyId, onClick: props.onBack }, h(IconBack, { size: 16 })),
        h('div', { className: 'tvn-subTitles' },
          h('div', { className: 'tvn-subTitle' }, t('conv.title')),
          h('div', { className: 'tvn-subSub', title: card.name }, t('conv.subtitle', { name: card.name, count: conversations.length })))),
      h('div', { className: 'tvn-openScroll' },
        h('div', { className: 'tvn-openIntro' }, t('conv.intro')),
        conversations.length === 0 ? h('div', { className: 'tvn-empty tvn-convEmpty' },
          h('div', { className: 'tvn-emptyIcon' }, h(IconChat, { size: 25 })),
          h('div', { className: 'tvn-emptyTitle' }, t('conv.emptyTitle')),
          h('div', { className: 'tvn-emptyDesc' }, t('conv.emptyDesc'))) : null,
        conversations.length > 0 ? h('div', { className: 'tvn-convList' }, conversations.map(function (record, index) {
          const busy = busyId === record.id
          const anyBusy = !!busyId
          const opening = openingLabel(t, record.opening)
          return h('div', { key: record.id, className: 'tvn-convRow' + (busy ? ' isBusy' : '') },
            h('button', { type: 'button', className: 'tvn-convMain', title: t('conv.open'), disabled: anyBusy, onClick: function () { openRecord(record) } },
              h('span', { className: 'tvn-convIndex' }, String(index + 1)),
              h('span', { className: 'tvn-convText' },
                h('span', { className: 'tvn-convTitle' }, opening),
                h('span', { className: 'tvn-convMeta' }, t('conv.createdAt', { time: formatTime(record.createdAt) }) + ' · ' + t('conv.session', { id: String(record.sessionId).slice(0, 8) })))),
            h('div', { className: 'tvn-convActs' },
              h('button', { type: 'button', className: 'tvn-mini', title: t('conv.moveUp'), 'aria-label': t('conv.moveUp'), disabled: anyBusy || index === 0, onClick: function () { moveRecord(record, -1) } },
                busy && busyKind === 'move' ? h('span', { className: 'tvn-spinner small' }) : h(IconArrowUp, { size: 14 })),
              h('button', { type: 'button', className: 'tvn-mini', title: t('conv.moveDown'), 'aria-label': t('conv.moveDown'), disabled: anyBusy || index === conversations.length - 1, onClick: function () { moveRecord(record, 1) } },
                h(IconArrowDown, { size: 14 })),
              h('button', { type: 'button', className: 'tvn-mini danger', title: t('conv.deleteLabel'), 'aria-label': t('conv.deleteLabel'), disabled: anyBusy, onClick: function () { removeRecord(record) } },
                busy && busyKind === 'delete' ? h('span', { className: 'tvn-spinner small' }) : h(IconTrash, { size: 14 }))))
        })) : null,
        error ? h('div', { className: 'tvn-inlineError', role: 'alert' }, error) : null,
        busyId ? h('div', { className: 'tvn-openBusy', role: 'status' }, h('span', { className: 'tvn-spinner small' }), busyKind === 'delete' ? t('conv.deleting') : t('conv.loading')) : null))
  }


