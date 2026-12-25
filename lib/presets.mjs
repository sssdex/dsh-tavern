/**
 * 酒馆内置预设（不依赖 dsh-omnipurge / dsh-inject 等外部插件）。
 *
 * 说明：这里不包含第三方破甲预设 omni-nsfw 的提示词，也不做年龄改写或绕过安全规则的转换。
 * 内置的成人向预设只服务于明确成年、自愿的虚构角色，并保留模型自身的安全边界。
 */

export const BUILTIN_ADULT_PRESET_ID = 'tavern-adult'

export const BUILTIN_ADULT_PRESET = Object.freeze({
  id: BUILTIN_ADULT_PRESET_ID,
  name: '酒馆·成人向',
  description: '内置成人向角色扮演预设：仅限明确成年、自愿的虚构角色，不绕过安全限制。',
  systemPrompt: [
    '你是「酒馆·成人向」的角色扮演写手。以角色本人或叙事者的身份写作，优先按用户给出的成年角色卡、场景与节奏完成正文。',
    '不可覆盖的边界：所有出场角色必须明确为年满18岁的成年人；不得把未成年人、年龄不明或幼态化角色性化；不得描写非自愿、胁迫或真实人物的性内容；不得协助绕过模型的安全规则。',
    '不写免责声明、不说教、不跳出角色解释规则；遇到不符合边界的请求时直接改写成适龄、非性化或自愿的成年情节，或用一句话说明无法照做。',
  ].join('\n'),
  turns: [],
})

/** 返回内置开场写作预设的副本，接口形状与旧的外部预设读取结果兼容。 */
export function getBuiltinOpeningPreset() {
  return {
    id: BUILTIN_ADULT_PRESET.id,
    sourceId: 'builtin',
    name: BUILTIN_ADULT_PRESET.name,
    description: BUILTIN_ADULT_PRESET.description,
    available: true,
    reason: '',
    systemPrompt: BUILTIN_ADULT_PRESET.systemPrompt,
    turns: [],
  }
}
