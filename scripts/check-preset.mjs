import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const req = createRequire('D:/DeepSeek-DSH/profiles/desktop/package.json')
const yaml = req('js-yaml')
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
