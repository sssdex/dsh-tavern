/**
 * dsh-tavern-scene —— 客户端 bundle（浏览器侧）。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 加载契约（务必保持）
 * ═══════════════════════════════════════════════════════════════════════════
 *   window.__ModuleLoader__.load({ id, factory }) —— id 必须等于包名，
 *   factory 返回 { inject, apply }。宿主把多个插件的源码拼进同一个 <script>，
 *   所以整个 bundle 包一层 IIFE，避免顶层 const 泄漏到全局词法作用域。
 *   本文件是**手写的最终产物**，没有构建步骤，改完重启 DSH 即可。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 这个插件干什么
 * ═══════════════════════════════════════════════════════════════════════════
 * 酒馆会话里加载了哪张角色卡，聊天列就换成那个角色的场景：
 *   · 氛围底：同一张卡图重度模糊 + 压暗铺满
 *   · 立绘：原图按原分辨率 contain，贴右侧，保持清晰
 *
 * 为什么不能直接铺满：本机 19 张卡实测，16 张有图的里 12 张是 512×768、
 * 2 张 400×600（2:3 竖构图）。铺 16:9 横屏要放 2–3.75 倍且裁掉 40–60%
 * （多半裁到头）。「不拉伸」和「不糊」在 512 宽的图上无法同时成立 ——
 * 所以底必须是**刻意**的糊（blur），不是放大的糊。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 四道闸（任何一关不过就彻底不接管，页面一个字节都不变）
 * ═══════════════════════════════════════════════════════════════════════════
 *   闸 1  预设白名单：会话的 agentPreset 不在白名单 → 什么都不做。
 *   闸 2  认得到卡：没从会话里认出卡目录 → 什么都不做（保留原生外观）。
 *   闸 3  图真的能取到：预加载成功才算数。**404 时绝不改底色** ——
 *        这一点踩过一次：先改底色再等图，图 404 就露出一片死黑。
 *   闸 4  只影响自己的那一列：底色透明是打在「我们挂了层的那一个聊天列」上的
 *        属性 `[data-ts-host]`，不是全局选择器。同一时刻别的会话、别的列
 *        一个像素都不变。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 怎么认「当前在演哪张卡」（本插件最脏的一段，说清楚为什么这么写）
 * ═══════════════════════════════════════════════════════════════════════════
 * 预设（tavern-play）的设计是「模型自己 glob / read 找 card.md」，卡名只活在
 * 模型上下文里。查过的所有正规通道都没有它：
 *   · SessionSnapshot 16 个字段全是生命周期状态，没有业务槽；
 *   · SessionBinding 只有 4 个成员，没有自定义会话状态；
 *   · dsh-inject/lib/session-state.js 是纯进程内预设开关，不是通用 KV；
 *   · state.json 没有 cardId，而且是全局共享一份，不是每会话一份。
 *
 * 所以只能旁路：订阅 binding.eventSource，从 `tool/call` 事件里抓模型读卡的
 * 那一刀，从 arguments 的 file_path 反推卡目录名。
 *
 * 数据结构（已在 app.asar 源码里核对，不是猜的）：
 *   · 窗口条目 = { type: 'event' | 'transient', event }（api-session-controller
 *     src/client/contract/events.ts:23-25）
 *   · change.kind ∈ 'replace' | 'prepend' | 'append' | 'settle-assistant'
 *     （同上 :98-106）
 *   · tool/call 的 data = { turn, step, callId, name, arguments }，
 *     arguments 是**模型产出的原样 JSON 字符串**（dsh-session/src/types.ts:369）
 *
 * 已知弱点（写在明面上，不装看不见）：
 *   1. 只在「模型真的读过 card.md」时成立；用户直接粘贴设定开演的会话没有卡；
 *   2. 换卡时如果模型没读卡，会停在上一张；
 *   3. 会话历史分页，`prepend` 只带来更旧的事件，所以只信 `append`/`replace`。
 */

;(() => {
  window.__ModuleLoader__.load({
    id: 'dsh-tavern-scene',
    factory(require) {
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
              const allowed = preset !== null && allowlist.includes(preset)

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
    },
  })
})()
