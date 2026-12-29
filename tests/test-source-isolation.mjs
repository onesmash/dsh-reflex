// 目标脚本只能看到自己声明的来源。
//
// 背景（2026-12-28 审查）：插件 collect 只判断“本批是否包含声明来源”，
// 随后把整批 facts 都喂给脚本；live-asr 评分台账里已经出现 screen-ocr 的 ID。
// 锁住：带 sources 的 target 收到且只收到自己声明来源的 facts；未声明 sources 的保持全量。
import { writeFileSync, mkdtempSync, mkdirSync, readFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const { apply } = await import('../index.js')

const noop = () => {}
const sh = (p, body) => { writeFileSync(p, body, 'utf8'); chmodSync(p, 0o755) }
const readLines = (p) => { try { return readFileSync(p, 'utf8').trim().split('\n').filter(Boolean) } catch { return [] } }

const home = mkdtempSync(join(tmpdir(), 'reflex-source-isolation-'))
mkdirSync(join(home, 'collectors'), { recursive: true })
mkdirSync(join(home, 'targets'), { recursive: true })
writeFileSync(join(home, 'state.json'), JSON.stringify({ bots: { b: { name: 'Chief', sessionId: 's' } } }), 'utf8')

sh(join(home, 'collectors', 'alpha.sh'), '#!/bin/bash\necho \'{"metric":"alpha-m","raw":{"text":"AAA"}}\'\n')
sh(join(home, 'collectors', 'beta.sh'), '#!/bin/bash\necho \'{"metric":"beta-m","raw":{"text":"BBB"}}\'\n')

const targetBody = [
  '#!/bin/bash',
  'cat >> "$REFLEX_HOME/seen-input.log"',
  'echo \'{"wake":false}\'',
  '',
].join('\n')
sh(join(home, 'targets', 'alpha-t.sh'), targetBody)
sh(join(home, 'targets', 'all-t.sh'), targetBody)
writeFileSync(join(home, 'targets', 'alpha-t.env.json'), JSON.stringify({ sources: ['alpha'], minIntervalMs: 0, evalIntervalMs: 1 }), 'utf8')
writeFileSync(join(home, 'targets', 'all-t.env.json'), JSON.stringify({ minIntervalMs: 0, evalIntervalMs: 1 }), 'utf8')

const ctx = {
  logger: { info: noop, warn: noop, error: noop, debug: noop },
  on: noop, effect: noop, get: () => undefined,
  tools: { register: noop }, systemPrompt: { section: noop }, schedule: { register: noop },
  workspaceRegistry: {}, sessionController: {}, sessionTitle: {},
  inject: (_d, cb) => cb({ sessionController: { resolveAgent: async () => ({ agent: { followup: noop } }) }, effect: noop }),
}

const api = apply(ctx, {
  statePath: join(home, 'state.json'),
  l0: { homeDir: home, sources: [], intervalMs: 60000 },
  l1: { targets: ['alpha-t', 'all-t'], targetBot: 'Chief', intervalMs: 60000 },
})

await api.collectOnce()
await api.decideOnce()

const rows = readLines(join(home, 'seen-input.log')).map(l => JSON.parse(l))
const alphaRows = rows.filter(r => r.source === 'alpha')
const betaRows = rows.filter(r => r.source === 'beta')

console.log(`alpha target 收到 alpha=${alphaRows.length} beta=${betaRows.filter(() => false).length}`)
console.log(`all target 收到 alpha=${alphaRows.length} beta=${betaRows.length}`)

// 两个 target 都把输入追加到同一日志：alpha-t 应只写 alpha 一条；all-t 写 alpha+beta 两条。
// 因此日志里 beta 恰好出现 1 次（全部来自 all-t，alpha-t 不许带 beta）。
let pass = 0, total = 0
const ok = (label, cond, extra = '') => {
  total++
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${label}${cond || !extra ? '' : '  -> ' + extra}`)
  if (cond) pass++
}
ok('alpha target 只看到自己的来源（日志中 beta 仅来自 all-t，且 total=3）', rows.length === 3 && betaRows.length === 1, `rows=${rows.length} beta=${betaRows.length}`)

// 更直接：单独再用只有 alpha-t 的实例重跑，断言日志里完全没有 beta。
const home2 = mkdtempSync(join(tmpdir(), 'reflex-source-isolation-2-'))
mkdirSync(join(home2, 'collectors'), { recursive: true })
mkdirSync(join(home2, 'targets'), { recursive: true })
writeFileSync(join(home2, 'state.json'), JSON.stringify({ bots: { b: { name: 'Chief', sessionId: 's' } } }), 'utf8')
sh(join(home2, 'collectors', 'alpha.sh'), '#!/bin/bash\necho \'{"metric":"alpha-m","raw":{"text":"AAA"}}\'\n')
sh(join(home2, 'collectors', 'beta.sh'), '#!/bin/bash\necho \'{"metric":"beta-m","raw":{"text":"BBB"}}\'\n')
sh(join(home2, 'targets', 'alpha-t.sh'), targetBody)
writeFileSync(join(home2, 'targets', 'alpha-t.env.json'), JSON.stringify({ sources: ['alpha'], minIntervalMs: 0, evalIntervalMs: 1 }), 'utf8')
const api2 = apply(ctx, {
  statePath: join(home2, 'state.json'),
  l0: { homeDir: home2, sources: [], intervalMs: 60000 },
  l1: { targets: ['alpha-t'], targetBot: 'Chief', intervalMs: 60000 },
})
await api2.collectOnce()
await api2.decideOnce()
const rows2 = readLines(join(home2, 'seen-input.log')).map(l => JSON.parse(l))
ok('只配置 alpha-t 时输入只有 alpha', rows2.length === 1 && rows2[0].source === 'alpha', `rows=${JSON.stringify(rows2.map(r => r.source))}`)

console.log(`结果: ${pass}/${total}`)
process.exit(pass === total ? 0 : 1)
