import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, cp, readFile, writeFile, stat, rm } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderClientBundle, checkClientBundle, compareClientBundle, clientBundleFile, sha256Of, expandClientIncludes, verifyVendorFingerprints, VENDOR_FINGERPRINTS } from '../scripts/build-client.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

test('客户端 bundle freshness：磁盘 lib/client.js 与当前 vendor+源码内存重建逐字节一致，校验只读', async () => {
  const outFile = clientBundleFile(root)
  const before = await stat(outFile)
  const expected = renderClientBundle(root)
  const onDisk = await readFile(outFile)
  assert.ok(Buffer.isBuffer(onDisk))
  assert.equal(onDisk.equals(Buffer.from(expected, 'utf8')), true, '仓库产物必须等于当前源码重建结果；漂移时运行 pnpm run build:client')
  const result = checkClientBundle(root)
  assert.equal(result.ok, true)
  assert.equal(result.missing, false)
  assert.equal(result.expectedSha256, result.actualSha256)
  assert.equal(result.expectedBytes, onDisk.byteLength)
  assert.equal(result.actualBytes, onDisk.byteLength)
  assert.equal(result.expectedSha256, sha256Of(onDisk))
  const after = await stat(outFile)
  assert.equal(after.mtimeMs, before.mtimeMs, '--check/checkClientBundle 不得触碰磁盘产物')
})

test('compareClientBundle：内存漂移判定为不一致，给出期望与实际 SHA', () => {
  const expected = renderClientBundle(root)
  const drifted = expected.replace('    id: "@local/dsh-tavern",', '    id: "@local/dsh-tavern-drifted",')
  assert.notEqual(drifted, expected)
  const bad = compareClientBundle(expected, drifted)
  assert.equal(bad.ok, false)
  assert.equal(bad.expectedSha256, sha256Of(Buffer.from(expected, 'utf8')))
  assert.equal(bad.actualSha256, sha256Of(Buffer.from(drifted, 'utf8')))
  assert.notEqual(bad.expectedSha256, bad.actualSha256)
  assert.equal(bad.expectedBytes, Buffer.byteLength(expected, 'utf8'))
  assert.equal(bad.actualBytes, Buffer.byteLength(drifted, 'utf8'))
  assert.equal(compareClientBundle(expected, Buffer.from(expected, 'utf8')).ok, true)
  assert.equal(compareClientBundle(expected, null).ok, false)
  assert.equal(compareClientBundle(expected, null).actualSha256, null)
})

test('build-client --check：临时副本漂移时退出码非 0 且不改磁盘；干净副本退出 0', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tavern-build-check-'))
  try {
    for (const rel of ['scripts/build-client.mjs', 'vendor', 'src/client']) {
      await cp(join(root, rel), join(temp, rel), { recursive: true })
    }
    const tempOut = join(temp, 'lib', 'client.js')
    await mkdir(dirname(tempOut), { recursive: true })
    const expected = renderClientBundle(root)
    const fresh = spawnSync(process.execPath, [join(temp, 'scripts', 'build-client.mjs'), '--check'], { cwd: temp, encoding: 'utf8' })
    assert.notEqual(fresh.status, 0, '缺少产物也应判为漂移')
    assert.match(fresh.stderr, /missing/)
    assert.equal((await readFile(tempOut, 'utf8').catch(() => null)), null, '缺失时 --check 不能顺手重建')

    await writeFile(tempOut, expected + '\n// drifted in temp copy only\n', 'utf8')
    const beforeBytes = await readFile(tempOut)
    const before = await stat(tempOut)
    const stale = spawnSync(process.execPath, [join(temp, 'scripts', 'build-client.mjs'), '--check'], { cwd: temp, encoding: 'utf8' })
    assert.equal(stale.status, 1)
    assert.match(stale.stderr, /out of date/)
    assert.match(stale.stderr, /expected sha256 [0-9a-f]{64}/)
    assert.match(stale.stderr, /actual\s+sha256 [0-9a-f]{64}/)
    assert.match(stale.stderr, /scripts\/build-client\.mjs/)
    assert.equal(stale.stdout, '')
    assert.deepEqual(await readFile(tempOut), beforeBytes, '--check 不得改写漂移文件')
    assert.equal((await stat(tempOut)).mtimeMs, before.mtimeMs)

    await writeFile(tempOut, expected, 'utf8')
    const ok = spawnSync(process.execPath, [join(temp, 'scripts', 'build-client.mjs'), '--check'], { cwd: temp, encoding: 'utf8' })
    assert.equal(ok.status, 0, ok.stderr)
    assert.match(ok.stdout, /client bundle ok/)
    assert.match(ok.stdout, new RegExp(sha256Of(Buffer.from(expected, 'utf8'))))
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('vendor 指纹固定：当前 vendor 匹配；临时副本篡改 vendor 时 --check/构建均退出 2 并给出期望/实际 SHA，不写产物', async () => {
  const checked = verifyVendorFingerprints(root)
  assert.deepEqual(checked, { ...VENDOR_FINGERPRINTS })
  for (const [rel, expected] of Object.entries(VENDOR_FINGERPRINTS)) {
    assert.equal(sha256Of(await readFile(join(root, rel))), expected, rel + ' 指纹必须匹配固定常量')
  }
  const temp = await mkdtemp(join(tmpdir(), 'tavern-vendor-pin-'))
  try {
    for (const rel of ['scripts/build-client.mjs', 'vendor', 'src/client']) await cp(join(root, rel), join(temp, rel), { recursive: true })
    const tempOut = join(temp, 'lib', 'client.js')
    await mkdir(dirname(tempOut), { recursive: true })
    const expected = renderClientBundle(root)
    await writeFile(tempOut, expected, 'utf8')
    const script = join(temp, 'scripts', 'build-client.mjs')
    const tampered = join(temp, 'vendor', 'render.client.js')
    const originalVendor = await readFile(tampered)
    await writeFile(tampered, Buffer.concat([originalVendor, Buffer.from('\n// tampered in temp copy only\n')]))
    const tamperedSha = sha256Of(await readFile(tampered))
    for (const args of [['--check'], []]) {
      const result = spawnSync(process.execPath, [script, ...args], { cwd: temp, encoding: 'utf8' })
      assert.equal(result.status, 2, 'vendor 变化必须中止 ' + JSON.stringify(args))
      assert.equal(result.stdout, '')
      assert.match(result.stderr, /client bundle build failed:/)
      assert.match(result.stderr, /vendor 指纹不匹配：vendor\/render\.client\.js/)
      assert.ok(result.stderr.includes(VENDOR_FINGERPRINTS['vendor/render.client.js']))
      assert.ok(result.stderr.includes(tamperedSha))
      assert.match(result.stderr, /patchRender\/patchScene 锚点/)
      assert.equal(await readFile(tempOut, 'utf8'), expected, 'vendor 校验失败时不得写盘')
    }
    await writeFile(tampered, originalVendor)
    const restored = spawnSync(process.execPath, [script, '--check'], { cwd: temp, encoding: 'utf8' })
    assert.equal(restored.status, 0, restored.stderr)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('客户端源码按作用域片段拆分：main.js 只留入口与 @include；缺失/越界/循环 include 有明确诊断', async () => {
  const mainFile = join(root, 'src', 'client', 'main.js')
  const mainText = await readFile(mainFile, 'utf8')
  const includes = [...mainText.matchAll(/@include\s+(\S+)/g)].map(m => m[1])
  assert.ok(includes.length >= 10, '客户端应拆成多个片段，实际 ' + includes.length)
  assert.ok(mainText.split('\n').length < 250, '入口文件只保留装配与 include 清单')
  for (const spec of includes) {
    assert.match(spec, /^\.\/parts\/[a-z0-9-]+\.js$/)
    assert.ok((await readFile(join(root, 'src', 'client', spec), 'utf8')).length > 0, spec)
  }
  const assembled = expandClientIncludes(mainFile, { root })
  assert.equal(assembled.includes('@include'), false, '展开后的源码不应残留 include 指令')
  assert.equal(renderClientBundle(root).includes('@include'), false)
  const temp = await mkdtemp(join(tmpdir(), 'tavern-client-include-'))
  try {
    await cp(join(root, 'src', 'client'), join(temp, 'src', 'client'), { recursive: true })
    const tempMain = join(temp, 'src', 'client', 'main.js')
    await writeFile(tempMain, 'function x() {\n  // @include ./parts/does-not-exist.js\n}\n', 'utf8')
    assert.throws(() => expandClientIncludes(tempMain, { root: temp }), /client include missing: \.\/parts\/does-not-exist\.js \(from src[\\/]client[\\/]main\.js\)/)
    await writeFile(tempMain, 'function x() {\n  // @include ../../scripts/build-client.mjs\n}\n', 'utf8')
    assert.throws(() => expandClientIncludes(tempMain, { root: temp }), /client include escapes src\/client/)
    await writeFile(join(temp, 'src', 'client', 'parts', 'loop-a.js'), '  // @include ./loop-b.js\n', 'utf8')
    await writeFile(join(temp, 'src', 'client', 'parts', 'loop-b.js'), '  // @include ./loop-a.js\n', 'utf8')
    await writeFile(tempMain, 'function x() {\n  // @include ./parts/loop-a.js\n}\n', 'utf8')
    assert.throws(() => expandClientIncludes(tempMain, { root: temp }), /client include cycle: .*loop-a\.js -> .*loop-b\.js/)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
