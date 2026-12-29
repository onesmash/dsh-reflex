// P0：pending-wakes 合并必须按 dedupe_id 优先，不能因共享 id 丢掉另一道题。
import { writeFileSync, mkdtempSync, mkdirSync, readFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const { apply } = await import('../index.js')
const noop = () => {}
const sh = (p, body) => { writeFileSync(p, body, 'utf8'); chmodSync(p, 0o755) }
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return {} } }

const home = mkdtempSync(join(tmpdir(), 'reflex-pending-dedupe-id-'))
mkdirSync(join(home, 'collectors'), { recursive: true })
mkdirSync(join(home, 'targets'), { recursive: true })
mkdirSync(join(home, 'facts', 'feed'), { recursive: true })
writeFileSync(join(home, 'state.json'), JSON.stringify({ bots: { b: { name: 'Chief', sessionId: 's' } } }), 'utf8')

// target 把输入 fact.raw 转成 item（保留 dedupe_id）
sh(join(home, 'targets', 'q-t.sh'), [
  '#!/bin/bash',
  'python3 -c \'import sys,json; rows=[json.loads(l) for l in sys.stdin if l.strip()]; items=[{"id":r["raw"]["id"],"dedupe_id":r["raw"]["dedupe_id"],"title":"t","body":r["raw"]["body"]} for r in rows if r.get("raw",{}).get("id")]; print(json.dumps({"wake":True,"reason":"hit","fingerprint":{"ids":[i["dedupe_id"] for i in items]},"items":items}))\'',
  '',
].join('\n'))
writeFileSync(join(home, 'targets', 'q-t.env.json'), JSON.stringify({
  sources: ['feed'], minIntervalMs: 60000, exactDedupe: false, evalIntervalMs: 1,
}), 'utf8')

// pending 里已有 A；上一轮刚唤醒过 → 本轮仍处于冷却期
const now = Date.now()
writeFileSync(join(home, 'pending-wakes.json'), JSON.stringify({
  'q-t': {
    kind: 'script-target', reason: 'old', header: null, fingerprint: null,
    items: [{ id: 'screen:same', dedupe_id: 'screen:same:content-A', title: 'A', body: 'A' }],
    notices: [], scanned: 1, rounds: 1, carried: 0,
  },
}), 'utf8')
writeFileSync(join(home, 'last-wake.json'), JSON.stringify({ 'q-t': { fp: { ids: ['screen:same:content-A'] }, at: now, reason: 'old' } }), 'utf8')
writeFileSync(join(home, 'facts', 'feed', '2026-01-01.jsonl'), JSON.stringify({
  id: 'fact-b', ts: now, source: 'feed', metric: 'm',
  raw: { id: 'screen:same', dedupe_id: 'screen:same:content-B', body: 'B' },
}) + '\n')

const delivered = []
const workingSc = { resolveAgent: async () => ({ agent: { followup: (m) => delivered.push(m) } }) }
const ctx = {
  logger: { info: noop, warn: noop, error: noop, debug: noop },
  on: noop, effect: noop, get: () => undefined,
  tools: { register: noop }, systemPrompt: { section: noop }, schedule: { register: noop },
  workspaceRegistry: {}, sessionController: {}, sessionTitle: {},
  inject: (_d, cb) => cb({ sessionController: workingSc, effect: noop }),
}
const api = apply(ctx, {
  statePath: join(home, 'state.json'),
  l0: { homeDir: home, sources: [], intervalMs: 60000 },
  l1: { targets: ['q-t'], targetBot: 'Chief', intervalMs: 60000 },
})
await api.collectOnce()
await api.decideOnce()

const pending = readJson(join(home, 'pending-wakes.json'))['q-t']
const ids = (pending?.items ?? []).map(x => x.dedupe_id).sort()
let pass = 0, total = 0
const ok = (label, cond, extra = '') => {
  total++
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${label}${cond || !extra ? '' : '  -> ' + extra}`)
  if (cond) pass++
}
ok('pending 合并保留两个不同 contentKey 的同 id 题',
  ids.length === 2 && ids.includes('screen:same:content-A') && ids.includes('screen:same:content-B'), JSON.stringify(ids))
ok('未错误投递', delivered.length === 0, `delivered=${delivered.length}`)
console.log(`结果: ${pass}/${total}`)
process.exit(pass === total ? 0 : 1)
