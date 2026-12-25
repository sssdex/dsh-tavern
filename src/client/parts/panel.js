  // ── sidebar panel ─────────────────────────────────────────────────────
  function TavernPanel(props) {
    const surface = props && props.surface === 'sidebar' ? 'sidebar' : 'main'
    const t = useTranslate()
    const snapshot = useStore()
    const navRevision = useTavernNavRevision()
    const [view, setViewState] = useState(function () {
      return cloneTavernView(tavernNav.state.lastView) || { name: 'gallery' }
    })
    const [toast, setToast] = useState(null)
    const [busyId, setBusyId] = useState(null)
    const [importing, setImporting] = useState(false)
    const [refreshingCards, setRefreshingCards] = useState(false)
    const [exportingAll, setExportingAll] = useState(false)
    const [sanitizing, setSanitizing] = useState(false)
    const [undoing, setUndoing] = useState(false)
    const [sanitizeDialog, setSanitizeDialog] = useState(null)
    const [selecting, setSelecting] = useState(false)
    const [selected, setSelected] = useState([])
    const [deleting, setDeleting] = useState(false)
    const fileInput = useRef(null)

    function setView(next) {
      const cloned = cloneTavernView(next) || { name: 'gallery' }
      tavernNav.setLastView(cloned)
      setViewState(cloned)
    }

    useEffect(function () {
      const wanted = cloneTavernView(tavernNav.state.lastView)
      if (!wanted) return
      setViewState(function (prev) { return sameTavernView(prev, wanted) ? prev : wanted })
    }, [navRevision])

    useEffect(function () {
      refreshState().catch(function () { scheduleInitialRetry(1) })
    }, [])

    useEffect(function () {
      if (!toast) return undefined
      const id = toast.id
      const timer = window.setTimeout(function () { setToast(function (cur) { return cur && cur.id === id ? null : cur }) }, toast.kind === 'warn' ? 6500 : 4200)
      return function () { window.clearTimeout(timer) }
    }, [toast])

    const notify = useCallback(function (kind, text) {
      setToast({ id: Date.now() + Math.random(), kind: kind, text: text })
    }, [])

    const data = snapshot.data
    const cards = data && Array.isArray(data.cards) ? data.cards : []
    const undoCount = data && data.sanitizeHistory && Number.isInteger(data.sanitizeHistory.count) ? data.sanitizeHistory.count : 0
    const features = data && data.features ? data.features : featureState
    const ws = data ? data.workspace : null

    useEffect(function () {
      if (!view || !view.card || !data) return
      const updated = cards.find(function (item) { return item.id === view.card.id })
      if (updated && updated !== view.card) {
        const next = Object.assign({}, view, { card: updated })
        tavernNav.setLastView(next)
        setViewState(next)
      } else if (!updated && view.name !== 'gallery') {
        tavernNav.setLastView({ name: 'gallery' })
        setViewState({ name: 'gallery' })
      }
    }, [data, view])

    async function onRefresh() {
      if (refreshingCards) return
      setRefreshingCards(true)
      try { await refreshState() } catch (error) { notify('error', t('toast.startFailed', { message: error.message || String(error) })) } finally { setRefreshingCards(false) }
    }

    function triggerDownload(blob, filename) {
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      anchor.style.display = 'none'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(function () { try { URL.revokeObjectURL(url) } catch {} }, 4000)
    }

    async function exportAll() {
      if (exportingAll) return
      setExportingAll(true)
      try {
        const response = await fetch(API + '/export-all', { credentials: 'same-origin', cache: 'no-store' })
        if (!response.ok) throw new Error('HTTP ' + response.status)
        const blob = await response.blob()
        const count = Number(response.headers.get('x-tavern-export-count') || '0')
        const enc = response.headers.get('x-tavern-export-name')
        let filename = 'tavern-cards.zip'
        if (enc) { try { filename = decodeURIComponent(enc) } catch {} }
        triggerDownload(blob, filename)
        notify('ok', t('toast.exportAllDone', { count: count, filename: filename }))
      } catch (error) {
        notify('error', t('toast.exportAllFailed', { message: error && error.message ? error.message : String(error) }))
      } finally {
        setExportingAll(false)
      }
    }

    function openSanitizeAll() {
      if (sanitizing) return
      setSanitizeDialog({ scope: 'all' })
    }

    function openSanitizeSingle(card) {
      if (sanitizing) return
      setSanitizeDialog({ scope: 'single', card: card })
    }

    function optionLabel(options) {
      if (options.age && options.minorTerms) return t('sanitize.both')
      if (options.minorTerms) return t('sanitize.termsOnly')
      return t('sanitize.ageOnly')
    }

    async function runSanitize(options) {
      if (sanitizing || !sanitizeDialog) return
      const dialog = sanitizeDialog
      const modeLabel = optionLabel(options)
      setSanitizing(true)
      try {
        if (dialog.scope === 'all') {
          const preview = await tavernFetch('/sanitize-age', { method: 'POST', body: JSON.stringify({ all: true, dryRun: true, age: options.age, minorTerms: options.minorTerms }) })
          const p = preview && preview.sanitize ? preview.sanitize : null
          if (!p) throw new Error('Host 没有返回处理预览')
          if (p.changedCards === 0) {
            setSanitizeDialog(null)
            if (Array.isArray(p.errors) && p.errors.length > 0) notify('error', t('sanitize.partial', { failed: p.errors.length }))
            else notify('ok', t('sanitize.noneAll'))
            return
          }
          const ok = window.confirm(t('sanitize.confirmAll', { mode: modeLabel, scanned: p.scanned, changed: p.changedCards, replacements: p.replacements, unchanged: p.unchanged, skipped: p.skippedProtected }))
          if (!ok) return
          const result = await tavernFetch('/sanitize-age', { method: 'POST', body: JSON.stringify({ all: true, age: options.age, minorTerms: options.minorTerms }) })
          adoptServerState(result)
          const done = result && result.sanitize ? result.sanitize : p
          setSanitizeDialog(null)
          if (Array.isArray(done.errors) && done.errors.length > 0) notify('warn', t('sanitize.partial', { failed: done.errors.length }))
          else notify('ok', t('sanitize.doneAll', { mode: modeLabel, changed: done.changedCards, replacements: done.replacements, unchanged: done.unchanged, skipped: done.skippedProtected }))
          return
        }
        const card = dialog.card
        const preview = await tavernFetch('/sanitize-age', { method: 'POST', body: JSON.stringify({ id: card.id, dryRun: true, age: options.age, minorTerms: options.minorTerms }) })
        const p = preview && preview.sanitize ? preview.sanitize : null
        if (!p) throw new Error('Host 没有返回处理预览')
        if (!p.changed || p.replacements === 0) {
          setSanitizeDialog(null)
          notify('ok', t('sanitize.none'))
          return
        }
        const ok = window.confirm(t('sanitize.confirmSingle', { mode: modeLabel, name: card.name, count: p.replacements }))
        if (!ok) return
        const result = await tavernFetch('/sanitize-age', { method: 'POST', body: JSON.stringify({ id: card.id, age: options.age, minorTerms: options.minorTerms }) })
        const done = result && result.sanitize ? result.sanitize : p
        adoptServerState(result)
        const updated = (result.cards || []).find(function (item) { return item.id === done.id })
        if (updated) setView({ name: 'edit', card: updated, epoch: Date.now() })
        else setView({ name: 'gallery' })
        setSanitizeDialog(null)
        let message = t('sanitize.doneSingle', { mode: modeLabel, count: done.replacements })
        if (done.renamed) message += ' ' + t('sanitize.migrated')
        notify('ok', message)
      } catch (error) {
        notify('error', t('sanitize.failed', { message: error && error.message ? error.message : String(error) }))
      } finally {
        setSanitizing(false)
      }
    }

    async function onFiles(event) {
      const files = Array.from(event.target.files || [])
      event.target.value = ''
      if (files.length === 0 || importing) return
      setImporting(true)
      try {
        for (const file of files) {
          if (!/\.(png|json|txt|zip)$/i.test(file.name)) { notify('error', t('toast.unsupportedFile')); continue }
          let response
          try {
            response = await fetch(API + '/import?filename=' + encodeURIComponent(file.name), {
              method: 'POST', credentials: 'same-origin', cache: 'no-store',
              headers: { 'Content-Type': 'application/octet-stream' }, body: file,
            })
          } catch (error) {
            throw new Error('无法连接 Host 路由：' + (error && error.message ? error.message : String(error)))
          }
          let body = null
          try { body = await response.json() } catch {}
          if (!response.ok || (body && body.ok === false)) throw new Error((body && body.error && body.error.message) || ('HTTP ' + response.status))
          adoptServerState(body)
          if (Array.isArray(body.imported)) {
            const count = body.imported.length
            const errors = body.archive && Array.isArray(body.archive.errors) ? body.archive.errors : []
            const first = errors[0] && errors[0].message ? errors[0].message : ''
            if (count > 0 && errors.length === 0) notify('ok', t('toast.importedArchive', { count: count }))
            else if (count > 0) notify('warn', t('toast.importedArchivePartial', { count: count, failed: errors.length, first: first }))
            else notify('error', t('toast.importedArchiveNone', { failed: errors.length, first: first }))
          } else {
            notify('ok', t('toast.imported', { name: (body.imported && body.imported.name) || file.name }))
          }
        }
      } catch (error) {
        notify('error', t('toast.importFailed', { message: error && error.message ? error.message : String(error) }))
      } finally {
        setImporting(false)
      }
    }

    function toggleSelecting() {
      setSelecting(function (value) { return !value })
      setSelected([])
    }

    function toggleSelected(id) {
      setSelected(function (prev) { return prev.indexOf(id) >= 0 ? prev.filter(function (x) { return x !== id }) : prev.concat([id]) })
    }

    function toggleAllSelected() {
      setSelected(function (prev) { return prev.length === cards.length ? [] : cards.map(function (card) { return card.id }) })
    }

    async function deleteSelected() {
      if (deleting || selected.length === 0) return
      if (!window.confirm(t('delete.confirm', { count: selected.length }))) return
      setDeleting(true)
      try {
        const result = await tavernFetch('/delete', { method: 'POST', body: JSON.stringify({ ids: selected }) })
        adoptServerState(result)
        notify('ok', t('toast.deleted', { count: (result.deleted && result.deleted.length) || selected.length }))
        setSelected([])
        setSelecting(false)
      } catch (error) {
        notify('error', t('toast.deleteFailed', { message: error && error.message ? error.message : String(error) }))
      } finally {
        setDeleting(false)
      }
    }

    async function undoSanitize() {
      if (undoing) return
      const history = snapshot.data && snapshot.data.sanitizeHistory
      if (!history || !history.count) return
      setUndoing(true)
      try {
        const result = await tavernFetch('/sanitize-age/undo', { method: 'POST', body: '{}' })
        adoptServerState(result)
        const undo = result && result.undo ? result.undo : { cards: [], restoredFiles: 0 }
        const affected = Array.isArray(undo.cards) ? undo.cards : []
        if (view.name === 'edit') {
          const mapping = affected.find(function (item) { return item.id === view.card.id })
          const targetId = mapping ? mapping.previousId : view.card.id
          const updated = (result.cards || []).find(function (item) { return item.id === targetId })
          if (updated) setView({ name: 'edit', card: updated, epoch: Date.now() })
          else if (mapping) setView({ name: 'gallery' })
        } else if (view.name === 'openings' || view.name === 'conversations') {
          if (affected.some(function (item) { return item.id === view.card.id })) setView({ name: 'gallery' })
        }
        notify('ok', t('sanitize.undone', { cards: affected.length, files: Number(undo.restoredFiles) || 0 }))
      } catch (error) {
        notify('error', t('sanitize.undoFailed', { message: error && error.message ? error.message : String(error) }))
      } finally {
        setUndoing(false)
      }
    }

    async function startCard(card, openingIndex, versionId) {
      if (busyId) return false
      if (!data) return false
      if (!featureState.presets) { notify('error', t('toast.presetsOff')); return false }
      const workspace = data.workspace
      if (!workspace || !workspace.workspaceId) { notify('error', t('toast.noWorkspace', { path: (workspace && workspace.path) || '' })); return false }
      if (!workspace.presetAvailable) { notify('error', t('toast.presetUnavailable', { id: workspace.presetId })); return false }
      setBusyId(card.id)
      let reference = null
      let ok = false
      let currentCard = card
      let opening = Number.isInteger(openingIndex) ? openingIndex : (Number.isInteger(card.selectedOpening) ? card.selectedOpening : 0)
      const origin = cloneTavernView(view) || { name: 'gallery' }
      origin.surface = surface
      try {
        // 先切到开场时选中的版本，再按该版本的开场列表设置当前开场并加载卡。
        if (versionId && versionId !== card.activeVersionId) {
          const activated = await tavernFetch('/version/activate', { method: 'POST', body: JSON.stringify({ id: card.id, versionId: versionId }) })
          adoptServerState(activated)
          const updated = (activated.cards || []).find(function (item) { return item.id === card.id })
          if (updated) currentCard = updated
        }
        opening = Number.isInteger(openingIndex) ? openingIndex : (Number.isInteger(currentCard.selectedOpening) ? currentCard.selectedOpening : 0)
        if (Number.isInteger(openingIndex) && opening !== currentCard.selectedOpening) {
          const chosen = await tavernFetch('/openings', { method: 'POST', body: JSON.stringify({ id: card.id, index: opening }) })
          adoptServerState(chosen)
        }
        const uiWs = pluginCtx.get('uiWorkspace')
        if (!uiWs || typeof uiWs.connectWorkspace !== 'function') throw new Error('客户端没有可用的 uiWorkspace 服务')
        const sessionId = await uiWs.connectWorkspace(workspace.workspaceId, { agentPreset: workspace.presetId })
        tavernNav.rememberOrigin(sessionId, origin)
        uiWs.openSession(sessionId)
        // M1：发送第一条消息之前先固定本会话的资料绑定；失败时不拦开场（旧提示词仍可读卡兜底）。
        try {
          await tavernFetch('/context/session/init', { method: 'POST', body: JSON.stringify({ sessionId: sessionId, cardId: currentCard.id, opening: opening, cardVersionId: versionId || currentCard.activeVersionId || undefined, agentPreset: workspace.presetId }) })
        } catch (contextError) {
          notify('warn', t('toast.contextBindFailed', { message: contextError && contextError.message ? contextError.message : String(contextError) }))
        }
        // 从左侧栏全局面板点卡片开场时回到会话视图，而不是留在酒馆主面板。
        try {
          const layout = pluginCtx.get('layout')
          if (layout && layout.panelInfo && layout.panelInfo.getSnapshot && layout.panelInfo.getSnapshot().activePanelId === PANEL_ID) layout.selectPanel(null)
        } catch {}
        reference = pluginCtx.sessions.retain(sessionId, { source: 'controllerOperation' })
        const binding = await reference.ready
        let prompt = '加载 ' + currentCard.baseName
        if (opening > 0) prompt += '，开场用备选开场 ' + opening
        prompt += '。'
        const result = await binding.session.prompt([{ type: 'text', text: prompt }], 'queue')
        if (result && result.ok === false) throw new Error((result.error && result.error.message) || '提示词没有被接受')
        ok = true
        try {
          const added = await tavernFetch('/conversations/add', { method: 'POST', body: JSON.stringify({ cardId: card.id, sessionId: sessionId, opening: opening }) })
          adoptServerState(added)
          notify('ok', t('toast.conversationAdded', { opening: openingLabel(t, opening) }))
        } catch (recordError) {
          notify('warn', t('toast.conversationRecordFailed', { message: recordError && recordError.message ? recordError.message : String(recordError) }))
        }
      } catch (error) {
        notify('error', t('toast.startFailed', { message: error && error.message ? error.message : String(error) }))
        ok = false
      } finally {
        if (reference) { try { reference.release() } catch {} }
        setBusyId(null)
      }
      return ok
    }

    const dialogNode = sanitizeDialog ? h(SanitizeDialog, {
      key: sanitizeDialog.scope + ':' + (sanitizeDialog.card ? sanitizeDialog.card.id : 'all'),
      t: t, scope: sanitizeDialog.scope, cardName: sanitizeDialog.card ? sanitizeDialog.card.name : '',
      busy: sanitizing,
      onCancel: function () { if (!sanitizing) setSanitizeDialog(null) },
      onConfirm: runSanitize,
    }) : null

    if (view.name === 'edit') {
      return h('div', { className: 'tvn-root' },
        h(EditorView, {
          key: view.card.id + ':' + (view.epoch || 0),
          card: view.card, t: t, notify: notify,
          onBack: function () { setView({ name: 'gallery' }) },
          onSaved: function (result) { adoptServerState(result); notify('ok', result && result.version ? t('version.savedToast', { name: result.version.name }) : t('toast.saved')) },
          onOpenSanitize: function () { openSanitizeSingle(view.card) },
          onVersionActivated: function (result) { adoptServerState(result); const updated = (result.cards || []).find(function (item) { return item.id === view.card.id }); if (updated) setView({ name: 'edit', card: updated, epoch: Date.now(), initialTab: 'versions' }) },
          canUndo: undoCount > 0, undoing: undoing, onUndoSanitize: undoSanitize,
        }),
        toast ? h('div', { className: 'tvn-toast ' + toast.kind, role: 'status' }, toast.text) : null,
        dialogNode)
    }
    if (view.name === 'openings') {
      return h('div', { className: 'tvn-root' },
        h(OpeningView, {
          card: view.card, t: t, notify: notify,
          onOpeningSaved: function (result) { adoptServerState(result) },
          onBack: function () { setView({ name: 'gallery' }) },
          onStart: function (index, versionId) { return startCard(view.card, index, versionId) },
        }),
        toast ? h('div', { className: 'tvn-toast ' + toast.kind, role: 'status' }, toast.text) : null)
    }
    if (view.name === 'conversations') {
      const records = data && data.conversations && Array.isArray(data.conversations[view.card.id]) ? data.conversations[view.card.id] : []
      return h('div', { className: 'tvn-root' },
        h(ConversationView, {
          card: view.card, conversations: records, t: t, notify: notify, surface: surface,
          onBack: function () { setView({ name: 'gallery' }) },
        }),
        toast ? h('div', { className: 'tvn-toast ' + toast.kind, role: 'status' }, toast.text) : null)
    }

    let workspaceLine = null
    let workspaceWarn = false
    if (data && ws) {
      if (!featureState.presets) { workspaceLine = t('panel.presetOff'); workspaceWarn = true }
      else if (!ws.workspaceId) { workspaceLine = t('panel.presetNoWs', { path: ws.path }); workspaceWarn = true }
      else if (!ws.presetAvailable) { workspaceLine = t('panel.presetMissing', { id: ws.presetId }); workspaceWarn = true }
      else workspaceLine = t('panel.presetOn', { name: ws.presetName, id: ws.presetId })
    }

    return h('div', { className: 'tvn-root' },
      h('div', { className: 'tvn-head' },
        h('div', { className: 'tvn-brand' },
          h('span', { className: 'tvn-brandIcon' }, h(TavernMark, { size: 17 })),
          h('h2', { className: 'tvn-title' }, t('tab.title')),
          h('span', { className: 'tvn-count' }, t('panel.cardsCount', { count: cards.length }))),
        h('div', { className: 'tvn-headActions' },
          h('button', { type: 'button', className: 'tvn-iconBtn', title: t('panel.refresh'), 'aria-label': t('panel.refresh'), disabled: refreshingCards, onClick: onRefresh }, h(IconRefresh, { size: 15 })),
          h('input', { ref: fileInput, type: 'file', accept: '.png,.json,.txt,.zip,image/png,application/json,application/zip', multiple: true, style: { display: 'none' }, onChange: onFiles }))),
      h('div', { className: 'tvn-actions' },
        selecting
          ? [
              h('button', { key: 'all', type: 'button', className: 'tvn-btn', disabled: deleting, onClick: toggleAllSelected }, selected.length === cards.length && cards.length > 0 ? t('panel.selectNone') : t('panel.selectAll')),
              h('button', { key: 'del', type: 'button', className: 'tvn-btn danger', disabled: deleting || selected.length === 0, onClick: deleteSelected }, h(IconTrash, { size: 14 }), h('span', null, deleting ? t('panel.deleting') : t('panel.deleteSelected', { count: selected.length }))),
              h('button', { key: 'cancel', type: 'button', className: 'tvn-btn', disabled: deleting, onClick: toggleSelecting }, t('panel.cancelSelect')),
            ]
          : [
              h('button', { key: 'import', type: 'button', className: 'tvn-btn primary', disabled: importing || snapshot.loading, title: t('panel.importTip'), onClick: function () { if (fileInput.current) fileInput.current.click() } }, h(IconImport, { size: 15 }), h('span', null, importing ? t('settings.saving') : t('panel.import'))),
              h('button', { key: 'all', type: 'button', className: 'tvn-btn', disabled: exportingAll || cards.length === 0 || snapshot.loading, title: t('panel.exportAllTip'), onClick: exportAll }, h(IconDownload, { size: 14 }), h('span', null, exportingAll ? t('panel.exportingAll') : t('panel.exportAll'))),
              h('button', { key: 'undo', type: 'button', className: 'tvn-btn', disabled: undoing || undoCount === 0 || snapshot.loading, title: undoCount > 0 ? t('sanitize.undoTip') : t('sanitize.undoNone'), onClick: undoSanitize }, h(IconUndo, { size: 14 }), h('span', null, undoing ? t('sanitize.undoing') : t('sanitize.undo'))),
              h('button', { key: 'age', type: 'button', className: 'tvn-btn', disabled: sanitizing || undoing || cards.length === 0 || snapshot.loading, title: t('sanitize.allTip'), onClick: openSanitizeAll }, h(IconShield, { size: 14 }), h('span', null, t('sanitize.all'))),
              h('button', { key: 'batch', type: 'button', className: 'tvn-btn', disabled: cards.length === 0 || snapshot.loading, onClick: toggleSelecting }, h(IconTrash, { size: 14 }), h('span', null, t('panel.batch'))),
            ]),
      selecting ? h('div', { className: 'tvn-selectHint' }, t('panel.selectingHint')) : null,
      data && workspaceLine ? h('div', { className: 'tvn-ws' + (workspaceWarn ? ' isOff' : '') },
        h('span', { className: 'tvn-wsDot' }),
        h('span', { className: 'tvn-wsTag' }, t('panel.workspaceTag')),
        h('span', { className: 'tvn-wsPath', title: ws ? ws.path : '' }, ws ? ws.path : ''),
        h('span', { className: 'tvn-wsSep' }, '·'),
        h('span', { className: 'tvn-wsPreset' }, workspaceLine)) : null,
      h('div', { className: 'tvn-scroll' },
        h('div', { className: 'tvn-scrollIn' },
          snapshot.loading && !data ? h('div', { className: 'tvn-state' }, h('div', { className: 'tvn-spinner' }), h('span', null, t('panel.loading'))) : null,
          snapshot.error && !data ? h('div', { className: 'tvn-state isError', role: 'alert' },
            h('span', null, t('panel.error', { message: snapshot.error })),
            h('button', { type: 'button', className: 'tvn-btn', onClick: onRefresh }, t('panel.retry'))) : null,
          data && cards.length === 0 ? h('div', { className: 'tvn-empty' },
            h('div', { className: 'tvn-emptyIcon' }, h(TavernMark, { size: 26 })),
            h('div', { className: 'tvn-emptyTitle' }, t('panel.emptyTitle')),
            h('div', { className: 'tvn-emptyDesc' }, t('panel.emptyDesc'))) : null,
          cards.length > 0 ? h('div', { className: 'tvn-grid' }, cards.map(function (card) {
            return h(CardTile, {
              key: card.id, card: card, t: t, busy: busyId === card.id,
              conversations: data && data.conversations && Array.isArray(data.conversations[card.id]) ? data.conversations[card.id] : [],
              selecting: selecting, selected: selected.indexOf(card.id) >= 0,
              onToggle: function () { toggleSelected(card.id) },
              onStart: function () { startCard(card) },
              onEdit: function () { setView({ name: 'edit', card: card }) },
              onOpenings: function () { setView({ name: 'openings', card: card }) },
              onConversations: function () { setView({ name: 'conversations', card: card }) },
              onExport: function () { exportCard(card, notify, t) },
            })
          })) : null)),
      toast ? h('div', { className: 'tvn-toast ' + toast.kind, role: 'status' }, toast.text) : null,
      dialogNode)
  }

  function CardTile(props) {
    const card = props.card
    const t = props.t
    const [imgFailed, setImgFailed] = useState(false)
    const initial = Array.from(card.name || '?')[0] || '?'
    const tagsText = card.tags && card.tags.length > 0 ? card.tags.join(' · ') : t('card.noTags')
    const openingText = openingLabel(t, card.selectedOpening) + ' · ' + t('card.openingsCount', { count: card.greetingCount })
    const convCount = Array.isArray(props.conversations) ? props.conversations.length : 0
    const selecting = props.selecting === true
    const activate = selecting ? props.onToggle : props.onStart
    return h('article', {
      className: 'tvn-card' + (props.busy ? ' isBusy' : '') + (selecting ? ' isSelecting' : '') + (props.selected ? ' isSelected' : ''),
      role: 'button', tabIndex: 0,
      title: selecting ? t('card.a11ySelect', { name: card.name }) : t('card.a11yStart', { name: card.name }),
      'aria-label': selecting ? t('card.a11ySelect', { name: card.name }) : t('card.a11yStart', { name: card.name }),
      'aria-pressed': selecting ? (props.selected ? 'true' : 'false') : undefined,
      onClick: activate,
      onKeyDown: function (event) {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate() }
      },
    },
      h('div', { className: 'tvn-art' },
        card.hasArt && !imgFailed ? h('img', {
          src: artHref(card), alt: '', loading: 'lazy', draggable: false,
          onError: function () { setImgFailed(true) },
        }) : h('div', { className: 'tvn-artFallback' }, h('span', null, initial)),
        h('div', { className: 'tvn-artShade' }),
        selecting ? h('span', { className: 'tvn-selectBox' + (props.selected ? ' on' : ''), 'aria-hidden': true }, props.selected ? h(IconCheck, { size: 14 }) : null) : null,
        !selecting ? h('button', {
          type: 'button', className: 'tvn-orb tvn-orbEdit',
          title: t('card.edit'), 'aria-label': t('card.a11yEdit', { name: card.name }),
          onClick: function (event) { event.stopPropagation(); props.onEdit() },
        }, h(IconPen, { size: 16 })) : null,
        !selecting ? h('button', {
          type: 'button', className: 'tvn-orb tvn-orbOpening',
          title: t('card.opening'), 'aria-label': t('card.a11yOpening', { name: card.name }),
          onClick: function (event) { event.stopPropagation(); props.onOpenings() },
        }, h(IconScene, { size: 17 })) : null,
        !selecting && card.selectedOpening > 0 ? h('span', { className: 'tvn-altBadge' }, t('card.openingBadge', { n: card.selectedOpening })) : null,
        !selecting && props.busy ? h('span', { className: 'tvn-busyBadge' }, h('span', { className: 'tvn-spinner small' }), t('card.starting')) : null),
      h('div', { className: 'tvn-cardBody' },
        h('div', { className: 'tvn-cardName', title: card.name }, card.name),
        h('div', { className: 'tvn-cardTags', title: tagsText }, tagsText),
        h('div', { className: 'tvn-cardFoot' },
          h('span', { className: 'tvn-cardOpening', title: openingText }, openingText),
          h('div', { className: 'tvn-cardTools' },
            !selecting ? h('button', {
              type: 'button', className: 'tvn-convBtn' + (convCount > 0 ? ' has' : ''), title: t('card.conversationsTip'), 'aria-label': t('card.a11yConversations', { name: card.name, count: convCount }),
              onClick: function (event) { event.stopPropagation(); props.onConversations() },
              onKeyDown: function (event) { event.stopPropagation() },
            }, h(IconChat, { size: 13 }), h('span', null, t('card.conversations')), h('span', { className: 'tvn-convCount' }, String(convCount))) : null,
            !selecting ? h('button', {
              type: 'button', className: 'tvn-mini', title: t('card.export'), 'aria-label': t('card.a11yExport', { name: card.name }),
              onClick: function (event) { event.stopPropagation(); props.onExport() },
              onKeyDown: function (event) { event.stopPropagation() },
            }, h(IconDownload, { size: 14 })) : null))))
  }

