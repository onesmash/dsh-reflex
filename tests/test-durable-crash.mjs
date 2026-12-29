// 崩溃窗口：facts 游标推进后、target 执行中进程被杀，重启必须还能重试那一批。
import { writeFileSync, mkdtempSync, mkdirSync, readFileSync, existsSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'

const REPO = new URL('..', import.meta.url).pathname
const { apply } = await import(`${REPO}index.js`)

const noop = () => {}
const sh = (p, body) => { writeFileSync(p, body, 'utf8'); chmodSync(p, 0o755) }
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return {} } }

const home = mkdtempSync(join(tmpdir(), 'reflex-durable-crash-'))
mkdirSync(join(home, 'collectors'), { recursive: true })
mkdirSync(join(home, 'targets'), { recursive: true })
mkdirSync(join(home, 'facts', 'feed'), { recursive: true })
writeFileSync(join(home, 'state.json'), JSON.stringify({ bots: { b: { name: 'Chief', sessionId: 's' } } }), 'utf8')
writeFileSync(join(home, 'facts', 'feed', '2026-01-01.jsonl'), JSON.stringify({
  id: 'fact-crash', ts: Date.now(), source: 'feed', metric: 'm', raw: { id: 'c1' },
}) + '\n')

const targetBody = [
  '#!/bin/bash',
  'cat > "$REFLEX_HOME/crash-input.log"',
  'if [ ! -f "$REFLEX_HOME/crashed" ]; then',
  '  touch "$REFLEX_HOME/crashed"',
  '  kill -9 "$PPID"',
  '  exit 0',
  'fi',
  'python3 - "$REFLEX_HOME/crash-input.log" <<\'PY\'',
  'import json, sys',
  'rows = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]',
  'ids = [(r.get("raw") or {}).get("id") for r in rows]',
  'print(json.dumps({"wake": True, "reason": "retry", "fingerprint": {"ids": ids}, "items": [{"id": i, "title": "t", "body": "b"} for i in ids]}))',
  'PY',
  '',
].join('\n')
sh(join(home, 'targets', 'crash.sh'), targetBody)
writeFileSync(join(home, 'targets', 'crash.env.json'), JSON.stringify({ sources: ['feed'], minIntervalMs: 0, evalIntervalMs: 1 }), 'utf8')

const runner = join(home, 'runner.mjs')
writeFileSync(runner, [
  `import { apply } from ${JSON.stringify(join(REPO, 'index.js'))}`,
  `const home = ${JSON.stringify(home)}`,
  'const noop = () => {}',
  'const ctx = {',
  '  logger: { info: noop, warn: noop, error: noop, debug: noop },',
  '  on: noop, effect: noop, get: () => undefined,',
  '  tools: { register: noop }, systemPrompt: { section: noop }, schedule: { register: noop },',
  '  workspaceRegistry: {}, sessionController: {}, sessionTitle: {},',
  '  inject: (_d, cb) => cb({ sessionController: { resolveAgent: async () => ({ agent: { followup: noop } }) }, effect: noop }),',
  '}',
  `const api = apply(ctx, { statePath: ${JSON.stringify(join(home, 'state.json'))}, l0: { homeDir: home, sources: [], intervalMs: 60000 }, l1: { targets: ['crash'], targetBot: 'Chief', intervalMs: 60000 } })`,
  'await api.decideOnce()',
  'process.exit(0)',
  '',
].join('\n'), 'utf8')

const child = spawn(process.execPath, [runner], { cwd: REPO, stdio: 'ignore' })
const exit = await new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })))

let pass = 0, total = 0
const ok = (label, cond, extra = '') => {
  total++
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${label}${cond || !extra ? '' : '  -> ' + extra}`)
  if (cond) pass++
}
ok('模拟崩溃：子进程被 target 杀掉', exit.signal === 'SIGKILL' || exit.code !== 0, JSON.stringify(exit))
const ff = readJson(join(home, 'failed-facts.json'))
ok('崩溃前已把 facts 持久化进重试缓冲', ff.crash?.facts?.[0]?.id === 'fact-crash', JSON.stringify(ff).slice(0, 240))
const cur = readJson(join(home, 'cursor.json'))
ok('游标已推进（崩溃窗口成立）', cur.feed?.line === 1, JSON.stringify(cur))
ok('target 确实开始执行了', existsSync(join(home, 'crash-input.log')) && readFileSync(join(home, 'crash-input.log'), 'utf8').includes('"id":"fact-crash"'))

// 第二次启动：同一 home，target 这次成功输出 → 应从持久化缓冲重试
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
  l1: { targets: ['crash'], targetBot: 'Chief', intervalMs: 60000 },
})
await api.decideOnce()
ok('重启后从缓冲重试并成功投递', delivered.length === 1, `delivered=${delivered.length}`)
ok('成功投递后清空缓冲', !readJson(join(home, 'failed-facts.json')).crash, JSON.stringify(readJson(join(home, 'failed-facts.json'))))

console.log(`结果: ${pass}/${total}`)
process.exit(pass === total ? 0 : 1)
