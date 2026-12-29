// 脚本 target 返回的 notice 必须进入最终投递正文；有 items 时两者都在。
import { writeFileSync, mkdtempSync, mkdirSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const { apply } = await import('../index.js')

const noop = () => {}
const sh = (p, body) => { writeFileSync(p, body, 'utf8'); chmodSync(p, 0o755) }

function setup(tag, targetJson) {
  const home = mkdtempSync(join(tmpdir(), `reflex-notice-${tag}-`))
  mkdirSync(join(home, 'collectors'), { recursive: true })
  mkdirSync(join(home, 'targets'), { recursive: true })
  writeFileSync(join(home, 'state.json'), JSON.stringify({ bots: { b: { name: 'Chief', sessionId: 's' } } }), 'utf8')
  sh(join(home, 'collectors', 'one.sh'), '#!/bin/bash\necho \'{"metric":"m","raw":{"id":"n1"}}\'\n')
  sh(join(home, 'targets', 'note-t.sh'), `#!/bin/bash\ncat >/dev/null\necho '${JSON.stringify(targetJson).replace(/'/g, "'\\''")}'\n`)
  writeFileSync(join(home, 'targets', 'note-t.env.json'), JSON.stringify({ sources: ['one'], minIntervalMs: 0, evalIntervalMs: 1 }), 'utf8')
  return home
}

const delivered = []
const workingSc = { resolveAgent: async () => ({ agent: { followup: (m) => delivered.push(m) } }) }
const ctx = {
  logger: { info: noop, warn: noop, error: noop, debug: noop },
  on: noop, effect: noop, get: () => undefined,
  tools: { register: noop }, systemPrompt: { section: noop }, schedule: { register: noop },
  workspaceRegistry: {}, sessionController: {}, sessionTitle: {},
  inject: (_d, cb) => cb({ sessionController: workingSc, effect: noop }),
}
const run = async (home) => {
  const api = apply(ctx, {
    statePath: join(home, 'state.json'),
    l0: { homeDir: home, sources: ['one'], intervalMs: 60000 },
    l1: { targets: ['note-t'], targetBot: 'Chief', intervalMs: 60000 },
  })
  await api.collectOnce()
  await api.decideOnce()
}

let pass = 0, total = 0
const ok = (label, cond, extra = '') => {
  total++
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${label}${cond || !extra ? '' : '  -> ' + extra}`)
  if (cond) pass++
}
const textOf = (m) => JSON.stringify(m?.content ?? m ?? '')

// ① 只有 notice
let home = setup('only', { wake: true, fingerprint: { ids: ['n1'] }, items: [], notice: 'health check failed' })
await run(home)
ok('仅 notice 的投递正文包含告警', delivered.length === 1 && textOf(delivered[0]).includes('health check failed'), textOf(delivered[0]).slice(0, 200))

// ② items + notice
delivered.length = 0
home = setup('both', {
  wake: true, fingerprint: { ids: ['n2'] },
  items: [{ id: 'n2', title: '题目', body: '题目正文' }],
  notice: 'scorer failed 3 times',
})
await run(home)
ok('items + notice 两者都在正文', delivered.length === 1 && textOf(delivered[0]).includes('题目正文') && textOf(delivered[0]).includes('scorer failed 3 times'), textOf(delivered[0]).slice(0, 300))

console.log(`结果: ${pass}/${total}`)
process.exit(pass === total ? 0 : 1)
