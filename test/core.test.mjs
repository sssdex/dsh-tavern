import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, stat, rm, cp } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as cards from '../lib/cards.mjs'
import * as portrait from '../lib/portrait.mjs'
import { applyHandoff } from '../lib/handoff.mjs'
import { apply as applyTune, chooseEffort } from '../tune.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const sample = join(root, 'test', 'fixtures', 'sample-card.json')

test('parseOpenings: 样卡 Blanche 的默认开场 + 备选开场', async () => {
  const data = JSON.parse(await readFile(sample, 'utf8')).data
  const md = '# ' + data.name + '\n\n## 开场白\n' + data.first_mes + '\n\n## 备选开场\n' + data.alternate_greetings.map((text, i) => '### 备选 ' + (i + 1) + '\n' + text).join('\n\n') + '\n'
  const meta = { alternateGreetings: data.alternate_greetings }
  const openings = cards.parseOpenings(md, meta)
  assert.equal(openings.length, 1 + meta.alternateGreetings.length)
  assert.equal(openings[0].index, 0)
  assert.match(openings[0].text, /没回头/)
  assert.match(openings[1].text, /擦灯罩/)
  assert.ok(!openings[0].text.startsWith('>'))
})

test('listCards: 临时目录导入样卡，开场选择与计数正确', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-list-'))
  try {
    const cardsRoot = join(temp, 'cards')
    const imported = await cards.importCard({ buffer: await readFile(sample), filename: 'sample.json', cardsRoot, incomingDir: join(temp, 'incoming') })
    const list = await cards.listCards(cardsRoot, cards.defaultImageRoots(cardsRoot), { openings: { [imported.id]: 2 } })
    assert.equal(list.length, 1)
    const blanche = list[0]
    assert.equal(blanche.id, imported.id)
    assert.equal(blanche.name, 'Blanche')
    assert.equal(blanche.hasArt, false) // JSON 样卡没有立绘，界面用首字占位
    assert.equal(blanche.selectedOpening, 2)
    assert.equal(blanche.baseName, 'Blanche')
    assert.equal(blanche.openings.length, 3)
    assert.ok(cards.CARD_DIR_RE.test(blanche.id))
    assert.ok(blanche.selectedOpening >= 0 && blanche.selectedOpening < blanche.openings.length)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('import → export → save 走临时目录，不碰真实角色卡', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-test-'))
  try {
    const cardsRoot = join(temp, 'cards')
    const incomingDir = join(temp, 'incoming')
    const backupsRoot = join(temp, 'backups')
    const buf = await readFile(sample)

    const imported = await cards.importCard({ buffer: buf, filename: 'blanche-card.json', cardsRoot, incomingDir })
    assert.match(imported.id, /^Blanche-[0-9a-f]{6}$/)
    const dir = join(cardsRoot, imported.id)
    for (const f of ['card.md', 'state.json', 'meta.json', 'original.json']) assert.ok(existsSync(join(dir, f)), f)
    const meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'))
    assert.equal(meta.source, join(dir, 'original.json'))
    assert.equal(meta.originalName, 'blanche-card.json')

    // 再次导入同一张卡：保留已有扮演状态
    const state = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'))
    state.affection = 42
    await writeFile(join(dir, 'state.json'), JSON.stringify(state, null, 2))
    await cards.importCard({ buffer: buf, filename: 'blanche-card.json', cardsRoot, incomingDir })
    assert.equal(JSON.parse(await readFile(join(dir, 'state.json'), 'utf8')).affection, 42)

    // 导出优先返回原卡 JSON
    const out = await cards.buildExport(cardsRoot, [], imported.id)
    assert.equal(out.kind, 'original')
    assert.equal(out.filename, 'Blanche.json')
    assert.deepEqual(JSON.parse(out.buffer.toString('utf8')).data.name, 'Blanche')

    // 一键导出全部：ZIP + manifest + 卡文件
    const all = await cards.buildExportAll(cardsRoot, [])
    assert.equal(all.count, 1)
    assert.match(all.filename, /^tavern-cards-\d{14}\.zip$/)
    assert.equal(all.buffer.readUInt32LE(0), 0x04034b50)
    assert.ok(all.buffer.includes(Buffer.from('manifest.json')))
    assert.ok(all.buffer.includes(Buffer.from('cards/Blanche.json')))
    assert.equal(all.manifest[0].kind, 'original')

    // 没有原文件时按 card.md 重建 V2 JSON
    await rm(join(dir, 'original.json'))
    const rebuilt = await cards.buildExport(cardsRoot, [], imported.id)
    assert.equal(rebuilt.kind, 'reconstructed')
    const rebuiltJson = JSON.parse(rebuilt.buffer.toString('utf8'))
    assert.equal(rebuiltJson.spec, 'chara_card_v2')
    assert.match(rebuiltJson.data.first_mes, /没回头/)

    // 手动保存 + 备份 + 还原
    const mdBefore = await readFile(join(dir, 'card.md'), 'utf8')
    const next = mdBefore.replace('寡言，克制', '寡言、克制、慢热')
    const saved = await cards.saveCardContent(cardsRoot, backupsRoot, imported.id, next)
    assert.equal(saved.changed, true)
    assert.match(await readFile(join(dir, 'card.md'), 'utf8'), /慢热/)
    const backups = await import('node:fs/promises').then(m => m.readdir(backupsRoot))
    assert.equal(backups.length, 1)
    await assert.rejects(() => cards.saveCardContent(cardsRoot, backupsRoot, imported.id, 'no heading'), err => err.code === 'tavern/bad-card-md')
    await assert.rejects(() => cards.saveCardContent(cardsRoot, backupsRoot, '../escape', 'x'), err => err.code === 'tavern/card-not-found')

    // 批量删除：只移到回收目录，不物理擦掉
    const trash = join(temp, 'deleted')
    const removed = await cards.deleteCards(cardsRoot, trash, [imported.id])
    assert.deepEqual(removed.deleted, [imported.id])
    assert.equal(existsSync(join(cardsRoot, imported.id)), false)
    assert.ok(existsSync(join(removed.trashDir, imported.id, 'card.md')))
    await assert.rejects(() => cards.deleteCards(cardsRoot, trash, [imported.id]), err => err.code === 'tavern/card-not-found')
    await assert.rejects(() => cards.deleteCards(cardsRoot, trash, []), err => err.code === 'tavern/no-selection')
    await assert.rejects(() => cards.deleteCards(cardsRoot, trash, ['../escape']), err => err.code === 'tavern/bad-card-id')
    await assert.rejects(() => cards.buildExportAll(cardsRoot, []), err => err.code === 'tavern/no-cards')
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('import 拒绝无元数据 PNG 与非角色卡文件', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-bad-'))
  try {
    await assert.rejects(() => cards.importCard({ buffer: Buffer.from('not a card'), filename: 'a.txt', cardsRoot: join(temp, 'cards'), incomingDir: join(temp, 'in') }), err => err.code === 'tavern/import-failed')
    await assert.rejects(() => cards.importCard({ buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]), filename: 'plain.png', cardsRoot: join(temp, 'cards'), incomingDir: join(temp, 'in') }), err => err.code === 'tavern/import-failed')
    await assert.rejects(() => cards.importCard({ buffer: Buffer.from('x'), filename: 'x.exe', cardsRoot: join(temp, 'cards'), incomingDir: join(temp, 'in') }), err => err.code === 'tavern/unsupported-file')
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('AI 文本清洗与提示构造', () => {
  const fence = String.fromCharCode(96, 96, 96)
  assert.equal(cards.cleanAiCardText(fence + 'markdown\n# A\n\n## 性格\n慢热\n' + fence), '# A\n\n## 性格\n慢热')
  const cleaned = '\uFEFF# A\nbody'
  assert.equal(cards.cleanAiCardText(cleaned), '# A\nbody')
  const sup = cards.buildAiPrompt('supplement', '# A\n## 性格\n', '补说话风格')
  assert.match(sup.system, /AI 补充/)
  assert.match(sup.user, /补说话风格/)
  const mod = cards.buildAiPrompt('modify', '# A\n## 性格\n', '改得更外向')
  assert.match(mod.system, /AI 修改/)
  assert.match(mod.user, /改得更外向/)
})

test('统一客户端 bundle：单模块 id 等于包名，含排版/场景开关补丁', async () => {
  const code = readFileSync(join(root, 'lib', 'client.js'), 'utf8')
  let definition
  let loadCalls = 0
  const fakeWindow = { __ModuleLoader__: { load(def) { loadCalls += 1; definition = def } } }
  new Function('window', code)(fakeWindow)
  assert.equal(loadCalls, 1)
  assert.equal(definition.id, '@local/dsh-tavern')
  const fakeReact = { createElement() {}, useState() {}, useEffect() {}, useRef() {}, useCallback(fn) { return fn }, useMemo(fn) { return fn() } }
  const mod = definition.factory((id) => { if (id === 'react') return fakeReact; throw new Error('unexpected require ' + id) })
  assert.equal(typeof mod.apply, 'function')
  for (const svc of ['slots', 'locale', 'layout', 'sidebarRight', 'sidebarRightTabs', 'sessions', 'uiWorkspace']) assert.ok(mod.inject.includes(svc), svc)
  assert.match(code, /__tvnFeatures\.render !== true/)
  assert.match(code, /__tvnFeatures\.scene === true/)
  assert.match(code, /__tvnHooks\.renderScan = scan/)
  assert.match(code, /__tvnHooks\.sceneRefresh = refresh/)
  // 酒馆导航：标题栏返回按钮、按会话记忆来源、归档后恢复当前面板
  assert.match(code, /conversation\.session\.header\.utilities/)
  assert.match(code, /dsh-tavern-back/)
  assert.match(code, /rememberOrigin/)
  assert.match(code, /ensureTavernPanel/)
  assert.match(code, /header\.backOpening/)
  assert.match(code, /header\.backConversations/)
  // 对话回退：标题栏按钮、检查点弹窗、fork 后重发
  assert.match(code, /dsh-tavern-rewind/)
  assert.match(code, /rewind\.button/)
  assert.match(code, /forkSession\(sessionId, undefined, \{ atSeq: target\.seq \}\)/)
  assert.match(code, /\/session\/send/)
  // M1 上下文：资料弹窗、只读预览、开场前绑定与分支继承
  assert.match(code, /dsh-tavern-context/)
  assert.match(code, /function TavernContextDialog/)
  assert.match(code, /\/context\/session\/init/)
  assert.match(code, /\/context\/binding\/save/)
  assert.match(code, /\/context\/preview\?sessionId=/)
  assert.match(code, /inheritFrom: sessionId/)
  assert.match(code, /ctx\.preview\.tavernSection/)
  // M2 消息级操作与每分支记忆：标题栏「消息 / 记忆」、楼层操作、版本切换、检索
  assert.match(code, /dsh-tavern-story/)
  assert.match(code, /function TavernStoryDialog/)
  assert.match(code, /\/session\/ops\/run/)
  assert.match(code, /\/session\/ops\/retry/)
  assert.match(code, /\/session\/ops\/cancel/)
  assert.match(code, /\/session\/memory\/search\?sessionId=/)
  assert.match(code, /story\.variantPosition/)
  assert.match(code, /atSeq: target\.seq/)
  // 回退分支写入卡片对话列表后，客户端立即把含 conversations/cards 的响应并入侧边栏 store。
  assert.match(code, /adoptServerState\(added\)/)
  assert.match(code, /conversations: data && data\.conversations && Array\.isArray\(data\.conversations\[card\.id\]\)/)
  // 生成中轮询状态、失败保留草稿、仅发送前失败显示重试
  assert.match(code, /\/session\/ops\/status\?operationId=/)
  assert.match(code, /setInterval\(function \(\) \{[\s\S]{0,220}reloadMessages\(\)\.catch/)
  assert.match(code, /lastOp\.stage === 'send' && !lastOp\.acceptedAt/)
  assert.match(code, /story\.stage\.generate/)
  assert.equal((code.match(/setEditor\(null\)/g) || []).length, 2, '只有操作成功受理与用户主动取消编辑才清草稿；失败路径不得清空')
  assert.match(code, /story\.guidancePending/)
  // 只有一个注册入口：旧 render/scene 的 load 外壳已剥掉（仅内嵌 factory）
  assert.equal((code.match(/^  window\.__ModuleLoader__\.load\(/gm) || []).length, 1)
  assert.ok(!/id:\s*["']dsh-tavern-render["']/.test(code))
  assert.ok(!/id:\s*["']dsh-tavern-scene["']/.test(code))
})


test('ZIP 压缩包导入：导出包互通 / deflate / 部分失败 / 空包拒绝', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-tavern-zip-'))
  try {
    const sampleBuf = await readFile(sample)
    const srcRoot = join(temp, 'src')
    await cards.importCard({ buffer: sampleBuf, filename: 'sample.json', cardsRoot: srcRoot, incomingDir: join(temp, 'inc0') })
    const all = await cards.buildExportAll(srcRoot, [])

    // 我们自己的「导出全部」ZIP 可直接作为压缩包导入
    const dstRoot = join(temp, 'dst')
    const done = await cards.importArchive(all.buffer, { cardsRoot: dstRoot, incomingDir: join(temp, 'inc1') })
    assert.equal(done.imported.length, 1)
    assert.equal(done.imported[0].name, 'Blanche')
    assert.deepEqual(done.errors, [])
    assert.ok(done.skipped >= 1) // manifest.json 被跳过
    assert.ok(existsSync(join(dstRoot, done.imported[0].id, 'card.md')))

    // deflate 压缩 + UTF-8 中文嵌套路径
    const zip = buildDeflatedZip('包/角色卡/Blanche.json', sampleBuf)
    const third = join(temp, 'third')
    const done2 = await cards.importArchive(zip, { cardsRoot: third, incomingDir: join(temp, 'inc2') })
    assert.equal(done2.imported.length, 1)
    assert.equal(done2.imported[0].file, '包/角色卡/Blanche.json')
    assert.equal(done2.imported[0].name, 'Blanche')

    // 部分失败：保留成功的卡并给出失败文件原因
    const mixed = cards.buildZip([
      { name: 'readme.txt', data: Buffer.from('not a card') },
      { name: 'bad.json', data: Buffer.from('{oops') },
      { name: 'Blanche.json', data: sampleBuf },
    ])
    const done3 = await cards.importArchive(mixed, { cardsRoot: join(temp, 'mixed'), incomingDir: join(temp, 'inc3') })
    assert.equal(done3.imported.length, 1)
    assert.equal(done3.errors.length, 1)
    assert.equal(done3.errors[0].file, 'bad.json')
    assert.equal(done3.skipped, 1)

    // 没有候选文件 / 不是 ZIP
    await assert.rejects(() => cards.importArchive(cards.buildZip([{ name: 'readme.txt', data: Buffer.from('hi') }]), { cardsRoot: join(temp, 'none'), incomingDir: join(temp, 'inc4') }), err => err.code === 'tavern/archive-empty')
    await assert.rejects(() => cards.importArchive(Buffer.from('not a zip'), { cardsRoot: join(temp, 'none'), incomingDir: join(temp, 'inc4') }), err => err.code === 'tavern/bad-zip')
    await assert.rejects(() => cards.importArchive(Buffer.alloc(0), { cardsRoot: join(temp, 'none'), incomingDir: join(temp, 'inc4') }), err => err.code === 'tavern/empty-import')
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})



test('AI 照片提示词自动审核：成人保留脱敏外观，学生改走适龄校园模板，不再硬拒绝', () => {
  const adult = ['# 林汐', '', '## 身份档案（硬约束）', '女，二十七岁，图书馆修复师。她有一头及腰的黑色长发，琥珀色眼睛，皮肤白皙，鹅蛋脸，神情安静。', '', '## 性格', '温柔而坚定。', '', '## 外貌特征', '身穿深青色长裙，戴细框眼镜。'].join('\n')
  const built = portrait.buildPortraitPrompt(adult, { style: 'watercolor' })
  assert.equal(built.mode, 'adult')
  assert.match(built.prompt, /成年人/)
  assert.match(built.prompt, /水彩/)
  assert.match(built.traits, /黑色长发/)
  assert.match(built.traits, /琥珀色眼睛/)
  assert.match(built.traits, /深青色长裙/)
  assert.ok(!/性格|温柔而坚定/.test(built.traits))

  const explicit = adult.replace('## 性格', '她全身赤裸，胸部裸露，发出呻吟。\n\n## 性格')
  const safe = portrait.buildPortraitPrompt(explicit)
  assert.match(safe.traits, /黑色长发/)
  assert.ok(!/胸部|全身赤裸|呻吟/.test(safe.prompt))
  assert.ok(!/胸部|裸露|全身赤裸|呻吟/.test(safe.traits))

  assert.equal(portrait.hasMinorSignal('她今年十二岁。'), true)
  assert.equal(portrait.hasMinorSignal('她今年27岁。'), false)
  assert.equal(portrait.hasMinorSignal('她二十七岁。'), false)
  // 学生类人设不再抛错：女学生自动走固定的健康校园模板，原卡的身体/性/暴力描写一条也不进提示词
  const studentMd = ['# 林小满', '', '## 身份档案', '女，十六岁，高中学生。她留着齐肩黑色短发，平时穿着校服。', '', '## 外貌特征', '她身穿白衬衫和百褶裙，胸部丰满，全身赤裸，血腥战斗，发出呻吟。'].join('\n')
  const student = portrait.buildPortraitPrompt(studentMd, { style: 'anime' })
  assert.equal(student.mode, 'student')
  assert.equal(student.subject, '女学生')
  assert.match(student.prompt, /女学生/)
  assert.match(student.prompt, /长袖上装与及膝下装/)
  assert.match(student.prompt, /头肩与上半身/)
  assert.match(student.prompt, /健康明快的日系校园动漫/)
  assert.ok(!/短发|白衬衫|百褶裙|胸部|裸露|赤裸|血腥|呻吟/.test(student.prompt))
  assert.ok(!/裸|色情|性交|暴力|未成年|幼女|血|杀|性感|妩媚/.test(student.prompt))
  const maleStudent = portrait.buildPortraitPrompt('# 陆小川\n\n## 身份档案\n男，十五岁，初中学生，黑色短发。\n')
  assert.equal(maleStudent.mode, 'student')
  assert.equal(maleStudent.subject, '男学生')
  assert.match(maleStudent.prompt, /男学生/)
  // 缺少年龄证据不再硬拒绝，按安全成年人像处理
  const noAge = portrait.buildPortraitPrompt('# 未知\n\n## 身份档案\n一位神秘的旅人，黑色短发。\n')
  assert.equal(noAge.mode, 'adult')
  assert.match(noAge.prompt, /成年人/)
  assert.match(noAge.traits, /黑色短发/)
  assert.throws(() => portrait.buildPortraitPrompt('# 空白\n\n## 性格\n沉默。\n'), err => err.code === 'tavern/portrait-no-appearance')
})

test('generatePortraitImage：b64 返回解析、模型与密钥校验、API 错误不透出密钥', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64')
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), init, body: JSON.parse(init.body) })
    return new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const out = await portrait.generatePortraitImage({ prompt: '一张写实风格的安全成年人单人肖像，穿着完整得体服装。', model: 'gpt-image-2.6-flare', size: '1024x1536' }, { apiKey: 'secret-test-key', apiBase: 'https://image.test', fetchImpl: fakeFetch })
  assert.equal(out.ext, 'png')
  assert.equal(out.model, 'gpt-image-2.6-flare')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://image.test/v1/images/generations')
  assert.equal(calls[0].init.headers.authorization, 'Bearer secret-test-key')
  assert.equal(calls[0].body.size, '1024x1536')
  // 自动审核出的安全校园肖像提示词也能正常通过生图入口发送（不硬拒绝学生）
  const reviewed = portrait.buildPortraitPrompt('# 林小满\n\n## 身份档案\n女，十六岁，高中学生，黑色短发。\n', { style: 'photo' })
  const studentOut = await portrait.generatePortraitImage({ prompt: reviewed.prompt, model: 'gpt-image-2.6-flare', size: '1024x1536' }, { apiKey: 'secret-test-key', apiBase: 'https://image.test', fetchImpl: fakeFetch })
  assert.equal(studentOut.ext, 'png')
  assert.equal(calls.length, 2)
  assert.match(calls[1].body.prompt, /女学生/)
  assert.ok(!/裸|色情|性交|暴力|血腥|幼女|杀/.test(calls[1].body.prompt))
  await assert.rejects(() => portrait.generatePortraitImage({ prompt: '一张写实风格的安全成年人单人肖像，穿着完整得体服装。' }, { apiKey: '', fetchImpl: fakeFetch }), err => err.code === 'tavern/portrait-no-key')
  const failing = async () => new Response(JSON.stringify({ error: { message: 'quota exceeded secret-test-key' } }), { status: 429, headers: { 'content-type': 'application/json' } })
  await assert.rejects(() => portrait.generatePortraitImage({ prompt: '一张写实风格的安全成年人单人肖像，穿着完整得体服装。' }, { apiKey: 'secret-test-key', fetchImpl: failing }), err => err.code === 'tavern/portrait-api' && err.message.includes('HTTP 429'))
  // 公开的 seedream 风格使用不同请求字段
  const seedCalls = []
  const seedFetch = async (url, init) => { seedCalls.push(JSON.parse(init.body)); return new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }), { status: 200 }) }
  await portrait.generatePortraitImage({ prompt: '一张写实风格的安全成年人单人肖像，穿着完整得体服装。', model: 'seedream-5-5', size: '1024x1536' }, { apiKey: 'seed-key', fetchImpl: seedFetch })
  assert.equal(seedCalls[0].response_format, 'b64_json')
  assert.equal(seedCalls[0].watermark, false)
})

test('handoff：开场模型与继续模型来自动态设置，旧会话不被新设置改写', async () => {
  const listeners = new Map()
  const logs = []
  const resolveCalls = []
  const routes = { opening: { provider: 'open-one', model: 'reader-a' }, continuation: { provider: 'cont-one', model: 'writer-a' }, effort: 'low' }
  const ctx = {
    logger() { return { info: m => logs.push(m), warn: m => logs.push('WARN ' + m) } },
    on(event, fn) { if (!listeners.has(event)) listeners.set(event, []); listeners.get(event).push(fn); return () => {} },
    get(key) { if (key === 'agentPresets') return undefined; return undefined },
    llm: { async resolveModelInfo(provider, model) { resolveCalls.push(provider + '/' + model); return { reasoning: { efforts: ['off', 'low', 'medium', 'high'] } } } },
  }
  applyHandoff(ctx, {}, () => true, () => routes)
  const flush = async () => { await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve)) }
  function makeAgent(id) {
    const selected = []
    const agent = {
      id,
      ctx: {},
      session: { id, header: { agentPreset: 'tavern-play' }, snapshotEvents: () => [] },
      model: { current: () => ({ provider: 'initial', model: 'initial-model' }), select: selection => selected.push(selection) },
    }
    return { agent, selected }
  }
  // 第一个会话：设置里指定的开场模型 → 首个工具结果后切到指定的继续模型（档位 low）
  const a = makeAgent('session-a')
  await listeners.get('agent/created')[0]({ agent: a.agent })
  await flush()
  assert.deepEqual(a.selected[0], { provider: 'open-one', model: 'reader-a', reasoningEffort: 'low' })
  assert.equal(resolveCalls.includes('cont-one/writer-a'), true)
  listeners.get('session/event')[0](a.agent.session, { type: 'tool/result' })
  await flush()
  assert.deepEqual(a.selected[1], { provider: 'cont-one', model: 'writer-a', reasoningEffort: 'low' })

  // 修改设置：第二个新会话立即使用新的开场 / 继续模型与新档位
  routes.opening = { provider: 'open-two', model: 'reader-b' }
  routes.continuation = { provider: 'cont-two', model: 'writer-b' }
  routes.effort = 'high'
  const b = makeAgent('session-b')
  await listeners.get('agent/created')[0]({ agent: b.agent })
  await flush()
  assert.deepEqual(b.selected[0], { provider: 'open-two', model: 'reader-b', reasoningEffort: 'high' })
  listeners.get('session/event')[0](b.agent.session, { type: 'turn/end' })
  await flush()
  assert.deepEqual(b.selected[1], { provider: 'cont-two', model: 'writer-b', reasoningEffort: 'high' })
  // 第一个会话的已切换路由不受设置变化影响：再次事件也不会改选第一个会话的模型
  const beforeA = a.selected.length
  listeners.get('session/event')[0](a.agent.session, { type: 'turn/end' })
  await flush()
  assert.equal(a.selected.length, beforeA)

  // 内置成人向预设也允许接力；并行工具要等最后一个 tool/result 落定才切
  const d = makeAgent('session-d')
  d.agent.session.header.agentPreset = 'tavern-adult'
  await listeners.get('agent/created')[0]({ agent: d.agent })
  await flush()
  assert.deepEqual(d.selected[0], { provider: 'open-two', model: 'reader-b', reasoningEffort: 'high' })
  listeners.get('session/event')[0](d.agent.session, { type: 'tool/call' })
  listeners.get('session/event')[0](d.agent.session, { type: 'tool/call' })
  listeners.get('session/event')[0](d.agent.session, { type: 'tool/result' })
  await flush()
  assert.equal(d.selected.length, 1)
  listeners.get('session/event')[0](d.agent.session, { type: 'tool/result' })
  await flush()
  assert.deepEqual(d.selected[1], { provider: 'cont-two', model: 'writer-b', reasoningEffort: 'high' })

  // 功能开关关闭：不接管新会话
  let enabled = false
  const listeners2 = new Map()
  const ctx2 = { logger() { return { info() {}, warn() {} } }, on(e, f) { listeners2.set(e, f); return () => {} }, get() { return undefined }, llm: ctx.llm }
  applyHandoff(ctx2, {}, () => enabled, () => routes)
  const c = makeAgent('session-c')
  await listeners2.get('agent/created')({ agent: c.agent })
  await flush()
  assert.equal(c.selected.length, 0)
})

test('tune：off 是首选，关不了取模型声明的最低档；查不到能力不动', async () => {
  // 纯函数：off 在列表里就选 off；否则按声明的最低档；完全不认识的档位不动。
  assert.equal(chooseEffort(['high', 'off', 'low'], 'off'), 'off')
  assert.equal(chooseEffort(['high', 'low', 'max'], 'off'), 'low')
  assert.equal(chooseEffort(['mystery', 'turbo'], 'off'), null)
  assert.equal(chooseEffort([], 'off'), null)

  const run = async (current, meta) => {
    const listeners = new Map()
    const selected = []
    const ctx = {
      logger() { return { warn() {}, info() {} } },
      on(event, fn) { listeners.set(event, fn); return () => {} },
      llm: { async resolveModelInfo() { return meta } },
    }
    applyTune(ctx, { reasoningEffort: 'off' })
    const agent = {
      model: {
        current: () => current,
        select: selection => selected.push(selection),
      },
    }
    await listeners.get('agent/created')({ agent })
    return selected
  }

  // 模型声明可关思考 → 写 off
  assert.deepEqual(await run({ provider: 'p', model: 'm', reasoningEffort: 'high' }, { reasoning: { efforts: [{ id: 'high' }, { id: 'off' }], defaultEffort: 'high' } }), [{ provider: 'p', model: 'm', reasoningEffort: 'off' }])
  // 最小值只有 low（没有 off）→ 退到 low，不写不支持的档位
  assert.deepEqual(await run({ provider: 'p', model: 'm', reasoningEffort: 'high' }, { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'high' } }), [{ provider: 'p', model: 'm', reasoningEffort: 'low' }])
  // 当前已经是 off → 不重复写
  assert.deepEqual(await run({ provider: 'p', model: 'm', reasoningEffort: 'off' }, { reasoning: { efforts: ['low', 'high', 'off'] } }), [])
  // 适配器没有报推理能力 → 不动作
  assert.deepEqual(await run({ provider: 'p', model: 'm' }, {}), [])
})

function buildDeflatedZip(name, data) {
  const nameBuf = Buffer.from(name, 'utf8')
  const comp = deflateRawSync(data)
  const crc = cards.crc32(data)
  const lh = Buffer.alloc(30)
  lh.writeUInt32LE(0x04034b50, 0)
  lh.writeUInt16LE(20, 4)
  lh.writeUInt16LE(0x0800, 6)
  lh.writeUInt16LE(8, 8)
  lh.writeUInt32LE(crc, 14)
  lh.writeUInt32LE(comp.length, 18)
  lh.writeUInt32LE(data.length, 22)
  lh.writeUInt16LE(nameBuf.length, 26)
  const cd = Buffer.alloc(46)
  cd.writeUInt32LE(0x02014b50, 0)
  cd.writeUInt16LE(20, 4)
  cd.writeUInt16LE(20, 6)
  cd.writeUInt16LE(0x0800, 8)
  cd.writeUInt16LE(8, 10)
  cd.writeUInt32LE(crc, 16)
  cd.writeUInt32LE(comp.length, 20)
  cd.writeUInt32LE(data.length, 24)
  cd.writeUInt16LE(nameBuf.length, 28)
  cd.writeUInt32LE(0, 42)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(46 + nameBuf.length, 12)
  eocd.writeUInt32LE(30 + nameBuf.length + comp.length, 16)
  return Buffer.concat([lh, nameBuf, comp, cd, nameBuf, eocd])
}
