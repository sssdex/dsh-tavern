import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { resolveDshHome } from '../lib/portability.mjs'
// 只读校验脚本：js-yaml 复用 DSH profile 自带依赖；profile 位置可配置，未配置时保持本机默认。
const profilePackage = path.resolve(process.env.DSH_TAVERN_PROFILE_PACKAGE?.trim()
  || path.join(resolveDshHome(undefined), 'profiles', 'desktop', 'package.json'))
let req
try { req = createRequire(profilePackage) } catch (error) {
  console.error('check-preset: 无法定位 DSH profile 包清单 ' + profilePackage + '：' + String(error?.message ?? error))
  process.exit(1)
}
let yaml
try { yaml = req('js-yaml') } catch (error) {
  console.error('check-preset: 无法从 ' + profilePackage + ' 解析 js-yaml（可用 DSH_TAVERN_PROFILE_PACKAGE 指向含 js-yaml 的 package.json）：' + String(error?.message ?? error))
  process.exit(1)
}
const JsType = new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: d => ({ __js: d }) })
const schema = yaml.DEFAULT_SCHEMA.extend([JsType])
const file = process.argv[2]
const doc = yaml.load(readFileSync(file, 'utf8'), { schema })
const rows = doc[0].insert
console.log('OK rows=' + rows.length, rows.map(r => r.config?.id || r.id).join(','))
for (const row of rows) {
  if (!row.config?.id) continue
  const plugins = row.config.plugins || []
  console.log(' ', row.config.id, '|', row.config.name, '|', plugins.length, 'plugins')
  for (const p of plugins) {
    if (p.name === '@deepseek-ai/dsh-persona') {
      const prefix = p.config.prefix
      if (prefix.includes('{{')) throw new Error('prefix has double braces: ' + row.config.id)
      console.log('    persona prefix chars=' + prefix.length + ' openingChoice=' + prefix.includes('开场用备选开场 N'))
    }
  }
}
