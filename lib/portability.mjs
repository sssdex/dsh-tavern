/**
 * 可移植性配置：原本散落在各模块里的个人环境默认值集中在这里。
 *
 * 解析顺序：显式配置（插件 config / 函数参数） → 环境变量 → 本机原有默认值。
 * 不提供任何覆盖时，行为与整改前完全一致；对外分发时可注入自己的路径与受保护卡名单。
 */
export const DEFAULT_WORKSPACE_PATH = 'E:\\酒馆'
export const DEFAULT_DSH_HOME = 'D:\\DeepSeek-DSH'
export const DEFAULT_PROTECTED_CARD_PREFIXES = Object.freeze(['Denise-chan-', '老父亲和三个肥O幼女'])
export const DEFAULT_HARD_BLOCKED_CARD_NAMES = Object.freeze(['Denise-chan', '老父亲和三个肥O幼女的O乱日常'])

export const PORTABILITY_ENV = Object.freeze({
  workspacePath: 'DSH_TAVERN_WORKSPACE_PATH',
  dshHome: 'DSH_HOME',
  protectedCardPrefixes: 'DSH_TAVERN_PROTECTED_CARD_PREFIXES',
  hardBlockedPortraitCards: 'DSH_TAVERN_PORTRAIT_BLOCKED_CARDS',
})

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : ''
}

function parseNameList(raw, label) {
  const text = nonEmptyString(raw)
  if (text === '') return null
  if (text.startsWith('[') || text.startsWith('{')) {
    let parsed
    try { parsed = JSON.parse(text) } catch (error) { throw new Error(label + ' 必须是 JSON 字符串数组或逗号/换行分隔的名单：' + String(error?.message ?? error)) }
    if (!Array.isArray(parsed)) throw new Error(label + ' 必须是 JSON 字符串数组')
    return parsed.map(nonEmptyString).filter(item => item !== '')
  }
  return text.split(/[,\n，]/).map(item => item.trim()).filter(item => item !== '')
}

function resolveNameList(explicit, envValue, fallback, label) {
  if (Array.isArray(explicit)) return explicit.map(nonEmptyString).filter(item => item !== '')
  const fromExplicit = parseNameList(explicit, label)
  if (fromExplicit !== null) return fromExplicit
  const fromEnv = parseNameList(envValue, label)
  if (fromEnv !== null) return fromEnv
  return [...fallback]
}

/** 默认酒馆工作区：显式 config/options → DSH_TAVERN_WORKSPACE_PATH → 本机默认 E:\酒馆。 */
export function resolveWorkspacePath(explicit, env = process.env) {
  return nonEmptyString(explicit) || nonEmptyString(env?.[PORTABILITY_ENV.workspacePath]) || DEFAULT_WORKSPACE_PATH
}

/** DSH 数据根：显式 config → DSH_HOME → 本机默认 D:\DeepSeek-DSH。 */
export function resolveDshHome(explicit, env = process.env) {
  return nonEmptyString(explicit) || nonEmptyString(env?.[PORTABILITY_ENV.dshHome]) || DEFAULT_DSH_HOME
}

/** 年龄无害化受保护卡前缀：显式数组/名单（空数组表示不保护任何卡）→ 环境变量 → 本机默认名单。 */
export function resolveProtectedCardPrefixes(explicit, env = process.env) {
  return resolveNameList(explicit, env?.[PORTABILITY_ENV.protectedCardPrefixes], DEFAULT_PROTECTED_CARD_PREFIXES, PORTABILITY_ENV.protectedCardPrefixes)
}

/** 禁止进入任何 AI 生图流程的卡名：显式数组/名单（空数组表示停用默认硬拦截）→ 环境变量 → 本机默认名单。 */
export function resolveHardBlockedPortraitCards(explicit, env = process.env) {
  return resolveNameList(explicit, env?.[PORTABILITY_ENV.hardBlockedPortraitCards], DEFAULT_HARD_BLOCKED_CARD_NAMES, PORTABILITY_ENV.hardBlockedPortraitCards)
}
