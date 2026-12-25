/**
 * DSH Go native panel for the Tavern plugin.
 *
 * The mobile app renders JSON views; this module exposes a compact card list
 * plus a one-tap "fill 加载 <card>" action for the current composer. The full
 * editing/import/version web panel remains available through the existing web
 * half of this bundle; this native panel deliberately stays small.
 */

export const TAVERN_PANEL_ID = 'tavern'
export const TAVERN_MAX_NATIVE_CARDS = 30

const TEXTS = Object.freeze({
  zh: {
    title: '酒馆 · 角色卡',
    intro: '点一张角色卡，把「加载 角色名」填入当前输入框；在 tavern-play（酒馆·扮演）预设的对话里发送即可开演。',
    cardsLabel: '角色卡',
    presetLabel: '工作区预设',
    refresh: '刷新',
    hintPlay: '也可以在输入框里直接写「加载 角色名」。完整导入 / 编辑 / 版本管理在网页版「酒馆」面板。',
    hintEmpty: '还没有角色卡。先在网页版「酒馆」面板导入 PNG / JSON / ZIP，或把卡放进酒馆卡目录后点刷新。',
    more: (shown, total) => '共 ' + total + ' 张，这里显示前 ' + shown + ' 张。',
    headline: (total) => total === 0 ? '目录里没有角色卡' : '已载入 ' + total + ' 张角色卡',
    picked: '已填入输入框；在酒馆·扮演对话发送',
    missingCard: '找不到这张角色卡，请刷新后重试',
    failed: (message) => '读取酒馆数据失败：' + message,
    loading: '正在读取…',
    readingFailed: '读取酒馆数据失败，请稍后重试。',
    noTags: '未设标签',
    openings: (n) => n + ' 个开场',
  },
  en: {
    title: 'Tavern · character cards',
    intro: 'Tap a card to put "加载 <name>" in the composer. Send it in a tavern-play (roleplay) chat to start.',
    cardsLabel: 'Cards',
    presetLabel: 'Workspace preset',
    refresh: 'Refresh',
    hintPlay: 'You can also type "加载 <name>" in the composer. Import, editing and versions stay in the web Tavern panel.',
    hintEmpty: 'No character cards yet. Import PNG / JSON / ZIP in the web Tavern panel, or add cards to the tavern card folder, then refresh.',
    more: (shown, total) => 'Showing the first ' + shown + ' of ' + total + '.',
    headline: (total) => total === 0 ? 'No character cards in the folder' : total + ' character cards loaded',
    picked: 'Added to input; send in a Tavern chat',
    missingCard: 'Card not found; refresh and try again',
    failed: (message) => 'Could not read Tavern data: ' + message,
    loading: 'Loading…',
    readingFailed: 'Could not read Tavern data. Try again shortly.',
    noTags: 'No tags',
    openings: (n) => n + (n === 1 ? ' opening' : ' openings'),
  },
})

export function tavernLocale(locale) {
  return String(locale ?? '').toLowerCase().startsWith('en') ? 'en' : 'zh'
}

function cleanLine(value, max = 120) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

/** Static structure; all changing text comes from the data feed bindings. */
export function buildTavernGoView(locale) {
  const t = TEXTS[tavernLocale(locale)]
  return {
    type: 'stack',
    children: [
      { type: 'text', text: '**' + t.title + '**' },
      { type: 'text', text: t.intro, tone: 'muted' },
      {
        type: 'row',
        children: [
          { type: 'metric', label: t.cardsLabel, value: { $: 'data.cardCount' } },
          { type: 'metric', label: t.presetLabel, value: { $: 'data.presetName' } },
        ],
      },
      { type: 'text', text: { $: 'data.headline' } },
      { type: 'list', items: { $: 'data.cards' } },
      { type: 'text', text: { $: 'data.hint' }, tone: 'muted' },
      { type: 'actions', items: [{ label: t.refresh, action: 'refresh', icon: 'refresh', style: 'plain' }] },
    ],
  }
}

/** Language-neutral-ish data snapshot derived from the plugin's statePayload(). */
export function buildTavernGoData(state, locale) {
  const lang = tavernLocale(locale)
  const t = TEXTS[lang]
  const cards = Array.isArray(state?.cards) ? state.cards : []
  const shown = cards.slice(0, TAVERN_MAX_NATIVE_CARDS)
  const rows = shown.map((card) => {
    const id = typeof card?.id === 'string' ? card.id : ''
    const name = cleanLine(card?.name || card?.baseName || id || '—', 80)
    const tags = Array.isArray(card?.tags) ? card.tags.map((tag) => cleanLine(tag, 24)).filter(Boolean).slice(0, 3) : []
    const count = Number.isFinite(card?.greetingCount) ? Math.max(0, Math.trunc(card.greetingCount)) : 0
    const subtitle = [tags.length ? tags.join(' · ') : t.noTags, t.openings(count)].join(' · ')
    return {
      title: name,
      subtitle,
      trailing: t.openings(count),
      icon: 'user',
      action: { id: 'pick-card', args: { cardId: id } },
    }
  })
  const headline = cards.length > shown.length
    ? t.headline(cards.length) + ' · ' + t.more(shown.length, cards.length)
    : t.headline(cards.length)
  const workspace = state?.workspace
  const presetName = cleanLine(workspace?.presetName || workspace?.presetId || 'tavern-play', 40)
  return {
    cardCount: String(cards.length),
    presetName,
    headline,
    cards: rows,
    hint: cards.length === 0 ? t.hintEmpty : t.hintPlay,
  }
}

export function buildTavernGoErrorData(error, locale) {
  const t = TEXTS[tavernLocale(locale)]
  return {
    cardCount: '—',
    presetName: '—',
    headline: t.readingFailed,
    cards: [],
    hint: cleanLine(String(error?.message ?? error ?? ''), 200),
  }
}

/** Actions map passed to ctx.dshGo.panel(). */
export function createTavernGoActions({ statePayload } = {}) {
  return {
    refresh() {
      return { type: 'refresh', id: TAVERN_PANEL_ID }
    },
    async 'pick-card'(_scope, event) {
      const t = TEXTS[tavernLocale(event?.locale)]
      const cardId = event?.value?.cardId
      if (typeof cardId !== 'string' || cardId === '') return { toast: t.missingCard }
      try {
        const state = typeof statePayload === 'function' ? await statePayload() : null
        const card = Array.isArray(state?.cards) ? state.cards.find((item) => item?.id === cardId) : null
        if (!card) return { toast: t.missingCard }
        const name = cleanLine(card.name || card.baseName || '角色卡', 80)
        return [
          { type: 'insert', text: '加载 ' + name },
          { type: 'toast', text: t.picked },
        ]
      } catch (error) {
        return { toast: t.failed(cleanLine(error?.message ?? error, 80)) }
      }
    },
  }
}

/** Register the panel on a context that already has the optional dshGo service. */
export function registerTavernGoPanel(ctx, { statePayload } = {}) {
  const dshGo = ctx?.dshGo ?? (typeof ctx?.get === 'function' ? ctx.get('dshGo') : null)
  if (!dshGo || typeof dshGo.panel !== 'function') return false
  dshGo.panel(TAVERN_PANEL_ID, {
    view: (_scope, caps) => buildTavernGoView(caps?.locale),
    data: (_scope, emit, caps) => {
      let stopped = false
      void (async () => {
        try {
          const state = await statePayload()
          if (!stopped) emit(buildTavernGoData(state, caps?.locale))
        } catch (error) {
          if (!stopped) emit(buildTavernGoErrorData(error, caps?.locale))
        }
      })()
      return () => { stopped = true }
    },
    actions: createTavernGoActions({ statePayload }),
  })
  return true
}
