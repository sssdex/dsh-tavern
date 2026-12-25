  // ── icons (original line icons) ───────────────────────────────────────
  function svgProps(size) {
    return { width: size || 18, height: size || 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false }
  }

  function TavernMark(props) {
    const size = props && props.size ? props.size : 18
    return h('svg', Object.assign({}, svgProps(size), { viewBox: '0 0 24 24' }),
      h('rect', { x: 6, y: 3.4, width: 12, height: 17.2, rx: 2.4 }),
      h('circle', { cx: 12, cy: 9.5, r: 1.9 }),
      h('path', { d: 'M9.2 15.3c.8-1.35 1.75-2 2.8-2s2 .65 2.8 2' }),
      h('path', { d: 'M18.8 3.2l.55 1.3 1.3.55-1.3.55-.55 1.3-.55-1.3-1.3-.55 1.3-.55.55-1.3Z', fill: 'currentColor', stroke: 'none' }))
  }
  function IconPen(props) {
    return h('svg', svgProps(props && props.size), h('path', { d: 'M4.2 19.8l4.1-1 10.1-10.1a2.05 2.05 0 0 0-2.9-2.9L5.4 15.9l-1.2 3.9Z' }), h('path', { d: 'M13.9 7.4l2.9 2.9' }))
  }
  function IconScene(props) {
    return h('svg', svgProps(props && props.size),
      h('rect', { x: 3.2, y: 10, width: 17.6, height: 9.7, rx: 1.9 }),
      h('path', { d: 'M3.5 10L17.8 6.3l.9 3.6' }),
      h('path', { d: 'M7.6 9.2l1.7-3.6M12.1 8.1l1.6-3.4M16.6 7.1l1.4-3', opacity: 0.6 }))
  }
  function IconImport(props) {
    return h('svg', svgProps(props && props.size), h('path', { d: 'M12 4v10' }), h('path', { d: 'M8.3 10.5L12 14.2l3.7-3.7' }), h('path', { d: 'M4.5 16.5v2a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-2' }))
  }
  function IconDownload(props) {
    return h('svg', svgProps(props && props.size), h('path', { d: 'M12 4v10' }), h('path', { d: 'M8.3 10.5L12 14.2l3.7-3.7' }), h('path', { d: 'M4.5 17v1.4a1.6 1.6 0 0 0 1.6 1.6h11.8a1.6 1.6 0 0 0 1.6-1.6V17' }))
  }
  function IconRefresh(props) {
    return h('svg', svgProps(props && props.size), h('path', { d: 'M19.2 9.2A7.6 7.6 0 1 0 19 14.8' }), h('path', { d: 'M19.5 4.8v4.6h-4.6' }))
  }
  function IconBack(props) {
    return h('svg', svgProps(props && props.size), h('path', { d: 'M14.5 5.5L8 12l6.5 6.5' }))
  }
  function IconSparkle(props) {
    return h('svg', svgProps(props && props.size), h('path', { d: 'M11 3.8l1.7 4.1 4.1 1.7-4.1 1.7L11 15.4l-1.7-4.1-4.1-1.7 4.1-1.7L11 3.8Z' }), h('path', { d: 'M18.2 14.6l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8.8-1.9Z' }))
  }
  function IconCheck(props) {
    return h('svg', svgProps(props && props.size), h('path', { d: 'M5 12.5l4.3 4.2L19 6.8' }))
  }
  function IconTrash(props) {
    return h('svg', svgProps(props && props.size), h('path', { d: 'M4.5 6.5h15M9.3 6.5V4.8h5.4v1.7M7 6.5l.8 12a1.6 1.6 0 0 0 1.6 1.5h5.2a1.6 1.6 0 0 0 1.6-1.5l.8-12M10 10.5v5.5M14 10.5v5.5' }))
  }
  function IconUndo(props) {
    return h('svg', svgProps(props && props.size), h('path', { d: 'M8.5 5.5L4 10l4.5 4.5' }), h('path', { d: 'M4.5 10h9a5.5 5.5 0 0 1 0 11h-2' }))
  }
  function IconShield(props) {
    return h('svg', svgProps(props && props.size), h('path', { d: 'M12 3.5l7 2.7v5.1c0 4.2-2.8 7-7 9.2-4.2-2.2-7-5-7-9.2V6.2l7-2.7Z' }), h('path', { d: 'M8.7 12.2l2.3 2.3 4.4-4.6' }))
  }

  function IconChat(props) {
    return h('svg', svgProps(props && props.size), h('path', { d: 'M5 5.2h14a1.3 1.3 0 0 1 1.3 1.3v9.4a1.3 1.3 0 0 1-1.3 1.3h-7.1L7.4 20v-2.8H5A1.3 1.3 0 0 1 3.7 15.9V6.5A1.3 1.3 0 0 1 5 5.2Z' }), h('path', { d: 'M7.5 9.1h9M7.5 12.5h5.8' }))
  }
  function IconArrowUp(props) {
    return h('svg', svgProps(props && props.size), h('path', { d: 'M12 19V5M6.5 10.5L12 5l5.5 5.5' }))
  }
  function IconArrowDown(props) {
    return h('svg', svgProps(props && props.size), h('path', { d: 'M12 5v14M6.5 13.5L12 19l5.5-5.5' }))
  }

  // ── export download helper ────────────────────────────────────────────
  async function exportCard(card, notify, t) {
    try {
      const response = await fetch(API + '/export?id=' + encodeURIComponent(card.id), { credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok) {
        let message = 'HTTP ' + response.status
        try { const body = await response.json(); if (body && body.error && body.error.message) message = body.error.message } catch {}
        throw new Error(message)
      }
      const blob = await response.blob()
      const kind = response.headers.get('x-tavern-export-kind') || 'original'
      const encodedName = response.headers.get('x-tavern-export-name')
      let filename = card.name + '.json'
      if (encodedName) { try { filename = decodeURIComponent(encodedName) } catch {} }
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      anchor.style.display = 'none'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(function () { try { URL.revokeObjectURL(url) } catch {} }, 4000)
      notify(kind === 'reconstructed' ? 'warn' : 'ok', t(kind === 'reconstructed' ? 'toast.exportedRebuilt' : 'toast.exported', { filename: filename }))
    } catch (error) {
      notify('error', t('toast.exportFailed', { message: error && error.message ? error.message : String(error) }))
    }
  }

  function openingLabel(t, index) {
    return index === 0 ? t('card.defaultOpening') : t('card.altOpening', { n: index })
  }

  function artHref(card) {
    const base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : 'http://localhost/'
    const url = new URL('dsh-tavern-scene/' + encodeURIComponent(card.id), base)
    if (card.artVersion) url.searchParams.set('v', card.artVersion)
    return url.href
  }

