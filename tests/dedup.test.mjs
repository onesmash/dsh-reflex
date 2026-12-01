// dedup.mjs 的期望行为（这一步只写测试，文件还不存在）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shouldWake, recordPushed, MAX_PUSHED } from '../dedup.mjs'

test('同一条推文推过之后，即使批里只有它自己，也不该再推', () => {
  let state = {}
  const batch1 = { ids: ['A'] }
  assert.equal(shouldWake(state, 'x', batch1), true, '第一次应该推')
  state = recordPushed(state, 'x', batch1, 1000)

  // 中间推了别的（关键：这一步在旧实现里会把 A 的指纹覆盖掉）
  state = recordPushed(state, 'x', { ids: ['B'] }, 2000)

  // A 再次过阈值
  assert.equal(shouldWake(state, 'x', { ids: ['A'] }), false, 'A 推过了，不该再推')
})

test('批里有任意一条新内容 → 该唤醒（不能因为部分推过就整批静默）', () => {
  let state = recordPushed({}, 'x', { ids: ['A'] }, 1000)
  assert.equal(shouldWake(state, 'x', { ids: ['A', 'C'] }), true, 'C 是新的，应该推')
})

test('整批都推过 → 不唤醒（这就是修的那条）', () => {
  let state = recordPushed({}, 'x', { ids: ['A', 'B'] }, 1000)
  assert.equal(shouldWake(state, 'x', { ids: ['B', 'A'] }), false, '顺序不同也该判为推过')
})

test('没有 id 的批 → 不制造假静默，交回旧逻辑', () => {
  const state = recordPushed({}, 'x', { ids: [] }, 1000)
  assert.equal(shouldWake(state, 'x', { ids: [] }), true)
  assert.equal(shouldWake(state, 'x', {}), true)
})

test('不同 target 互不干扰', () => {
  let state = recordPushed({}, 'x', { ids: ['A'] }, 1000)
  assert.equal(shouldWake(state, 'y', { ids: ['A'] }), true, 'y 是另一个 target，A 对它仍是新的')
  assert.equal(shouldWake(state, 'x', { ids: ['A'] }), false, 'x 推过 A')
})

test('有界：超过 MAX_PUSHED 淘汰最旧的，不无限膨胀', () => {
  let state = {}
  for (let i = 0; i < MAX_PUSHED + 50; i++) {
    state = recordPushed(state, 'x', { ids: [`id-${i}`] }, i)
  }
  const n = Object.keys(state.x.pushed).length
  assert.equal(n, MAX_PUSHED, `应该有界在 ${MAX_PUSHED}，实际 ${n}`)
  // 最新的在，最旧的被淘汰
  assert.ok(state.x.pushed[`id-${MAX_PUSHED + 49}`], '最新的应该还在')
  assert.ok(!state.x.pushed['id-0'], '最旧的应该被淘汰')
})

test('同一 id 重复推只更新时间，不重复占位', () => {
  let state = recordPushed({}, 'x', { ids: ['A'] }, 1000)
  state = recordPushed(state, 'x', { ids: ['A'] }, 5000)
  assert.equal(Object.keys(state.x.pushed).length, 1)
  assert.equal(state.x.pushed['A'], 5000, '时间应更新为最后一次')
})
