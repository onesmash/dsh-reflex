// 同一源不能被两个并发 collectOnce 同时采集（否则读同一 offset、重复 facts）。
import { writeFileSync, mkdtempSync, mkdirSync, readFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const { apply } = await import('../index.js')

const noop = () => {}
const sh = (p, body) => { writeFileSync(p, body, 'utf8'); chmodSync(p, 0o755) }
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

const home = mkdtempSync(join(tmpdir(), 'reflex-inflight-'))
mkdirSync(join(home, 'collectors'), { recursive: true })
mkdirSync(join(home, 'targets'), { recursive: true })
writeFileSync(join(home, 'state.json'), JSON.stringify({ bots: { b: { name: 'Chief', sessionId: 's' } } }), 'utf8')

sh(join(home, 'collectors', 'slow.sh'), [
  '#!/bin/bash',
  'n=$(( $(cat "$REFLEX_HOME/count" 2>/dev/null || echo 0) + 1 ))',
  'echo "$n" > "$REFLEX_HOME/count"',
  'sleep 0.6',
  'echo "{\\"metric\\":\\"slow\\",\\"raw\\":{\\"n\\":$n}}"',
  '',
].join('\n'))
writeFileSync(join(home, 'collectors', 'slow.env.json'), JSON.stringify({ intervalMs: 60000 }), 'utf8')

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
  l1: { targets: [], targetBot: 'Chief', intervalMs: 60000 },
})

const p1 = api.collectOnce()
await sleep(80)
const p2 = api.collectOnce()
await Promise.all([p1, p2])
const count1 = Number(readFileSync(join(home, 'count'), 'utf8').trim())

let pass = 0, total = 0
const ok = (label, cond, extra = '') => {
  total++
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${label}${cond || !extra ? '' : '  -> ' + extra}`)
  if (cond) pass++
}
ok('并发调用同一源只执行一次', count1 === 1, `count=${count1}`)

await api.collectOnce()
const count2 = Number(readFileSync(join(home, 'count'), 'utf8').trim())
ok('前一次结束后可以再次采集', count2 === 2, `count=${count2}`)

console.log(`结果: ${pass}/${total}`)
process.exit(pass === total ? 0 : 1)
