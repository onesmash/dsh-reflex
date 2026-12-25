// 数据源目录层的守门测试（S3）。
// 每条测试对应 property-register.md 里的一条性质；编号在测试名里，便于对表。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { scanSources, setPaused, respondToOp, buildDelegatePrompt, buildTunePrompt, TUNE_PREFERENCE_MAX, BUILTIN_SOURCES, SOURCE_ROUTE, SOURCE_ROUTE_CLIENT, normalizeWakeTo, applyWakeToToEnvText, wakeToDisplay, escapeAtMentions, renderMentionHead, applyGroupMentions, parseSourceAbout, removeSource } from './sources.mjs'

const tempRoot = () => mkdtempSync(join(tmpdir(), 'reflex-sources-'))

/** 造一个目录：a 有 env，b 没有 env（真实世界里的 tidemark），c 已暂停，d 只有 schema。 */
function fixture() {
  const dir = tempRoot()
  writeFileSync(join(dir, 'a.sh'), '#!/bin/bash\nexit 0\n')
  writeFileSync(join(dir, 'a.env.json'), JSON.stringify({ intervalMs: 300000 }))
  writeFileSync(join(dir, 'b.sh'), '#!/bin/bash\nexit 0\n')
  writeFileSync(join(dir, 'c.sh'), '#!/bin/bash\nexit 0\n')
  writeFileSync(join(dir, 'c.paused'), '')
  writeFileSync(join(dir, 'd.sh'), '#!/bin/bash\nexit 0\n')
  writeFileSync(join(dir, 'd.schema.json'), JSON.stringify({ metric: 'paper', fields: {} }))
  return dir
}

test('P1 完备性：枚举以 *.sh 为准，没有 .env.json 的源也在列表里', () => {
  const dir = fixture()
  try {
    const rows = scanSources(dir)
    assert.deepEqual(rows.map((r) => r.name).sort(), ['a', 'b', 'c', 'd'])
    const a = rows.find((r) => r.name === 'a')
    const b = rows.find((r) => r.name === 'b')
    assert.equal(a.intervalMs, 300000)
    assert.equal(b.intervalMs, null)          // 缺 env.json → 跟随全局
    assert.equal(b.hasEnv, false)
    assert.equal(rows.find((r) => r.name === 'd').metric, 'paper')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('P2 真相性：paused 字段等于 .paused 文件是否存在', () => {
  const dir = fixture()
  try {
    const pausedOf = () => Object.fromEntries(scanSources(dir).map((r) => [r.name, r.paused]))
    assert.deepEqual(pausedOf(), { a: false, b: false, c: true, d: false })
    writeFileSync(join(dir, 'b.paused'), '')
    assert.equal(pausedOf().b, true)          // 不读缓存，直接看盘
    rmSync(join(dir, 'c.paused'))
    assert.equal(pausedOf().c, false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('P3 可逆幂等：pause/resume 任意次后状态等于文件状态', () => {
  const dir = fixture()
  try {
    setPaused(dir, 'a', true)
    setPaused(dir, 'a', true)                 // 重复暂停不报错、不抖
    assert.ok(existsSync(join(dir, 'a.paused')))
    setPaused(dir, 'a', false)
    setPaused(dir, 'a', false)                // 重复恢复同样幂等
    assert.ok(!existsSync(join(dir, 'a.paused')))
    const rows = scanSources(dir)
    assert.equal(rows.find((r) => r.name === 'a').paused, false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('P4 内置源不可写：对内置源 pause 必须被拒，且不产生任何文件', () => {
  const dir = fixture()
  try {
    for (const name of BUILTIN_SOURCES) {
      assert.throws(() => setPaused(dir, name, true), /内置|builtin/i, `${name} 应当被拒绝`)
      assert.ok(!existsSync(join(dir, `${name}.paused`)))
    }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('P5 名不可越界：含 / .. 或未知的名字一律拒绝，不写任何文件', () => {
  const dir = fixture()
  try {
    for (const bad of ['../escape', 'a/b', '', 'nope', '.hidden']) {
      assert.throws(() => setPaused(dir, bad, true), /invalid|invalid name|非法/i, `应当拒绝 ${JSON.stringify(bad)}`)
    }
    assert.ok(!existsSync(join(dir, '..paused')))
    assert.ok(!existsSync(join(dir, 'a', '..paused')))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('P6 不依赖 manifest：目录里没有 manifest 时依然返回全量源', () => {
  const dir = fixture()
  try {
    assert.equal(existsSync(join(dir, 'manifest.json')), false)
    assert.equal(scanSources(dir).length, 4)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('P7 操作正确接线：pause/resume 落到 commit(name, 对应布尔)，未知 op 不写盘', () => {
  const calls = []
  let refreshed = 0
  const io = {
    list: () => ({ sources: [{ name: 'a', paused: false }], builtin: [] }),
    commit: (name, paused) => calls.push([name, paused]),
    refresh: () => { refreshed += 1 },
    log: () => {},
  }
  const r1 = respondToOp('pause', { name: 'a' }, io)
  const r2 = respondToOp('resume', { name: 'a' }, io)
  assert.deepEqual(calls, [['a', true], ['a', false]])   // 方向不能反
  assert.equal(refreshed, 2)                             // 每次改完都要重扫
  assert.equal(r1.ok, true)
  assert.equal(r2.ok, true)

  const before = calls.length
  const r3 = respondToOp('nope', {}, io)
  assert.equal(r3.ok, false)
  assert.match(r3.error, /unknown op/)
  assert.equal(calls.length, before)                     // 未知 op 一个字都不许写
})

test('P9 宿主路由与客户端地址指向同一端点（差一个前导斜杠）', () => {
  assert.match(SOURCE_ROUTE, /^\/api\/[a-z][a-z0-9-]*$/, `宿主路由必须形如 /api/x，实际 ${SOURCE_ROUTE}`)
  const clientSrc = readFileSync(new URL('./client.js', import.meta.url), 'utf8')
  const m = clientSrc.match(/const SRC_ROUTE = "([^"]+)"/)
  assert.ok(m, 'client.js 里找不到 SRC_ROUTE')
  assert.equal(m[1], SOURCE_ROUTE_CLIENT, `客户端 ${m[1]} 与宿主 ${SOURCE_ROUTE} 不是同一个端点`)
})

// ---------------------------------------------------------------------------
// 一句话建源：用户只说一句，建源交给 bot 按 reflex-datasource 落盘。
// 这里守的是【提示词本身】——它是这条路上唯一的契约载体，缺一句就是一次隐性失败。
// ---------------------------------------------------------------------------

test('P23 一句话建源：原句原样进提示词，带标记与三条硬约束', () => {
  const sentence = '盯着 https://a.com 有更新就叫我'
  const p = buildDelegatePrompt(`  ${sentence}  `)
  assert.equal(typeof p, 'string')
  assert.ok(p.startsWith('[建源请求]'), `提示词没带标记（和 L1 告警混在一个收件箱里）：${p.slice(0, 40)}`)
  assert.ok(p.includes(sentence), '原句没原样进提示词（换了措辞就等于替用户改需求）')
  assert.ok(p.includes('reflex-datasource'), '没让 bot 加载 skill：契约在 skill 里，不加载就只能凭记忆写')
  assert.ok(/collectors\/<name>\.sh/.test(p) && /最后/.test(p), '没写「采集器最后落盘」这个提交点')
  assert.ok(/semantic/.test(p) && /(不叫醒|只记账)/.test(p), '没写语义判据的禁令与原因')
  assert.ok(/第二次|幂等/.test(p), '没要求双跑验幂等')
  assert.equal(p.includes('{{SENTENCE}}'), false, '占位符没替换干净')
})

test('P24 空句子与超长句子都建不出来（不做「帮用户兜一下」的猜测）', () => {
  assert.throws(() => buildDelegatePrompt('   '), /一句话/)
  assert.throws(() => buildDelegatePrompt('x'.repeat(501)), /太长/)
  assert.doesNotThrow(() => buildDelegatePrompt('x'.repeat(500)))
})

test('P25 delegate 只负责接线：交给注入的投递函数，没接线就明确失败', async () => {
  let seen = null
  const ok = await respondToOp('delegate', { sentence: '看 b.com' }, {
    delegate: async (body) => { seen = body; return { target: 'Chief' } },
  })
  assert.equal(ok.ok, true)
  assert.equal(ok.target, 'Chief')
  assert.equal(seen.sentence, '看 b.com')

  await assert.rejects(
    async () => { await respondToOp('delegate', { sentence: '看 b.com' }, {}) },
    /未接线/,
  )
})

// ---------------------------------------------------------------------------
// 逐行「L1 调优」：按钮只发请求，调优由 Chief 按 reflex-tuning 走四层。
// 提示词是这条路上唯一的契约载体：门槛不写进去，就等于靠现场的人现场拍脑袋。
// ---------------------------------------------------------------------------

test('P27 调优提示词：带标记、原样带源名、门槛与硬规矩都在', () => {
  const p = buildTunePrompt('x-timeline')
  assert.ok(p.startsWith('[调优请求]'), `没带标记：${p.slice(0, 40)}`)
  assert.ok(p.includes('x-timeline'), '源名没进提示词')
  assert.ok(p.includes('reflex-tuning'), '没让 bot 加载调优 skill')
  assert.ok(p.includes('shadow_targets.json'), '没让先读阈值登记表（拍脑袋换阈值的源头）')
  assert.ok(/100/.test(p) && /30/.test(p), '没有样本量分档（100 / 30）')
  assert.ok(/不许改任何文件/.test(p), '没有「样本太少不许改文件」这条')
  assert.ok(/A\/B|shadow_ab/.test(p), '没要求改判据先 A/B')
  assert.ok(/pc_inject/.test(p), '没要求重跑判据指纹')
  assert.ok(/不许自动转成叫醒|不许自动转正/.test(p), '没禁止语义 target 自动转正')
  assert.ok(/回滚/.test(p), '回报里没要求给回滚方式')
})

test('P28 调优请求的名字不合法就拒绝（不做兜底猜测）', () => {
  assert.throws(() => buildTunePrompt(''), /数据源/)
  assert.throws(() => buildTunePrompt('   '), /数据源/)
  assert.throws(() => buildTunePrompt('X-Timeline'), /名字/)
  assert.throws(() => buildTunePrompt('../etc'), /名字/)
})

test('P29b 用户偏好原样进提示词，且出现在规矩之前', () => {
  const pref = '宁可少叫我几次，也别漏掉事故'
  const p = buildTunePrompt('x-timeline', pref)

  assert.ok(p.includes(pref), '偏好没进提示词')
  assert.ok(p.indexOf(pref) < p.indexOf('先读现场'), '偏好排在规矩之后——bot 会先按旧口径动手')
  assert.ok(/原话/.test(p.slice(0, p.indexOf(pref))), '没说明这段是用户原话')
  assert.ok(p.indexOf(pref) < p.indexOf('不许改任何文件'), '偏好被写在了硬规矩后面，读起来像补充说明')

  // 空 / 纯空白偏好：与旧行为逐字一致（老调用方不受影响）
  const base = buildTunePrompt('x-timeline')
  assert.equal(buildTunePrompt('x-timeline', ''), base, '空串偏好改变了提示词')
  assert.equal(buildTunePrompt('x-timeline', '   '), base, '空白偏好改变了提示词')
  assert.equal(buildTunePrompt('x-timeline', null), base, 'null 偏好改变了提示词')

  // 长度闸：超一个就拒绝，正好等于上限放行
  assert.throws(() => buildTunePrompt('x-timeline', '字'.repeat(TUNE_PREFERENCE_MAX + 1)), /最多/)
  assert.ok(buildTunePrompt('x-timeline', '字'.repeat(TUNE_PREFERENCE_MAX)).includes('字'.repeat(TUNE_PREFERENCE_MAX)))
  assert.equal(TUNE_PREFERENCE_MAX, 500, '上限与客户端 PREFERENCE_MAX 必须同一个数（两处都写 500）')
})

test('P29 tune 只负责接线：交给注入的投递函数，没接线就明确失败', async () => {
  let seen = null
  const ok = await respondToOp('tune', { name: 'x-timeline' }, {
    tune: async (body) => { seen = body; return { target: 'Chief', name: body.name } },
  })
  assert.equal(ok.ok, true)
  assert.equal(ok.target, 'Chief')
  assert.equal(seen.name, 'x-timeline')

  await assert.rejects(async () => { await respondToOp('tune', { name: 'x' }, {}) }, /未接线/)
})

// ===========================================================================
// 投递目标（wakeTo）的读写：界面能改它，所以它必须先是纯函数。
// 性质编号 P-W1..P-W3 对应 registrations 里的同名条目。
// ===========================================================================

test('P-W1 归一化：只接受四种形态，其它一律拒绝并说人话', () => {
  // 空 = 跟随宿主默认目标
  assert.equal(normalizeWakeTo(null), null)
  assert.equal(normalizeWakeTo(undefined), null)
  assert.equal(normalizeWakeTo(''), null)
  // 群
  assert.deepEqual(normalizeWakeTo({ kind: 'group', name: '美股持仓' }), { kind: 'group', name: '美股持仓' })
  // bot：字符串是最早的写法，必须继续支持（现有 env.json 里有 "Chief" 这种）
  assert.deepEqual(normalizeWakeTo('Chief'), { kind: 'bot', name: 'Chief' })
  assert.deepEqual(normalizeWakeTo({ kind: 'bot', name: 'Chief' }), { kind: 'bot', name: 'Chief' })
  // 名字两端空白要去掉，否则群名匹配会差一个空格
  assert.deepEqual(normalizeWakeTo({ kind: 'group', name: '  美股持仓  ' }), { kind: 'group', name: '美股持仓' })
  // 普通 DSH 会话：sessionId 才是身份；title 只用于显示，空白要折叠
  assert.deepEqual(normalizeWakeTo({ kind: 'session', sessionId: 'session-a' }), { kind: 'session', sessionId: 'session-a' })
  assert.deepEqual(
    normalizeWakeTo({ kind: 'session', sessionId: 'session-a', title: '  设计\n评审  ' }),
    { kind: 'session', sessionId: 'session-a', title: '设计 评审' })
  for (const bad of [{ kind: 'session' }, { kind: 'session', sessionId: '   ' }, { kind: 'session', sessionId: 'has space' }]) {
    assert.throws(() => normalizeWakeTo(bad), /投递目标|sessionId|不合法/)
  }
  // 非法：必须抛，且消息里带上原因
  for (const bad of [{ kind: 'room', name: 'x' }, { kind: 'group' }, { kind: 'group', name: '   ' }, 42]) {
    assert.throws(() => normalizeWakeTo(bad), /投递目标|kind|name/)
  }
})

test('P-W2 写盘：加/换/清 wakeTo，其它键一个都不许动；原文本坏了必须拒绝', () => {
  const base = JSON.stringify({ displayName: 'X', sources: ['a'], minIntervalMs: 1800000, interruptAlways: true }, null, 2)
  // 加
  const added = JSON.parse(applyWakeToToEnvText(base, { kind: 'group', name: '美股持仓' }))
  assert.deepEqual(added.wakeTo, { kind: 'group', name: '美股持仓' })
  assert.deepEqual(Object.keys(added).sort(), ['displayName', 'interruptAlways', 'minIntervalMs', 'sources', 'wakeTo'])
  assert.equal(added.sources[0], 'a')
  assert.equal(added.interruptAlways, true)
  // 换：再写一次是幂等的
  const again = applyWakeToToEnvText(applyWakeToToEnvText(base, { kind: 'group', name: '美股持仓' }), { kind: 'group', name: '美股持仓' })
  assert.equal(again, applyWakeToToEnvText(base, { kind: 'group', name: '美股持仓' }))
  // 清：null 要把键删掉，不是写成 null
  const cleared = JSON.parse(applyWakeToToEnvText(applyWakeToToEnvText(base, { kind: 'bot', name: 'Chief' }), null))
  assert.equal('wakeTo' in cleared, false)
  // 坏 JSON 不许「顺手修好」——那会把别人的配置吃掉
  assert.throws(() => applyWakeToToEnvText('{ not json', null), /JSON|解析/)
})

test('P-W3 显示：三种状态在界面上必须能分开读', () => {
  assert.match(wakeToDisplay(null), /默认/)
  assert.match(wakeToDisplay({ kind: 'group', name: '美股持仓' }), /美股持仓/)
  assert.match(wakeToDisplay({ kind: 'group', name: '美股持仓' }), /群/)
  assert.match(wakeToDisplay({ kind: 'bot', name: 'Chief' }), /Chief/)
  assert.match(wakeToDisplay({ kind: 'session', sessionId: 's-1', title: '设计评审' }), /DSH 会话：设计评审/)
  assert.match(wakeToDisplay({ kind: 'session', sessionId: 's-1' }), /DSH 会话：s-1/)
})


// ---------- P-W5..P-W8：群投递可以带「叫醒名单」（2026-11-28） ----------
// 名单里存的是成员 id（state.bots 的键 / room.members 的元素），不是名字：
// 名字会改，id 不会；渲染时再把 id 换成【当前】名字。

test('P-W5 叫醒名单：只认成员 id、去重、最多 8 个', () => {
  assert.deepEqual(
    normalizeWakeTo({ kind: 'group', name: '美股持仓', mentions: ['session-a', 'session-b', 'session-a'] }),
    { kind: 'group', name: '美股持仓', mentions: ['session-a', 'session-b'] })
  // 空数组等于没配，不许落一个空 key
  assert.deepEqual(normalizeWakeTo({ kind: 'group', name: '美股持仓', mentions: [] }), { kind: 'group', name: '美股持仓' })
  assert.deepEqual(normalizeWakeTo({ kind: 'group', name: '美股持仓', mentions: undefined }), { kind: 'group', name: '美股持仓' })
})

test('P-W6 叫醒名单的四种坏输入必须报错（不是静默丢弃）', () => {
  const bads = [
    'session-a',                              // 不是数组
    [123],                                    // 不是字符串
    ['has space'],                            // 形状不像 id
    ['x'.repeat(200)],                        // 超长
    Array.from({ length: 9 }, (_, i) => 's' + i), // 超过 8 个
  ]
  for (const bad of bads) {
    assert.throws(() => normalizeWakeTo({ kind: 'group', name: '美股持仓', mentions: bad }), /叫醒|mentions|成员|id/, JSON.stringify(bad))
  }
})

test('P-W7 私聊目标不许带叫醒名单：私聊没有「叫醒谁」这回事', () => {
  assert.throws(() => normalizeWakeTo({ kind: 'bot', name: 'Chief', mentions: ['session-a'] }), /群/)
  assert.throws(() => normalizeWakeTo({ kind: 'session', sessionId: 'session-a', mentions: ['session-b'] }), /群/)
})

test('P-W8 显示：群带人数；清空时 mentions 跟着 wakeTo 一起消失', () => {
  assert.equal(wakeToDisplay({ kind: 'group', name: '美股持仓' }), '群：美股持仓')
  assert.equal(wakeToDisplay({ kind: 'group', name: '美股持仓', mentions: ['a', 'b'] }), '群：美股持仓 @2 人')
  assert.equal(wakeToDisplay(null), '默认（跟随宿主）')
  const t1 = applyWakeToToEnvText('{"displayName":"X"}', { kind: 'group', name: '美股持仓', mentions: ['session-a'] })
  assert.deepEqual(JSON.parse(t1).wakeTo, { kind: 'group', name: '美股持仓', mentions: ['session-a'] })
  assert.equal(JSON.parse(t1).displayName, 'X')
  const t2 = applyWakeToToEnvText(t1, { kind: 'group', name: '美股持仓' })
  assert.ok(!('mentions' in JSON.parse(t2).wakeTo), '改回不带名单时必须把 mentions 删掉，不能留空数组')
})

test('P-W9 正文转义：只转会被群解析成「叫醒」的 @，别的字符不动', () => {
  const names = ['风控纪律', 'Chief', '持仓管家']
  // 会被解析 → 必须转义（换成全角 ＠）
  const a = escapeAtMentions('请 @风控纪律 看一眼', names)
  assert.equal(a.n, 1)
  assert.ok(a.text.includes('＠风控纪律'), a.text)
  assert.ok(!a.text.includes('@风控纪律'), a.text)
  // 会被解析（ds-bot 的「后面不许接字母」只认 ASCII，中文后缀不算续字）→ 必须转义
  assert.equal(escapeAtMentions('@风控纪律副手', names).n, 1)
  // 不应解析 → 逐字不动
  for (const keep of ['a@b.com', '邮箱 a@Chief', '`@风控纪律`', '```\n@风控纪律\n```']) {
    const r = escapeAtMentions(keep, names)
    assert.equal(r.text, keep, `不该转义却动了: ${keep} → ${r.text}`)
  }
  // @all/@所有人 同样会叫醒全体，必须一起转义
  assert.equal(escapeAtMentions('@所有人 看这里', names).n, 1)
  assert.equal(escapeAtMentions('@all', names).n, 1)
})

test('P-W10 叫醒行：有人叫就点名，没人可叫必须出显式警告', () => {
  assert.equal(renderMentionHead(['风控纪律', '持仓管家'], []), '@风控纪律 @持仓管家')
  const warn = renderMentionHead([], ['session-deadbeef'])
  assert.match(warn, /⚠️/)
  assert.match(warn, /已不在群内/)
  assert.equal(renderMentionHead([], []), '')
})


test('P-W11 对拍：本机转义规则必须与 ds-bot 真正用的解析器一致', async () => {
  let mentionSpans
  try {
    ;({ mentionSpans } = await import('/Users/xuhui/.dsh/profiles/desktop/node_modules/ds-bot/src/shared/mentions.js'))
  } catch {
    console.log('  （未判定：本机没有 ds-bot 的 mentions.js，跳过对拍）')
    return
  }
  const bots = [{ name: '风控纪律' }, { name: 'Chief' }, { name: '持仓管家' }, { name: 'Mi' }, { name: 'MiniMax' }]
  const names = bots.map((b) => b.name)
  const probes = [
    '@风控纪律 看下', 'a@b.com', '邮箱 a@Chief', '@风控纪律副手', '@Chief。', '`@Chief`',
    '@MiniMax 和 @Mi', '@所有人 看', '@all 看', 'me@持仓管家.com', '@持仓管家、@风控纪律',
    '```\n@Chief\n```', '[x](https://a/@Chief)', '正文没有点名',
  ]
  for (const probe of probes) {
    const parsed = mentionSpans(probe, bots).length
    const escaped = escapeAtMentions(probe, names)
    assert.equal(escaped.n, parsed, `对拍不一致：「${probe}」解析 ${parsed} 个，转义 ${escaped.n} 个`)
    assert.equal(mentionSpans(escaped.text, bots).length, 0, `转义后仍会被解析：「${probe}」→「${escaped.text}」`)
  }
})

test('P-W12 拼装顺序：先转义正文，再拼叫醒行（否则自己那行也被转义，一个人都叫不到）', () => {
  const body = '[L1] 1 条\n正文里提到 @风控纪律 会被转义'
  const r = applyGroupMentions(body, ['风控纪律', '持仓管家'], ['持仓管家'], [])
  assert.equal(r.escaped, 1)
  assert.ok(r.text.startsWith('@持仓管家\n'), r.text)      // 自己那行必须是 ASCII @
  assert.ok(r.text.includes('＠风控纪律'), r.text)          // 正文里那处被转义
  // 反证：若先拼后转，头部会变成 ＠持仓管家 —— 这条断言就是钉住顺序的
  assert.ok(!r.text.includes('＠持仓管家'), r.text)
})

// ---------- P-W13：界面要显示「这个源是干什么的」，素材来自脚本头部注释 ----------
test('P-W13 源说明：从脚本头抽出「干什么」与要点，shebang 不算', () => {
  const text = [
    '#!/bin/bash',
    '# 数据源: x-timeline — 采集 X（Twitter）关注时间线的新推文',
    '#',
    '# 契约: 每行一个 JSON fact 到 stdout；退出 0 + 空输出 = 本轮无新推文。',
    'set -uo pipefail',
    'echo hi',
  ].join('\n')
  const a = parseSourceAbout(text)
  assert.equal(a.summary, '采集 X（Twitter）关注时间线的新推文')
  assert.ok(a.detail.includes('契约'), a.detail)
  assert.ok(!a.detail.includes('!/bin/bash'), 'shebang 不许当说明显示: ' + a.detail)
  assert.ok(!a.detail.includes('echo hi'), '非注释行之后不许继续收: ' + a.detail)

  // target 脚本的头也是同一套写法
  const t = parseSourceAbout('# L1 target: x-timeline — 逐条语义筛选后唤醒 L2\n#\n# 职责: 判定 + items')
  assert.equal(t.summary, '逐条语义筛选后唤醒 L2')

  // 没有标题行时不许编，只留要点
  const bare = parseSourceAbout('#!/bin/bash\n# 就是这么个脚本\n# 第二行')
  assert.equal(bare.summary, '')
  assert.ok(bare.detail.includes('就是这么个脚本'))

  // 空输入不炸
  assert.deepEqual(parseSourceAbout(''), { summary: '', detail: '' })
  assert.deepEqual(parseSourceAbout(undefined), { summary: '', detail: '' })
})

// ---------- P-W14：删除数据源 = 搬进回收目录，不是 rm ----------
test('P-W14 删源：搬进 .trash、默认不碰 target、可撤销', () => {
  const root = mkdtempSync(join(tmpdir(), 'rfx-del-'))
  const collectorsDir = join(root, 'collectors')
  const targetsDir = join(root, 'targets')
  mkdirSync(collectorsDir, { recursive: true })
  mkdirSync(targetsDir, { recursive: true })
  writeFileSync(join(collectorsDir, 'demo.sh'), '#!/bin/bash\n# 数据源: demo — x\n')
  writeFileSync(join(collectorsDir, 'demo.env.json'), '{}')
  writeFileSync(join(collectorsDir, 'demo.schema.json'), '{}')
  writeFileSync(join(targetsDir, 'demo.sh'), '#!/bin/bash\n')
  const dirs = { collectorsDir, targetsDir, trashDir: join(root, '.trash') }

  const r = removeSource(dirs, 'demo')
  assert.equal(r.moved.length, 3, '三个采集器文件都要搬走')
  assert.equal(r.targetRemoved, false, '默认不动 target')
  assert.equal(existsSync(join(collectorsDir, 'demo.sh')), false, '原地不留文件')
  assert.equal(existsSync(join(targetsDir, 'demo.sh')), true, 'target 必须还在')
  assert.ok(existsSync(join(r.trashDir, 'collectors', 'demo.sh')), '回收目录里要有一份')
  // 撤销 = 搬回去
  renameSync(join(r.trashDir, 'collectors', 'demo.sh'), join(collectorsDir, 'demo.sh'))
  assert.ok(existsSync(join(collectorsDir, 'demo.sh')), '能搬回来才算可撤销')
  rmSync(root, { recursive: true, force: true })
})

test('P-W14b 删源：alsoTarget 才带走判定脚本；内置源与不存在的源必须拒绝', () => {
  const root = mkdtempSync(join(tmpdir(), 'rfx-del2-'))
  const collectorsDir = join(root, 'collectors')
  const targetsDir = join(root, 'targets')
  mkdirSync(collectorsDir, { recursive: true })
  mkdirSync(targetsDir, { recursive: true })
  writeFileSync(join(collectorsDir, 'demo.sh'), '#!/bin/bash\n')
  writeFileSync(join(targetsDir, 'demo.sh'), '#!/bin/bash\n')
  const dirs = { collectorsDir, targetsDir, trashDir: join(root, '.trash') }

  const r = removeSource(dirs, 'demo', { alsoTarget: true })
  assert.equal(r.targetRemoved, true)
  assert.equal(existsSync(join(targetsDir, 'demo.sh')), false, 'alsoTarget 时 target 要跟着走')

  assert.throws(() => removeSource(dirs, 'disk', { builtins: ['disk'] }), /内置源/, '内置源不许删')
  assert.throws(() => removeSource(dirs, 'nope'), /没有这个源/, '不存在的源要报清楚')
  assert.throws(() => removeSource(dirs, '../etc/passwd'), /invalid name/, '路径穿越必须挡住')
  rmSync(root, { recursive: true, force: true })
})

test('P-W14c remove 这个 op 会把 remove/refresh/list 三件事都做掉', () => {
  const calls = []
  const res = respondToOp('remove', { name: 'demo', alsoTarget: true }, {
    list: () => ({ sources: [{ name: 'x' }] }),
    remove: (b) => { calls.push(['remove', b.name, b.alsoTarget]); return { moved: ['a'], trashDir: '/t', targetRemoved: true } },
    refresh: () => calls.push(['refresh']),
    log: () => {},
  })
  assert.equal(res.ok, true)
  assert.deepEqual(calls, [['remove', 'demo', true], ['refresh']], '删完必须立刻重扫')
  assert.ok(Array.isArray(res.sources), '回包要带最新列表')
})
