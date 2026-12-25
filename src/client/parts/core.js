  function interpolate(text, params) {
    if (!params) return text
    return text.replace(/\{(\w+)\}/g, function (m, key) {
      return params[key] === undefined ? m : String(params[key])
    })
  }

  function translate(key, params) {
    let text
    try {
      if (boundTranslate) {
        const value = boundTranslate(key, params)
        if (typeof value === 'string' && value !== '') text = value
      }
    } catch {}
    if (text === undefined) text = zh[key] !== undefined ? zh[key] : (en[key] !== undefined ? en[key] : key)
    return interpolate(text, params)
  }

  function useTranslate() {
    const [revision, bump] = useState(0)
    useEffect(function () {
      const locale = localeRef || (pluginCtx && pluginCtx.get && pluginCtx.get('locale'))
      if (!locale || typeof locale.subscribe !== 'function') return undefined
      let off
      try { off = locale.subscribe(function () { bump(function (v) { return v + 1 }) }) } catch {}
      return typeof off === 'function' ? off : undefined
    }, [])
    return translate
  }

  // ── shared client store ────────────────────────────────────────────────
  const store = {
    state: { loading: true, error: null, data: null },
    listeners: new Set(),
    set: function (patch) {
      store.state = Object.assign({}, store.state, patch)
      for (const fn of Array.from(store.listeners)) {
        try { fn() } catch {}
      }
    },
    subscribe: function (fn) {
      store.listeners.add(fn)
      return function () { store.listeners.delete(fn) }
    },
  }

  function useStore() {
    const [value, setValue] = useState(store.state)
    useEffect(function () {
      const off = store.subscribe(function () { setValue(store.state) })
      setValue(store.state)
      return off
    }, [])
    return value
  }

  // ── 酒馆导航记忆：从哪一页开场/打开对话，标题栏就返回哪一页 ─────────────
  function cloneTavernView(view) {
    if (!view || typeof view.name !== 'string' || view.name === '') return null
    const out = { name: view.name }
    if (view.card && typeof view.card.id === 'string') out.card = view.card
    if (typeof view.initialTab === 'string' && view.initialTab !== '') out.initialTab = view.initialTab
    if (view.epoch) out.epoch = view.epoch
    if (view.surface === 'main' || view.surface === 'sidebar') out.surface = view.surface
    return out
  }

  function sameTavernView(a, b) {
    if (!a || !b) return a === b
    return a.name === b.name && (!a.card || !b.card || a.card.id === b.card.id) && a.initialTab === b.initialTab && a.epoch === b.epoch
  }

  function openTavernSurface(surface) {
    if (!pluginCtx) return false
    const trySidebar = function () {
      const sidebar = pluginCtx.get('sidebarRight')
      if (!sidebar || typeof sidebar.openTab !== 'function') return false
      try { sidebar.openTab(KIND, {}); return true } catch (error) { console.warn('[dsh-tavern] open tab failed', error); return false }
    }
    const tryMain = function () {
      const layout = pluginCtx.get('layout')
      if (!layout || typeof layout.selectPanel !== 'function') return false
      try { layout.selectPanel(PANEL_ID); return true } catch (error) { console.warn('[dsh-tavern] open main panel failed', error); return false }
    }
    if (surface === 'sidebar') return trySidebar() || tryMain()
    return tryMain() || trySidebar()
  }

  const tavernNav = {
    state: { lastView: null, origins: {}, revision: 0 },
    listeners: new Set(),
    emit: function () {
      for (const fn of Array.from(tavernNav.listeners)) { try { fn() } catch {} }
    },
    subscribe: function (fn) {
      tavernNav.listeners.add(fn)
      return function () { tavernNav.listeners.delete(fn) }
    },
    setLastView: function (view) {
      const next = cloneTavernView(view)
      if (!next) return
      if (sameTavernView(tavernNav.state.lastView, next)) {
        tavernNav.state = Object.assign({}, tavernNav.state, { lastView: next })
        return
      }
      tavernNav.state = Object.assign({}, tavernNav.state, { lastView: next, revision: tavernNav.state.revision + 1 })
      tavernNav.emit()
    },
    rememberOrigin: function (sessionId, view) {
      if (typeof sessionId !== 'string' || sessionId === '') return
      const origin = cloneTavernView(view) || { name: 'gallery', surface: 'main' }
      const origins = Object.assign({}, tavernNav.state.origins)
      origins[sessionId] = origin
      tavernNav.state = Object.assign({}, tavernNav.state, { origins: origins, revision: tavernNav.state.revision + 1 })
      tavernNav.emit()
    },
    forgetOrigin: function (sessionId) {
      if (!tavernNav.state.origins[sessionId]) return
      const origins = Object.assign({}, tavernNav.state.origins)
      delete origins[sessionId]
      tavernNav.state = Object.assign({}, tavernNav.state, { origins: origins, revision: tavernNav.state.revision + 1 })
      tavernNav.emit()
    },
    originOf: function (sessionId) {
      return sessionId && tavernNav.state.origins[sessionId] ? tavernNav.state.origins[sessionId] : null
    },
    goBack: function (sessionId) {
      const origin = tavernNav.originOf(sessionId) || tavernNav.state.lastView || { name: 'gallery', surface: 'main' }
      const next = cloneTavernView(origin) || { name: 'gallery', surface: 'main' }
      tavernNav.state = Object.assign({}, tavernNav.state, { lastView: next, revision: tavernNav.state.revision + 1 })
      tavernNav.emit()
      openTavernSurface(next.surface || 'main')
      return next
    },
  }

  function useTavernNavRevision() {
    const [revision, setRevision] = useState(tavernNav.state.revision)
    useEffect(function () {
      const off = tavernNav.subscribe(function () { setRevision(tavernNav.state.revision) })
      setRevision(tavernNav.state.revision)
      return off
    }, [])
    return revision
  }

  async function tavernFetch(path, init) {
    const options = Object.assign({ credentials: 'same-origin', cache: 'no-store' }, init || {})
    const headers = Object.assign({}, (init && init.headers) || {})
    if (options.body !== undefined && options.body !== null && !headers['Content-Type'] && typeof options.body === 'string') {
      headers['Content-Type'] = 'application/json'
    }
    options.headers = headers
    let response
    try { response = await fetch(API + path, options) } catch (error) {
      throw new Error('无法连接 Host 路由 ' + API + path + '：' + (error && error.message ? error.message : String(error)))
    }
    const type = response.headers.get('content-type') || ''
    let body = null
    if (type.indexOf('json') >= 0) { try { body = await response.json() } catch { body = null } }
    if (!response.ok || (body && body.ok === false)) {
      const envelope = body && body.error && typeof body.error === 'object' ? body.error : null
      const error = new Error((envelope && envelope.message) || (body && typeof body.message === 'string' && body.message) || ('HTTP ' + response.status))
      error.status = response.status
      error.code = (envelope && envelope.code) || (body && typeof body.code === 'string' ? body.code : undefined)
      error.details = envelope && envelope.details && typeof envelope.details === 'object' ? envelope.details : null
      error.body = body
      throw error
    }
    return body
  }

  // 统一错误合同下失败信封是 {ok:false,error:{code,message,details}}；把 details 还原成结构化操作结果，供 M2 界面展示/重试。
  function opFailureFromError(error) {
    const details = error && error.details && typeof error.details === 'object' ? error.details : null
    if (!details) return null
    return Object.assign({ ok: false, code: error.code || '', message: error.message || '' }, details)
  }

  function adoptServerState(data) {
    if (!data || data.ok === false) return
    const next = data.features || {}
    if (data.features) {
      const changed = featureState.render !== (next.render === true) || featureState.scene !== (next.scene === true)
      featureState.presets = next.presets === true
      featureState.render = next.render === true
      featureState.scene = next.scene === true
      featureState.modelHandoff = next.modelHandoff === true
      if (changed) {
        try { if (hooks.renderScan) hooks.renderScan() } catch {}
        try { if (hooks.sceneRefresh) hooks.sceneRefresh() } catch {}
      }
    }
    if (data.entries) {
      const prev = featureState.entries || {}
      const incoming = data.entries
      const entriesChanged = prev.leftNav !== (incoming.leftNav === true) || prev.footer !== (incoming.footer === true) || prev.guide !== (incoming.guide === true)
      featureState.entries = { leftNav: incoming.leftNav === true, footer: incoming.footer === true, guide: incoming.guide === true }
      if (entriesChanged || prev.leftNav === undefined) {
        try { if (hooks.syncEntries) hooks.syncEntries() } catch (error) { console.warn('[dsh-tavern] sync entries failed', error) }
      }
    }
    store.set({ loading: false, error: null, data: data })
  }

  let refreshing = null
  function refreshState() {
    if (refreshing) return refreshing
    refreshing = (async function () {
      try {
        const data = await tavernFetch('/state')
        adoptServerState(data)
        return data
      } catch (error) {
        store.set({ loading: false, error: error && error.message ? error.message : String(error) })
        throw error
      } finally {
        refreshing = null
      }
    })()
    return refreshing
  }

  function scheduleInitialRetry(attempt) {
    if (attempt > 4) return
    window.setTimeout(function () {
      refreshState().catch(function () { scheduleInitialRetry(attempt + 1) })
    }, 1500 * (attempt + 1))
  }

