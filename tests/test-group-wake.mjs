// 测「投进群的推送到底叫醒谁」。
//
// 背景(2026-12-01 实测): research-options 16:16:44 投进「美股持仓」群, 头部写着
// @前沿研究 @策略研究 两个 id 都核过在群内, 37 分钟零回应。群账本给的是硬证据:
//   {"event":"anchor","from":662,"time":1796113004896}
//   {"event":"round","from":662,"to":662,"passed":[],"failed":[],"time":1796113004976}
// 一轮开了、80 毫秒就收, 0 人发言。
//
// 根因在读 ds-bot 源码后确定, 不是配置错:
//   groups.js openingCall() 对 bot 发的 post 只有一条路能选出 speaker ——
//   mentionsOf() 返回的 source.mentions.ids; 返回 undefined 时直接 at([], 'visible'),
//   谁都不叫。而 reflex 只把 mentions 渲染成正文里的 '@名字' 文本
//   (index.js renderMentionHead), 从未写进 source.mentions。正文里的 '@' 是装饰。
//
// 这个文件锁定三条行为:
//   1) target 配了 mentions → 投递消息的 source.mentions.ids 必须逐字带上这些 id;
//   2) 没配 mentions 但群有 admin → 也要叫醒 admin(用户要求「没有 @ 也得叫醒 admin」);
//   3) 正文里仍然有可读的 @ 名字(界面要能看懂), 但唤醒不依赖它。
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

const ROOM = 'session-room-1'
const FRONTIER = 'session-frontier'
const STRATEGY = 'session-strategy'
const ADMIN = 'session-admin'
const OTHER = 'session-other'

function scenario(tag, wakeTo) {
  const home = mkdtempSync(join(tmpdir(), `reflex-groupwake-${tag}-`))
  mkdirSync(join(home, 'collectors'), { recursive: true })
  mkdirSync(join(home, 'targets'), { recursive: true })
  sh(join(home, 'collectors', 'p.sh'), '#!/bin/bash\necho \'{"metric":"m","raw":{"n":1}}\'\n')
  writeFileSync(join(home, 'collectors', 'p.env.json'), JSON.stringify({ intervalMs: 60000 }), 'utf8')
  sh(join(home, 'targets', 'p-t.sh'),
    '#!/bin/bash\ncat >/dev/null\necho \'{"wake":true,"reason":"命中","fingerprint":{"ids":["p1"]},"items":[{"id":"p1","title":"t","body":"b","ts":' + Date.now() + '}]}\'\n')
  writeFileSync(join(home, 'targets', 'p-t.env.json'),
    JSON.stringify({ sources: ['p'], minIntervalMs: 0, wakeTo }), 'utf8')

  // state.json 的形状必须是真实那套: bots 是 id→bot 的对象, rooms 是 id→room 的对象,
  // room.members 存的就是 bot id。写错形状会让「有没有叫醒人」永远测不出来。
  writeFileSync(join(home, 'state.json'), JSON.stringify({
    bots: {
      [ADMIN]: { name: 'Chief', sessionId: 'sess-chief' },
      [FRONTIER]: { name: '前沿研究', sessionId: 'sess-frontier' },
      [STRATEGY]: { name: '策略研究', sessionId: 'sess-strategy' },
      [OTHER]: { name: '其他成员', sessionId: 'sess-other' },
    },
    rooms: {
      [ROOM]: {
        id: ROOM,
        name: '美股持仓',
        admin: ADMIN,
        mode: 'admin',
        members: [ADMIN, FRONTIER, STRATEGY, OTHER],
      },
    },
  }), 'utf8')

  const sent = []
  const agent = {
    followup: (m) => { sent.push(m) },
    steer: (m) => { sent.push(m) },
  }
  const sc = { resolveAgent: async () => ({ agent }) }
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
  return { api, sent }
}

const textOf = (m) => String(m?.content?.[0]?.text ?? '')

// ---- 1) 配了 mentions: 必须逐字带上这些 id ----
{
  const { api, sent } = scenario('named', {
    kind: 'group', name: '美股持仓', mentions: [FRONTIER, STRATEGY],
  })
  await api.collectOnce()
  await api.decideOnce()
  const m = sent[0]
  const ids = m?.source?.mentions?.ids
  check('配了 mentions → 投出去了', sent.length === 1, `sent=${sent.length}`)
  check('配了 mentions → source.mentions.ids 逐字带上',
    Array.isArray(ids) && ids.length === 2 && ids.includes(FRONTIER) && ids.includes(STRATEGY),
    JSON.stringify(m?.source))
  check('配了 mentions → 不夹带别人', Array.isArray(ids) && !ids.includes(ADMIN) && !ids.includes(OTHER),
    JSON.stringify(ids))
  check('配了 mentions → 正文仍写得出人名（界面要能看懂）',
    textOf(m).includes('前沿研究') && textOf(m).includes('策略研究'), textOf(m).slice(0, 200))
  check('配了 mentions → role 仍是 post（ds-bot 只让 post 开轮次）',
    m?.source?.role === 'post', JSON.stringify(m?.source?.role))
  check('配了 mentions → roomId 指向群', m?.source?.roomId === ROOM, String(m?.source?.roomId))
}

// ---- 2) 没配 mentions: 用户要求「没有 @ 也得叫醒 admin」 ----
{
  const { api, sent } = scenario('admin', { kind: 'group', name: '美股持仓' })
  await api.collectOnce()
  await api.decideOnce()
  const m = sent[0]
  const ids = m?.source?.mentions?.ids
  check('没配 mentions → 仍然投出去了', sent.length === 1, `sent=${sent.length}`)
  check('没配 mentions → 叫醒 admin',
    Array.isArray(ids) && ids.length === 1 && ids[0] === ADMIN, JSON.stringify(m?.source?.mentions))
}

// ---- 3) 私聊不能带 mentions（私聊没有「叫醒谁」这回事） ----
{
  const { api, sent } = scenario('dm', 'Chief')
  await api.collectOnce()
  await api.decideOnce()
  const m = sent[0]
  check('私聊投递不带 source.mentions', m?.source?.mentions === undefined,
    JSON.stringify(m?.source?.mentions))
  check('私聊投递 roomId 是会话而非群', m?.source?.roomId !== ROOM, String(m?.source?.roomId))
}

console.log()
if (fails.length) { console.log(`${fails.length} 项失败：${fails}`); process.exit(1) }
console.log('全部通过')
process.exit(0)
