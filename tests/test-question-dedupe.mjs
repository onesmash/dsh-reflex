// P2：plugin 成功投递后记住题面，短期相似去重；shadow 只记录不压制。
import { writeFileSync, mkdtempSync, mkdirSync, readFileSync, existsSync, appendFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const { apply } = await import('../index.js')
const noop = () => {}
const sh = (p, body) => { writeFileSync(p, body, 'utf8'); chmodSync(p, 0o755) }
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return {} } }

function makeHome(tag, mode) {
  const home = mkdtempSync(join(tmpdir(), `reflex-qdedupe-${tag}-`))
  mkdirSync(join(home, 'collectors'), { recursive: true })
  mkdirSync(join(home, 'targets'), { recursive: true })
  mkdirSync(join(home, 'facts', 'feed'), { recursive: true })
  writeFileSync(join(home, 'state.json'), JSON.stringify({ bots: { b: { name: 'Chief', sessionId: 's' } } }), 'utf8')
  sh(join(home, 'targets', 'q-t.sh'), [
    '#!/bin/bash',
    'python3 -c \'import sys,json; rows=[json.loads(l) for l in sys.stdin if l.strip()]; items=[]; [items.append({"id":r["raw"]["id"],"dedupe_id":r["raw"]["dedupe_id"],"title":"t","body":r["raw"]["body"],"qlines":r["raw"]["qlines"],"qkey":r["raw"].get("qkey","")}) for r in rows if r.get("raw",{}).get("id")]; print(json.dumps({"wake":True,"reason":"hit","fingerprint":{"ids":[i["dedupe_id"] for i in items]},"items":items}))\'',
    '',
  ].join('\n'))
  writeFileSync(join(home, 'targets', 'q-t.env.json'), JSON.stringify({
    sources: ['feed'], minIntervalMs: 0, exactDedupe: true, questionDedupe: mode, evalIntervalMs: 1,
  }), 'utf8')
  return home
}

const delivered = []
const workingSc = { resolveAgent: async () => ({ agent: { followup: (m) => delivered.push(m) } }) }
const mkCtx = () => ({
  logger: { info: noop, warn: noop, error: noop, debug: noop },
  on: noop, effect: noop, get: () => undefined,
  tools: { register: noop }, systemPrompt: { section: noop }, schedule: { register: noop },
  workspaceRegistry: {}, sessionController: {}, sessionTitle: {},
  inject: (_d, cb) => cb({ sessionController: workingSc, effect: noop }),
})
const apiFor = (home) => apply(mkCtx(), {
  statePath: join(home, 'state.json'),
  l0: { homeDir: home, sources: [], intervalMs: 60000 },
  l1: { targets: ['q-t'], targetBot: 'Chief', intervalMs: 60000 },
})
const emit = (home, n, id, dedupeId, qlines, qkey) => {
  appendFileSync(join(home, 'facts', 'feed', '2026-01-01.jsonl'), JSON.stringify({
    id: `fact-${n}`, ts: Date.now(), source: 'feed', metric: 'm',
    raw: { id, dedupe_id: dedupeId, body: 'b', qlines, qkey },
  }) + '\n')
}

let pass = 0, total = 0
const ok = (label, cond, extra = '') => {
  total++
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${label}${cond || !extra ? '' : '  -> ' + extra}`)
  if (cond) pass++
}

// on：同题不同屏 id/contentKey 只唤醒一次，不同题继续唤醒
const home = makeHome('on', 'on')
const api = apiFor(home)
const Q1 = ['题面行一', '题面行二', '题面行三']
emit(home, 1, 'screen:a', 'screen:a:key1', Q1, 'k1')
await api.decideOnce()
ok('on：第一次同题唤醒', delivered.length === 1, `delivered=${delivered.length}`)
emit(home, 2, 'screen:b', 'screen:b:key2', Q1, 'k1')
await api.decideOnce()
ok('on：同题第二次被题目级去重压制', delivered.length === 1, `delivered=${delivered.length}`)
const lw = readJson(join(home, 'last-wake.json'))['q-t']
ok('成功投递后写入 recentQuestions', Array.isArray(lw.recentQuestions) && lw.recentQuestions.length === 1 && lw.recentQuestions[0].qkey === 'k1', JSON.stringify(lw.recentQuestions))
emit(home, 3, 'screen:c', 'screen:c:key3', ['另一个题目一', '另一个题目二'], 'k2')
await api.decideOnce()
ok('on：不同题正常唤醒', delivered.length === 2, `delivered=${delivered.length}`)
ok('question-dedupe ledger 记录 suppressed', existsSync(join(home, 'shadow', 'question-dedupe.jsonl')) && readFileSync(join(home, 'shadow', 'question-dedupe.jsonl'), 'utf8').includes('"action":"suppressed"'))

// shadow：同样场景不压制，但记录 wouldSuppress
const deliveredShadow = []
const shadowSc = { resolveAgent: async () => ({ agent: { followup: (m) => deliveredShadow.push(m) } }) }
const ctxShadow = { ...mkCtx(), inject: (_d, cb) => cb({ sessionController: shadowSc, effect: noop }) }
const homeS = makeHome('shadow', 'shadow')
const apiS = apply(ctxShadow, {
  statePath: join(homeS, 'state.json'),
  l0: { homeDir: homeS, sources: [], intervalMs: 60000 },
  l1: { targets: ['q-t'], targetBot: 'Chief', intervalMs: 60000 },
})
emit(homeS, 1, 'screen:s1', 'screen:s1:key1', Q1, 'k1')
await apiS.decideOnce()
emit(homeS, 2, 'screen:s2', 'screen:s2:key2', Q1, 'k1')
await apiS.decideOnce()
const sLog = existsSync(join(homeS, 'shadow', 'question-dedupe.jsonl')) ? readFileSync(join(homeS, 'shadow', 'question-dedupe.jsonl'), 'utf8') : ''
ok('shadow：不压制（仍投递 2 次）', deliveredShadow.length === 2, `delivered=${deliveredShadow.length}`)
ok('shadow：记录 wouldSuppress', sLog.includes('"action":"wouldSuppress"') && sLog.includes('"jaccard"'), sLog.slice(0, 200))

console.log(`结果: ${pass}/${total}`)
process.exit(pass === total ? 0 : 1)
