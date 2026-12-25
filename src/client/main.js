/**
 * @local/dsh-tavern 客户端 UI（由 scripts/build-client.mjs 包进统一模块）。
 * 不直接 import 任何 DSH 客户端包：只通过 factory 的 require('react') 与 ctx 服务。
 */
function createTavernClient(React, renderModule, sceneModule, featureState, hooks) {
  const h = React.createElement
  const { useState, useEffect, useRef, useCallback, useMemo } = React

  const NS = 'dsh-tavern'
  const TAB_ID = '@local/dsh-tavern'
  const KIND = 'tavern-cards'
  const SECTION_ID = 'dsh-tavern'
  const PANEL_ID = 'tavern'
  const API = '/api/tavern'

  let pluginCtx = null
  let localeRef = null
  let boundTranslate = null

  // @include ./parts/i18n-zh.js
  // @include ./parts/i18n-en.js
  // @include ./parts/core.js
  // @include ./parts/icons.js
  // @include ./parts/panel.js
  // @include ./parts/card-views.js
  // @include ./parts/editors.js
  // @include ./parts/settings.js
  // @include ./parts/rewind.js
  // @include ./parts/context.js
  // @include ./parts/story.js
  // @include ./parts/styles.js
  return {
    inject: ['slots', 'locale', 'layout', 'sidebarRight', 'sidebarRightTabs', 'sessions', 'uiWorkspace'],
    apply(ctx) {
      pluginCtx = ctx
      try {
        const locale = ctx.get('locale')
        localeRef = locale || null
        if (locale && typeof locale.register === 'function') {
          ctx.effect(function () { return locale.register(NS, { zh: zh, en: en }) }, 'dsh-tavern: dictionaries')
          if (typeof locale.bind === 'function') boundTranslate = locale.bind(NS)
        }
      } catch (error) { console.warn('[dsh-tavern] locale setup failed', error) }

      ctx.effect(function () {
        const tag = document.createElement('style')
        tag.dataset.dshTavern = '1'
        tag.textContent = CSS
        document.head.appendChild(tag)
        return function () { tag.remove() }
      }, 'dsh-tavern: styles')

      // 回话排版、场景背景分别保留各自原来的预设白名单与闸；功能开关只控制是否接管。
      try { renderModule.apply(ctx, { enabled: true, presets: ['tavern-play', '酒馆·扮演', 'tavern-adult', '酒馆·成人向'], minSpeech: 1 }) }
      catch (error) { console.warn('[dsh-tavern] render module failed to start', error) }
      try { sceneModule.apply(ctx, { enabled: true, presets: ['tavern-play', '酒馆·扮演', 'tavern-adult', '酒馆·成人向'] }) }
      catch (error) { console.warn('[dsh-tavern] scene module failed to start', error) }

      ctx.slots.inject('sidebar.right.pane.tab', function () {
        return ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, TavernSidebarPanel)
      })
      ctx.slots.inject('conversation.session.header.utilities', function () {
        return ctx.slots.register({ name: 'conversation.session.header.utilities', id: 'dsh-tavern-back', order: 990, label: function () { return translate('header.backTavern') }, locale: NS }, TavernBackButton)
      })
      ctx.slots.inject('conversation.session.header.utilities', function () {
        return ctx.slots.register({ name: 'conversation.session.header.utilities', id: 'dsh-tavern-rewind', order: 985, label: function () { return translate('rewind.button') }, locale: NS }, TavernRewindButton)
      })
      ctx.slots.inject('conversation.session.header.utilities', function () {
        return ctx.slots.register({ name: 'conversation.session.header.utilities', id: 'dsh-tavern-context', order: 980, label: function () { return translate('ctx.button') }, locale: NS }, TavernContextButton)
      })
      ctx.slots.inject('conversation.session.header.utilities', function () {
        return ctx.slots.register({ name: 'conversation.session.header.utilities', id: 'dsh-tavern-story', order: 975, label: function () { return translate('story.button') }, locale: NS }, TavernStoryButton)
      })
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({ name: 'settings.section', id: SECTION_ID, order: 55, label: function () { return translate('settings.label') }, locale: NS }, SettingsSection)
      })

      // ── 入口位置：由设置页的 entries 多选实时增删，不刷新页面 ─────────────
      let tabs = null
      let layout = null
      try { tabs = ctx.get('sidebarRightTabs') } catch {}
      try { layout = ctx.get('layout') } catch {}
      let disposeTabType = null
      let tabGuideState = null
      let disposeFooter = null
      let disposeNav = null
      let entriesDisposed = false

      function syncEntries() {
        if (entriesDisposed) return
        const want = featureState.entries || {}
        const wantGuide = want.guide === true
        if (tabs && typeof tabs.register === 'function') {
          if (disposeTabType === null || tabGuideState !== wantGuide) {
            if (disposeTabType) { try { disposeTabType() } catch {}; disposeTabType = null }
            const guide = wantGuide ? [{
              id: 'tavern-cards', order: 18,
              title: function () { return translate('guide.title') },
              description: function () { return translate('guide.description') },
              icon: TavernMark,
            }] : []
            try {
              disposeTabType = tabs.register({ id: TAB_ID, kind: KIND, multiple: false, title: function () { return translate('tab.title') }, guide: guide })
              tabGuideState = wantGuide
            } catch (error) { console.warn('[dsh-tavern] tab type registration failed', error) }
          }
        }
        if (want.footer === true) {
          if (!disposeFooter) {
            disposeFooter = ctx.slots.inject('sidebar.footer.action', function () {
              return ctx.slots.register({ name: 'sidebar.footer.action', id: 'dsh-tavern', order: 9, label: function () { return translate('footer.label') } }, FooterAction)
            })
          }
        } else if (disposeFooter) {
          try { disposeFooter() } catch {}
          disposeFooter = null
        }
        if (want.leftNav === true) {
          if (!disposeNav) {
            const dIcon = ctx.slots.inject('sidebar.panellist', function () {
              return ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 20, label: function () { return translate('tab.title') }, locale: NS }, TavernPanelIcon)
            })
            const dMain = ctx.slots.inject('main', function () {
              return ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, TavernMainPanel)
            })
            disposeNav = function () { try { dIcon() } catch {}; try { dMain() } catch {} }
          }
        } else if (disposeNav) {
          disposeNav()
          disposeNav = null
          try { if (layout && layout.panelInfo && layout.panelInfo.getSnapshot().activePanelId === PANEL_ID) layout.selectPanel(null) } catch {}
        }
      }
      hooks.syncEntries = syncEntries
      ctx.effect(function () {
        return function () {
          entriesDisposed = true
          if (hooks.syncEntries === syncEntries) hooks.syncEntries = null
          if (disposeFooter) { try { disposeFooter() } catch {}; disposeFooter = null }
          if (disposeTabType) { try { disposeTabType() } catch {}; disposeTabType = null }
          if (disposeNav) { try { disposeNav() } catch {}; disposeNav = null }
        }
      }, 'dsh-tavern: entry locations teardown')
      syncEntries()

      refreshState().catch(function () { scheduleInitialRetry(1) })
    },
  }
}
