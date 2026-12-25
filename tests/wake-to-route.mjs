// 重新设置投递目标：从面板请求走到真正的落盘（不启动 DSH）。
//
// 这条链要守的四件事：
//   ① 选中的群必须现在就存在 —— 否则 resolveWakeTarget 拿不到 session，
//      wakeL2 会退回默认私聊，等于让告警【悄悄改道】却不报错
//   ② 只动 wakeTo 一个键；displayName / interruptAlways / sources 一个字都不许丢
//   ③ wakeTo=null 是「跟随默认」，要把键【删掉】而不是留一个 null
//   ④ 没有对应 target 的源不许设 —— 设了也没有任何东西会读它
//
// 退出码：0 全过 / 1 有断言失败 / 2 未判定
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { apply } = await import('../index.js')

const home = mkdtempSync(join(tmpdir(), 'reflex-waketo-'))
mkdirSync(join(home, 'collectors'), { recursive: true })
mkdirSync(join(home, 'targets'), { recursive: true })
writeFileSync(join(home, 'state.json'), JSON.stringify({
  bots: { b_chief: { name: 'Chief', sessionId: 's-chief' }, b_hold: { name: '持仓管家', sessionId: 's-hold' } },
  rooms: { roomA: { name: '美股持仓', members: ['b_chief', 'b_hold'] } },
}), 'utf8')

// DSH 会话清单的假数据：覆盖标题、空白、subagent、Bot/群去重和 50 条上限。
const sessionItems = [
  { sessionId: 's-user', updatedAt: 5000, blank: false, cwd: '/work/project-a', projections: { values: { title: '设计评审' } } },
  { sessionId: 's-recent', updatedAt: 6000, blank: false, cwd: '/work/project-b', projections: { values: { title: '最新会话' } } },
  { sessionId: 's-titleless', updatedAt: 4000, blank: false, cwd: '/work/project-c' },
  { sessionId: 's-sub', updatedAt: 9000, blank: false, origin: 'subagent', projections: { values: { title: '子代理' } } },
  { sessionId: 's-blank', updatedAt: 8000, blank: true, projections: { values: { title: '空白' } } },
  { sessionId: 's-chief', updatedAt: 7000, blank: false, projections: { values: { title: 'Chief 的会话' } } },
  { sessionId: 'roomA', updatedAt: 7001, blank: false, projections: { values: { title: '群的会话' } } },
  ...Array.from({ length: 55 }, (_, i) => ({
    sessionId: 's-extra-' + i, updatedAt: 1000 + i, blank: false,
    projections: { values: { title: '额外会话 ' + i } },
  })),
]

const noop = () => {}
const routes = []
const ctx = {
  logger: { info: noop, warn: noop, error: noop, debug: noop },
  on: noop,
  effect: (fn) => { try { fn() } catch {} },
  get: () => undefined,
  tools: { register: noop },
  systemPrompt: { section: noop },
  schedule: { register: noop },
  workspaceRegistry: {},
  sessionTitle: {},
  sessionController: {},
  inject: (deps, cb) => {
    const list = Array.isArray(deps) ? deps : [deps]
    if (list.includes('connection')) {
      cb({ connection: { fetch: { register: (def) => { routes.push(def); return () => {} } } }, effect: (fn) => { try { fn() } catch {} } })
      return
    }
    cb({ sessionController: { resolveAgent: async () => ({ agent: {} }), list: async () => ({ items: sessionItems }) }, effect: noop })
  },
}

apply(ctx, {
  statePath: join(home, 'state.json'),
  l0: { homeDir: home, sources: [], intervalMs: 3600000 },
  l1: { targets: [], targetBot: 'Chief', intervalMs: 3600000 },
})

const route = routes.find((r) => r.path === '/api/reflex')
if (!route) { console.error('未判定：/api/reflex 路由没注册上'); process.exit(2) }

const call = async (body) => {
  const res = await route.fetch({ json: async () => body })
  return { status: res.status, body: await res.json() }
}

// 两个源：demo 有 target；onlycollect 只有采集器。
writeFileSync(join(home, 'collectors', 'demo.sh'), '#!/bin/bash\nexit 0\n', { mode: 0o755 })
writeFileSync(join(home, 'targets', 'demo.sh'), '#!/bin/bash\nexit 0\n', { mode: 0o755 })
writeFileSync(join(home, 'targets', 'demo.env.json'), JSON.stringify({
  displayName: '原样保留', sources: ['demo'], minIntervalMs: 1800000, interruptAlways: true, env: { K: 'V' },
}, null, 2) + '\n', 'utf8')
writeFileSync(join(home, 'collectors', 'onlycollect.sh'), '#!/bin/bash\nexit 0\n', { mode: 0o755 })

const envPath = join(home, 'targets', 'demo.env.json')
const readEnv = () => JSON.parse(readFileSync(envPath, 'utf8'))
let pass = 0
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; return }
  console.error(`✖ ${name}${extra ? ' → ' + extra : ''}`); process.exitCode = 1
}

// ① 设成存在的群：落盘 + 其它键保留 + list 里读得到
{
  const r = await call({ op: 'setWakeTo', name: 'demo', wakeTo: { kind: 'group', name: '美股持仓' } })
  const env = readEnv()
  ok('设群：ok=true', r.status === 200 && r.body.ok === true, JSON.stringify(r.body).slice(0, 160))
  ok('设群：env.wakeTo 写对', env.wakeTo?.kind === 'group' && env.wakeTo?.name === '美股持仓', JSON.stringify(env))
  ok('设群：displayName 原样', env.displayName === '原样保留')
  ok('设群：interruptAlways 原样', env.interruptAlways === true)
  ok('设群：env.K 原样', env.env?.K === 'V')
  const row = (r.body.sources ?? []).find((s) => s.name === 'demo')
  ok('设群：list 回读该行 wakeTo', row?.wakeTo?.name === '美股持仓', JSON.stringify(row))
  ok('设群：destinations 带群与 Bot', (r.body.destinations?.groups ?? []).includes('美股持仓') && (r.body.destinations?.bots ?? []).includes('持仓管家'))
}

// ② 不存在的群：400 + 人话 + 文件不动
{
  const before = readFileSync(envPath, 'utf8')
  const r = await call({ op: 'setWakeTo', name: 'demo', wakeTo: { kind: 'group', name: '不存在的群' } })
  ok('坏群：400', r.status === 400, String(r.status))
  ok('坏群：消息点名', /没有这个群/.test(r.body.error ?? ''), r.body.error)
  ok('坏群：文件未改', readFileSync(envPath, 'utf8') === before)
}

// ③ 清空 = 跟随默认：键要删掉
{
  const r = await call({ op: 'setWakeTo', name: 'demo', wakeTo: null })
  const env = readEnv()
  ok('清空：ok=true', r.body.ok === true)
  ok('清空：wakeTo 键已删除', !('wakeTo' in env), JSON.stringify(env))
  ok('清空：其它键仍在', env.displayName === '原样保留' && env.interruptAlways === true && env.sources?.[0] === 'demo')
}

// ④ 没有 target 的源：拒绝
{
  const r = await call({ op: 'setWakeTo', name: 'onlycollect', wakeTo: { kind: 'bot', name: 'Chief' } })
  ok('无 target：400', r.status === 400, String(r.status))
  ok('无 target：消息点名', /没有这个 target/.test(r.body.error ?? ''), r.body.error)
}

// ⑤ 不存在的 Bot：拒绝（与坏群同理，避免悄悄退回私聊）
{
  const r = await call({ op: 'setWakeTo', name: 'demo', wakeTo: { kind: 'bot', name: '查无此Bot' } })
  ok('坏 Bot：400', r.status === 400)
  ok('坏 Bot：消息点名', /没有这个 Bot/.test(r.body.error ?? ''), r.body.error)
}

// ⑥ 群 + 叫醒名单（存成员 id）：落盘、回读、destinations 供得出成员表
{
  const r = await call({ op: 'setWakeTo', name: 'demo', wakeTo: { kind: 'group', name: '美股持仓', mentions: ['b_hold'] } })
  const env = readEnv()
  ok('叫醒：ok=true', r.status === 200 && r.body.ok === true, JSON.stringify(r.body).slice(0, 160))
  ok('叫醒：env.wakeTo 带 mentions', JSON.stringify(env.wakeTo?.mentions) === JSON.stringify(['b_hold']), JSON.stringify(env.wakeTo))
  ok('叫醒：display 带名字', /持仓管家/.test(r.body.display ?? ''), r.body.display)
  const row = (r.body.sources ?? []).find((x) => x.name === 'demo')
  ok('叫醒：list 回读 mentions', JSON.stringify(row?.wakeTo?.mentions) === JSON.stringify(['b_hold']), JSON.stringify(row?.wakeTo))
  const gm = r.body.destinations?.groupMembers?.['美股持仓'] ?? []
  ok('叫醒：destinations 带群成员表', gm.some((m) => m.id === 'b_hold' && m.name === '持仓管家'), JSON.stringify(gm))
  ok('叫醒：其它键仍原样', env.displayName === '原样保留' && env.interruptAlways === true)
}

// ⑦ 名单里有不在该群的人：400 + 人话 + 文件不动
{
  const before = readFileSync(envPath, 'utf8')
  const r = await call({ op: 'setWakeTo', name: 'demo', wakeTo: { kind: 'group', name: '美股持仓', mentions: ['b_nobody'] } })
  ok('坏成员：400', r.status === 400, String(r.status))
  ok('坏成员：消息点名', /不在「美股持仓」里/.test(r.body.error ?? ''), r.body.error)
  ok('坏成员：现有成员也列出来', /持仓管家|Chief/.test(r.body.error ?? ''), r.body.error)
  ok('坏成员：文件未改', readFileSync(envPath, 'utf8') === before)
}

// ⑧ 私聊目标带叫醒名单：拒绝（私聊没有「叫醒谁」）
{
  const r = await call({ op: 'setWakeTo', name: 'demo', wakeTo: { kind: 'bot', name: 'Chief', mentions: ['b_hold'] } })
  ok('私聊带名单：400', r.status === 400, String(r.status))
  ok('私聊带名单：说清原因', /群/.test(r.body.error ?? ''), r.body.error)
}

// ⑨ 退回群但不带名单：mentions 必须被删掉，不能留空数组
{
  const r = await call({ op: 'setWakeTo', name: 'demo', wakeTo: { kind: 'group', name: '美股持仓' } })
  const env = readEnv()
  ok('清名单：ok=true', r.body.ok === true)
  ok('清名单：mentions 键消失', !('mentions' in (env.wakeTo ?? {})), JSON.stringify(env.wakeTo))
}

// ⑩ DSH 会话：只列普通可见会话，能落盘，不存在的会拒绝
{
  const list = await call({ op: 'list' })
  const dest = list.body.destinations ?? {}
  const ids = (dest.sessions ?? []).map((s) => s.sessionId)
  ok('会话：destinations.sessions 存在', Array.isArray(dest.sessions), JSON.stringify(dest))
  ok('会话：列标题/最近排序', ids[0] === 's-recent' && ids.includes('s-user') && ids.includes('s-titleless'), JSON.stringify(ids))
  ok('会话：无标题回退 cwd basename', (dest.sessions ?? []).find((s) => s.sessionId === 's-titleless')?.title === 'project-c')
  ok('会话：排除 subagent/空白', !ids.includes('s-sub') && !ids.includes('s-blank'), JSON.stringify(ids))
  ok('会话：排除已由 Bot/群代表的会话', !ids.includes('s-chief') && !ids.includes('roomA'), JSON.stringify(ids))
  ok('会话：最多 50 条', dest.sessions?.length === 50, String(dest.sessions?.length))

  const r = await call({ op: 'setWakeTo', name: 'demo', wakeTo: { kind: 'session', sessionId: 's-user', title: '设计评审' } })
  const env = readEnv()
  ok('设会话：ok=true', r.status === 200 && r.body.ok === true, JSON.stringify(r.body).slice(0, 200))
  ok('设会话：env.wakeTo 写对', JSON.stringify(env.wakeTo) === JSON.stringify({ kind: 'session', sessionId: 's-user', title: '设计评审' }), JSON.stringify(env.wakeTo))
  ok('设会话：display 能读', /DSH 会话/.test(r.body.display ?? '') && /设计评审/.test(r.body.display ?? ''), r.body.display)
  ok('设会话：list 回读该行 wakeTo', (r.body.sources ?? []).find((s) => s.name === 'demo')?.wakeTo?.sessionId === 's-user')
}

// ⑪ 不存在的 DSH 会话：400 + 人话 + 文件不动
{
  const before = readFileSync(envPath, 'utf8')
  const r = await call({ op: 'setWakeTo', name: 'demo', wakeTo: { kind: 'session', sessionId: 's-missing' } })
  ok('坏会话：400', r.status === 400, String(r.status))
  ok('坏会话：消息点名', /没有这个 DSH 会话/.test(r.body.error ?? ''), r.body.error)
  ok('坏会话：文件未改', readFileSync(envPath, 'utf8') === before)
}

if (process.exitCode === undefined) console.log(`✔ wake-to-route: ${pass} 条断言全过`)
