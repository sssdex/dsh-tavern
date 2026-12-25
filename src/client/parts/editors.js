  // ── whole-card data editor: meta.json / state.json / other text files ──
  function DataEditor(props) {
    const card = props.card
    const t = props.t
    const notify = props.notify
    const [entries, setEntries] = useState(null)
    const [loading, setLoading] = useState(true)
    const [loadError, setLoadError] = useState('')
    const [saveError, setSaveError] = useState('')
    const [saving, setSaving] = useState(false)
    const [notice, setNotice] = useState('')

    function fromBundle(bundle) {
      const list = []
      const meta = typeof bundle.metaText === 'string' ? bundle.metaText : ''
      const state = typeof bundle.stateText === 'string' ? bundle.stateText : ''
      list.push({ name: 'meta.json', title: t('data.metaTitle'), desc: t('data.metaDesc'), content: meta === '' ? '{\n}\n' : meta, original: meta === '' ? '{\n}\n' : meta, missing: meta === '' })
      list.push({ name: 'state.json', title: t('data.stateTitle'), desc: t('data.stateDesc'), content: state === '' ? '{\n}\n' : state, original: state === '' ? '{\n}\n' : state, missing: state === '' })
      for (const other of Array.isArray(bundle.others) ? bundle.others : []) {
        list.push({ name: other.name, title: other.name, desc: t('data.otherDesc'), content: other.content, original: other.content, missing: false })
      }
      return list
    }

    function load() {
      setLoading(true); setLoadError('')
      tavernFetch('/card/bundle?id=' + encodeURIComponent(card.id)).then(function (bundle) {
        setEntries(fromBundle(bundle)); setLoading(false)
      }).catch(function (err) { setLoadError(err && err.message ? err.message : String(err)); setLoading(false) })
    }
    useEffect(function () { load() }, [card.id])

    function update(name, value) {
      setEntries(function (prev) { return (prev || []).map(function (item) { return item.name === name ? Object.assign({}, item, { content: value }) : item }) })
      setNotice('')
    }

    const dirty = entries ? entries.filter(function (item) { return item.content !== item.original }) : []
    useEffect(function () {
      if (typeof props.onDirtyChange === 'function') props.onDirtyChange(dirty.length > 0)
    }, [dirty.length])

    async function saveAll() {
      if (saving || dirty.length === 0) return
      setSaving(true); setSaveError(''); setNotice('')
      try {
        const result = await tavernFetch('/card/files/save', { method: 'POST', body: JSON.stringify({ id: card.id, files: dirty.map(function (item) { return { name: item.name, content: item.content } }) }) })
        adoptServerState(result)
        const versionNote = result && result.version ? ' · ' + t('version.created', { name: result.version.name }) : ''
        notify('ok', t('data.saved', { count: dirty.length }) + versionNote)
        setNotice(t('data.savedNote', { count: dirty.length }) + versionNote)
        load()
      } catch (err) {
        setSaveError(t('data.saveFailed', { message: err && err.message ? err.message : String(err) }))
      } finally { setSaving(false) }
    }

    if (loading) return h('div', { className: 'tvn-state' }, h('span', { className: 'tvn-spinner' }), h('span', null, t('data.loading')))
    if (loadError) return h('div', { className: 'tvn-state isError', role: 'alert' }, h('span', null, t('data.loadFailed', { message: loadError })), h('button', { type: 'button', className: 'tvn-btn', onClick: load }, t('panel.retry')))
    return h('div', { className: 'tvn-dataWrap' },
      h('div', { className: 'tvn-openIntro' }, t('data.intro')),
      (entries || []).map(function (item) {
        const dirtyItem = item.content !== item.original
        return h('section', { key: item.name, className: 'tvn-dataBlock' },
          h('div', { className: 'tvn-dataHead' },
            h('span', { className: 'tvn-dataTitle' }, item.title),
            h('span', { className: 'tvn-dataName' }, item.name),
            dirtyItem ? h('span', { className: 'tvn-dataDirty' }, t('editor.dirty')) : (item.missing ? h('span', { className: 'tvn-dataNew' }, t('data.missing')) : null)),
          h('div', { className: 'tvn-aiHint' }, item.desc),
          h('textarea', {
            className: 'tvn-textarea tvn-dataInput', value: item.content, spellCheck: false, disabled: saving,
            'aria-label': item.title + ' / ' + item.name, placeholder: item.name.endsWith('.json') ? '{ }' : '',
            onChange: function (event) { update(item.name, event.target.value) },
          }))
      }),
      saveError ? h('div', { className: 'tvn-inlineError', role: 'alert' }, saveError) : null,
      notice ? h('div', { className: 'tvn-setSaved', role: 'status' }, notice) : null,
      h('div', { className: 'tvn-dataActions' },
        h('span', { className: 'tvn-footNote' + (dirty.length > 0 ? ' isDirty' : '') }, dirty.length > 0 ? t('data.dirtyCount', { count: dirty.length }) : t('editor.clean')),
        h('button', { type: 'button', className: 'tvn-btn primary', disabled: saving || dirty.length === 0, onClick: saveAll }, h('span', null, saving ? t('editor.saving') : t('data.save')))))
  }

  // ── photo manager: original + AI generated portraits ────────────────────
  function PhotoManager(props) {
    const card = props.card
    const t = props.t
    const notify = props.notify
    const [data, setData] = useState(null)
    const [loading, setLoading] = useState(true)
    const [loadError, setLoadError] = useState('')
    const [error, setError] = useState('')
    const [style, setStyle] = useState('photo')
    const [generating, setGenerating] = useState(false)
    const [busyId, setBusyId] = useState(null)
    const [last, setLast] = useState(null)
    const styles = ['photo', 'cinematic', 'anime', 'oil', 'watercolor', 'ink']

    function load() {
      setLoading(true); setLoadError('')
      tavernFetch('/photos?id=' + encodeURIComponent(card.id)).then(function (result) { setData(result); setLoading(false) }).catch(function (err) { setLoadError(err && err.message ? err.message : String(err)); setLoading(false) })
    }
    useEffect(function () { load() }, [card.id])

    function photoSrc(photoId) { return API + '/photo/file?id=' + encodeURIComponent(card.id) + '&photo=' + encodeURIComponent(photoId) }
    function originalSrc() { return '/dsh-tavern-scene/' + encodeURIComponent(card.id) + '?original=1' }

    async function generate() {
      if (generating) return
      setGenerating(true); setError(''); setLast(null)
      try {
        const result = await tavernFetch('/photo/generate', { method: 'POST', body: JSON.stringify({ id: card.id, style: style }) })
        adoptServerState(result)
        setData(result.photos)
        setLast(result.generated || null)
        notify('ok', t('photo.generated'))
      } catch (err) {
        setError(t('photo.failed', { message: err && err.message ? err.message : String(err) }))
      } finally { setGenerating(false) }
    }

    async function setCover(photoId) {
      if (busyId) return
      setBusyId(photoId); setError('')
      try {
        const result = await tavernFetch('/photo/cover', { method: 'POST', body: JSON.stringify({ id: card.id, photoId: photoId }) })
        adoptServerState(result); setData(result.photos); notify('ok', t('photo.coverSaved'))
      } catch (err) { setError(t('photo.actionFailed', { message: err && err.message ? err.message : String(err) })) } finally { setBusyId(null) }
    }

    async function removePhoto(photo) {
      if (busyId) return
      if (!window.confirm(t('photo.deleteConfirm', { name: card.name }))) return
      setBusyId(photo.id); setError('')
      try {
        const result = await tavernFetch('/photo/delete', { method: 'POST', body: JSON.stringify({ id: card.id, photoId: photo.id }) })
        adoptServerState(result); setData(result.photos); setLast(null); notify('ok', t('photo.deleted'))
      } catch (err) { setError(t('photo.actionFailed', { message: err && err.message ? err.message : String(err) })) } finally { setBusyId(null) }
    }

    if (loading) return h('div', { className: 'tvn-state' }, h('span', { className: 'tvn-spinner' }), h('span', null, t('photo.loading')))
    if (loadError) return h('div', { className: 'tvn-state isError', role: 'alert' }, h('span', null, t('photo.loadFailed', { message: loadError })), h('button', { type: 'button', className: 'tvn-btn', onClick: load }, t('panel.retry')))
    const photos = data && Array.isArray(data.photos) ? data.photos : []
    const coverPhoto = photos.find(function (photo) { return photo.isCover }) || null
    const hasOriginal = !!(data && data.hasOriginal)
    const coverImage = coverPhoto ? photoSrc(coverPhoto.id) : (hasOriginal ? originalSrc() : '')
    const initial = Array.from(card.name || '?')[0] || '?'
    function formatTime(iso) { try { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) } catch { return '' } }

    const choices = []
    if (hasOriginal) choices.push({ id: 'original', label: t('photo.originalChoice'), sub: t('photo.originalChoiceDesc'), src: originalSrc(), active: !coverPhoto })
    photos.map(function (photo, index) { return { photo: photo, n: index + 1 } }).reverse().forEach(function (item) {
      const photo = item.photo
      choices.push({
        id: photo.id,
        label: t('photo.aiChoice', { n: item.n }),
        sub: t('photo.aiChoiceDesc', { style: t('photo.style.' + (photo.style || 'photo')), time: formatTime(photo.createdAt) }),
        src: photoSrc(photo.id),
        active: photo.isCover,
      })
    })

    return h('div', { className: 'tvn-photoWrap' },
      h('section', { className: 'tvn-aiBox tvn-photoGen', 'aria-label': t('photo.aiTitle') },
        h('div', { className: 'tvn-aiHead' },
          h('span', { className: 'tvn-aiIcon' }, h(IconSparkle, { size: 15 })),
          h('span', { className: 'tvn-aiTitle' }, t('photo.aiTitle')),
          h('span', { className: 'tvn-photoModel' }, 'gpt-image-2.6-flare')),
        h('div', { className: 'tvn-aiHint' }, t('photo.aiIntro')),
        h('div', { className: 'tvn-photoControls' },
          h('label', { className: 'tvn-photoStyleLabel' }, h('span', { className: 'tvn-selectCaption' }, t('photo.style')),
            h('select', { className: 'tvn-select', value: style, disabled: generating, onChange: function (event) { setStyle(event.target.value) } },
              styles.map(function (id) { return h('option', { key: id, value: id }, t('photo.style.' + id)) }))),
          h('button', { type: 'button', className: 'tvn-btn primary', disabled: generating, onClick: generate },
            h(IconSparkle, { size: 14 }), h('span', null, generating ? t('photo.generating') : t('photo.generate')))),
        generating ? h('div', { className: 'tvn-aiHint', role: 'status' }, t('photo.generatingHint')) : null,
        last ? h('div', { className: 'tvn-photoSafeNote', role: 'status' }, t('photo.safeNote', { traits: last.traits })) : null,
        error ? h('div', { className: 'tvn-inlineError', role: 'alert' }, error) : null),
      h('section', { className: 'tvn-coverPicker', 'aria-label': t('photo.coverPickerTitle') },
        h('div', { className: 'tvn-photoHead' }, h('span', { className: 'tvn-setBlockTitle' }, t('photo.coverPickerTitle')), h('span', { className: 'tvn-count' }, String(choices.length))),
        h('div', { className: 'tvn-aiHint' }, t('photo.coverPickerHint')),
        h('div', { className: 'tvn-coverTop' },
          h('div', { className: 'tvn-photoCover' },
            coverImage ? h('img', { src: coverImage, alt: card.name, draggable: false }) : h('div', { className: 'tvn-artFallback' }, h('span', null, initial)),
            h('span', { className: 'tvn-photoCoverBadge' }, coverPhoto ? t('photo.aiCover') : (hasOriginal ? t('photo.originalCover') : t('photo.noCover')))),
          choices.length > 0 ? h('div', { className: 'tvn-coverList', role: 'group', 'aria-label': t('photo.coverPickerTitle') }, choices.map(function (choice) {
            const busy = busyId === choice.id
            return h('button', {
              key: choice.id, type: 'button', className: 'tvn-coverChoice' + (choice.active ? ' on' : ''),
              'aria-pressed': choice.active ? 'true' : 'false', disabled: !!busyId || choice.active,
              title: choice.active ? t('photo.activeChoice') : t('photo.switchHint'), 'data-cover-id': choice.id,
              onClick: function () { setCover(choice.id) },
            },
              h('span', { className: 'tvn-coverThumb' }, h('img', { src: choice.src, alt: '', loading: 'lazy', draggable: false })),
              h('span', { className: 'tvn-coverText' }, h('span', { className: 'tvn-coverName' }, choice.label), h('span', { className: 'tvn-coverSub' }, choice.sub)),
              h('span', { className: 'tvn-coverMark', 'aria-hidden': true }, busy ? h('span', { className: 'tvn-spinner small' }) : (choice.active ? h(IconCheck, { size: 13 }) : null)))
          })) : null)),
      photos.length === 0 && !hasOriginal ? h('div', { className: 'tvn-openNote' }, t('photo.empty')) : null,
      photos.length > 0 ? h(React.Fragment, null,
        h('div', { className: 'tvn-photoHead' }, h('span', { className: 'tvn-setBlockTitle' }, t('photo.historyTitle')), h('span', { className: 'tvn-count' }, String(photos.length))),
        h('div', { className: 'tvn-photoGrid' },
          photos.map(function (photo, index) { return { photo: photo, n: index + 1 } }).reverse().map(function (item) {
            const photo = item.photo
            const busy = busyId === photo.id
            return h('div', { key: photo.id, className: 'tvn-photoTile' + (photo.isCover ? ' isCover' : '') },
              h('div', { className: 'tvn-photoThumb' }, h('img', { src: photoSrc(photo.id), alt: t('photo.aiTitle'), loading: 'lazy', draggable: false }), photo.isCover ? h('span', { className: 'tvn-photoRibbon' }, t('photo.isCover')) : null),
              h('div', { className: 'tvn-photoMeta' }, h('span', null, t('photo.aiChoice', { n: item.n }) + ' · ' + t('photo.style.' + (photo.style || 'photo'))), h('span', { className: 'tvn-dim' }, formatTime(photo.createdAt))),
              h('div', { className: 'tvn-photoActs' },
                h('button', { type: 'button', className: 'tvn-btn', disabled: !!busyId || photo.isCover, onClick: function () { setCover(photo.id) } }, photo.isCover ? t('photo.isCover') : t('photo.makeCover')),
                h('button', { type: 'button', className: 'tvn-iconBtn tvn-photoDel', title: t('photo.delete'), 'aria-label': t('photo.delete'), disabled: !!busyId, onClick: function () { removePhoto(photo) } }, busy ? h('span', { className: 'tvn-spinner small' }) : h(IconTrash, { size: 15 }))))
          }))) : null)
  }
  // ── card versions: custom names, activation, preview source ─────────────
  function VersionManager(props) {
    const card = props.card
    const t = props.t
    const [data, setData] = useState(null)
    const [loading, setLoading] = useState(true)
    const [loadError, setLoadError] = useState('')
    const [drafts, setDrafts] = useState({})
    const [busyId, setBusyId] = useState('')
    const [rowError, setRowError] = useState('')

    function load() {
      setLoading(true); setLoadError('')
      tavernFetch('/versions?id=' + encodeURIComponent(card.id)).then(function (result) {
        setData(result); setDrafts({}); setLoading(false)
      }).catch(function (err) { setLoadError(err && err.message ? err.message : String(err)); setLoading(false) })
    }
    useEffect(function () { load() }, [card.id])

    function formatTime(iso) {
      try { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) } catch { return '' }
    }
    function sourceLabel(source) {
      if (source === 'initial') return t('version.source.initial')
      if (source === 'card-edit') return t('version.source.cardEdit')
      if (source === 'data-edit') return t('version.source.dataEdit')
      if (source === 'sanitize-age') return t('version.source.sanitize')
      if (source === 'opening-ai') return t('version.source.openingAi')
      return source || t('version.source.edit')
    }
    async function rename(version) {
      if (busyId) return
      const name = String(drafts[version.id] !== undefined ? drafts[version.id] : version.name).trim()
      if (name === '' || name === version.name) return
      setBusyId('rename:' + version.id); setRowError('')
      try {
        const result = await tavernFetch('/version/rename', { method: 'POST', body: JSON.stringify({ id: card.id, versionId: version.id, name: name }) })
        setData({ id: card.id, activeId: result.activeId, versions: result.versions })
        setDrafts(function (prev) { const next = Object.assign({}, prev); delete next[version.id]; return next })
        props.notify('ok', t('version.renamed', { name: result.renamed.name }))
      } catch (err) {
        setRowError(t('version.renameFailed', { message: err && err.message ? err.message : String(err) }))
      } finally { setBusyId('') }
    }
    async function activate(version) {
      if (busyId || version.isActive) return
      setBusyId('activate:' + version.id); setRowError('')
      try {
        const result = await tavernFetch('/version/activate', { method: 'POST', body: JSON.stringify({ id: card.id, versionId: version.id }) })
        props.notify('ok', t('version.activated', { name: version.name }))
        props.onActivated(result)
      } catch (err) {
        setRowError(t('version.activateFailed', { message: err && err.message ? err.message : String(err) }))
        setBusyId('')
      }
    }

    if (loading) return h('div', { className: 'tvn-state' }, h('span', { className: 'tvn-spinner' }), h('span', null, t('version.loading')))
    if (loadError) return h('div', { className: 'tvn-state isError', role: 'alert' }, h('span', null, t('version.loadFailed', { message: loadError })), h('button', { type: 'button', className: 'tvn-btn', onClick: load }, t('panel.retry')))
    const versions = data && Array.isArray(data.versions) ? data.versions : []
    const shown = versions.slice().reverse()
    return h('div', { className: 'tvn-versionWrap' },
      h('div', { className: 'tvn-openIntro' }, t('version.intro')),
      h('div', { className: 'tvn-aiHint' }, t('version.hint')),
      shown.length === 0 ? h('div', { className: 'tvn-openNote' }, t('version.empty')) : null,
      shown.map(function (version) {
        const busy = busyId !== '' && busyId.endsWith(':' + version.id)
        const draft = drafts[version.id] !== undefined ? drafts[version.id] : version.name
        const canRename = !busyId && draft.trim() !== '' && draft.trim() !== version.name
        return h('section', { key: version.id, className: 'tvn-versionRow' + (version.isActive ? ' isActive' : '') },
          h('div', { className: 'tvn-versionRowHead' },
            h('span', { className: 'tvn-versionBadge' + (version.isActive ? ' on' : '') }, version.isActive ? t('version.active') : t('version.saved')),
            h('span', { className: 'tvn-versionMeta' }, sourceLabel(version.source) + (formatTime(version.createdAt) ? ' · ' + formatTime(version.createdAt) : ''))),
          h('div', { className: 'tvn-versionEdit' },
            h('input', {
              className: 'tvn-versionInput', value: draft, maxLength: 80, disabled: !!busyId,
              'aria-label': t('version.nameLabel'), placeholder: t('version.namePlaceholder'),
              onChange: function (event) { const value = event.target.value; setDrafts(function (prev) { const next = Object.assign({}, prev); next[version.id] = value; return next }) },
              onKeyDown: function (event) { if (event.key === 'Enter' && canRename) { event.preventDefault(); rename(version) } },
            }),
            h('button', { type: 'button', className: 'tvn-btn', disabled: !canRename, onClick: function () { rename(version) } }, busy && busyId.indexOf('rename:') === 0 ? t('version.saving') : t('version.rename')),
            h('button', { type: 'button', className: 'tvn-btn' + (version.isActive ? '' : ' primary'), disabled: !!busyId || version.isActive, onClick: function () { activate(version) } }, busy && busyId.indexOf('activate:') === 0 ? t('version.activating') : (version.isActive ? t('version.isActive') : t('version.activate')))),
          version.isActive ? h('div', { className: 'tvn-aiHint' }, t('version.activeNote')) : null)
      }),
      rowError ? h('div', { className: 'tvn-inlineError', role: 'alert' }, rowError) : null)
  }

  // ── sanitize options: age and/or minor-coded wording ──────────────────
  function SanitizeDialog(props) {
    const t = props.t
    const [age, setAge] = useState(true)
    const [minorTerms, setMinorTerms] = useState(false)
    const none = !age && !minorTerms
    function submit() {
      if (none || props.busy) return
      props.onConfirm({ age: age, minorTerms: minorTerms })
    }
    return h('div', {
      className: 'tvn-sanitizeMask', role: 'presentation',
      onClick: function (event) { if (event.target === event.currentTarget && !props.busy) props.onCancel() },
    },
      h('div', {
        className: 'tvn-sanitizeDialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('sanitize.optionsTitle'),
        onKeyDown: function (event) { if (event.key === 'Escape' && !props.busy) props.onCancel() },
      },
        h('div', { className: 'tvn-sanitizeTitle' }, t('sanitize.optionsTitle')),
        h('div', { className: 'tvn-aiHint' }, props.scope === 'all' ? t('sanitize.optionsAll') : t('sanitize.optionsSingle', { name: props.cardName || '' })),
        h('label', { className: 'tvn-sanitizeOpt' },
          h('input', { type: 'checkbox', checked: age, disabled: props.busy, autoFocus: true, onChange: function (event) { setAge(event.target.checked) } }),
          h('span', { className: 'tvn-sanitizeOptText' },
            h('span', { className: 'tvn-sanitizeOptName' }, t('sanitize.ageLabel')),
            h('span', { className: 'tvn-sanitizeOptDesc' }, t('sanitize.ageDesc')))),
        h('label', { className: 'tvn-sanitizeOpt' },
          h('input', { type: 'checkbox', checked: minorTerms, disabled: props.busy, onChange: function (event) { setMinorTerms(event.target.checked) } }),
          h('span', { className: 'tvn-sanitizeOptText' },
            h('span', { className: 'tvn-sanitizeOptName' }, t('sanitize.termsLabel')),
            h('span', { className: 'tvn-sanitizeOptDesc' }, t('sanitize.termsDesc')))),
        h('div', { className: 'tvn-aiHint' }, t('sanitize.termsPolicy')),
        none ? h('div', { className: 'tvn-inlineError', role: 'alert' }, t('sanitize.needOption')) : null,
        h('div', { className: 'tvn-sanitizeActions' },
          h('button', { type: 'button', className: 'tvn-btn', disabled: props.busy, onClick: props.onCancel }, t('sanitize.cancel')),
          h('button', { type: 'button', className: 'tvn-btn primary', disabled: none || props.busy, onClick: submit }, props.busy ? t('sanitize.working') : t('sanitize.preview')))))
  }
