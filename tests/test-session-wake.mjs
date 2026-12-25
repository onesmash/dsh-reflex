// 测「投递到普通 DSH 会话」的消息形状。
//
// 普通 DSH 会话不是 ds-bot 的 relay：source 必须是标准 {kind:"user"}，
// 不能带 roomId / mentions / role:post。Bot 和群的旧结构由 test-group-wake
// 与 test-wake-mode 继续守着。
import { writeFileSync, mkdtempSync, mkdirSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const { apply } = await import('../index.js')

const fails = []
const check = (name, cond, detail = '') => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : `  <- ${detail}`))
  if (!cond) fails.push(name)
}
const noop = () => {}
const sh = (p, body) => { writeFileSync(p, body, 'utf8'); chmodSync(p, 0o755) }

const home = mkdtempSync(join(tmpdir(), 'reflex-session-wake-'))
mkdirSync(join(home, 'collectors'), { recursive: true })
mkdirSync(join(home, 'targets'), { recursive: true })
sh(join(home, 'collectors', 'p.sh'), '#!/bin/bash\necho \'{"metric":"m","raw":{"n":1}}\'\n')
writeFileSync(join(home, 'collectors', 'p.env.json'), JSON.stringify({ intervalMs: 60000 }), 'utf8')
sh(join(home, 'targets', 'p-t.sh'),
  '#!/bin/bash\ncat >/dev/null\necho \'{"wake":true,"reason":"命中","fingerprint":{"ids":["p1"]},"items":[{"id":"p1","title":"t","body":"b","ts":' + Date.now() + '}]}\'\n')
writeFileSync(join(home, 'targets', 'p-t.env.json'),
  JSON.stringify({
    sources: ['p'], minIntervalMs: 0,
    wakeTo: { kind: 'session', sessionId: 'session-user-1', title: '设计评审' },
  }), 'utf8')
writeFileSync(join(home, 'state.json'),
  JSON.stringify({ bots: { 'bot-chief': { name: 'Chief', sessionId: 'session-chief' } } }), 'utf8')

const sent = []
const resolved = []
const agent = {
  followup: (m) => { sent.push(m) },
  steer: (m) => { sent.push(m) },
}
const sc = {
  resolveAgent: async (id) => { resolved.push(id); return { agent } },
}
const ctx = {
  logger: { info: noop, warn: noop, error: noop, debug: noop },
  on: noop, effect: noop, get: () => undefined,
  tools: { register: noop }, systemPrompt: { section: noop }, schedule: { register: noop },
  workspaceRegistry: {}, sessionController: {}, sessionTitle: {},
  inject: (_d, cb) => cb({ sessionController: sc, effect: noop }),
}
const api = apply(ctx, {
  statePath: join(home, 'state.json'),
  l0: { homeDir: home, sources: ['p'], intervalMs: 60000 },
  l1: { targets: ['p-t'], targetBot: 'Chief', intervalMs: 60000 },
})

await api.collectOnce()
await api.decideOnce()

const m = sent[0]
check('普通 DSH 会话收到且只收到一条', sent.length === 1, `sent=${sent.length}`)
check('resolveAgent 用的是 sessionId', resolved.length === 1 && resolved[0] === 'session-user-1', JSON.stringify(resolved))
check('消息 role=user', m?.role === 'user', JSON.stringify(m?.role))
check('source 是标准 kind=user', JSON.stringify(m?.source) === JSON.stringify({ kind: 'user' }), JSON.stringify(m?.source))
check('source 不带 ds-bot 的 roomId/mentions/role:post',
  m?.source?.roomId === undefined && m?.source?.mentions === undefined && m?.source?.role === undefined,
  JSON.stringify(m?.source))
check('正文仍在', String(m?.content?.[0]?.text ?? '').length > 0, JSON.stringify(m?.content)?.slice(0, 200))

console.log()
if (fails.length) { console.log(`${fails.length} 项失败：${fails}`); process.exit(1) }
console.log('全部通过')
process.exit(0)
