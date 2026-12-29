// exactDedupe 的集成行为：A -> B -> A 不应重新唤醒；
// 历史已推 ID 必须保留（不是只剩当前批）。
import { writeFileSync, appendFileSync, mkdtempSync, mkdirSync, readFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const { apply } = await import('../index.js')

const noop = () => {}
const sh = (p, body) => { writeFileSync(p, body, 'utf8'); chmodSync(p, 0o755) }
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return {} } }

const home = mkdtempSync(join(tmpdir(), 'reflex-exact-dedupe-'))
mkdirSync(join(home, 'collectors'), { recursive: true })
mkdirSync(join(home, 'targets'), { recursive: true })
mkdirSync(join(home, 'facts', 'feed'), { recursive: true })
writeFileSync(join(home, 'state.json'), JSON.stringify({ bots: { b: { name: 'Chief', sessionId: 's' } } }), 'utf8')

sh(join(home, 'targets', 'dedup-t.sh'), [
  '#!/bin/bash',
  'python3 -c \'import sys,json; rows=[json.loads(l) for l in sys.stdin if l.strip()]; ids=[r.get("raw",{}).get("id") for r in rows if r.get("raw",{}).get("id")]; print(json.dumps({"wake":True,"reason":"hit","fingerprint":{"ids":ids},"items":[{"id":i,"title":"t","body":"b"} for i in ids]}, ensure_ascii=False))\'',
  '',
].join('\n'))
writeFileSync(join(home, 'targets', 'dedup-t.env.json'), JSON.stringify({
  sources: ['feed'], minIntervalMs: 0, exactDedupe: true, evalIntervalMs: 1,
}), 'utf8')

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
  l1: { targets: ['dedup-t'], targetBot: 'Chief', intervalMs: 60000 },
})

const factFile = join(home, 'facts', 'feed', '2026-01-01.jsonl')
const emit = (...ids) => {
  for (const id of ids) {
    appendFileSync(factFile, JSON.stringify({ ts: Date.now(), source: 'feed', metric: 'm', raw: { id } }) + '\n')
  }
}

let pass = 0, total = 0
const ok = (label, cond, extra = '') => {
  total++
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${label}${cond || !extra ? '' : '  -> ' + extra}`)
  if (cond) pass++
}

emit('A')
await api.decideOnce()
ok('A 首次唤醒', delivered.length === 1, `delivered=${delivered.length}`)

emit('B')
await api.decideOnce()
ok('B 首次唤醒', delivered.length === 2, `delivered=${delivered.length}`)

emit('A')
await api.decideOnce()
ok('A -> B -> A：A 不再唤醒', delivered.length === 2, `delivered=${delivered.length}`)

const state = readJson(join(home, 'last-wake.json'))['dedup-t']
ok('历史 pushed 保留 A 和 B', !!state?.pushed?.A && !!state?.pushed?.B, JSON.stringify(state?.pushed))

emit('A', 'C')
await api.decideOnce()
ok('[A,C] 含新 ID C -> 唤醒', delivered.length === 3, `delivered=${delivered.length}`)
const mixedText = JSON.stringify(delivered[2]?.content ?? '')
ok('[A,C] 已推 A 不再混在本次消息里', mixedText.includes('dedup-t:i:C') && !mixedText.includes('dedup-t:i:A'), mixedText.slice(0, 240))
const state2 = readJson(join(home, 'last-wake.json'))['dedup-t']
ok('历史 pushed 保留 A/B/C', !!state2?.pushed?.A && !!state2?.pushed?.B && !!state2?.pushed?.C, JSON.stringify(state2?.pushed))

emit('A', 'C', 'D')
await api.decideOnce()
ok('[A,C,D] 含新 ID D -> 唤醒', delivered.length === 4, `delivered=${delivered.length}`)
const mixedText2 = JSON.stringify(delivered[3]?.content ?? '')
ok('[A,C,D] 只送新 D', mixedText2.includes('dedup-t:i:D') && !mixedText2.includes('dedup-t:i:A') && !mixedText2.includes('dedup-t:i:C'), mixedText2.slice(0, 240))
emit('A', 'C', 'D')
await api.decideOnce()
ok('再次 [A,C,D] 全推过 -> 不唤醒', delivered.length === 4, `delivered=${delivered.length}`)

console.log(`结果: ${pass}/${total}`)
process.exit(pass === total ? 0 : 1)
