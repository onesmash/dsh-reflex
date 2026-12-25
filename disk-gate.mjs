// 磁盘 target 的数值闸门（纯函数层，与 dedup.mjs 同一做法：逻辑从 index.js
// 闭包里抽出来才能被测试直接调用，破坏变体也能被机器跑出来）。
//
// 【它修的是什么】2026-12-13 实测：可用 58.43GB / usedPct 90 / 总量 931.55GB，
// 硬规则两项都没越（58.43 < 20 不成立；90 > 90 不成立），却每半小时被唤醒一次。
// 链条是三段叠起来的：
//   ① usedPct 是整数百分比，一台 931GB 的盘常年停在 90 上下，
//      「>90%」这个条件在这种盘上等于没有；
//   ② 硬规则没越就轮到语义判定，判据里写着「使用率过高」，
//      模型对着 90% 判 pYes≈0.98 —— 数字明明没越线，裁量却越了线；
//   ③ 同状态超过 30 分钟冷却就重醒（状态型 target 的设计意图），
//      于是误报不是一次，是每半小时一次。
//
// 【改成什么】数字判数字，语义判定只留给数字定不下来的场合：
//   - 硬触发只看绝对可用量（availableGB < lowAvailableGB）。写盘失败
//     是绝对字节先耗尽，不是百分比；大盘上 90% 还剩 93GB，小盘上 90% 只剩 20GB。
//     usedPct 仍采集、仍展示，但不进触发条件。
//   - 语义判定加一道咨询门（diskSemifGate）：只有逼近低位线
//     （可用 < 2×lowAvailableGB）、窗口内骤降 ≥5GB、或 swap 激增且可用
//     同步下降 ≥1GB 时才调模型。安全区里模型没有可裁量的信息，
//     调了只会把「90%」读成「过高」。
//   - 真越线后同状态每 30 分钟重醒的节奏不变：那是状态型 target 的
//     设计意图，修的是「不该响的时候响」，不是「响了不许再响」。

/** 语义判定咨询门的可用量上界：低位线的几倍处开始值得咨询模型。 */
export const SEMIF_GATE_MULTIPLIER = 2
/** 窗口内可用量骤降多少 GB 算突发事件（2026-10-14 swap 吃掉 55GB 那次的量级远大于此）。 */
export const DROP_GATE_GB = 5
/** swap 激增阈值（GB），且必须伴随可用量同步下降才算数。 */
export const SWAP_GATE_GB = 2
export const SWAP_DROP_GB = 1

const num = (v) => (Number.isFinite(v) ? v : null)

/**
 * 硬规则：绝对可用量跌破低位线。
 * @param {{availableGB?: number}} current
 * @param {{lowAvailableGB?: number}} policy
 */
export function diskHardRule(current, policy) {
  const avail = num(current?.availableGB)
  const low = num(policy?.lowAvailableGB)
  if (avail === null || low === null) return false
  return avail < low
}

/**
 * 语义判定咨询门：true = 这轮值得调模型；false = 数值在安全区，直接跳过。
 * @param {{current?: object, policy?: object, trend?: object, swap?: object}} ctx
 */
export function diskSemifGate(ctx) {
  const avail = num(ctx?.current?.availableGB)
  if (avail === null) return false
  const low = num(ctx?.policy?.lowAvailableGB) ?? 20
  if (avail < low * SEMIF_GATE_MULTIPLIER) return true

  const drop = num(ctx?.trend?.deltaGB)
  if (drop !== null && drop <= -DROP_GATE_GB) return true

  const swapDelta = num(ctx?.swap?.deltaGB)
  if (swapDelta !== null && swapDelta >= SWAP_GATE_GB && drop !== null && drop <= -SWAP_DROP_GB) return true

  return false
}
