#!/usr/bin/env node
// 断言：client.js 里不许出现「完全无参数的 jsx 调用」——`jsx("br")` 这种。
//
// 为什么需要它：2026-11-30 线上事故。DelDialog 的 children 数组里有
// `react_jsx_runtime.jsx("br")`，没有 key。宿主 runtime 在带兄弟的数组上读
// `.key` 时抛 TypeError → `slot.crashed {slot:"main", abdicated:true}` →
// 整个主面板空白（不是只坏这一个弹窗）。
//
// 为什么这条判据能抓住它：无参数调用必然没有 key，且必然是常量叶子元素；
// 而有 props 的调用可能是单 child（不需要 key），无法静态区分。
// 所以这里只判「可证伪的那一半」：无参调用必须写成 `jsx("tag", {}, "key")`。
//
// 边界：它不判「两个都带 props 的姐妹元素是否缺 key」——那需要完整 AST 解析，
// 本脚本故意不做（宁可判窄也不假绿）。零候选视为「未校验」并 exit 2。
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { guardSelf } from './guard-self.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FILE = join(HERE, '..', 'client.js')

// 自检守卫：确认这条断言的关键规则还在。
// 为什么：agent 改实现改不动时会去改检查器。规则被删/改弱 ⟹ 这里 FATAL，不许静默变绿。

guardSelf('check-jsx-keys', {
  '必须存在：无参 jsx 调用检测': /jsxs?\(\s*"[a-zA-Z0-9]+"\s*\)/,
  '必须存在：候选为零时 exit 2': /process\.exit\(2\)/,
  '必须存在：违规时 exit 1': /process\.exit\(1\)/,
}, fileURLToPath(import.meta.url), 3)

let src
try { src = readFileSync(FILE, 'utf8') } catch { console.error(`未校验：读不到 ${FILE}`); process.exit(2) }

// 候选 = 所有 jsx/jsxs 调用（用来证明「确实扫到了东西」，避免零样本假绿）
const allCalls = [...src.matchAll(/react_jsx_runtime\.jsxs?\(/g)]
if (allCalls.length === 0) { console.error('未校验：候选调用为 0 条'); process.exit(2) }

// 违规 = 无参调用：jsx("tag") —— 没有任何 props
const bare = [...src.matchAll(/react_jsx_runtime\.jsxs?\(\s*"([a-zA-Z0-9]+)"\s*\)/g)]

const lineOf = (idx) => src.slice(0, idx).split('\n').length

if (bare.length) {
  console.error(`候选 ${allCalls.length} 个 jsx 调用：失败 ${bare.length}`)
  for (const m of bare.slice(0, 20)) {
    console.error(`  FAIL 行 ${lineOf(m.index)}：jsx("${m[1]}") 无 props 无 key —— 数组里会崩 slot`)
  }
  process.exit(1)
}

console.log(`候选 ${allCalls.length} 个 jsx 调用：无裸调用 ✅`)
