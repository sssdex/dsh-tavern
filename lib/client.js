/**
 * @local/dsh-tavern —— 客户端统一 bundle（由 scripts/build-client.mjs 生成，勿手改）。
 * 包含：右侧栏角色卡面板、设置页开关、旧 dsh-tavern-render 排版、旧 dsh-tavern-scene 场景背景。
 * 加载契约：window.__ModuleLoader__.load({ id, factory })；id 必须逐字等于 package.json name。
 */
;(() => {
  window.__ModuleLoader__.load({
    id: "@local/dsh-tavern",
    factory(require) {
      "use strict";
      const React = require("react");
      // 未从 Host 读到设置前，排版/场景先保持不接管，避免把「已关闭」误当成开。
      const __tvnFeatures = { presets: true, render: false, scene: false, modelHandoff: false, entries: { leftNav: false, footer: false, guide: false } };
      const __tvnHooks = { renderScan: null, sceneRefresh: null, syncEntries: null };
      const __renderModule = (function(require) {
      /* ===================== 内联：parse.js ===================== */
      /* ---- 内联 parse.js ---- */
const { esc, scrubUnknownTags, parseAttrs, splitProse, parseChars, parseStatusRows, classifyStatusField, parseChat, parseFeed, parseListItems, parseOptions, parseInfo, parsePeachhub, parseWechat, parseChoices, parseLines, parseSocial, htmlToLines, topLevelSpans, outermost, parseFences, flattenJson, parseCustomContainer, parseDetailsPanels, residueBlocks, parseChatLog, refineSegments, parseMessage, parseTrs, parsePhone, parseLoose, summarize } = (() => {
/**
 * 酒馆回话解析器（纯函数，无 DOM、无副作用）。
 *
 * 支持两代语法：
 *   A. 规范语法 TRS v1（推荐，见 docs/SYNTAX.md）：
 *      <scene><prose>…</prose><panel>
 *        <status><char name="清韵" affection=62 reason=18 mood="紧张"/></status>
 *        <chat><msg from="昕彤">…</msg></chat>
 *        <feed><post name="…" handle="…">…<note>…</note></post></feed>
 *        <list><item>…</item></list>
 *        <choice><opt>…</opt></choice>
 *        <info time="…" place="…"/>
 *      </panel></scene>
 *   B. 旧版兼容（网上现成酒馆预设）：
 *      <mainbody>…</mainbody> / <phone> 07:22 <Status><清韵>62|18|…<br></Status>
 *        <twitter><account1>…</account1></twitter> <wechat> <adv> <choice>
 *
 * 设计原则：
 *   1. 绝不抛异常：任何看不懂的东西原样保留（raw），消息永不丢内容。
 *   2. 命名属性优先：新语法每个值自带名字，顺序无关、可缺省。
 *   3. 位置式仅作旧格式兜底，且只在旧标签里启用。
 */

/* ─────────────────────────── 通用工具 ─────────────────────────── */

/** 转义为 HTML 文本。 */
function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 折叠空白：合并多余空行（模型常连发两三个换行，会把正文撑出大片留白）。 */
function norm(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** 去标签后的纯文本。 */
function stripTags(text) {
  return String(text ?? '').replace(/<[^>]*>/g, '');
}

/**
 * 我们已经认识的标签。任何不在这个表里的 `<xxx>` 出现在正文中，
 * 都说明模型又发明了新格式 —— 按「剥标签、留文字」处理，并记进 unknownTags。
 */
const KNOWN_TAGS = new Set([
  // TRS v1
  'scene', 'prose', 'panel', 'status', 'char', 'chat', 'msg', 'feed', 'post', 'note',
  'list', 'item', 'choice', 'opt', 'info', 'peachhub',
  // peachhub 子字段
  'title', 'parameter', 'description', 'tags', 'comment',
  // 旧格式
  'mainbody', 'phone', 'twitter', 'wechat', 'adv', 'bilibili', 'time', 'append',
  // 常见 HTML / 排错用
  'br', 'b', 'i', 'em', 'strong', 'p', 'div', 'span', 'script', 'style',
  // 角色卡自定义面板（SillyTavern 生态里的常见容器名）。
  // 写进白名单只是为了**不再告警**：这些块由 attachResidue/custom 面板接管，
  // 不在 <prose>/<panel> 里的内容一律不许丢。
  'yugikodata', 'statusdata', 'statusblocks', 'time_location_data',
  'character_features_data', 'main_character_status_data', 'choice_bar_data',
  'updatestatvariable', 'analysis', 'stats', 'start', 'reply_format',
  'gametext', 'plot', 'think', 'thinking', 'dream', 'air', 'content',
  'request', 'pov', 'chatexample', 'userid', 'details', 'summary', 'pre',
  'small', 'center', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'section', 'code', 'body', 'html', 'head', 'hr', 'u', 'del', 's',
]);

/**
 * 找出正文里残留的未知标签，并把它们剥掉（只留文字）。
 *
 * 决策依据（主人 2026-11-12 决定）：遇到不认识的新标签，
 * **剥掉标签保留文字 + 告警**，绝不整块丢弃内容。
 *
 * @param {string} text 已剥过一次标签的文本
 * @returns {{text:string, unknown:string[]}}
 */
function scrubUnknownTags(text) {
  const unknown = [];
  // 标签名允许中文：模型常自创 <心情> <状态> 这类中文标签。
  // 用 \p{L} 覆盖拉丁与 CJK。
  // 注意不能用 \b 收尾 —— JS 的 \b 只认 ASCII 单词字符，中文标签名后面永远不构成边界，
  // 会导致 <自创标签> 这种整个漏掉。改成显式 lookahead：标签名后必须是空白/斜杠/右尖括号。
  const out = String(text ?? '').replace(/<\/?([\p{L}_][\p{L}\p{N}_-]*)(?=[\s/>])[^>]*>/gu, (whole, name) => {
    const lower = name.toLowerCase();
    if (!KNOWN_TAGS.has(lower)) {
      if (!unknown.includes(lower)) unknown.push(lower);
      console.warn(`[dsh-tavern-render] 未知标签 <${name}>，已剥掉标签保留文字`);
    }
    return '';
  });
  return { text: out, unknown };
}

/**
 * 解析一个标签的属性串，支持 `name="a b"` / `name='a'` / `name=a` / `flag`。
 * 属性名允许 Unicode（模型的属性名常写中文，如 灵力=88），不能只认 ASCII。
 * @param {string} source 属性部分
 * @returns {{attrs:Object<string,string>, bare:string[]}}
 */
function parseAttrs(source) {
  const attrs = {};
  const bare = [];
  const re = /([\p{L}_][\p{L}\p{N}_-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/gu;
  let m;
  while ((m = re.exec(String(source ?? ''))) !== null) {
    const key = m[1];
    const raw = m[2] ?? m[3] ?? m[4];
    if (raw === undefined) {
      bare.push(key);
    } else {
      attrs[key] = raw.trim();
    }
  }
  return { attrs, bare };
}

/**
 * 扫描开始标签：正确处理属性值里的 `>` 与引号。
 * 单条正则的 `[^>]*` 遇到 `mood="a>b"` 这类值会提前截断，所以手工扫。
 */
function scanOpenTag(source, from, tagName) {
  const re = new RegExp(`<${tagName}\\b`, 'gi');
  re.lastIndex = from;
  const m = re.exec(source);
  if (!m) return null;
  let i = m.index + m[0].length;
  let quote = '';
  while (i < source.length) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return { start: m.index, attrSource: source.slice(m.index + m[0].length, i), openEnd: i + 1 };
    }
    i += 1;
  }
  return null;
}

/**
 * 取所有指定标签的「区间 + 内容」。
 * 用「扫描开始标签 → 找对应结束标签」，而不是单条正则：
 * 属性值可能含 `>`，正则会提前截断；这样也能正确跳过内层同名标签。
 *
 * @param {string} source
 * @param {string} tag 标签名（大小写不敏感）
 * @returns {Array<{start:number,end:number,attrSource:string,body:string}>}
 */
function tagSpans(source, tag) {
  const text = String(source ?? '');
  const lower = text.toLowerCase();
  const spans = [];
  let cursor = 0;
  while (cursor < text.length) {
    const open = scanOpenTag(text, cursor, tag);
    if (!open) break;

    // 自闭合标签 <char ... />：没有结束标签，正文为空。
    // 不处理它会导致后面所有同名标签被整块跳过（自闭合标签常出现在末位）。
    const selfClosed = /\/\s*$/.test(open.attrSource);
    if (selfClosed) {
      spans.push({
        start: open.start,
        end: open.openEnd,
        attrSource: open.attrSource.replace(/\/\s*$/, ''),
        body: '',
      });
      cursor = open.openEnd;
      continue;
    }

    const closeAt = lower.indexOf(`</${tag}`, open.openEnd);
    if (closeAt < 0) {
      // 有开始没结束：当成到结尾为止，宁可显示也不要吞掉内容
      spans.push({
        start: open.start, end: text.length, attrSource: open.attrSource, body: text.slice(open.openEnd),
      });
      break;
    }
    const closeEnd = text.indexOf('>', closeAt);
    if (closeEnd < 0) break;

    spans.push({
      start: open.start,
      end: closeEnd + 1,
      attrSource: open.attrSource,
      body: text.slice(open.openEnd, closeAt),
    });
    cursor = closeEnd + 1;
  }
  return spans;
}

/** 取所有指定标签的内容（回调形式，兼容旧调用）。 */
function eachTag(source, tag, callback) {
  const out = [];
  for (const span of tagSpans(source, tag)) {
    const parsed = parseAttrs(span.attrSource);
    const value = callback ? callback(span.body, parsed, span.start) : span.body;
    if (value !== undefined && value !== null) out.push(value);
  }
  return out;
}

/**
 * 从 source 里挖掉若干区间（用来算「没被任何解析器消费的残余」）。
 * 区间可重叠、可乱序，内部按起点排序后逐个跳过。
 */
function removeSpans(source, spans) {
  const text = String(source ?? '');
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const span of sorted) {
    if (span.start > cursor) out += text.slice(cursor, span.start);
    cursor = Math.max(cursor, span.end);
  }
  if (cursor < text.length) out += text.slice(cursor);
  return out;
}

/** 取第一个指定标签。 */
function firstTag(source, tag) {
  const values = eachTag(source, tag, (body, parsed, start) => ({ body, ...parsed, start }));
  return values.length > 0 ? values[0] : null;
}

/** 取自闭合标签 `<info ... />`。 */
function selfClosing(source, tag) {
  const re = new RegExp(`<${tag}\\b([^>]*?)\\/\\s*>`, 'i');
  const m = re.exec(String(source ?? ''));
  if (!m) return null;
  return { ...parseAttrs(m[1]), start: m.index, end: m.index + m[0].length };
}

/* ─────────────────────────── 正文：旁白 / 对白 / 动作 ─────────────────────────── */

const QUOTE_PAIRS = [
  ['"', '"'],
  ['“', '”'],
  ['「', '」'],
  ['『', '』'],
];

/**
 * 把一段正文切成 旁白(narration) / 对白(speech) / 动作(action)。
 * 对白 = 成对引号；动作 = *星号* 包裹。
 */
function splitProse(text) {
  const segments = [];
  const push = (kind, value) => {
    if (!value) return;
    if (!value.trim()) return;
    segments.push({ kind, text: value });
  };

  let index = 0;
  const length = text.length;

  const nextQuote = (from) => {
    for (let i = from; i < length; i += 1) {
      for (const [open, close] of QUOTE_PAIRS) {
        if (text.startsWith(open, i)) {
          const end = text.indexOf(close, i + open.length);
          if (end > i + open.length) {
            return { start: i, end: end + close.length, inner: text.slice(i + open.length, end) };
          }
        }
      }
    }
    return null;
  };

  const nextAction = (from) => {
    const start = text.indexOf('*', from);
    if (start < 0) return null;
    const end = text.indexOf('*', start + 1);
    if (end <= start + 1) return null;
    return { start, end: end + 1, inner: text.slice(start + 1, end) };
  };

  while (index < length) {
    const q = nextQuote(index);
    const a = nextAction(index);

    let pick = null;
    if (q && a) pick = q.start <= a.start ? { type: 'speech', ...q } : { type: 'action', ...a };
    else if (q) pick = { type: 'speech', ...q };
    else if (a) pick = { type: 'action', ...a };

    if (!pick) {
      push('narration', text.slice(index));
      break;
    }
    if (pick.start > index) push('narration', text.slice(index, pick.start));
    push(pick.type === 'speech' ? 'speech' : 'action', pick.inner);
    index = pick.end;
  }

  return segments;
}

/* ─────────────────────────── 新语法：状态 ─────────────────────────── */

/** 属性名到「显示顺序 + 语义」的映射（新语法用）。 */
const CHAR_FIELD_ORDER = [
  'affection', 'reason', 'mood', 'outfit', 'body', 'place', 'flag',
];

/** 属性名 → 中文小标签（用于非数值属性）。 */
const CHAR_FIELD_LABEL = {
  affection: '好感', reason: '理性', mood: '心情', outfit: '穿着',
  body: '身体', place: '位置', flag: '状态', stamina: '体力',
  lust: '情欲', trust: '信任', hp: '生命', mp: '魔力',
};

/** 解析新语法 `<status>` 里的 `<char>`。 */
function parseChars(body) {
  const chars = [];
  eachTag(body, 'char', (inner, parsed) => {
    const attrs = parsed.attrs || {};
    const name = attrs.name || '';
    // 属性按已知顺序排前面，其余按出现顺序排后面 —— 顺序无关，不会错位
    const known = CHAR_FIELD_ORDER.filter((k) => attrs[k] !== undefined);
    const rest = Object.keys(attrs).filter((k) => k !== 'name' && !known.includes(k));
    const fields = [...known, ...rest].map((key) => ({
      key,
      label: CHAR_FIELD_LABEL[key] || key,
      value: attrs[key],
      known: CHAR_FIELD_LABEL[key] !== undefined,
    }));
    chars.push({ name, fields, inner: norm(stripTags(inner)) });
    return null;
  });
  return chars;
}

/* ─────────────────────────── 旧语法：位置式状态 ─────────────────────────── */

/** 旧格式状态行：`名字` + `|` 分隔字段（顺序靠猜，仅作兼容）。 */
function parseStatusRows(body) {
  const rows = [];
  const chunks = String(body ?? '')
    .split(/<br\s*\/?>|\n/gi)
    .map((s) => norm(s))
    .filter(Boolean);

  for (const chunk of chunks) {
    const m = /^<([^<>]{1,24})>\s*([\s\S]*)$/.exec(chunk);
    const name = m ? m[1].trim() : '';
    const rest = m ? m[2] : chunk;
    const fields = rest.split('|').map((s) => s.trim());
    if (fields.length < 2 && !name) continue;
    rows.push({ name, fields });
  }
  return rows;
}

/** 旧格式字段语义猜测。 */
function classifyStatusField(value, index) {
  const text = String(value ?? '').trim();
  if (/^\d{1,3}$/.test(text)) {
    const n = Number(text);
    if (index <= 1) return { kind: 'gauge', value: n };
    return { kind: 'number', value: n };
  }
  if (/\.(jpg|jpeg|png|gif|webp)\b/i.test(text)) return { kind: 'media' };
  if (text.length <= 12 && !/[，。！？、]/.test(text)) return { kind: 'tag' };
  return { kind: 'text' };
}

/* ─────────────────────────── 新语法：聊天 / 动态 / 列表 / 选项 ─────────────────────────── */

function parseChat(body) {
  const messages = [];
  eachTag(body, 'msg', (inner, parsed) => {
    const text = norm(stripTags(inner));
    if (!text) return null;
    messages.push({ from: parsed.attrs?.from || '', text });
    return null;
  });
  return messages;
}

function parseFeed(body) {
  const posts = [];
  const source = firstTag(body, 'feed')?.attrs?.source || '';
  eachTag(body, 'post', (inner, parsed) => {
    const note = firstTag(inner, 'note');
    const noteText = note ? norm(stripTags(note.body)) : '';
    const text = norm(stripTags(note ? inner.replace(note.raw || '', '') : inner));
    const attrs = parsed.attrs || {};
    posts.push({
      name: attrs.name || '',
      handle: attrs.handle || '',
      stats: attrs.stats || '',
      text: note ? norm(stripTags(inner)).replace(noteText, '').trim() : text,
      append: noteText,
      extra: [],
    });
    return null;
  });
  return { source, posts };
}

function parseListItems(body) {
  return eachTag(body, 'item', (inner) => norm(stripTags(inner)) || null);
}

function parseOptions(body) {
  return eachTag(body, 'opt', (inner) => norm(stripTags(inner)) || null);
}

function parseInfo(body) {
  // <info .../> 与 <info ...>…</info> 两种写法都收
  const list = eachTag(body, 'info', (inner, parsed) => parsed);
  if (list.length > 0 && Object.keys(list[0].attrs || {}).length > 0) {
    return { label: '场景', fields: list[0] };
  }
  return null;
}

/**
 * 平台内容块 `<peachhub>`（某些角色卡自定义的「上传作品」面板）。
 *
 * 结构是固定的：
 *   <peachhub>
 *     <title>标题</title>
 *     <parameter>播放量|好评率</parameter>
 *     <description>描述</description>
 *     <tags>tag1|tag2</tags>
 *     <comment>评论1|评论2</comment>
 *   </peachhub>
 *
 * 字段名固定、含义明确，所以可以安全地结构化成卡片。
 * 未知的子标签按「剥标签留文字」处理，绝不丢内容。
 */
function parsePeachhub(body) {
  const pick = (tag) => {
    const hit = firstTag(body, tag);
    return hit ? norm(stripTags(hit.body)) : '';
  };
  const title = pick('title');
  const rawParams = pick('parameter');
  const description = pick('description');
  const rawTags = pick('tags');
  const rawComments = pick('comment');

  // 「播放量|好评率」这种是「字段名|字段值」成对出现，也可能只有值。
  const paramParts = rawParams.split('|').map((s) => s.trim()).filter(Boolean);
  const params = [];
  if (paramParts.length >= 2 && paramParts.length % 2 === 0) {
    for (let i = 0; i < paramParts.length; i += 2) {
      params.push({ label: paramParts[i], value: paramParts[i + 1] });
    }
  } else if (paramParts.length > 0) {
    params.push({ label: '', value: paramParts.join(' · ') });
  }

  const splitAll = (s) => s.split(/[|｜]/).map((x) => x.trim()).filter(Boolean);
  const tags = splitAll(rawTags);
  const comments = rawComments
    .split(/[|｜]|<br\s*\/?>|\n/gi)
    .map((s) => norm(s))
    .filter(Boolean);

  // 兜底：如果上面全都没取到，就把整块剥标签后的文字塞进 description，不丢内容
  const isEmpty = !title && params.length === 0 && !description && tags.length === 0 && comments.length === 0;
  const fallback = isEmpty ? norm(stripTags(body)) : '';

  return { title, params, description: description || fallback, tags, comments };
}

/* ─────────────────────────── 旧语法：phone 子块 ─────────────────────────── */

function parseWechat(body) {
  const timeMatch = /<time>([\s\S]*?)<\/time>/i.exec(body);
  const time = timeMatch ? norm(timeMatch[1]) : '';
  const rest = timeMatch ? body.replace(timeMatch[0], '') : body;
  const messages = [];
  const re = /<([^<>/]{1,24})>([\s\S]*?)<\/\1>/g;
  let m;
  while ((m = re.exec(rest)) !== null) {
    const text = norm(m[2]);
    if (!text) continue;
    messages.push({ from: m[1].trim(), text });
  }
  return { time, messages };
}

function parseChoices(body) {
  return String(body ?? '')
    .split(/<br\s*\/?>|\n|\|/gi)
    .map((s) => norm(s))
    .filter(Boolean);
}

function parseLines(body) {
  return String(body ?? '')
    .split(/<br\s*\/?>|\n|\|/gi)
    .map((s) => norm(s))
    .filter(Boolean);
}

/**
 * 像不像一个互动计数：`43k`、`920`、`2.1万`、`1,234`。
 * 用来区分「主帖的 stats 位」和「评论行没有 stats」两种形状。
 */
const LOOKS_LIKE_STATS = /^[\d.,]+\s*[kKmM万wW]?$/;

function parseSocial(body) {
  const accounts = [];

  /** 解析一段「行」为账号/评论；不是该形状就返回 null。 */
  const parseRow = (chunk, primary) => {
    const appendMatch = /<Append>([\s\S]*?)<\/Append>/i.exec(chunk);
    const withoutAppend = appendMatch ? chunk.replace(appendMatch[0], '') : chunk;
    const parts = withoutAppend.split('|').map((s) => s.trim());
    // 不是「名字|handle|…」形状的行，返回 null 交给调用方兜底。
    if (parts.length < 3) return null;
    // 主帖是「名字|handle|stats|正文」，评论/转推只有「名字|handle|正文」。
    // 第三段是不是 stats，看它像不像计数（43k / 920 / 2.1万），别硬按位置切。
    const hasStats = parts.length >= 4 || LOOKS_LIKE_STATS.test(parts[2] ?? '');
    return {
      name: parts[0] ?? '',
      handle: parts[1] ?? '',
      stats: hasStats ? (parts[2] ?? '') : '',
      text: hasStats ? (parts[3] ?? '') : (parts[2] ?? ''),
      extra: parts.slice(hasStats ? 4 : 3),
      append: appendMatch ? norm(appendMatch[1]) : '',
      primary,
    };
  };

  /** 一个 <accountN> 块内可能有多条（<br> 分隔）：第一条是主帖，其余是评论。 */
  const pushBlock = (inner) => {
    const chunks = inner.split(/<br\s*\/?>|\n/gi).map((s) => s.trim()).filter(Boolean);
    let first = true;
    for (const chunk of chunks) {
      const row = parseRow(chunk, first);
      if (row) {
        accounts.push(row);
        first = false;
      } else if (accounts.length > 0) {
        // 不是标准行：并进上一条的 extra，绝不丢内容。
        accounts[accounts.length - 1].extra.push(norm(stripTags(chunk)));
      }
    }
  };

  const re = /<account(\d+)>([\s\S]*?)<\/account\1>/gi;
  let m;
  let last = 0;
  let matched = false;
  while ((m = re.exec(body)) !== null) {
    matched = true;
    // 包裹块之前的裸内容也要认（模型常常只给第一行套 <account>，其余裸写）。
    if (m.index > last) pushBlock(body.slice(last, m.index));
    pushBlock(m[2]);
    last = m.index + m[0].length;
  }
  if (matched) {
    if (last < body.length) pushBlock(body.slice(last));
  } else {
    // ★ 完全没有 <account> 包裹：模型直接把「名字|handle|正文」按 <br> 分行写。
    // 实测真实会话就是这么写的，以前这里返回空数组 → 整块动态被丢掉。
    pushBlock(body);
  }

  return accounts;
}

/* ─────────────────── 通用：HTML 摊平 / 顶层标签扫描 ─────────────────── */

/** HTML 里没有闭合标签的元素。扫描时不能把它们当容器起始。 */
const VOID_TAGS = new Set([
  'br', 'hr', 'img', 'input', 'source', 'meta', 'link', 'wbr', 'col', 'area', 'base', 'embed', 'track', 'param',
]);

/**
 * 把一段 HTML 摊平成「行」。
 *
 * 为什么需要：角色卡里的状态面板常写成 `<pre><details><summary>…</summary><div><p>…`
 * 这种真实 HTML。以前整块落在 `<prose>`/`<panel>` 之外 → 一个字都不显示（真丢内容）。
 * 这里保留换行语义（`</p>`/`<br>`/`</li>` 都转换行），其余标签剥掉。
 *
 * @param {string} html
 * @returns {string[]}
 */
function htmlToLines(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|details|summary|pre)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n· ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((s) => s.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * 只扫「最外层」的标签区间（同名嵌套只算最外那层）。
 * 属性值里的 `>` 由引号状态机处理，避免 `<span title="a>b">` 截断。
 *
 * @param {string} text
 * @returns {Array<{name:string, start:number, end:number, attrSource:string, body:string}>}
 */
function topLevelSpans(text) {
  const src = String(text ?? '');
  const re = /<\/?([\p{L}_][\p{L}\p{N}_.:-]*)(?=[\s/>])[^>]*>/gu;
  const open = [];
  const spans = [];
  let m;
  while ((m = re.exec(src)) !== null) {
    const whole = m[0];
    const name = m[1].toLowerCase();
    const isClose = whole.startsWith('</');
    const isVoid = VOID_TAGS.has(name) || /\/\s*>$/.test(whole);

    if (isClose) {
      // 回溯到最近的同名开始标签，把中间的都当作它的子节点
      let idx = -1;
      for (let i = open.length - 1; i >= 0; i -= 1) {
        if (open[i].name === name) { idx = i; break; }
      }
      if (idx < 0) continue;
      const entry = open[idx];
      open.length = idx;
      spans.push({
        name: entry.name,
        rawName: entry.rawName,
        start: entry.start,
        end: m.index + whole.length,
        attrSource: entry.attrSource,
        body: src.slice(entry.openEnd, m.index),
      });
      continue;
    }

    if (isVoid) {
      if (open.length === 0) {
        spans.push({
          name, rawName: m[1], start: m.index, end: m.index + whole.length, attrSource: '', body: '',
        });
      }
      continue;
    }
    open.push({
      name,
      rawName: m[1],
      start: m.index,
      openEnd: m.index + whole.length,
      attrSource: whole.slice(1 + m[1].length, -1),
    });
  }
  // 没闭合的容器：当成到结尾（宁可显示也不吞）
  for (const entry of open) {
    spans.push({
      name: entry.name,
      rawName: entry.rawName,
      start: entry.start,
      end: src.length,
      attrSource: entry.attrSource,
      body: src.slice(entry.openEnd),
    });
  }
  return spans;
}

/**
 * 只保留最外层区间（去掉被别的区间包住的）。
 *
 * 为什么需要：`topLevelSpans` 按闭合顺序返回，内层会比外层**先**返回。
 * 对「一个容器渲染成一张卡」的解析器来说，内层如果也处理一遍，
 * 同一份内容就会显示两遍（实测 <yugikoData><statusData> 会变两张一样的卡）。
 */
function outermost(spans) {
  const list = [...spans].sort((a, b) => a.start - b.start);
  const out = [];
  for (const span of list) {
    const last = out[out.length - 1];
    if (last && span.start >= last.start && span.end <= last.end) continue;
    out.push(span);
  }
  return out;
}

/* ─────────────────────── 围栏代码块（```json / ```txt） ─────────────────────── */

/**
 * 解析 ```json / ```yaml 这类围栏块。
 *
 * 角色卡（微信付费版、Isekai 等）把状态栏写成代码块，模型照卡输出，
 * 以前这些行全在 `<panel>` 之外 → 整块消失。
 *
 * @returns {{blocks:Array, spans:Array}}
 */
function parseFences(text) {
  const src = String(text ?? '');
  const blocks = [];
  const spans = [];
  const re = /```([\w-]*)\r?\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length });
    const lang = (m[1] || '').toLowerCase();
    const body = m[2];
    let rows = null;
    if (lang === 'json' || /^\s*[{[]/.test(body)) {
      const parsed = tryParseJson(body);
      if (parsed !== null) rows = flattenJson(parsed);
    }
    if (!rows || rows.length === 0) {
      rows = body.split('\n')
        .map((line) => line.replace(/\s+$/, '').trim())
        .filter(Boolean)
        .map((line) => {
          const kv = /^([^:：]{1,24})[:：]\s*(.+)$/.exec(line);
          return kv ? { label: kv[1].trim(), value: kv[2].trim() } : { label: '', value: line };
        });
    }
    if (rows.length > 0) {
      blocks.push({ type: 'panel', variant: 'code', title: lang && lang !== 'json' ? lang : '状态', rows, tone: 'code' });
    }
  }
  return { blocks, spans };
}

function tryParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** 把任意 JSON 摊平成「标签 / 值」两列。数组按序号展开，嵌套对象用 · 连接。 */
function flattenJson(value, prefix = '') {
  const rows = [];
  const walk = (v, key) => {
    if (v === null || v === undefined) {
      if (key) rows.push({ label: key, value: '—' });
      return;
    }
    if (Array.isArray(v)) {
      if (v.length === 0) { if (key) rows.push({ label: key, value: '—' }); return; }
      v.forEach((item, i) => walk(item, key ? `${key} ${i + 1}` : String(i + 1)));
      return;
    }
    if (typeof v === 'object') {
      const entries = Object.entries(v);
      if (entries.length === 0) { if (key) rows.push({ label: key, value: '—' }); return; }
      for (const [k, inner] of entries) walk(inner, key ? `${key}·${k}` : k);
      return;
    }
    rows.push({ label: key, value: String(v) });
  };
  walk(value, prefix);
  return rows;
}

/* ────────────────── 角色卡自定义面板（yugikoData / StatusBlocks …） ────────────────── */

/**
 * 已知自定义容器的「行内字段名」。
 *
 * 这些卡把自己的状态栏写成 `情绪|行为|性欲|态度|心声` 这种位置式管道行
 * —— 位置式本身不可靠，但**丢掉更糟**。能对上名字的就给标签，对不上就按字段序号显示。
 */
const CUSTOM_ROW_LABELS = {
  yugikodata: [
    ['情绪', '行为', '性欲', '态度', '心声'],
    ['是否在线', '公开动态', '私密动态'],
  ],
  statusdata: [
    ['情绪', '行为', '性欲', '态度', '心声'],
    ['是否在线', '公开动态', '私密动态'],
  ],
};

/** 标签名 → 中文小节名（自定义容器内部用）。 */
const CUSTOM_SECTION_LABEL = {
  statusdata: '状态', time_location_data: '时间 / 地点', character_features_data: '外貌细节',
  main_character_status_data: '人物数值', choice_bar_data: '选项', updatestatvariable: '变量变更',
  analysis: '判定', stats: '状态', statusblocks: '状态面板', reply_format: '格式', think: '内心',
  thinking: '内心', dream: '梦境', plot: '剧情', gametext: '系统', air: '氛围', content: '内容',
  request: '请求', start: '开场', pov: '视角', chatexample: '对话示例', userid: '身份',
};

/**
 * 解析一个自定义容器（角色卡自己发明的标签）。
 *
 * 结构完全靠猜，原则只有一条：**正文一个字都不许丢**。
 *   · `key: value` 形式的行 → 元字段（如 title / colorSelection）
 *   · 内层已知标签 → 小节；小节内按行拆，行内按 `|` 拆成格子
 *   · 其余文字 → 原样行
 *
 * @param {string} name 容器标签名
 * @param {string} body 容器内容
 * @param {{title?:string}} [fallback]
 */
function parseCustomContainer(name, body, fallback = {}) {
  const lower = String(name || '').toLowerCase();
  const attrs = [];
  const sections = [];
  const lines = [];

  // 1) 先挖掉内层容器，剩余部分再按行读
  const spans = topLevelSpans(body);
  const leftover = removeSpans(body, spans);

  for (const span of spans) {
    const label = CUSTOM_SECTION_LABEL[span.name] || span.name;
    const raw = span.body ?? '';
    const nl = /<br\s*\/?>|\n/gi;
    const cells = raw
      .split(nl)
      .map((s) => htmlToLines(s).join(' ').trim())
      .filter(Boolean)
      .map((line) => line.split(/[|｜]/).map((c) => c.trim()).filter(Boolean));
    if (cells.length === 0) continue;
    sections.push({ label, rows: cells });
  }

  const rowLabels = CUSTOM_ROW_LABELS[lower] || null;

  for (const rawLine of leftover.split(/\r?\n/)) {
    const line = rawLine.replace(/[ \t]+/g, ' ').trim();
    if (!line) continue;
    const kv = /^([A-Za-z_][\w]*)\s*[:：]\s*(.+)$/.exec(line);
    if (kv) { attrs.push({ label: kv[1], value: kv[2].trim() }); continue; }
    const cells = line.split(/[|｜]/).map((c) => c.trim()).filter(Boolean);
    if (cells.length >= 2) {
      // 没有内层标签的裸管道行：挂到「行」小节
      let bucket = sections.find((s) => s.label === '行');
      if (!bucket) { bucket = { label: '行', rows: [] }; sections.push(bucket); }
      bucket.rows.push(cells);
      continue;
    }
    lines.push(htmlToLines(line).join(' ') || line);
  }

  // 给管道行配标签（能对上的话）
  if (rowLabels) {
    for (const section of sections) {
      section.rows = section.rows.map((cells, i) => cells.map((value, j) => ({
        label: (rowLabels[i] || [])[j] || '',
        value,
      })));
    }
  } else {
    for (const section of sections) {
      section.rows = section.rows.map((cells) => cells.map((value) => ({ label: '', value })));
    }
  }

  const title = (attrs.find((a) => a.label.toLowerCase() === 'title') || {}).value || fallback.title || '';
  const color = (attrs.find((a) => /color/i.test(a.label)) || {}).value || '';
  // colorSelection 只用来染色点，但**数值本身也要留在面板上** ——
  // 「三原色」在这些卡里是有含义的状态量（好感 / 反抗 / 负面），
  // 只画个色点等于把信息丢了。
  const extra = attrs.filter((a) => a !== undefined && !/^title$/i.test(a.label));

  return {
    type: 'panel',
    variant: 'custom',
    name: fallback.rawName || name,
    title,
    color,
    fields: extra,
    sections: sections.filter((s) => s.rows.length > 0),
    lines,
  };
}

/* ─────────────────────────── <details> 折叠面板 ─────────────────────────── */

/**
 * 解析 `<details><summary>标题</summary>…</details>`。
 *
 * 斗罗大陆 / 斗破 / 金庸 / 淫仙传 / 背德系统 这几张卡都直接内嵌 HTML 状态面板，
 * 以前整块落在 `<panel>` 之外 → 面板全丢（实测淫仙传每轮丢 235 字）。
 */
function parseDetailsPanels(text) {
  const src = String(text ?? '');
  const blocks = [];
  const spans = [];

  // <details> 常被包在 <pre> / <div> / <center> 里（淫仙传、斗罗、金庸都这么写），
  // 所以这里不能用 outermost()：只看最外层会把里层的 <details> 整批漏掉。
  // 只要不是「<details> 套 <details>」，都要接住。
  const details = topLevelSpans(src)
    .filter((s) => s.name === 'details')
    .filter((s) => !topLevelSpans(src).some((o) => o !== s && o.name === 'details'
      && o.start < s.start && o.end > s.end));
  for (const span of details) {
    spans.push({ start: span.start, end: span.end });
    const summaryHit = topLevelSpans(span.body).find((s) => s.name === 'summary');
    const title = summaryHit ? htmlToLines(summaryHit.body).join(' ') : '';
    const inner = summaryHit
      ? removeSpans(span.body, [{ start: summaryHit.start, end: summaryHit.end }])
      : span.body;
    const lines = htmlToLines(inner);
    if (!title && lines.length === 0) continue;
    blocks.push({
      type: 'panel',
      variant: 'html',
      title: title || '面板',
      rows: lines.map((line) => {
        const kv = /^([^:：]{1,20})[:：]\s*(.*)$/.exec(line);
        return kv && kv[2] ? { label: kv[1].trim(), value: kv[2].trim() } : { label: '', value: line };
      }),
    });
  }
  return { blocks, spans };
}

/* ─────────────────────────── 残余兜底 ─────────────────────────── */

/**
 * 把「没被任何解析器认领的文字」变成块。
 *
 * 这是本次最关键的兜底：`<scene>` 里只要出现了解析器没覆盖的东西，
 * 以前 parseTrs 会**整块丢弃**（淫仙传的 HTML 面板、由纪子的 <yugikoData> 都是这么没的）。
 * 现在的规矩是：认不出来也要显示出来。
 *
 * @param {string} text 残余文本
 * @param {string} origin 排查用的来源标记
 * @returns {Array}
 */
function residueBlocks(text, origin = 'residue') {
  const clean = String(text ?? '');
  if (!clean.trim()) return [];
  const blocks = [];

  // 1) 围栏代码块优先（```json 里可能含 `<` 之类，先挖走）
  const fence = parseFences(clean);
  blocks.push(...fence.blocks);
  let rest = removeSpans(clean, fence.spans);

  // 2) <details> 折叠面板
  const details = parseDetailsPanels(rest);
  blocks.push(...details.blocks);
  rest = removeSpans(rest, details.spans);

  // 3) 其余自定义容器：一个容器一张卡
  //    只处理**最外层**：内层已经被外层整块吃掉，再单独拆一次会把同一份内容显示两遍。
  //    先收集再统一挖（在循环里改 rest 会让后面的 start/end 全部错位）
  const outer = outermost(topLevelSpans(rest));
  const customSpans = [];
  for (const span of outer) {
    if (span.name === 'scene' || span.name === 'prose' || span.name === 'panel') continue;
    if (span.body.trim() === '' && VOID_TAGS.has(span.name)) continue;
    const block = parseCustomContainer(span.name, span.body, { rawName: span.rawName });
    if (block.sections.length > 0 || block.lines.length > 0 || block.title || block.fields.length > 0) {
      blocks.push(block);
      customSpans.push({ start: span.start, end: span.end });
    } else {
      // 认不出结构但里面有字 → 摊平成正文，标签剥掉（绝不吞内容）
      const lines = htmlToLines(removeSpans(span.body, outermost(topLevelSpans(span.body))));
      if (lines.length > 0) {
        const segs = refineSegments(splitProse(lines.join('\n')));
        if (segs.length > 0) blocks.push({ type: 'prose', segments: segs, origin });
        customSpans.push({ start: span.start, end: span.end });
      }
    }
  }
  rest = removeSpans(rest, customSpans);

  // 4) 剩下的是纯文字（可能带 HTML 片段）：摊平后当正文
  const lines = htmlToLines(rest);
  if (lines.length > 0) {
    const joined = lines.join('\n');
    const segs = refineSegments(splitProse(joined));
    if (segs.length > 0) blocks.push({ type: 'prose', segments: segs, origin });
  }
  return blocks;
}

/* ───────────── 无外层包装的原始特殊格式（角色卡直出 HTML / 状态容器 / JSON 代码块） ───────────── */

/**
 * 有些角色卡会让模型在每轮末尾直接输出 `<details><summary>…` 状态面板、
 * `<yugikoData>` / `<StatusBlocks>` 自定义状态容器，或 ```json 状态块，
 * 整条回复没有 `<scene>` / `<mainbody>` / `<phone>` 外壳。
 * 以前这些消息落入 parseLoose → syntax='loose' 被闸 4 拒绝，于是 HTML 源码整段裸露。
 * 这里只对带明确特殊格式指纹的原始消息启用有序解析（正文与面板按原顺序交错输出）。
 */
const RAW_DETAILS_PAIR_RE = /<details\b[^>]*>[\s\S]*?<\/details\s*>/i;
const RAW_CUSTOM_PAIR_RE = /<(yugikodata|statusdata|statusblocks|time_location_data|character_features_data|main_character_status_data|choice_bar_data|updatestatvariable|analysis|stats|gametext|reply_format)\b[^>]*>[\s\S]*?<\/\1\s*>/i;

function hasRawSpecialFormat(text) {
  const src = String(text ?? '');
  const fenceSpans = parseFences(src).spans;
  // HTML 标签只看围栏代码之外；```json 之类的状态围栏本身也属于特殊格式。
  const outsideFences = maskRanges(src, fenceSpans);
  if (RAW_DETAILS_PAIR_RE.test(outsideFences) || RAW_CUSTOM_PAIR_RE.test(outsideFences)) return true;
  if (/```(?:json|ya?ml)\s*\r?\n/i.test(src)) return true;
  if (/```[\w-]*\s*\r?\n\s*[{[]/.test(src)) return true;
  return false;
}

/** 用等长空格遮住已认领区间（保留索引与换行），避免嵌套/围栏内的标签被重复解析。 */
function maskRanges(text, spans) {
  const chars = String(text ?? '').split('');
  for (const span of spans) {
    for (let i = Math.max(0, span.start); i < Math.min(chars.length, span.end); i += 1) {
      if (chars[i] !== '\n') chars[i] = ' ';
    }
  }
  return chars.join('');
}

/** 把一段没有特殊标签的文字还原成正文块（保留对白 / 动作 / 引用的既有分层）。 */
function rawPlainBlocks(text, origin) {
  const gap = String(text ?? '');
  if (!gap.trim()) return [];
  const lines = htmlToLines(gap);
  if (lines.length === 0) return [];
  const segs = refineSegments(splitProse(lines.join('\n')));
  return segs.length > 0 ? [{ type: 'prose', segments: segs, origin }] : [];
}

/**
 * 抽取裸写在消息尾部的编号行动列表，例如：
 *   ---
 *   选择你的下一步行动：
 *   1. 检查门窗……
 *   2. ……
 * 仅当标题明确且编号从 1 连续递增、至少 2 项时转换；否则原样保留，绝不误吃普通列表。
 * @returns {{text:string, choices:string[]|null}}
 */
function splitRawChoices(text) {
  const src = String(text ?? '');
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  let end = lines.length - 1;
  while (end >= 0 && !lines[end].trim()) end -= 1;
  const collected = [];
  let i = end;
  while (i >= 0) {
    const m = /^\s*(\d{1,2})[.、)）]\s+(.+?)\s*$/.exec(lines[i]);
    if (!m) break;
    collected.push({ num: Number(m[1]), text: m[2].trim() });
    i -= 1;
  }
  if (collected.length < 2) return { text: src, choices: null };
  collected.reverse();
  if (collected[0].num !== 1 || collected.some((x, idx) => x.num !== idx + 1)) return { text: src, choices: null };
  let h = i;
  while (h >= 0 && !lines[h].trim()) h -= 1;
  if (h < 0) return { text: src, choices: null };
  const heading = lines[h].trim().replace(/[*_`]/g, '');
  if (!/^(?:请?选择你的下一步行动|你的选择|可选行动|行动选项|选项|choices?|next choices?)\s*[:：]?$/i.test(heading)) return { text: src, choices: null };
  let cut = h;
  let k = h - 1;
  while (k >= 0 && !lines[k].trim()) k -= 1;
  if (k >= 0 && /^\s*(?:---+|\*\*\*+|___+)\s*$/.test(lines[k])) cut = k;
  return { text: lines.slice(0, cut).join('\n').trim(), choices: collected.map(x => x.text) };
}

/**
 * 解析无外壳但含特殊格式的整条回复：按原位置交错输出正文 / 面板 / 选项。
 * 找不到任何非正文特殊块时返回 null，保持闸 4 对普通 loose 文本的拒绝。
 */
function parseRawSpecial(text) {
  const raw = String(text ?? '');
  if (!hasRawSpecialFormat(raw)) return null;
  const split = splitRawChoices(raw);
  const body = split.text;
  const events = [];

  // 1) 围栏状态块（```json / ```yaml / JSON 形状的代码块）
  const fences = parseFences(body);
  for (let i = 0; i < fences.spans.length; i += 1) {
    const block = fences.blocks[i];
    if (block) events.push({ start: fences.spans[i].start, end: fences.spans[i].end, blocks: [block] });
  }

  // 2) <details> 折叠面板（只看围栏之外；<pre>/<div>/<center> 包着也接住）
  let masked = maskRanges(body, fences.spans);
  const details = parseDetailsPanels(masked);
  for (let i = 0; i < details.spans.length; i += 1) {
    const block = details.blocks[i];
    if (block) events.push({ start: details.spans[i].start, end: details.spans[i].end, blocks: [block] });
  }

  // 3) 其他自定义状态容器（<yugikoData> / <StatusBlocks> …），只认最外层，遮掉已认领区间
  masked = maskRanges(masked, details.spans);
  for (const span of outermost(topLevelSpans(masked))) {
    if (span.name === 'scene' || span.name === 'prose' || span.name === 'panel') continue;
    if (span.body.trim() === '' && VOID_TAGS.has(span.name)) continue;
    if (!span.body.trim()) continue;
    const block = parseCustomContainer(span.name, span.body, { rawName: span.rawName });
    if (block.sections.length > 0 || block.lines.length > 0 || block.title || block.fields.length > 0) {
      events.push({ start: span.start, end: span.end, blocks: [block] });
    } else {
      const lines = htmlToLines(removeSpans(span.body, outermost(topLevelSpans(span.body))));
      if (lines.length > 0) {
        const segs = refineSegments(splitProse(lines.join('\n')));
        if (segs.length > 0) events.push({ start: span.start, end: span.end, blocks: [{ type: 'prose', segments: segs, origin: 'raw' }] });
      }
    }
  }

  // 4) 按原始位置把普通文字段与特殊块交错拼回；相邻块去重排序，位置相同不重复消费
  events.sort((a, b) => a.start - b.start || a.end - b.end);
  const blocks = [];
  let cursor = 0;
  for (const ev of events) {
    if (ev.start < cursor) continue;
    blocks.push(...rawPlainBlocks(body.slice(cursor, ev.start), 'raw'));
    blocks.push(...ev.blocks);
    cursor = ev.end;
  }
  blocks.push(...rawPlainBlocks(body.slice(cursor), 'raw'));
  if (split.choices && split.choices.length >= 2) blocks.push({ type: 'choices', items: split.choices });
  if (!blocks.some((b) => b.type !== 'prose')) return null;
  return { kind: 'structured', blocks, raw, syntax: 'rawhtml' };
}

/* ─────────────────────── 正文里 `>` 引用行 / 网聊记录 ─────────────────────── */

/**
 * 网聊记录：`> 名字：[下午 9:12]` 开头，后面跟若干 `> 正文`。
 *
 * 由纪子的「沉浸式网聊」开局整轮都是这个形状。以前当普通旁白渲染，
 * `>` 号与「[下午 9:12]」全糊在正文里。
 *
 * @returns {{messages:Array, rest:string}|null} 少于 2 个消息头就返回 null
 */
function parseChatLog(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  // 时间戳可能写成 `[下午 9:12]`，也可能只是一行 `2025年5月6日 下午 9:12 周二`
  // 放在最前面（由纪子的卡就是这样）。后者单独拎出来当「会话时间」。
  const header = /^\s*>\s*([^：:\[\]]{1,16}?)\s*[：:]\s*\[([^\]\n]{1,32})\]\s*$/;
  if (lines.filter((l) => header.test(l)).length < 2) return null;

  const messages = [];
  const rest = [];
  let current = null;
  let sessionTime = '';
  for (const line of lines) {
    const m = header.exec(line);
    if (m) {
      current = { from: m[1].trim(), time: m[2].trim(), text: [] };
      messages.push(current);
      continue;
    }
    const quoted = /^\s*>\s?(.*)$/.exec(line);
    if (quoted) {
      const body = quoted[1].trim();
      if (!body) { current = null; continue; }
      if (current) current.text.push(body);
      else rest.push(body);
      continue;
    }
    if (!line.trim()) { current = null; continue; }
    // 开头的时间行（`2025年5月6日 下午 9:12 周二`）单独当会话时间，不塞进第一条消息
    if (!sessionTime && messages.length === 0 && /^\d{4}\s*年.*[日号]/.test(line.trim())) {
      sessionTime = line.trim();
      continue;
    }
    if (current) current.text.push(line.trim());
    else rest.push(line.trim());
  }

  const kept = messages
    .map((m) => ({ from: m.from, time: m.time, text: m.text.join('\n') }))
    .filter((m) => m.text.trim());
  if (kept.length < 2) return null;
  return { messages: kept, sessionTime, rest: rest.join('\n') };
}

/**
 * 把 `>` 开头的行切成独立的 quote 片段（其余照旧走 splitProse）。
 * 这样「引用 / 屏幕上的字」这类行有独立样式，而不是把 `>` 当正文显示。
 */
function refineSegments(segments) {
  const out = [];
  for (const seg of segments) {
    if (seg.kind !== 'narration') { out.push(seg); continue; }
    const lines = String(seg.text).split('\n');
    let buf = [];
    const flush = () => {
      if (buf.length === 0) return;
      const text = buf.join('\n');
      buf = [];
      if (text.trim()) out.push({ kind: 'narration', text });
    };
    for (const line of lines) {
      const quoted = /^\s*>\s?(.*)$/.exec(line);
      if (quoted) {
        flush();
        const body = quoted[1];
        if (body.trim()) out.push({ kind: 'quote', text: body });
      } else {
        buf.push(line);
      }
    }
    flush();
  }
  return out;
}

/* ─────────────────────────── 顶层入口 ─────────────────────────── */

/**
 * 解析整条助手消息。
 * @param {string} raw 纯文本
 * @returns {{kind:'structured'|'plain', blocks:Array, raw:string, syntax:'trs'|'legacy'|'loose'|'plain'}}
 */
function parseMessage(raw) {
  const text = String(raw ?? '');
  if (!text.trim()) return { kind: 'plain', blocks: [], raw: text, syntax: 'plain' };

  // ── 新语法优先 ──
  const scene = firstTag(text, 'scene');
  const hasTrs = scene !== null || /<panel\b/i.test(text) || /<char\b/i.test(text);
  if (hasTrs) {
    const blocks = parseTrs(scene ? scene.body : text);
    if (blocks.length > 0) {
      return { kind: 'structured', blocks, raw: text, syntax: 'trs' };
    }
  }

  // ── 旧语法 ──
  //
  // 注意：模型非常常见的写法是 <mainbody> 里**嵌套** <phone>：
  //     <mainbody>
  //       正文……
  //       <phone> 23:52 <Status>…</Status> <twitter>…</twitter> </phone>
  //     </mainbody>
  // 如果按「mainbody 整块当正文」处理，<phone> 里的所有标签会原样漏进正文，
  // 动态/状态/选项全部解析不出来（实测过：一整条回复的右半部分全是裸标签）。
  // 所以这里必须先剥掉 mainbody 内嵌的 <phone>，两者分别解析。
  const mainMatch = /<mainbody>([\s\S]*?)<\/mainbody>/i.exec(text);
  const phoneMatch = /<phone>([\s\S]*?)<\/phone>/i.exec(text);
  if (mainMatch || phoneMatch) {
    const blocks = [];

    /** 把一段旧格式正文按「正文 + 内嵌 <phone>」拆开解析。 */
    const pushLegacyBody = (chunk, origin) => {
      let rest = chunk;
      // 先掏出所有内嵌 <phone>（可能不止一个）
      const re = /<phone>([\s\S]*?)<\/phone>/gi;
      const phones = [];
      let m;
      while ((m = re.exec(chunk)) !== null) phones.push({ index: m.index, length: m[0].length, body: m[1] });
      // 从后往前删，避免索引位移
      for (let i = phones.length - 1; i >= 0; i -= 1) {
        const ph = phones[i];
        rest = rest.slice(0, ph.index) + rest.slice(ph.index + ph.length);
      }
      // stripTags 之后再 scrub 一遍：模型在 <mainbody> 里乱写 </prose> 这类
      // 半截标签很常见，不剥掉就会以裸标签露在版面上。
      const prose = scrubUnknownTags(stripTags(norm(rest))).text;
      if (prose.trim()) {
        blocks.push({ type: 'prose', segments: splitProse(prose), origin });
      }
      for (const ph of phones) blocks.push(...parsePhone(ph.body));
    };

    if (mainMatch && phoneMatch && phoneMatch.index > mainMatch.index
      && phoneMatch.index < mainMatch.index + mainMatch[0].length) {
      // ── phone 嵌在 mainbody 里：拆成「外层前后文字 + mainbody 内容」 ──
      const before = norm(text.slice(0, mainMatch.index));
      if (before && stripTags(before).trim()) {
        blocks.push({ type: 'prose', segments: splitProse(before), origin: 'outside' });
      }
      pushLegacyBody(mainMatch[1], 'mainbody');
      const after = norm(text.slice(mainMatch.index + mainMatch[0].length));
      if (after && stripTags(after).trim()) {
        blocks.push({ type: 'prose', segments: splitProse(after), origin: 'outside' });
      }
    } else {
      // ── 两者并列（原逻辑） ──
      let cursor = 0;
      const containers = [];
      if (mainMatch) containers.push({ type: 'mainbody', index: mainMatch.index, match: mainMatch });
      if (phoneMatch) containers.push({ type: 'phone', index: phoneMatch.index, match: phoneMatch });
      containers.sort((a, b) => a.index - b.index);

      for (const c of containers) {
        if (c.index > cursor) {
          const between = norm(text.slice(cursor, c.index));
          if (between) blocks.push({ type: 'prose', segments: splitProse(between), origin: 'outside' });
        }
        if (c.type === 'mainbody') {
          pushLegacyBody(c.match[1], 'mainbody');
        } else {
          blocks.push(...parsePhone(c.match[1]));
        }
        cursor = c.index + c.match[0].length;
      }
      const tail = norm(text.slice(cursor));
      if (tail) blocks.push({ type: 'prose', segments: splitProse(tail), origin: 'outside' });
    }

    if (blocks.length > 0) {
      return { kind: 'structured', blocks, raw: text, syntax: 'legacy' };
    }
  }

  // ── 无外壳但直出特殊格式（details HTML / 自定义状态容器 / 状态代码块） ──
  const rawSpecial = parseRawSpecial(text);
  if (rawSpecial !== null) return rawSpecial;

  // ── 宽松兜底（无标签老预设） ──
  const loose = parseLoose(text);
  if (loose.length > 0) {
    return { kind: 'structured', blocks: loose, raw: text, syntax: 'loose' };
  }

  return { kind: 'plain', blocks: [], raw: text, syntax: 'plain' };
}

/**
 * 解析 TRS v1 的 scene 内容。
 *
 * ★ 铁律：**解析器不许吞内容**。
 *   以前这里只认 `<prose>` 和 `<panel>`，`<scene>` 里其他任何东西（角色卡自己的
 *   `<yugikoData>` 状态栏、内嵌 HTML 面板、```json 状态栏）都会被静默丢弃。
 *   实测一次真实会话：由纪子每轮丢 190–200 字，淫仙传每轮丢 235 字，版面上直接消失。
 *
 *   现在的流程是「认领 → 算残余 → 残余也必须显示」：
 *     1. 挖走 `<prose>`、`<panel>`
 *     2. 剩下的先尝试围栏代码块 / `<details>` / 自定义容器 / 网聊记录
 *     3. 还有剩下的一律进 residue 正文
 */
function parseTrs(body) {
  const blocks = [];
  const consumed = [];

  const proseSpan = tagSpans(body, 'prose')[0] || null;
  if (proseSpan) {
    consumed.push({ start: proseSpan.start, end: proseSpan.end });
    // 先 stripTags 去掉已知标签，再 scrub 一遍把「模型自创的未知标签」也剥掉
    // （只留文字），避免 <心情> 这种裸标签出现在排版后的正文里。
    const cleaned = scrubUnknownTags(stripTags(proseSpan.body)).text;
    const chatLog = parseChatLog(cleaned);
    if (chatLog) {
      blocks.push({ type: 'chatlog', title: '网聊', sessionTime: chatLog.sessionTime, messages: chatLog.messages });
      const tail = refineSegments(splitProse(norm(chatLog.rest)));
      if (tail.length > 0) blocks.push({ type: 'prose', segments: tail, origin: 'prose' });
    } else {
      const segs = refineSegments(splitProse(norm(cleaned)));
      if (segs.length > 0) blocks.push({ type: 'prose', segments: segs, origin: 'prose' });
    }
  }

  const panelSpan = tagSpans(body, 'panel')[0] || null;
  const panelBody = panelSpan ? panelSpan.body : '';
  if (panelSpan) consumed.push({ start: panelSpan.start, end: panelSpan.end });

  if (panelBody) {
    const panelConsumed = [];

    const info = parseInfo(panelBody);
    if (info) blocks.push({ type: 'meta', label: info.label, value: formatInfo(info.fields) });
    for (const span of tagSpans(panelBody, 'info')) panelConsumed.push({ start: span.start, end: span.end });

    for (const statusSpan of tagSpans(panelBody, 'status')) {
      panelConsumed.push({ start: statusSpan.start, end: statusSpan.end });
      const chars = parseChars(statusSpan.body);
      if (chars.length > 0) {
        blocks.push({ type: 'chars', chars });
        continue;
      }
      // 新旧语法混用：模型在 TRS 的 <panel> 里写了旧式位置表达
      // （<清韵>62|18|心声|穿着）。不回退就会整块吞掉状态 —— 那是真丢内容。
      // parsePhone 里一直有这条回退，TRS 路径漏了。
      const rows = parseStatusRows(statusSpan.body);
      if (rows.length > 0) blocks.push({ type: 'status', rows });
      else {
        const residue = residueBlocks(statusSpan.body, 'status');
        blocks.push(...residue);
      }
    }

    for (const chatSpan of tagSpans(panelBody, 'chat')) {
      panelConsumed.push({ start: chatSpan.start, end: chatSpan.end });
      const messages = parseChat(chatSpan.body);
      if (messages.length > 0) {
        const time = parseAttrs(chatSpan.attrSource).attrs.time || '';
        blocks.push({ type: 'wechat', time, messages });
      }
    }

    for (const feedSpan of tagSpans(panelBody, 'feed')) {
      panelConsumed.push({ start: feedSpan.start, end: feedSpan.end });
      const posts = parseFeed(feedSpan.body).posts;
      if (posts.length > 0) {
        const source = parseAttrs(feedSpan.attrSource).attrs.source || '动态';
        blocks.push({ type: 'social', accounts: posts, label: source });
      }
    }

    for (const listSpan of tagSpans(panelBody, 'list')) {
      panelConsumed.push({ start: listSpan.start, end: listSpan.end });
      const items = parseListItems(listSpan.body);
      const title = parseAttrs(listSpan.attrSource).attrs.title || 'list';
      if (items.length > 0) blocks.push({ type: 'list', variant: title, items });
    }

    for (const choiceSpan of tagSpans(panelBody, 'choice')) {
      panelConsumed.push({ start: choiceSpan.start, end: choiceSpan.end });
      const items = parseOptions(choiceSpan.body);
      if (items.length > 0) blocks.push({ type: 'choices', items });
    }

    // 平台内容块（角色卡自定义）
    for (const peachSpan of tagSpans(panelBody, 'peachhub')) {
      panelConsumed.push({ start: peachSpan.start, end: peachSpan.end });
      const hub = parsePeachhub(peachSpan.body);
      if (hub.title || hub.description || hub.params.length) {
        blocks.push({ type: 'peachhub', hub });
      } else {
        const residue = residueBlocks(peachSpan.body, 'peachhub');
        blocks.push(...residue);
      }
    }

    // ★ <panel> 里没被认领的东西也必须显示（以前这里是第二个黑洞）
    const panelRest = removeSpans(panelBody, panelConsumed);
    blocks.push(...residueBlocks(panelRest, 'panel'));
  }

  // ★ <scene> 里除了 prose / panel 之外的残余（本次修复的主战场）
  const sceneRest = removeSpans(body, consumed);
  if (sceneRest.trim()) {
    const residue = residueBlocks(sceneRest, 'scene');
    blocks.push(...residue);

    // 连残余都没解析出块，但确实有字 → 摊平成正文，绝不静默丢弃
    if (residue.length === 0) {
      const lines = htmlToLines(sceneRest);
      const segs = refineSegments(splitProse(lines.join('\n')));
      if (segs.length > 0) blocks.push({ type: 'prose', segments: segs, origin: 'scene' });
    }
  }

  // scene 里若没有 prose，把 scene 自身除 panel 外的文字当正文（宽松）
  if (!proseSpan && !panelSpan && blocks.length === 0) {
    const cleaned = scrubUnknownTags(stripTags(body)).text;
    const segs = refineSegments(splitProse(norm(cleaned)));
    if (segs.length > 0) blocks.push({ type: 'prose', segments: segs, origin: 'prose' });
  }

  return blocks;
}

/** `<info time="…" place="…"/>` → 一行可读文本。 */
function formatInfo(fields) {
  const attrs = fields.attrs || {};
  const parts = [];
  for (const [k, v] of Object.entries(attrs)) {
    if (!v) continue;
    const label = { time: '时间', place: '地点', weather: '天气', date: '日期' }[k] || k;
    parts.push(`${label} ${v}`);
  }
  return parts.join(' · ');
}

/** 解析旧语法 `<phone>`。 */
function parsePhone(body) {
  const blocks = [];
  const re = /<(status|twitter|wechat|adv|bilibili|choice|time|peachhub)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  let m;
  let last = 0;
  while ((m = re.exec(body)) !== null) {
    if (m.index > last) {
      const stray = norm(body.slice(last, m.index));
      if (stray && stripTags(stray).trim()) {
        const meta = asPhoneMeta(stray);
        if (meta) blocks.push(meta);
        else blocks.push({ type: 'prose', segments: splitProse(stray), origin: 'phone' });
      }
    }
    const tag = m[1].toLowerCase();
    const inner = m[2];
    if (tag === 'status') {
      // 旧语法里也可能混用了 <char>
      const chars = parseChars(inner);
      if (chars.length > 0) blocks.push({ type: 'chars', chars });
      else blocks.push({ type: 'status', rows: parseStatusRows(inner) });
    } else if (tag === 'twitter') blocks.push({ type: 'social', accounts: parseSocial(inner) });
    else if (tag === 'wechat') blocks.push({ type: 'wechat', ...parseWechat(inner) });
    else if (tag === 'adv') blocks.push({ type: 'list', variant: 'adv', items: parseLines(inner) });
    else if (tag === 'bilibili') blocks.push({ type: 'list', variant: 'bilibili', items: parseLines(inner) });
    else if (tag === 'choice') blocks.push({ type: 'choices', items: parseChoices(inner) });
    else if (tag === 'time') blocks.push({ type: 'meta', label: '时间', value: norm(inner) });
    else if (tag === 'peachhub') {
      const hub = parsePeachhub(inner);
      if (hub.title || hub.description || hub.params.length) blocks.push({ type: 'peachhub', hub });
    }
    last = m.index + m[0].length;
  }
  const tail = norm(body.slice(last));
  if (tail && stripTags(tail).trim()) {
    const meta = asPhoneMeta(tail);
    if (meta) blocks.push(meta);
    else blocks.push({ type: 'prose', segments: splitProse(tail), origin: 'phone' });
  }
  return blocks;
}

/** 手机面板里的裸文本若是短元信息，归成 meta。 */
function asPhoneMeta(stray) {
  const plain = stripTags(stray).trim();
  if (!plain || plain.length > 40) return null;
  if (!/[\d]/.test(plain)) return null;
  if (/[。！？…]/.test(plain)) return null;
  return { type: 'meta', label: '场景', value: plain.replace(/\|/g, ' · ') };
}

/** 宽松模式：整条消息就是正文。 */
function parseLoose(text) {
  const segments = splitProse(norm(text));
  const hasSpeech = segments.some((s) => s.kind === 'speech');
  const hasAction = segments.some((s) => s.kind === 'action');
  if (!hasSpeech && !hasAction) return [];
  return [{ type: 'prose', segments, origin: 'loose' }];
}

/** 调试摘要。 */
function summarize(parsed) {
  return parsed.blocks.map((b) => {
    if (b.type === 'prose') return `prose(${b.origin}:${b.segments.length})`;
    if (b.type === 'chatlog') return `chatlog(${b.messages.length}条)`;
    if (b.type === 'panel') {
      const rows = (b.rows || []).length
        + (b.sections || []).reduce((n, s) => n + s.rows.length, 0)
        + (b.fields || []).length + (b.lines || []).length;
      return `panel(${b.variant}:${b.title || b.name || '-'}:${rows})`;
    }
    if (b.type === 'chars') return `chars(${b.chars.length}人)`;
    if (b.type === 'status') return `status(${b.rows.length}行)`;
    if (b.type === 'social') return `social(${b.accounts.length}条)`;
    if (b.type === 'wechat') return `wechat(${b.messages.length}条)`;
    if (b.type === 'choices') return `choices(${b.items.length}项)`;
    if (b.type === 'list') return `list(${b.variant}:${b.items.length})`;
    return b.type;
  });
}

return { esc, scrubUnknownTags, parseAttrs, splitProse, parseChars, parseStatusRows, classifyStatusField, parseChat, parseFeed, parseListItems, parseOptions, parseInfo, parsePeachhub, parseWechat, parseChoices, parseLines, parseSocial, htmlToLines, topLevelSpans, outermost, parseFences, flattenJson, parseCustomContainer, parseDetailsPanels, residueBlocks, parseChatLog, refineSegments, parseMessage, parseTrs, parsePhone, parseLoose, summarize };
})();
/* ---- /内联 parse.js ---- */

      /* ===================== 内联：render.js ==================== */
      /* ---- 内联 render.js ---- */
const { rgbOf, renderMessage } = (() => {
/**
 * 渲染器：把 parse.js 的结构化结果转成 HTML 字符串。
 *
 * 所有动态文本都经 esc() 转义；这里只产出「受控的语义标签」，
 * 样式全部交给 styles.js 里的 CSS 变量控制，换主题不用改这里。
 */

/* ───────────────────────── 小零件 ───────────────────────── */

/** 好感度环：数字 + 一圈进度。 */
function gauge(label, value) {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  return `<span class="tt-gauge" data-value="${v}">
    <span class="tt-gauge-ring" style="--tt-gauge:${v}"></span>
    <span class="tt-gauge-text">${v}</span>
    ${label ? `<span class="tt-gauge-label">${esc(label)}</span>` : ''}
  </span>`;
}

/** 正文片段：旁白 / 对白 / 动作 / 引用行。 */
function renderProse(block) {
  const parts = block.segments.map((seg) => {
    if (seg.kind === 'speech') {
      return `<span class="tt-speech">“<span class="tt-speech-inner">${esc(seg.text)}</span>”</span>`;
    }
    if (seg.kind === 'action') {
      return `<span class="tt-action">${esc(seg.text)}</span>`;
    }
    if (seg.kind === 'quote') {
      // `> 屏幕上的字` 这类引用行：以前 `>` 会原样显示成正文
      return `<span class="tt-quote">${esc(seg.text)}</span>`;
    }
    return `<span class="tt-narration">${esc(seg.text)}</span>`;
  });
  return `<div class="tt-prose" data-origin="${esc(block.origin)}">${parts.join('')}</div>`;
}

/* ───────────────── 网聊记录：`> 名字：[时间]` 分段气泡 ───────────────── */

/**
 * 沉浸式网聊开局（由纪子等卡）整轮都是 `> 名字：[下午 9:12]` + 若干 `> 正文`。
 * 以前当旁白渲染，`>` 与时间戳全糊在正文里。
 */
function renderChatlog(block) {
  if (!block.messages || block.messages.length === 0) return '';
  const rows = block.messages.map((m) => {
    const who = m.from ? `<span class="tt-log-from">${esc(m.from)}</span>` : '';
    const time = m.time ? `<span class="tt-log-time">${esc(m.time)}</span>` : '';
    // 消息正文里可能还带 `*动作*`，复用 splitProse 的切法
    const segs = splitProse(m.text || '');
    const text = segs.map((seg) => {
      if (seg.kind === 'speech') return `<span class="tt-log-speech">${esc(seg.text)}</span>`;
      if (seg.kind === 'action') return `<span class="tt-log-action">${esc(seg.text)}</span>`;
      return `<span>${esc(seg.text)}</span>`;
    }).join('');
    return `<div class="tt-log-row">
      <div class="tt-log-head">${who}${time}</div>
      <div class="tt-log-text">${text}</div>
    </div>`;
  }).join('');
  const stamp = block.sessionTime
    ? `<div class="tt-meta"><span class="tt-meta-label">时间</span><span class="tt-meta-value">${esc(block.sessionTime)}</span></div>`
    : '';
  return `<section class="tt-log" data-section="chatlog">
    <div class="tt-section-title">${esc(block.title || '网聊')}</div>
    ${stamp}
    ${rows}
  </section>`;
}

/* ───────────────── 通用面板：自定义容器 / HTML 折叠块 / 代码块 ───────────────── */

/** 一行「标签：值」。标签可以为空。 */
function panelRow(row) {
  if (row.label) {
    return `<div class="tt-row"><span class="tt-row-label">${esc(row.label)}</span><span class="tt-row-value">${esc(row.value)}</span></div>`;
  }
  return `<div class="tt-row tt-row-plain"><span class="tt-row-value">${esc(row.value)}</span></div>`;
}

/**
 * 通用面板块。
 *
 * 三种来源共用一套排版，因为它们的共同点比差异更重要：
 *   · `custom` —— 角色卡自创容器（`<yugikoData>` / `<StatusBlocks>` …）
 *   · `html`   —— 卡里内嵌的 `<details>` 折叠面板
 *   · `code`   —— 卡里要求的 ```json 状态栏
 *
 * 设计原则：**任何一格都不能丢**。认不出语义就老老实实显示「标签 值」。
 */
function renderPanel(block) {
  const variant = block.variant || 'custom';
  const title = block.title || '';
  const head = title
    ? `<div class="tt-panel-head">
        ${block.color ? `<span class="tt-panel-swatch" style="--tt-swatch:${esc(rgbOf(block.color))}"></span>` : ''}
        <span class="tt-panel-title">${esc(title)}</span>
        ${block.name && variant === 'custom' ? `<span class="tt-panel-tag">${esc(block.name)}</span>` : ''}
      </div>`
    : '';

  const parts = [];
  if (head) parts.push(head);

  for (const field of block.fields || []) {
    parts.push(panelRow(field));
  }

  for (const section of block.sections || []) {
    const rows = section.rows || [];
    const body = rows.map((cells) => {
      if (!Array.isArray(cells)) return '';
      // 一个管道行 = 若干「标签 / 值」格；带标签的用两列，不带的直出
      const cellsHtml = cells.map((cell) => (cell.label
        ? `<span class="tt-cell"><span class="tt-cell-label">${esc(cell.label)}</span><span class="tt-cell-value">${esc(cell.value)}</span></span>`
        : `<span class="tt-cell"><span class="tt-cell-value">${esc(cell.value)}</span></span>`)).join('');
      return `<div class="tt-cells">${cellsHtml}</div>`;
    }).join('');
    if (!body) continue;
    const label = section.label
      ? `<div class="tt-panel-sub">${esc(section.label)}</div>`
      : '';
    parts.push(`${label}${body}`);
  }

  for (const row of block.rows || []) parts.push(panelRow(row));

  for (const line of block.lines || []) {
    parts.push(`<div class="tt-row tt-row-plain"><span class="tt-row-value">${esc(line)}</span></div>`);
  }

  if (parts.length === 0) return '';
  return `<section class="tt-panel" data-variant="${esc(variant)}" data-section="panel">
    ${parts.join('')}
  </section>`;
}

/** `190|60|70` → `rgb(190,60,70)`；认不出就返回空串（不写 style）。 */
function rgbOf(spec) {
  const m = String(spec ?? '').match(/(\d{1,3})\D+(\d{1,3})\D+(\d{1,3})/);
  if (!m) return '';
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => Math.max(0, Math.min(255, Number(x))));
  return `rgb(${r},${g},${b})`;
}


/* ───────────────── 规范语法：命名属性状态卡（主路径） ───────────────── */

/**
 * 一个属性渲染成什么，完全由「名字 + 是否数值」决定，不依赖位置。
 * 这是「不同模型输出不一样」也能稳定显示的关键。
 */
function renderCharField(field) {
  const { key, label, value } = field;
  const numeric = /^\d{1,3}(?:\.\d+)?$/.test(String(value).trim());

  // 好感 / 理性 / 体力 这类 0-100 数值 → 环形仪表
  if (numeric && Number(value) <= 100) {
    return `<span class="tt-field tt-field-num" data-key="${esc(key)}">${gauge(label, Number(value))}</span>`;
  }
  if (numeric) {
    return `<span class="tt-field tt-field-num" data-key="${esc(key)}">
      <span class="tt-num">${esc(value)}</span><span class="tt-num-label">${esc(label)}</span>
    </span>`;
  }

  const text = String(value);
  // 短词 → 彩色标签；长句 → 说明条
  if (text.length <= 14 && !/[，。！？；、]/.test(text)) {
    return `<span class="tt-field tt-field-tag" data-key="${esc(key)}">
      <span class="tt-tag-label">${esc(label)}</span><span class="tt-tag-value">${esc(text)}</span>
    </span>`;
  }
  return `<span class="tt-field tt-field-text" data-key="${esc(key)}">
    <span class="tt-text-label">${esc(label)}</span>${esc(text)}
  </span>`;
}

/** 新语法状态：每个角色一张卡。 */
function renderChars(block) {
  if (!block.chars || block.chars.length === 0) return '';
  const cards = block.chars.map((c) => {
    const fields = c.fields.map(renderCharField).join('');
    const inner = c.inner
      ? `<div class="tt-char-inner">${esc(c.inner)}</div>`
      : '';
    return `<div class="tt-char">
      <div class="tt-char-name">${esc(c.name || '状态')}</div>
      <div class="tt-char-body">${fields}</div>
      ${inner}
    </div>`;
  }).join('');
  return `<section class="tt-status" data-section="status">
    <div class="tt-section-title">状态</div>
    <div class="tt-status-grid">${cards}</div>
  </section>`;
}

/** 状态栏：每个角色一张卡，字段按语义上色。 */
function renderStatus(block) {
  if (block.rows.length === 0) return '';
  const cards = block.rows.map((row) => {
    const fields = row.fields.map((field, i) => {
      const info = classifyStatusField(field, i);
      if (info.kind === 'gauge') {
        // 前两个数字当成 好感/理性 之类的双数值
        const label = i === 0 ? '好感' : i === 1 ? '理性' : '';
        return `<span class="tt-field tt-field-num">${gauge(label, info.value)}</span>`;
      }
      if (info.kind === 'number') {
        return `<span class="tt-field tt-field-num"><span class="tt-num">${esc(field)}</span></span>`;
      }
      if (info.kind === 'media') {
        return `<span class="tt-field tt-field-media">${esc(field)}</span>`;
      }
      if (info.kind === 'tag') {
        return `<span class="tt-field tt-field-tag">${esc(field)}</span>`;
      }
      return `<span class="tt-field tt-field-text">${esc(field)}</span>`;
    }).join('');
    return `<div class="tt-char">
      <div class="tt-char-name">${esc(row.name || '状态')}</div>
      <div class="tt-char-body">${fields}</div>
    </div>`;
  }).join('');
  return `<section class="tt-status" data-section="status">
    <div class="tt-section-title">状态</div>
    <div class="tt-status-grid">${cards}</div>
  </section>`;
}

/** 社交平台帖。 */
function renderSocial(block) {
  if (block.accounts.length === 0) return '';
  const cards = block.accounts.map((a) => {
    const stats = a.stats ? `<span class="tt-social-stats">${esc(a.stats)}</span>` : '';
    const extra = a.extra?.length
      ? `<div class="tt-social-extra">${a.extra.map((x) => `<span>${esc(x)}</span>`).join('')}</div>`
      : '';
    const append = a.append ? `<div class="tt-social-append">${esc(a.append)}</div>` : '';
    const handle = a.handle ? `<span class="tt-post-handle">@${esc(a.handle)}</span>` : '';
    return `<article class="tt-post">
      <header class="tt-post-head">
        <span class="tt-post-name">${esc(a.name)}</span>
        ${handle}
        ${stats}
      </header>
      <p class="tt-post-text">${esc(a.text)}</p>
      ${append}${extra}
    </article>`;
  }).join('');
  return `<section class="tt-social" data-section="social">
    <div class="tt-section-title">${esc(block.label || '动态')}</div>
    ${cards}
  </section>`;
}

/** 微信聊天。 */
function renderWechat(block) {
  const time = block.time ? `<div class="tt-chat-time">${esc(block.time)}</div>` : '';
  const rows = block.messages.map((m) => `<div class="tt-bubble">
    <span class="tt-bubble-from">${esc(m.from)}</span>
    <span class="tt-bubble-text">${esc(m.text)}</span>
  </div>`).join('');
  return `<section class="tt-chat" data-section="chat">
    <div class="tt-section-title">消息${block.time ? ` · ${esc(block.time)}` : ''}</div>
    ${rows || time}
  </section>`;
}

/** 列表类分区（广告 / 直播 / 其他 feed）。 */
function renderList(block) {
  if (block.items.length === 0) return '';
  const titles = { adv: '推荐', bilibili: '直播' };
  const title = titles[block.variant] || block.variant;
  const items = block.items.map((x) => `<li>${esc(x)}</li>`).join('');
  return `<section class="tt-feed" data-variant="${esc(block.variant)}">
    <div class="tt-section-title">${esc(title)}</div>
    <ul class="tt-feed-list">${items}</ul>
  </section>`;
}

/**
 * 选项：可点击的按钮列表。
 *
 * 点击行为不在 HTML 里绑（事件由 clpient 层统一委托，见 bundle 的 installChoiceHandler），
 * 这里只把「要发送的文本」放进 data-tt-send，并标记为可点击。
 */
function renderChoices(block) {
  if (block.items.length === 0) return '';
  const items = block.items.map((x, i) => `<li class="tt-choice" data-tt-send="${esc(x)}" role="button" tabindex="0">
    <span class="tt-choice-index">${i + 1}</span>
    <span class="tt-choice-text">${esc(x)}</span>
  </li>`).join('');
  return `<section class="tt-choices" data-section="choices">
    <div class="tt-section-title">你的选择<small class="tt-choices-hint">点一下直接发送</small></div>
    <ol class="tt-choice-list">${items}</ol>
  </section>`;
}

/** 平台内容块（角色卡自定义的 <peachhub>）。 */
function renderPeachhub(block) {
  const hub = block.hub || {};
  const params = (hub.params || []).map((p) => `<span class="tt-hub-param">
      ${p.label ? `<span class="tt-hub-param-label">${esc(p.label)}</span>` : ''}
      <span class="tt-hub-param-value">${esc(p.value)}</span>
    </span>`).join('');
  const tags = (hub.tags || []).length
    ? `<div class="tt-hub-tags">${hub.tags.map((x) => `<span class="tt-hub-tag">${esc(x)}</span>`).join('')}</div>`
    : '';
  const comments = (hub.comments || []).length
    ? `<div class="tt-hub-comments">${hub.comments.map((x) => `<div class="tt-hub-comment">${esc(x)}</div>`).join('')}</div>`
    : '';
  const desc = hub.description ? `<p class="tt-hub-desc">${esc(hub.description)}</p>` : '';
  const title = hub.title ? `<div class="tt-hub-title">${esc(hub.title)}</div>` : '';
  if (!title && !desc && !params && !tags && !comments) return '';
  return `<section class="tt-hub" data-section="hub">
    <div class="tt-section-title">上传</div>
    <div class="tt-hub-card">
      ${title}${params ? `<div class="tt-hub-params">${params}</div>` : ''}${desc}${tags}${comments}
    </div>
  </section>`;
}

/** 元信息（时间 / 场景）。 */
function renderMeta(block) {
  return `<div class="tt-meta"><span class="tt-meta-label">${esc(block.label)}</span><span class="tt-meta-value">${esc(block.value)}</span></div>`;
}

/* ───────────────────────── 入口 ───────────────────────── */

/**
 * 把解析结果渲染为 HTML。
 * @param {{kind:string, blocks:Array, raw:string}} parsed
 * @param {{wrap?:boolean}} [opts]
 * @returns {string} HTML；不需要接管时返回 ''（调用方保留原生渲染）
 */
function renderMessage(parsed, opts = {}) {
  if (!parsed || parsed.kind !== 'structured') return '';
  const inner = parsed.blocks.map((b) => {
    switch (b.type) {
      case 'prose': return renderProse(b);
      case 'chatlog': return renderChatlog(b);
      case 'panel': return renderPanel(b);
      case 'chars': return renderChars(b);
      case 'status': return renderStatus(b);
      case 'social': return renderSocial(b);
      case 'wechat': return renderWechat(b);
      case 'list': return renderList(b);
      case 'choices': return renderChoices(b);
      case 'peachhub': return renderPeachhub(b);
      case 'meta': return renderMeta(b);
      default: return '';
    }
  }).join('');
  if (!inner.trim()) return '';
  if (opts.wrap === false) return inner;
  return `<div class="tt-root" data-dsh-tavern-render="1" data-tt-syntax="${esc(parsed.syntax || 'legacy')}">${inner}</div>`;
}

return { rgbOf, renderMessage };
})();
/* ---- /内联 render.js ---- */

      /* ===================== 内联：styles.js ==================== */
      /* ---- 内联 styles.js ---- */
const { STYLE_ID, SCOPE_ATTR, buildCSS } = (() => {
/**
 * 样式表。
 *
 * 设计约束：
 *   1. 全部用 CSS 变量定义颜色/字号/字体，主题切换只改变量。
 *   2. 颜色尽量走宿主主题变量（--dsw-alias-*），亮暗自动跟随；
 *      但语义色（对白/状态/选项）需要强调，所以自带一套并做暗色覆盖。
 *   3. 不写全局选择器（除了 body[data-dsh-tavern-render] 前缀），不影响宿主。
 */

const STYLE_ID = 'dsh-tavern-render/styles';
const SCOPE_ATTR = 'data-dsh-tavern-render';

function buildCSS() {
  return `
/* ═══════════════ 壁纸可读性：文字垫底层 ═══════════════
 *
 * 背景是用户自选的壁纸，亮部（窗光、吊灯、白墙）会让正文对比度掉到 2–3:1。
 * 实测（test/contrast.mjs）：壁纸最亮到 #e8ecf2 时，
 *   alpha 0.68 → 对白 4.20、神态 3.75（不达标）
 *   alpha 0.75 → 对白 5.31、神态 4.74（达标）
 * 所以取 0.75 为基准档。
 *
 * 0.75 会让壁纸只剩 25% 可见，直接铺一块纯色就是「黑框」。
 * 这里用三个手法把氛围找回来：
 *   1. 双色渐变：左上偏暖（呼应暖色吊灯）、右下偏冷（呼应冷色窗光）
 *   2. 4.5% 噪点纹理：去掉纯数字色的塑料感，质感像布
 *   3. 1px 内高光 + 外描边渐变：让容器有厚度，不是贴上去的色块
 *
 * 变量可被覆写：宿主或用户想更透/更实，只改 --tt-veil-alpha 即可。
 */
body:where([${SCOPE_ATTR}]) {
  --tt-veil-alpha: 0.75;
  --tt-veil-radius: 11px;
  --tt-veil-pad: 15px 19px;
  /* 噪点：fractalNoise，4.5% 不透明度，180px 平铺 */
  --tt-veil-noise: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3'/%3E%3C/filter%3E%3Crect width='180' height='180' filter='url(%23n)' opacity='0.045'/%3E%3C/svg%3E");
}

body:where([${SCOPE_ATTR}]) .tt-root {
  position: relative;
  border-radius: var(--tt-veil-radius);
  padding: var(--tt-veil-pad);
  /* 双色渐变 + 噪点叠加。alpha 由变量控制，默认 0.75 */
  background-image:
    var(--tt-veil-noise),
    linear-gradient(145deg,
      rgba(30, 24, 20, calc(var(--tt-veil-alpha) + 0.01)) 0%,
      rgba(14, 17, 28, var(--tt-veil-alpha)) 42%,
      rgba(10, 13, 23, calc(var(--tt-veil-alpha) + 0.03)) 100%);
  box-shadow:
    0 1px 3px rgba(0, 0, 0, 0.22),
    inset 0 1px 0 rgba(255, 255, 255, 0.055);
}

/* 顶边 1px 渐变描边：让容器的上沿「有光」，避免观感变成一块黑板 */
body:where([${SCOPE_ATTR}]) .tt-root::before {
  content: '';
  position: absolute;
  inset: -1px;
  border-radius: calc(var(--tt-veil-radius) + 1px);
  padding: 1px;
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.075) 0%, transparent 62%);
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  mask-composite: exclude;
  pointer-events: none;
}

/* 亮色主题：壁纸通常更亮，需要更实的浅色垫底。
 *
 * 关键教训：这里的垫底**必须跟着正文文字色走**。
 * 之前只改了 alpha 和垫底色，文字仍是深色主题的浅色 → 浅字压浅底，完全看不见。
 * 所以亮色分支把 --tt-narration / --tt-dialog / --tt-action 一起换掉。 */
body:where([${SCOPE_ATTR}]):not([data-ds-dark-theme]) {
  --tt-veil-alpha: 0.86;
  --tt-narration: #1c2430;
  --tt-narration-soft: #46536a;
  --tt-dialog: #8a5a12;
  --tt-action: #4a3a78;
  --tt-dim: #5c6a80;
}

body:where([${SCOPE_ATTR}]):not([data-ds-dark-theme]) .tt-root {
  background-image:
    var(--tt-veil-noise),
    linear-gradient(145deg,
      rgba(252, 250, 246, calc(var(--tt-veil-alpha) + 0.01)) 0%,
      rgba(247, 249, 253, var(--tt-veil-alpha)) 42%,
      rgba(240, 244, 250, calc(var(--tt-veil-alpha) + 0.03)) 100%);
  box-shadow:
    0 1px 3px rgba(15, 30, 60, 0.10),
    inset 0 1px 0 rgba(255, 255, 255, 0.55);
}

body:where([${SCOPE_ATTR}]):not([data-ds-dark-theme]) .tt-root::before {
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.85) 0%, transparent 62%);
}

/* ═══════════════ 主题变量 ═══════════════ */
body:where([${SCOPE_ATTR}]) {
  /* 全部正文共用宿主自己的正文字体。
   * 之前给对白单独配了 Georgia / Songti SC / Noto Serif CJK 的衬线栈，
   * 但 Windows 上那几个中文字体根本不存在，回退到系统宋体，小字号下发虚发丑。
   * 现在统一用 --dsh-font-family（宿主已经在 body 上设好），中文英文都跟界面一致。 */
  --tt-font-prose: var(--dsh-font-family, var(--dsw-font-family, inherit));

  /* 对白：楷体。本机实测存在（楷体 / KaiTi / STKaiti 三档兜底，
   * 前两个 Windows 自带，第三个是 macOS 名字，都取不到才退到 serif）。
   * 字号与旁白完全相同 —— 只换字体和颜色，不放大。 */
  --tt-font-dialog: "楷体", "KaiTi", "STKaiti", var(--dsh-font-family, serif);

  --tt-font-mono: var(--ds-font-family-code, ui-monospace, "Cascadia Code", Consolas, monospace);

  /* 对白不再放大 —— 字号和行高都与正文一致。 */
  --tt-prose-size: 15px;
  --tt-prose-line: 1.95;
  --tt-meta-size: 12px;
  --tt-title-size: 11.5px;

  --tt-narration: var(--dsw-alias-label-primary, #eef2f8);
  --tt-narration-soft: var(--dsw-alias-label-secondary, #b6c2d4);

  /* 对白：暖琥珀。不刺眼、夜间友好，和正文灰白有区分但不打架。
   * 数值依据（test/contrast-final.mjs）：0.75 垫底上
   *   纯白壁纸 4.55:1、亮壁纸 5.48:1，均过 4.5 门槛。 */
  --tt-dialog: #e0b878;
  --tt-dialog-bg: transparent;
  --tt-dialog-border: rgba(224, 184, 120, 0.42);

  /* 动作/神态：明确的淡紫，不用宿主的 secondary。
   * #cdbcf0 在纯白壁纸 4.85:1、亮壁纸 5.84:1（#c4b0e8 只有 4.32，擦边不过）。 */
  --tt-action: #cdbcf0;
  --tt-action-soft: transparent;

  --tt-surface: var(--dsw-alias-markdown-code-block, rgba(255, 255, 255, 0.045));
  --tt-surface-2: var(--dsw-alias-bg-layer-2, rgba(255, 255, 255, 0.03));
  --tt-border: var(--dsw-alias-border-l1, rgba(255, 255, 255, 0.12));
  --tt-radius: 12px;

  --tt-accent: #7fb2e8;
  --tt-warm: #e5b567;
  --tt-pink: #e88fa8;
  --tt-blue: #7fb2e8;
  --tt-violet: #c4b0e8;
  --tt-green: #8fd694;
  --tt-dim: var(--dsw-alias-label-tertiary, #8b95a5);
}

/* 亮色主题（宿主没有 dark 标记时） */
body:where([${SCOPE_ATTR}]):not([data-ds-dark-theme]) {
  /* 浅底上琥珀色会糊，换成同色系的深琥珀/赭石，观感一致且够对比度。 */
  --tt-dialog: #a9762a;
  --tt-dialog-bg: transparent;
  --tt-dialog-border: rgba(169, 118, 42, 0.38);
  --tt-action: var(--dsw-alias-label-secondary, rgba(15, 30, 60, 0.62));
  --tt-action-soft: transparent;
  --tt-surface: rgba(15, 30, 60, 0.035);
  --tt-surface-2: rgba(15, 30, 60, 0.02);
  --tt-border: rgba(15, 30, 60, 0.12);
  --tt-accent: #2a6db5;
  --tt-warm: #b47d1e;
  --tt-pink: #c04a67;
  --tt-blue: #2a6db5;
  --tt-violet: #6a4fa8;
  --tt-green: #2e7d32;
  --tt-dim: rgba(15, 30, 60, 0.52);
}

/* ═══════════════ 根容器 ═══════════════ */
.tt-root {
  display: flex;
  flex-direction: column;
  gap: 14px;
  font-family: var(--tt-font-prose);
  color: var(--tt-narration);
}

/* ═══════════════ 正文：旁白 / 对白 / 动作 ═══════════════ */
.tt-prose {
  font-size: var(--tt-prose-size);
  line-height: var(--tt-prose-line);
  letter-spacing: 0.012em;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.tt-narration {
  color: var(--tt-narration);
}

/* 对白：换楷体 + 暖琥珀色，字号与旁白完全一致（不放大）。
 * 左侧竖线保留，作为「这段是说的」的第二个提示；不铺底色块。 */
/* 对白：楷体 + 暖琥珀，靠字色与字体区分。
 * 早前用过 border-left 做「竖线提示」，但内联元素换行时
 * box-decoration-break: clone 会在**每一行**行首各画一条竖线，
 * 长对白里就变成一串竖线，反而更脏。改成纯字体+颜色。 */
.tt-speech {
  color: var(--tt-dialog);
  font-family: var(--tt-font-dialog);
  font-size: inherit;
  line-height: inherit;
  letter-spacing: 0.02em;
  background: var(--tt-dialog-bg);
  padding: 0 2px;
}

.tt-speech-inner { font-style: normal; }

/* 动作 / 神态：淡色斜体，不铺底色（主人指定「不要色块」）。 */
.tt-action {
  color: var(--tt-action);
  font-style: italic;
  font-size: inherit;
  background: var(--tt-action-soft);
  padding: 0 1px;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}

/* ═══════════════ 分区通用标题 ═══════════════ */
.tt-section-title {
  font-size: var(--tt-title-size);
  font-weight: 600;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--tt-dim);
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.tt-section-title::after {
  content: "";
  flex: 1;
  height: 1px;
  background: linear-gradient(90deg, var(--tt-border), transparent);
}

/* ═══════════════ 元信息 ═══════════════ */
.tt-meta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: var(--tt-meta-size);
  font-family: var(--tt-font-mono);
  color: var(--tt-dim);
  border: 1px dashed var(--tt-border);
  border-radius: 999px;
  padding: 3px 12px;
  align-self: flex-start;
}
.tt-meta-label {
  color: var(--tt-accent);
  opacity: 0.85;
  letter-spacing: 0.08em;
}

/* ═══════════════ 状态栏：可视化卡片 ═══════════════ */
.tt-status {
  border: 1px solid var(--tt-border);
  border-radius: var(--tt-radius);
  background: var(--tt-surface);
  padding: 12px 14px 14px;
}

.tt-status-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 10px;
  align-items: start;
}

.tt-char {
  border: 1px solid var(--tt-border);
  border-radius: 10px;
  background: var(--tt-surface-2);
  padding: 10px 11px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tt-char-name {
  font-family: inherit;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--tt-warm);
  padding-bottom: 6px;
  border-bottom: 1px solid var(--tt-border);
}

.tt-char-body {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: flex-start;
}

.tt-field { display: inline-flex; }

/* 数值字段：环 + 数字 */
.tt-field-num { align-items: center; }

.tt-gauge {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-family: var(--tt-font-mono);
  font-size: 13px;
  font-weight: 600;
  color: var(--tt-accent);
}
.tt-gauge-ring {
  --p: calc(var(--tt-gauge) * 1%);
  width: 17px;
  height: 17px;
  border-radius: 50%;
  background:
    conic-gradient(var(--tt-accent) var(--p), var(--tt-border) 0);
  mask: radial-gradient(farthest-side, transparent calc(100% - 3.5px), #000 calc(100% - 3.5px));
  -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 3.5px), #000 calc(100% - 3.5px));
  flex: none;
}
.tt-gauge-text { color: var(--tt-narration); }
.tt-gauge-label {
  font-family: var(--tt-font-prose);
  font-size: 10.5px;
  font-weight: 400;
  color: var(--tt-dim);
  letter-spacing: 0.05em;
}

.tt-num {
  font-family: var(--tt-font-mono);
  font-size: 13px;
  font-weight: 600;
  color: var(--tt-warm);
  background: var(--tt-surface);
  border: 1px solid var(--tt-border);
  border-radius: 999px;
  padding: 1px 9px;
}

/* 长描述字段：独占一行 */
.tt-field-text {
  flex: 1 1 100%;
  font-size: 12.5px;
  line-height: 1.62;
  color: var(--tt-narration);
  opacity: 0.88;
  background: var(--tt-surface);
  border-left: 2px solid var(--tt-border);
  border-radius: 0 6px 6px 0;
  padding: 4px 9px;
}

/* 短标签：名字 + 值 */
.tt-field-tag {
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--tt-blue);
  background: var(--tt-surface);
  border: 1px solid var(--tt-border);
  border-radius: 6px;
  padding: 2px 8px;
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
}
.tt-tag-label {
  font-size: 10px;
  color: var(--tt-dim);
  letter-spacing: 0.06em;
}
.tt-tag-value { color: var(--tt-blue); font-weight: 500; }

/* 数值标签（非 0-100 的数值） */
.tt-num-label {
  font-size: 10px;
  color: var(--tt-dim);
  margin-left: 4px;
  letter-spacing: 0.05em;
}

/* 长描述：带字段名 */
.tt-text-label {
  display: inline-block;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--tt-warm);
  margin-right: 7px;
  vertical-align: 1px;
  white-space: nowrap;
}

/* 心声：斜体引用块，与属性区分 */
.tt-char-inner {
  font-size: 12.5px;
  line-height: 1.68;
  font-style: italic;
  color: var(--tt-narration);
  opacity: 0.82;
  background: var(--tt-surface);
  border-left: 2px solid var(--tt-violet);
  border-radius: 0 6px 6px 0;
  padding: 5px 10px;
  margin-top: 2px;
}

/* 媒体文件名：等宽、弱化、小图钉 */
.tt-field-media {
  font-family: var(--tt-font-mono);
  font-size: 10.5px;
  color: var(--tt-dim);
  border: 1px dashed var(--tt-border);
  border-radius: 5px;
  padding: 1px 6px;
  opacity: 0.85;
}

/* ═══════════════ 社交动态 ═══════════════ */
.tt-social {
  border: 1px solid var(--tt-border);
  border-radius: var(--tt-radius);
  background: var(--tt-surface);
  padding: 12px 14px 14px;
}
.tt-post {
  border-left: 2px solid var(--tt-pink);
  border-radius: 0 8px 8px 0;
  background: var(--tt-surface-2);
  padding: 9px 12px;
  margin-top: 8px;
}
.tt-post-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 6px;
}
.tt-post-name {
  font-weight: 700;
  font-size: 13.5px;
  color: var(--tt-pink);
}
.tt-post-handle {
  font-family: var(--tt-font-mono);
  font-size: 11px;
  color: var(--tt-dim);
}
.tt-social-stats {
  font-family: var(--tt-font-mono);
  font-size: 10.5px;
  color: var(--tt-warm);
  margin-left: auto;
  border: 1px solid var(--tt-border);
  border-radius: 999px;
  padding: 0 8px;
}
.tt-post-text {
  font-size: 13.5px;
  line-height: 1.78;
  margin: 0;
  color: var(--tt-narration);
}
.tt-social-append {
  margin-top: 7px;
  font-size: 12px;
  line-height: 1.65;
  color: var(--tt-narration-soft);
  border-left: 2px dashed var(--tt-border);
  padding-left: 9px;
}
.tt-social-extra {
  display: flex;
  gap: 7px;
  margin-top: 7px;
  flex-wrap: wrap;
}
.tt-social-extra > span {
  font-family: var(--tt-font-mono);
  font-size: 10.5px;
  color: var(--tt-dim);
  border: 1px solid var(--tt-border);
  border-radius: 999px;
  padding: 0 8px;
}

/* ═══════════════ 聊天消息 ═══════════════ */
.tt-chat {
  border: 1px solid var(--tt-border);
  border-radius: var(--tt-radius);
  background: var(--tt-surface);
  padding: 12px 14px 14px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.tt-chat-time {
  font-family: var(--tt-font-mono);
  font-size: 10.5px;
  color: var(--tt-dim);
}
.tt-bubble {
  display: flex;
  align-items: baseline;
  gap: 9px;
  background: var(--tt-surface-2);
  border: 1px solid var(--tt-border);
  border-radius: 4px 12px 12px 12px;
  padding: 6px 11px;
}
.tt-bubble-from {
  flex: none;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--tt-blue);
  letter-spacing: 0.05em;
}
.tt-bubble-text {
  font-size: 13.5px;
  line-height: 1.7;
  color: var(--tt-narration);
  overflow-wrap: anywhere;
}

/* ═══════════════ 推荐 / 列表 ═══════════════ */
.tt-feed {
  border: 1px solid var(--tt-border);
  border-radius: var(--tt-radius);
  background: var(--tt-surface);
  padding: 12px 14px 14px;
}
.tt-feed-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.tt-feed-list > li {
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--tt-narration-soft);
  padding-left: 14px;
  position: relative;
}
.tt-feed-list > li::before {
  content: "";
  position: absolute;
  left: 2px;
  top: 0.72em;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--tt-warm);
  opacity: 0.7;
}
.tt-feed[data-variant="bilibili"] .tt-feed-list > li::before { background: var(--tt-pink); }

/* ═══════════════ 选项：可点击的卡片 ═══════════════ */
.tt-choices {
  border: 1px solid var(--tt-border);
  border-radius: var(--tt-radius);
  background: linear-gradient(160deg, var(--tt-surface), transparent);
  padding: 12px 14px 14px;
}
.tt-choices-hint {
  font-size: 10px;
  font-weight: 400;
  letter-spacing: 0.04em;
  color: var(--tt-dim);
  opacity: 0.75;
  text-transform: none;
  margin-left: 4px;
}
.tt-choice-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
  counter-reset: none;
}
.tt-choice {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  border: 1px solid var(--tt-border);
  border-radius: 9px;
  background: var(--tt-surface-2);
  padding: 8px 12px;
  transition: border-color 0.14s, background 0.14s, transform 0.14s, opacity 0.14s;
  cursor: pointer;
  user-select: none;
}
.tt-choice:hover {
  border-color: var(--tt-accent);
  background: var(--tt-dialog-bg);
  transform: translateX(2px);
}
.tt-choice:focus-visible {
  outline: 2px solid var(--tt-accent);
  outline-offset: 1px;
}
/* 发送中：整组变暗并禁止再点 */
.tt-choice-busy {
  opacity: 0.45;
  cursor: progress;
}
.tt-choice-sending {
  border-color: var(--tt-warm);
  opacity: 1;
}
/* 发送成功：勾一下，明确「已经替你发出去了」 */
.tt-choice-sent {
  border-color: var(--tt-warm);
  opacity: 1;
}
.tt-choice-sent .tt-choice-index::after {
  content: "✓";
  position: absolute;
  opacity: 0;
}
.tt-choice-sent .tt-choice-index {
  color: var(--tt-warm);
  border-color: var(--tt-warm);
}
/* 发送失败：短暂标红 */
.tt-choice-failed {
  border-color: #e0716f !important;
  background: rgba(224, 113, 111, 0.10) !important;
  opacity: 1 !important;
}
.tt-choice-index {
  flex: none;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-family: var(--tt-font-mono);
  font-size: 11px;
  font-weight: 700;
  color: var(--tt-accent);
  border: 1px solid var(--tt-accent);
  opacity: 0.9;
  margin-top: 1px;
}
.tt-choice-text {
  font-size: 13.5px;
  line-height: 1.72;
  color: var(--tt-narration);
  overflow-wrap: anywhere;
}

/* ═══════════════ 平台内容块（peachhub） ═══════════════ */
.tt-hub {
  border: 1px solid var(--tt-border);
  border-radius: var(--tt-radius);
  background: var(--tt-surface);
  padding: 12px 14px 14px;
}
.tt-hub-card {
  border-left: 2px solid var(--tt-pink);
  border-radius: 0 8px 8px 0;
  background: var(--tt-surface-2);
  padding: 10px 13px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tt-hub-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--tt-pink);
  letter-spacing: 0.02em;
}
.tt-hub-params {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}
.tt-hub-param {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  border: 1px solid var(--tt-border);
  border-radius: 999px;
  background: var(--tt-surface);
  padding: 1px 9px;
}
.tt-hub-param-label {
  font-size: 10px;
  color: var(--tt-dim);
  letter-spacing: 0.05em;
}
.tt-hub-param-value {
  font-family: var(--tt-font-mono);
  font-size: 12px;
  font-weight: 600;
  color: var(--tt-warm);
}
.tt-hub-desc {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.78;
  color: var(--tt-narration);
  white-space: pre-wrap;
}
.tt-hub-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.tt-hub-tag {
  font-size: 11px;
  color: var(--tt-blue);
  background: var(--tt-surface);
  border: 1px solid var(--tt-border);
  border-radius: 6px;
  padding: 1px 7px;
}
.tt-hub-comments {
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-top: 1px dashed var(--tt-border);
  padding-top: 7px;
}
.tt-hub-comment {
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--tt-narration-soft);
}

/* ═══════════════ 正文里 > 开头的引用行 ═══════════════ */
/* 网聊内容里「屏幕上的字 / 对方发来的话」常写成 > …（半角大于号 + 空格）。
 * 以前这个符号会原样显示在正文里；现在单独成段，左侧细线 + 稍弱色。 */
.tt-quote {
  display: block;
  margin: 3px 0;
  padding-left: 11px;
  border-left: 2px solid var(--tt-border);
  color: var(--tt-narration-soft);
}

/* ═══════════════ 网聊记录（> 名字：[时间]） ═══════════════ */
.tt-log {
  border: 1px solid var(--tt-border);
  border-radius: var(--tt-radius);
  background: var(--tt-surface);
  padding: 12px 14px 14px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.tt-log-row {
  border-left: 2px solid var(--tt-blue);
  border-radius: 0 8px 8px 0;
  background: var(--tt-surface-2);
  padding: 7px 11px;
}
.tt-log-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 4px;
}
.tt-log-from {
  font-size: 12px;
  font-weight: 700;
  color: var(--tt-blue);
  letter-spacing: 0.04em;
}
.tt-log-time {
  font-family: var(--tt-font-mono);
  font-size: 10.5px;
  color: var(--tt-dim);
}
.tt-log-text {
  font-size: 13.5px;
  line-height: 1.75;
  color: var(--tt-narration);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.tt-log-speech { color: var(--tt-dialog); }
.tt-log-action {
  font-style: italic;
  color: var(--tt-action);
}

/* ═══════════════ 通用面板（自定义容器 / HTML 折叠块 / 代码块） ═══════════════ */
/* 这一块是「不许丢内容」的落地面：角色卡自创的状态栏、内嵌 HTML 面板、
 * json 代码块状态栏都走这里。样式克制，重点是**一眼能读完**，不是好看。 */
.tt-panel {
  border: 1px solid var(--tt-border);
  border-radius: var(--tt-radius);
  background: var(--tt-surface);
  padding: 12px 14px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tt-panel-head {
  display: flex;
  align-items: center;
  gap: 9px;
  padding-bottom: 7px;
  margin-bottom: 2px;
  border-bottom: 1px solid var(--tt-border);
}
.tt-panel-swatch {
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--tt-swatch, var(--tt-accent));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--tt-swatch, var(--tt-accent)) 22%, transparent);
}
.tt-panel-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--tt-warm);
  letter-spacing: 0.03em;
}
.tt-panel-tag {
  margin-left: auto;
  font-family: var(--tt-font-mono);
  font-size: 10px;
  color: var(--tt-dim);
  border: 1px dashed var(--tt-border);
  border-radius: 999px;
  padding: 0 7px;
  opacity: 0.75;
}
.tt-panel-sub {
  margin-top: 4px;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--tt-dim);
}
.tt-row {
  display: flex;
  align-items: baseline;
  gap: 9px;
  font-size: 12.5px;
  line-height: 1.66;
  padding: 2px 0;
}
.tt-row + .tt-row { border-top: 1px dashed color-mix(in srgb, var(--tt-border) 55%, transparent); }
.tt-row-label {
  flex: none;
  min-width: 5.5em;
  max-width: 40%;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--tt-blue);
  letter-spacing: 0.04em;
}
.tt-row-value {
  flex: 1;
  color: var(--tt-narration);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.tt-row-plain .tt-row-value { color: var(--tt-narration-soft); }

/* 管道行：一格一格的「标签 值」 */
.tt-cells {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 3px 0;
}
.tt-cells + .tt-cells { border-top: 1px dashed color-mix(in srgb, var(--tt-border) 45%, transparent); }
.tt-cell {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  background: var(--tt-surface-2);
  border: 1px solid var(--tt-border);
  border-radius: 7px;
  padding: 2px 9px;
  max-width: 100%;
}
.tt-cell-label {
  flex: none;
  font-size: 10px;
  color: var(--tt-dim);
  letter-spacing: 0.06em;
}
.tt-cell-value {
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--tt-narration);
  overflow-wrap: anywhere;
}

/* ═══════════════ 窄屏 ═══════════════ */
@media (max-width: 560px) {
  body:where([${SCOPE_ATTR}]) {
    --tt-prose-size: 14.5px;
  }
  .tt-status-grid { grid-template-columns: 1fr; }
}

/* 尊重「减少动态效果」 */
@media (prefers-reduced-motion: reduce) {
  .tt-choice { transition: none; }
  .tt-choice:hover { transform: none; }
}
`;
}

return { STYLE_ID, SCOPE_ATTR, buildCSS };
})();
/* ---- /内联 styles.js ---- */

      /* ===================== 客户端逻辑 ===================== */

      const PLUGIN = 'dsh-tavern-render';
      const LOG = `[${PLUGIN}]`;

      /** 我们把排版结果挂进 _body 后，用它认领自己的节点。 */
      const ATTR_BODY = 'data-tt-body';
      /** 已经处理过的 body（幂等标记）。 */
      const ATTR_DONE = 'data-tt-done';
      /** 单条消息的语法来源，便于排查。 */
      const ATTR_SYNTAX = 'data-tt-syntax';
      /** 正在跟随流式正文增量重绘的标记。 */
      const ATTR_STREAM = 'data-tt-streaming';

      /** 默认配置。presets 是硬编码白名单，用户可在 profile 里覆盖。 */
      const DEFAULTS = Object.freeze({
        enabled: true,
        // 只在这个（些）预设里生效。不匹配 = 彻底不接管，从根上杜绝污染其他工作区。
        presets: ['tavern-play'],
        // 接管门槛：结构化正文至少要有一段对白或一个面板块，避免把一段散文重排。
        minSpeech: 1,
      });

      /* ─────────────────────────── 闸 1：预设白名单 ─────────────────────────── */

      /**
       * 从任意节点回溯到它所属的会话 id。
       * 证据：dsh-client-ui-conversation `data-conversation-session`（SLOT-RESEARCH §5.4）。
       * @param {Element|null} el
       * @returns {string|null}
       */
      function sessionIdOf(el) {
        if (!el || typeof el.closest !== 'function') return null;
        const host = el.closest('[data-conversation-session]');
        if (!host) return null;
        const id = host.getAttribute('data-conversation-session');
        return id || null;
      }

      /**
       * 读当前会话用的预设 id。
       *
       * 证据：dsh-client-ui-conversation:16156 `session.projections.faceOf('agentPreset').getSnapshot()`，
       * 类型是 string | undefined；且它出现在普通类（非 React）的构造函数里，说明不依赖 hook。
       *
       * ⚠️ 未在真机核对：返回值到底是预设的 `id`（'tavern-play'）还是 `name`（'酒馆·扮演'）。
       * 因此下面同时接受 id 与显示名——两种都对，宁可宽松也不能整个闸失效。
       * 真机验证命令见 README「排错」一节。
       *
       * @param {Element} el 该会话里的任意节点
       * @param {object} ctx 客户端根上下文
       * @returns {string|null}
       */
      function presetOf(el, ctx) {
        const sid = sessionIdOf(el);
        if (!sid) return null;
        const sessions = ctx && ctx.sessions;
        if (!sessions || typeof sessions.binding !== 'function') return null;
        let binding;
        try {
          binding = sessions.binding(sid);
        } catch {
          return null;
        }
        const session = binding && binding.session;
        const projections = session && session.projections;
        if (!projections || typeof projections.faceOf !== 'function') return null;
        try {
          const value = projections.faceOf('agentPreset').getSnapshot();
          return typeof value === 'string' ? value : null;
        } catch {
          return null;
        }
      }

      /**
       * 闸 1。不匹配就返回 false —— 调用方必须立刻收手，一个字节都不要改。
       * @param {Element} el
       * @param {object} cfg
       * @param {object} ctx
       * @returns {boolean}
       */
      function isTavernSession(el, cfg, ctx) {
        const allow = Array.isArray(cfg.presets) && cfg.presets.length > 0 ? cfg.presets : DEFAULTS.presets;
        const preset = presetOf(el, ctx);
        // 拿不到预设（无 sessions 服务、新建会话、读取异常）→ 一律当「不是酒馆会话」。
        // 这一条是整个插件安全性的基石：宁可什么都不做，也不能误伤。
        if (preset === null) return false;
        return allow.includes(preset);
      }

      /* ───────────────────── 闸 2 + 闸 3：找正文容器 ───────────────────── */

      /** CSS Module 类名形如 `xMeOpW_body`：只认后缀形式，不认具体哈希。 */
      const RE_BODY_CLASS = /(?:^|\s)[A-Za-z0-9_-]+_body(?:\s|$)/;
      const RE_ROOT_CLASS = /(?:^|\s)[A-Za-z0-9_-]+_root(?:\s|$)/;
      /** MarkdownText 根：`_markdown_rve47_5`（流式期间没有 data-text-interaction-source）。 */
      const RE_MARKDOWN_CLASS = /(?:^|\s)[A-Za-z0-9_-]*_markdown(?:_[A-Za-z0-9]+)*(?:\s|$)/;

      /**
       * 确认「正文 markdown 容器」确实是 AssistantMarkdown 的 `_body` 的直接子元素，
       * 且它的父链上认得出 `_root`。
       *
       * 层级（SLOT-RESEARCH §4.2，已核对）：
       *   div[data-chat-flow-kind="assistant-step"]
       *   └─ div[data-slot="conversation.chat.node"]   ← display:contents 的槽位锚点
       *      └─ div.<hash>_root
       *         └─ div.<hash>_body
       *            ├─ div.<hash>_markdown[data-text-interaction-source]   ← 正文
       *            └─ div[data-turn-process-inline] > div.<hash>_root     ← 思考行（要排除）
       *
       * @param {Element} src 候选正文 markdown 容器
       * @param {Element} flowItem assistant-step 的 flowItem
       * @returns {{body: Element, root: Element}|null}
       */
      function confirmBody(src, flowItem) {
        const body = src.parentElement;
        if (!body) return null;
        const cls = body.getAttribute('class') || '';
        if (!RE_BODY_CLASS.test(cls)) return null;

        const root = body.parentElement;
        if (!root) return null;
        const rootCls = root.getAttribute('class') || '';
        if (!RE_ROOT_CLASS.test(rootCls)) return null;

        // root 必须在 flowItem 之下，且与 flowItem 之间只隔着槽位锚点这一层。
        // 不满足就说明结构变了 —— 直接放弃，交给原生渲染。
        if (root === flowItem || !flowItem.contains(root)) return null;
        const between = root.parentElement;
        const plausible =
          between === flowItem ||
          (between !== null && between.hasAttribute('data-slot')) ||
          (between !== null && between.parentElement === flowItem);
        if (!plausible) return null;

        return { body, root };
      }

      /**
       * 在一个 assistant-step 的 flowItem 里找出唯一合法的正文容器。
       * 0 个或多个 → 返回 null（放弃）。
       * @param {Element} flowItem
       * @returns {{body: Element, root: Element}|null}
       */
      function findBodyIn(flowItem) {
        // 闸 2 补充：reasoning 分组不碰（取值域只有 "reasoning" | "response" | 缺失）。
        if (flowItem.getAttribute('data-chat-group-part') === 'reasoning') return null;

        // 已结束的正文：宿主挂 data-text-interaction-source。
        const all = flowItem.querySelectorAll('[data-text-interaction-source]');
        const hits = [];
        for (const node of all) {
          // 排除思考行（它也被挂了同一个属性）。
          if (node.closest('[data-turn-process-inline]') !== null) continue;
          hits.push(node);
        }
        if (hits.length > 1) return null;
        if (hits.length === 1) {
          const confirmed = confirmBody(hits[0], flowItem);
          if (!confirmed) return null;
          return { ...confirmed, streaming: confirmed.root.hasAttribute('data-streaming'), textHost: hits[0] };
        }

        // 流式正文：AssistantMarkdown 的根带 data-streaming，但 MarkdownText
        // 尚未挂 data-text-interaction-source。仍按同一套 _root / _body 结构确认，
        // 只接受 body 下唯一的 MarkdownText 直接子节点，绝不猜其他容器。
        const streamingRoots = [];
        for (const node of flowItem.querySelectorAll('[data-streaming]')) {
          if (node.closest('[data-turn-process-inline]') !== null) continue;
          if (!RE_ROOT_CLASS.test(node.getAttribute('class') || '')) continue;
          streamingRoots.push(node);
        }
        if (streamingRoots.length !== 1) return null;
        const root = streamingRoots[0];
        const body = Array.from(root.children || []).find(child => RE_BODY_CLASS.test(child.getAttribute('class') || ''));
        if (!body) return null;
        const markdownHosts = Array.from(body.children || []).filter(child => {
          if (child.hasAttribute('data-dsh-tavern-render')) return false;
          if (child.getAttribute('data-turn-process-inline') !== null) return false;
          return RE_MARKDOWN_CLASS.test(child.getAttribute('class') || '');
        });
        if (markdownHosts.length !== 1) return null;
        const confirmed = confirmBody(markdownHosts[0], flowItem);
        if (!confirmed) return null;
        return { ...confirmed, streaming: true, textHost: markdownHosts[0] };
      }

      /* ───────────────────────── 闸 4：严格解析 ───────────────────────── */

      /**
       * 只接受有明确标签指纹的消息。
       *
       * 'trs'     —— <scene>/<panel>/<char> 规范语法
       * 'legacy'  —— <mainbody>/<phone> 旧格式
       * 'rawhtml' —— 无外壳但直出 <details> HTML 面板 / 自定义状态容器 / 状态代码块（角色卡格式兼容）
       * 'loose'   —— ❌ 仍明确拒绝。只有带特殊格式指纹的消息才走 rawhtml；
       *             普通「有引号/星号」回复不会被当成酒馆排版接管。
       * @param {{kind:string, syntax:string}} parsed
       * @returns {boolean}
       */
      function isAcceptable(parsed) {
        if (!parsed || parsed.kind !== 'structured') return false;
        return parsed.syntax === 'trs' || parsed.syntax === 'legacy' || parsed.syntax === 'rawhtml';
      }

      /**
       * 接管门槛：结构化消息要有可看的东西。
       * 有面板块（状态/消息/动态/列表/选项）直接通过；只有正文时要求至少一段对白。
       *
       * ★ 新增的 `panel` / `chatlog` 必须算进来。
       *   由纪子的网聊开局整轮就是「网聊记录 + <yugikoData> 状态栏」，正文里一句对白都没有；
       *   漏了这两个类型，解析得再对也永远过不了门槛 —— 表现为「还是原来的裸样子」。
       * @param {object} parsed
       * @param {object} cfg
       * @returns {boolean}
       */
      /** 流式补全：给尚未闭合的已知容器补上结束标签，只用于临时解析，不写回正文。 */
      const STREAM_BALANCE_TAGS = new Set([
        'scene', 'prose', 'panel', 'mainbody', 'phone', 'details', 'summary',
        'yugikodata', 'statusdata', 'statusblocks', 'time_location_data', 'character_features_data',
        'main_character_status_data', 'choice_bar_data', 'updatestatvariable', 'analysis', 'stats', 'gametext', 'reply_format',
      ]);
      function balanceStreamingMarkup(raw) {
        let src = String(raw ?? '');
        // 最后一个标签还没流完（例如 `<det`）时先不把它当正文显示。
        src = src.replace(/<[A-Za-z/][^<>]*$/, '');
        const fences = parseFences(src).spans;
        const chars = src.split('');
        for (const span of fences) {
          for (let i = Math.max(0, span.start); i < Math.min(chars.length, span.end); i += 1) {
            if (chars[i] !== '\n') chars[i] = ' ';
          }
        }
        const masked = chars.join('');
        const stack = [];
        const re = /<(\/?)([A-Za-z][\w:-]*)(?:\s[^<>]*?)?(\/?)>/g;
        let match;
        while ((match = re.exec(masked)) !== null) {
          const closing = match[1] === '/';
          const name = match[2].toLowerCase();
          const selfClosed = match[3] === '/';
          if (!STREAM_BALANCE_TAGS.has(name) || selfClosed) continue;
          if (!closing) {
            stack.push(name);
            continue;
          }
          const at = stack.lastIndexOf(name);
          if (at >= 0) stack.splice(at);
        }
        if (stack.length === 0) return src;
        return src + stack.slice().reverse().map(name => '</' + name + '>').join('');
      }

      /** 流式期间无法判断最终格式时，先把可见文字按正文块显示；结束时再按闸 4 收敛。 */
      function streamingPlainParsed(raw) {
        const src = String(raw ?? '');
        const visible = src.replace(/<[A-Za-z/][^<>]*$/, '').replace(/\r\n?/g, '\n').trim();
        if (!visible.trim()) return null;
        const segs = refineSegments(splitProse(visible));
        if (segs.length === 0) return null;
        return { kind: 'structured', blocks: [{ type: 'prose', segments: segs, origin: 'stream' }], raw: src, syntax: 'plain' };
      }

      /** 临时流式解析：优先严格解析；未闭合的 rawhtml / legacy 先补结束标签；最后才退回可见纯正文。 */
      function parseStreamingMessage(raw) {
        const src = String(raw ?? '');
        let parsed = parseMessage(src);
        if (isAcceptable(parsed)) return parsed;
        const balanced = balanceStreamingMarkup(src);
        if (balanced !== src) {
          const alt = parseMessage(balanced);
          if (isAcceptable(alt)) return alt;
        }
        if (parsed.kind === 'structured' && parsed.blocks.length > 0) return parsed;
        const plain = streamingPlainParsed(src);
        return plain || parsed;
      }

      function passesThreshold(parsed, cfg, streaming = false) {
        const minSpeech = Number(cfg.minSpeech ?? DEFAULTS.minSpeech);
        if (streaming === true) {
          return parsed.blocks.some(block => block.type === 'prose'
            ? Array.isArray(block.segments) && block.segments.some(seg => typeof seg.text === 'string' && seg.text.trim() !== '')
            : true);
        }
        let speech = 0;
        for (const block of parsed.blocks) {
          if (block.type === 'prose') {
            for (const seg of block.segments) if (seg.kind === 'speech') speech += 1;
          } else if (block.type === 'chars' || block.type === 'status' || block.type === 'choices') {
            return true;
          } else if (block.type === 'social' && block.accounts.length > 0) {
            return true;
          } else if (block.type === 'wechat' && block.messages.length > 0) {
            return true;
          } else if (block.type === 'list' && block.items.length > 0) {
            return true;
          } else if (block.type === 'chatlog' && block.messages.length > 0) {
            return true;
          } else if (block.type === 'panel') {
            // 面板里有实际内容才通过：空壳（标题都没有、格子也空）不算
            const rows = (block.rows || []).length
              + (block.fields || []).length
              + (block.lines || []).length
              + (block.sections || []).reduce((n, s) => n + (s.rows || []).length, 0);
            if (rows > 0 || block.title) return true;
          }
        }
        return speech >= minSpeech;
      }

      /* ─────────────────────────── 挂 / 卸 ─────────────────────────── */

      /** 只显示我们的节点，其余原生子节点一律隐藏（不删除）。 */
      const HIDE_CSS = `
[${ATTR_BODY}="1"] > :not([data-dsh-tavern-render]) {
  display: none !important;
}
`;

      /** 每条已接管 body 的上一次渲染状态（文本、HTML、节点、是否仍在流式）。 */
      const renderStates = new WeakMap();

      /**
       * 把排版结果叠加到一条消息上。
       * 不写宿主的 innerHTML / textContent —— 只追加一个节点 + 打标记。
       * @param {{body: Element, root: Element}} found
       * @param {object} cfg
       * @param {object} ctx
       * @returns {'rendered'|'skipped'|'plain'}
       */
      function renderInto(found, cfg, ctx) {
        const { body } = found;
        if (!body || !body.isConnected) return 'skipped';

        // 闸 1：不是酒馆预设，立刻收手。
        if (!isTavernSession(body, cfg, ctx)) return 'skipped';

        const streaming = found.streaming === true;
        // 始终优先取宿主自己的 MarkdownText：body 里可能已有我们追加的排版节点，
        // 不能把渲染结果再当正文读一遍（流式结束切换时尤其重要）。
        const text = found.textHost ? (found.textHost.textContent || '') : (body.textContent || '');
        const previous = renderStates.get(body);
        if (previous && previous.text === text && previous.streaming === streaming && body.getAttribute(ATTR_DONE) === '1') return 'rendered';

        const parsed = streaming ? parseStreamingMessage(text) : parseMessage(text);
        const acceptable = isAcceptable(parsed);
        const optimistic = streaming && !acceptable && parsed.kind === 'structured';
        // 闸 4：结束时仍只接受 trs / legacy / rawhtml；流式期间可先乐观显示，结束后若仍不合格则还原原生。
        if (!acceptable && !optimistic) {
          if (previous && !streaming) { restoreBody(body); return 'restored'; }
          return 'plain';
        }
        if (!passesThreshold(parsed, cfg, streaming)) {
          if (previous && !streaming) { restoreBody(body); return 'restored'; }
          return 'plain';
        }

        const inner = renderMessage(parsed, { wrap: false });
        if (!inner) return 'plain';
        let painted = previous && previous.node && previous.node.isConnected && previous.node.parentElement === body ? previous.node : null;
        if (!painted) {
          const wrap = body.ownerDocument.createElement('div');
          wrap.innerHTML = renderMessage(parsed);
          painted = wrap.firstElementChild;
          if (!painted) return 'plain';
          body.appendChild(painted);
        } else if (previous.inner !== inner || previous.syntax !== parsed.syntax) {
          painted.innerHTML = inner;
        }
        painted.setAttribute(ATTR_SYNTAX, parsed.syntax || 'trs');
        body.setAttribute(ATTR_BODY, '1');
        body.setAttribute(ATTR_DONE, '1');
        body.setAttribute(ATTR_SYNTAX, parsed.syntax || 'trs');
        if (streaming) body.setAttribute(ATTR_STREAM, '1');
        else body.removeAttribute(ATTR_STREAM);
        renderStates.set(body, { text, inner, syntax: parsed.syntax || 'trs', streaming, node: painted });
        return 'rendered';
      }

      /**
       * 还原一条消息：删掉我们的节点，摘掉标记。
       * 宿主的子节点从头到尾没被碰过，所以还原后就是原样。
       * @param {Element} body
       */
      function restoreBody(body) {
        if (!body) return;
        for (const node of body.querySelectorAll(':scope > [data-dsh-tavern-render]')) {
          node.remove();
        }
        body.removeAttribute(ATTR_BODY);
        body.removeAttribute(ATTR_DONE);
        body.removeAttribute(ATTR_SYNTAX);
        body.removeAttribute(ATTR_STREAM);
        renderStates.delete(body);
      }

      /* ─────────────────────────── 选项点击发送 ─────────────────────────── */

      /**
       * 把点击翻译成一次真实的用户消息发送。
       *
       * 宿主入口（证据见 docs/SLOT-RESEARCH.md）：
       *   `send()` 在会话作用域的 BoundConversation 上，根服务只有 binding/imageUrl 等。
       *   官方报错文案直接写明了正确取法：
       *     "conversation.send requires a session scope — address one via ctx.sessions.scope(id).conversation"
       *   所以走 `ctx.sessions.scope(sessionId).get('conversation').send(text)`。
       *
       * 安全边界：
       *   · 仍然只在酒馆预设会话里生效（先过闸 1）；
       *   · 任何异常都只 catch 打日志，绝不影响渲染主流程；
       *   · 发送中/完成后给视觉反馈，避免重复点。
       *
       * @param {Element} el 被点的 .tt-choice
       * @param {object} cfg
       * @param {object} ctx
       * @returns {Promise<boolean>} 是否真的发出了
       */
      async function sendChoice(el, cfg, ctx) {
        const text = el.getAttribute('data-tt-send');
        if (!text) return false;
        // 闸 1：不是酒馆预设，不接管交互
        if (!isTavernSession(el, cfg, ctx)) return false;

        const sessionId = sessionIdOf(el);
        if (!sessionId) return false;

        const sessions = ctx && ctx.sessions;
        if (!sessions || typeof sessions.scope !== 'function') {
          console.warn(`${LOG} 无法发送选项：ctx.sessions.scope 不可用`);
          return false;
        }

        let conversation;
        try {
          const scope = sessions.scope(sessionId);
          conversation = scope && typeof scope.get === 'function' ? scope.get('conversation') : undefined;
        } catch (err) {
          console.warn(`${LOG} 取会话作用域失败：`, err);
          return false;
        }
        if (!conversation || typeof conversation.send !== 'function') {
          console.warn(`${LOG} 无法发送选项：会话作用域里没有 conversation.send`);
          return false;
        }

        // 视觉反馈：先锁定，避免连点发两条
        const section = el.closest('.tt-choices');
        const all = section ? Array.from(section.querySelectorAll('.tt-choice')) : [el];
        for (const node of all) {
          node.setAttribute('aria-disabled', 'true');
          node.classList.add('tt-choice-busy');
        }
        el.classList.add('tt-choice-sending');

        try {
          await conversation.send(text);
          el.classList.remove('tt-choice-sending');
          el.classList.add('tt-choice-sent');
          return true;
        } catch (err) {
          console.warn(`${LOG} 发送选项失败：`, err);
          for (const node of all) {
            node.removeAttribute('aria-disabled');
            node.classList.remove('tt-choice-busy');
          }
          el.classList.remove('tt-choice-sending');
          el.classList.add('tt-choice-failed');
          window.setTimeout(() => el.classList.remove('tt-choice-failed'), 1600);
          return false;
        }
      }

      /**
       * 在 document 上挂一个委托监听（只装一次），处理 .tt-choice 的点击/回车。
       * 用委托而不是给每个节点绑事件：我们的排版节点会被反复重建，委托不会漏。
       */
      function installChoiceHandler(cfg, ctx) {
        const onClick = (event) => {
          const target = event.target;
          if (!target || typeof target.closest !== 'function') return;
          const choice = target.closest('.tt-choice[data-tt-send]');
          if (!choice) return;
          if (__tvnFeatures.render !== true) return;
          // 已经发过/正在发，忽略
          if (choice.classList.contains('tt-choice-sent')
            || choice.classList.contains('tt-choice-sending')
            || choice.getAttribute('aria-disabled') === 'true') return;
          event.preventDefault();
          event.stopPropagation();
          void sendChoice(choice, cfg, ctx);
        };

        const onKey = (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          const target = event.target;
          if (!target || typeof target.closest !== 'function') return;
          if (!target.closest('.tt-choice[data-tt-send]')) return;
          event.preventDefault();
          onClick(event);
        };

        document.addEventListener('click', onClick, true);
        document.addEventListener('keydown', onKey, true);
        return () => {
          document.removeEventListener('click', onClick, true);
          document.removeEventListener('keydown', onKey, true);
        };
      }

      /* ─────────────────────────── apply ─────────────────────────── */

      function apply(ctx, config) {
        const cfg = { ...DEFAULTS, ...(config || {}) };
        const doc = document;

        // 样式：只注入一次。选择器全部以 .tt-* / [data-tt-body] 为根，不外溢。
        let styleEl = doc.getElementById(STYLE_ID);
        if (styleEl === null) {
          styleEl = doc.createElement('style');
          styleEl.id = STYLE_ID;
          styleEl.dataset.plugin = PLUGIN;
          styleEl.textContent = buildCSS() + HIDE_CSS;
          doc.head.appendChild(styleEl);
        }

        let disposed = false;
        let timer = 0;
        /** 见过并可能被我们处理过的 body，用于卸载时还原。 */
        const touched = new Set();
        /** 作用域属性只在「确实渲染了东西」时才挂到 body 上。 */
        let scoped = false;

        const ensureScope = () => {
          if (scoped) return;
          doc.body.setAttribute(SCOPE_ATTR, '');
          scoped = true;
        };

        const releaseScope = () => {
          if (!scoped) return;
          doc.body.removeAttribute(SCOPE_ATTR);
          scoped = false;
        };

        const scan = () => {
          if (disposed) return;
          if (__tvnFeatures.render !== true) {
            for (const body of touched) { try { restoreBody(body); } catch { /* feature off */ } }
            touched.clear();
            releaseScope();
            return;
          }

          // 只扫会话内容容器，不扫整个 body。
          const hosts = doc.querySelectorAll('[data-conversation-session]');
          for (const host of hosts) {
            const flowItems = host.querySelectorAll('[data-chat-flow-kind="assistant-step"]');
            for (const flowItem of flowItems) {
              const found = findBodyIn(flowItem);
              if (!found) continue;

              touched.add(found.body);

              if (!cfg.enabled) {
                restoreBody(found.body);
                continue;
              }
              try {
                const outcome = renderInto(found, cfg, ctx);
                if (outcome === 'rendered') ensureScope();
              } catch (err) {
                // 单条消息出错只影响这一条：把残留摘干净，保留原生显示。
                console.warn(`${LOG} 渲染失败，保留原生显示：`, err);
                try { restoreBody(found.body); } catch { /* 已卸载 */ }
              }
            }
          }

          // 关掉开关后，把之前渲染过的也还原。
          if (!cfg.enabled) {
            for (const body of touched) restoreBody(body);
            touched.clear();
            releaseScope();
          }
        };

        const schedule = () => {
          if (disposed || timer) return;
          timer = window.setTimeout(() => {
            timer = 0;
            scan();
          }, 120);
        };

        /**
         * 只观察会话内容区。且忽略「我们自己追加节点」引起的变动（否则会自激）。
         */
        const observer = new MutationObserver((records) => {
          for (const record of records) {
            const target = record.target;
            if (target && target.nodeType === 1 && target.closest
              && target.closest('[data-dsh-tavern-render]') !== null) {
              continue;
            }
            schedule();
            return;
          }
        });

        const observeHosts = () => {
          for (const host of doc.querySelectorAll('[data-conversation-session]')) {
            observer.observe(host, {
              childList: true,
              subtree: true,
              characterData: true,
              attributes: true,
              attributeFilter: ['data-streaming', 'data-text-interaction-source'],
            });
          }
        };
        observeHosts();
        schedule();

        // 选项点击 → 真实发送。只装一次；卸载时摘掉。
        let removeChoiceHandler = null;
        try {
          removeChoiceHandler = installChoiceHandler(cfg, ctx);
        } catch (err) {
          console.warn(`${LOG} 选项点击功能安装失败（不影响排版）：`, err);
        }

        // 会话是动态挂载的：会话容器本身出现时补一次观察。
        const hostWatch = new MutationObserver(() => {
          observeHosts();
          schedule();
        });
        hostWatch.observe(doc.body, { childList: true, subtree: true });

        ctx.effect(() => () => {
          disposed = true;
          observer.disconnect();
          hostWatch.disconnect();
          if (timer) window.clearTimeout(timer);
          if (removeChoiceHandler) {
            try { removeChoiceHandler(); } catch { /* 已卸载 */ }
            removeChoiceHandler = null;
          }
          for (const body of touched) {
            try { restoreBody(body); } catch { /* 已卸载 */ }
          }
          touched.clear();
          releaseScope();
          // 样式元素留着也无害，但卸载就干净点：只有本插件创建的那一个才删。
          const el = doc.getElementById(STYLE_ID);
          if (el && el.dataset && el.dataset.plugin === PLUGIN) el.remove();
        }, `${PLUGIN}: observer + styles`);

        __tvnHooks.renderScan = scan;
        return { scan };
      }

      return {
        // 只要 sessions：闸 1 靠它读 agentPreset。
        // 不 inject 'slots' —— 本插件不注册任何槽位，少一个依赖就少一处可能挡启动的地方。
        inject: ['sessions'],
        apply,
        // 供测试与调试
        __test: {
          parseMessage,
          renderMessage,
          buildCSS,
          findBodyIn,
          confirmBody,
          isAcceptable,
          passesThreshold,
          balanceStreamingMarkup,
          parseStreamingMessage,
          isTavernSession,
          presetOf,
          sessionIdOf,
          renderInto,
          restoreBody,
          DEFAULTS,
        },
      };
    })(require);
      const __sceneModule = (function(require) {
      const PLUGIN = 'dsh-tavern-scene'
      const LOG = `[${PLUGIN}]`

      /** 挂了背景层的那个聊天列（唯一会被改底色的元素）。 */
      const ATTR_HOST = 'data-ts-host'
      /** 我们铺的那一层，认领自己的节点用。 */
      const ATTR_ROOT = 'data-ts-root'
      /** 路由前缀，必须与 index.js 的 ROUTE 一致。 */
      const ROUTE = '/dsh-tavern-scene'

      /** 卡目录名：`<名字>-<6位小写十六进制>`。 */
      const CARD_DIR_RE = /(^|\/)([^\/\u0000-\u001f]+-[0-9a-f]{6})(?:\/|$)/

      /**
       * 新酒馆 App 的卡资源路径：`.../data/resources/cards/<卡名>.json`。
       *
       * 2026-11-19 之后新建的卡走这套布局，卡名不再带 `-6hex`，目录也不再叫
       * `tavern/cards`。老正则一条都匹配不上 —— 这是「插件启用中却毫无效果」
       * 的第三个独立原因。卡名允许中文/空格/标点，但不允许路径分隔符。
       */
      const CARD_RESOURCE_RE = /\/resources\/cards\/([^\/\u0000-\u001f]+?)\.json$/i

      /** 老布局的图路径：`.../originals/cards/<卡名>.png`。 */
      const CARD_ORIGINAL_RE = /(?:^|\/)originals\/cards\/([^\/\u0000-\u001f]+?)\.(?:png|jpe?g|webp|avif|gif)$/i

      /** 认卡的默认预设白名单；patch 里 config.presets 会覆盖它。 */
      const DEFAULT_PRESETS = ['tavern-play', '酒馆·扮演']

      /** 立绘至少要这么宽才放得下（与 CSS 的断点一致，低于它就整个不挂）。 */
      const FIGURE_MIN_WIDTH = 1024

      /**
       * 原图窄于这个像素宽就**只做氛围底、不画立绘**。
       *
       * 为什么按「原图像素」而不是「显示宽度」判断：`_repro/thumbs/` 里有一批
       * 120×180 的缩略图。把它按 1:1 放进清晰层只有 120px 宽，比遮罩的羽化带
       * 还窄，等于一团糊斑。这种图拿来当刻意模糊的氛围底是合适的（颜色、明暗
       * 都在），但画「立绘」只会更丑。硬约束是「清晰层永不放大」，所以这里
       * 不是放宽，而是承认它不够格。
       */
      const FIGURE_MIN_PIXELS = 360

      /**
       * 允许的最大放大倍数（2026-11-15 用户拍板 1.35）。
       *
       * 背景：用户先要「绝对不糊」，后来又要求「图片大一点」。这两条在
       * 512 宽的源图上不可兼得 —— 满打满算 1:1 只有 341px（DPR 1.5）。
       * 用户在看到实测数字后选择了「允许 1.35x 放大」，即：
       * 512 卡从 341px 提到 460px，物理像素用掉 1.35 倍，近看会略软。
       *
       * 这是**用户知情后的显式选择**，不是偷偷放宽。
       * `test/sharp.test.mjs` 里那条「不许超过原图像素」的红线随之改成
       * 「不许超过原图像素 × MAX_UPSCALE」，仍然是会红的守门测试。
       */
      const MAX_UPSCALE = 1.35

      /**
       * 清晰层的显示宽度。
       *
       * 约束（取三者最小）：
       *   1. 原图宽 / DPR × MAX_UPSCALE —— 像素上限（1.35 倍是用户批准的上限）；
       *   2. 列宽 × 0.62 —— 别把正文挤没（原来是 0.5，2026-11-15 放宽）；
       *   3. 至少 120px —— 再小就没有「立绘」的意义了。
       *
       * @param {number} naturalWidth 原图像素宽
       * @param {number} dpr 设备像素比
       * @param {number} columnWidth 列宽（CSS px）
       * @returns {number} 清晰层的显示宽度（CSS px）
       */
      function sharpWidth(naturalWidth, dpr, columnWidth) {
        const physical = Number.isFinite(naturalWidth) && naturalWidth > 0 ? naturalWidth : 0
        const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1
        const byPixels = physical * MAX_UPSCALE / ratio
        // 列宽上限 62%：原来是 50%，在 994 宽的中栏上相当于多给 119px。
        const byColumn = Number.isFinite(columnWidth) && columnWidth > 0 ? columnWidth * 0.62 : byPixels
        // 必须**向下**取整：向上舍入会让物理像素多用一个，正好越过上限。
        const width = Math.floor(Math.min(byPixels, byColumn))
        return Math.max(120, width)
      }

      // ═══════════════════════════════════════════════════════════════════════
      // 一、从工具调用里认出卡目录（纯函数，test/card.test.mjs 直接测）
      // ═══════════════════════════════════════════════════════════════════════

      /**
       * 从 read 工具的 file_path 里抠出卡标识。
       *
       * 支持三种真实布局（都在本机出现过）：
       *   ① `.../tavern/cards/<卡名>-<6hex>/card.md`   老 parse-card.cjs 布局
       *   ② `.../data/resources/cards/<卡名>.json`     新酒馆 App 卡资源
       *   ③ `.../data/originals/cards/<卡名>.png`      新酒馆 App 原图
       *
       * 返回值直接当路由键用（Host 两种形态都认）。
       *
       * @param {string} filePath
       * @returns {string | null}
       */
      function cardIdFromPath(filePath) {
        if (typeof filePath !== 'string' || filePath === '') return null
        // 先统一斜杠，省得为两种分隔符各写一套正则
        const normalized = filePath.replace(/\\/g, '/')

        // ① 老布局：路径里出现 tavern/cards/<卡名>-<6hex>
        const anchor = /\/tavern\/cards\//i.exec(normalized)
        if (anchor !== null) {
          const after = normalized.slice(anchor.index + anchor[0].length)
          const match = CARD_DIR_RE.exec(after)
          if (match !== null) return match[2]
        }

        // ② 新布局的卡资源
        const resource = CARD_RESOURCE_RE.exec(normalized)
        if (resource !== null) return resource[1]

        // ③ 新布局的原图
        const original = CARD_ORIGINAL_RE.exec(normalized)
        if (original !== null) return original[1]

        return null
      }

      /**
       * 从一条事件的原始 arguments 里取 file_path。
       *
       * arguments 是模型产出的原样 JSON 字符串（未解析），必须自己 parse，
       * 并且容忍解析失败 —— 模型偶尔会产出不合法 JSON。
       *
       * @param {unknown} raw
       * @returns {string | null}
       */
      function filePathFromArguments(raw) {
        if (typeof raw !== 'string' || raw === '') return null
        let args
        try {
          args = JSON.parse(raw)
        } catch {
          return null
        }
        const value = args?.file_path
        return typeof value === 'string' && value !== '' ? value : null
      }

      /**
       * 扫一批会话窗口条目，取「最后一条读卡」的卡目录。
       *
       * 语义：越靠后的事件越优先，所以按 seq 顺序喂就自然是「最新的那一刀」。
       * 只认 `type === 'event'`（transient 是流式片段，不含工具调用）。
       *
       * @param {readonly any[]} entries
       * @returns {string | null}
       */
      function pickCardFromEntries(entries) {
        if (!Array.isArray(entries)) return null
        for (let i = entries.length - 1; i >= 0; i--) {
          const entry = entries[i]
          if (entry === null || typeof entry !== 'object') continue
          if (entry.type !== 'event') continue
          const event = entry.event
          if (event === null || typeof event !== 'object') continue
          if (event.type !== 'tool/call') continue
          if (event.data?.name !== 'read') continue
          const path = filePathFromArguments(event.data?.arguments)
          if (path === null) continue
          const id = cardIdFromPath(path)
          if (id !== null) return id
        }
        return null
      }

      // ═══════════════════════════════════════════════════════════════════════
      // 二、样式
      //
      // 全部选择器都带 `ts-` 前缀或 `[data-ts-*]` 属性 —— 只认领我们自己造出来的
      // 节点，从不改写宿主的任何元素。唯一「碰宿主」的一条是 `[data-ts-host]`
      // 的底色透明，而那个属性也是我们自己打上去的，且只打在一个元素上。
      // ═══════════════════════════════════════════════════════════════════════

      const CSS = `
        /* ── 只把「挂了背景的那一列」底色拆掉 ─────────────────────────────
           不清这层，任何背景都会被 var(--dsw-alias-bg-base) 盖住。用属性
           而不是全局选择器，是为了让同时打开的别的会话一个像素都不变。

           isolation: isolate 是**必须的**，不是可选优化（2026-11-15 真机事故）：
           见下方 .ts-stage 的注释。有了它，这一列自成层叠上下文，
           z-index:-1 的背景层才会被封在这一列里、压在正文下面，
           而不是跑到更外层去、被宿主背景整个盖掉。 */
        [${ATTR_HOST}] {
          background-color: transparent !important;
          isolation: isolate;
        }

        /* 背景层绝对定位铺满那一列。

           ⚠️ z-index 必须是 **-1**，不能是 0（2026-11-15 真机事故，用户截图确认）：
           宿主的正文 rollBody / viewArea 都是 position:static、z-index:auto
           的**普通流**元素。在同一个层叠上下文里，z-index:0/auto 的定位元素属于
           层叠层 6，而普通流内容属于层叠层 4 —— **定位元素一律画在正文之上**。
           表现就是整列被那层模糊底铺满、正文一个字都看不见。
           压到 -1 后它落进层叠层 3（负 z-index），正文才回到它上面。
           这一条没有测试盯着过，所以真的漏到了真机上。 */
        [${ATTR_HOST}] > .ts-stage {
          position: absolute;
          inset: 0;
          z-index: -1;
          overflow: hidden;
          pointer-events: none;
          contain: strict;
        }

        /* ── 氛围底：铺满整列，**刻意**重度模糊。它不承担清晰度。 ─────────
              
              为什么必须亮一些：角色卡是完整矩形插画（有窗、有家具、有人物），
              压太暗就只剩一片黑，看不出「这是哪儿」，场景感反而没了。
              实测平均亮度 58–197 的卡，brightness .55 是「看得出地方、
              但不会和前景清晰层抢注意力」的分界。
              
              scale(1.22) 是为了盖住 blur 在四边的渗色带（bleed）。 */
        .ts-stage > .ts-veil {
          position: absolute;
          inset: -8%;
          background-position: center center;
          background-size: cover;
          background-repeat: no-repeat;
          /* brightness 由 JS 按这张卡的平均亮度归一后写进 --ts-veil-b。
             本机 16 张卡平均亮度 58–197 差三倍多，写死常数必然顾此失彼。 */
          filter: blur(56px) saturate(1.2) contrast(.9) brightness(var(--ts-veil-b, .55));
          transform: scale(1.22);
          transform-origin: center;
          opacity: 0;
          will-change: opacity;
          transition: opacity 620ms cubic-bezier(.22,.78,.2,1);
        }

        /* 两层压暗：
           ① 横向渐变 —— 正文一侧压暗保可读，右侧几乎不动让清晰层透气
           ② 径向暗晕 —— 压在清晰层左上，让模糊版在化开区里先暗下去，
              清晰层成为画面里唯一的「实物」。多人卡的重影主要靠这层消掉。 */
        .ts-stage > .ts-veil::after {
          content: '';
          position: absolute;
          inset: 0;
          background:
            radial-gradient(ellipse 46% 62% at 80% 68%,
              rgba(0, 0, 0, 0.38) 0%, rgba(0, 0, 0, 0) 72%),
            linear-gradient(
              to right,
              rgba(0, 0, 0, 0.52) 0%,
              rgba(0, 0, 0, 0.26) 50%,
              rgba(0, 0, 0, 0.04) 100%
            );
        }

        /* ── 立绘：原分辨率 contain，贴右侧，底部对齐 ─────────────────────
              角色卡图是**矩形插画**，不是抠好的立绘。
              遮罩方向必须有讲究：图贴在**右边**，所以朝内（左）的那边要化开、
              贴边（右）的那边保持实。写法就是 to right, transparent → #000：
              左边透明、右边实。
              ⚠️ 这里踩过：最初写成 to right, #000 → transparent（左实右虚），
              结果在屏幕中间留了一道竖直硬切口，右边反而虚着浮空。
              方向写反的结果比不写更丑。
              ⚠️ 还有一条硬约束：**本段位于 CSS 模板字符串内部，注释里绝不能出现
              反引号**，否则整个 CSS 字符串会提前闭合，bundle 直接语法错误。
              真踩过：node --check 报 Unexpected identifier。要引用代码用普通引号。 */

        /* ── 清晰层：原分辨率，尺寸由 JS 算好写进 --ts-sharp-w / -h ────────
              
              **这是「绝对不糊」落地的位置。** 宽高永远 ≤ 原图像素 / DPR，
              所以一个源像素最多对应一个物理像素，绝不靠放大填满。

              ⚠️ 遮罩为什么拆成「两层嵌套」而不是一层挂三个 gradient：
              一层挂多个 mask-image 需要 mask-composite 合成，而
              webkit 版（source-in）与标准版（intersect）在多层场景下
              行为不一致，真机上表现为**遮罩整个失效、露出硬直角矩边**
              （已实际发生）。拆成两层、每层只挂一个 gradient，
              不涉及任何合成，行为确定。

              ⚠️ 本段位于 CSS 模板字符串内部：注释里**不能出现反引号**，
              否则整个字符串提前闭合、bundle 直接语法错误（踩过两次）。 */

        .ts-stage > .ts-figure-mask-h {
          position: absolute;
          right: 0;
          bottom: 0;
          width: var(--ts-sharp-w, 240px);
          height: var(--ts-sharp-h, 360px);
          opacity: 0;
          will-change: opacity;
          transform: translateY(14px);
          transition: opacity 620ms cubic-bezier(.22,.78,.2,1),
                      transform 620ms cubic-bezier(.22,.78,.2,1);
          /* 第一层：左缘（朝正文那侧）化开，右缘贴死栏边不虚。

             ⚠️ 参数在 2026-11-15 收窄过一次，原因是用户说「图太小」。
             实测：旧参数（transparent 0% → .25@14% → .72@32% → #000@48%）
             让「不透明度 ≥0.85」的区域只占 39%..100%，也就是盒子里
             **有四成宽度是被遮罩吃掉的**：341px 的盒子只剩约 206px 清晰。
             收窄后 21%..100%，清晰区域从 206px 回到约 270px，
             等于把图「放大」了 1.3 倍，却一个像素都没插值 —— 不糊。
             这比偷偷放大图片更划算，也是先做这一步、再谈放大倍数的原因。 */
          -webkit-mask-image: linear-gradient(
            to right,
            transparent 0%,
            rgba(0, 0, 0, 0.55) 10%,
            #000 26%,
            #000 100%
          );
          mask-image: linear-gradient(
            to right,
            transparent 0%,
            rgba(0, 0, 0, 0.55) 10%,
            #000 26%,
            #000 100%
          );
        }

        .ts-stage > .ts-figure-mask-h > .ts-figure {
          display: block;
          width: 100%;
          height: 100%;
          /* 第二层：上缘化开、下缘收。

             同样在 2026-11-15 收窄：原来上缘要到 32% 才完全不透明、
             下缘 86% 就开始收，垂直方向只有 61% 是清晰的（310px / 511px）。
             现在 22% 就到 #000、90% 才收，清晰高度回到约 382px。
             上缘仍保留一段明显过渡（0% → 22%），否则会在列中间划一道横线 ——
             那个坑踩过，别为了「大」把它收没。 */
          -webkit-mask-image: linear-gradient(
            to bottom,
            transparent 0%,
            rgba(0, 0, 0, 0.6) 8%,
            #000 22%,
            #000 90%,
            transparent 100%
          );
          mask-image: linear-gradient(
            to bottom,
            transparent 0%,
            rgba(0, 0, 0, 0.6) 8%,
            #000 22%,
            #000 90%,
            transparent 100%
          );
        }

        /* 图真的加载成功后才淡入。
           **不透明度必须是 1**：半透明会让底下同一张图的模糊版透上来，
           那就是重影。窄屏要退让就缩尺寸/整个不挂，不要靠半透明。 */
        .ts-stage[data-ts-ready='1'] > .ts-veil { opacity: 1; }
        .ts-stage[data-ts-ready='1'] > .ts-figure-mask-h {
          opacity: 1;
          transform: translateY(0);
        }

        /* ── 浅色主题：不能靠白色渐变把底糊白 ─────────────────────────────
              浅色下正文是深字，需要亮底；但若把氛围底压成近白，场景就彻底
              没了 —— 这个错真实犯过，浅色版看着跟没装插件一样。
              正确做法：底**只略压一点**，把白纱集中在中栏左侧文字区，
              右侧留出原色让场景透出来。 */
        html:not(:has(body[data-ds-dark-theme])) .ts-stage > .ts-veil {
          filter: blur(56px) saturate(1.4) contrast(.94) brightness(var(--ts-veil-b-light, 1.08));
        }
        html:not(:has(body[data-ds-dark-theme])) .ts-stage > .ts-veil::after {
          background:
            radial-gradient(ellipse 46% 62% at 80% 68%,
              rgba(255, 255, 255, 0.20) 0%, rgba(255, 255, 255, 0) 72%),
            linear-gradient(
              to right,
              rgba(250, 250, 250, 0.66) 0%,
              rgba(250, 250, 250, 0.42) 50%,
              rgba(250, 250, 250, 0.14) 100%
            );
        }

        /* ── 窄屏梯度退化 ─────────────────────────────────────────────────
              立绘不是二值开关。1440 以下是渐次的：先降高度、再降不透明度，
              到 1024 才彻底收掉。理由：中栏 720 正文 + 两侧留白，1440 屏上
              右侧只剩 ~200px，立绘在那里已经开始压正文了。 */
        /* ── 窄屏退化 ─────────────────────────────────────────────────────
              这里**不用视口断点，也不用半透明**。

              为什么不用视口断点：真实列宽和视口宽不是一回事（侧栏一开一关
              差 270px），视口 1264 时列宽只有 994，触发的却是 @media(1439)。
              改由 JS 按**实际列宽**算尺寸变量，见 applySharpWidth()。

              为什么不靠半透明退让：半透明会让底下同一张图的模糊版透上来，
              那正是重影的来源。要退让就缩尺寸，缩到放不下就整个不挂。 */
        @media (max-width: 1023px) {
          .ts-stage > .ts-figure-mask-h { display: none; }
        }

        /* 用户要求减少动效时不要动画 */
        @media (prefers-reduced-motion: reduce) {
          .ts-stage > .ts-veil,
          .ts-stage > .ts-figure {
            transition: none;
            transform: none;
          }
        }
      `

      // ═══════════════════════════════════════════════════════════════════════
      // 三、客户端接线
      // ═══════════════════════════════════════════════════════════════════════

      /**
       * 读会话的当前预设 id（闸 1）。
       *
       * 与 dsh-tavern-render 用的是同一个读法；那个插件里「返回 id 还是显示名」
       * 仍未在真机核对过，所以这里两种都接受（patch 的 presets 里都写了）。
       */
      function presetOf(binding) {
        try {
          const value = binding?.session?.projections?.faceOf?.('agentPreset')?.getSnapshot?.()
          return typeof value === 'string' ? value : null
        } catch {
          return null
        }
      }

      /**
       * @param {any} ctx
       * @param {{ presets?: string[], enabled?: boolean }} config
       */
      function apply(ctx, config) {
        const allowlist =
          Array.isArray(config?.presets) && config.presets.length > 0
            ? config.presets.filter((p) => typeof p === 'string' && p !== '')
            : DEFAULT_PRESETS

        if (config?.enabled === false) {
          console.log(`${LOG} 已在配置里关闭`)
          return
        }

        // 样式表：挂在 ctx.effect 里，插件卸载时自动移除
        ctx.effect(() => {
          const tag = document.createElement('style')
          tag.setAttribute('data-ts-style', '1')
          tag.textContent = CSS
          document.head.appendChild(tag)
          return () => tag.remove()
        }, `${PLUGIN}: stylesheet`)

        /** sessionId → state */
        const states = new Map()

        /** 找某一列的 DOM 元素（会话 id 可能含特殊字符，用属性遍历更稳）。 */
        const chatColumnOf = (sessionId) => {
          const all = document.querySelectorAll('[data-conversation-region="chat"]')
          for (const el of all) {
            if (el.getAttribute('data-conversation-session') === sessionId) return el
          }
          return null
        }

        /**
         * 把层挂进聊天列。
         *
         * 容器就是 `[data-conversation-region="chat"]` 那个 div（宿主的 `.body`，
         * 已自带 position:relative），absolute inset:0 正好铺满整列。
         */
        const mount = (state) => {
          if (state.status !== 'ok') return false
          const host = chatColumnOf(state.sessionId)
          if (host === null) return false
          if (state.stage.parentElement !== host) host.appendChild(state.stage)
          // 底色透明只打在这一列上
          host.setAttribute(ATTR_HOST, '')
          state.host = host
          return true
        }

        const unmount = (state) => {
          state.stage.remove()
          // 只摘自己打的属性，且确认这个属性确实是给这层用的
          if (state.host !== null && state.host.isConnected) state.host.removeAttribute(ATTR_HOST)
          state.host = null
        }

        /** 一个会话的场景状态。 */
        const createState = (binding, sessionId) => {
          const stage = document.createElement('div')
          stage.className = 'ts-stage'
          stage.setAttribute(ATTR_ROOT, '1')
          stage.setAttribute('data-ts-session', sessionId)

          const veil = document.createElement('div')
          veil.className = 'ts-veil'
          stage.appendChild(veil)

          const figure = document.createElement('img')
          figure.className = 'ts-figure'
          figure.alt = ''
          figure.decoding = 'async'
          figure.setAttribute('aria-hidden', 'true')

          // 遮罩拆两层嵌套：外层挂水平 mask，内层挂垂直 mask。
          // 一层挂多个 mask 依赖 mask-composite 合成，真机上会整个失效（踩过）。
          const figureMask = document.createElement('div')
          figureMask.className = 'ts-figure-mask-h'
          figureMask.appendChild(figure)

          const state = {
            binding,
            sessionId,
            cardId: null,
            /** 'idle' | 'pending' | 'ok' | 'missing' —— 只有 ok 才挂层、才改底色 */
            status: 'idle',
            stage,
            veil,
            figure,
            /** 外层遮罩容器（挂水平 mask），自检时要读它的 computed style */
            figureMask,
            host: null,
            stop: null,
            probe: null,
            /** 原图像素尺寸，用来算「不放大」的显示尺寸与宽高比 */
            naturalWidth: 0,
            naturalHeight: 0,
            /** 原图平均亮度（0–255），用来把氛围层亮度按卡归一 */
            luminance: null,
            /** 上次打印自检时的尺寸指纹，避免每次重算都刷屏 */
            lastFingerprint: '',
          }

          /**
           * 认到卡以后：先预加载，**成功了才动 DOM**。
           *
           * 这一步是关键：如果先改底色再等图，图 404（JSON 卡 / 源图已删）
           * 就会露出一片死黑。所以加载失败时什么都退回去。
           */
          state.setCard = (cardId) => {
            if (cardId === state.cardId && state.status === 'ok') return false
            state.cardId = cardId
            state.status = 'pending'
            stage.dataset.tsReady = '0'

            const href = new URL(`${ROUTE}/${encodeURIComponent(cardId)}`, document.baseURI).href
            const probe = new Image()
            state.probe = probe

            probe.onload = () => {
              if (state.cardId !== cardId || state.probe !== probe) return
              state.status = 'ok'
              // 记住原图像素尺寸，尺寸变化和宽高比都靠它
              state.naturalWidth = probe.naturalWidth
              state.naturalHeight = probe.naturalHeight
              // 取平均亮度 → 氛围层亮度按卡归一（暗卡别糊成黑块、亮卡别过曝）
              state.luminance = measureLuminance(probe)
              const b = brightnessFor(state.luminance)
              stage.style.setProperty('--ts-veil-b', String(b))
              veil.style.backgroundImage = `url("${href}")`

              // 清晰层只在「图够大 + 列够宽」时挂。
              // 够大的判定用**原图像素**：低于 FIGURE_MIN_PIXELS 的图（本机
              // _repro/thumbs 里那批 120×180 缩略图）按 1:1 放进清晰层只有
              // 120px 宽，比羽化带还窄，只会是一团糊斑 —— 这种卡只留氛围底。
              const bigEnough = state.naturalWidth >= FIGURE_MIN_PIXELS
              if (bigEnough && window.innerWidth >= FIGURE_MIN_WIDTH) {
                figure.src = href
                // 清晰层是**按需挂载**的：窄屏下不挂，省一次解码。
                // 注意要挂的是外层遮罩容器，不是 img 本身。
                if (!figureMask.isConnected) stage.appendChild(figureMask)
                applySharpWidth(state)
              } else {
                // 换到一张小图时，要把上一张卡留下的清晰层摘掉，
                // 否则会停在上一个角色的立绘上（换卡场景）。
                figure.removeAttribute('src')
                if (figureMask.isConnected) figureMask.remove()
                if (!bigEnough) {
                  console.log(
                    `${LOG} 卡图只有 ${state.naturalWidth}×${state.naturalHeight}，` +
                      `低于 ${FIGURE_MIN_PIXELS}px，只做模糊氛围底、不画立绘：${cardId}`,
                  )
                }
              }
              stage.dataset.tsReady = '1'
              refresh()
            }
            probe.onerror = () => {
              if (state.cardId !== cardId || state.probe !== probe) return
              state.status = 'missing'
              veil.style.backgroundImage = ''
              figure.removeAttribute('src')
              stage.dataset.tsReady = '0'
              unmount(state)
              console.warn(`${LOG} 取不到卡图（可能是 JSON 卡或源图已删）：${cardId}`)
            }
            probe.src = href
            return true
          }

          return state
        }

        /**
         * 把清晰层的宽高都算成「不超过原图像素」，并写进 CSS 变量。
         *
         * 调用时机：图加载完、列宽变化、窗口跨屏（DPR 变）。
         *
         * **为什么宽高都要算，而不是只给宽度 + object-fit: contain**：
         * contain 会让元素盒子大于图片，遮罩是按**盒子**算的，于是羽化落在
         * 盒子里那条空白上，图片真正的左边缘反而还是硬的 —— 羽化等于白做。
         * 只有让盒子尺寸严格等于图片尺寸，遮罩才落在图上。
         *
         * 这一路只会把图**缩小**，绝不放大，所以不碰「不糊」的红线。
         */
        const applySharpWidth = (state) => {
          if (state.status !== 'ok') return
          const host = state.host
          const colWidth = host !== null && host.clientWidth > 0 ? host.clientWidth : window.innerWidth
          const colHeight = host !== null && host.clientHeight > 0 ? host.clientHeight : window.innerHeight
          const dpr = window.devicePixelRatio || 1

          const maxW = sharpWidth(state.naturalWidth, dpr, colWidth)
          const ratio = state.naturalWidth > 0 ? state.naturalHeight / state.naturalWidth : 1.5

          let width = maxW
          let height = width * ratio
          // 高度上限：原来是 82%，2026-11-15 放宽到 95%。
          // 82% 常常才是真正的约束项（512×768 的图在 994×793 的列里，
          // 按宽度算出来的 460px 宽 → 690px 高，会被 650px 压回去）。
          // 95% 只留 5% 给输入框，不再白扔那 60px。
          const maxHeight = colHeight * 0.95
          if (height > maxHeight) {
            height = maxHeight
            width = height / ratio
          }

          state.stage.style.setProperty('--ts-sharp-w', `${Math.max(1, Math.floor(width))}px`)
          state.stage.style.setProperty('--ts-sharp-h', `${Math.max(1, Math.floor(height))}px`)

          // 自检输出：排错时用户按 F12 就能看到真实生效值，不用猜。
          // 只在值变了的时候打，避免刷屏。
          // 整段包 try：自检绝不能影响主流程（尺寸已经设好了）。
          const fingerprint = `${Math.floor(width)}x${Math.floor(height)}@${colWidth}x${colHeight}/${dpr}`
          if (state.lastFingerprint !== fingerprint) {
            state.lastFingerprint = fingerprint
            try {
              const styleOf = (el) => (el === null || el === undefined ? '' : window.getComputedStyle(el).maskImage)
              console.log(
                `${LOG} 尺寸自检`,
                {
                  原图: `${state.naturalWidth}×${state.naturalHeight}`,
                  列: `${colWidth}×${colHeight}`,
                  dpr,
                  清晰层: `${Math.floor(width)}×${Math.floor(height)}`,
                  外层遮罩: (styleOf(state.figureMask) || '(空)').slice(0, 40),
                  内层遮罩: (styleOf(state.figure) || '(空)').slice(0, 40),
                  氛围亮度: window.getComputedStyle(state.stage).getPropertyValue('--ts-veil-b').trim() || '(空)',
                },
              )
            } catch {
              // 自检失败就跳过，不影响背景
            }
          }
        }

        /**
         * 取图片平均亮度，用于把氛围层亮度按卡归一。
         *
         * 为什么需要：本机 16 张卡的平均亮度从 58 到 197 差三倍多。写死一个
         * brightness 常数，暗卡会糊成黑块、亮卡会过曝 —— 两头都不像「一个地方」。
         * 目标是把每张卡压到同一个观感亮度上。
         *
         * 用 32×32 的小 canvas 采样，代价可忽略。同源路由，不会污染 canvas。
         */
        const measureLuminance = (image) => {
          try {
            const canvas = document.createElement('canvas')
            canvas.width = 32
            canvas.height = 32
            const ctx2d = canvas.getContext('2d', { willReadFrequently: false })
            if (ctx2d === null) return null
            ctx2d.drawImage(image, 0, 0, 32, 32)
            const { data } = ctx2d.getImageData(0, 0, 32, 32)
            let sum = 0
            let count = 0
            for (let i = 0; i < data.length; i += 4) {
              const alpha = data[i + 3]
              if (alpha < 8) continue // 透明像素不参与
              sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
              count++
            }
            if (count === 0) return null
            return sum / count
          } catch {
            // canvas 被污染 / 取不到 2d 上下文：退回默认亮度，不影响主流程
            return null
          }
        }

        /** 把测出来的亮度折成一个 brightness 系数。 */
        const brightnessFor = (luminance) => {
          if (typeof luminance !== 'number' || !Number.isFinite(luminance) || luminance <= 0) return 0.55
          // 目标：压暗后落在同一个观感区间。夹在 .38 ~ .80 之间，别走极端。
          const value = 72 / luminance
          return Math.min(0.8, Math.max(0.38, Number(value.toFixed(2))))
        }

        /** 从窗口条目里认卡并应用。 */
        const absorb = (state, entries) => {
          const id = pickCardFromEntries(entries)
          if (id === null) return
          if (state.setCard(id)) console.log(`${LOG} 认出角色卡：${id}`)
        }

        /** 给一个会话建立状态（含事件订阅）。 */
        const ensureState = (binding, sessionId) => {
          let state = states.get(sessionId)
          if (state !== undefined) return state

          state = createState(binding, sessionId)
          states.set(sessionId, state)

          try {
            // 恢复会话时先扫一次已经加载的历史
            absorb(state, binding.eventSource.getSnapshot()?.entries ?? [])
          } catch (error) {
            console.warn(`${LOG} 初始扫描失败（忽略）`, error)
          }

          try {
            state.stop = binding.eventSource.subscribe(() => {
              try {
                const change = binding.eventSource.getSnapshot()?.change
                if (change === undefined || change === null) return
                // prepend 只是往更旧的方向加历史，不可能是「当前卡」
                if (change.kind !== 'append' && change.kind !== 'replace') return
                absorb(state, change.entries)
              } catch (error) {
                console.warn(`${LOG} 事件处理失败（忽略）`, error)
              }
            })
          } catch (error) {
            console.warn(`${LOG} 订阅会话事件失败（忽略）`, error)
          }

          return state
        }

        /**
         * 扫描所有会话，决定每个会话要不要铺层。
         *
         * 注意这里**没有**任何「全局开关」：底色透明是逐列打的属性，
         * 所以同时开着两个会话时，只有真正有卡的那一列会被改。
         */
        const refresh = () => {
          try {
            const list = ctx.sessions.list.getSnapshot()
            const byId = list?.byId ?? {}
            for (const sessionId of Object.keys(byId)) {
              let binding
              try {
                binding = ctx.sessions.binding(sessionId)
              } catch {
                continue
              }
              if (binding === undefined || binding === null) continue

              const preset = presetOf(binding)
              const allowed = __tvnFeatures.scene === true && preset !== null && allowlist.includes(preset)

              const existing = states.get(sessionId)
              if (!allowed) {
                // 闸 1 不过：这个会话彻底不碰
                if (existing !== undefined) {
                  unmount(existing)
                  existing.stop?.()
                  existing.stop = null
                  states.delete(sessionId)
                }
                continue
              }

              const state = existing ?? ensureState(binding, sessionId)
              if (state.status === 'ok') {
                if (!mount(state)) {
                  // 列还没渲染出来（刚切会话）：等下一轮
                }
              } else if (state.host !== null) {
                unmount(state)
              }
            }
          } catch (error) {
            console.warn(`${LOG} 会话扫描失败（忽略）`, error)
          }
        }

        __tvnHooks.sceneRefresh = refresh

        // 会话列表变化（新建 / 切换 / 关掉）时重算
        ctx.effect(() => {
          refresh()
          let stop = () => {}
          try {
            stop = ctx.sessions.list.subscribe(refresh)
          } catch (error) {
            console.warn(`${LOG} 订阅会话列表失败，退回轮询`, error)
          }
          // 兜底轮询：宿主有些改动不经过 list 快照（列被重建、DOM 被替换），
          // 1.5s 一次足够便宜，且没有卡时几乎零工作。
          // 顺带重算清晰层宽度 —— 窗口跨屏（DPR 变）或列宽变化都靠这一手兜住。
          const timer = setInterval(() => {
            refresh()
            for (const state of states.values()) applySharpWidth(state)
          }, 1500)
          return () => {
            stop()
            clearInterval(timer)
          }
        }, `${PLUGIN}: session scan`)

        // 列宽变化时立刻重算清晰层（拖侧栏、开右栏都会触发）
        ctx.effect(() => {
          if (typeof ResizeObserver !== 'function') return () => {}
          const observer = new ResizeObserver(() => {
            for (const state of states.values()) applySharpWidth(state)
          })
          const observed = new WeakSet()
          const tick = setInterval(() => {
            for (const state of states.values()) {
              const host = state.host
              if (host === null || observed.has(host)) continue
              observed.add(host)
              observer.observe(host)
            }
          }, 800)
          return () => {
            clearInterval(tick)
            observer.disconnect()
          }
        }, `${PLUGIN}: width observer`)

        // DOM 被重建（切视图、开关侧栏）时把层重挂回去。
        // 只观察、只补挂自己的节点，不动宿主的任何 DOM。
        ctx.effect(() => {
          const observer = new MutationObserver(() => {
            for (const state of states.values()) {
              if (state.status !== 'ok') continue
              if (state.stage.isConnected) continue
              mount(state)
            }
          })
          observer.observe(document.body, { childList: true, subtree: true })
          return () => observer.disconnect()
        }, `${PLUGIN}: reattach observer`)

        // 卸载：把所有痕迹清干净（层、订阅、宿主属性、样式表）
        ctx.effect(() => () => {
          for (const state of states.values()) {
            try {
              state.stop?.()
            } catch {
              // 忽略
            }
            unmount(state)
            state.stage.remove()
          }
          states.clear()
          // 保险：万一有残留的属性，全摘掉
          for (const el of document.querySelectorAll(`[${ATTR_HOST}]`)) el.removeAttribute(ATTR_HOST)
        }, `${PLUGIN}: teardown`)
      }

      return { inject: ['sessions'], apply }
    })(require);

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

  const zh = {
    'tab.title': '酒馆',
    'footer.label': '酒馆',
    'footer.tooltip': '打开酒馆角色卡面板',
    'guide.title': '酒馆角色卡',
    'guide.description': '展示已加载的角色卡，点卡片按酒馆预设开演',
    'panel.cardsCount': '{count} 张卡',
    'panel.import': '导入角色卡',
    'panel.importTip': '选择 PNG / JSON 角色卡，或一个装着多张卡的 .zip 压缩包（SillyTavern V1 / V2 / V3）',
    'panel.refresh': '刷新角色卡',
    'panel.loading': '正在读取角色卡…',
    'panel.error': '读取失败：{message}',
    'panel.retry': '重试',
    'panel.emptyTitle': '还没有角色卡',
    'panel.emptyDesc': '点「导入角色卡」，选 PNG / JSON 角色卡，或直接选一个装着多张卡的 .zip 压缩包。',
    'panel.presetOn': '启动预设：{name}（{id}）',
    'panel.presetOff': '酒馆预设已在设置中关闭',
    'panel.presetMissing': '预设 {id} 当前不可用',
    'panel.presetNoWs': '找不到工作区 {path}',
    'panel.presetFallback': '未指派工作区预设，回退 {id}',
    'panel.workspaceTag': '工作区',
    'card.edit': '编辑 / AI 补充或修改',
    'card.opening': '选择开场并开演',
    'card.openingBadge': '备选 {n}',
    'card.export': '导出角色卡',
    'card.noTags': '未打标签',
    'card.defaultOpening': '默认开场',
    'card.altOpening': '备选开场 {n}',
    'card.openingsCount': '{count} 个开场',
    'card.starting': '正在开场…',
    'card.a11yEdit': '编辑 {name}',
    'card.a11yOpening': '为 {name} 选择开场',
    'card.a11yExport': '导出 {name}',
    'card.a11yStart': '用 {name} 开始酒馆对话',
    'toast.imported': '已导入「{name}」',
    'toast.saved': '已保存 card.md',
    'toast.exported': '已导出 {filename}',
    'toast.exportedRebuilt': '原卡文件已不在磁盘，已按 card.md 重建 V2 JSON 导出：{filename}',
    'toast.openingSaved': '开场已切换为{opening}',
    'toast.presetsOff': '酒馆预设已在「设置 → 酒馆」中关闭',
    'toast.noWorkspace': '找不到酒馆工作区：{path}',
    'toast.presetUnavailable': '预设 {id} 当前不可用，无法用酒馆预设开场',
    'toast.startFailed': '开场失败：{message}',
    'toast.importFailed': '导入失败：{message}',
    'toast.saveFailed': '保存失败：{message}',
    'toast.exportFailed': '导出失败：{message}',
    'toast.openingFailed': '保存开场失败：{message}',
    'toast.unsupportedFile': '只支持 PNG / JSON 角色卡文件或 .zip 压缩包',
    'toast.importedArchive': '已从压缩包导入 {count} 张角色卡',
    'toast.importedArchivePartial': '已从压缩包导入 {count} 张角色卡；{failed} 个文件未能导入：{first}',
    'toast.importedArchiveNone': '压缩包里没有可导入的角色卡；{failed} 个文件解析失败：{first}',
    'editor.title': '编辑角色卡',
    'editor.subtitle': '{name} · 整张角色卡',
    'editor.aiTitle': 'AI 编辑',
    'editor.modeSupplement': 'AI 补充',
    'editor.modeModify': 'AI 修改',
    'editor.instructionSupplement': '补充重点（可选），例如：补足说话风格和范例对话',
    'editor.instructionModify': '写下你想怎么改，例如：把性格改得更外冷内热，保留身份档案',
    'editor.aiRunSupplement': '让 AI 补充',
    'editor.aiRunModify': '让 AI 修改',
    'editor.aiBusy': 'AI 正在处理，可能需要几十秒…',
    'editor.aiHint': 'AI 只会把修改稿放进下方编辑框，不会直接写入；确认后点「保存」，旧 card.md 会先备份。',
    'editor.aiNeedsInstruction': 'AI 修改需要先写下你的要求',
    'editor.mdLabel': 'card.md 原文（可直接手动编辑）',
    'editor.charCount': '{n} 字符',
    'editor.dirty': '有未保存修改',
    'editor.clean': '与磁盘一致',
    'editor.save': '保存',
    'editor.saving': '保存中…',
    'editor.back': '返回角色卡',
    'editor.loading': '正在读取 card.md…',
    'editor.discardConfirm': '有未保存的修改，确定放弃并返回吗？',
    'editor.aiPreviewNote': 'AI 修改稿已填入下方，请检查后保存。模型：{model}',
    'opening.title': '选择开场',
    'opening.subtitle': '{name} · {count} 个开场',
    'opening.loading': '正在读取开场…',
    'opening.intro': '先选版本，再点一个开场场景即可立即用它开演；它会成为当前开场，这次对话也会记入角色卡的对话列表。',
    'opening.versionTitle': '开场版本',
    'opening.versionHint': '选一个版本开场；下面显示该版本的开场白。版本名可在编辑角色卡的「版本」标签里自定义。',
    'opening.versionSwitchNote': '本次会用所选版本开场，并把它设为角色卡当前版本。',
    'opening.versionLoading': '正在读取版本与开场…',
    'opening.current': '当前使用',
    'opening.saving': '正在开场…',
    'opening.defaultNote': '这张卡没有备选开场，只有默认开场。',
    'opening.back': '返回角色卡',
    'openingCreator.button': '创造新开场',
    'openingCreator.buttonTip': '用 AI 写一段全新的备选开场',
    'openingCreator.needActive': '请先切回当前版本；新开场会追加到当前版本并形成新版本。',
    'openingCreator.title': '创造新开场',
    'openingCreator.hint': '按你的要求为「{name}」写一段新开场。先预览，确认后才会写入角色卡。',
    'openingCreator.loadingModels': '正在读取模型目录…',
    'openingCreator.modelsFailed': '读取模型失败：{message}',
    'openingCreator.provider': '模型提供商',
    'openingCreator.model': '模型',
    'openingCreator.noModels': '没有可用模型',
    'openingCreator.preset': '写作预设：{id}',
    'openingCreator.presetReady': '已加载',
    'openingCreator.presetMissing': '内置预设不可用：请重新安装或更新酒馆插件。',
    'openingCreator.instruction': '新开场的要求',
    'openingCreator.placeholder': '例如：写一个雨夜在灯塔顶层的日常开场，她刚修完灯，发现你提前来了；语气克制，带一点关心。',
    'openingCreator.generate': '生成新开场',
    'openingCreator.regenerate': '重新生成',
    'openingCreator.generating': 'AI 正在写…',
    'openingCreator.waiting': '正在调用所选模型写开场，通常需要十几秒到一分钟。',
    'openingCreator.generated': '已生成候选稿（{model} · 预设 {preset}）。可先修改，再保存。',
    'openingCreator.preview': '候选开场（可编辑）',
    'openingCreator.saveHint': '保存后会追加为备选开场，写入当前版本并自动形成新版本；不会覆盖默认开场或旧版本。',
    'openingCreator.save': '保存为新开场',
    'openingCreator.saving': '保存中…',
    'openingCreator.saved': '已保存为{opening}，并形成版本「{version}」',
    'openingCreator.failed': '生成失败：{message}',
    'openingCreator.saveFailed': '保存失败：{message}',
    'header.backTavern': '返回酒馆',
    'header.backOpening': '返回选择开场',
    'header.backConversations': '返回角色卡对话',
    'header.backEdit': '返回角色卡编辑',
    'rewind.button': '回退对话',
    'rewind.buttonTip': '回退到上一轮结束或选择任意检查点，创建新分支重新对话',
    'rewind.title': '回退到之前的对话',
    'rewind.hint': '不会删除原会话；会从所选检查点创建一条新分支，原会话仍保留。',
    'rewind.loading': '正在读取对话检查点…',
    'rewind.loadFailed': '读取检查点失败：{message}',
    'rewind.none': '这条会话还没有可用的回退点。',
    'rewind.quick': '回退到上一轮结束',
    'rewind.quickHint': '丢掉最后一轮，从上一条正常结束继续',
    'rewind.choose': '或选择其他检查点',
    'rewind.start': '会话开头',
    'rewind.startHint': '回到第一条用户消息之前',
    'rewind.turn': '第 {turn} 轮结束',
    'rewind.nextPrompt': '下一句原话：{text}',
    'rewind.selected': '已选择',
    'rewind.promptLabel': '回退后要发送的新消息（可修改）',
    'rewind.promptPlaceholder': '输入你想重新说的话；也可以留空，只点「只回退」到该处。',
    'rewind.only': '只回退',
    'rewind.send': '回退并发送',
    'rewind.working': '正在创建分支…',
    'rewind.sending': '正在发送…',
    'rewind.cancel': '取消',
    'rewind.failed': '回退失败：{message}',
    'rewind.sendFailed': '新分支已创建，但发送新消息失败：{message}。可以修改后点「只回退」打开该分支。',
    'settings.label': '酒馆',
    'settings.title': '酒馆插件',
    'settings.intro': '一个插件提供酒馆的全部能力：右侧栏角色卡面板，以及下面四个可独立开关的能力。开关立即生效；设置保存在 Host 的 tavern-plugin/state.json。',
    'settings.featuresTitle': '能力开关',
    'settings.featuresHint': '关闭某一项只停用它自己的行为，不影响其他项，也不会改写任何角色卡。',
    'settings.presets.title': '酒馆预设与备卡',
    'settings.presets.desc': '提供「酒馆·扮演」与「酒馆·备卡」两个预设。关闭后，酒馆面板和手动新建都不再允许使用这两个预设；已经在演的会话不受影响。',
    'settings.render.title': '回话分层排版',
    'settings.render.desc': '只在 tavern-play 会话里，把结构化回话排成有层级的正文、状态卡、动态与选项。其他预设、思考过程、普通回复一个字节都不改。',
    'settings.scene.title': '角色卡场景背景',
    'settings.scene.desc': '按当前对话读到的角色卡，给那一列聊天铺上场景氛围底和清晰立绘。没有可用原图或取图失败时保持原生外观。',
    'settings.handoff.title': '开局模型接力',
    'settings.handoff.desc': '酒馆·扮演的新会话先用「开场模型」读卡和执行工具步骤，首个工具结果（或首回合结束）后一次性切到「继续模型」出正文。开关默认关闭；模型在下方「接力模型」分别指定。',
    'settings.saving': '保存中…',
    'settings.saveFailed': '保存失败：{message}',
    'settings.loadFailed': '读取失败：{message}',
    'settings.loading': '读取中…',
    'settings.retry': '重试',
    'settings.aiTitle': 'AI 编辑模型',
    'settings.aiDesc': 'AI 补充 / 修改使用的模型。选「跟随 DSH 默认」时会用模型目录的默认项；模型返回只是修改稿，保存仍由你确认。',
    'settings.aiProvider': '提供商',
    'settings.aiModel': '模型',
    'settings.aiAuto': '跟随 DSH 默认（自动选可用模型）',
    'settings.aiPickProvider': '先选提供商',
    'settings.aiEffective': '当前生效：{name}',
    'settings.aiNone': '没有可用的模型目录；请先在 DSH 里配置模型。',
    'settings.aiSaved': 'AI 模型选择已保存',
    'settings.workspaceTitle': '酒馆工作区与预设',
    'settings.workspaceCurrent': '启动工作区：{path}',
    'settings.workspacePreset': '采用的预设：{name}（{id}）',
    'settings.workspaceAssigned': '来自「工作区预设」对该工作区的指派，开场时显式沿用。',
    'settings.workspaceFallback': '该工作区没有单独指派预设，回退到 {id}。',
    'settings.workspaceUnknown': '这个目录尚未加入 DSH 工作区，酒馆面板暂时无法从它新建会话。',
    'settings.workspaceMissing': '预设 {id} 当前未加载或已损坏。',
    'settings.workspaceOff': '酒馆预设开关当前关闭，不会新建扮演会话。',
    'settings.workspaceNote': '要换工作区或指派预设，请沿用 DSH 的「工作区预设」；酒馆面板下一次开场就会采用。',
    'settings.cardsCount': '当前已加载 {count} 张角色卡',
    'settings.refresh': '刷新状态',
    'panel.exportAll': '导出全部',
    'panel.exportAllTip': '把全部角色卡打包成一个 ZIP 下载（含 manifest.json）',
    'panel.batch': '批量删除',
    'panel.selectAll': '全选',
    'panel.selectNone': '取消全选',
    'panel.deleteSelected': '删除所选（{count}）',
    'panel.cancelSelect': '取消',
    'panel.selectingHint': '点卡片多选；删除只会移到回收目录，可手动恢复。',
    'panel.exportingAll': '正在打包…',
    'panel.deleting': '删除中…',
    'toast.exportAllDone': '已导出全部 {count} 张角色卡：{filename}',
    'toast.exportAllFailed': '全部导出失败：{message}',
    'toast.deleted': '已删除 {count} 张角色卡（移到回收目录，可手动恢复）',
    'toast.deleteFailed': '删除失败：{message}',
    'toast.aiFailed': 'AI 处理失败：{message}',
    'delete.confirm': '确定删除选中的 {count} 张角色卡吗？会从酒馆面板移除，并移动到回收目录（可在磁盘恢复）。',
    'card.selectMark': '多选',
    'card.a11ySelect': '多选 {name}',
    'settings.entriesTitle': '酒馆入口位置',
    'settings.entriesDesc': '选择「酒馆」入口出现在哪里，可多选；至少保留一个。关闭某一处只隐藏那一处入口，不影响右侧栏标签本身。',
    'settings.entry.leftNav': '左侧栏导航',
    'settings.entry.leftNavDesc': '与「插件」同一列；点开在主区域展示整套角色卡面板。',
    'settings.entry.footer': '左侧栏底部',
    'settings.entry.footerDesc': '与「设置」并排的小按钮，任何会话里都能点开右侧栏酒馆标签。',
    'settings.entry.guide': '右侧栏引导页',
    'settings.entry.guideDesc': '右侧栏空着时引导页里的「酒馆角色卡」卡片。',
    'settings.entriesSaved': '入口位置已保存',
    'settings.entriesNeedOne': '至少保留一个酒馆入口',
    'card.conversations': '对话',
    'card.conversationsTip': '查看和管理这张卡的开场对话',
    'card.a11yConversations': '管理 {name} 的对话（{count}）',
    'conv.title': '角色卡对话',
    'conv.subtitle': '{name} · {count} 个开场对话',
    'conv.intro': '这张卡每次开场都会记在这里。可以打开继续聊、上移/下移调整顺序，或删除。',
    'conv.emptyTitle': '还没有开场对话',
    'conv.emptyDesc': '点角色卡，或点右侧场记板选择一个开场场景直接开演；每次开场都会记在这里。',
    'conv.open': '打开对话',
    'conv.createdAt': '创建于 {time}',
    'conv.session': '会话 {id}',
    'conv.moveUp': '上移',
    'conv.moveDown': '下移',
    'conv.deleteLabel': '删除对话',
    'conv.deleteConfirm': '确定删除「{name}」的这条对话吗？\n开场：{opening}\n会同时归档 DSH 里的这场会话，并从角色卡对话列表移除。',
    'conv.deleting': '删除中…',
    'conv.loading': '正在处理…',
    'conv.openFailed': '打开对话失败：{message}',
    'conv.deleteFailed': '删除对话失败：{message}',
    'conv.reorderFailed': '调整顺序失败：{message}',
    'conv.reorderSaved': '对话顺序已更新',
    'conv.deleted': '已删除该对话并归档对应会话',
    'conv.archiveWarn': '已从角色卡移除记录，但归档 DSH 会话时出错：{message}',
    'conv.unavailable': '当前客户端不支持归档 DSH 会话，只移除了角色卡中的记录。',
    'toast.conversationAdded': '已按{opening}开场，对话已记入角色卡',
    'toast.conversationRecordFailed': '对话已开始，但记入角色卡对话列表失败：{message}',
    'opening.startFailed': '开场失败：{message}',
    'opening.starting': '正在开场…',
    'settings.handoffTitle': '接力模型',
    'settings.handoffLead': '分别指定开场模型（读卡 / 工具步骤）与继续模型（首个工具结果或首回合后接管正文）。保存后对之后新建的酒馆·扮演会话生效，已开始的会话不换。',
    'settings.handoffOpening': '开场模型',
    'settings.handoffOpeningHint': '读卡、查目录、跑命令等工具步骤用它',
    'settings.handoffContinue': '继续模型',
    'settings.handoffContinueHint': '首个工具结果或首回合结束后切到它写正文',
    'settings.handoffEnabledNow': '模型接力开关当前开启：保存后对之后新建的酒馆·扮演会话生效。',
    'settings.handoffOffNow': '模型接力开关当前关闭：可以先配好模型，打开上方开关后生效。',
    'settings.handoffEffort': '继续模型思考档位',
    'settings.handoffSaved': '接力模型已保存，新建的酒馆会话将使用新配置',
    'settings.handoffCurrent': '当前配置',
    'effort.off': 'off（最低 / 无思考）',
    'effort.minimal': 'minimal（最低档）',
    'effort.low': 'low',
    'effort.medium': 'medium',
    'effort.high': 'high',
    'effort.xhigh': 'xhigh',
    'effort.max': 'max',
    'editor.tabsLabel': '角色卡内容',
    'editor.tabMarkdown': '正文',
    'editor.tabPersona': '人物设定',
    'editor.tabWorld': '世界树 / 世界书',
    'editor.tabOpening': '开场与对白',
    'editor.tabData': '资料 / 状态',
    'editor.tabVersions': '版本',
    'editor.tabPhotos': '照片',
    'editor.personaIntro': '这里编辑 card.md 里的人物设定小节：身份档案、性格、说话风格、场景与约束等；与原文共用同一份数据，保存时一起写入。',
    'editor.worldIntro': '这里编辑角色卡的世界观与设定（对应世界树 / 世界书）。导入时展开的全部条目标题和内容都保留在这一节里，可以整体改写。',
    'editor.openingIntro': '这里编辑开场白和备选开场。若备选开场由 meta.json 的 alternateGreetings 提供，优先到「资料 / 状态」修改。',
    'editor.noPersona': '当前 card.md 里没有人物设定小节。可以切到「正文」新增，或用 AI 补充。',
    'editor.noWorld': '当前 card.md 里没有世界观与设定（世界树 / 世界书）小节。可以切到「正文」新增，或用 AI 补充。',
    'editor.noOpening': '当前 card.md 里没有开场白 / 备选开场小节。可以切到「正文」补充。',
    'data.intro': '这里可以编辑整张卡的元数据、人物 / 扮演状态，以及卡目录里的其他文本资料。JSON 保存前会校验格式，写盘前自动备份旧文件。',
    'data.metaTitle': '元数据',
    'data.metaDesc': 'meta.json：角色名、标签、作者备注、备选开场、封面指向等。',
    'data.stateTitle': '人物状态 / 扮演状态',
    'data.stateDesc': 'state.json：角色名、好感、心情、地点、场景、标记、备注、回合数等随剧情变化的状态。',
    'data.otherDesc': '卡目录里的其他文本资料文件。',
    'data.loading': '正在读取角色卡全部资料…',
    'data.loadFailed': '读取资料失败：{message}',
    'data.missing': '尚未创建',
    'data.dirtyCount': '{count} 个文件有未保存修改',
    'data.save': '保存全部修改',
    'data.saved': '已保存 {count} 个文件',
    'data.savedNote': '已保存 {count} 个文件，旧文件已备份。',
    'data.saveFailed': '保存失败：{message}',
    'photo.loading': '正在读取照片…',
    'photo.loadFailed': '读取照片失败：{message}',
    'photo.aiTitle': 'AI 生成角色照片',
    'photo.aiIntro': '按角色卡当前人设自动审核生成：先过滤敏感内容；若是学生或未成年类人设，不再硬拒绝，而是去掉其他暴力色情等元素，改用适龄、着装完整的校园肖像模板（女生生成女学生、男生生成男学生）；其余人设只保留面貌、发型、服装、配饰、气质等具体外观描述。',
    'photo.style': '画面风格',
    'photo.style.photo': '写实人像摄影',
    'photo.style.cinematic': '电影剧照',
    'photo.style.anime': '二次元插画',
    'photo.style.oil': '古典油画',
    'photo.style.watercolor': '水彩插画',
    'photo.style.ink': '水墨人物',
    'photo.generate': 'AI 生成照片',
    'photo.generating': '正在生成…',
    'photo.generatingHint': '生图通常需要 10–60 秒，完成后会自动保存并设为卡片封面。',
    'photo.generated': 'AI 照片已生成并设为封面',
    'photo.failed': '生成照片失败：{message}',
    'photo.safeNote': '已脱敏的外观摘要：{traits}',
    'photo.galleryTitle': '照片',
    'photo.aiCover': 'AI 封面',
    'photo.originalCover': '原图封面',
    'photo.noCover': '未设置封面',
    'photo.empty': '还没有照片。可以点上方「AI 生成照片」，或通过导入原卡带来自带图片。',
    'photo.aiLabel': 'AI 生成',
    'photo.isCover': '当前封面',
    'photo.makeCover': '设为封面',
    'photo.original': '原图',
    'photo.originalDesc': '卡自带原图',
    'photo.useOriginal': '用原图作封面',
    'photo.delete': '删除这张生成照片',
    'photo.deleteConfirm': '确定删除「{name}」的这张 AI 生成照片吗？删除后不可恢复；如果它是封面，会回退到原图或无封面。',
    'photo.deleted': '已删除生成照片',
    'photo.coverSaved': '封面已切换',
    'photo.actionFailed': '照片操作失败：{message}',
    'version.intro': '每次保存正文、保存资料或做年龄处理都会形成一个版本；可以自定义版本名，开场时选择用哪个版本。',
    'version.hint': '点「设为当前」会把该版本内容切回角色卡；原始封面、照片和其他版本不会丢。',
    'version.loading': '正在读取版本…',
    'version.loadFailed': '读取版本失败：{message}',
    'version.empty': '还没有版本记录。',
    'version.active': '当前版本',
    'version.saved': '历史版本',
    'version.activeShort': '当前',
    'version.nameLabel': '版本名称',
    'version.namePlaceholder': '给这个版本起个名字',
    'version.rename': '重命名',
    'version.saving': '保存中…',
    'version.renameFailed': '重命名失败：{message}',
    'version.renamed': '版本已重命名为「{name}」',
    'version.activate': '设为当前',
    'version.activating': '切换中…',
    'version.isActive': '正在使用',
    'version.activated': '已切换到版本「{name}」',
    'version.activateFailed': '切换版本失败：{message}',
    'version.activeNote': '当前角色卡内容来自这个版本；在开场页选择其他版本时也会先切到这里。',
    'version.created': '已形成版本「{name}」',
    'version.savedToast': '已保存，并形成版本「{name}」',
    'version.source.initial': '初始快照',
    'version.source.cardEdit': '保存正文',
    'version.source.dataEdit': '保存资料',
    'version.source.sanitize': '年龄/幼态词处理',
    'version.source.openingAi': 'AI 新开场',
    'version.source.edit': '编辑保存',
    'photo.coverPickerTitle': '封面选择',
    'photo.coverPickerHint': '点选卡自带原图，或之前任意一张 AI 生成图。只切换当前封面，不删除任何图片。',
    'photo.originalChoice': '原始封面',
    'photo.originalChoiceDesc': '卡自带原图',
    'photo.aiChoice': 'AI 第 {n} 张',
    'photo.aiChoiceDesc': '{style} · {time}',
    'photo.historyTitle': 'AI 生成记录',
    'photo.activeChoice': '当前封面',
    'photo.switchHint': '点击切换到这个封面',
    'sanitize.all': '年龄 / 幼态词',
    'sanitize.allTip': '勾选「年龄」和/或「幼态词」后处理全部可处理角色卡；默认只处理年龄，幼态词先不改。先预览再确认，原文件自动备份。',
    'sanitize.single': '年龄 / 幼态词',
    'sanitize.singleTip': '只处理这张卡：默认只改未成年年龄，幼态词默认不勾选。有未保存修改时请先保存。',
    'sanitize.optionsTitle': '选择要处理的内容',
    'sanitize.optionsAll': '批量处理全部可处理角色卡',
    'sanitize.optionsSingle': '只处理「{name}」',
    'sanitize.ageLabel': '年龄（默认勾选）',
    'sanitize.ageDesc': '把未满 18 岁的数字年龄和「未成年」状态改为 18 岁及以上或非未成年表述；保留年龄差，18 岁及以上年龄不变。',
    'sanitize.termsLabel': '幼态词（可选，默认不改）',
    'sanitize.termsDesc': '只做词级替换，去掉过分幼态的用词；娇小体型、性格、语言习惯、爱好、身份和其他原文都保留。',
    'sanitize.termsPolicy': '幼态词按词替换，不整段改写：萝莉→娇小女性、萝莉音→清亮偏高声线、萝莉控→娇小女性爱好者。',
    'sanitize.ageOnly': '仅年龄',
    'sanitize.both': '年龄 + 幼态词',
    'sanitize.termsOnly': '仅幼态词',
    'sanitize.preview': '预览并继续',
    'sanitize.cancel': '取消',
    'sanitize.needOption': '至少勾选一项',
    'sanitize.working': '处理中…',
    'sanitize.confirmAll': '已勾选：{mode}。\n将扫描 {scanned} 张角色卡：{changed} 张需要改动（约 {replacements} 处），{unchanged} 张无需改动。\n受保护的 {skipped} 张不会读取或改动；旧文件会先备份。继续吗？',
    'sanitize.confirmSingle': '已勾选：{mode}。\n将把「{name}」里 {count} 处按所选方式改写，其余设定保持不动；旧文件会先备份。继续吗？',
    'sanitize.none': '这张卡按当前勾选没有需要处理的内容。',
    'sanitize.noneAll': '全部可处理角色卡按当前勾选都没有需要处理的内容。',
    'sanitize.doneSingle': '已按「{mode}」处理这张卡：{count} 处改动，旧文件已备份。',
    'sanitize.doneAll': '已按「{mode}」完成：{changed} 张有改动（{replacements} 处），{unchanged} 张无需改动；跳过 {skipped} 张受保护卡。旧文件已备份。',
    'sanitize.partial': '处理完成，但有 {failed} 张失败；其余卡片已保存，可查看日志后单独重试。',
    'sanitize.failed': '处理失败：{message}',
    'sanitize.dirty': '有未保存修改，请先保存或撤销后再处理',
    'sanitize.migrated': '卡名里的幼态词已替换，开场选择和对话记录已随新卡名迁移',
    'sanitize.undo': '回退上次处理',
    'sanitize.undoTip': '一键撤销最近一次年龄/幼态词处理：恢复处理前的文件；若改过卡名，也恢复原目录名并迁回开场与对话记录。处理后又被手改的文件不会被覆盖。',
    'sanitize.undoing': '正在回退…',
    'sanitize.undoNone': '没有可回退的处理记录',
    'sanitize.undone': '已回退上次处理：恢复 {cards} 张卡、{files} 个文件。',
    'sanitize.undoFailed': '回退失败：{message}',
    'toast.contextBindFailed': '上下文资料绑定失败（将回退读卡提示词）：{message}',
    'ctx.button': '资料 / 上下文',
    'ctx.buttonTip': '选择本会话的角色卡版本、世界书、用户人设与常驻指导，并查看本轮实际发送内容',
    'ctx.title': '酒馆资料与上下文',
    'ctx.close': '关闭',
    'ctx.tab.binding': '会话资料',
    'ctx.tab.library': '素材库',
    'ctx.tab.preview': '请求预览',
    'ctx.loading': '正在读取资料与预览…',
    'ctx.loadFailed': '读取失败：{message}',
    'ctx.retry': '重试',
    'ctx.refreshing': '读取中…',
    'ctx.save': '保存并预览',
    'ctx.saving': '保存中…',
    'ctx.saved': '已保存会话资料；下一轮生效',
    'ctx.saveFailed': '保存失败：{message}',
    'ctx.nonTavern': '这个会话尚未绑定酒馆资料；选择一张卡并保存即可开始装配。',
    'ctx.card': '角色卡',
    'ctx.cardNone': '不绑定角色卡',
    'ctx.version': '卡版本',
    'ctx.versionFollow': '跟随当前版本',
    'ctx.versionPinned': '固定版本',
    'ctx.versionsLoading': '正在读取版本…',
    'ctx.embedded': '启用角色卡内嵌世界书',
    'ctx.embeddedHint': '仅当角色卡版本带有 character_book 时生效。关闭后不会注入其中任何条目。',
    'ctx.worldbooks': '独立世界书（可多选）',
    'ctx.worldbooksEmpty': '世界书库为空。可在「素材库」导入 JSON。',
    'ctx.wbDisabled': '库中已停用',
    'ctx.wbEntries': '{count} 条',
    'ctx.persona': '用户人设',
    'ctx.personaNone': '不使用用户人设',
    'ctx.personaOverride': '本会话自定义覆盖',
    'ctx.personaOverrideHint': '覆盖文本只属于本会话，随分支继承复制；清空则等于不使用人设。',
    'ctx.guide': '作者注释 / 常驻指导',
    'ctx.guideEnable': '在本会话启用常驻指导',
    'ctx.guidePlaceholder': '写给模型的常驻指导，例如文风、节奏、禁忌或当前剧情备忘。',
    'ctx.promptPreset': '提示词装配预设',
    'ctx.presetBuiltin': '内置',
    'ctx.presetCustom': '自定义',
    'ctx.presetBlocks': '装配块：{blocks}',
    'ctx.toPreview': '查看请求预览',
    'ctx.library.personas': '用户人设库',
    'ctx.library.personaAdd': '新增人设',
    'ctx.library.personaEdit': '编辑',
    'ctx.library.personaDelete': '删除',
    'ctx.library.personaName': '名称',
    'ctx.library.personaDesc': '说明（可选）',
    'ctx.library.personaText': '人设正文',
    'ctx.library.personaSave': '保存人设',
    'ctx.library.personaSaved': '人设已保存：{name}',
    'ctx.library.personaDeleted': '已删除人设',
    'ctx.library.personaEmpty': '还没有用户人设。',
    'ctx.library.personaNeedName': '人设名称不能为空',
    'ctx.library.worldbooks': '独立世界书库',
    'ctx.library.wbImport': '导入世界书 JSON',
    'ctx.library.wbEdit': '编辑',
    'ctx.library.wbExport': '导出',
    'ctx.library.wbDelete': '删除',
    'ctx.library.wbEnable': '启用',
    'ctx.library.wbDisable': '停用',
    'ctx.library.wbEmpty': '还没有导入独立世界书。',
    'ctx.library.wbSaved': '世界书已保存：{name}',
    'ctx.library.wbImported': '已导入世界书：{name}',
    'ctx.library.wbDeleted': '已删除世界书',
    'ctx.library.wbEnabled': '世界书状态已更新',
    'ctx.library.wbName': '世界书名称',
    'ctx.library.wbDesc': '说明（可选）',
    'ctx.library.wbEnabledLabel': '库级启用',
    'ctx.library.wbJson': '世界书 JSON（保留未知字段）',
    'ctx.library.wbSave': '保存世界书',
    'ctx.library.wbCancel': '取消',
    'ctx.library.wbBadJson': 'JSON 解析失败：{message}',
    'ctx.library.wbNeedJson': '请粘贴世界书 JSON 对象',
    'ctx.library.wbExportFailed': '导出失败：{message}',
    'ctx.library.wbImportBad': '世界书文件不是合法 JSON：{message}',
    'ctx.library.presets': '提示词装配预设',
    'ctx.library.presetsHint': '内置预设只读，可在「会话资料」里选择；自定义预设可由 API 保存后在这里选用。',
    'ctx.preview.actual': '最近一次实际发送',
    'ctx.preview.noActual': '本进程还没有捕获到这个会话的实际请求。先发一条消息，再回来查看。',
    'ctx.preview.model': '模型：{model}',
    'ctx.preview.capturedAt': '捕获时间：{time}',
    'ctx.preview.truncated': '请求过大，预览已按 2 MB 上限截断。',
    'ctx.preview.matched': '已核对：快照中的 tavern:context 与装配记录哈希一致。',
    'ctx.preview.unmatched': '注意：这份快照未能与最近一次装配记录匹配（可能尚未注入或被截断），以下以实际请求原文为准。',
    'ctx.preview.messages': '最终消息（{count} 条，按模型实际看到的顺序）',
    'ctx.preview.expand': '展开全文',
    'ctx.preview.collapse': '收起',
    'ctx.preview.noMeta': '没有配套的装配解释记录（预览仅显示实际请求原文）。',
    'ctx.preview.pending': '下一轮预测（同一装配函数）',
    'ctx.preview.pendingHint': '输入一句用户发言可预演下一轮的世界书触发；留空则用最近一条用户消息演示。',
    'ctx.preview.pendingInput': '预演用的用户输入（可选）',
    'ctx.preview.pendingRun': '按这句预演',
    'ctx.preview.pendingCurrent': '当前输入：{text}',
    'ctx.preview.pendingEmpty': '当前绑定不会产生任何注入文字。',
    'ctx.preview.pendingText': '装配出的注入文字（{tokens} tokens，{chars} 字符）',
    'ctx.preview.breakdown': '世界书与预算（已用 {used} / 预算 {budget} tokens）',
    'ctx.preview.active': '已生效条目（{count}）',
    'ctx.preview.skipped': '未生效条目（{count}）',
    'ctx.preview.sources': '来源',
    'ctx.preview.noActive': '没有命中任何世界书条目。',
    'ctx.preview.noSkipped': '没有被跳过的条目。',
    'ctx.preview.reasons': '命中原因：{reasons}',
    'ctx.preview.skippedReason': '跳过原因：{reason}',
    'ctx.preview.round': '第 {round} 轮',
    'ctx.preview.tokens': '{tokens} tok',
    'ctx.preview.warnings': '提示（{count}）',
    'ctx.preview.blocks': '装配块顺序',
    'ctx.preview.blockOn': '已纳入',
    'ctx.preview.blockOff': '预设关闭',
    'ctx.preview.blockEmpty': '无内容',
    'ctx.preview.persona': '人设：{value}',
    'ctx.preview.sourceLibrary': '来自人设库',
    'ctx.preview.guideOn': '常驻指导：已启用',
    'ctx.preview.guideOff': '常驻指导：未启用',
    'ctx.preview.cardInfo': '角色卡：{name}（{version}）',
    'ctx.preview.noCard': '未绑定角色卡',
    'ctx.preview.reload': '刷新预览',
    'ctx.preview.tavernSection': 'tavern:context 注入段',
    'ctx.preview.unavailable': '读取失败；旧版 Host 可能尚未加载 M1 路由（/api/tavern/context/*）。',
    "story.button": "消息 / 记忆",
    "story.buttonTip": "逐楼重写、改写输入或角色回复、续写当前分支，并管理本分支的笔记、事实、世界变化与检索",
    "story.title": "消息操作与分支记忆",
    "story.close": "关闭",
    "story.tab.messages": "消息操作",
    "story.tab.memory": "笔记与检索",
    "story.loading": "正在读取本会话的楼层与分支…",
    "story.failed": "操作失败：{message}",
    "story.refresh": "刷新",
    "story.branchInfo": "当前分支：{sessionId} · 来源 {parent} @ 切点 {cut}",
    "story.branchRoot": "原始分支（没有父分支记录）",
    "story.guidancePending": "本分支还有一次性重写指导未发送。",
    "story.floor": "第 {floor} 楼 · turn {turn}",
    "story.roleUser": "我的输入",
    "story.roleAssistant": "角色回复",
    "story.status.completed": "已完成",
    "story.status.running": "生成中 / 未收尾",
    "story.status.failed": "失败",
    "story.status.interrupted": "已中断（半截权威回复）",
    "story.status.incomplete": "无回复",
    "story.status.pending": "等待发送",
    "story.status.accepted": "已受理",
    "story.status.cancelled": "已取消",
    "story.noFloors": "还没有可操作的楼层；先发送一条消息。",
    "story.action.regenerate": "重写这一楼",
    "story.action.editUser": "改我的输入",
    "story.action.editAssistant": "改角色回复后续写",
    "story.action.continue": "续写当前分支",
    "story.action.cancelRun": "取消生成",
    "story.action.retrySend": "重试发送",
    "story.warnFailed": "上次操作失败，原分支未受影响。{message}",
    "story.continueHint": "非破坏续写：从当前末尾复制到新分支，再追加续写指令；原分支保留。",
    "story.guidance": "可选指导意见（只对本次重写/续写生效，不写入长期绑定）",
    "story.guidancePlaceholder": "例如：更克制一些，多写动作与环境，不要推进太快。",
    "story.editUserLabel": "修改后的我的输入",
    "story.editAssistantLabel": "修订后的角色回复正文",
    "story.editAssistantHint": "DSH 0.3.0 不提供改写历史助手事件的 API；新分支保留原提问，并把你的修订正文作为作者指定的上一轮回复交给模型接着写。修订稿不会伪装成权威 assistant 事件。",
    "story.regenerateHint": "从这一楼之前的切点复制成新分支，再以同样输入（可带一次性指导）重新生成。原分支不动。",
    "story.editUserHint": "从这一楼之前的切点复制成新分支，以修改后的输入重新生成；原分支原句保留。",
    "story.confirmRun": "执行并打开新分支",
    "story.stage.fork": "创建分支失败",
    "story.stage.send": "分支已创建，但发送未被受理",
    "story.stage.accepted": "新分支已受理生成",
    "story.stage.failed": "操作失败",
    "story.stage.cancelled": "已请求取消生成",
    "story.stage.running": "生成中",
    "story.stage.generate": "生成失败（模型 / 上游）",
    "story.variants": "旧回复版本（‹ n/m ›）",
    "story.variantOriginal": "原回复",
    "story.variantGenerated": "分支 {n} · {label}",
    "story.variantCurrent": "当前查看",
    "story.variantOpen": "切换到此版本",
    "story.variantPrev": "上一版本",
    "story.variantNext": "下一版本",
    "story.variantPosition": "{index}/{count}",
    "story.variantHint": "每个版本都是独立的 DSH 权威分支会话；切换只是打开对应会话，不覆盖历史。",
    "story.memory.title": "本分支记忆（笔记 / 事实 / 世界变化 / 摘要）",
    "story.memory.add": "新增条目",
    "story.memory.edit": "编辑",
    "story.memory.delete": "删除",
    "story.memory.save": "保存记忆",
    "story.memory.cancel": "取消",
    "story.memory.kind": "类型",
    "story.memory.kind.note": "笔记",
    "story.memory.kind.fact": "事实",
    "story.memory.kind.world": "世界变化",
    "story.memory.kind.summary": "摘要（须可追溯来源）",
    "story.memory.entryTitle": "标题（可选）",
    "story.memory.text": "正文",
    "story.memory.tags": "标签（逗号分隔，可选）",
    "story.memory.refs": "来源引用（每行：楼层叙事顺序或 seq | 原文摘录）",
    "story.memory.refsPlaceholder": "例如：3|她承认自己怕黑",
    "story.memory.refsHint": "摘要必须填写至少一条来源引用；原文历史永远可单独检索，不把摘要当唯一记忆。",
    "story.memory.empty": "本分支还没有记忆条目。",
    "story.memory.saved": "记忆已保存",
    "story.memory.deleted": "记忆已删除",
    "story.memory.needText": "正文不能为空",
    "story.memory.introduced": "加入于 seq {seq}",
    "story.search.title": "检索本分支记忆与历史原文",
    "story.search.placeholder": "输入关键词或一句话，支持中文二元组与英文 BM25",
    "story.search.run": "检索",
    "story.search.running": "检索中…",
    "story.search.empty": "输入关键词后检索；命中会标明来自记忆还是历史原文以及 seq / 楼层。",
    "story.search.noHits": "没有命中。",
    "story.search.memoryHits": "记忆命中（{count}）",
    "story.search.historyHits": "历史原文命中（{count}）",
    "story.search.sourceMemory": "记忆",
    "story.search.sourceHistory": "历史原文",
    "story.search.score": "分数 {score}",
    "story.search.terms": "命中词：{terms}",
    "story.search.expand": "展开原文",
    "story.search.collapse": "收起",
    "story.search.refs": "来源：{refs}",
    "story.search.summaryWarn": "摘要命中，请按来源引用回查原文核对。",
  }

  const en = {
    'tab.title': 'Tavern',
    'footer.label': 'Tavern',
    'footer.tooltip': 'Open the tavern character-card panel',
    'guide.title': 'Tavern character cards',
    'guide.description': 'Browse loaded character cards and start a roleplay with the tavern preset',
    'panel.cardsCount': '{count} cards',
    'panel.import': 'Import card',
    'panel.importTip': 'Pick PNG / JSON character cards, or a .zip archive holding several cards (SillyTavern V1 / V2 / V3)',
    'panel.refresh': 'Refresh cards',
    'panel.loading': 'Reading character cards…',
    'panel.error': 'Failed to load: {message}',
    'panel.retry': 'Retry',
    'panel.emptyTitle': 'No character cards yet',
    'panel.emptyDesc': 'Use Import card and pick PNG / JSON character cards, or a .zip archive holding several cards.',
    'panel.presetOn': 'Start preset: {name} ({id})',
    'panel.presetOff': 'Tavern presets are switched off in Settings',
    'panel.presetMissing': 'Preset {id} is unavailable',
    'panel.presetNoWs': 'Workspace {path} was not found',
    'panel.presetFallback': 'No workspace preset assigned; falling back to {id}',
    'panel.workspaceTag': 'Workspace',
    'card.edit': 'Edit / ask AI to supplement or modify',
    'card.opening': 'Choose an opening and start',
    'card.openingBadge': 'Alt {n}',
    'card.export': 'Export character card',
    'card.noTags': 'No tags',
    'card.defaultOpening': 'Default opening',
    'card.altOpening': 'Alt opening {n}',
    'card.openingsCount': '{count} openings',
    'card.starting': 'Starting…',
    'card.a11yEdit': 'Edit {name}',
    'card.a11yOpening': 'Choose an opening for {name}',
    'card.a11yExport': 'Export {name}',
    'card.a11yStart': 'Start a tavern chat with {name}',
    'toast.imported': 'Imported "{name}"',
    'toast.saved': 'Saved card.md',
    'toast.exported': 'Exported {filename}',
    'toast.exportedRebuilt': 'Original card file is gone; exported a V2 JSON rebuilt from card.md: {filename}',
    'toast.openingSaved': 'Opening set to {opening}',
    'toast.presetsOff': 'Tavern presets are switched off in Settings → Tavern',
    'toast.noWorkspace': 'Tavern workspace not found: {path}',
    'toast.presetUnavailable': 'Preset {id} is unavailable; cannot start with the tavern preset',
    'toast.startFailed': 'Could not start: {message}',
    'toast.importFailed': 'Import failed: {message}',
    'toast.saveFailed': 'Save failed: {message}',
    'toast.exportFailed': 'Export failed: {message}',
    'toast.openingFailed': 'Could not save the opening: {message}',
    'toast.unsupportedFile': 'Only PNG / JSON character cards or a .zip archive are supported',
    'toast.importedArchive': 'Imported {count} character cards from the archive',
    'toast.importedArchivePartial': 'Imported {count} character cards from the archive; {failed} file(s) failed: {first}',
    'toast.importedArchiveNone': 'No character card could be imported from the archive; {failed} file(s) failed to parse: {first}',
    'editor.title': 'Edit character card',
    'editor.subtitle': '{name} · whole card',
    'editor.aiTitle': 'AI edit',
    'editor.modeSupplement': 'AI supplement',
    'editor.modeModify': 'AI modify',
    'editor.instructionSupplement': 'What to focus on (optional), e.g. flesh out speech style and example dialogue',
    'editor.instructionModify': 'Describe the change you want, e.g. make the personality warmer outside but keep the profile',
    'editor.aiRunSupplement': 'Ask AI to supplement',
    'editor.aiRunModify': 'Ask AI to modify',
    'editor.aiBusy': 'AI is working; this can take a while…',
    'editor.aiHint': 'AI only puts a draft into the editor below; nothing is written until you click Save. The previous card.md is backed up first.',
    'editor.aiNeedsInstruction': 'Describe the change you want before asking AI to modify',
    'editor.mdLabel': 'card.md source (also editable by hand)',
    'editor.charCount': '{n} chars',
    'editor.dirty': 'Unsaved changes',
    'editor.clean': 'Matches disk',
    'editor.save': 'Save',
    'editor.saving': 'Saving…',
    'editor.back': 'Back to cards',
    'editor.loading': 'Reading card.md…',
    'editor.discardConfirm': 'Discard unsaved changes and go back?',
    'editor.aiPreviewNote': 'AI draft placed below; review it and save. Model: {model}',
    'opening.title': 'Choose opening',
    'opening.subtitle': '{name} · {count} openings',
    'opening.loading': 'Reading openings…',
    'opening.intro': 'Pick a version, then click an opening scene to start playing with it right away. It becomes the current opening and the conversation is recorded on the card.',
    'opening.versionTitle': 'Opening version',
    'opening.versionHint': 'Choose the version to start with; the openings below come from that version. Rename versions under the editor’s Versions tab.',
    'opening.versionSwitchNote': 'This chat will use the selected version and make it the card’s current version.',
    'opening.versionLoading': 'Loading versions and openings…',
    'opening.current': 'In use',
    'opening.saving': 'Starting…',
    'opening.defaultNote': 'This card has no alternate openings, only the default opening.',
    'opening.back': 'Back to cards',
    'openingCreator.button': 'Create new opening',
    'openingCreator.buttonTip': 'Write a brand-new alternate opening with AI',
    'openingCreator.needActive': 'Switch back to the current version first; a new opening is appended to it and becomes a new version.',
    'openingCreator.title': 'Create new opening',
    'openingCreator.hint': 'Write a new opening for “{name}” from your brief. Review the draft first; nothing is written until you save.',
    'openingCreator.loadingModels': 'Loading the model catalog…',
    'openingCreator.modelsFailed': 'Could not load models: {message}',
    'openingCreator.provider': 'Model provider',
    'openingCreator.model': 'Model',
    'openingCreator.noModels': 'No model available',
    'openingCreator.preset': 'Writing preset: {id}',
    'openingCreator.presetReady': 'Loaded',
    'openingCreator.presetMissing': 'Built-in preset unavailable: reinstall or update the Tavern plugin.',
    'openingCreator.instruction': 'Brief for the new opening',
    'openingCreator.placeholder': 'e.g. A quiet rainy night at the top of the lighthouse; she has just finished tending the lamp when you arrive early. Restrained tone with a hint of warmth.',
    'openingCreator.generate': 'Generate opening',
    'openingCreator.regenerate': 'Regenerate',
    'openingCreator.generating': 'AI is writing…',
    'openingCreator.waiting': 'Calling the selected model; this usually takes from a dozen seconds to a minute.',
    'openingCreator.generated': 'Draft generated ({model} · preset {preset}). Edit it if needed, then save.',
    'openingCreator.preview': 'Opening draft (editable)',
    'openingCreator.saveHint': 'Saving appends it as an alternate opening, writes the current version and creates a new version automatically. The default opening and older versions stay intact.',
    'openingCreator.save': 'Save as new opening',
    'openingCreator.saving': 'Saving…',
    'openingCreator.saved': 'Saved as {opening} and created version “{version}”',
    'openingCreator.failed': 'Generation failed: {message}',
    'openingCreator.saveFailed': 'Save failed: {message}',
    'header.backTavern': 'Back to Tavern',
    'header.backOpening': 'Back to openings',
    'header.backConversations': 'Back to card chats',
    'header.backEdit': 'Back to card editor',
    'rewind.button': 'Rewind chat',
    'rewind.buttonTip': 'Rewind to the previous turn end or any checkpoint, then reply again in a new branch',
    'rewind.title': 'Rewind to an earlier point',
    'rewind.hint': 'The original chat is never deleted. A new branch is forked at the selected checkpoint and the original stays in the list.',
    'rewind.loading': 'Loading conversation checkpoints…',
    'rewind.loadFailed': 'Could not load checkpoints: {message}',
    'rewind.none': 'This chat has no rollback point yet.',
    'rewind.quick': 'Rewind to previous turn end',
    'rewind.quickHint': 'Drop the last turn and continue from the last normal ending',
    'rewind.choose': 'Or choose another checkpoint',
    'rewind.start': 'Start of chat',
    'rewind.startHint': 'Back to before the first user message',
    'rewind.turn': 'End of turn {turn}',
    'rewind.nextPrompt': 'Next original message: {text}',
    'rewind.selected': 'Selected',
    'rewind.promptLabel': 'New message to send after rewinding (editable)',
    'rewind.promptPlaceholder': 'Type what you want to say instead; or leave empty and click “Rewind only”.',
    'rewind.only': 'Rewind only',
    'rewind.send': 'Rewind and send',
    'rewind.working': 'Creating branch…',
    'rewind.sending': 'Sending…',
    'rewind.cancel': 'Cancel',
    'rewind.failed': 'Rewind failed: {message}',
    'rewind.sendFailed': 'The new branch was created, but sending the message failed: {message}. Edit it and click “Rewind only” to open that branch.',
    'settings.label': 'Tavern',
    'settings.title': 'Tavern plugin',
    'settings.intro': 'One plugin carries every tavern capability: the right-sidebar character-card panel plus four independently switchable features below. Changes take effect immediately and are stored in the Host file tavern-plugin/state.json.',
    'settings.featuresTitle': 'Feature switches',
    'settings.featuresHint': 'Turning one off only disables its own behavior. Other features stay on and no character card is rewritten.',
    'settings.presets.title': 'Tavern presets and card prep',
    'settings.presets.desc': 'Provides the Tavern Play and Tavern Prep presets. When off, neither the panel nor manual creation may use these presets; roleplays already running are unaffected.',
    'settings.render.title': 'Layered reply formatting',
    'settings.render.desc': 'Only inside tavern-play sessions, renders structured replies as layered prose, status panels, feeds and choices. Other presets, reasoning text and ordinary replies are left untouched.',
    'settings.scene.title': 'Character-card scene background',
    'settings.scene.desc': 'When a tavern chat has read a character card, paints that chat column with a blurred mood background and a sharp figure. Leaves the native look when no usable art exists.',
    'settings.handoff.title': 'Opening model handoff',
    'settings.handoff.desc': 'A new tavern-play session reads the card and runs tools with the opening model first, then switches once to the continuation model for prose after the first tool result or first turn. Off by default; choose both models under Relay models below.',
    'settings.saving': 'Saving…',
    'settings.saveFailed': 'Save failed: {message}',
    'settings.loadFailed': 'Failed to load: {message}',
    'settings.loading': 'Loading…',
    'settings.retry': 'Retry',
    'settings.aiTitle': 'AI editing model',
    'settings.aiDesc': 'Model used by AI supplement / modify. "Follow DSH default" uses the catalog default; any AI result is only a draft until you click Save.',
    'settings.aiProvider': 'Provider',
    'settings.aiModel': 'Model',
    'settings.aiAuto': 'Follow DSH default (pick an available model)',
    'settings.aiPickProvider': 'Pick a provider first',
    'settings.aiEffective': 'Effective now: {name}',
    'settings.aiNone': 'No model catalog is available; configure a model in DSH first.',
    'settings.aiSaved': 'AI model choice saved',
    'settings.workspaceTitle': 'Tavern workspace and preset',
    'settings.workspaceCurrent': 'Start workspace: {path}',
    'settings.workspacePreset': 'Preset used: {name} ({id})',
    'settings.workspaceAssigned': 'Assigned to this workspace in Workspace presets; the panel passes it explicitly when starting.',
    'settings.workspaceFallback': 'This workspace has no assigned preset; falling back to {id}.',
    'settings.workspaceUnknown': 'This directory is not a DSH workspace yet, so the tavern panel cannot start a session from it.',
    'settings.workspaceMissing': 'Preset {id} is not loaded or is broken.',
    'settings.workspaceOff': 'Tavern presets are currently switched off, so no roleplay session will be created.',
    'settings.workspaceNote': 'To change the workspace or its preset, keep using DSH Workspace presets; the tavern panel picks it up the next time you start.',
    'settings.cardsCount': '{count} character cards loaded',
    'settings.refresh': 'Refresh state',
    'panel.exportAll': 'Export all',
    'panel.exportAllTip': 'Pack every character card into one ZIP download (with manifest.json)',
    'panel.batch': 'Batch delete',
    'panel.selectAll': 'Select all',
    'panel.selectNone': 'Clear selection',
    'panel.deleteSelected': 'Delete selected ({count})',
    'panel.cancelSelect': 'Cancel',
    'panel.selectingHint': 'Click cards to select several; deletion only moves them to the trash folder so you can restore them by hand.',
    'panel.exportingAll': 'Packing…',
    'panel.deleting': 'Deleting…',
    'toast.exportAllDone': 'Exported all {count} character cards: {filename}',
    'toast.exportAllFailed': 'Export all failed: {message}',
    'toast.deleted': 'Deleted {count} character cards (moved to the trash folder; restorable by hand)',
    'toast.deleteFailed': 'Delete failed: {message}',
    'toast.aiFailed': 'AI request failed: {message}',
    'delete.confirm': 'Delete the {count} selected character cards? They disappear from the tavern panel and are moved to the trash folder on disk, where you can restore them by hand.',
    'card.selectMark': 'Select',
    'card.a11ySelect': 'Select {name}',
    'settings.entriesTitle': 'Tavern entry locations',
    'settings.entriesDesc': 'Choose where a Tavern entry appears. Pick any combination, at least one. Turning one off only hides that entry; it never removes the right-sidebar tab itself.',
    'settings.entry.leftNav': 'Left sidebar navigation',
    'settings.entry.leftNavDesc': 'Same column as Plugins; opens the full card panel in the main area.',
    'settings.entry.footer': 'Left sidebar footer',
    'settings.entry.footerDesc': 'Small button beside Settings that opens the Tavern tab in the right sidebar from any session.',
    'settings.entry.guide': 'Right sidebar guide',
    'settings.entry.guideDesc': 'The Tavern character-cards card shown in the right sidebar guide page.',
    'settings.entriesSaved': 'Entry locations saved',
    'settings.entriesNeedOne': 'Keep at least one Tavern entry',
    'card.conversations': 'Chats',
    'card.conversationsTip': 'View and manage opening conversations for this card',
    'card.a11yConversations': 'Manage chats for {name} ({count})',
    'conv.title': 'Card conversations',
    'conv.subtitle': '{name} · {count} opening conversations',
    'conv.intro': 'Every opening started from this card is recorded here. Open one to continue, move it up or down, or delete it.',
    'conv.emptyTitle': 'No opening conversations yet',
    'conv.emptyDesc': 'Click the card, or use the clapperboard to pick an opening scene and start directly. Every start is recorded here.',
    'conv.open': 'Open conversation',
    'conv.createdAt': 'Created {time}',
    'conv.session': 'Session {id}',
    'conv.moveUp': 'Move up',
    'conv.moveDown': 'Move down',
    'conv.deleteLabel': 'Delete conversation',
    'conv.deleteConfirm': 'Delete this conversation for “{name}”?\nOpening: {opening}\nThe DSH session is archived at the same time and the entry is removed from the card.',
    'conv.deleting': 'Deleting…',
    'conv.loading': 'Working…',
    'conv.openFailed': 'Could not open the conversation: {message}',
    'conv.deleteFailed': 'Could not delete the conversation: {message}',
    'conv.reorderFailed': 'Could not reorder conversations: {message}',
    'conv.reorderSaved': 'Conversation order updated',
    'conv.deleted': 'Conversation deleted and its DSH session archived',
    'conv.archiveWarn': 'Removed the record from the card, but archiving the DSH session failed: {message}',
    'conv.unavailable': 'This client cannot archive DSH sessions; only the card record was removed.',
    'toast.conversationAdded': 'Started with {opening}; the conversation is now recorded on the card',
    'toast.conversationRecordFailed': 'Conversation started, but recording it on the card failed: {message}',
    'opening.startFailed': 'Could not start the opening: {message}',
    'opening.starting': 'Starting…',
    'settings.handoffTitle': 'Relay models',
    'settings.handoffLead': 'Choose the opening model (card reading and tool steps) and the continuation model (takes over for prose after the first tool result or first turn). Saved choices apply to newly created tavern-play sessions; sessions already running keep their routes.',
    'settings.handoffOpening': 'Opening model',
    'settings.handoffOpeningHint': 'Used for reading the card and tool steps',
    'settings.handoffContinue': 'Continuation model',
    'settings.handoffContinueHint': 'Takes over for prose after the first tool result or first turn',
    'settings.handoffEnabledNow': 'Relay is on: saved routes apply to newly created tavern-play sessions.',
    'settings.handoffOffNow': 'Relay is off: configure the models now, then turn on the switch above to use them.',
    'settings.handoffEffort': 'Continuation reasoning effort',
    'settings.handoffSaved': 'Relay models saved; new tavern sessions will use this configuration',
    'settings.handoffCurrent': 'current',
    'effort.off': 'off (lowest / no extra reasoning)',
    'effort.minimal': 'minimal (lowest tier)',
    'effort.low': 'low',
    'effort.medium': 'medium',
    'effort.high': 'high',
    'effort.xhigh': 'xhigh',
    'effort.max': 'max',
    'editor.tabsLabel': 'Character card contents',
    'editor.tabMarkdown': 'Markdown',
    'editor.tabPersona': 'Character',
    'editor.tabWorld': 'World tree / lorebook',
    'editor.tabOpening': 'Openings',
    'editor.tabData': 'Data / state',
    'editor.tabVersions': 'Versions',
    'editor.tabPhotos': 'Photos',
    'editor.personaIntro': 'Edit the character sections of card.md here: identity, personality, speaking style, scenario and constraints. They share the same source as the raw Markdown and are saved together.',
    'editor.worldIntro': 'Edit the world view and setting section of the card (the world tree / lorebook). All expanded entry titles and content from import stay in this section and can be rewritten as a whole.',
    'editor.openingIntro': 'Edit the first message and alternate openings here. If alternates come from meta.json alternateGreetings, change them under Data / state instead.',
    'editor.noPersona': 'This card.md has no character sections yet. Switch to Markdown to add them, or use AI supplement.',
    'editor.noWorld': 'This card.md has no world view / lorebook section yet. Switch to Markdown to add it, or use AI supplement.',
    'editor.noOpening': 'This card.md has no opening sections yet. Switch to Markdown to add them.',
    'data.intro': 'Edit the whole card metadata, role-play state, and any other text resources in the card folder. JSON is validated before saving and old files are backed up first.',
    'data.metaTitle': 'Metadata',
    'data.metaDesc': 'meta.json: name, tags, creator notes, alternate greetings, cover pointer and more.',
    'data.stateTitle': 'Character / role-play state',
    'data.stateDesc': 'state.json: name, affection, mood, location, scene, flags, notes, turn count and other changing state.',
    'data.otherDesc': 'Other text resource in the card folder.',
    'data.loading': 'Loading every part of the character card…',
    'data.loadFailed': 'Could not load card data: {message}',
    'data.missing': 'Not created yet',
    'data.dirtyCount': '{count} file(s) with unsaved changes',
    'data.save': 'Save all changes',
    'data.saved': 'Saved {count} file(s)',
    'data.savedNote': 'Saved {count} file(s); old files were backed up.',
    'data.saveFailed': 'Could not save: {message}',
    'photo.loading': 'Loading photos…',
    'photo.loadFailed': 'Could not load photos: {message}',
    'photo.aiTitle': 'Generate a character photo with AI',
    'photo.aiIntro': 'Auto-reviews the current persona before generating. Sensitive content is filtered out first. Student or underage-coded personas are no longer hard-rejected: other violent or sexual elements are dropped and a safe, age-appropriate, fully clothed campus portrait template is used instead (female student for a female persona, male student for a male persona). Other personas keep only concrete appearance descriptors such as face, hair, clothing, accessories and temperament.',
    'photo.style': 'Visual style',
    'photo.style.photo': 'Realistic portrait photography',
    'photo.style.cinematic': 'Cinematic still',
    'photo.style.anime': 'Anime illustration',
    'photo.style.oil': 'Classical oil portrait',
    'photo.style.watercolor': 'Watercolor illustration',
    'photo.style.ink': 'Ink-wash portrait',
    'photo.generate': 'Generate photo',
    'photo.generating': 'Generating…',
    'photo.generatingHint': 'Generation usually takes 10–60 seconds; the result is saved and set as the card cover automatically.',
    'photo.generated': 'AI photo generated and set as cover',
    'photo.failed': 'Photo generation failed: {message}',
    'photo.safeNote': 'Sanitized appearance summary: {traits}',
    'photo.galleryTitle': 'Photos',
    'photo.aiCover': 'AI cover',
    'photo.originalCover': 'Original cover',
    'photo.noCover': 'No cover',
    'photo.empty': 'No photos yet. Use Generate photo above, or import an original card that already carries artwork.',
    'photo.aiLabel': 'AI generated',
    'photo.isCover': 'Current cover',
    'photo.makeCover': 'Set as cover',
    'photo.original': 'Original artwork',
    'photo.originalDesc': 'Artwork shipped with the card',
    'photo.useOriginal': 'Use original as cover',
    'photo.delete': 'Delete this generated photo',
    'photo.deleteConfirm': 'Delete this AI-generated photo for “{name}”? This cannot be undone; if it is the cover, the card falls back to the original artwork or no cover.',
    'photo.deleted': 'Generated photo deleted',
    'photo.coverSaved': 'Cover updated',
    'photo.actionFailed': 'Photo action failed: {message}',
    'version.intro': 'Every save of the card text or data, and every age pass, creates a version. Name versions however you like and choose one when starting an opening.',
    'version.hint': '“Use this version” switches the card back to that snapshot; original artwork, photos and other versions stay intact.',
    'version.loading': 'Loading versions…',
    'version.loadFailed': 'Could not load versions: {message}',
    'version.empty': 'No versions recorded yet.',
    'version.active': 'Current version',
    'version.saved': 'Saved version',
    'version.activeShort': 'current',
    'version.nameLabel': 'Version name',
    'version.namePlaceholder': 'Name this version',
    'version.rename': 'Rename',
    'version.saving': 'Saving…',
    'version.renameFailed': 'Rename failed: {message}',
    'version.renamed': 'Version renamed to “{name}”',
    'version.activate': 'Use this version',
    'version.activating': 'Switching…',
    'version.isActive': 'In use',
    'version.activated': 'Switched to version “{name}”',
    'version.activateFailed': 'Could not switch version: {message}',
    'version.activeNote': 'The card currently uses this version; choosing another one on the opening screen switches here first.',
    'version.created': 'Version “{name}” created',
    'version.savedToast': 'Saved as version “{name}”',
    'version.source.initial': 'Initial snapshot',
    'version.source.cardEdit': 'Card text saved',
    'version.source.dataEdit': 'Card data saved',
    'version.source.sanitize': 'Age / wording pass',
    'version.source.openingAi': 'AI new opening',
    'version.source.edit': 'Edit saved',
    'photo.coverPickerTitle': 'Choose cover',
    'photo.coverPickerHint': 'Pick the original artwork or any previous AI-generated image. This only changes the active cover and never deletes an image.',
    'photo.originalChoice': 'Original cover',
    'photo.originalChoiceDesc': 'Artwork shipped with the card',
    'photo.aiChoice': 'AI image {n}',
    'photo.aiChoiceDesc': '{style} · {time}',
    'photo.historyTitle': 'AI generation history',
    'photo.activeChoice': 'Current cover',
    'photo.switchHint': 'Click to use this cover',
    'sanitize.all': 'Age / wording',
    'sanitize.allTip': 'Tick Age and/or minor-coded wording, then process every eligible card. Only Age is on by default; wording is off until you tick it. Preview and confirm first; originals are backed up.',
    'sanitize.single': 'Age / wording',
    'sanitize.singleTip': 'Process only this card: underage ages are selected by default; minor-coded wording stays off until ticked. Save or discard pending edits first.',
    'sanitize.optionsTitle': 'Choose what to rewrite',
    'sanitize.optionsAll': 'Batch process every eligible card',
    'sanitize.optionsSingle': 'Process only “{name}”',
    'sanitize.ageLabel': 'Age (selected by default)',
    'sanitize.ageDesc': 'Rewrite numeric ages below 18 and affirmative minor status into 18+ or non-minor wording. Age gaps and ages already 18+ stay unchanged.',
    'sanitize.termsLabel': 'Minor-coded wording (optional, off by default)',
    'sanitize.termsDesc': 'Word-level replacements only: remove overly infantile wording while keeping petite body type, personality, speech habits, hobbies, identity and all other text.',
    'sanitize.termsPolicy': 'Terms are replaced word by word, never by rewriting passages: 萝莉→娇小女性, 萝莉音→清亮偏高声线, 萝莉控→娇小女性爱好者.',
    'sanitize.ageOnly': 'Age only',
    'sanitize.both': 'Age + wording',
    'sanitize.termsOnly': 'Wording only',
    'sanitize.preview': 'Preview and continue',
    'sanitize.cancel': 'Cancel',
    'sanitize.needOption': 'Select at least one option',
    'sanitize.working': 'Working…',
    'sanitize.confirmAll': 'Selected: {mode}.\nScanning {scanned} cards: {changed} need changes (about {replacements} spots), {unchanged} need nothing.\nThe {skipped} protected card(s) will not be read or modified; old files are backed up first. Continue?',
    'sanitize.confirmSingle': 'Selected: {mode}.\nRewrite {count} spot(s) on “{name}” using the selected options while leaving other settings untouched? Old files are backed up first.',
    'sanitize.none': 'Nothing on this card matches the selected options.',
    'sanitize.noneAll': 'No eligible card has anything to change for the selected options.',
    'sanitize.doneSingle': 'Processed this card with “{mode}”: {count} change(s); old files backed up.',
    'sanitize.doneAll': 'Finished “{mode}”: {changed} card(s) changed ({replacements} spots), {unchanged} unchanged; skipped {skipped} protected card(s). Old files backed up.',
    'sanitize.partial': 'Finished, but {failed} card(s) failed; the rest were saved. Check the log and retry those cards individually.',
    'sanitize.failed': 'Rewrite failed: {message}',
    'sanitize.dirty': 'Save or discard unsaved edits before processing',
    'sanitize.migrated': 'Minor-coded words in the title were replaced; opening choices and chat records moved with the new card name',
    'sanitize.undo': 'Undo last pass',
    'sanitize.undoTip': 'One-click undo of the latest age/wording pass: restores the previous files, original card directory name if it changed, and moves opening choices and chat records back. Files edited by hand after the pass are never overwritten.',
    'sanitize.undoing': 'Undoing…',
    'sanitize.undoNone': 'Nothing to undo',
    'sanitize.undone': 'Undid the last pass: restored {cards} card(s), {files} file(s).',
    'sanitize.undoFailed': 'Undo failed: {message}',
    'toast.contextBindFailed': 'Could not bind session context (falls back to the read-card prompt): {message}',
    'ctx.button': 'Context',
    'ctx.buttonTip': 'Pick this chat’s card version, worldbooks, user persona and standing guide, and inspect what was actually sent',
    'ctx.title': 'Tavern context',
    'ctx.close': 'Close',
    'ctx.tab.binding': 'Session',
    'ctx.tab.library': 'Library',
    'ctx.tab.preview': 'Request preview',
    'ctx.loading': 'Loading materials and preview…',
    'ctx.loadFailed': 'Load failed: {message}',
    'ctx.retry': 'Retry',
    'ctx.refreshing': 'Loading…',
    'ctx.save': 'Save and preview',
    'ctx.saving': 'Saving…',
    'ctx.saved': 'Session context saved; applies from the next turn',
    'ctx.saveFailed': 'Save failed: {message}',
    'ctx.nonTavern': 'This chat has no tavern binding yet. Pick a card and save to start assembly.',
    'ctx.card': 'Character card',
    'ctx.cardNone': 'No card',
    'ctx.version': 'Card version',
    'ctx.versionFollow': 'Follow current version',
    'ctx.versionPinned': 'Pinned version',
    'ctx.versionsLoading': 'Loading versions…',
    'ctx.embedded': 'Enable the card’s embedded worldbook',
    'ctx.embeddedHint': 'Only applies when the selected card version carries character_book. When off, none of its entries are injected.',
    'ctx.worldbooks': 'Standalone worldbooks (multi-select)',
    'ctx.worldbooksEmpty': 'The worldbook library is empty. Import a JSON file under Library.',
    'ctx.wbDisabled': 'disabled in library',
    'ctx.wbEntries': '{count} entries',
    'ctx.persona': 'User persona',
    'ctx.personaNone': 'No user persona',
    'ctx.personaOverride': 'Custom override for this chat',
    'ctx.personaOverrideHint': 'The override belongs to this chat only and is copied into forks; clear it to use no persona.',
    'ctx.guide': 'Author’s note / standing guide',
    'ctx.guideEnable': 'Enable the standing guide in this chat',
    'ctx.guidePlaceholder': 'Standing guidance for the model: style, pacing, red lines or a plot reminder.',
    'ctx.promptPreset': 'Prompt assembly preset',
    'ctx.presetBuiltin': 'built-in',
    'ctx.presetCustom': 'custom',
    'ctx.presetBlocks': 'Blocks: {blocks}',
    'ctx.toPreview': 'Open request preview',
    'ctx.library.personas': 'User persona library',
    'ctx.library.personaAdd': 'New persona',
    'ctx.library.personaEdit': 'Edit',
    'ctx.library.personaDelete': 'Delete',
    'ctx.library.personaName': 'Name',
    'ctx.library.personaDesc': 'Description (optional)',
    'ctx.library.personaText': 'Persona text',
    'ctx.library.personaSave': 'Save persona',
    'ctx.library.personaSaved': 'Persona saved: {name}',
    'ctx.library.personaDeleted': 'Persona deleted',
    'ctx.library.personaEmpty': 'No user personas yet.',
    'ctx.library.personaNeedName': 'Persona name cannot be empty',
    'ctx.library.worldbooks': 'Standalone worldbook library',
    'ctx.library.wbImport': 'Import worldbook JSON',
    'ctx.library.wbEdit': 'Edit',
    'ctx.library.wbExport': 'Export',
    'ctx.library.wbDelete': 'Delete',
    'ctx.library.wbEnable': 'Enable',
    'ctx.library.wbDisable': 'Disable',
    'ctx.library.wbEmpty': 'No standalone worldbooks imported yet.',
    'ctx.library.wbSaved': 'Worldbook saved: {name}',
    'ctx.library.wbImported': 'Worldbook imported: {name}',
    'ctx.library.wbDeleted': 'Worldbook deleted',
    'ctx.library.wbEnabled': 'Worldbook status updated',
    'ctx.library.wbName': 'Worldbook name',
    'ctx.library.wbDesc': 'Description (optional)',
    'ctx.library.wbEnabledLabel': 'Enabled in library',
    'ctx.library.wbJson': 'Worldbook JSON (unknown fields preserved)',
    'ctx.library.wbSave': 'Save worldbook',
    'ctx.library.wbCancel': 'Cancel',
    'ctx.library.wbBadJson': 'JSON parse failed: {message}',
    'ctx.library.wbNeedJson': 'Paste a worldbook JSON object',
    'ctx.library.wbExportFailed': 'Export failed: {message}',
    'ctx.library.wbImportBad': 'Worldbook file is not valid JSON: {message}',
    'ctx.library.presets': 'Prompt assembly presets',
    'ctx.library.presetsHint': 'Built-in presets are read-only and selectable under Session; custom presets saved through the API appear here.',
    'ctx.preview.actual': 'Last actually sent request',
    'ctx.preview.noActual': 'No request from this chat has been captured in this Host process yet. Send one message and come back.',
    'ctx.preview.model': 'Model: {model}',
    'ctx.preview.capturedAt': 'Captured: {time}',
    'ctx.preview.truncated': 'The request was large; the preview is truncated at 2 MB.',
    'ctx.preview.matched': 'Verified: the tavern:context section in this snapshot matches the assembly record hash.',
    'ctx.preview.unmatched': 'Note: this snapshot could not be matched to the latest assembly record (not injected yet or truncated); the actual request text below is authoritative.',
    'ctx.preview.messages': 'Final messages ({count}, in the order the model saw them)',
    'ctx.preview.expand': 'Expand',
    'ctx.preview.collapse': 'Collapse',
    'ctx.preview.noMeta': 'No assembly explanation accompanies this snapshot (showing the actual request text only).',
    'ctx.preview.pending': 'Next-turn prediction (same assembly function)',
    'ctx.preview.pendingHint': 'Type a user line to preview which worldbook entries it would trigger; leave empty to replay the latest user message.',
    'ctx.preview.pendingInput': 'User input to simulate (optional)',
    'ctx.preview.pendingRun': 'Preview with this input',
    'ctx.preview.pendingCurrent': 'Current input: {text}',
    'ctx.preview.pendingEmpty': 'The current binding produces no injected text.',
    'ctx.preview.pendingText': 'Assembled injected text ({tokens} tokens, {chars} chars)',
    'ctx.preview.breakdown': 'Worldbook and budget (used {used} / budget {budget} tokens)',
    'ctx.preview.active': 'Active entries ({count})',
    'ctx.preview.skipped': 'Inactive entries ({count})',
    'ctx.preview.sources': 'Sources',
    'ctx.preview.noActive': 'No worldbook entry matched.',
    'ctx.preview.noSkipped': 'No entries skipped.',
    'ctx.preview.reasons': 'Matched by: {reasons}',
    'ctx.preview.skippedReason': 'Skipped: {reason}',
    'ctx.preview.round': 'round {round}',
    'ctx.preview.tokens': '{tokens} tok',
    'ctx.preview.warnings': 'Notes ({count})',
    'ctx.preview.blocks': 'Assembly block order',
    'ctx.preview.blockOn': 'included',
    'ctx.preview.blockOff': 'off in preset',
    'ctx.preview.blockEmpty': 'no content',
    'ctx.preview.persona': 'Persona: {value}',
    'ctx.preview.sourceLibrary': 'from library',
    'ctx.preview.guideOn': 'Standing guide: enabled',
    'ctx.preview.guideOff': 'Standing guide: disabled',
    'ctx.preview.cardInfo': 'Card: {name} ({version})',
    'ctx.preview.noCard': 'No card bound',
    'ctx.preview.reload': 'Refresh preview',
    'ctx.preview.tavernSection': 'tavern:context section',
    'ctx.preview.unavailable': 'Load failed; an older Host may not serve the M1 /api/tavern/context/* routes yet.',
    "story.button": "Story / Memory",
    "story.buttonTip": "Per-floor rewrite, edit your input or the character reply and continue, extend the current branch, and keep branch notes/facts/world changes with search",
    "story.title": "Message actions & branch memory",
    "story.close": "Close",
    "story.tab.messages": "Message actions",
    "story.tab.memory": "Notes & search",
    "story.loading": "Loading floors and branch data…",
    "story.failed": "Action failed: {message}",
    "story.refresh": "Refresh",
    "story.branchInfo": "Branch {sessionId} · from {parent} @ cut {cut}",
    "story.branchRoot": "Original branch (no parent record)",
    "story.guidancePending": "A one-shot rewrite guidance is pending on this branch.",
    "story.floor": "Floor {floor} · turn {turn}",
    "story.roleUser": "My input",
    "story.roleAssistant": "Character reply",
    "story.status.completed": "Completed",
    "story.status.running": "Generating / unfinished",
    "story.status.failed": "Failed",
    "story.status.interrupted": "Interrupted (partial authoritative reply)",
    "story.status.incomplete": "No reply",
    "story.status.pending": "Pending send",
    "story.status.accepted": "Accepted",
    "story.status.cancelled": "Cancelled",
    "story.noFloors": "No floors to act on yet. Send a message first.",
    "story.action.regenerate": "Regenerate this floor",
    "story.action.editUser": "Edit my input",
    "story.action.editAssistant": "Revise reply and continue",
    "story.action.continue": "Extend current branch",
    "story.action.cancelRun": "Cancel generation",
    "story.action.retrySend": "Retry send",
    "story.warnFailed": "The last action failed; the source branch is untouched. {message}",
    "story.continueHint": "Non-destructive continuation: copy the current tip into a new branch, then append a continuation instruction. The source stays intact.",
    "story.guidance": "Optional guidance (one-shot for this rewrite/continuation, not saved to long-term binding)",
    "story.guidancePlaceholder": "e.g. Keep it restrained, add more action and setting detail, do not rush the plot.",
    "story.editUserLabel": "Edited user input",
    "story.editAssistantLabel": "Revised character reply text",
    "story.editAssistantHint": "DSH 0.3.0 has no API to edit a historical assistant event. The new branch keeps your original prompt and sends your revised reply as author-supplied previous prose for the model to continue from. It is not disguised as an authoritative assistant event.",
    "story.regenerateHint": "Fork to before this floor, then regenerate from the same input (optional one-shot guidance). The source branch is untouched.",
    "story.editUserHint": "Fork to before this floor and regenerate from the edited input. The original wording remains on the source branch.",
    "story.confirmRun": "Run and open new branch",
    "story.stage.fork": "Branch creation failed",
    "story.stage.send": "Branch created, but send was not accepted",
    "story.stage.accepted": "New branch accepted for generation",
    "story.stage.failed": "Action failed",
    "story.stage.cancelled": "Cancellation requested",
    "story.stage.running": "Generating",
    "story.stage.generate": "Generation failed (model / upstream)",
    "story.variants": "Old reply versions (‹ n/m ›)",
    "story.variantOriginal": "Original reply",
    "story.variantGenerated": "Branch {n} · {label}",
    "story.variantCurrent": "Viewing now",
    "story.variantOpen": "Switch to this version",
    "story.variantPrev": "Previous version",
    "story.variantNext": "Next version",
    "story.variantPosition": "{index}/{count}",
    "story.variantHint": "Every version is a separate authoritative DSH branch session. Switching only opens that session; no history is overwritten.",
    "story.memory.title": "Branch memory (notes / facts / world changes / summaries)",
    "story.memory.add": "Add entry",
    "story.memory.edit": "Edit",
    "story.memory.delete": "Delete",
    "story.memory.save": "Save memory",
    "story.memory.cancel": "Cancel",
    "story.memory.kind": "Kind",
    "story.memory.kind.note": "Note",
    "story.memory.kind.fact": "Fact",
    "story.memory.kind.world": "World change",
    "story.memory.kind.summary": "Summary (must cite sources)",
    "story.memory.entryTitle": "Title (optional)",
    "story.memory.text": "Text",
    "story.memory.tags": "Tags (comma separated, optional)",
    "story.memory.refs": "Source refs (one per line: narrative order or seq | quoted original)",
    "story.memory.refsPlaceholder": "e.g. 3|She admitted she was afraid of the dark",
    "story.memory.refsHint": "A summary needs at least one source reference. Original history is always searchable on its own; summaries are never the only memory.",
    "story.memory.empty": "This branch has no memory entries yet.",
    "story.memory.saved": "Memory saved",
    "story.memory.deleted": "Memory deleted",
    "story.memory.needText": "Text cannot be empty",
    "story.memory.introduced": "Introduced at seq {seq}",
    "story.search.title": "Search this branch memory and original history",
    "story.search.placeholder": "Enter keywords or a sentence; CJK bigrams and English BM25 supported",
    "story.search.run": "Search",
    "story.search.running": "Searching…",
    "story.search.empty": "Search to see hits tagged as branch memory or original history with seq / floor sources.",
    "story.search.noHits": "No hits.",
    "story.search.memoryHits": "Memory hits ({count})",
    "story.search.historyHits": "Original history hits ({count})",
    "story.search.sourceMemory": "Memory",
    "story.search.sourceHistory": "History",
    "story.search.score": "score {score}",
    "story.search.terms": "Matched terms: {terms}",
    "story.search.expand": "Show full text",
    "story.search.collapse": "Collapse",
    "story.search.refs": "Sources: {refs}",
    "story.search.summaryWarn": "Summary hit: verify against its cited original sources.",
  }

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

  function storyStageLabel(t, stage) {
    const known = ['fork', 'send', 'accepted', 'failed', 'cancelled', 'running', 'generate']
    return known.includes(stage) ? t('story.stage.' + stage) : (stage || t('story.stage.failed'))
  }

  function storyStatusLabel(t, status) {
    const known = ['completed', 'running', 'failed', 'interrupted', 'incomplete', 'pending', 'accepted', 'cancelled', 'done']
    if (status === 'done') return t('story.status.completed')
    return known.includes(status) ? t('story.status.' + status) : String(status || '')
  }

  function storyHrefPart(value) {
    return encodeURIComponent(String(value == null ? '' : value))
  }

  function TavernStoryDialog(props) {
    const t = props && typeof props.t === 'function' ? props.t : translate
    const sessionId = props.sessionId
    const onOpenSession = props.onOpenSession
    const [tab, setTab] = useState('messages')
    const [loading, setLoading] = useState(true)
    const [busy, setBusy] = useState('')
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [view, setView] = useState(null)
    const [branch, setBranch] = useState(null)
    const [families, setFamilies] = useState([])
    const [memory, setMemory] = useState([])
    const [lastOp, setLastOp] = useState(null)
    const [editor, setEditor] = useState(null)
    const [memDraft, setMemDraft] = useState(null)
    const [query, setQuery] = useState('')
    const [searching, setSearching] = useState(false)
    const [searchRes, setSearchRes] = useState(null)
    const [expanded, setExpanded] = useState({})
    const aliveRef = useRef(true)

    async function reloadMessages() {
      let fresh = await tavernFetch('/session/messages?sessionId=' + storyHrefPart(sessionId))
      if (!aliveRef.current) return
      let operationInfo = null
      const branchStatus = fresh.branch ? fresh.branch.status : ''
      if (fresh.branch && fresh.branch.operationId && ['running', 'pending', 'accepted', 'failed', 'interrupted'].includes(branchStatus)) {
        try {
          const statusRes = await tavernFetch('/session/ops/status?operationId=' + storyHrefPart(fresh.branch.operationId))
          operationInfo = statusRes && statusRes.operation ? statusRes.operation : null
          if (operationInfo && operationInfo.status !== branchStatus) {
            // 状态查询已把分支/版本族推进到 done/failed/cancelled；重读消息和版本族，避免界面停留在旧 running。
            fresh = await tavernFetch('/session/messages?sessionId=' + storyHrefPart(sessionId))
            if (!aliveRef.current) return
          }
        } catch (e) { /* 状态查询失败不阻塞消息显示，下次轮询/刷新再试 */ }
      }
      setView(fresh)
      setBranch(fresh.branch || null)
      setFamilies(Array.isArray(fresh.families) ? fresh.families : [])
      setMemory(Array.isArray(fresh.memory) ? fresh.memory : [])
      if (operationInfo) setLastOp(operationInfo)
      setLoading(false)
    }

    useEffect(function () {
      aliveRef.current = true
      setLoading(true)
      reloadMessages().catch(function (err) {
        if (!aliveRef.current) return
        setLoading(false)
        setError(err && err.message ? err.message : String(err))
      })
      return function () { aliveRef.current = false }
    }, [sessionId])

    // 分支在生成中时轮询 Host 状态：完成后自动收敛为 done，失败/取消也能在界面显示，不永久停在「生成中」。
    const pollStatus = branch ? branch.status : ''
    const pollOperationId = branch && branch.operationId ? branch.operationId : ''
    useEffect(function () {
      if (!pollOperationId || !['running', 'pending', 'accepted'].includes(pollStatus)) return undefined
      let cancelled = false
      const timer = setInterval(function () {
        if (cancelled || !aliveRef.current) return
        reloadMessages().catch(function () { /* 下一轮或手动刷新重试 */ })
      }, 2000)
      return function () { cancelled = true; clearInterval(timer) }
    }, [sessionId, pollOperationId, pollStatus])

    function showError(err) { setError(err && err.message ? err.message : String(err)); setNotice('') }
    function clearMessages() { setError(''); setNotice('') }

    async function refresh() {
      if (busy) return
      setBusy('reload'); clearMessages()
      try { await reloadMessages() } catch (err) { showError(err) } finally { if (aliveRef.current) setBusy('') }
    }

    function openEditor(op, floor) {
      clearMessages()
      if (op === 'continue') { setEditor({ op: op, turn: null, text: '', guidance: '' }); return }
      if (!floor) return
      if (op === 'regenerate') { setEditor({ op: op, turn: floor.turn, text: '', guidance: '' }); return }
      if (op === 'edit-user') { setEditor({ op: op, turn: floor.turn, text: floor.user ? floor.user.text : '', guidance: '' }); return }
      if (op === 'edit-assistant') { setEditor({ op: op, turn: floor.turn, text: floor.assistant ? floor.assistant.text : '', guidance: '' }) }
    }

    async function runEditor() {
      if (!editor || busy) return
      if ((editor.op === 'edit-user' || editor.op === 'edit-assistant') && String(editor.text || '').trim() === '') {
        setError(t('story.memory.needText')); return
      }
      setBusy('run'); clearMessages()
      try {
        const body = { sessionId: sessionId, op: editor.op, guidance: editor.op === 'edit-assistant' ? '' : String(editor.guidance || '').trim() }
        if (editor.turn !== null && editor.turn !== undefined) body.turn = editor.turn
        if (editor.op === 'edit-user' || editor.op === 'edit-assistant') body.text = editor.text
        const res = await tavernFetch('/session/ops/run', { method: 'POST', body: JSON.stringify(body) })
        if (!aliveRef.current) return
        setLastOp(res)
        if (res.ok && res.status === 'accepted' && typeof res.childSessionId === 'string') {
          setEditor(null)
          setNotice(storyStageLabel(t, 'accepted'))
          if (typeof onOpenSession === 'function') onOpenSession(res.childSessionId)
          else await reloadMessages()
        } else {
          // 保留编辑器里的输入/改稿/指导草稿，用户可修改后重试；失败响应结构化信息留在 lastOp。
          setError(String(res.message || t('story.stage.failed')))
          try { await reloadMessages() } catch (e) {}
        }
      } catch (err) {
        const failure = opFailureFromError(err)
        if (failure && typeof failure.operationId === 'string') {
          if (aliveRef.current) {
            setLastOp(failure)
            setError(String(failure.message || t('story.stage.failed')))
            try { await reloadMessages() } catch (e) {}
          }
        } else showError(err)
      } finally { if (aliveRef.current) setBusy('') }
    }

    async function retrySend() {
      const opId = lastOp && lastOp.operationId ? lastOp.operationId : (branch && branch.operationId ? branch.operationId : '')
      if (!opId || busy) return
      setBusy('retry'); clearMessages()
      try {
        const res = await tavernFetch('/session/ops/retry', { method: 'POST', body: JSON.stringify({ operationId: opId }) })
        if (!aliveRef.current) return
        setLastOp(res)
        if (res.ok && res.status === 'accepted' && typeof res.childSessionId === 'string') {
          setNotice(storyStageLabel(t, 'accepted'))
          if (typeof onOpenSession === 'function') onOpenSession(res.childSessionId)
        } else setError(String(res.message || t('story.stage.failed')))
      } catch (err) {
        const failure = opFailureFromError(err)
        if (failure && failure.operationId && aliveRef.current) setLastOp(failure)
        showError(failure || err)
      } finally { if (aliveRef.current) setBusy('') }
    }

    async function cancelRun() {
      if (busy) return
      const opId = branch && branch.operationId ? branch.operationId : (lastOp && lastOp.operationId ? lastOp.operationId : '')
      setBusy('cancel'); clearMessages()
      try {
        const payload = opId ? { operationId: opId, sessionId: sessionId } : { sessionId: sessionId }
        const res = await tavernFetch('/session/ops/cancel', { method: 'POST', body: JSON.stringify(payload) })
        if (!aliveRef.current) return
        if (res.ok) { setNotice(t('story.stage.cancelled')); try { await reloadMessages() } catch (e) {} } else setError(String(res.message || t('story.stage.failed')))
      } catch (err) { showError(err) } finally { if (aliveRef.current) setBusy('') }
    }

    function switchVariant(family, index) {
      const item = family && Array.isArray(family.variants) ? family.variants[index] : null
      if (!item || item.sessionId === sessionId) return
      if (typeof onOpenSession === 'function') onOpenSession(item.sessionId)
    }

    function newMemory() {
      clearMessages()
      setMemDraft({ id: '', kind: 'note', title: '', text: '', tags: '', refsText: '', introducedAtSeq: undefined })
    }
    function editMemory(entry) {
      clearMessages()
      setMemDraft({ id: entry.id || '', kind: entry.kind || 'note', title: entry.title || '', text: entry.text || '', tags: Array.isArray(entry.tags) ? entry.tags.join(', ') : '', refsText: Array.isArray(entry.sourceRefs) ? entry.sourceRefs.map(function (r) { return (r.seq !== undefined ? String(r.seq) : '') + '|' + String(r.quote || '') }).join('\n') : '', introducedAtSeq: entry.introducedAtSeq })
    }
    function parseRefs(text) {
      return String(text || '').split('\n').map(function (line) { return line.trim() }).filter(function (line) { return line !== '' }).slice(0, 50).map(function (line) {
        const at = line.indexOf('|')
        const head = (at >= 0 ? line.slice(0, at) : line).trim()
        const quote = (at >= 0 ? line.slice(at + 1) : '').trim().slice(0, 500)
        const ref = { sessionId: sessionId }
        const seq = Number(head)
        if (head !== '' && Number.isInteger(seq) && seq >= 0) ref.seq = seq
        if (quote !== '') ref.quote = quote
        return ref
      }).filter(function (ref) { return ref.seq !== undefined || ref.quote !== undefined })
    }
    async function saveMemory() {
      if (!memDraft || busy) return
      const text = String(memDraft.text || '').trim()
      if (text === '') { setError(t('story.memory.needText')); return }
      setBusy('memory'); clearMessages()
      try {
        const body = { sessionId: sessionId, kind: memDraft.kind || 'note', title: String(memDraft.title || '').trim(), text: text, tags: String(memDraft.tags || '').split(/[,，]/).map(function (v) { return v.trim() }).filter(function (v) { return v !== '' }) }
        if (memDraft.id) body.id = memDraft.id
        if (memDraft.kind === 'summary') body.sourceRefs = parseRefs(memDraft.refsText)
        if (Number.isInteger(memDraft.introducedAtSeq) && memDraft.introducedAtSeq >= 0) body.introducedAtSeq = memDraft.introducedAtSeq
        else body.atSeq = view && Number.isInteger(view.lastSeq) ? view.lastSeq : 0
        const res = await tavernFetch('/session/memory/save', { method: 'POST', body: JSON.stringify(body) })
        if (!aliveRef.current) return
        setMemory(Array.isArray(res.memory && res.memory.entries) ? res.memory.entries : [])
        setMemDraft(null); setNotice(t('story.memory.saved'))
      } catch (err) { showError(err) } finally { if (aliveRef.current) setBusy('') }
    }
    async function deleteMemory(entry) {
      if (busy || !entry || !entry.id) return
      setBusy('memory'); clearMessages()
      try {
        const res = await tavernFetch('/session/memory/delete', { method: 'POST', body: JSON.stringify({ sessionId: sessionId, id: entry.id }) })
        if (!aliveRef.current) return
        setMemory(Array.isArray(res.memory && res.memory.entries) ? res.memory.entries : [])
        if (memDraft && memDraft.id === entry.id) setMemDraft(null)
        setNotice(t('story.memory.deleted'))
      } catch (err) { showError(err) } finally { if (aliveRef.current) setBusy('') }
    }
    async function runSearch() {
      const q = String(query || '').trim()
      if (q === '' || searching) return
      setSearching(true); clearMessages()
      try {
        const res = await tavernFetch('/session/memory/search?sessionId=' + storyHrefPart(sessionId) + '&q=' + storyHrefPart(q))
        if (!aliveRef.current) return
        setSearchRes(res)
      } catch (err) { showError(err) } finally { if (aliveRef.current) setSearching(false) }
    }
    function toggleExpanded(key) {
      setExpanded(function (prev) { const next = Object.assign({}, prev); next[key] = !prev[key]; return next })
    }
    function updateMemoryDraft(key, value) { setMemDraft(function (prev) { return Object.assign({}, prev, { [key]: value }) }) }
    function updateEditor(key, value) { setEditor(function (prev) { return Object.assign({}, prev, { [key]: value }) }) }

    const floors = view && Array.isArray(view.floors) ? view.floors : []
    const canOpen = typeof onOpenSession === 'function'
    const running = branch ? ['running', 'pending', 'accepted'].includes(branch.status) : Boolean(view && view.hasRunning)
    const memoryKinds = ['note', 'fact', 'world', 'summary']

    function renderVariantBar() {
      if (families.length === 0) return null
      return h('div', { className: 'tvn-storyPanel' },
        h('div', { className: 'tvn-ctxPreviewLabel' }, t('story.variants')),
        h('div', { className: 'tvn-ctxHint' }, t('story.variantHint')),
        families.map(function (family) {
          const list = Array.isArray(family.variants) ? family.variants : []
          const idx = Number.isInteger(family.currentIndex) && family.currentIndex >= 0 ? family.currentIndex : 0
          return h('div', { key: family.id, className: 'tvn-storyVariantRow' },
            h('div', { className: 'tvn-storyVariantNav' },
              h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: !canOpen || idx <= 0 || busy, title: t('story.variantPrev'), onClick: function () { switchVariant(family, idx - 1) } }, '‹'),
              h('span', { className: 'tvn-storyPosition', title: t('story.variantPosition', { index: idx + 1, count: list.length }) }, '‹ ' + (idx + 1) + '/' + list.length + ' ›'),
              h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: !canOpen || idx >= list.length - 1 || busy, title: t('story.variantNext'), onClick: function () { switchVariant(family, idx + 1) } }, '›'),
              h('span', { className: 'tvn-ctxHint' }, ' floor ' + (family.targetTurn !== null && family.targetTurn !== undefined ? family.targetTurn : '—') + ' · ' + (family.op || ''))),
            list.length > 1 ? h('div', { className: 'tvn-storyVariantList' }, list.map(function (item, i) {
              const current = item.sessionId === sessionId
              const label = item.origin === 'original' ? t('story.variantOriginal') : t('story.variantGenerated', { n: i + 1, label: item.label || item.op || '' })
              return h('div', { key: item.sessionId + ':' + i, className: 'tvn-storyVariantItem' + (current ? ' isCurrent' : '') },
                h('span', null, label + (item.status && item.status !== 'ready' ? ' · ' + storyStatusLabel(t, item.status) : '')),
                current ? h('span', { className: 'tvn-ctxBadge' }, t('story.variantCurrent')) : h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: !canOpen || busy, onClick: function () { switchVariant(family, i) } }, t('story.variantOpen')),
                h('code', { className: 'tvn-ctxCode' }, item.sessionId))
            })) : null)
        }))
    }

    function renderEditor() {
      if (!editor) return null
      const op = editor.op
      const hintKey = op === 'regenerate' ? 'story.regenerateHint' : op === 'edit-user' ? 'story.editUserHint' : op === 'edit-assistant' ? 'story.editAssistantHint' : 'story.continueHint'
      return h('div', { className: 'tvn-storyPanel tvn-storyEditor' },
        h('div', { className: 'tvn-ctxPreviewLabel' }, storyStageLabel(t, 'running') + ' · ' + op),
        h('div', { className: 'tvn-ctxHint' }, t(hintKey)),
        op === 'edit-user' ? h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.editUserLabel')), h('textarea', { className: 'tvn-textarea', rows: 6, value: editor.text || '', disabled: Boolean(busy), onChange: function (e) { updateEditor('text', e.target.value) } })) : null,
        op === 'edit-assistant' ? h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.editAssistantLabel')), h('textarea', { className: 'tvn-textarea', rows: 10, value: editor.text || '', disabled: Boolean(busy), onChange: function (e) { updateEditor('text', e.target.value) } })) : null,
        op !== 'edit-assistant' ? h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.guidance')), h('textarea', { className: 'tvn-textarea', rows: 3, placeholder: t('story.guidancePlaceholder'), value: editor.guidance || '', disabled: Boolean(busy), onChange: function (e) { updateEditor('guidance', e.target.value) } })) : null,
        h('div', { className: 'tvn-storyButtonRow' },
          h('button', { type: 'button', className: 'tvn-btn tvn-btnPrimary', disabled: Boolean(busy), onClick: runEditor }, busy === 'run' ? '…' : t('story.confirmRun')),
          h('button', { type: 'button', className: 'tvn-btn', disabled: Boolean(busy), onClick: function () { setEditor(null); clearMessages() } }, t('story.memory.cancel'))))
    }

    function renderMessagesTab() {
      return h('div', null,
        h('div', { className: 'tvn-storyButtonRow' },
          h('button', { type: 'button', className: 'tvn-btn', disabled: Boolean(busy), onClick: refresh }, busy === 'reload' ? '…' : t('story.refresh')),
          h('button', { type: 'button', className: 'tvn-btn tvn-btnPrimary', disabled: Boolean(busy), onClick: function () { openEditor('continue', null) } }, t('story.action.continue')),
          running ? h('button', { type: 'button', className: 'tvn-btn tvn-btnDanger', disabled: Boolean(busy), onClick: cancelRun }, t('story.action.cancelRun')) : null),
        h('div', { className: 'tvn-ctxHint' }, t('story.continueHint')),
        branch ? h('div', { className: 'tvn-ctxMeta' }, h('div', null, branch.parentSessionId ? t('story.branchInfo', { sessionId: branch.sessionId, parent: branch.parentSessionId, cut: branch.cutSeq == null ? '—' : String(branch.cutSeq) }) : t('story.branchRoot')), h('div', null, storyStatusLabel(t, branch.status) + (branch.op ? ' · ' + branch.op : '') + (branch.label ? ' · ' + branch.label : ''))) : h('div', { className: 'tvn-ctxHint' }, t('story.branchRoot')),
        view && view.guidancePending ? h('div', { className: 'tvn-ctxWarning' }, t('story.guidancePending')) : null,
        lastOp && lastOp.status === 'failed' ? h('div', { className: 'tvn-ctxWarning' }, h('div', null, storyStageLabel(t, lastOp.stage || 'failed') + '：' + String(lastOp.message || lastOp.error || '')), (lastOp.stage === 'send' && !lastOp.acceptedAt) ? h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: Boolean(busy), onClick: retrySend }, t('story.action.retrySend')) : null) : null,
        renderVariantBar(),
        renderEditor(),
        floors.length === 0 ? h('div', { className: 'tvn-ctxHint' }, t('story.noFloors')) : h('div', { className: 'tvn-ctxList' }, floors.map(function (floor) {
          return h('div', { key: 'floor-' + floor.turn, className: 'tvn-storyFloor' },
            h('div', { className: 'tvn-storyFloorHead' },
              h('strong', null, t('story.floor', { floor: floor.floor, turn: floor.turn })),
              h('span', { className: 'tvn-ctxBadge' }, storyStatusLabel(t, floor.status)),
              floor.user ? h('span', { className: 'tvn-ctxHint' }, 'seq ' + floor.user.seq) : null),
            floor.user ? h('div', { className: 'tvn-storyMsg isUser' }, h('div', { className: 'tvn-storyRole' }, t('story.roleUser')), h('div', { className: 'tvn-ctxPre' }, floor.user.text)) : null,
            floor.assistant ? h('div', { className: 'tvn-storyMsg isAssistant' }, h('div', { className: 'tvn-storyRole' }, t('story.roleAssistant') + (floor.assistant.interrupted ? ' · ' + t('story.status.interrupted') : '')), h('div', { className: 'tvn-ctxPre' }, floor.assistant.text)) : h('div', { className: 'tvn-ctxHint' }, t('story.status.incomplete')),
            h('div', { className: 'tvn-storyActions' },
              floor.user ? h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: Boolean(busy), onClick: function () { openEditor('regenerate', floor) } }, t('story.action.regenerate')) : null,
              floor.user ? h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: Boolean(busy), onClick: function () { openEditor('edit-user', floor) } }, t('story.action.editUser')) : null,
              floor.assistant || floor.user ? h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: Boolean(busy), onClick: function () { openEditor('edit-assistant', floor) } }, t('story.action.editAssistant')) : null))
        })))
    }

    function renderMemoryTab() {
      const memResult = searchRes
      const memHits = memResult && Array.isArray(memResult.memoryHits) ? memResult.memoryHits : []
      const histHits = memResult && Array.isArray(memResult.historyHits) ? memResult.historyHits : []
      const hasSearched = Boolean(memResult)
      const refsLabel = function (refs) { return Array.isArray(refs) ? refs.map(function (r) { return (r.sessionId || sessionId) + (r.seq !== undefined ? '#' + r.seq : '') + (r.quote ? ' “' + r.quote + '”' : '') }).join('；') : '' }
      return h('div', null,
        h('div', { className: 'tvn-ctxLibSection' },
          h('div', { className: 'tvn-ctxPreviewLabel' }, t('story.memory.title')),
          h('div', { className: 'tvn-ctxHint' }, sessionId + ' · ' + memory.length),
          h('div', { className: 'tvn-storyButtonRow' }, h('button', { type: 'button', className: 'tvn-btn tvn-btnPrimary', disabled: Boolean(busy), onClick: newMemory }, t('story.memory.add')), h('button', { type: 'button', className: 'tvn-btn', disabled: Boolean(busy), onClick: refresh }, t('story.refresh'))),
          memDraft ? h('div', { className: 'tvn-storyPanel' },
            h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.memory.kind')), h('select', { className: 'tvn-input', value: memDraft.kind || 'note', disabled: Boolean(busy), onChange: function (e) { updateMemoryDraft('kind', e.target.value) } }, memoryKinds.map(function (kind) { return h('option', { key: kind, value: kind }, t('story.memory.kind.' + kind)) }))),
            h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.memory.entryTitle')), h('input', { type: 'text', className: 'tvn-input', maxLength: 120, value: memDraft.title || '', disabled: Boolean(busy), onChange: function (e) { updateMemoryDraft('title', e.target.value) } })),
            h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.memory.tags')), h('input', { type: 'text', className: 'tvn-input', value: memDraft.tags || '', disabled: Boolean(busy), onChange: function (e) { updateMemoryDraft('tags', e.target.value) } })),
            h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.memory.text')), h('textarea', { className: 'tvn-textarea', rows: 8, value: memDraft.text || '', disabled: Boolean(busy), onChange: function (e) { updateMemoryDraft('text', e.target.value) } })),
            memDraft.kind === 'summary' ? h('label', { className: 'tvn-ctxField' }, h('span', null, t('story.memory.refs')), h('textarea', { className: 'tvn-textarea', rows: 3, placeholder: t('story.memory.refsPlaceholder'), value: memDraft.refsText || '', disabled: Boolean(busy), onChange: function (e) { updateMemoryDraft('refsText', e.target.value) } }), h('span', { className: 'tvn-ctxHint' }, t('story.memory.refsHint'))) : null,
            h('div', { className: 'tvn-storyButtonRow' }, h('button', { type: 'button', className: 'tvn-btn tvn-btnPrimary', disabled: Boolean(busy), onClick: saveMemory }, t('story.memory.save')), h('button', { type: 'button', className: 'tvn-btn', disabled: Boolean(busy), onClick: function () { setMemDraft(null); clearMessages() } }, t('story.memory.cancel')))) : null,
          memory.length === 0 ? h('div', { className: 'tvn-ctxHint' }, t('story.memory.empty')) : h('div', { className: 'tvn-ctxList' }, memory.map(function (entry) {
            return h('div', { key: entry.id, className: 'tvn-ctxItem tvn-storyMemoryItem' },
              h('div', { className: 'tvn-ctxItemHead' }, h('span', { className: 'tvn-ctxBadge' }, t('story.memory.kind.' + (entry.kind || 'note'))), entry.title ? h('strong', null, entry.title) : null, h('code', { className: 'tvn-ctxCode' }, entry.id)),
              h('div', { className: 'tvn-ctxPre' }, entry.text || ''),
              h('div', { className: 'tvn-ctxMeta' }, h('span', null, t('story.memory.introduced', { seq: entry.introducedAtSeq == null ? 0 : entry.introducedAtSeq })), Array.isArray(entry.tags) && entry.tags.length ? h('span', null, entry.tags.join(' · ')) : null, entry.kind === 'summary' && Array.isArray(entry.sourceRefs) && entry.sourceRefs.length ? h('div', null, t('story.search.refs', { refs: refsLabel(entry.sourceRefs) })) : null),
              h('div', { className: 'tvn-storyActions' }, h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', disabled: Boolean(busy), onClick: function () { editMemory(entry) } }, t('story.memory.edit')), h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall tvn-btnDanger', disabled: Boolean(busy), onClick: function () { deleteMemory(entry) } }, t('story.memory.delete'))))
          }))),
        h('div', { className: 'tvn-ctxLibSection' },
          h('div', { className: 'tvn-ctxPreviewLabel' }, t('story.search.title')),
          h('div', { className: 'tvn-storySearchRow' },
            h('input', { type: 'text', className: 'tvn-input tvn-storySearchInput', placeholder: t('story.search.placeholder'), value: query, disabled: searching, onChange: function (e) { setQuery(e.target.value) }, onKeyDown: function (e) { if (e.key === 'Enter') { e.preventDefault(); runSearch() } } }),
            h('button', { type: 'button', className: 'tvn-btn tvn-btnPrimary', disabled: searching || String(query || '').trim() === '', onClick: runSearch }, searching ? t('story.search.running') : t('story.search.run'))),
          !hasSearched ? h('div', { className: 'tvn-ctxHint' }, t('story.search.empty')) : (memHits.length === 0 && histHits.length === 0) ? h('div', { className: 'tvn-ctxHint' }, t('story.search.noHits')) : h('div', null,
            h('div', { className: 'tvn-ctxPreviewLabel' }, t('story.search.memoryHits', { count: memHits.length })),
            memHits.length === 0 ? h('div', { className: 'tvn-ctxHint' }, '—') : memHits.map(function (hit, i) {
              const key = 'm:' + (hit.id || i)
              const open = Boolean(expanded[key])
              return h('div', { key: key + ':' + i, className: 'tvn-storyHit' },
                h('div', { className: 'tvn-ctxItemHead' }, h('span', { className: 'tvn-ctxBadge' }, t('story.search.sourceMemory')), h('span', { className: 'tvn-ctxBadge' }, t('story.memory.kind.' + (hit.kind || 'note'))), hit.title ? h('strong', null, hit.title) : null, h('span', { className: 'tvn-ctxHint' }, t('story.search.score', { score: typeof hit.score === 'number' ? hit.score.toFixed(3) : String(hit.score ?? '') }))),
                h('div', { className: 'tvn-storySnippet' }, hit.snippet || hit.text || ''),
                Array.isArray(hit.matchedTerms) && hit.matchedTerms.length ? h('div', { className: 'tvn-ctxHint' }, t('story.search.terms', { terms: hit.matchedTerms.join(' · ') })) : null,
                hit.kind === 'summary' ? h('div', { className: 'tvn-ctxWarning' }, t('story.search.summaryWarn') + (Array.isArray(hit.sourceRefs) && hit.sourceRefs.length ? ' ' + t('story.search.refs', { refs: refsLabel(hit.sourceRefs) }) : '')) : null,
                open ? h('pre', { className: 'tvn-ctxPre isTavern' }, hit.text || '') : null,
                h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', onClick: function () { toggleExpanded(key) } }, open ? t('story.search.collapse') : t('story.search.expand')))
            }),
            h('div', { className: 'tvn-ctxPreviewLabel' }, t('story.search.historyHits', { count: histHits.length })),
            histHits.length === 0 ? h('div', { className: 'tvn-ctxHint' }, '—') : histHits.map(function (hit, i) {
              const key = 'h:' + (hit.id || i)
              const open = Boolean(expanded[key])
              return h('div', { key: key + ':' + i, className: 'tvn-storyHit' },
                h('div', { className: 'tvn-ctxItemHead' }, h('span', { className: 'tvn-ctxBadge' }, t('story.search.sourceHistory')), h('span', { className: 'tvn-ctxBadge' }, hit.role === 'assistant' ? t('story.roleAssistant') : t('story.roleUser')), hit.floor !== undefined ? h('span', { className: 'tvn-ctxHint' }, t('story.floor', { floor: hit.floor, turn: hit.turn !== undefined ? hit.turn : hit.floor })) : null, hit.seq !== undefined ? h('code', { className: 'tvn-ctxCode' }, 'seq ' + hit.seq) : null, h('span', { className: 'tvn-ctxHint' }, t('story.search.score', { score: typeof hit.score === 'number' ? hit.score.toFixed(3) : String(hit.score ?? '') }))),
                h('div', { className: 'tvn-storySnippet' }, hit.snippet || ''),
                Array.isArray(hit.matchedTerms) && hit.matchedTerms.length ? h('div', { className: 'tvn-ctxHint' }, t('story.search.terms', { terms: hit.matchedTerms.join(' · ') })) : null,
                open ? h('pre', { className: 'tvn-ctxPre isTavern' }, hit.text || '') : null,
                h('button', { type: 'button', className: 'tvn-btn tvn-btnSmall', onClick: function () { toggleExpanded(key) } }, open ? t('story.search.collapse') : t('story.search.expand')))
            }),
            memResult.historyError ? h('div', { className: 'tvn-ctxWarning' }, String(memResult.historyError)) : null)))
    }

    return h('div', { className: 'tvn-rewindMask tvn-ctxMask', onClick: function () { if (!busy) props.onClose() } },
      h('div', { className: 'tvn-rewindDialog tvn-ctxDialog tvn-storyDialog', role: 'dialog', 'aria-label': t('story.title'), onClick: function (e) { e.stopPropagation() } },
        h('div', { className: 'tvn-ctxHead' },
          h('div', null, h('strong', null, t('story.title')), h('div', { className: 'tvn-ctxHint' }, sessionId)),
          h('button', { type: 'button', className: 'tvn-btn', disabled: Boolean(busy), onClick: props.onClose }, t('story.close'))),
        h('div', { className: 'tvn-ctxTabs' },
          h('button', { type: 'button', className: 'tvn-ctxTab' + (tab === 'messages' ? ' on' : ''), onClick: function () { setTab('messages'); clearMessages() } }, t('story.tab.messages')),
          h('button', { type: 'button', className: 'tvn-ctxTab' + (tab === 'memory' ? ' on' : ''), onClick: function () { setTab('memory'); clearMessages() } }, t('story.tab.memory'))),
        h('div', { className: 'tvn-ctxBody' },
          error ? h('div', { className: 'tvn-ctxError', role: 'alert' }, t('story.failed', { message: error })) : null,
          notice ? h('div', { className: 'tvn-ctxNotice', role: 'status' }, notice) : null,
          loading ? h('div', { className: 'tvn-ctxHint' }, t('story.loading')) : h('div', null, tab === 'messages' ? renderMessagesTab() : renderMemoryTab()))))
  }

  function TavernStoryButton(props) {
    const t = props && typeof props.t === 'function' ? props.t : translate
    const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
    const [open, setOpen] = useState(false)
    if (!sessionId) return null
    let preset = null
    try {
      const sessions = pluginCtx.get('sessions')
      const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : null
      preset = binding && binding.session && binding.session.projections && typeof binding.session.projections.faceOf === 'function'
        ? binding.session.projections.faceOf('agentPreset').getSnapshot() : null
    } catch {}
    const tavernSession = tavernNav.originOf(sessionId) !== null || ['tavern-play', 'tavern-adult', '酒馆·扮演', '酒馆·成人向'].includes(preset)
    if (!tavernSession) return null
    function openChild(childId) {
      try {
        const uiWorkspace = pluginCtx.get('uiWorkspace')
        if (uiWorkspace && typeof uiWorkspace.openSession === 'function') {
          uiWorkspace.openSession(childId)
          setOpen(false)
        }
      } catch (err) { /* 留在弹窗，用户可以刷新或手动打开分支会话 */ }
    }
    return h(React.Fragment, null,
      h('button', {
        type: 'button', className: 'tvn-headerBack tvn-headerStory', title: t('story.buttonTip'), 'aria-label': t('story.button'),
        onClick: function () { setOpen(true) },
      }, h(IconSparkle, { size: 15 }), h('span', { className: 'tvn-headerBackLabel' }, t('story.button'))),
      open ? h(TavernStoryDialog, { sessionId: sessionId, t: t, onOpenSession: openChild, onClose: function () { setOpen(false) } }) : null)
  }

  function TavernContextButton(props) {
    const t = props && typeof props.t === 'function' ? props.t : translate
    const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
    const [open, setOpen] = useState(false)
    if (!sessionId) return null
    let preset = null
    try {
      const sessions = pluginCtx.get('sessions')
      const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : null
      preset = binding && binding.session && binding.session.projections && typeof binding.session.projections.faceOf === 'function'
        ? binding.session.projections.faceOf('agentPreset').getSnapshot() : null
    } catch {}
    const tavernSession = tavernNav.originOf(sessionId) !== null || ['tavern-play', 'tavern-adult', '酒馆·扮演', '酒馆·成人向'].includes(preset)
    if (!tavernSession) return null
    const presetId = preset === '酒馆·扮演' || preset === 'tavern-play' ? 'tavern-play' : preset === '酒馆·成人向' || preset === 'tavern-adult' ? 'tavern-adult' : 'tavern-play'
    return h(React.Fragment, null,
      h('button', {
        type: 'button', className: 'tvn-headerBack tvn-headerContext', title: t('ctx.buttonTip'), 'aria-label': t('ctx.button'),
        onClick: function () { setOpen(true) },
      }, h(IconSparkle, { size: 15 }), h('span', { className: 'tvn-headerBackLabel' }, t('ctx.button'))),
      open ? h(TavernContextDialog, { sessionId: sessionId, t: t, presetId: presetId, onClose: function () { setOpen(false) } }) : null)
  }

  function TavernRewindButton(props) {
    const t = props && typeof props.t === 'function' ? props.t : translate
    const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
    const [open, setOpen] = useState(false)
    if (!sessionId) return null
    let preset = null
    try {
      const sessions = pluginCtx.get('sessions')
      const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : null
      preset = binding && binding.session && binding.session.projections && typeof binding.session.projections.faceOf === 'function'
        ? binding.session.projections.faceOf('agentPreset').getSnapshot() : null
    } catch {}
    const tavernSession = tavernNav.originOf(sessionId) !== null || ['tavern-play', 'tavern-adult', '酒馆·扮演', '酒馆·成人向'].includes(preset)
    if (!tavernSession) return null
    return h(React.Fragment, null,
      h('button', {
        type: 'button', className: 'tvn-headerBack tvn-headerRewind', title: t('rewind.buttonTip'), 'aria-label': t('rewind.button'),
        onClick: function () { setOpen(true) },
      }, h(IconRefresh, { size: 15 }), h('span', { className: 'tvn-headerBackLabel' }, t('rewind.button'))),
      open ? h(TavernRewindDialog, { sessionId: sessionId, t: t, onClose: function () { setOpen(false) }, onDone: function () { setOpen(false) } }) : null)
  }

  function TavernMainPanel() {
    return h('div', { className: 'tvn-mainPanel' }, h(TavernPanel, { surface: 'main' }))
  }

  function TavernSidebarPanel() {
    return h(TavernPanel, { surface: 'sidebar' })
  }

  // ── one owned stylesheet ───────────────────────────────────────────────
  const CSS = [
    '.tvn-root{height:100%;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;line-height:1.5;position:relative;overflow:hidden}',
    '.tvn-headerBack{appearance:none;display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 9px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:16px;cursor:pointer;white-space:nowrap;flex:none;transition:background .15s ease,border-color .15s ease,color .15s ease}',
    '.tvn-headerBack:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 38%,var(--dsw-alias-border-l2))}',
    '.tvn-headerBack:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
    '.tvn-headerBack svg{flex:none}',
    '.tvn-headerRewind{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,var(--dsw-alias-border-l2))}',
    '.tvn-rewindMask{position:fixed;inset:0;z-index:2000;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:16px}',
    '.tvn-rewindDialog{width:min(640px,100%);max-height:88vh;overflow-y:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);box-shadow:0 18px 48px rgba(0,0,0,.4);padding:16px;display:flex;flex-direction:column;gap:10px;font-size:13px;line-height:1.55}',
    '.tvn-rewindTitle{font-size:15px;font-weight:650;line-height:22px}',
    '.tvn-rewindSectionLabel{font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-secondary);margin-top:2px}',
    '.tvn-rewindQuick,.tvn-rewindOption{appearance:none;width:100%;text-align:left;font:inherit;color:inherit;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);border-radius:10px;padding:9px 10px;cursor:pointer;display:flex;flex-direction:column;gap:3px;transition:border-color .15s ease,background .15s ease}',
    '.tvn-rewindQuick{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 38%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,var(--dsw-alias-bg-layer-2))}',
    '.tvn-rewindQuick:hover,.tvn-rewindOption:hover{border-color:var(--dsw-alias-brand-primary)}',
    '.tvn-rewindQuick.isSelected,.tvn-rewindOption.isSelected{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 1px color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,transparent)}',
    '.tvn-rewindQuick:disabled,.tvn-rewindOption:disabled{opacity:.6;cursor:default}',
    '.tvn-rewindOptionHead{display:flex;align-items:center;justify-content:space-between;gap:8px}',
    '.tvn-rewindOptionTitle{font-weight:600;line-height:19px}',
    '.tvn-rewindOptionMeta{font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
    '.tvn-rewindPreview{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
    '.tvn-rewindList{display:flex;flex-direction:column;gap:6px;max-height:34vh;overflow-y:auto;padding-right:2px}',
    '.tvn-rewindPrompt{min-height:88px;resize:vertical}',
    '.tvn-rewindActions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:2px}',
    '.tvn-root *{box-sizing:border-box}',
    '.tvn-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
    '.tvn-head{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:13px 12px 8px 14px;min-width:0}',
    '.tvn-brand{display:flex;align-items:center;gap:8px;min-width:0}',
    '.tvn-brandIcon{width:29px;height:29px;border-radius:9px;display:grid;place-items:center;flex:none;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent)}',
    '.tvn-title{margin:0;font-size:15px;font-weight:650;letter-spacing:.02em;white-space:nowrap}',
    '.tvn-count{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:1px 7px;white-space:nowrap;flex:none}',
    '.tvn-headActions{display:flex;align-items:center;gap:6px;flex:none}',
    '.tvn-btn{appearance:none;font:inherit;font-size:12px;line-height:18px;display:inline-flex;align-items:center;justify-content:center;gap:6px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);padding:6px 10px;cursor:pointer;white-space:nowrap;transition:background .15s ease,border-color .15s ease,opacity .15s ease}',
    '.tvn-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
    '.tvn-btn:focus-visible,.tvn-iconBtn:focus-visible,.tvn-orb:focus-visible,.tvn-segBtn:focus-visible,.tvn-openCard:focus-visible,.tvn-footAction:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
    '.tvn-btn:disabled{opacity:.5;cursor:default}',
    '.tvn-btn.primary{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 11%,var(--dsw-alias-bg-layer-3));font-weight:600}',
    '.tvn-btn.primary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 17%,var(--dsw-alias-bg-layer-3))}',
    '.tvn-iconBtn{appearance:none;width:30px;height:30px;padding:0;border-radius:8px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);display:grid;place-items:center;cursor:pointer;flex:none;transition:background .15s ease,color .15s ease}',
    '.tvn-iconBtn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
    '.tvn-iconBtn:disabled{opacity:.45;cursor:default}',
    '.tvn-ws{flex:none;margin:0 14px 10px;padding:6px 9px;border-radius:9px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:17px;display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0}',
    '.tvn-ws.isOff{color:var(--dsw-alias-state-warn-primary,#d38b24);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d38b24) 38%,var(--dsw-alias-border-l1))}',
    '.tvn-wsDot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);flex:none}',
    '.tvn-ws.isOff .tvn-wsDot{background:var(--dsw-alias-state-warn-primary,#d38b24)}',
    '.tvn-wsTag{color:var(--dsw-alias-label-tertiary);flex:none}',
    '.tvn-wsPath{font-weight:600;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:42%}',
    '.tvn-wsSep{color:var(--dsw-alias-label-tertiary);flex:none}',
    '.tvn-wsPreset{min-width:0}',
    '.tvn-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:2px 12px 18px 14px}',
    '.tvn-scrollIn{max-width:900px;margin:0 auto}',
    '.tvn-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(152px,1fr));gap:12px;align-items:start}',
    '.tvn-card{position:relative;display:flex;flex-direction:column;min-width:0;border-radius:12px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-3);color:inherit;text-align:left;overflow:hidden;cursor:pointer;transition:transform .16s ease,border-color .16s ease,box-shadow .16s ease;outline:none}',
    '.tvn-card:hover{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,var(--dsw-alias-border-l1));box-shadow:0 6px 18px rgba(20,16,10,.13);transform:translateY(-1px)}',
    '.tvn-card:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
    '.tvn-card.isBusy{opacity:.78;pointer-events:none}',
    '.tvn-art{position:relative;aspect-ratio:2/3;width:100%;background:linear-gradient(150deg,var(--dsw-alias-bg-layer-2),var(--dsw-alias-bg-layer-1));overflow:hidden}',
    '.tvn-art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;user-select:none}',
    '.tvn-artShade{position:absolute;inset:0;pointer-events:none;background:linear-gradient(to bottom,rgba(0,0,0,0) 58%,rgba(0,0,0,.2) 100%)}',
    '.tvn-artFallback{position:absolute;inset:0;display:grid;place-items:center}',
    '.tvn-artFallback span{width:64px;height:64px;border-radius:50%;display:grid;place-items:center;font-size:26px;font-weight:600;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l1);font-family:"KaiTi","STKaiti","Microsoft YaHei",serif}',
    '.tvn-orb{position:absolute;top:50%;width:34px;height:34px;border-radius:50%;padding:0;display:grid;place-items:center;cursor:pointer;z-index:2;border:1px solid rgba(255,255,255,.72);background:rgba(255,249,240,.91);color:#42362c;box-shadow:0 2px 9px rgba(0,0,0,.24);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);transition:background .15s ease,box-shadow .15s ease,transform .15s ease}',
    '.tvn-orb:hover{background:#fffdf8;box-shadow:0 4px 13px rgba(0,0,0,.3);transform:translateY(-50%) scale(1.06)}',
    '.tvn-orb:active{transform:translateY(-50%) scale(.96)}',
    '.tvn-orb:disabled{opacity:.6;cursor:default}',
    '.tvn-orbEdit{left:8px;transform:translateY(-50%)}',
    '.tvn-orbOpening{right:8px;transform:translateY(-50%)}',
    '.tvn-orb:focus-visible{outline:2px solid #fff;outline-offset:2px;box-shadow:0 0 0 4px var(--dsw-alias-brand-primary)}',
    '.tvn-altBadge{position:absolute;left:8px;bottom:8px;z-index:1;font-size:10px;line-height:16px;padding:1px 7px;border-radius:999px;background:rgba(26,20,14,.7);color:#fff6e8;backdrop-filter:blur(4px);pointer-events:none}',
    '.tvn-busyBadge{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);z-index:3;display:inline-flex;align-items:center;gap:5px;font-size:10.5px;line-height:16px;padding:3px 8px;border-radius:999px;background:rgba(22,18,14,.82);color:#fff7ea;white-space:nowrap}',
    '.tvn-cardBody{display:flex;flex-direction:column;gap:3px;padding:8px 9px 7px;min-width:0}',
    '.tvn-cardName{font-size:13px;font-weight:650;line-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.tvn-cardTags{font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:15px}',
    '.tvn-cardFoot{display:flex;align-items:center;justify-content:space-between;gap:4px;margin-top:2px;min-height:24px}',
    '.tvn-cardOpening{font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}',
    '.tvn-mini{appearance:none;flex:none;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);display:grid;place-items:center;cursor:pointer}',
    '.tvn-mini:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
    '.tvn-mini:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
    '.tvn-state{display:flex;align-items:center;gap:8px;justify-content:center;padding:26px 12px;color:var(--dsw-alias-label-tertiary);font-size:12px;text-align:center;flex-wrap:wrap}',
    '.tvn-state.isError{color:var(--dsw-alias-state-error-primary)}',
    '.tvn-spinner{width:14px;height:14px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);animation:tvn-spin .8s linear infinite;flex:none;display:inline-block}',
    '.tvn-spinner.small{width:11px;height:11px;border-width:1.5px}',
    '@keyframes tvn-spin{to{transform:rotate(360deg)}}',
    '.tvn-empty{display:flex;flex-direction:column;align-items:center;gap:7px;text-align:center;border:1px dashed var(--dsw-alias-border-l2);border-radius:12px;padding:30px 18px;color:var(--dsw-alias-label-tertiary);margin-top:8px}',
    '.tvn-emptyIcon{width:52px;height:52px;border-radius:14px;display:grid;place-items:center;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);margin-bottom:2px}',
    '.tvn-emptyTitle{font-size:13px;font-weight:600;color:var(--dsw-alias-label-secondary)}',
    '.tvn-emptyDesc{font-size:12px;line-height:18px;max-width:280px}',
    '.tvn-subHead{flex:none;display:flex;align-items:center;gap:7px;padding:10px 12px 10px 9px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);min-width:0}',
    '.tvn-subTitles{min-width:0;display:flex;flex-direction:column;gap:1px}',
    '.tvn-subTitle{font-size:13.5px;font-weight:650;line-height:19px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.tvn-subSub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.tvn-editor{flex:1;min-height:0;display:flex;flex-direction:column}',
    '.tvn-editorScroll{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:11px 14px 16px;display:flex;flex-direction:column;gap:10px}',
    '.tvn-aiBox{border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 26%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 5%,var(--dsw-alias-bg-layer-2));border-radius:11px;padding:10px 11px;display:flex;flex-direction:column;gap:8px}',
    '.tvn-aiHead{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}',
    '.tvn-aiIcon{color:var(--dsw-alias-brand-primary);display:inline-flex;flex:none}',
    '.tvn-aiTitle{font-size:12.5px;font-weight:650;margin-right:auto}',
    '.tvn-seg{display:inline-flex;gap:2px;padding:2px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}',
    '.tvn-segBtn{appearance:none;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;line-height:17px;padding:3px 9px;cursor:pointer;white-space:nowrap}',
    '.tvn-segBtn.on{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.13)}',
    '.tvn-segBtn:disabled{opacity:.5;cursor:default}',
    '.tvn-textarea{font:inherit;width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);padding:7px 9px;line-height:1.55;resize:vertical;outline:none}',
    '.tvn-textarea:focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent)}',
    '.tvn-textarea:disabled{opacity:.6}',
    '.tvn-aiInput{min-height:54px;font-size:12px;line-height:1.55}',
    '.tvn-aiActions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-height:30px}',
    '.tvn-aiHint{font-size:11px;line-height:16.5px;color:var(--dsw-alias-label-tertiary)}',
    '.tvn-inlineError{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary);word-break:break-word}',
    '.tvn-inlineWarn{font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-primary,#c27a1e);word-break:break-word}',
    '.tvn-aiNote{font-size:11.5px;line-height:17px;color:var(--dsw-alias-state-business-primary);word-break:break-word}',
    '.tvn-mdHead{display:flex;align-items:baseline;justify-content:space-between;gap:8px;min-width:0;margin-top:2px}',
    '.tvn-mdLabel{font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-secondary);min-width:0}',
    '.tvn-mdMeta{font-size:10.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;flex:none}',
    '.tvn-mdInput{font-family:ui-monospace,SFMono-Regular,Consolas,"Microsoft YaHei",monospace;font-size:12px;line-height:1.62;min-height:320px;height:42vh;resize:vertical;white-space:pre-wrap}',
    '.tvn-footBar{flex:none;display:flex;align-items:center;gap:7px;justify-content:flex-end;flex-wrap:wrap;padding:9px 14px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base)}',
    '.tvn-footNote{margin-right:auto;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.tvn-footNote.isDirty{color:var(--dsw-alias-state-warn-primary,#c27a1e)}',
    '.tvn-openScroll{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:12px 14px 18px}',
    '.tvn-openIntro{font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-tertiary);margin-bottom:9px}',
    '.tvn-openNote{font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:7px 9px;margin-bottom:9px}',
    '.tvn-openList{display:flex;flex-direction:column;gap:8px}',
    '.tvn-openCard{appearance:none;display:flex;align-items:flex-start;gap:10px;width:100%;text-align:left;font:inherit;color:inherit;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-3);padding:10px 11px;cursor:pointer;transition:border-color .15s ease,background .15s ease}',
    '.tvn-openCard:hover:not(:disabled){border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,var(--dsw-alias-border-l2));background:var(--dsw-alias-bg-layer-2)}',
    '.tvn-openCard.on{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,var(--dsw-alias-bg-layer-3))}',
    '.tvn-openCard:disabled{opacity:.65;cursor:default}',
    '.tvn-radio{width:17px;height:17px;border-radius:50%;border:1.5px solid var(--dsw-alias-border-l2);display:grid;place-items:center;flex:none;margin-top:1px;color:#fff}',
    '.tvn-openCard.on .tvn-radio{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
    '.tvn-openText{min-width:0;display:flex;flex-direction:column;gap:3px;flex:1}',
    '.tvn-openTitle{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12.5px;font-weight:600;line-height:18px}',
    '.tvn-currentPill{font-size:10px;line-height:15px;font-weight:500;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 11%,transparent);padding:0 6px;border-radius:999px}',
    '.tvn-openExcerpt{font-size:12px;line-height:1.64;color:var(--dsw-alias-label-secondary);display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-wrap;word-break:break-word}',
    '.tvn-openBusy{display:flex;align-items:center;gap:7px;justify-content:center;font-size:12px;color:var(--dsw-alias-label-tertiary);padding-top:10px}',
    '.tvn-toast{position:absolute;left:12px;right:12px;bottom:12px;z-index:20;border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);box-shadow:0 8px 24px rgba(0,0,0,.22);padding:8px 11px;font-size:12px;line-height:17px;word-break:break-word}',
    '.tvn-toast.ok{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 38%,var(--dsw-alias-border-l2))}',
    '.tvn-toast.error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 48%,var(--dsw-alias-border-l2));color:var(--dsw-alias-state-error-primary)}',
    '.tvn-toast.warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#c27a1e) 45%,var(--dsw-alias-border-l2));color:var(--dsw-alias-state-warn-primary,#c27a1e)}',
    '.tvn-footAction{appearance:none;border:0;background:none;color:var(--dsw-alias-label-secondary);display:flex;align-items:center;gap:8px;padding:8px;border-radius:8px;cursor:pointer;font:inherit;font-size:13px;width:100%;text-align:left}',
    '.tvn-footAction:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
    '.tvn-footLabel{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.tvn-set{display:flex;flex-direction:column;gap:12px;max-width:900px}',
    '.tvn-setIntroBlock{display:flex;flex-direction:column;gap:6px}',
    '.tvn-setHeading{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:650;line-height:20px}',
    '.tvn-setLead{font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-secondary)}',
    '.tvn-setHead{font-size:13px;font-weight:600;line-height:19px;margin-top:2px}',
    '.tvn-setHint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);margin-top:-6px}',
    '.tvn-setRows{display:flex;flex-direction:column;gap:8px}',
    '.tvn-setRow{display:flex;align-items:center;gap:16px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:10px;padding:11px 14px}',
    '.tvn-setText{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}',
    '.tvn-setTitle{font-size:13px;font-weight:600;line-height:20px}',
    '.tvn-setDesc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
    '.tvn-switch{appearance:none;position:relative;flex:none;width:38px;height:22px;padding:0;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);cursor:pointer;transition:background .15s ease,border-color .15s ease}',
    '.tvn-switch:after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-tertiary);transition:transform .15s ease,background .15s ease}',
    '.tvn-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
    '.tvn-switch[aria-checked="true"]:after{transform:translateX(16px);background:#fff}',
    '.tvn-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
    '.tvn-switch:disabled{opacity:.55;cursor:default}',
    '.tvn-setBlock{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-3);padding:12px 14px;display:flex;flex-direction:column;gap:8px}',
    '.tvn-setBlockTitle{font-size:13px;font-weight:600;line-height:20px}',
    '.tvn-setLines{display:flex;flex-direction:column;gap:4px}',
    '.tvn-setLine{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);word-break:break-word}',
    '.tvn-setLine.tvn-dim{color:var(--dsw-alias-label-tertiary)}',
    '.tvn-selectRow{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}',
    '.tvn-selectLabel{display:flex;flex-direction:column;gap:4px;min-width:180px;flex:1 1 200px;max-width:320px}',
    '.tvn-selectCaption{font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
    '.tvn-select{font:inherit;font-size:12.5px;line-height:18px;padding:6px 9px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);max-width:100%;width:100%;outline:none}',
    '.tvn-select:focus{border-color:var(--dsw-alias-brand-primary)}',
    '.tvn-select:disabled{opacity:.55}',
    '.tvn-select option{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary)}',
    '.tvn-setSaved{font-size:12px;line-height:18px;color:var(--dsw-alias-state-business-primary)}',
    '.tvn-setBusy{display:flex;align-items:center;gap:7px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
    '.tvn-setFoot{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding-top:2px}',
    '.tvn-setPath{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);word-break:break-all;font-family:ui-monospace,SFMono-Regular,Consolas,monospace}',
    '.tvn-actions{flex:none;display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:0 14px 9px}',
    '.tvn-btn.danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,var(--dsw-alias-bg-layer-3));font-weight:600}',
    '.tvn-btn.danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,var(--dsw-alias-bg-layer-3))}',
    '.tvn-selectHint{flex:none;margin:0 14px 9px;font-size:11px;line-height:16px;color:var(--dsw-alias-state-warn-primary,#c27a1e)}',
    '.tvn-selectBox{position:absolute;left:9px;top:9px;width:23px;height:23px;border-radius:7px;border:1.5px solid rgba(255,255,255,.92);background:rgba(22,18,14,.55);color:#fff;display:grid;place-items:center;z-index:3;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px)}',
    '.tvn-selectBox.on{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
    '.tvn-card.isSelecting .tvn-artShade{background:rgba(0,0,0,.05)}',
    '.tvn-card.isSelected{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,transparent)}',
    '.tvn-card.isSelected .tvn-art img{opacity:.86}',
    '.tvn-choices{display:flex;flex-direction:column;gap:7px}',
    '.tvn-choice{appearance:none;display:flex;align-items:flex-start;gap:9px;width:100%;text-align:left;font:inherit;color:inherit;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-1);padding:8px 10px;cursor:pointer;transition:border-color .15s ease,background .15s ease}',
    '.tvn-choice:hover:not(:disabled){border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,var(--dsw-alias-border-l2))}',
    '.tvn-choice.on{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 6%,var(--dsw-alias-bg-layer-1))}',
    '.tvn-choice:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
    '.tvn-choice:disabled{opacity:.6;cursor:default}',
    '.tvn-choiceBox{width:17px;height:17px;border-radius:5px;border:1.5px solid var(--dsw-alias-border-l2);display:grid;place-items:center;flex:none;margin-top:1px;color:#fff;background:var(--dsw-alias-bg-layer-3)}',
    '.tvn-choice.on .tvn-choiceBox{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
    '.tvn-choiceText{display:flex;flex-direction:column;gap:2px;min-width:0}',
    '.tvn-choiceTitle{font-size:12.5px;font-weight:600;line-height:18px}',
    '.tvn-choiceDesc{font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary)}',
    '.tvn-mainPanel{height:100%;min-height:0;background:var(--dsw-alias-bg-base)}',
    '.tvn-mainPanel .tvn-scrollIn{max-width:1100px}',
    '.tvn-panelIcon{display:inline-flex;align-items:center;justify-content:center}',
    '.tvn-mainPanel .tvn-head{padding-top:16px}',
    '.tvn-editTabs{flex:none;display:flex;align-items:center;gap:3px;padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);overflow-x:auto;overflow-y:hidden;scrollbar-width:thin}',
    '.tvn-editTab{appearance:none;flex:none;display:inline-flex;align-items:center;gap:4px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;line-height:17px;padding:4px 8px;border-radius:7px;cursor:pointer;white-space:nowrap;transition:background .15s ease,color .15s ease}',
    '.tvn-editTab:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
    '.tvn-editTab.on{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-brand-primary);font-weight:600;border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 28%,transparent)}',
    '.tvn-editTab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
    '.tvn-editTab:disabled{opacity:.5;cursor:default}',
    '.tvn-editTabCount{font-size:9.5px;line-height:14px;min-width:15px;padding:0 4px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);text-align:center;font-variant-numeric:tabular-nums;font-weight:500}',
    '.tvn-tabPane{display:flex;flex-direction:column;gap:10px;min-width:0}',
    '.tvn-docSections{display:flex;flex-direction:column;gap:10px}',
    '.tvn-docSection{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-2);padding:9px 10px;display:flex;flex-direction:column;gap:6px}',
    '.tvn-docSectionHead{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}',
    '.tvn-docSectionTitle{font-size:12.5px;font-weight:650;line-height:18px;color:var(--dsw-alias-label-primary);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.tvn-docSectionOrder{font-size:10px;color:var(--dsw-alias-label-tertiary);flex:none;font-variant-numeric:tabular-nums}',
    '.tvn-sectionInput{min-height:110px;font-size:12px;line-height:1.62;resize:vertical;white-space:pre-wrap;background:var(--dsw-alias-bg-layer-1)}',
    '.tvn-dataWrap{display:flex;flex-direction:column;gap:10px}',
    '.tvn-dataBlock{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-2);padding:9px 10px;display:flex;flex-direction:column;gap:6px}',
    '.tvn-dataHead{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap}',
    '.tvn-dataTitle{font-size:12.5px;font-weight:650;line-height:18px}',
    '.tvn-dataName{font-size:10.5px;color:var(--dsw-alias-label-tertiary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace}',
    '.tvn-dataDirty{margin-left:auto;font-size:10.5px;color:var(--dsw-alias-state-warn-primary,#c27a1e)}',
    '.tvn-dataNew{margin-left:auto;font-size:10.5px;color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);padding:0 6px;border-radius:999px}',
    '.tvn-dataInput{min-height:120px;font-family:ui-monospace,SFMono-Regular,Consolas,"Microsoft YaHei",monospace;font-size:11.5px;line-height:1.6;resize:vertical;white-space:pre-wrap}',
    '.tvn-dataActions{display:flex;align-items:center;gap:10px;justify-content:flex-end;padding-top:2px}',
    '.tvn-photoWrap{display:flex;flex-direction:column;gap:12px}',
    '.tvn-coverPicker{display:flex;flex-direction:column;gap:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-3);padding:10px 12px}',
    '.tvn-coverTop{display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap}',
    '.tvn-coverTop .tvn-photoCover{flex:0 1 220px;max-width:220px}',
    '.tvn-coverList{flex:1 1 190px;min-width:170px;display:flex;flex-direction:column;gap:6px;max-height:330px;overflow-y:auto;padding-right:2px}',
    '.tvn-coverChoice{appearance:none;display:flex;align-items:center;gap:8px;width:100%;min-width:0;text-align:left;font:inherit;color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-1);padding:5px 7px;cursor:pointer;transition:border-color .15s ease,background .15s ease,opacity .15s ease}',
    '.tvn-coverChoice:hover:not(:disabled){border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 50%,var(--dsw-alias-border-l2));background:var(--dsw-alias-interactive-bg-hover)}',
    '.tvn-coverChoice.on{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 58%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-layer-1));cursor:default}',
    '.tvn-coverChoice:disabled:not(.on){opacity:.55;cursor:default}',
    '.tvn-coverChoice:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
    '.tvn-coverThumb{width:36px;height:52px;flex:none;border-radius:6px;overflow:hidden;background:var(--dsw-alias-bg-layer-2);position:relative}',
    '.tvn-coverThumb img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}',
    '.tvn-coverText{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}',
    '.tvn-coverName{font-size:12px;line-height:17px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.tvn-coverSub{font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.tvn-coverMark{width:18px;height:18px;flex:none;display:grid;place-items:center;color:var(--dsw-alias-brand-primary)}',
    '.tvn-versionPicker{display:flex;flex-direction:column;gap:6px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-2);padding:10px 12px}',
    '.tvn-openVersionHead{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}',
    '.tvn-openVersionCopy{flex:1 1 190px;min-width:0;display:flex;flex-direction:column;gap:3px}',
    '.tvn-openingDialog{width:min(620px,100%);max-height:calc(100% - 8px)}',
    '.tvn-openingPreset{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:6px 8px}',
    '.tvn-openingPresetName{font-weight:600;color:var(--dsw-alias-label-primary)}',
    '.tvn-openingPresetOk{font-size:10.5px;line-height:16px;color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);border-radius:999px;padding:0 7px}',
    '.tvn-openingField{display:flex;flex-direction:column;gap:4px;min-width:0}',
    '.tvn-openingInstruction{min-height:78px}',
    '.tvn-openingDraft{min-height:180px;max-height:42vh;line-height:1.68}',
    '.tvn-versionSelect{width:100%;max-width:none}',
    '.tvn-versionWrap{display:flex;flex-direction:column;gap:10px}',
    '.tvn-versionRow{display:flex;flex-direction:column;gap:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-2);padding:10px}',
    '.tvn-versionRow.isActive{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 48%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,var(--dsw-alias-bg-layer-2))}',
    '.tvn-versionRowHead{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
    '.tvn-versionBadge{font-size:10.5px;line-height:16px;padding:1px 7px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l1)}',
    '.tvn-versionBadge.on{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 38%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent)}',
    '.tvn-versionMeta{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}',
    '.tvn-versionEdit{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
    '.tvn-versionInput{flex:1 1 150px;min-width:0;font:inherit;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:6px 8px;outline:none}',
    '.tvn-versionInput:focus{border-color:var(--dsw-alias-brand-primary)}',
    '.tvn-versionInput:disabled{opacity:.6}',
    '.tvn-sanitizeMask{position:absolute;inset:0;z-index:40;background:rgba(0,0,0,.48);display:flex;align-items:center;justify-content:center;padding:14px}',
    '.tvn-sanitizeDialog{width:min(400px,100%);max-height:100%;overflow-y:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);box-shadow:0 14px 36px rgba(0,0,0,.32);padding:14px;display:flex;flex-direction:column;gap:10px}',
    '.tvn-sanitizeTitle{font-size:13.5px;font-weight:650;line-height:20px}',
    '.tvn-sanitizeOpt{display:flex;align-items:flex-start;gap:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-1);padding:8px 9px;cursor:pointer}',
    '.tvn-sanitizeOpt:hover{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,var(--dsw-alias-border-l2))}',
    '.tvn-sanitizeOpt input{width:15px;height:15px;margin:2px 0 0;accent-color:var(--dsw-alias-brand-primary);flex:none;cursor:pointer}',
    '.tvn-sanitizeOpt input:disabled{cursor:default}',
    '.tvn-sanitizeOptText{display:flex;flex-direction:column;gap:2px;min-width:0}',
    '.tvn-sanitizeOptName{font-size:12.5px;font-weight:600;line-height:18px}',
    '.tvn-sanitizeOptDesc{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
    '.tvn-sanitizeActions{display:flex;align-items:center;justify-content:flex-end;gap:7px;padding-top:2px}',
    '.tvn-photoModel{font-size:10px;line-height:15px;color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:0 6px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;white-space:nowrap}',
    '.tvn-photoControls{display:flex;align-items:flex-end;gap:8px;flex-wrap:wrap}',
    '.tvn-photoStyleLabel{display:flex;flex-direction:column;gap:3px;flex:1 1 160px;min-width:0;max-width:240px}',
    '.tvn-photoSafeNote{font-size:11px;line-height:16.5px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:6px 8px;word-break:break-word}',
    '.tvn-photoHead{display:flex;align-items:center;gap:7px;min-width:0}',
    '.tvn-photoCover{position:relative;width:100%;max-width:280px;aspect-ratio:2/3;border-radius:12px;overflow:hidden;border:1px solid var(--dsw-alias-border-l2);background:linear-gradient(150deg,var(--dsw-alias-bg-layer-2),var(--dsw-alias-bg-layer-1));align-self:flex-start}',
    '.tvn-photoCover img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}',
    '.tvn-photoCoverBadge{position:absolute;left:8px;bottom:8px;z-index:2;font-size:10px;line-height:16px;padding:1px 7px;border-radius:999px;background:rgba(22,18,14,.72);color:#fff7ea;backdrop-filter:blur(4px)}',
    '.tvn-photoGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(142px,1fr));gap:10px;align-items:start}',
    '.tvn-photoTile{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-3);overflow:hidden;display:flex;flex-direction:column;min-width:0}',
    '.tvn-photoTile.isCover{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 1px color-mix(in srgb,var(--dsw-alias-brand-primary) 38%,transparent)}',
    '.tvn-photoThumb{position:relative;aspect-ratio:2/3;background:linear-gradient(150deg,var(--dsw-alias-bg-layer-2),var(--dsw-alias-bg-layer-1));overflow:hidden}',
    '.tvn-photoThumb img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}',
    '.tvn-photoRibbon{position:absolute;left:6px;top:6px;font-size:9.5px;line-height:15px;padding:0 6px;border-radius:999px;background:var(--dsw-alias-brand-primary);color:#fff;z-index:2;white-space:nowrap}',
    '.tvn-photoMeta{display:flex;flex-direction:column;gap:1px;padding:6px 7px 4px;font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-secondary);min-width:0}',
    '.tvn-photoMeta span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.tvn-photoMeta .tvn-dim{color:var(--dsw-alias-label-tertiary);font-size:10px}',
    '.tvn-photoActs{display:flex;align-items:center;gap:4px;padding:3px 6px 6px}',
    '.tvn-photoActs .tvn-btn{flex:1;min-width:0;padding:4px 6px;font-size:10.5px;line-height:16px}',
    '.tvn-photoDel{width:26px;height:26px;flex:none;color:var(--dsw-alias-label-tertiary)}',
    '.tvn-photoDel:hover:not(:disabled){color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}',
    '.tvn-cardTools{display:flex;align-items:center;gap:1px;flex:none}',
    '.tvn-convBtn{appearance:none;display:inline-flex;align-items:center;gap:3px;height:22px;padding:0 5px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);font:inherit;font-size:10px;line-height:14px;cursor:pointer;white-space:nowrap;flex:none;transition:background .15s ease,border-color .15s ease,color .15s ease}',
    '.tvn-convBtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
    '.tvn-convBtn.has{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 34%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,var(--dsw-alias-bg-layer-2))}',
    '.tvn-convBtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
    '.tvn-convCount{font-variant-numeric:tabular-nums;font-weight:650;min-width:7px;text-align:center}',
    '.tvn-mini:disabled{opacity:.35;cursor:default}',
    '.tvn-mini.danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary)}',
    '.tvn-convEmpty{margin-top:4px}',
    '.tvn-convList{display:flex;flex-direction:column;gap:8px}',
    '.tvn-convRow{display:flex;align-items:center;gap:6px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-3);padding:6px 7px 6px 6px;transition:border-color .15s ease,opacity .15s ease}',
    '.tvn-convRow:hover{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,var(--dsw-alias-border-l2))}',
    '.tvn-convRow.isBusy{opacity:.72}',
    '.tvn-convMain{appearance:none;flex:1;min-width:0;display:flex;align-items:center;gap:9px;text-align:left;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;padding:4px 5px;cursor:pointer;transition:background .15s ease}',
    '.tvn-convMain:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
    '.tvn-convMain:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
    '.tvn-convMain:disabled{cursor:default}',
    '.tvn-convIndex{width:25px;height:25px;border-radius:8px;display:grid;place-items:center;flex:none;font-size:11px;font-weight:650;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);font-variant-numeric:tabular-nums}',
    '.tvn-convText{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}',
    '.tvn-convTitle{font-size:12.5px;font-weight:600;line-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.tvn-convMeta{font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}',
    '.tvn-convActs{display:flex;align-items:center;gap:1px;flex:none}',
    '.tvn-openCard.isStarting{border-color:var(--dsw-alias-brand-primary)}',
    '.tvn-radioBusy{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 50%,var(--dsw-alias-border-l2))}',
    '.tvn-radioBusy .tvn-spinner{width:12px;height:12px}',
    '.tvn-handoffRoles{display:flex;align-items:stretch;gap:9px;flex-wrap:wrap}',
    '.tvn-handoffRole{flex:1 1 260px;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:9px 10px;background:var(--dsw-alias-bg-layer-2);display:flex;flex-direction:column;gap:6px}',
    '.tvn-handoffRoleHead{display:flex;flex-direction:column;gap:1px;min-width:0}',
    '.tvn-handoffRoleTitle{font-size:12.5px;font-weight:600;line-height:18px}',
    '.tvn-handoffRoleHint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}',
    '.tvn-handoffRole .tvn-selectLabel{min-width:0;max-width:none;flex:1 1 120px}',
    '.tvn-handoffArrow{display:flex;align-items:center;justify-content:center;flex:none;color:var(--dsw-alias-label-tertiary);font-size:16px;padding:0 1px}',
    '.tvn-handoffEffort{max-width:320px}',
    '@media (max-width:620px){.tvn-handoffArrow{display:none}}',
    '@media (max-width:380px){.tvn-grid{grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:9px}.tvn-head{padding-left:10px;padding-right:8px}.tvn-actions{padding-left:10px;padding-right:9px}.tvn-scroll{padding-left:10px;padding-right:9px}.tvn-setRow{padding:10px 11px;gap:10px}}',
    '@media (prefers-reduced-motion:reduce){.tvn-card,.tvn-btn,.tvn-orb,.tvn-switch,.tvn-switch:after{transition:none}.tvn-spinner{animation-duration:2.4s}}',
    '.tvn-headerContext{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 28%,var(--dsw-alias-border-l2))}',
    '.tvn-ctxDialog{width:min(900px,100%);max-height:92vh;overflow-y:auto;gap:10px}',
    '.tvn-ctxHead{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}',
    '.tvn-ctxTabs{display:flex;align-items:center;gap:4px;border-bottom:1px solid var(--dsw-alias-border-l1);padding-bottom:7px;flex-wrap:wrap}',
    '.tvn-ctxTab{appearance:none;font:inherit;font-size:12px;line-height:18px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);padding:5px 11px;border-radius:8px;cursor:pointer}',
    '.tvn-ctxTab:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
    '.tvn-ctxTab.on{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 30%,transparent);font-weight:600}',
    '.tvn-ctxTab:focus-visible,.tvn-ctxExpand:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
    '.tvn-ctxBody{display:flex;flex-direction:column;gap:11px;min-width:0}',
    '.tvn-ctxLibSection{display:flex;flex-direction:column;gap:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-2);padding:10px 12px;min-width:0}',
    '.tvn-ctxCheck{display:flex;align-items:flex-start;gap:8px;font-size:12.5px;line-height:18px;cursor:pointer;min-width:0}',
    '.tvn-ctxCheck input[type=checkbox]{width:15px;height:15px;margin:2px 0 0;accent-color:var(--dsw-alias-brand-primary);flex:none;cursor:pointer}',
    '.tvn-ctxCheckText{display:flex;flex-direction:column;gap:2px;min-width:0}',
    '.tvn-ctxChecks{display:flex;flex-direction:column;gap:6px;max-height:210px;overflow-y:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);padding:8px 9px}',
    '.tvn-ctxGuide{display:flex;flex-direction:column;gap:6px}',
    '.tvn-ctxMeta{display:flex;flex-direction:column;gap:7px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:9px 10px;font-size:12px;line-height:18px;min-width:0}',
    '.tvn-ctxMetaRow{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
    '.tvn-ctxMetaTitle{font-weight:600;color:var(--dsw-alias-label-primary);font-size:12.5px;line-height:18px}',
    '.tvn-ctxMetaLabel{color:var(--dsw-alias-label-tertiary)}',
    '.tvn-ctxSubTitle{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:600;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;margin-top:2px}',
    '.tvn-ctxSources{display:flex;align-items:center;gap:5px;flex-wrap:wrap}',
    '.tvn-ctxChip{display:inline-flex;align-items:center;font-size:10.5px;line-height:16px;border-radius:999px;padding:1px 7px;margin:2px 4px 2px 0;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-2)}',
    '.tvn-ctxChip.on{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 38%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent)}',
    '.tvn-ctxWb{display:flex;flex-direction:column;gap:5px;min-width:0}',
    '.tvn-ctxList{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:5px;min-width:0}',
    '.tvn-ctxItem{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);padding:6px 8px;display:flex;flex-direction:column;gap:2px;min-width:0}',
    '.tvn-ctxItem.isSkipped{opacity:.82}',
    '.tvn-ctxItemHead{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap;min-width:0}',
    '.tvn-ctxItemName{font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;min-width:0}',
    '.tvn-ctxBadge{font-size:10.5px;line-height:16px;border-radius:999px;padding:1px 7px;background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-tertiary);white-space:normal;overflow-wrap:anywhere}',
    '.tvn-ctxBadge.on{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 38%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent)}',
    '.tvn-ctxWarnings{display:flex;flex-direction:column;gap:3px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary,#c27a1e) 38%,var(--dsw-alias-border-l1));border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#c27a1e) 6%,var(--dsw-alias-bg-layer-1));padding:8px 10px}',
    '.tvn-ctxMessages{display:flex;flex-direction:column;gap:7px;min-width:0}',
    '.tvn-ctxMsg{border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-2);padding:7px 8px;display:flex;flex-direction:column;gap:5px;min-width:0}',
    '.tvn-ctxMsg.isTavern{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 6%,var(--dsw-alias-bg-layer-2));box-shadow:inset 3px 0 0 var(--dsw-alias-brand-primary)}',
    '.tvn-ctxMsgHead{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}',
    '.tvn-ctxMsgRole{font-weight:650;font-size:11.5px;line-height:17px;text-transform:uppercase;letter-spacing:.03em;color:var(--dsw-alias-label-primary)}',
    '.tvn-ctxMsgKind{font-size:11px;line-height:16px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--dsw-alias-label-tertiary)}',
    '.tvn-ctxMsgChars{font-size:10.5px;color:var(--dsw-alias-label-tertiary);margin-left:auto;font-variant-numeric:tabular-nums}',
    '.tvn-ctxExpand{padding:2px 8px;font-size:11px;line-height:16px;flex:none}',
    '.tvn-ctxPre{margin:0;padding:7px 8px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:ui-monospace,SFMono-Regular,Consolas,"Microsoft YaHei",monospace;font-size:11.5px;line-height:1.62;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;max-height:46vh;overflow:auto}',
    '.tvn-ctxLibList{display:flex;flex-direction:column;gap:6px;min-width:0}',
    '.tvn-ctxLibRow{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);padding:8px 9px;min-width:0}',
    '.tvn-ctxLibText{flex:1 1 220px;min-width:0;display:flex;flex-direction:column;gap:2px}',
    '.tvn-ctxLibActions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:none}',
    '.tvn-ctxSnippet{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;overflow-wrap:anywhere}',
    '.tvn-ctxEditor{display:flex;flex-direction:column;gap:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-1);padding:9px 10px;min-width:0}',
    '.tvn-ctxJson{min-height:220px;height:34vh}',
    '@media (max-width:520px){.tvn-ctxDialog{padding:12px}.tvn-ctxLibRow{flex-direction:column}.tvn-ctxLibActions{width:100%}}',
    '.tvn-btnPrimary{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-layer-2))}',
    '.tvn-btnPrimary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 17%,var(--dsw-alias-bg-layer-3))}',
    '.tvn-btnDanger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 7%,var(--dsw-alias-bg-layer-2))}',
    '.tvn-btnDanger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,var(--dsw-alias-bg-layer-3))}',
    '.tvn-btnSmall{font-size:11px;line-height:16px;padding:2px 8px;border-radius:7px}',
    '.tvn-input{font:inherit;font-size:12px;width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);padding:6px 8px;line-height:1.5;outline:none}',
    '.tvn-input:focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent)}',
    '.tvn-input:disabled{opacity:.6}',
    '.tvn-ctxHint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}',
    '.tvn-ctxCode{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10.5px;line-height:16px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}',
    '.tvn-ctxPreviewLabel{font-weight:600;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);min-width:0;overflow-wrap:anywhere}',
    '.tvn-ctxField{display:flex;flex-direction:column;gap:5px;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary);min-width:0}',
    '.tvn-ctxWarning,.tvn-ctxError,.tvn-ctxNotice{font-size:12px;line-height:18px;border-radius:8px;padding:7px 9px;overflow-wrap:anywhere;display:flex;flex-direction:column;gap:6px;align-items:flex-start}',
    '.tvn-ctxWarning{border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary,#c27a1e) 40%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#c27a1e) 7%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-secondary)}',
    '.tvn-ctxError{border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-state-error-primary)}',
    '.tvn-ctxNotice{border:1px solid color-mix(in srgb,var(--dsw-alias-state-business-primary,#2e8b57) 38%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2e8b57) 8%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-secondary)}',
    '.tvn-storyDialog .tvn-ctxBody{display:flex;flex-direction:column;gap:10px}',
    '.tvn-storyPanel{display:flex;flex-direction:column;gap:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-2);padding:10px 12px;min-width:0}',
    '.tvn-storyButtonRow,.tvn-storyActions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}',
    '.tvn-storyVariantRow{display:flex;flex-direction:column;gap:6px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);padding:8px 9px;min-width:0}',
    '.tvn-storyVariantNav{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}',
    '.tvn-storyPosition{font-variant-numeric:tabular-nums;font-weight:650;font-size:12px;color:var(--dsw-alias-label-primary);white-space:nowrap}',
    '.tvn-storyVariantList{display:flex;flex-direction:column;gap:4px;min-width:0}',
    '.tvn-storyVariantItem{display:flex;align-items:center;gap:6px;flex-wrap:wrap;border:1px solid transparent;border-radius:7px;padding:4px 6px;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary);min-width:0}',
    '.tvn-storyVariantItem.isCurrent{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 38%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent);color:var(--dsw-alias-label-primary)}',
    '.tvn-storyFloor{display:flex;flex-direction:column;gap:7px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);padding:9px 10px;min-width:0}',
    '.tvn-storyFloorHead{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;font-size:12px}',
    '.tvn-storyMsg{display:flex;flex-direction:column;gap:3px;border-left:3px solid var(--dsw-alias-border-l2);border-radius:6px;padding:6px 8px;background:var(--dsw-alias-bg-layer-1);min-width:0}',
    '.tvn-storyMsg.isUser{border-left-color:var(--dsw-alias-label-tertiary)}',
    '.tvn-storyMsg.isAssistant{border-left-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 5%,var(--dsw-alias-bg-layer-1))}',
    '.tvn-storyRole{font-size:11px;font-weight:650;line-height:16px;color:var(--dsw-alias-label-secondary)}',
    '.tvn-storySnippet{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;overflow-wrap:anywhere}',
    '.tvn-storyHit{display:flex;flex-direction:column;gap:5px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);padding:8px 9px;min-width:0;margin-top:5px}',
    '.tvn-storySearchRow{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}',
    '.tvn-storySearchInput{flex:1 1 220px;min-width:0}',
    '.tvn-storyMemoryItem .tvn-ctxPre{max-height:26vh}',
    '@media (max-width:520px){.tvn-storySearchInput{flex-basis:100%}}',
  ].join('\n')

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


      return createTavernClient(React, __renderModule, __sceneModule, __tvnFeatures, __tvnHooks);
    },
  });
})();
