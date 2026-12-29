// 失败重试缓冲：target 异常/超时不再吞掉那一批 facts；成功判定后清除。
import { writeFileSync, mkdtempSync, mkdirSync, readFileSync, existsSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const { apply } = await import('../index.js')

const noop = () => {}
const sh = (p, body) => { writeFileSync(p, body, 'utf8'); chmodSync(p, 0o755) }
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return {} } }

const home = mkdtempSync(join(tmpdir(), 'reflex-failed-facts-'))
mkdirSync(join(home, 'collectors'), { recursive: true })
mkdirSync(join(home, 'targets'), { recursive: true })
mkdirSync(join(home, 'facts', 'feed'), { recursive: true })
writeFileSync(join(home, 'state.json'), JSON.stringify({ bots: { b: { name: 'Chief', sessionId: 's' } } }), 'utf8')
writeFileSync(join(home, 'facts', 'feed', '2026-01-01.jsonl'), JSON.stringify({
  id: 'fact-1', ts: Date.now(), source: 'feed', metric: 'm', raw: { id: 'f1' },
}) + '\n')

// 第一次失败（不产生 stdout），第二次成功。
sh(join(home, 'targets', 'flaky.sh'), [
  '#!/bin/bash',
  'if [ ! -f "$REFLEX_HOME/flaky.ok" ]; then touch "$REFLEX_HOME/flaky.ok"; exit 1; fi',
  'python3 -c \'import sys,json; rows=[json.loads(l) for l in sys.stdin if l.strip()]; ids=[r.get("raw",{}).get("id") for r in rows]; print(json.dumps({"wake":True,"reason":"hit","fingerprint":{"ids":ids},"items":[{"id":i,"title":"t","body":"b"} for i in ids]}))\'',
  '',
].join('\n'))
writeFileSync(join(home, 'targets', 'flaky.env.json'), JSON.stringify({
  sources: ['feed'], minIntervalMs: 0, evalIntervalMs: 1,
}), 'utf8')

const delivered = []
const workingSc = { resolveAgent: async () => ({ agent: { followup: (m) => delivered.push(m) } }) }
const ctx = {
  logger: { info: noop, warn: noop, error: noop, debug: noop },
  on: noop, effect: noop, get: () => undefined,
  tools: { register: noop }, systemPrompt: { section: noop }, schedule: { register: noop },
  workspaceRegistry: {}, sessionController: {}, sessionTitle: {},
  inject: (_deps, cb) => cb({ sessionController: workingSc, effect: noop }),
}
const api = apply(ctx, {
  statePath: join(home, 'state.json'),
  l0: { homeDir: home, sources: [], intervalMs: 60000 },
  l1: { targets: ['flaky'], targetBot: 'Chief', intervalMs: 60000 },
})

let pass = 0, total = 0
const ok = (label, cond, extra = '') => {
  total++
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${label}${cond || !extra ? '' : '  -> ' + extra}`)
  if (cond) pass++
}

await api.decideOnce()
const failedPath = join(home, 'failed-facts.json')
const failed = readJson(failedPath)
ok('首次失败：未投递且 facts 进入失败缓冲', delivered.length === 0 && (failed.flaky?.facts?.length ?? 0) === 1, JSON.stringify(failed))

await api.decideOnce()
ok('第二次：从失败缓冲重试并成功投递', delivered.length === 1, `delivered=${delivered.length}`)
ok('成功后清除失败缓冲', !readJson(failedPath).flaky, JSON.stringify(readJson(failedPath)))

// 重启实例也能看到磁盘上的失败缓冲
const home2 = mkdtempSync(join(tmpdir(), 'reflex-failed-facts-restart-'))
mkdirSync(join(home2, 'collectors'), { recursive: true })
mkdirSync(join(home2, 'targets'), { recursive: true })
writeFileSync(join(home2, 'state.json'), JSON.stringify({ bots: { b: { name: 'Chief', sessionId: 's' } } }), 'utf8')
sh(join(home2, 'targets', 'flaky.sh'), '#!/bin/bash\ncat >/dev/null\necho \'{"wake":false}\'\n')
writeFileSync(join(home2, 'targets', 'flaky.env.json'), JSON.stringify({ sources: ['feed'], minIntervalMs: 0, evalIntervalMs: 1 }), 'utf8')
writeFileSync(join(home2, 'failed-facts.json'), JSON.stringify({
  flaky: { attempts: 1, at: Date.now(), facts: [{ id: 'fact-old', ts: Date.now(), source: 'feed', metric: 'm', raw: { id: 'old' } }] },
}), 'utf8')
// 观察 target 是否收到重试 facts：让它把它们写到文件
sh(join(home2, 'targets', 'flaky.sh'), '#!/bin/bash\ncat >> "$REFLEX_HOME/retry-input.log"\necho \'{"wake":false}\'\n')
const api2 = apply(ctx, {
  statePath: join(home2, 'state.json'),
  l0: { homeDir: home2, sources: [], intervalMs: 60000 },
  l1: { targets: ['flaky'], targetBot: 'Chief', intervalMs: 60000 },
})
await api2.decideOnce()
await api2.decideOnce()
const retryLog = existsSync(join(home2, 'retry-input.log')) ? readFileSync(join(home2, 'retry-input.log'), 'utf8') : ''
ok('重启后仍会读取磁盘失败缓冲并重试', retryLog.includes('"id":"fact-old"'), retryLog.slice(0, 200))
ok('重试成功（wake:false）后清空缓冲', !readJson(join(home2, 'failed-facts.json')).flaky, JSON.stringify(readJson(join(home2, 'failed-facts.json'))))

console.log(`结果: ${pass}/${total}`)
process.exit(pass === total ? 0 : 1)
