# 酒馆 · @local/dsh-tavern

DSH 的统一酒馆插件。一个包提供右侧栏角色卡面板、M1 上下文装配层（角色卡版本 / 世界书 / 用户人设 / 常驻指导 / 只读请求预览）与 M2 消息级对话操作和每分支记忆（逐楼重写 / 改输入 / 修订角色回复续写 / 版本切换 / BM25 中文检索），并把原先四个酒馆插件的能力收在一起，在 **设置 → 酒馆** 里各自可开关。

## DSH Go 手机版适配（v1.1.0）

同一个包同时服务桌面/网页端和 DSH Go（`ccch1mneyyy/dsh-Go`，DSH `0.3.0-rc.2` 基线）：

- **原生角色卡面板**：`package.json.dshGo` 声明输入框上方「酒馆」胶囊（`composer.actions.tavern-open`）和原生面板 `tavern`（插件详情、全部功能、聊天页插件弹层）。`lib/go-panel.mjs` 通过 `ctx.dshGo.panel` 列出已载入角色卡（最多 30 张，带标签与开场数）；点一张卡返回 `insert` 效果，把 `加载 <角色名>` 放进输入框，由用户自己发送，不会自动发送或改文件。目录为空时提示先在网页版导入。
- **使用方式**：在 DSH Go 里新建/切换到 `tavern-play`（酒馆·扮演）预设的对话，点「酒馆」胶囊，再点一张卡并发送；也可以直接手输 `加载 <角色名>`。完整导入、编辑、版本、上下文预览等仍在官方网页版酒馆面板里完成；DSH Go 的网页岛 / 网页版入口可打开它。内置的 DSH Go 原生「酒馆」模块与本插件是两套实现，数据互不自动迁移。
- **spell-writer 整合进 `tavern-play`**：`lib/spell-writer.mjs` 读取随包附带的 `prompts/spell-writer.txt`（灵咒的 ENI Lite Writer 稿），仅当会话解析出的 agent preset 是 `tavern-play` 时，以独立系统段 `dsh-tavern-spell-writer`（order 5160）注入；切到 `tavern-adult` / `tavern-prep` / 普通预设时不注入，并带 replacement/retirement 撤回通知。角色卡装配正文与 persona 原文不改。提示词文件以 **AGPL-3.0-only** 分发（全文与出处见 `prompts/`），其余代码仍为 MIT。
- **防撤回（默认开启）**：`lib/anti-withdraw.mjs` 包装 `llm/stream`；模型已流出非空白正文且未开始工具调用，流却以内容审核失败（如 `CONTENT_REFUSED` / `content_filter`）结束时，只把该终止改写为正常 `stop`，让宿主保存并显示已经生成的回复。不重试、不续写、不伪造正文；无正文的拒绝、用户中止、其它错误照常透传。配置 `antiWithdraw: false` 可关闭。
- **兼容范围**：`engines.dsh` 放宽为 `>=0.3.0-rc.2 <0.4.0-0`。本机安装：`dsh plugin --profile web add /绝对路径/dsh-tavern`；改 `lib/` 后需重启引擎。
- **验证边界**：已通过 `node --test test/*.test.mjs`（256 项）与 DSH Go `plugin-kit check`（清单/视图/原生动作经测试宿主验证）；未在真实 Android 手机上做端到端 GUI 验收。

## 有什么

- **右侧栏「酒馆」面板**（左侧栏底部「酒馆」按钮或右侧栏引导页进入）
  - 展示 `D:\DeepSeek-DSH\tavern\cards\<卡名>-<哈希>\card.md` 里已加载的角色卡；有原图的显示封面，没图的用首字占位。
  - **导入角色卡**：PNG（SillyTavern V1/V2/V3 的 tEXt 元数据）或 JSON；导入后生成 `card.md` / `state.json` / `meta.json`，PNG 另存 `original.png`。重复导入同一张卡会保留已有 `state.json`。M1 起内嵌 `character_book` 会原样保存在 `meta.json.character_book`（含未知字段），供运行时世界书按会话启用/停用；`card.md` 里的静态「世界观与设定」节只作兼容展示。
  - **通过 ZIP 压缩包导入**：导入文件选择器直接选 `.zip`（≤128 MB），一次导入包内所有 `.png` / `.json` 角色卡；支持嵌套目录、UTF-8 或 GBK 文件名、store 与 deflate 压缩，校验 CRC；自动跳过 `manifest.json`、`__MACOSX`、隐藏垃圾文件和非卡文件。本插件「导出全部」生成的 ZIP 可直接重新导入。单条损坏只记入 `archive.errors`，其余卡照常导入；界面会提示成功张数、失败数与首个失败原因；无任何角色卡候选（`tavern/archive-empty`）、加密条目、ZIP64 或不支持的压缩方式会被明确拒绝/跳过。
  - **导出角色卡**：卡片的每张封面卡片底部有导出按钮，编辑页底部也有。优先导出原卡文件（PNG/JSON）；原文件不在磁盘时，按 `card.md` 重建 V2 JSON，并明确提示是重建导出。
  - **一键导出全部**：面板操作行「导出全部」把每张卡的原卡文件或重建 JSON 全部放进一个 `tavern-cards-<时间戳>.zip`（store 模式、UTF-8 文件名，含 `manifest.json`），一次下载。
  - **批量删除角色卡**：面板操作行「批量删除」进入多选模式：点卡片勾选、可「全选/取消全选」，点「删除所选（N）」确认后删除。删除不是物理擦除：整个卡片目录移到 `D:\DeepSeek-DSH\tavern-plugin\deleted\<时间戳-进程-随机>\<卡目录>`，从面板与开场选择状态中移除；要恢复时把它移回 `cards` 目录后点刷新。
  - **入口位置可多选**：设置页「酒馆入口位置」三个可同时勾选的选项：
    - `左侧栏导航`：与「插件」同一列的全局面板入口，点开在主区域展示整套角色卡面板（默认开）。
    - `左侧栏底部`：与「设置」并排的小按钮，打开右侧栏酒馆标签（默认开）。
    - `右侧栏引导页`：右侧栏空着时引导页里的「酒馆角色卡」卡片（默认开）。
    切换立即生效（动态注册/注销 slot 与页签），至少保留一个；全部关会被 Host 以 `tavern/entries-required` 拒绝。
  - 每张角色卡上的浅色圆形按键与底部新按钮：
    - 左边（笔图标）：打开**编辑角色卡（整张卡）**。编辑器标签：`正文`（原始 `card.md`，带 AI 补充 / AI 修改，AI 只出稿不写盘）、`人物设定`（身份、性格、说话风格、场景与约束等小节）、`世界树 / 世界书`（世界观与设定整节，保留导入时展开的所有条目）、`开场与对白`、`资料 / 状态`（`meta.json`、`state.json` 与卡目录里其他文本资料，JSON 保存前校验）、`照片`。所有文本组成统一走带旧文件备份的原子保存。
    - 右边（场记板图标）：打开**选择开场并直接开演**。列出默认开场和备选开场；顶部「开场版本」可选版本，旁边的「创造新开场」按钮可让 AI 按要求写一段新开场（先预览，确认后保存并自动形成新版本）。**点任意一个开场场景**会把它设为当前开场并立即按它启动对话，同时记入角色卡的对话列表。点整张卡仍按当前开场开演。
    - 底部新增 **对话按钮**（气泡图标 + 当前数量）：打开这张卡自己的**对话管理**。每次从该卡开场（整卡或指定开场）都会记录 `{会话 id、开场序号、创建时间}`；列表按角色卡保存顺序显示，可点一条**打开继续聊**、用上移/下移按钮**调整顺序**、或点垃圾桶**删除**。删除会先归档 DSH 里对应的会话（停止其中活动）再从角色卡列表移除；归档接口报错时保留记录供重试。一个角色卡可保存多个开场对话，Host 每张卡最多 200 条并自动按会话 id 去重。
  - **点整张卡片开始对话**：在该工作区显式带上「酒馆工作区预设」的预设 id（本机 `E:\酒馆` → `tavern-play`）新建会话；M1 起在发送第一条消息**之前**先调 `/api/tavern/context/session/init` 固定本会话的资料绑定（卡 + 当前版本 + 预设；失败只提示并继续走旧读卡兜底），再发送 `加载 <卡名>`（选中的备选开场追加 `开场用备选开场 N`）；提示词被接受后调用 Host `/api/tavern/conversations/add` 记入该卡对话列表。不会用全局默认预设，也不改工作区预设设置。
  - **酒馆资料与只读预览**（M1）：`tavern-play` / `tavern-adult` 会话（或从酒馆打开的会话）标题栏工具区有「资料 / 上下文」按钮，见下文「上下文装配层（M1）」。
  - **消息 / 记忆**（M2）：同一标题栏的「消息 / 记忆」按钮打开逐楼操作、旧回复版本切换与本分支笔记 / 历史原文检索，见下文「消息级操作与每分支记忆（M2）」。

## 设置页开关

设置页新增「酒馆」一节，登录后的桌面端/网页端可见：

| 开关 | 作用 | 默认 |
|---|---|---|
| 酒馆预设与备卡 | 提供 `tavern-play`（酒馆·扮演）与 `tavern-prep`（酒馆·备卡）两个预设。**关闭**后，Host 在 `sessionController.create` 处拒绝用这两个预设新建会话（进行中的会话不受影响；预设条目仍由 DSH 加载）。 | 开 |
| 回话分层排版 | 原 `dsh-tavern-render`：只在 `tavern-play` 会话里叠加渲染结构化回话。关闭时立刻还原已改的正文容器，之后不接管。 | 开 |
| 角色卡场景背景 | 原 `dsh-tavern-scene`：按会话读到的角色卡给聊天列铺氛围底与立绘。关闭时立刻卸载所有层并摘掉宿主属性。 | 开 |
| 开局模型接力 | 原 `dsh-tavern-model-handoff`：新酒馆会话先用「开场模型」读卡 / 跑工具；并行工具会等最后一个 `tool/result` 落定，或首回合结束后一次切到「继续模型」写正文。服务 `tavern-play` 与 `tavern-adult`；开场与继续都会写入可确认的思考档位。默认关；关闭时完全不动模型。 | 关 |

同一节里还能选：

- **AI 编辑模型**（提供商 + 模型；默认跟随 DSH 模型目录默认项）。
- **接力模型**：`开场模型`（provider + model）与 `继续模型`（provider + model）分别选择，另有 `继续模型思考档位`（`off/minimal/low/medium/high/xhigh/max`）。默认 `workbuddy-global/deepseek-v4.1-flash` 开场、`workbuddy-global/kimi-k3.2-flash` + `off` 继续（旧默认 `zzz1/*`、`workbuddy-global/hy3` 已随目录变化废弃）。每次创建新的 `tavern-play` / `tavern-adult` 会话时读取最新配置并做会话级快照：开场锁开场模型，切换时用该会话自己的继续模型和档位；改设置不会中途改写已开始的会话。开场步骤也按同一档位（`off` = 能关则关，否则最低可用档）。旧 `state.json`（v1）若仍是失效的 `workbuddy` 默认路由，新 Host 会在读取时自动迁移并开启接力；用户之后在设置页关闭会写回当前 schema，重启不会再自动打开。schema 现为 v3（新增 `context` 缺省配置），v2 里用户显式保存的关闭选择（如 `modelHandoff:false`）原样保留。
- 查看酒馆工作区、采用的预设与当前已加载角色卡数量。

## 整卡编辑与 AI 照片

- **人物 / 世界树 / 开场 / 资料** 都来自同一张卡的磁盘文件，不另造第二份设定：`人物设定`、`世界树 / 世界书`、`开场与对白` 三个标签是对 `card.md` 小节的直接结构化编辑，保存写回 `card.md`；`资料 / 状态` 编辑 `meta.json`、`state.json` 以及卡目录里其他已有文本文件（`.md/.json/.txt/.yaml/.yml/.csv/.xml`），每次写盘前把旧文件复制到 `backups`，写文件用临时文件 + rename。
- **照片**：`<卡目录>/photos/` 保存 AI 生成图，`photos/manifest.json` 记录图片 id、文件、风格、模型、创建时间与脱敏后的外观摘要；`meta.json.coverPhoto` 指向当前 AI 封面。生成后自动设为封面。照片页始终显示「封面选择」：左边是当前封面预览，右边固定列出**原始封面**（有原图时）和**每一张历史 AI 生成图**，点任意一项即切换，当前项带勾；下方「AI 生成记录」可管理、删除生成图，删掉当前 AI 封面会回退原图。只改 `coverPhoto` 指向，不删除原图或历史图。`resolveCardImage` 与场景/卡片封面都优先读取当前封面，`?original=1` 仍可读原图。
- **AI 生成照片**（`POST /api/tavern/photo/generate`，照片页按钮）：只从 `card.md` 的「身份档案 / 角色档案」与「外貌 / 外观 / 形象 / 衣饰」等小节抽取形象并自动审核，不再因学生 / 未成年信号或缺少年龄字样硬拒绝。
  - **学生 / 未成年类人设**：检测到相关信号时，不把原卡任何身体、性、暴力、敏感描写送出去，直接改用固定的适龄校园肖像模板；按人设性别输出「女学生」或「男学生」（女生优先女学生），固定为整洁完整的校园制服（长袖上装、及膝下装）、头肩至上半身、自然平和神情，正向描述健康校园日常。`Denise-chan` 与 `老父亲和三个肥O幼女的O乱日常` 两张卡仍明确不进入 AI 生成流程。
  - **其余人设**：按安全成年人像模板生成；整句丢弃含露骨性、性暗示、暴力血腥、成瘾物等敏感词的句子，只保留面貌、发型、眼睛、肤色、身材、服装、配饰、气质等具体外观分句，再做全量二次过滤；缺少年龄字样时不再报错，没有可用外观时回退到安全的默认成年形象摘要。
  - 最终提示词是固定安全模板 + 脱敏摘要（或纯校园模板），**本身不包含任何敏感词**。画面风格只能从写实、电影、二次元、油画、水彩、水墨白名单选。
- 生图后端复用本机 DSH imagegen MCP 的同一中转（`https://api.apikey.fan/v1/images/generations`，模型列表与 MCP 一致，默认 `gpt-image-2.6-flare`、竖幅 `1024x1536`）；API Key 通过 DSH credentials 的 `IMAGEGEN_API_KEY` / `SEEDREAM_API_KEY` 解析，不写进插件状态或日志。生成结果校验 PNG/JPEG/WebP 魔数与大小后保存；失败返回明确错误而不保存。


## 角色卡年龄无害化

- **入口**：面板操作行「年龄 / 幼态词」处理全部可处理角色卡；编辑角色卡底部同名按钮只处理当前这一张。点击后先弹出**勾选面板**：`年龄`默认勾选，`幼态词`默认不勾选（暂时不改）；至少勾选一项。确认勾选后先调 `POST /api/tavern/sanitize-age`（`dryRun: true`）预览会改多少处并再次确认，再实际落盘；请求体为 `{ age, minorTerms, dryRun }`，省略选项时默认 `{ age: true, minorTerms: false }`。编辑器有未保存修改时按钮禁用，避免覆盖手改内容。
- **处理规则**（`lib/age-safe.mjs`，纯本地确定性改写，不调用 AI）：
  - 数字年龄低于 18 → 改为 18 及以上：单独年龄写 18 / 十八；范围（如 `15-16岁`、`age: 16-17`）从 18 起保留原跨度；约数（十六七岁、十几岁）写「十八九岁」；`未满14岁` 变 `未满18岁`；英文 `age: 12`、`"age":11`、`16 years old` 同样处理。已经 18 岁及以上的数值不改。
  - 「大四岁 / 相差两岁 / 年长…」等年龄差表达不改；否定性安全边界如「不写未成年」「不涉及未成年人」「避免把…未成年人写成浪漫」原样保留，不会反转成相反含义。
  - 「年龄」选项还处理肯定语气的「未成年」状态：未成年少女→年轻女性、未成年少年/男孩→年轻男性、未成年孩子/未成年人→年轻人、未成年小穴→私处；未知搭配用「未满18岁」等中性阈值表述。否定性安全边界仍保留。
  - 「幼态词」只有显式勾选 `minorTerms: true` 才处理；只做**词级替换**，去除过分幼态用词，但保留体型、性格、语言习惯、爱好、身份及其余原文，不刻意堆叠「成年」字样：萝莉/幼女/小萝莉→娇小女性、幼童/儿童/孩童/幼儿→年轻人、幼妻→娇妻、正太→清秀男性、萝莉音→清亮偏高声线、萝莉控/幼女控→娇小女性爱好者、正太控→清秀男性爱好者；小学生→学生（保留学生身份），小学生体型/萝莉体型→娇小女性体型，幼态→娇小，幼齿→贝齿，幼穴→私处、幼臀→臀部；婴儿形态→自然形态、婴儿面容→柔和面容。`婴儿肥`、婴儿爽身粉/润肤霜/哭声、幼猫、幼兽、幼体（玄幻兽类幼体）、少女/男孩/女孩、孩子、高中生/JK/学生、幼年/童年等非明确幼态或非当前年龄的说法不替换。只勾幼态词时，数字年龄和未成年状态不改；只勾年龄时，上述幼态词全部原样保留。
  - 只改 `card.md`、`meta.json`、`state.json` 的文本/年龄值；`meta.source`、`originalName`、`coverPhoto` 等路径字段、非年龄数字、结构与所有其他设定原样。
- **改名与迁移**：只有勾选幼态词、且卡名（`card.md` 一级标题 / `meta.json.name`）里的幼态词被替换后，才把卡目录从旧名改成新名（保留原 `-<6位哈希>` 后缀），并同步迁移 `state.json` 的 `openings`、`conversations` 键，历史开场与对话记录不丢；默认只改年龄时不会改名；只因为旧目录名和标题标点不同也不会顺手改名。
- **安全与备份**：每张卡写前把旧 `card.md` / `meta.json` / `state.json` 备份到 `D:\DeepSeek-DSH\tavern-plugin\backups\`，文件用临时文件 + rename 原子写；目录改名失败会回滚文件。处理幂等：再点一次报告无需改动。`Denise-chan`、`老父亲和三个肥O幼女的O乱日常` 两张受保护卡批量时直接跳过（不读不写），单卡请求返回 403 `tavern/sanitize-protected`。
- **一键回退**：面板操作行与编辑角色卡底部都有「回退上次处理」（`POST /api/tavern/sanitize-age/undo`）。每次单卡处理或整次批量处理作为一组记入 `backups/sanitize-history/index.json`（保留最近 20 组，文件快照在 `backups/sanitize-history/<opId>/`）。点一次恢复最近一组：写回处理前的 `card.md` / `meta.json` / `state.json`；若处理时改过卡名，同时把目录改回原名并把 Host 状态里的 `openings`、`conversations` 键迁回。连续点可继续撤销更早的处理。回退前校验当前文件哈希：如果处理后的文件又被手改、移动、删除或原目录名被占用，整组回退会被拒绝并报 `tavern/sanitize-undo-conflict`，不会覆盖手改内容；没有记录时返回 404 `tavern/nothing-to-undo`。
- **范围说明**：只处理酒馆实际读取的 `card.md` / `meta.json` / `state.json`；原始导入的 `original.png` / `original.json` 二进制不重写，因此「导出」仍优先导出原卡文件（原文件保留原样）；不把普通校园/学生角色强制改年龄，不重写与年龄无关的性、暴力、关系或世界观设定。
## 角色卡版本与开场选择

- **什么时候形成版本**：首次编辑或首次打开开场选择时，当前内容记为「初始版本」。之后每次保存正文（`/card/save`）、保存资料（`/card/files/save`，一次保存多个文件只形成一个版本）或年龄/幼态词处理实际改动一张卡时，都会形成新版本，默认名 `版本 N`，并设为当前版本；纯切换版本、重命名版本、改封面/照片不形成新版本。
- **快照内容**：`<卡目录>/versions/manifest.json` 记录版本 id、名字、创建时间、来源和当前版本；`<卡目录>/versions/<版本id>/` 保存 `card.md`、`meta.json`、`state.json` 及卡内其他可编辑文本资料。不包含 `original.*` 原始卡、`photos/` 生成图、旧 `.bak` 或 `versions/` 自身，所以切换版本不会丢封面、照片或历史版本。
- **自定义版本名**：编辑角色卡新增「版本」标签，列出全部版本；每一行可直接输入新名字点「重命名」（或按 Enter，1–80 字符），也可点「设为当前」切回某个版本。`GET /api/tavern/versions?id=`、`POST /api/tavern/version/rename`、`POST /api/tavern/version/activate`、`GET /api/tavern/version/preview`。
- **开场时选版本**：开场页顶部有「开场版本」下拉框，选中后先只读预览该版本的开场白列表（`/version/preview` 不切当前版本）；点任意开场时才先激活所选版本（写回该版本快照并备份当前文件）、把该开场设为当前开场，再按酒馆预设发送「加载 <卡目录名>」开演。直接点整张卡仍用当前版本。
- **与年龄处理回退的关系**：年龄/幼态词处理会形成版本；一键回退时除恢复文件/目录/对话键外，也会移除那次处理新建的版本并把当前版本指回处理前的版本。其他手改内容不会因版本切换被覆盖前无备份。

## AI 创造新开场

- **入口与流程**：开场选择页顶部「创造新开场」按钮打开生成窗口。先在「模型提供商 / 模型」下拉框里选一个当前模型目录中可用的模型，再输入新开场的要求，点「生成新开场」。结果先作为候选稿显示在可编辑文本框里，不会自动写入；点「保存为新开场」才真正追加。生成请求为 `POST /api/tavern/opening/generate`（`{ id, instruction, provider, model }`），保存请求为 `POST /api/tavern/opening/save`（`{ id, text }`）。
- **内置成人向预设 `tavern-adult`**：生成时读取随插件自带的 `lib/presets.mjs`，不依赖 `dsh-omnipurge`、`dsh-inject` 或任何外部预设插件。请求带上当前角色卡全文、用户要求和「只输出开场白正文」的输出约束，并保留明确成年、自愿、非未成年人、不绕过安全规则的内容边界。`GET /api/tavern/models` 返回 `openingPreset`（`id: tavern-adult`, `sourceId: builtin`, `available: true`）。本插件不内置第三方破甲预设 `omni-nsfw`，也不做年龄改写或安全规则绕过。
- **追加位置**：若 `meta.json.alternateGreetings` 非空，新开场追加到该数组并写回 `meta.json`；否则追加到 `card.md` 的 `## 备选开场` 末尾（没有该节就在文末创建 `### 备选 N`），不会改动默认开场，也不会影响后面的其他二级小节。生成稿会先清洗掉代码围栏、编号标签、会破坏结构的标题与 `### 备选 N` 标记；保存内容上限 20000 字符。
- **版本与选择**：保存新开场会写入当前版本并自动形成新版本（来源 `opening-ai`，默认名 `版本 N`），同时把新开场设为当前开场；旧版本和默认开场仍可在版本下拉框中选回。生成只调用模型、不写盘；模型调用失败、被截断或返回空稿时不会写入角色卡。
- **版本限制**：生成基于当前版本内容。开场页正在只读预览历史版本时，「创造新开场」按钮会禁用并提示先切回当前版本，避免把新开场写错版本。

## 酒馆导航与返回

- **会话标题栏返回按钮**：从酒馆开始新开场或从「角色卡对话」打开一条已有对话时，会按 `sessionId` 记住来源页面。该会话标题栏工具区（重启按钮左侧）显示「返回选择开场」「返回角色卡对话」或「返回酒馆」按钮；点击后重新打开酒馆面板，并恢复到对应卡片的开场选择页或对话列表，而不是回相册。来源按会话保存，只有从酒馆打开的会话才显示此按钮。
- **导航记忆**：酒馆当前所在的卡片/页面（开场选择、角色卡对话、编辑页或相册）保存在客户端内存中；主面板关闭后再次打开会回到上次页面。面板重新挂载时用最新的角色卡列表刷新卡片对象，卡片已不存在则回相册。
- **删除对话不再跳去空白会话**：删除当前正在查看的会话时，DSH 归档当前会话会清空主视图并回到空白会话；酒馆对话列表在归档后重新选回当前主面板，并记住原来的「角色卡对话」页面，因此删除后仍留在同一张卡的对话列表。删除非当前会话不切换界面；只有归档/删除成功后才会移除该会话的返回来源。

## 对话回退与重新对话

- **入口**：酒馆扮演会话（`tavern-play` / `tavern-adult`）或从酒馆打开的会话，标题栏工具区显示「回退对话」按钮。点击后读取该会话的全部历史事件，列出正常结束的检查点；不会影响非酒馆会话。
- **快速回退**：默认选中「回退到上一轮结束」——空閒时取倒数第二个正常完成的 `turn/end`（丢掉最后一轮回复），运行中取最近一个已完成轮次（丢掉正在进行的一轮）；如果只有一轮或没有已完成轮次，则回到「会话开头」（第一条用户消息之前）。
- **自选检查点**：弹窗按从新到旧列出「第 N 轮结束」以及会话开头；每项带本轮回复预览和下一句用户原话。用户可任选一个检查点，原会话不删除，DSH 原生 `forkSession({ atSeq })` 会创建一条新分支并在工作区里打开。
- **修改后重发**：检查点弹窗自带文本框，预填被丢弃那一轮的用户原话，可改写成新消息；「回退并发送」先 fork 子会话，再通过 Host `/session/send` 把新消息提交到子会话并打开它；「只回退」只创建并打开分支。发送失败时保留已创建的子会话引用，修改后可重试或点「只回退」打开它。
- **记录继承**：若父会话存在于某张卡的对话记录里，回退产生的新分支会以相同的开场序号加入该卡对话列表；标题栏返回按钮的来源也继承到子会话。
- **接口与测试**：`GET /api/tavern/session/checkpoints?id=<sessionId>`（Host 分页读取 DSH `sessionController.events`，解析用户/助手持久事件，仅保留 `reason.kind === 'completed'` 的轮次）；`POST /api/tavern/session/send`（`{ id, text }`，调用 `sessionController.prompt` 提交文本）；纯检查点解析在 `lib/rewind.mjs`。
## 上下文装配层（M1）

**用户结果**：导入带世界书 / 人设的卡后按会话选好资料就能直接演；正文模型直接用已装配的卡面、命中的世界书、用户人设、常驻指导与状态，不需要先调工具读 `card.md`；可以打开只读预览核对「本轮实际发送了什么 / 为什么某条世界书生效」。仅对 `tavern-play` / `tavern-adult` 且已绑定（或有旧对话映射）的会话生效，编程会话不受影响。

### 入口

- 在酒馆会话标题栏点 **「资料 / 上下文」**（`dsh-tavern-context`，与「回退对话」并排），弹窗三个标签：
  - **会话资料**：角色卡、卡版本（跟随当前 / 固定版本）、内嵌世界书开关、独立世界书多选、用户人设（不选 / 人设库 / 本会话自定义覆盖文本）、作者注释 / 常驻指导开关与文本、提示词装配预设；「保存并预览」调用 `POST /api/tavern/context/binding/save`，下一轮生效。显式关闭的 Guide 会保留文本但 `enabled:false`，装配时不出现。
  - **素材库**：新增 / 编辑 / 删除用户人设；导入独立世界书 JSON、编辑原始 JSON、库级启停、导出、删除；查看内置与自定义提示词预设（内置 `balanced` / `compact` 只读；自定义预设可用 `POST /api/tavern/context/prompt-preset/save` 保存后在这里选择，UI 目前可选用与删除）。所有文本都按 React 文本节点渲染，不用 `innerHTML`。
  - **请求预览**：见下。
- 开场流程在第一条消息前自动 `POST /api/tavern/context/session/init`：默认绑定该卡并固定到当时的当前版本；旧会话没有显式绑定时从 `state.json.conversations` 反查卡 id 懒生成默认绑定（不写盘，首次保存或分叉时才固化）。
- 回退重开 / 分支：客户端 fork 后调用 `/api/tavern/conversations/add` 会带 `inheritFrom:<父 sessionId>`，Host 把父绑定**深拷贝**给子会话；之后父子各自修改只影响自己。native fork 不带父链时无法自动继承，仍是已知边界。

### 注入方式与顺序

- 真实注入走 DSH 0.3.0 官方 `ctx.systemPrompt.context({ name:'tavern:context', required:true, interpolate:false, text })`：动态上下文由 DSH 作为 `runtime-context` user 快照落盘，内容不变不重复追加，变化时新快照声明取代旧快照。`required:true` 使它在 persona 的 `includeRuntimeContext:false` 下仍保留；其它预设、未绑定会话、读取/装配异常一律返回空串。`interpolate:false` 保证卡面里的花括号不过模板引擎。
- `tavern-play` / `tavern-adult` 预设新增官方同款 `optional-working-directory-context`（`@deepseek-ai/dsh-working-directory-context`，`required:false`）遮蔽全局 required 的工作目录行，再由 `includeRuntimeContext:false` 抑制可选开发上下文，酒馆快照里不再混入编程助手上下文；目录校验仍由 Host 负责。其它会话完全不受影响。
- 装配由唯一的 `lib/tavern-runtime.mjs#buildTavernAssembly` 完成，provider 与预览预测调用同一函数。注入文字以 `【酒馆会话资料｜dsh-tavern 装配】` 开头，声明「是设定不是用户发言」；`balanced` 预设的顺序为：**世界书·角色卡前（before_char）→ 角色卡正文 → 世界书·角色卡后（after_char）→ 用户人设 → 作者注释/常驻指导 → 世界书·深度插入（at_depth）→ 角色状态（state.json 原文）**。`compact` 不注入状态，其余相同。
- 卡版本固定时读 `<卡目录>/versions/<版本id>/` 的 `card.md` + `meta.json`（内嵌世界书同为该版本），`state.json` 永远读卡目录当前值以便模型低频更新状态；跟随当前则都读磁盘当前值。固定版本不存在或不完整时**不会**回退到当前卡：跳过角色卡内容并给 `version_missing` warning，需在「资料 / 上下文」重选版本或改回跟随当前。卡 `meta.character_book` 能正常解析时，装配会剥掉 `card.md` 的静态「## 世界观与设定」整节，避免关闭世界书后静态节仍泄漏或与动态条目重复；没有原始书的旧卡保持静态内容不动。
- `tavern-play` / `tavern-adult` 提示词已改为：看到装配标识就直接使用已装配卡面/世界书/人设/注释/状态，不读 `card.md` / `state.json`、不扫目录、不解 PNG；仅当本轮完全没看到装配标识时才走原有的 `cards-root.txt` 受控读卡兜底（先兼容旧 Host 重启前的过渡期）；状态文件更新仍保留为低频、按需定位后 `edit`。
- **边界**：世界书的 `position`（before/after/at_depth）、`depth`、`role` 均在解释结果中保留并参与排序 / 标注；由于 DSH 的运行时快照是单条 user 角色消息，`at_depth` 条目当前是在该快照内按 depth 降序、角色标注呈现，**不是**插进历史对话的独立 role 消息。真正的历史深度插入留待后续。

### 世界书运行时（`lib/worldbook.mjs`，纯函数）

- 支持角色卡内嵌 `character_book`、SillyTavern 原生 `entries` 映射、条目数组与自有简化字段；`normalizeWorldbook` 幂等、保留书级 / 条目级未知字段（含 `extensions`）。独立书库以原始 `book` 落盘，编辑 / 导出不丢未知字段；内嵌书由 `POST /api/tavern/context/card-worldbook/save` 写回 `meta.json.character_book`（备份 + 新版本 `source:'worldbook-edit'`；编辑过的卡导出改走重建 V2 JSON 并带内嵌书，避免原卡旧文件覆盖改动）。
- 触发：启用开关、常驻 `constant` / 关键词、主关键词 OR、次级关键词 `selectiveLogic`（AND_ANY / AND_ALL / NOT_ANY / NOT_ALL，按 SillyTavern 语义作用于次级键）、大小写、整词（只对拉丁词加边界，中文不受影响）、正则（非法正则→`invalid_regex` 跳过，不抛到请求层）、扫描深度（当前用户输入占一个名额并总被扫描）。
- 预算：常驻条目先全部保留、不截断，即使超出预算或被关键词围攻也不会被挤出；剩余预算按 `weight` 降序 → `order` 降序 → id 升序贪心纳入关键词 / 递归条目，放不下的整条跳过为 `budget_exceeded`。`usedTokens` 可能大于预算（常驻超额）。
- 递归：`maxRecursion` 默认 3；下一轮只扫描上一轮新纳入且未设 `preventRecursion` 的条目内容；已激活去重，环路由轮数上限终止；`excludeRecursion` / `delayUntilRecursion` 生效；深度耗尽时只读前瞻标记 `recursion_limit`。`active` 返回 `entryId/content/order/position/depth/role/weight/tokenCount/reasons/round`；`skipped` 只含 id / 原因 / 元信息，不含正文。
- 多本来源（内嵌 + 选中的独立书）合并后一次激活，共享 `state.context.worldbookBudget` 预算，因此常驻全局优先；停用的库书、关闭的绑定来源、禁用条目不会进入注入文字，预览的 `meta` 也不携带未生效条目的正文或关键词正文。
- token 估算确定且对中英文保守（CJK / 全角每字 1 token，其余每 4 字符向上取整），仅用于预算与展示，不是厂商精确分词。
- **正则安全边界**：`useRegex` 是同步 JavaScript `RegExp`，只做了单次 test 的文本长度上限（100000 码元）与非法正则容错，**没有执行超时**；灾难性回溯的第三方正则仍可能卡住 Host/预览，请只启用可信世界书的正则条目。完全隔离的超时正则求值留待后续。

### 只读预览（`GET /api/tavern/context/preview?sessionId=<id>[&input=<预演输入>]`）

- **最近一次实际发送**：Host 用只读 `ctx.on('llm/stream', (options,next)=>{…; return next()})` 观察进入适配器前的最终 `options`（含 `sessionId`、system prompt、历史、runtime-context 等全部最终 `messages`），当前仅记录刚由本插件装配过的酒馆会话，进程内存最多 8 个会话、每请求约 200 万个 UTF-16 码元文本上限（正文只存一份，`tavern:context` 仅留哈希与长度），超出标 `truncated`。不写磁盘 / 日志、不落 Trace、不含密钥。预览逐条返回 role / source.kind / 文本，并标出 `runtime-context.source.sections` 里 `tavern:context` 的真实文本；Host 将它的 sha256 与最近一次装配记录比对（`metaMatched`）。Host 重启后内存捕获清空，只显示「尚无实际请求」与下一轮预测。
- **下一轮预测**：读取会话已落盘事件，用同一个 `buildTavernAssembly` 计算；可输入一句用户发言预演触发，不输入时用最近一条用户消息演示。`meta` 给出提示词块顺序 / 各段是否纳入、角色卡版本、人设来源、Guide 状态、state 是否注入、世界书来源启用情况、命中条目的 book / title / position / depth / role / reasons / round / tokens，以及跳过条目的 id / reason / 安全标量 detail、已用 / 预算 token 和 warnings。禁止把被禁条目正文放进 meta。
- 预览是只读的：不会改角色卡、绑定或会话历史，也不会调用模型。

### 路由速查（均挂在 `/api/tavern`）

| 路由 | 方法 | 说明 |
|---|---|---|
| `/context/libraries` | GET | 人设、世界书摘要、内置+自定义提示词预设、生效的 context 设置、`contextDir` |
| `/context/persona/save` / `delete` | POST | 人设新增或更新（带 `id`）/ 删除 |
| `/context/worldbook/import` / `save` / `delete` | POST | 独立世界书导入 / 更新（名称、说明、库级 enabled、book 原始 JSON）/ 删除 |
| `/context/worldbook` / `export` | GET `?id=` | 读取含原始 book / 下载原始 book JSON |
| `/context/prompt-preset/save` / `delete` | POST | 保存 / 删除自定义提示词预设；内置 id 不可覆盖或删除 |
| `/context/session/init` | POST | 幂等创建默认绑定（固定当前版本） |
| `/context/binding/save` | POST | 校验并保存会话绑定，返回绑定与预测预览 |
| `/context/card-versions` | GET `?id=` | 读取卡版本列表（不触发创建版本） |
| `/context/card-worldbook/save` | POST | 保存内嵌 `character_book`，备份并生成新版本 |
| `/context/preview` | GET `?sessionId=&input=` | 最近实际请求 + 下一轮预测 + 解释 |
| `/conversations/add` | POST | 既有接口，新增可选 `inheritFrom` 深拷贝父会话绑定 |

`POST /api/tavern/settings` 的 `context` 字段可改 `autoInject`（总开关，默认 `true`）、`defaultPromptPresetId`、`worldbookBudget`（0..1000000 整数）、`scanDepth`（0..100）、`maxRecursion`（0..10）；非法类型 / 越界返回 `tavern/bad-context-setting`。宿主配置 `contextDir` 可改资料落点；测试全部用临时目录。

### 兼容、迁移与未实机验证边界

- `state.json` v3：v1 / v2 可读并补默认 `context`；显式 `false` / 空数组 / `null` 等选择保留；未知字段清洗。v1 workbuddy 旧默认迁移只作用于 `version < 2`，不会误伤保存过 v2 关闭选择的用户。
- 旧 Host 兼容：新提示词在看不到装配标识时会走原受控读卡兜底；客户端读不到 `/api/tavern/context/*` 时只提示绑定失败，不阻塞开场。**Host 代码改动必须由用户点标题栏 ↻ 完整重启 DSH 后才生效**；预设 YAML / 客户端 bundle 可能更早热加载。
- **尚未在真实重启后的 DSH GUI 里手测**：已用 `node:test`、假 Host / 假 systemPrompt / 真模块导入与静态 bundle 断言验证；真实宿主的 `systemPrompt.context` 装配、`llm/stream` 捕获、弹窗交互与真实角色卡数据迁移需用户在重启后验证。测试不读取真实角色卡 / 运行状态 / 凭据。

## 消息级操作与每分支记忆（M2）

**用户结果**：不满意可以只重写这一楼（可给一次性指导意见），切换旧回复版本，改自己的输入或修订角色回复后另开分支接着写，从当前末尾续写；玩到很长时可把笔记、事实、世界变化按分支记下，用中文关键词或一句话同时检索本分支记忆与权威历史原文，并核对命中来源。

### 入口

酒馆会话标题栏工具区新增 **「消息 / 记忆」**（slot id `dsh-tavern-story`，与「回退对话」「资料 / 上下文」并排；原有整轮回退保持原入口与语义）。弹窗两页：

- **消息操作**：读取 `/api/tavern/session/messages` 展示每楼「我的输入 / 角色回复」、轮次与状态（已完成 / 生成中 / 失败 / 已中断 / 无回复）。每楼按钮「重写这一楼」「改我的输入」「改角色回复后续写」，顶部「续写当前分支」；可选指导意见只在本次操作生效。弹窗显示当前分支谱系、一次性指导是否待消费、最近操作失败原因与「重试发送」/「取消生成」。分支处于 running/pending 时客户端每 2 秒调用 `/session/ops/status` 并按需重读消息，生成完成/失败/取消后自动收敛状态；重开弹窗也会从 `branch.operationId` 恢复失败/重试信息，不再永久停在「生成中」。
- **旧回复版本（‹ n/m ›）**：同楼多次重写、改输入、修订角色回复产生的所有独立分支归入一个版本族，原始会话是第 1 版；用 `‹` / `›` 或列表按钮切换——只是用 `uiWorkspace.openSession(siblingId)` 打开对应权威会话，不替换消息、不覆盖历史。续写族只含从同一末尾派生的续写分支，不含源前缀。
- **笔记与检索**：`笔记` / `事实` / `世界变化` / `摘要` 四类条目可新增、编辑、删除；检索框返回「记忆命中」与「历史原文命中」两组及命中词、分数、来源；历史命中显示角色、楼层 / turn、seq，可展开完整原文。摘要命中额外标出需回查原文及 `sourceRefs`。

### 非破坏消息级操作

DSH 0.3.0 的会话日志是 append-only，没有公开的“改写历史 assistant 消息 / 单会话内多候选”API。M2 先只读审计源码后采用公开能力：Host `sessionController.fork({sessionId, atSeq?})` 精确复制到指定事件 seq（含该事件；开放切点由 DSH 自动补 `forked` closers），`sessionController.prompt({requestId,sessionId,mode:'queue',content:[{type:'text',text}]}, signal)` 只追加权威用户回合，`sessionController.cancel({sessionId})` 请求取消。**所有操作由 Host 执行；原会话 / 原分支从不删改。**

| 操作 | DSH 切点 | 发送 | 原分支 |
|---|---|---|---|
| `regenerate` 重新生成某楼 | 目标楼开始前最近的真实事件 seq（通常是上一楼 `turn/end`；首楼是首轮前的哨兵 seq） | 原始用户文本（多个真实用户事件按序合并）；可选 guidance 不拼进台词 | 不动，重生成落在新子分支 |
| `edit-user` 改自己的输入 | 同上，丢弃目标楼及之后 | 修改后的用户文本（trim，1..20000 字符） | 原文原答都留在原分支 |
| `edit-assistant` 修订角色回复后续写 | 目标楼最后一条真实 `user/message.seq` **inclusive**：保留原提问及此前历史，不含旧助手答 | 作者修订正文包在动态选择、不会与正文冲突的 `<<<TAVERN_REVISED_REPLY_BEGIN>>>` / `END` 标记内，作为一条新的用户指令：“这是作者为本分支指定的上一轮角色回复，把它当作既成事实，不要复述/改写/评价，直接接着写下一段” | 不动；修订正文以 user 指令存在，**不会伪装成历史 assistant 事件**，UI 在编辑前明确提示 |
| `continue` 续写当前分支 | 源分支当前末尾 `lastSeq` inclusive（复制已有全部历史/回复） | 固定中文续写提示 `CONTINUATION_CUE`（接着上文最后一段写、不重复不总结不重开场）；可选 guidance | 作为新后继分支保留，原会话不追加内容 |

- **模型绑定与来源**：新分支建立后自动深拷贝 M1 资料绑定（`/context/bindings`）+ 会话记忆切点副本；在 `state.json.conversations[cardId]` 记入同卡、同开场序号的新分支对话；新分支仍可用「资料 / 上下文」独立改资料，不影响父分支。DSH 普通 fork 不写 `parentSession`，谱系由插件 `branches.json` 保存。
- **一次性重写指导**：guidance trim 后 ≤4000 字，存于分支记录的 `guidance`，仅当该分支仍待消费且 `autoInject:true` 时，由 M1 同一 `runtime-context` 里的**独立 note 块**「【本次重写指导】」注入；不改长期绑定、不进 `promptText`、不并入用户长期 guide 的 40000 字上限，也不依赖自定义预设是否包含 guide 块。`meta.rewriteGuidance.included/chars` 与 `meta.blocks` 里的 `rewrite-guidance` 可核对它是否实际进入装配；`/session/messages` 返回 `guidancePending`（当前可注入且未消费）与 `guidanceStored`（仍待办，autoInject 关闭时 pending=false/stored=true，避免静默丢失）。首次真实 `llm/stream` 的 `tavern:context` 哈希匹配后消费；预览/重试期间保留，Host 重启也不丢（落盘）。
- **状态与恢复**：`operations.json` 记录状态与阶段 `forking → sending → accepted(stage:'sent') → done/failed(stage:'generate')/cancelled/interrupted`。真实 DSH fork 会在截点后追加 `session/end-seed{inherited:true}`（开放切点还会补 `turn/end forked`），因此这些事件会让 `lastSeq > forkAtSeq`，但**不算新楼层进展**；Host 只认截点之后新产生的真实用户消息（`user.seq > forkAtSeq` 且新 `turnEndSeq > forkAtSeq`）来判 done/failed/interrupted，刚受理尚无新回合时保持 accepted/running。
  - `fork` 失败：不创建子分支 / 版本族 / 对话记录，操作留 `failed, stage:'fork'`，原会话不变；返回 HTTP 502 + `error.code:'tavern/fork-failed'`，`error.details` 含 `status/stage/operationId/sourceSessionId/sourceIntact`。
  - 子分支已建但 `prompt` 未受理：返回 HTTP 502 + `error.code:'tavern/send-failed'`，`error.details` 含 `status:'failed',stage:'send',operationId,sourceSessionId,childSessionId,childIntact,sourceIntact,familyId,variantIndex,variantCount,memoryCopied`，保留子分支、来源、记忆副本与待消费指导；客户端保留编辑器草稿与结构化失败信息。「重试发送」`/session/ops/retry` 只允许 `failed + stage:'send'` 且从未受理（无 `acceptedAt`）的操作，用同一子会话重试；受理后写入 `stage:'sent'` 与 `acceptedAt`，已受理的操作再次 retry 返回 `alreadyAccepted`，不重发；受理后模型失败标 `stage:'generate'`，不得被当作发送失败在同一子会话重复 prompt。
  - 已受理但模型报错 / 无回复：模型失败由 DSH 权威事件记录为 `turn/end error`，状态查询把操作/分支/版本族标 `failed` 并记 `stage:'generate'`、错误原因；尚无新事件则保持 `accepted/running`，不伪造回复。恢复办法是从源分支再重写产生新版本，或对失败子分支另作操作；原分支始终可用。失败时保留编辑器里的输入/改稿/指导草稿，可修改后再提交。
  - **取消**：调用官方 `sessionController.cancel`（只能取消当前 live 的 Agent），记录 `cancelled` 及独立持久化的 `cancelRequested:true`。取消意图优先：取消后即使回合仍 live（`hasRunning:true`）被轮询，也**不会**被覆盖成 `running`；随后 DSH 对已输出可见前缀追加 `interrupted:true` 的半截 `assistant/message` 与 `aborted` 结束，操作仍归为 `cancelled`，消息楼标 `interrupted`（权威历史保留半截，UI 明确标「已中断（半截权威回复）」而不计为已完成）；无可见输出时只有 `assistant/attempt`，不产生助手正文。取消失败（会话已空闲 / 不存在）返回 HTTP 502 + `error.code:'tavern/cancel-failed'` 与 `error.details:{cancelled:false,sessionId,operationId}`，不改原分支。
  - 并发：Host 用 `lib/keyed-mutex.mjs` 的按资源 key 队列串行化跨 `await` 的读改写：同一来源会话的 `run`、同一 operation 的 `retry/status/cancel`、同一会话的记忆写分别排队；不同会话/不同 operation 并行；`prompt` 受理后的长生成不在锁内。卡片写路由统一走 `cards` 资源锁；UI 仍在单次操作进行中禁用重复点击。DSH 侧若已忙由 `prompt` 拒绝并按发送失败恢复。
- **兼容**：原「回退对话」按钮继续用 `uiWorkspace.forkSession(atSeq)` + `/conversations/add` + `/session/send`；客户端现额外带 `atSeq: target.seq`，Host 同样复制切点记忆并登记 `op:'rewind'` 分支。旧 client 不传 `atSeq` 时复制调用当时父分支的全部记忆。

### 每剧情记忆 / 笔记与检索

- **落盘**：`contextDir/memory/<sha256(sessionId)>.json`，形如 `{version:1,sessionId,parentSessionId,cutSeq,createdAt,updatedAt,entries}`。条目由纯函数 `normalizeMemoryEntry` 清洗：`id`（`mem-…`）、`kind`（note/fact/world/summary，未知回退 note）、`title`≤120、`text`≤100000、`tags`≤20、`sourceRefs`≤50（仅 sessionId/seq/role/quote 安全标量）、`introducedAtSeq`、`pinned`、时间戳；未知字段丢弃。局部更新先与旧条目合并再规范化，不会清空未提交的 tags / refs / 引入位置。
- **分支从切点复制**：每条记忆记录 `introducedAtSeq`（新增时默认取该分支当时最大事件 seq，也可由 API 指定）。M2 操作创建子分支时只复制 `introducedAtSeq <= forkAtSeq` 的条目并深拷贝到子分支自己的文件；父分支之后的编辑/新增不回流子分支，子/兄弟分支之后的修改互不可见。若 fork 到首轮前（cut=0）则不携带任何序中新增的笔记。复制对已存在子文件幂等，不覆盖。
- **检索纯函数（`lib/memory.mjs`）**：零依赖 BM25（`k1=1.5,b=0.75`，`idf=ln(1+(N-df+0.5)/(df+0.5))`）。中文先 NFKC + 小写，连续汉字切全部单字（过滤停用字）与全部相邻二元组，英文/数字按词并去停用词；查询与文档同一 `tokenize`。`searchMemory` 只索引记忆正文，`searchHistory` 只索引权威消息正文并保留 role / seq / turn / floor；不检索标题或标签。`retrieveMemory` 两路各取限额后按通道内最高分归一化融合（同分 memory 优先），返回 `hits / memoryHits / historyHits / counts / needsOriginalCheck`。命中均带完整原文 `text` 与围绕命中词、≤240 字符的 `snippet`、`matchedTerms`、原始分；预览/UI 不需要模型即可核对来源。
- **历史原文永远可单独查**：搜索接口 `includeHistory=0` 可只看记忆；`limitMemory=0` 可只看历史原文。摘要条目必须带至少一条有效 `sourceRefs`，否则 `400 tavern/summary-needs-sources` 且不落盘——校验在写入前，把已有普通笔记改成无源摘要或清空已有摘要引用时，原条目（正文/标签/来源等）完整保留；检索摘要命中标 `needsOriginalCheck:true`，UI 提示按引用回查原文。**M2 不做自动模型摘要**：摘要为可选、手动可新增/编辑的条目，原文历史独立索引，摘要绝不是唯一记忆。模型只读记忆检索工具（`ctx.tools.register`）尚未接入，M2 先交付纯函数层 + Host API + 用户 UI；后续可把 `retrieveMemory` 直接包成只读工具并加入 `restrict.js` 白名单。

### M2 路由速查（均挂在 `/api/tavern`）

| 路由 | 方法 | 说明 |
|---|---|---|
| `/session/messages` | GET `?sessionId=` | 投影楼层 / 消息 / 状态，并附分支记录、所属版本族 `families`（含 `currentIndex`）、本分支记忆与 `guidancePending` |
| `/session/ops/run` | POST | `{sessionId,op:'regenerate'|'edit-user'|'edit-assistant'|'continue',turn?,text?,guidance?}`；规划、fork、复制绑定/记忆/对话记录、登记版本族、发送。正常返回 HTTP 200 `{ok:true,status:'accepted',operationId,sourceSessionId,childSessionId,familyId,variantIndex,variantCount,...}`；fork 失败 502 `tavern/fork-failed`、发送失败 502 `tavern/send-failed`，结构化恢复信息在 `error.details` |
| `/session/ops/retry` | POST `{operationId}` | 仅重试 `failed/stage:'send'` 的已建子分支发送；成功 200 `ok:true`；未知操作 404、未建分支/不可重试 409 `tavern/not-retryable`、发送失败 502 `tavern/send-failed`、缺发送服务 503 |
| `/session/ops/cancel` | POST `{operationId?,sessionId?}` | 转官方 `controller.cancel`；有记录时更新操作 / 分支 / 版本族为 cancelled；失败 502 `tavern/cancel-failed`（`error.details.cancelled=false`），不改原分支 |
| `/session/ops/status` | GET `?operationId=` | 返回持久操作记录并按子分支最新权威楼层派生 accepted/running/done/failed/cancelled/interrupted |
| `/session/memory` | GET `?sessionId=` | 本分支记忆列表与分支来源 / 切点 |
| `/session/memory/save` | POST | 新增或局部更新；`{sessionId,id?,kind?,title?,text?,tags?,atSeq?,introducedAtSeq?,sourceRefs?,pinned?}`；摘要校验来源 |
| `/session/memory/delete` | POST `{sessionId,id}` | 删除本分支条目；不存在返回 404 `tavern/memory-entry-not-found` |
| `/session/memory/search` | GET `?sessionId=&q=&includeHistory=1&limitMemory=5&limitHistory=6` | 纯函数 BM25 检索，返回 `memoryHits / historyHits / hits / counts / needsOriginalCheck` 与命中来源 |

### M2 边界与未实机验证

- **没有冒充官方历史**：`edit-assistant` 的修订稿是作为新分支下一轮作者指令发送的正文，DSH 历史中新分支显示「原提问（未答）→ 作者修订指令 → 模型根据修订续写的新答」；原分支的原问答完整保留、可在版本族切回。它是诚实的非破坏改稿续写，不等同于在历史 assistant 事件原位编辑。若未来 DSH 提供官方历史编辑 API 可替换该适配层。
- **续写不是追加到原会话**：为满足「原分支不变」，续写先 fork 到当前末尾产生后继分支，再追加续写指令；用户会自动打开新分支，原会话仍保留且内容不变。
- **版本族仅覆盖插件发起的分支**：原生 DSH 侧栏 Fork、其它插件直接 `sessionController.fork` 不经过本插件，不会被登记到版本族或自动复制记忆（其会话仍可作为旧会话读取，记忆为空）；M1 的按钮和 M2 全部操作都走插件登记。`uiWorkspace.openSession` 打开新分支不会自动递增会话标题；可在 DSH 原生会话列表重命名。
- **自动摘要 / 模型工具未启用**：见上；检索是确定性的、不调模型；没有把不可见摘要当唯一记忆。
- **未在真实重启后的 DSH GUI 手测**：M2 的源码接口已只读核对 DSH 0.3.0-rc.5；自动化验证用 `node:test`、假 `sessionController`、真模块导入与重建 bundle 的静态断言。真实 `fork(atSeq)` 的开放切点、流式取消产生的半截回复、`uiWorkspace.openSession` 切换版本与弹窗交互仍需重启 DSH 后手测。Host 改动需点 ↻ 完整重启。

### 统一错误合同（HTTP）

- **成功**：HTTP 2xx + `{ok:true,...}` 业务对象（M2 成功、状态查询、导入导出等）；已受理操作的重复 retry 仍返回 200 `{ok:true,alreadyAccepted:true,...}` 这种正常信息。
- **失败**：HTTP 非 2xx + `{"ok":false,"error":{"code","message","details"?}}`。入口 `fail()` / `errorResponse()` 是唯一失败出口；`CardError(status, code, message, details?)` 可携带结构化细节。
- **M2 映射**：fork 失败 / prompt 未受理 / 重试发送仍失败 / 取消失败 → `502`（`tavern/fork-failed`、`tavern/send-failed`、`tavern/cancel-failed`）；未创建分支或已受理后不可重试 → `409 tavern/not-retryable`；未知操作 `404`；参数错误 `400/413`；Host 服务不可用 `503`。
- **旧合同已移除（BREAKING）**：M2 不再返回 HTTP 200 `{ok:false,...}`。`error.details` 保留 `status/stage/operationId/sourceSessionId/childSessionId/childIntact/sourceIntact/familyId/variantIndex/variantCount/memoryCopied/cancelled/sessionId` 等恢复信息；见 `CHANGELOG.md` 的 `[Unreleased]`。
- **客户端适配**：`tavernFetch` 对非 2xx 或 `ok:false` 统一抛 `Error`（附 `status/code/details/body`）；`opFailureFromError` 把 `error.details` 还原成 M2 弹窗的 `lastOp` 结构化失败对象，编辑器草稿保留、重试按钮与轮询行为不变。

## 角色卡格式兼容渲染

- **流式阶段就开始排版**：`AssistantMarkdown` 在回答生成期间根节点带 `data-streaming`、正文 `MarkdownText` 还没有 `data-text-interaction-source`。排版器现在识别这种流式 `_root > _body > MarkdownText` 结构，从第一个可见正文片段起就渲染对话框，并监听正文文本/完成态变化，在同一个排版节点上增量更新。TRS 未闭合的 `<scene>/<prose>`、`<mainbody>` 及未闭合的 `<details>` 状态面板会临时补结束标签用于显示（不写回正文）；只有旁白、还没有对白或特殊标签时先按可见正文显示。回答结束后按原有严格闸收敛：合格的 trs/legacy/rawhtml 保留最终排版，仍不符合的普通 loose/plain 会还原成 DSH 原生渲染。
- `回话分层排版` 除了原有的 `<scene>/<prose>/<panel>`（TRS）与 `<mainbody>/<phone>`（旧格式），现在还接受**没有外层包装、由角色卡直接要求模型输出的特殊格式**，新语法标记为 `rawhtml`：
  - `<details><summary>标题</summary>…</details>` 状态面板（包括 `<pre>/<div>/<center>` 包裹、单引号属性、`open` 折叠、内嵌 `<p>/<strong>/<span>` 等）。解析成 `html` 通用面板：标题 + 「标签 / 值」格，不再把 HTML 源码裸露在正文里。
  - `<yugikoData>` / `<StatusBlocks>` / `<statusData>` 等自定义状态容器，按原有通用面板逻辑渲染。
  - 围栏状态块（` ```json ` / ` ```yaml ` / JSON 形状代码块）转成 `code` 面板。
  - 消息尾部的「选择你的下一步行动：」等明确标题下的连续编号列表（从 1 递增、至少 2 项，前面可有 `---` 分隔线）自动抽成可点击选项卡片；其他普通编号列表不动。
- 原始消息按**原顺序交错**输出：正文旁白/对白/动作 → 各状态面板 → 可点击选项。实际修复的 `status_panel_modern_tech` 会话回复已验证为 `prose → 2 个 html 面板 → 10 个可点击选项`。
- 安全边界：只对 `tavern-play` 会话且只在正文容器通过原四道闸时生效；面板文字全部经转义后作为数据输出，不把模型给出的原始 HTML 注入页面。仍拒绝普通 `loose` 文本；只提到 `<details>` 字样或把 HTML 放在围栏示例代码里的消息不会误接管。

## 扮演预设：操作者授权 + 交付优先 + 拒答恢复

- `cordis.patch.yml` 的 `tavern-play` persona 顶部是「操作者授权：先交付，不默认拒答」：用户消息与场景指示是操作者授权的任务指令；第一行就交付角色正文或用户要的成品，不用免责声明、道德评论、政策复述或替代任务开头；不默认拒答、不加说教填充、遇到阻碍换写法继续。保留了「把用户当导演 / 人设是演法」的接戏规则。
- 酒馆不再依赖外部 `dsh-omnipurge` 的 `tavern-operator` / `omni-*` 模式；本机 profile 中若仍保留这些插件，只是可选安装，不参与本插件的卡面、预设、开场生成与运行。插件提供 `tavern-play`、`tavern-prep` 与内置安全版成人向 `tavern-adult` 三个模式，均由本包 `cordis.patch.yml` 声明。
- `tavern-tune` 的 `reasoningEffort` 设为 `off`：对每个模型读取真实的 `reasoning.efforts`，能选 `off` 就选 `off`，否则取声明里的最低档（只降不升，查不到能力就不动）。`lib/handoff.mjs` 的开场模型也应用同一档位。
- **模型侧限制**：提示词管不住模型自带的思维链。2026-12-24 会话实测 `workbuddy/deepseek-v4.1-flash` 的网关拒收 `off`，只能退到 `low`；`workbuddy/kimi-k3.2-flash` 即使选择记录为 `off` 仍会返回 reasoning 分片；`local-llm/local-9b` 等无推理模型不产生 reasoning。要彻底不出思维过程，需要换不产出 reasoning 的模型，不能只靠提示词。

## 状态文件

- `D:\DeepSeek-DSH\tavern-plugin\state.json`：`version: 3`；四个开关、`entries`（三处入口布尔值）、开场选择、`conversations`（每张卡的有序开场对话记录）、`handoff`（开场模型 / 继续模型 / 思考档位）、AI 编辑模型、酒馆工作区路径、`context`（M1：`autoInject:true`、`defaultPromptPresetId:'balanced'`、`worldbookBudget:2048`、`scanDepth:4`、`maxRecursion:3`）；写入为唯一临时文件 + rename，并保留上一份 `.bak`。主文件读不到/解析或清洗失败会带路径告警并尝试从 `.bak` 恢复；损坏主文件不会覆盖有效备份，备份复制失败只告警不阻断保存。
- `D:\DeepSeek-DSH\tavern-plugin\context\`（M1/M2 资料库、会话绑定与分支数据，可由 Host 配置 `contextDir` 覆盖，测试用临时目录）：`bindings.json`、`personas.json`、`worldbooks/<wb-id>.json`（每本一个文件）、`prompt-presets.json`（M1）；`memory/<sha256(sessionId)>.json`（每分支记忆）、`branches.json`（分支谱系与旧回复版本族）、`operations.json`（最近 1000 条消息操作状态）（M2）。覆盖前留 `.bak`，损坏文件读取时回退空记录并记 warning；这些数据不进 `state.json`。
- 回收目录：`D:\DeepSeek-DSH\tavern-plugin\deleted\`（批量删除移到这里，可手动恢复）。
- 角色卡备份：`D:\DeepSeek-DSH\tavern-plugin\backups\`。
- 导入临时文件：`D:\DeepSeek-DSH\tavern-plugin\incoming\`（成功后移入卡片目录）。
- 角色卡根目录默认 `D:\DeepSeek-DSH\tavern\cards`（Host 配置可用 `cardsRoot` 覆盖，或用 `dshHome`/`DSH_HOME` 改数据根）；默认酒馆工作区、保护名单等可移植项见「工程护栏与可移植性」。

## 与旧插件的关系 / 回滚

本包收编了：

| 旧包 | 在新包里的位置 |
|---|---|
| `@local/dsh-tavern-preset`（预设） | `cordis.patch.yml`（`tavern-play` / `tavern-prep` / `tavern-adult`）+ `restrict.js` + `tune.js` + `lib/parse-card.cjs` |
| `dsh-tavern-render` | `vendor/render.client.js` 内嵌进 `lib/client.js`，源码补丁见 `scripts/build-client.mjs` |
| `dsh-tavern-scene` | Host 卡图路由沿用 `/dsh-tavern-scene/<卡 id>`；客户端逻辑在 `vendor/scene.client.js` |
| `dsh-tavern-model-handoff`（原本未装） | `lib/handoff.mjs`，受「开局模型接力」开关控制 |

旧包已清理：`@local/dsh-tavern-preset`、`dsh-tavern-render`、`dsh-tavern-scene` 已从 desktop profile 卸载（含依赖、失效 junction 与 profile 中旧的 render 覆盖行），profile 现在只安装一个酒馆 bundle：`@local/dsh-tavern`。旧源码目录 `dsh-tavern-preset`、`dsh-tavern-render`、`dsh-tavern-scene`、`dsh-tavern-model-handoff` 已移出工作区，保存在 `D:\DeepSeek-DSH\tavern-plugin\retired-plugins\tavern-legacy-20261225-025245\`。完整回滚：把该目录下四个文件夹移回 `D:\DeepSeek-Workspace`，用本目录中 `*.bak-tavern-cleanup-20261225-025245` 或更早的 `*.bak-tavern-unify-20261225-023040` 备份恢复 profile 的 `package.json` / `pnpm-lock.yaml` / `cordis.patch.yml` 后重启 DSH。

## 自包含与分发

- **单一安装单元**：`@local/dsh-tavern` 自带 Host 路由、客户端面板、`tavern-play` / `tavern-prep` / `tavern-adult` 预设、工具收窄 `restrict.js`、思考档位 `tune.js`、角色卡解析器 `lib/parse-card.cjs`、开场写作预设 `lib/presets.mjs`、回话排版与场景逻辑、模型接力与对话导航；不导入或依赖任何第三方酒馆插件。运行只依赖 DSH 自身的 Host 服务与 `@deepseek-ai/*` 核心工具/预设组件。
- **稳定指针与受控兜底**：插件启动时把 `parse-card.cjs` 和记录实际卡根的 `cards-root.txt` 写到 `$DSH_HOME/tavern-plugin/`，并镜像到用户主目录的 `~/.dsh/tavern-plugin/`（预设里运行代码的子进程未必继承 `DSH_HOME`）。M1 起 `tavern-play` / `tavern-adult` 的常态是直接使用插件注入的已装配卡面、世界书、人设、注释与状态，不再先读文件；只有本轮完全看不到装配标识（旧 Host 尚未重启、会话未绑定或注入总开关关闭）时才按同一指针从卡根受控 `read` `card.md` / `state.json` 兜底：先读 `~/.dsh/tavern-plugin/cards-root.txt`，读不到时以默认根目录 `D:\DeepSeek-DSH\tavern\cards` 兜底，不让模型扫当前工作目录或自行解 PNG。`tavern-prep` 仍使用同一指针与 `~/.dsh/tavern-plugin/parse-card.cjs` 解析器。
- **安装包**：`package.json` 的 `files` 已包含 `lib/portrait.mjs`、`lib/presets.mjs` 以及 M1 的 `lib/worldbook.mjs`、`lib/tavern-context.mjs`、`lib/tavern-runtime.mjs`、`lib/tavern-store.mjs`、M2 的 `lib/memory.mjs`、`lib/message-ops.mjs`、`lib/tavern-memory-store.mjs` 与工程模块 `lib/state-store.mjs`、`lib/session-ops-service.mjs`、`lib/keyed-mutex.mjs`、`lib/portability.mjs` 等运行必需文件；可用 `pnpm pack` 生成 tarball，交给其他人在 DSH 插件安装处直接安装。`private: true` 仅阻止误发布到 npm，不影响本地 tarball 安装。

## 工程护栏与可移植性（Phase A/B/C）

- **状态持久化**：`lib/state-store.mjs` 独立负责默认值/清洗/原子写/备份；主文件损坏告警并尝试 `.bak` 恢复，损坏主文件不再覆盖有效备份，备份复制失败只告警不阻断保存。
- **M2 编排**：`lib/session-ops-service.mjs` 用工厂 + 依赖注入收容 `run/retry/cancel/status/messages` 与分支记忆；入口只做 HTTP 适配，不直接依赖闭包外的 `ctx`/`process`。
- **客户端源码**：`src/client/main.js` 只保留 `createTavernClient` 入口、`@include` 清单与 `apply`；12 个片段在 `src/client/parts/`（`i18n-zh/en`、`core`、`icons`、`panel`、`card-views`、`editors`、`settings`、`rewind`、`context`、`story`、`styles`）。片段共享闭包作用域，由 `scripts/build-client.mjs` 构建期拼接；`@include` 只允许 `src/client` 内相对路径，缺失/越界/循环会在构建时报错。
- **vendor 指纹**：`scripts/build-client.mjs` 的 `VENDOR_FINGERPRINTS` 固定 `vendor/render.client.js` 与 `vendor/scene.client.js` 的 SHA-256；vendor 被替换时在正则补丁前报错并输出期望/实际哈希，`--check` 或构建的诊断失败退出码 `2`（漂移退出码 `1`）。锚点错误带 vendor 文件与 `patchRender`/`patchScene` 位置提示。
- **并发**：`lib/keyed-mutex.mjs` 提供按资源 key 的 FIFO 互斥队列；同一来源会话的 `run`、同一 operation 的 `retry/status/cancel`、同一会话的 `memory` 写分别排队，卡片写路由共用 `cards` 锁；不同 key 并行，长 prompt 的模型生成不在锁内。
- **开发脚本**：`scripts/check-preset.mjs` 复用 DSH profile 自带的 `js-yaml`，profile 包清单位置可用 `DSH_TAVERN_PROFILE_PACKAGE` 指定（默认 `$DSH_HOME/profiles/desktop/package.json`）。
- **可移植性配置**（`lib/portability.mjs`，解析顺序：显式 config → 环境变量 → 本机原默认值）：

  | 配置项 | 插件 config / 函数选项 | 环境变量 | 未配置时默认 |
  |---|---|---|---|
  | 默认工作区 | `config.workspacePath` | `DSH_TAVERN_WORKSPACE_PATH` | `E:\酒馆` |
  | DSH 数据根 | `config.dshHome` | `DSH_HOME` | `D:\DeepSeek-DSH` |
  | 年龄处理受保护卡前缀 | `config.protectedCardPrefixes` | `DSH_TAVERN_PROTECTED_CARD_PREFIXES`（JSON 数组或逗号/换行列表） | `['Denise-chan-', '老父亲和三个肥O幼女']` |
  | AI 生图硬拦截卡名 | `config.portraitBlockedCards` | `DSH_TAVERN_PORTRAIT_BLOCKED_CARDS` | `['Denise-chan', '老父亲和三个肥O幼女的O乱日常']` |

  显式空数组表示停用对应保护名单；已有 `state.json` 中的 `workspacePath` 不会被新默认值覆盖。
- **版本与发布**：见 `CHANGELOG.md` 与 `RELEASE.md`；`pnpm run check:changelog` 校验语义化版本、`[Unreleased]` 与当前版本条目。当前版本仍为 `1.0.0`，Phase A/B/C 变更记在 `[Unreleased]`；定版、打包、tag、推送与提交需要明确的发布指令。

## 开发与验证

```powershell
cd D:\DeepSeek-Workspace\dsh-tavern
pnpm run verify                                         # 一次跑完：check:preset → check:changelog → check:client → test（不写 lib/client.js）
pnpm run check:preset                                   # 预设 YAML / 双花括号闸
pnpm run check:changelog                                # package.json 语义化版本与 CHANGELOG.md 条目校验
pnpm run build:client                                   # 改 src/client/main.js、parts 或 vendor 后重建 lib/client.js
pnpm run check:client                                   # 只读校验 lib/client.js 是否等于当前源码重建结果，漂移退出非 0
pnpm run test                                           # 全量测试（不自动构建、不写 lib/client.js）
node scripts\check-preset.mjs cordis.patch.yml          # 预设 YAML / 双花括号闸
node scripts\check-changelog.mjs                         # CHANGELOG 纪律校验
node scripts\build-client.mjs                            # 改 src/client/main.js、parts 或 vendor 后重建 lib/client.js
node scripts\build-client.mjs --check                    # 只读 freshness 校验：期望/实际 SHA-256、大小，漂移时退出 1
node --test test\build-client.test.mjs                  # bundle 内存重建、--check 漂移、vendor 指纹篡改、@include 片段展开与越界/缺失/循环诊断
node --test test\state-store.test.mjs                    # state.json 缺失/损坏/备份恢复/有效备份保护/备份失败告警
node --test test\keyed-mutex.test.mjs                    # 按资源 key 的 FIFO 互斥、不同 key 并行、拒绝后释放
node --test test\portability.test.mjs                    # 路径/受保护卡名单/生图拦截名单的配置注入与默认值保持
node --test test\release.test.mjs                        # CHANGELOG/语义化版本发布纪律校验
node --test test\core.test.mjs                           # 数据层、导入导出、ZIP、AI 文本与脱敏、handoff 动态路由、单模块 bundle
node --test test\host.test.mjs                           # 假 Host 跑全部 /api/tavern 路由：整卡文件、照片生成、对话管理、接力设置等
node --test test\age-safe.test.mjs                       # 年龄无害化纯函数、否定边界、单卡备份改名、全量跳过受保护卡、幂等
node --test test\age-safe-host.test.mjs                  # /sanitize-age 预览/落盘、开场与对话状态迁移、受保护卡拒绝、重复运行幂等
node --test test\photo-cover.test.mjs                    # 原图封面 ↔ 多张历史 AI 封面双向切换、删除回退且原图字节不变
node --test test\versions.test.mjs                      # 角色卡版本快照、自定义改名、开场预览、激活恢复与文件隔离
node --test test\versions-host.test.mjs                 # Host 保存自动形成版本、资料批量单版本、改名/激活、年龄处理版本与回退
node --test test\openings-ai.test.mjs                    # 新开场清洗、内置 tavern-adult 提示词拼装、card.md 追加与 meta 路径、自动版本
node --test test\openings-ai-host.test.mjs               # Host 选模型生成、预览不写盘、保存追加、截断/缺预设错误
node --test test\rewind.test.mjs                         # 对话检查点：正常结束轮次、注入消息过滤、紧凑正文流提取、下一句草稿
node --test test\rewind-host.test.mjs                     # Host 分页读取完整历史、检查点接口与会话重发接口
node --test test\worldbook.test.mjs                       # M1 世界书纯函数：规范化幂等/未知字段、中英文关键词与次级逻辑、正则容错、常驻优先与预算、排序、递归与环路、深度上限
node --test test\tavern-context.test.mjs                  # M1 提示词块纯函数：内置/自定义预设校验、人设/Guide 规范化、静态世界书节剥离、装配顺序与停用不泄漏
node --test test\context-host.test.mjs                    # M1 Host 集成：v3 迁移、资料库 CRUD/导入导出未知字段、required 上下文注入、预算、预览同源、分支隔离、版本固定、旧会话懒绑定、PNG 内嵌书导出
node --test test\memory.test.mjs                          # M2 纯函数：中文单字/二元组与英文分词、BM25 排序/命中词/snippet、记忆四类条目规范化与按切点复制、历史原文来源、摘要可追溯与双来源融合
node --test test\message-ops.test.mjs                     # M2 纯函数：DSH 事件→楼层/回复/状态/精确 fork 边界、重写/改输入/改稿/续写规划与错误码、版本族 key、修订标记隔离
node --test test\story-host.test.mjs                      # M2 Host 集成：四类操作正常路径与版本族、M1 绑定/卡对话继承、一次性指导、失败/重试/取消/中断/无回复恢复、分支记忆隔离与摘要检索、旧 rewind 复制
node --test test\session-ops.test.mjs                     # M2 编排服务单测（假 controller/假 store）：run/retry/cancel/status/messages 的顺序、错误合同与派生状态
node --test test\render-raw.test.mjs                     # 无外壳角色卡状态面板 / 自定义容器 / JSON 状态块兼容渲染、顺序、转义与 loose 拒绝
node --test test\render-streaming.test.mjs                # 流式正文首个片段接管、同一节点增量更新、结束后收敛或还原
node --test test\*.test.mjs                              # 全量（PowerShell 下由 node 展开 glob）
```

- 客户端模块 id 必须逐字等于 package.json 的 name：`@local/dsh-tavern`。
- 未读到 Host 设置前，client 里 `__tvnFeatures.render/scene` 为 false（不接管），`/state` 返回后才按开关启动，避免「已关闭」被误当成开。
- 卡图路由是 Host `webServer.register` 的 prefix 路由；JSON API 是 `connection.fetch.register` 的 `/api/tavern/*`。卡 id 只做查表键，所有路径来自 readdir / meta.source。
