// rotate-artifacts.py：超大活跃文件轮转、facts 归档压缩、cursor 文件保护。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, utimesSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'

const SCRIPT = new URL('../defaults/tools/rotate-artifacts.py', import.meta.url).pathname
const home = mkdtempSync(join(tmpdir(), 'reflex-rotate-'))
const reflex = join(home, '.dsh', 'dsh-reflex')
mkdirSync(join(home, 'screen-capture'), { recursive: true })
mkdirSync(join(home, 'audio-capture', 'live'), { recursive: true })
mkdirSync(join(reflex, 'shadow'), { recursive: true })
mkdirSync(join(reflex, 'facts', 'feed'), { recursive: true })

const log = join(reflex, 'dsh-reflex.log')
writeFileSync(log, 'x'.repeat(500))
const ledger = join(reflex, 'shadow', 'live-asr-gate.jsonl')
writeFileSync(ledger, 'y'.repeat(500))
const oldFact = join(reflex, 'facts', 'feed', '2026-01-01.jsonl')
writeFileSync(oldFact, '{"a":1}\n')
const curFact = join(reflex, 'facts', 'feed', '2026-01-02.jsonl')
writeFileSync(curFact, '{"a":2}\n')
const old = new Date(Date.now() - 20 * 86400 * 1000)
utimesSync(oldFact, old, old)
utimesSync(curFact, old, old)
writeFileSync(join(reflex, 'cursor.json'), JSON.stringify({ feed: { file: '2026-01-02.jsonl', line: 1 } }))
writeFileSync(join(reflex, 'rotate-config.json'), JSON.stringify({
  files: [
    { path: log, maxBytes: 100, keep: 1 },
    { path: ledger, maxBytes: 100, keep: 1 },
  ],
  facts: { compressDays: 14, deleteDays: 365 },
  archives: { compressHours: 24, deleteDays: 30 },
}))

const run = () => spawnSync('python3', [SCRIPT], {
  env: { ...process.env, HOME: home, REFLEX_HOME: reflex }, encoding: 'utf8', timeout: 20000,
})
let r = run()
let pass = 0, total = 0
const ok = (label, cond, extra = '') => {
  total++
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${label}${cond || !extra ? '' : '  -> ' + extra}`)
  if (cond) pass++
}
ok('第一次运行成功', r.status === 0, r.stderr)
ok('大日志被轮转为归档并新建空活跃文件', existsSync(log) && statSync(log).size === 0 && readdirSync(reflex).some(f => f.startsWith('dsh-reflex.log.') && !f.endsWith('.gz')))
ok('大 ledger 被轮转', existsSync(ledger) && statSync(ledger).size === 0 && readdirSync(join(reflex, 'shadow')).some(f => f.startsWith('live-asr-gate.jsonl.')))
ok('旧 facts 被 gzip，原文件移除', !existsSync(oldFact) && existsSync(oldFact + '.gz'))
ok('cursor 指向的 facts 不被压缩', existsSync(curFact) && !existsSync(curFact + '.gz'))

// 归档超过 24h 后第二次运行应压缩
for (const f of readdirSync(reflex)) {
  if (f.startsWith('dsh-reflex.log.') && !f.endsWith('.gz')) {
    const p = join(reflex, f)
    utimesSync(p, old, old)
  }
}
r = run()
ok('旧归档超过 24h 被 gzip', r.status === 0 && readdirSync(reflex).some(f => f.startsWith('dsh-reflex.log.') && f.endsWith('.gz')))

console.log(`结果: ${pass}/${total}`)
process.exit(pass === total ? 0 : 1)
