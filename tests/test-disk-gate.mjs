// disk-gate.mjs 的期望行为（先写测试，文件还不存在）
// 事故（2026-12-13）：可用 58.43GB / usedPct 90 / 总量 931.55GB 的安全区
// 被每半小时唤醒一次 —— 硬规则两项都没越（<20 不成立、>90% 不成立，90 不 > 90），
// 但语义模型对着「使用率过高」判了 pYes≈0.98，再叠加同状态 30 分钟冷却后重醒。
// 修法：数字判数字。硬触发只看绝对可用量；语义判定只在逼近低位线
// （< 2×lowAvailableGB）或出现骤降/swap 激增时才被咨询。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diskHardRule, diskSemifGate } from '../disk-gate.mjs'

const POLICY = { lowAvailableGB: 20, highUsedPct: 90 }
const ctx = (current, extra = {}) => ({ current, policy: POLICY, trend: null, swap: null, ...extra })

test('事故现场：58.43GB 可用 / 90% 使用率 → 不硬触发、语义判定不咨询', () => {
  const c = ctx({ availableGB: 58.43, usedPct: 90, totalGB: 931.55, usedGB: 839.75 })
  assert.equal(diskHardRule(c.current, POLICY), false, '硬规则不该触发')
  assert.equal(diskSemifGate(c), false, '安全区不该咨询语义模型')
})

test('使用率 99% 但可用还高 → 不硬触发（百分比不进触发条件）', () => {
  const c = ctx({ availableGB: 58, usedPct: 99, totalGB: 931.55, usedGB: 873 })
  assert.equal(diskHardRule(c.current, POLICY), false)
  assert.equal(diskSemifGate(c), false)
})

test('可用跌破低位线 20GB → 硬触发', () => {
  assert.equal(diskHardRule({ availableGB: 19.9, usedPct: 98 }, POLICY), true)
  assert.equal(diskHardRule({ availableGB: 20, usedPct: 98 }, POLICY), false, '恰好 20 不算跌破（与旧 < 比较一致）')
})

test('可用进入警告区（20–40GB）→ 不硬触发，但允许咨询语义模型', () => {
  const c = ctx({ availableGB: 35, usedPct: 96 })
  assert.equal(diskHardRule(c.current, POLICY), false)
  assert.equal(diskSemifGate(c), true)
})

test('警告区上界：恰好 40GB（=2×20）→ 不咨询；39.9GB → 咨询', () => {
  assert.equal(diskSemifGate(ctx({ availableGB: 40, usedPct: 95 })), false)
  assert.equal(diskSemifGate(ctx({ availableGB: 39.9, usedPct: 95 })), true)
})

test('可用还高但窗口内骤降 ≥5GB → 咨询语义模型（抓突发事件）', () => {
  const c = ctx({ availableGB: 80, usedPct: 91 }, { trend: { deltaGB: -6, windowFacts: 3 } })
  assert.equal(diskSemifGate(c), true)
})

test('窗口小抖（-0.3GB）→ 不咨询', () => {
  const c = ctx({ availableGB: 58, usedPct: 90 }, { trend: { deltaGB: -0.3, windowFacts: 2 } })
  assert.equal(diskSemifGate(c), false)
})

test('swap 激增且可用同步下降 ≥1GB → 咨询；swap 激增但可用没降 → 不咨询', () => {
  const hit = ctx({ availableGB: 58, usedPct: 90 },
    { trend: { deltaGB: -2, windowFacts: 3 }, swap: { usedGB: 9, deltaGB: 3 } })
  assert.equal(diskSemifGate(hit), true)
  const miss = ctx({ availableGB: 58, usedPct: 90 },
    { trend: { deltaGB: -0.3, windowFacts: 3 }, swap: { usedGB: 9, deltaGB: 3 } })
  assert.equal(diskSemifGate(miss), false)
})

test('数据缺失 → 不硬触发、不咨询，不抛错', () => {
  assert.equal(diskHardRule(null, POLICY), false)
  assert.equal(diskHardRule(undefined, POLICY), false)
  assert.equal(diskSemifGate(null), false)
  assert.equal(diskSemifGate({}), false)
  assert.equal(diskSemifGate(ctx({})), false)
})
