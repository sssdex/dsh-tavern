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
      const error = new Error((body && body.error && body.error.message) || ('HTTP ' + response.status))
      error.status = response.status
      error.code = body && body.error ? body.error.code : undefined
      throw error
    }
    return body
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
              const added = await tavernFetch('/conversations/add', { method: 'POST', body: JSON.stringify({ cardId: record.cardId, sessionId: childId, opening: record.opening }) })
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
