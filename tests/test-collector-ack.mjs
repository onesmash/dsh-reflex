// 插件只在 collector 成功且 facts 全部 append 后写 ack；失败不写。
import { writeFileSync, mkdtempSync, mkdirSync, existsSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const { apply } = await import('../index.js')

const noop = () => {}
const sh = (p, body) => { writeFileSync(p, body, 'utf8'); chmodSync(p, 0o755) }

const home = mkdtempSync(join(tmpdir(), 'reflex-collector-ack-'))
mkdirSync(join(home, 'collectors'), { recursive: true })
mkdirSync(join(home, 'targets'), { recursive: true })
writeFileSync(join(home, 'state.json'), JSON.stringify({ bots: { b: { name: 'Chief', sessionId: 's' } } }), 'utf8')

sh(join(home, 'collectors', 'good.sh'), '#!/bin/bash\necho \'{"metric":"m","raw":{"n":1}}\'\n')
sh(join(home, 'collectors', 'bad.sh'), '#!/bin/bash\necho \'{"metric":"m","raw":{"n":1}}\'\nexit 3\n')
// 记录插件注入的 ack 路径，确认协议字段真的传给了脚本
sh(join(home, 'collectors', 'envcheck.sh'), '#!/bin/bash\nprintf "%s|%s\\n" "$REFLEX_SOURCE_NAME" "$REFLEX_ACK_FILE" > "$REFLEX_HOME/envcheck.log"\necho \'{"metric":"m","raw":{"n":1}}\'\n')

const ctx = {
  logger: { info: noop, warn: noop, error: noop, debug: noop },
  on: noop, effect: noop, get: () => undefined,
  tools: { register: noop }, systemPrompt: { section: noop }, schedule: { register: noop },
  workspaceRegistry: {}, sessionController: {}, sessionTitle: {},
  inject: (_deps, cb) => cb({ sessionController: { resolveAgent: async () => ({ agent: { followup: noop } }) }, effect: noop }),
}
const api = apply(ctx, {
  statePath: join(home, 'state.json'),
  l0: { homeDir: home, sources: [], intervalMs: 60000 },
  l1: { targets: [], targetBot: 'Chief', intervalMs: 60000 },
})

let pass = 0, total = 0
const ok = (label, cond, extra = '') => {
  total++
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${label}${cond || !extra ? '' : '  -> ' + extra}`)
  if (cond) pass++
}

await api.collectOnce()
const goodAck = join(home, '.collector-acks', 'good')
ok('成功 collector 写 ack', existsSync(goodAck))
ok('坏 collector 不写 ack', !existsSync(join(home, '.collector-acks', 'bad')))

const envLog = join(home, 'envcheck.log')
const line = existsSync(envLog) ? (await import('node:fs')).readFileSync(envLog, 'utf8').trim() : ''
ok('collector 收到 SOURCE_NAME 与 ACK_FILE 环境变量', line.startsWith('envcheck|') && line.includes('.collector-acks'), line)

console.log(`结果: ${pass}/${total}`)
process.exit(pass === total ? 0 : 1)
