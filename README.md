# 酒馆 · @local/dsh-tavern

DSH 的统一酒馆插件。一个包提供右侧栏角色卡面板，并把原先四个酒馆插件的能力收在一起，在 **设置 → 酒馆** 里各自可开关。

## 有什么

- **右侧栏「酒馆」面板**（左侧栏底部「酒馆」按钮或右侧栏引导页进入）
  - 展示 `D:\DeepSeek-DSH\tavern\cards\<卡名>-<哈希>\card.md` 里已加载的角色卡；有原图的显示封面，没图的用首字占位。
  - **导入角色卡**：PNG（SillyTavern V1/V2/V3 的 tEXt 元数据）或 JSON；导入后生成 `card.md` / `state.json` / `meta.json`，PNG 另存 `original.png`。重复导入同一张卡会保留已有 `state.json`。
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
  - **点整张卡片开始对话**：在该工作区显式带上「酒馆工作区预设」的预设 id（本机 `E:\酒馆` → `tavern-play`）新建会话并发送 `加载 <卡名>`（选中的备选开场追加 `开场用备选开场 N`）；提示词被接受后调用 Host `/api/tavern/conversations/add` 记入该卡对话列表。不会用全局默认预设，也不改工作区预设设置。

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
- **接力模型**：`开场模型`（provider + model）与 `继续模型`（provider + model）分别选择，另有 `继续模型思考档位`（`off/minimal/low/medium/high/xhigh/max`）。默认 `workbuddy-global/deepseek-v4.1-flash` 开场、`workbuddy-global/kimi-k3.2-flash` + `off` 继续（旧默认 `zzz1/*`、`workbuddy-global/hy3` 已随目录变化废弃）。每次创建新的 `tavern-play` / `tavern-adult` 会话时读取最新配置并做会话级快照：开场锁开场模型，切换时用该会话自己的继续模型和档位；改设置不会中途改写已开始的会话。开场步骤也按同一档位（`off` = 能关则关，否则最低可用档）。旧 `state.json`（v1）若仍是失效的 `workbuddy` 默认路由，新 Host 会在读取时自动升级为 v2 并开启接力；用户之后在设置页关闭会写回 v2，重启不会再自动打开。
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

- `D:\DeepSeek-DSH\tavern-plugin\state.json`：四个开关、`entries`（三处入口布尔值）、开场选择、`conversations`（每张卡的有序开场对话记录）、`handoff`（开场模型 / 继续模型 / 思考档位）、AI 编辑模型、酒馆工作区路径；写入为临时文件 + rename，并保留上一份 `.bak`。
- 回收目录：`D:\DeepSeek-DSH\tavern-plugin\deleted\`（批量删除移到这里，可手动恢复）。
- 角色卡备份：`D:\DeepSeek-DSH\tavern-plugin\backups\`。
- 导入临时文件：`D:\DeepSeek-DSH\tavern-plugin\incoming\`（成功后移入卡片目录）。
- 角色卡根目录固定沿用 `D:\DeepSeek-DSH\tavern\cards`（Host 配置可用 `cardsRoot` 覆盖）。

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
- **稳定指针与直接读卡**：插件启动时把 `parse-card.cjs` 和记录实际卡根的 `cards-root.txt` 写到 `$DSH_HOME/tavern-plugin/`，并镜像到用户主目录的 `~/.dsh/tavern-plugin/`（预设里运行代码的子进程未必继承 `DSH_HOME`）。`tavern-play` 先读 `~/.dsh/tavern-plugin/cards-root.txt`，读不到时以默认根目录 `D:\DeepSeek-DSH\tavern\cards` 兜底，再从卡根用 `read` 直接读已解析好的 `card.md`；不再让模型扫当前工作目录或自行解 PNG。`tavern-prep` 使用同一指针与 `~/.dsh/tavern-plugin/parse-card.cjs` 解析器。
- **安装包**：`package.json` 的 `files` 已包含 `lib/portrait.mjs`、`lib/presets.mjs` 等运行必需文件；可用 `pnpm pack` 生成 tarball，交给其他人在 DSH 插件安装处直接安装。`private: true` 仅阻止误发布到 npm，不影响本地 tarball 安装。

## 开发与验证

```powershell
cd D:\DeepSeek-Workspace\dsh-tavern
node scripts\check-preset.mjs cordis.patch.yml          # 预设 YAML / 双花括号闸
node scripts\build-client.mjs                            # 改 src/client/main.js 或 vendor 后重建 lib/client.js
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
node --test test\render-raw.test.mjs                     # 无外壳角色卡状态面板 / 自定义容器 / JSON 状态块兼容渲染、顺序、转义与 loose 拒绝
node --test test\render-streaming.test.mjs                # 流式正文首个片段接管、同一节点增量更新、结束后收敛或还原
```

- 客户端模块 id 必须逐字等于 package.json 的 name：`@local/dsh-tavern`。
- 未读到 Host 设置前，client 里 `__tvnFeatures.render/scene` 为 false（不接管），`/state` 返回后才按开关启动，避免「已关闭」被误当成开。
- 卡图路由是 Host `webServer.register` 的 prefix 路由；JSON API 是 `connection.fetch.register` 的 `/api/tavern/*`。卡 id 只做查表键，所有路径来自 readdir / meta.source。
