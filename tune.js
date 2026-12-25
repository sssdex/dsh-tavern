/**
 * 酒馆预设的「思考减负器」。
 *
 * 角色扮演要的是「立刻按角色说话」，不是推演。
 * 预设把 reasoningEffort 设为 off：意思是「能关就关，关不了就取模型声明的最低档」。
 *
 * 2026-12-24 会话日志实测：
 *   · workbuddy/deepseek-v4.1-flash 声明 low/high/max，且网关拒收 off → 最低只能到 low；
 *   · workbuddy/kimi-k3.2-flash 的 off 档虽可选，但上游仍会返回 reasoning（见 README 注意事项）；
 *   · 无推理元数据的模型（如 local-9b）由适配器只报 off，不改变行为。
 *
 * 三个安全边界：
 *   1. 只在路由真实声明的 reasoning.efforts 里挑，不在列表里绝不写入；
 *   2. 查不到（适配器不报能力 / resolveModelInfo 抛错）就不动；
 *   3. 只降不升：当前档（含默认档）已不高于目标就保持原样。
 *
 * agent.model.select() 只影响下一次尚未开始的步骤（它写一条 model/selection 事件），
 * 所以在 agent/created 时设定不会打断任何进行中的回合。
 */

export const inject = ['llm']
export const name = 'tavern-tune'

/**
 * 不要导出 Config。理由见 restrict.js 里那段注释（schemastery 事故）。
 * 取值校验放在 apply() 里做，等价且零依赖。
 */

/** 本预设允许的档位。其余值一律不动作，交给用户在界面上的选择。 */
const EFFORTS = new Set(['off', 'minimal', 'low', 'high'])

/** 由低到高的档位次序，用于「只降不升」与挑最低档。off = 关闭思考/不发思考字段。 */
const ORDER = ['off', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/**
 * 从模型声明的档位里挑出本次要写入的档位。
 * @param ids 适配器报的 effort id 列表
 * @param preferred 'off' 表示「能关则关，否则最低档」；其余值要求精确支持
 * @returns 选中的 id；无法确定时 null
 */
export function chooseEffort(ids, preferred) {
  if (!Array.isArray(ids) || ids.length === 0) return null
  if (preferred === 'off') {
    const ranked = ORDER.filter(level => ids.includes(level))
    return ranked.length > 0 ? ranked[0] : null
  }
  return ids.includes(preferred) ? preferred : null
}

function effortIds(meta) {
  const efforts = meta?.reasoning?.efforts
  if (!Array.isArray(efforts) || efforts.length === 0) return null
  const ids = efforts.map(e => (typeof e === 'string' ? e : e?.id)).filter(id => typeof id === 'string' && id !== '')
  return ids.length > 0 ? ids : null
}

export function apply(ctx, config) {
  const target = config?.reasoningEffort
  if (!EFFORTS.has(target)) return

  const warn = (message) => {
    try {
      ctx.logger('tavern-tune').warn(message)
    } catch {
      // logger 不可用就放弃记录。
    }
  }

  ctx.on('agent/created', async ({ agent }) => {
    try {
      const current = agent.model.current?.()
      if (current?.provider === undefined || current?.model === undefined) return

      let meta
      try {
        // llm 服务上的方法叫 resolveModelInfo，不是 resolveModel（后者是 adapter 内部
        // 方法）。写成 resolveModel 会一直抛 TypeError 被 catch 吃掉，表现为
        // 「预设装好了但推理强度从来没变过」。
        meta = await ctx.llm.resolveModelInfo(current.provider, current.model)
      } catch (error) {
        warn(`查不到 ${current.provider}/${current.model} 的推理档位（${error?.message ?? error}），保持原档位`)
        return
      }

      const ids = effortIds(meta)
      if (ids === null) {
        warn(`无法确认 ${current.provider}/${current.model} 的推理档位，保持原档位`)
        return
      }

      const want = chooseEffort(ids, target)
      if (want === null) {
        warn(`无法确认 ${current.provider}/${current.model} 支持 ${target}（可用：${ids.join('/')}），保持原档位`)
        return
      }

      const nowValue = current.reasoningEffort ?? meta?.reasoning?.defaultEffort
      const now = ORDER.indexOf(nowValue ?? '')
      const wantRank = ORDER.indexOf(want)
      if (wantRank === -1) return
      if (now !== -1 && now <= wantRank) return

      agent.model.select({
        provider: current.provider,
        model: current.model,
        reasoningEffort: want,
      })
    } catch (error) {
      warn(`设置推理档位 ${target} 失败: ${error?.message ?? error}`)
    }
  })
}
