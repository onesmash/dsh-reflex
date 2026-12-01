#!/usr/bin/env node
// 断言文件的自检守卫：确认「这条断言的关键内容还在」。
//
// 为什么需要（2026-12-01）：
//   插件详情页配置入口被搬到 Trigger 页时，删掉了 75 行（Card 组件 + plugins.row.config 注册），
//   而当时 tests/ 下**没有任何一条断言覆盖它** —— 删完整块功能仍然全绿。
//   更一般地：agent 既写实现也写检查，**改实现改不动，改检查更容易**。
//   Moka《Formal Verification 101》的原话：
//     「一个从不会失败的检查，什么也没验证过。」
//     「想要门变绿的那个 agent，正是最可能把可杀的说成不可杀的。」
//
// 这条守卫生效的方式：断言文件里埋一段指纹，运行时核对。
//   规则被删/被改 ⟹ 指纹不符 ⟹ FATAL 退出，而不是静默通过。
//
// 用法（在断言文件里）：
//   import { guardSelf } from './guard-self.mjs'
//   guardSelf('check-jsx-keys', {
//     '必须存在：无参 jsx 调用检测': /jsxs?\\(\\s*"[a-zA-Z0-9]+"\\s*\\)/,
//     '必须存在：零候选退出 2': /process\\.exit\\(2\\)/,
//   })
//
// 边界（必须与能力一起说）：
//   · 它只防「规则被删/被改」，**防不了把断言逻辑改得更弱而正则还命中**。
//     真正防住需要 hook 在编辑时拦截，或把断言跑在被保护的仓库外。
//   · 指纹是写在断言文件里的，agent 可以连指纹一起改。这是**提高门槛，不是物理隔离**。

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, basename, join } from 'node:path'

/**
 * @param {string} label 断言名，用于报错时指名
 * @param {Record<string, RegExp>} mustHave 规则名 → 必须仍能命中的模式
 * @param {string} [selfPath] 断言文件路径；默认为调用者文件
 */
export function guardSelf(label, mustHave, selfPath, min) {
  // 文件路径必须由调用方显式传入。
  // 早期版本靠解析 Error.stack 猜调用者，实测**猜错**：栈帧里混着
  // `node:internal/process/execution:449:12` 这类没有文件后缀的条目，
  // 正则抓不到就以目录当了文件路径 —— 于是 readFileSync 整个 tests/ 目录，
  // 守卫对着目录做正则匹配，**永远"通过"**。这正是它要防的那种假绿。
  if (!selfPath) {
    console.error(`[guard-self] FATAL ${label}：没有传自己的源码路径（selfPath 必填）`)
    console.error('  例：guardSelf("check-x", {...}, fileURLToPath(import.meta.url))')
    process.exit(3)
  }

  let src
  try {
    src = readFileSync(selfPath, 'utf8')
  } catch (e) {
    console.error(`[guard-self] FATAL 读不到自己的源码：${selfPath}（${e.message}）`)
    process.exit(3)
  }

  const entries = Object.entries(mustHave ?? {})
  // 规则数量下限：删掉一条规则声明，剩下的规则当然都还在 —— 只查「现存规则是否命中」
  // 挡不住「把规则整条删掉」。所以调用方必须声明至少应有几条。
  const minRules = Number(min ?? 0)
  if (entries.length < minRules) {
    console.error(`[guard-self] FATAL ${label}：规则被删到只剩 ${entries.length} 条（要求至少 ${minRules} 条）`)
    console.error('  说明：删掉规则声明等于放弃检查，不许静默通过。')
    process.exit(3)
  }
  if (entries.length === 0) {
    // 零条规则 = 什么都没守，按「未校验」处理，绝不当作通过
    console.error(`[guard-self] FATAL ${label}：没有声明任何必须存在的规则（zero rules）`)
    process.exit(2)
  }

  const broken = []
  for (const [name, re] of entries) {
    if (!(re instanceof RegExp)) { broken.push(`${name}（规则不是 RegExp）`); continue }
    if (!re.test(src)) broken.push(name)
  }

  if (broken.length) {
    console.error(`[guard-self] FATAL ${label}：${broken.length}/${entries.length} 条关键规则已不在断言文件里`)
    for (const b of broken) console.error(`  MISSING  ${b}`)
    console.error('  说明：断言被删或改弱了。改动检查器要显式改这里的规则，不许静默变绿。')
    process.exit(3)
  }

  console.log(`[guard-self] ${label}：${entries.length} 条关键规则在位`)
}

/** 从调用栈里找第一个不是本文件的 .mjs */
function findCaller() {
  const stack = new Error().stack ?? ''
  const here = basename(fileURLToPath(import.meta.url))
  for (const line of stack.split('\n')) {
    const m = line.match(/([^/\\()]+\.[mc]?js):\d+:\d+/)
    if (m && m[1] !== here) return m[1]
  }
  return undefined
}
