  // ── settings section ──────────────────────────────────────────────────
  function ToggleRow(props) {
    return h('div', { className: 'tvn-setRow' },
      h('div', { className: 'tvn-setText' },
        h('div', { className: 'tvn-setTitle' }, props.title),
        h('div', { className: 'tvn-setDesc' }, props.desc)),
      h('button', {
        type: 'button', role: 'switch', 'aria-checked': props.checked ? 'true' : 'false',
        'aria-label': props.title, title: props.title, disabled: props.disabled,
        className: 'tvn-switch' + (props.checked ? ' on' : ''),
        onClick: props.onToggle,
      }))
  }

  function SettingsSection() {
    const t = useTranslate()
    const snapshot = useStore()
    const [models, setModels] = useState(null)
    const [modelsError, setModelsError] = useState('')
    const [busy, setBusy] = useState('')
    const [error, setError] = useState('')
    const [aiNotice, setAiNotice] = useState('')
    const [entryNotice, setEntryNotice] = useState('')
    const [handoffNotice, setHandoffNotice] = useState('')

    useEffect(function () {
      refreshState().catch(function () {})
      loadModels()
    }, [])

    function loadModels() {
      setModelsError('')
      tavernFetch('/models').then(function (result) { setModels(result) }).catch(function (err) { setModelsError(err && err.message ? err.message : String(err)) })
    }

    async function toggleFeature(key) {
      if (busy) return
      const current = snapshot.data && snapshot.data.features ? snapshot.data.features : featureState
      const nextValue = !(current[key] === true)
      setBusy(key)
      setError('')
      try {
        const patch = { features: {} }
        patch.features[key] = nextValue
        const result = await tavernFetch('/settings', { method: 'POST', body: JSON.stringify(patch) })
        adoptServerState(result)
      } catch (err) {
        setError(t('settings.saveFailed', { message: err && err.message ? err.message : String(err) }))
      } finally {
        setBusy('')
      }
    }

    async function toggleEntry(key) {
      if (busy) return
      const current = (snapshot.data && snapshot.data.entries) || featureState.entries || {}
      const next = !(current[key] === true)
      const onCount = ['leftNav', 'footer', 'guide'].filter(function (name) { return name === key ? next : current[name] === true }).length
      if (onCount === 0) { setError(t('settings.entriesNeedOne')); return }
      setBusy('entry:' + key)
      setError('')
      setEntryNotice('')
      try {
        const patch = { entries: {} }
        patch.entries[key] = next
        const result = await tavernFetch('/settings', { method: 'POST', body: JSON.stringify(patch) })
        adoptServerState(result)
        setEntryNotice(t('settings.entriesSaved'))
      } catch (err) {
        setError(t('settings.saveFailed', { message: err && err.message ? err.message : String(err) }))
      } finally {
        setBusy('')
      }
    }

    async function saveAi(provider, model) {
      if (busy) return
      setBusy('ai')
      setError('')
      setAiNotice('')
      try {
        const result = await tavernFetch('/settings', { method: 'POST', body: JSON.stringify({ ai: { provider: provider, model: model } }) })
        adoptServerState(result)
        setAiNotice(t('settings.aiSaved'))
        loadModels()
      } catch (err) {
        setError(t('settings.saveFailed', { message: err && err.message ? err.message : String(err) }))
      } finally {
        setBusy('')
      }
    }

    async function saveHandoff(slot, value) {
      if (busy) return
      setBusy('handoff:' + slot)
      setError('')
      setHandoffNotice('')
      try {
        const patch = { handoff: {} }
        patch.handoff[slot] = value
        const result = await tavernFetch('/settings', { method: 'POST', body: JSON.stringify(patch) })
        adoptServerState(result)
        setHandoffNotice(t('settings.handoffSaved'))
      } catch (err) {
        setError(t('settings.saveFailed', { message: err && err.message ? err.message : String(err) }))
      } finally {
        setBusy('')
      }
    }

    function refreshAll() {
      refreshState().catch(function () {})
      loadModels()
    }

    const data = snapshot.data
    const features = data && data.features ? data.features : featureState
    const ws = data ? data.workspace : null
    const entries = (data && data.entries) || featureState.entries || {}
    const entryDefs = [
      { key: 'leftNav', title: t('settings.entry.leftNav'), desc: t('settings.entry.leftNavDesc') },
      { key: 'footer', title: t('settings.entry.footer'), desc: t('settings.entry.footerDesc') },
      { key: 'guide', title: t('settings.entry.guide'), desc: t('settings.entry.guideDesc') },
    ]
    const groups = models && models.models && Array.isArray(models.models.groups) ? models.models.groups : []
    const storedAi = (data && data.ai) || (models && models.ai) || { provider: '', model: '' }
    const providerExists = groups.some(function (g) { return g.id === storedAi.provider })
    const currentProvider = providerExists ? storedAi.provider : ''
    const currentGroup = groups.find(function (g) { return g.id === currentProvider })
    const modelExists = !!currentGroup && currentGroup.models.some(function (m) { return m.id === storedAi.model })
    const currentModel = modelExists ? storedAi.model : ''
    const effective = models && models.effective ? models.effective : null
    let effectiveLabel = effective ? effective.provider + '/' + effective.model : ''
    if (effective) {
      const g = groups.find(function (x) { return x.id === effective.provider })
      const m = g && g.models.find(function (x) { return x.id === effective.model })
      if (g && m) effectiveLabel = g.name + ' · ' + m.name
    }

    const storedHandoff = (data && data.handoff) || (models && models.handoff) || { opening: { provider: '', model: '' }, continuation: { provider: '', model: '' }, effort: 'off' }
    const handoffEfforts = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
    function relayPicker(role, titleKey, hintKey, stored) {
      const route = stored && typeof stored === 'object' ? stored : { provider: '', model: '' }
      const group = groups.find(function (g) { return g.id === route.provider })
      const list = group && Array.isArray(group.models) ? group.models : []
      const providerKnown = !!group
      const modelKnown = list.some(function (m) { return m.id === route.model })
      const busyKey = 'handoff:' + role
      return h('div', { className: 'tvn-handoffRole' },
        h('div', { className: 'tvn-handoffRoleHead' },
          h('span', { className: 'tvn-handoffRoleTitle' }, t(titleKey)),
          h('span', { className: 'tvn-handoffRoleHint' }, t(hintKey))),
        h('div', { className: 'tvn-selectRow' },
          h('label', { className: 'tvn-selectLabel' }, h('span', { className: 'tvn-selectCaption' }, t('settings.aiProvider')),
            h('select', {
              className: 'tvn-select', value: route.provider, disabled: !!busy, 'aria-label': t(titleKey) + ' · ' + t('settings.aiProvider'),
              onChange: function (event) {
                const provider = event.target.value
                if (provider === route.provider) return
                const nextGroup = groups.find(function (g) { return g.id === provider })
                const first = nextGroup && nextGroup.models && nextGroup.models[0] ? nextGroup.models[0].id : ''
                if (first === '') return
                saveHandoff(role, { provider: provider, model: first })
              },
            },
              !providerKnown && route.provider !== '' ? h('option', { value: route.provider }, route.provider + '（' + t('settings.handoffCurrent') + '）') : null,
              groups.map(function (g) { return h('option', { key: g.id, value: g.id }, g.name + ' (' + g.id + ')') }))),
          h('label', { className: 'tvn-selectLabel' }, h('span', { className: 'tvn-selectCaption' }, t('settings.aiModel')),
            h('select', {
              className: 'tvn-select', value: route.model, disabled: !!busy || list.length === 0, 'aria-label': t(titleKey) + ' · ' + t('settings.aiModel'),
              onChange: function (event) {
                const nextModel = event.target.value
                if (nextModel === '' || nextModel === route.model) return
                saveHandoff(role, { provider: route.provider, model: nextModel })
              },
            },
              !modelKnown && route.model !== '' ? h('option', { value: route.model }, route.model + '（' + t('settings.handoffCurrent') + '）') : null,
              list.map(function (m) { return h('option', { key: m.id, value: m.id }, m.name + ' (' + m.id + ')') })))),
        h('div', { className: 'tvn-setLine tvn-dim' }, route.provider ? route.provider + '/' + route.model : '—'),
        busy === busyKey ? h('div', { className: 'tvn-setBusy', role: 'status' }, h('span', { className: 'tvn-spinner small' }), t('settings.saving')) : null
      )
    }

    let workspaceNode = null
    if (data) {
      const lines = []
      if (!ws) lines.push(h('div', { key: 'w0', className: 'tvn-inlineError' }, t('settings.loadFailed', { message: 'workspace missing' })))
      else {
        lines.push(h('div', { key: 'w1', className: 'tvn-setLine' }, t('settings.workspaceCurrent', { path: ws.path })))
        lines.push(h('div', { key: 'w2', className: 'tvn-setLine' }, t('settings.workspacePreset', { name: ws.presetName, id: ws.presetId })))
        lines.push(h('div', { key: 'w3', className: 'tvn-setLine tvn-dim' }, ws.presetAssigned ? t('settings.workspaceAssigned') : t('settings.workspaceFallback', { id: ws.presetId })))
        if (!ws.known) lines.push(h('div', { key: 'w4', className: 'tvn-inlineWarn' }, t('settings.workspaceUnknown')))
        if (!ws.presetAvailable) lines.push(h('div', { key: 'w5', className: 'tvn-inlineWarn' }, t('settings.workspaceMissing', { id: ws.presetId })))
        if (!features.presets) lines.push(h('div', { key: 'w6', className: 'tvn-inlineWarn' }, t('settings.workspaceOff')))
        lines.push(h('div', { key: 'w7', className: 'tvn-setLine tvn-dim' }, t('settings.workspaceNote')))
        if (Array.isArray(data.cards)) lines.push(h('div', { key: 'w8', className: 'tvn-setLine tvn-dim' }, t('settings.cardsCount', { count: data.cards.length })))
      }
      workspaceNode = h('div', { className: 'tvn-setBlock' },
        h('div', { className: 'tvn-setBlockTitle' }, t('settings.workspaceTitle')),
        h('div', { className: 'tvn-setLines' }, lines))
    }

    return h('div', { className: 'tvn-set' },
      h('div', { className: 'tvn-setIntroBlock' },
        h('div', { className: 'tvn-setHeading' },
          h('span', { className: 'tvn-brandIcon' }, h(TavernMark, { size: 16 })),
          h('span', null, t('settings.title'))),
        h('div', { className: 'tvn-setLead' }, t('settings.intro'))),
      h('div', { className: 'tvn-setHead' }, t('settings.featuresTitle')),
      h('div', { className: 'tvn-setHint' }, t('settings.featuresHint')),
      error ? h('div', { className: 'tvn-inlineError', role: 'alert' }, error) : null,
      h('div', { className: 'tvn-setRows' },
        h(ToggleRow, { title: t('settings.presets.title'), desc: t('settings.presets.desc'), checked: features.presets === true, disabled: !!busy, onToggle: function () { toggleFeature('presets') } }),
        h(ToggleRow, { title: t('settings.render.title'), desc: t('settings.render.desc'), checked: features.render === true, disabled: !!busy, onToggle: function () { toggleFeature('render') } }),
        h(ToggleRow, { title: t('settings.scene.title'), desc: t('settings.scene.desc'), checked: features.scene === true, disabled: !!busy, onToggle: function () { toggleFeature('scene') } }),
        h(ToggleRow, { title: t('settings.handoff.title'), desc: t('settings.handoff.desc'), checked: features.modelHandoff === true, disabled: !!busy, onToggle: function () { toggleFeature('modelHandoff') } })),
      busy && busy !== 'ai' && busy.indexOf('entry') !== 0 && busy.indexOf('handoff') !== 0 ? h('div', { className: 'tvn-setBusy', role: 'status' }, h('span', { className: 'tvn-spinner small' }), t('settings.saving')) : null,
      h('div', { className: 'tvn-setBlock tvn-handoffBlock' },
        h('div', { className: 'tvn-setBlockTitle' }, t('settings.handoffTitle')),
        h('div', { className: 'tvn-setLead' }, t('settings.handoffLead')),
        h('div', { className: 'tvn-handoffRoles' },
          relayPicker('opening', 'settings.handoffOpening', 'settings.handoffOpeningHint', storedHandoff.opening),
          h('div', { className: 'tvn-handoffArrow', 'aria-hidden': true }, '→'),
          relayPicker('continuation', 'settings.handoffContinue', 'settings.handoffContinueHint', storedHandoff.continuation)),
        h('div', { className: 'tvn-selectRow' },
          h('label', { className: 'tvn-selectLabel tvn-handoffEffort' }, h('span', { className: 'tvn-selectCaption' }, t('settings.handoffEffort')),
            h('select', {
              className: 'tvn-select', value: storedHandoff.effort || 'off', disabled: !!busy,
              onChange: function (event) { const value = event.target.value; if (value === storedHandoff.effort) return; saveHandoff('effort', value) },
            }, handoffEfforts.map(function (id) { return h('option', { key: id, value: id }, t('effort.' + id)) })))),
        h('div', { className: 'tvn-setLine tvn-dim' }, features.modelHandoff ? t('settings.handoffEnabledNow') : t('settings.handoffOffNow')),
        handoffNotice ? h('div', { className: 'tvn-setSaved', role: 'status' }, handoffNotice) : null),
      h('div', { className: 'tvn-setBlock' },        h('div', { className: 'tvn-setBlockTitle' }, t('settings.entriesTitle')),
        h('div', { className: 'tvn-setLead' }, t('settings.entriesDesc')),
        h('div', { className: 'tvn-choices', role: 'group', 'aria-label': t('settings.entriesTitle') }, entryDefs.map(function (item) {
          const on = entries[item.key] === true
          return h('button', {
            key: item.key, type: 'button', role: 'checkbox', 'aria-checked': on ? 'true' : 'false',
            className: 'tvn-choice' + (on ? ' on' : ''), disabled: !!busy, onClick: function () { toggleEntry(item.key) },
          },
            h('span', { className: 'tvn-choiceBox', 'aria-hidden': true }, on ? h(IconCheck, { size: 12 }) : null),
            h('span', { className: 'tvn-choiceText' }, h('span', { className: 'tvn-choiceTitle' }, item.title), h('span', { className: 'tvn-choiceDesc' }, item.desc)))
        })),
        entryNotice ? h('div', { className: 'tvn-setSaved', role: 'status' }, entryNotice) : null,
        busy === 'entry' || (typeof busy === 'string' && busy.indexOf('entry:') === 0) ? h('div', { className: 'tvn-setBusy', role: 'status' }, h('span', { className: 'tvn-spinner small' }), t('settings.saving')) : null),
      h('div', { className: 'tvn-setBlock' },
        h('div', { className: 'tvn-setBlockTitle' }, t('settings.aiTitle')),
        h('div', { className: 'tvn-setLead' }, t('settings.aiDesc')),
        modelsError ? h('div', { className: 'tvn-inlineError', role: 'alert' }, t('settings.loadFailed', { message: modelsError })) : null,
        models && groups.length === 0 ? h('div', { className: 'tvn-inlineWarn' }, t('settings.aiNone')) : null,
        groups.length > 0 ? h('div', { className: 'tvn-selectRow' },
          h('label', { className: 'tvn-selectLabel' }, h('span', { className: 'tvn-selectCaption' }, t('settings.aiProvider')),
            h('select', {
              className: 'tvn-select', value: currentProvider, disabled: busy === 'ai',
              onChange: function (event) {
                const provider = event.target.value
                if (provider === '') { saveAi('', ''); return }
                const group = groups.find(function (g) { return g.id === provider })
                const firstModel = group && group.models && group.models[0] ? group.models[0].id : ''
                saveAi(provider, firstModel)
              },
            },
              h('option', { value: '' }, t('settings.aiAuto')),
              groups.map(function (g) { return h('option', { key: g.id, value: g.id }, g.name + ' (' + g.id + ')') }))),
          h('label', { className: 'tvn-selectLabel' }, h('span', { className: 'tvn-selectCaption' }, t('settings.aiModel')),
            h('select', {
              className: 'tvn-select', value: currentModel, disabled: busy === 'ai' || currentGroup === undefined,
              onChange: function (event) {
                const model = event.target.value
                if (model === '' || currentProvider === '') return
                saveAi(currentProvider, model)
              },
            },
              currentGroup === undefined ? h('option', { value: '' }, t('settings.aiPickProvider')) : null,
              currentGroup !== undefined && currentModel === '' ? h('option', { value: '' }, t('settings.aiPickProvider')) : null,
              currentGroup !== undefined ? currentGroup.models.map(function (m) { return h('option', { key: m.id, value: m.id }, m.name + ' (' + m.id + ')') }) : null))) : null,
        effectiveLabel ? h('div', { className: 'tvn-setLine tvn-dim' }, t('settings.aiEffective', { name: effectiveLabel })) : null,
        aiNotice ? h('div', { className: 'tvn-setSaved', role: 'status' }, aiNotice) : null,
        busy === 'ai' ? h('div', { className: 'tvn-setBusy', role: 'status' }, h('span', { className: 'tvn-spinner small' }), t('settings.saving')) : null),
      workspaceNode,
      snapshot.loading && !data ? h('div', { className: 'tvn-state' }, h('div', { className: 'tvn-spinner' }), h('span', null, t('settings.loading'))) : null,
      snapshot.error && !data ? h('div', { className: 'tvn-state isError', role: 'alert' },
        h('span', null, t('settings.loadFailed', { message: snapshot.error })),
        h('button', { type: 'button', className: 'tvn-btn', onClick: refreshAll }, t('settings.retry'))) : null,
      h('div', { className: 'tvn-setFoot' },
        h('button', { type: 'button', className: 'tvn-btn', onClick: refreshAll }, h(IconRefresh, { size: 14 }), h('span', null, t('settings.refresh'))),
        data && data.stateFile ? h('span', { className: 'tvn-setPath', title: data.stateFile }, data.stateFile) : null))
  }

  // ── footer action (left sidebar foot, beside Settings) ─────────────────
  function FooterAction(props) {
    const t = useTranslate()
    const wide = !props || props.wide !== false
    return h('button', {
      type: 'button', className: 'tvn-footAction', title: t('footer.tooltip'), 'aria-label': t('footer.tooltip'),
      onClick: function () {
        const sidebar = pluginCtx && pluginCtx.get('sidebarRight')
        if (sidebar && typeof sidebar.openTab === 'function') {
          try { sidebar.openTab(KIND, {}) } catch (error) { console.warn('[dsh-tavern] open tab failed', error) }
        }
      },
    },
      h(TavernMark, { size: 16 }),
      wide ? h('span', { className: 'tvn-footLabel' }, t('footer.label')) : null)
  }

  function TavernPanelIcon(props) {
    const size = props && props.size ? props.size : 18
    return h('span', { className: 'tvn-panelIcon', 'aria-hidden': true }, h(TavernMark, { size: size }))
  }

  // ── conversation header: return to the tavern page this chat came from ──
  function TavernBackButton(props) {
    useTavernNavRevision()
    const t = props && typeof props.t === 'function' ? props.t : translate
    const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
    const origin = sessionId ? tavernNav.originOf(sessionId) : null
    if (!origin) return null
    const key = origin.name === 'openings' ? 'header.backOpening'
      : origin.name === 'conversations' ? 'header.backConversations'
        : origin.name === 'edit' ? 'header.backEdit' : 'header.backTavern'
    const label = t(key)
    return h('button', {
      type: 'button', className: 'tvn-headerBack', title: label, 'aria-label': label,
      onClick: function () { tavernNav.goBack(sessionId) },
    }, h(IconBack, { size: 15 }), h('span', { className: 'tvn-headerBackLabel' }, label))
  }

