// 条目级推送去重的纯函数层。
//
// 为什么单独成文件：这段逻辑原先埋在 index.js 的 contentChanged() 闭包里，
// 只能靠跑整个插件观察。抽出来之后测试能直接调用，破坏变体也能被机器跑出来。
//
// 【它修的是什么】
// 旧实现给每个 target 只存**一个**指纹 fp（上一批的 id 集合）。
// 推 A → fp={A}；45 分钟后推 B → fp 被覆盖成 {B}；
// A 再次过阈值时与 {B} 比较不同 ⟹ 判成「新内容」，又推一遍。
// 2026-12-01 实测：同一条推文在 10:05 / 10:53 / 11:27 被推了三次，
// shadow 只记一次、facts 只有一条 —— 采集与判定都对，错在「只记得上一批」。
//
// 【它改成什么】
// 记住「推过什么」（id → 时间），而不是「上一批是什么」。
//
// 【边界】
// - 有界：每个 target 最多 MAX_PUSHED 条，超过按时间淘汰最旧的。
//   无界会随天数膨胀，而 last-wake.json 是每轮读写的小文件。
// - 只对声明了 exactDedupe 的 target 生效；其余 target 走旧的整批指纹语义，
//   因为「状态型」target（磁盘满了）本来就该重复提醒。
// - 未判定的状态（state 里没有该 target）视为「没推过」，不制造假静默。

/** 每个 target 最多记多少条已推 id。500 条约覆盖 x-timeline 一周的量。 */
export const MAX_PUSHED = 500

/**
 * 这一批要不要唤醒。
 *
 * @param {object} state      持久化的去重状态 { [targetKey]: { pushed: {id: ts}, lastFp, lastAt } }
 * @param {string} targetKey  target 名
 * @param {{ids?: string[]}} batch 本批内容（ids 是本批条目的 id）
 * @returns {boolean} true = 该唤醒
 */
export function shouldWake(state, targetKey, batch) {
  const ids = (batch?.ids ?? []).map(String).filter(Boolean)
  // 没有 id 的批：无法做条目级去重，交给调用方的旧逻辑（保持原行为，不制造静默）
  if (ids.length === 0) return true

  const entry = state?.[targetKey]
  const pushed = entry?.pushed ?? {}
  // 只要还有**任何一条**没推过，这一批就有新内容
  return ids.some((id) => !Object.prototype.hasOwnProperty.call(pushed, id))
}

/**
 * 记下这批已经推过。返回新状态（不修改入参）。
 *
 * @param {object} state
 * @param {string} targetKey
 * @param {{ids?: string[]}} batch
 * @param {number} nowMs
 */
export function recordPushed(state, targetKey, batch, nowMs) {
  const ids = (batch?.ids ?? []).map(String).filter(Boolean)
  const prev = state?.[targetKey] ?? {}
  const pushed = { ...(prev.pushed ?? {}) }
  for (const id of ids) pushed[id] = nowMs

  // 有界淘汰：按时间留最新 MAX_PUSHED 条。
  // 不能靠插入顺序——同一个 id 可能被反复更新。
  const keys = Object.keys(pushed)
  let trimmed = pushed
  if (keys.length > MAX_PUSHED) {
    const keep = keys
      .sort((a, b) => (pushed[b] ?? 0) - (pushed[a] ?? 0))
      .slice(0, MAX_PUSHED)
    trimmed = {}
    for (const k of keep) trimmed[k] = pushed[k]
  }

  return {
    ...state,
    [targetKey]: { ...prev, pushed: trimmed, lastAt: nowMs },
  }
}

/**
 * 把一个 target 的已推集合整个丢掉（用于手动重置）。
 * 不提供自动过期：x-timeline 的推文 id 单调递增，不会「重新变成新内容」，
 * 而按时间过期会让一周前的内容重新冒出来——那是噪音不是新内容。
 */
export function resetPushed(state, targetKey) {
  const next = { ...state }
  delete next[targetKey]
  return next
}
