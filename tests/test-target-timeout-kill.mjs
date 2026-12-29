// target 超时后必须杀掉整个进程组，并在超时预算内返回（不能被子进程继承的管道拖住）。
import { writeFileSync, mkdtempSync, mkdirSync, readFileSync, existsSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const { apply } = await import('../index.js')

const noop = () => {}
const sh = (p, body) => { writeFileSync(p, body, 'utf8'); chmodSync(p, 0o755) }

const home = mkdtempSync(join(tmpdir(), 'reflex-timeout-kill-'))
mkdirSync(join(home, 'collectors'), { recursive: true })
mkdirSync(join(home, 'targets'), { recursive: true })
mkdirSync(join(home, 'facts', 'feed'), { recursive: true })
writeFileSync(join(home, 'state.json'), JSON.stringify({ bots: { b: { name: 'Chief', sessionId: 's' } } }), 'utf8')
writeFileSync(join(home, 'facts', 'feed', '2026-01-01.jsonl'), JSON.stringify({ ts: Date.now(), source: 'feed', metric: 'm', raw: { id: 'h1' } }) + '\n')

sh(join(home, 'targets', 'hang.sh'), [
  '#!/bin/bash',
  'sleep 5 &',
  'echo $! > "$REFLEX_HOME/child.pid"',
  'sleep 5',
  '',
].join('\n'))
writeFileSync(join(home, 'targets', 'hang.env.json'), JSON.stringify({
  sources: ['feed'], minIntervalMs: 0, timeoutMs: 300,
}), 'utf8')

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
  l1: { targets: ['hang'], targetBot: 'Chief', intervalMs: 60000 },
})

const t0 = Date.now()
await api.decideOnce()
const elapsed = Date.now() - t0
await new Promise(r => setTimeout(r, 300))
const pidPath = join(home, 'child.pid')
let alive = false
try {
  const pid = Number(readFileSync(pidPath, 'utf8').trim())
  if (pid > 0) {
    try { process.kill(pid, 0); alive = true } catch { alive = false }
  }
} catch {}

let pass = 0, total = 0
const ok = (label, cond, extra = '') => {
  total++
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${label}${cond || !extra ? '' : '  -> ' + extra}`)
  if (cond) pass++
}
ok('target 超时后在预算内返回', elapsed < 2500, `elapsed=${elapsed}ms`)
ok('超时后子进程组已被杀', !alive, `child alive=${alive}`)

console.log(`结果: ${pass}/${total}`)
process.exit(pass === total ? 0 : 1)
