// Layered Agent — cordis sibling plugin to ds-bot (zero modification to ds-bot).
//
// 分层智能体 (你的架构):
//   L0 事实序列化层: 轮询数据源(程序), 带时间戳/来源序列化存储 facts/
//   L1 SemIf 决策层: 轮询新事实, 硬规则先决 + SemIf 本地模型裁决边界
//   L2 推理层: 被 L1 唤醒(事件驱动, 不轮询) — 通过 DSH schedule 服务投递消息给目标 Bot session
//
// 共存: 独立 cordis 插件, patch: cordis.patch.yml -> insert: { id: dsh-reflex }.
//   不修改原版 ds-bot 任何代码; 通过 ctx.get('schedule') + 读 bot state.json 定位目标会话。

import { join, dirname, basename } from 'node:path'
import { readFileSync, existsSync, writeFileSync, appendFileSync, mkdirSync, readdirSync, unlinkSync, statSync, cpSync, chmodSync, renameSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { execFile, spawn, spawnSync } from 'node:child_process'
import Schema from '@deepseek-ai/schemastery'
// 决策后端适配器: jev/jevlocal 走 SystemOne HTTP 端点。
// v0.3.18 原版把 run_score.sh 写死在 semifScoreBatch 里，内置 target(disk)
// 因此完全绕过 backend 配置；且 tools/semif-adapt.py 未随包发布。
// 本文件由本机补丁加入，升级 dsh-reflex 后需重新应用（见 REFLEX-PATCH.md）。
import { scoreBatch as jevScoreBatch, writeShadow as jevWriteShadow } from './jev-adapter.mjs'
import {
  scanSources,
  setPaused,
  removeSource,
  respondToOp,
  createSource,
  parseNewSource,
  planSourceFiles,
  summarizeProbe,
  NEW_SOURCE_LIMITS,
  buildDelegatePrompt,
  buildTunePrompt,
  SOURCE_ROUTE,
  normalizeWakeTo,
  applyWakeToToEnvText,
  wakeToDisplay,
  escapeAtMentions,
  renderMentionHead,
  applyGroupMentions,
} from './sources.mjs'
import { promisify, format } from 'node:util'
import { randomUUID, createHash } from 'node:crypto'
import { loadavg } from 'node:os'

const execFileP = promisify(execFile)
const __dirname = dirname(fileURLToPath(import.meta.url))

// ---------- 配置 (可通过 profile patch 覆盖: dsh-reflex: {...}) ----------
/** DSH 主目录。原先各处内联重复了三遍, 这里统一 —— 也是默认凭据文件位置的基准。 */
const DSH_HOME = process.env.DSH_HOME || join(process.env.HOME || '.', '.dsh')

const DEFAULTS = {
  enabled: true,
  statePath: join(DSH_HOME, 'bot', 'state.json'),
  l0: {
    intervalMs: 60_000,
    // l0.sources 只门控【内置源】(disk/cpu); 脚本源 (collectors/*.sh) 按文件存在自动启用,
    // drop-in 即采集 —— 新增数据源不需要改配置、不需要重启 (见 refreshDiscovery / test-hot-add-source)。
    sources: ['disk'],
    // 统一目录: 数据源工作区根 — collectors/ 脚本、facts/ 数据、manifest/状态全在此之下
    homeDir: process.env.REFLEX_HOME || join(DSH_HOME, 'dsh-reflex'),
    // storeDir / collectorsDir 由 homeDir 派生 (若显式传则优先)
  },
  l1: {
    intervalMs: 60_000,
    threshold: 0.8,
    targets: ['disk'],        // 启用的监控目标 (对应 TARGETS 注册表)
    hardRule: { lowAvailableGB: 20, highUsedPct: 90 },
    targetBot: 'Chief',       // L1 触发时唤醒 Chief 决策 (Chief 再派发执行 Bot)
    cooldownMs: 30 * 60 * 1000,  // 同状态异常冷却: 30 分钟内不重复唤醒
    // 安静时段: 此区间内【内容类】target 的命中不打扰, 攒进 pending, 到点合并成一条摘要。
    // 硬规则 target(磁盘) 通过 interruptAlways 穿透。null = 不启用。
    quietHours: null,            // 例: { from: '18:00', to: '09:00' }
    // 用户画像: 内容类 target(如 feed-timeline)组装 SemIf 决策 context 用 —— 建议在 profile patch 里覆盖
    profile: '',
    // SemIf 常驻打分器 (defaults/semif-resident → $REFLEX_HOME/runtime/semif-resident/):
    // 默认开。模型只加载一次, 单次打分从 ~11.9s 降到 ~0.7s; 常驻不可用时自动回退直调。
    // false = 注入 REFLEX_SEMIF_RESIDENT=0, 回到每次直调 run_score.sh。
    semifResident: true,
    // 内容类 target 的参数现在归 target 自己的 env.json 管 (targets/<name>.env.json 的 env 段),
    // 例如 feed-timeline 的阈值/候选数走 REFLEX_X_THRESHOLD / REFLEX_X_MAX_CANDIDATES。
    // 唤醒闸门缺省跟随该源采集间隔, 见 ALL_TARGETS 里的 minIntervalMs。
  },
  semif: {
    skillDir: join(process.env.HOME || '', '.agents', 'skills', 'semif-decide'),
  },
  // 判定调优工具 (shadow/回放/拟合/策略): 随插件 skill 分发, 由 install() 自动部署。
  // target 通过注入的 REFLEX_TUNING_DIR 引用, 不在运行目录放副本 (DATASOURCE.md §0)。
  tuning: {
    skillDir: join(process.env.HOME || '', '.agents', 'skills', 'reflex-tuning', 'scripts'),
  },
  // 决策后端: L1 的判定由谁打分。三种后端同构(见 tools/semif-adapt.py):
  //   semif    本地 MLX 读答案槽 logits (默认, 不联网)
  //   jev      TypeSafe 托管 POST /v1/systemone (联网, 内容会离开本机)
  //   jevlocal 本地同款线格式, 端点由 jevBaseUrl 指向
  // 决策后端(与 Config schema 的顶层字段一一对应, 见上方注释)
  backend: '',
  jevBaseUrl: 'https://api.typesafe.ai',
  jevModel: 'jev-latest',
  credentialsFile: join(DSH_HOME, '.credentials.yaml'),
  secretsFile: join(DSH_HOME, 'bot', 'secrets.json'),
  // 主名用 JEV_API_KEY(用户指定); 后两个是兼容既有的存量命名, 按顺序回退。
  secretAllow: ['JEV_API_KEY', 'REFLEX_JEV_API_KEY', 'TYPESAFE_API_KEY'],
}

// 子进程实现。默认就是 child_process 的 spawn —— 这里做成模块级引用
// 只是为了让测试能截获"插件递给脚本的环境变量"(密钥注入必须可验证, 不能靠读代码相信)。
let spawnImpl = spawn
export function __setSpawnForTest(fn) { spawnImpl = fn }
import { shouldWake, recordPushed } from './dedup.mjs'
import { diskHardRule, diskSemifGate } from './disk-gate.mjs'

// ---------- 配置 schema ----------
// 作用有两个:
//   1. DSH 据此"服务"这个配置 —— 插件面板里才会出现本插件的配置页
//   2. 面板按字段渲染表单(标签/说明), 所以 decide 段逐字段声明
//
// ⚠️ 只声明 decide, 其余用 Schema.any() 透传 —— 这是【验证过的】选择, 不是省事:
//    实测(见提交说明)本版本 schemastery 不会丢弃 schema 未声明的键,
//    即便如此也不敢依赖该行为去枚举 l0/l1 的每个字段: 漏写一个就会让配置静默失效,
//    而那是最难查的一类故障(本会话已踩过多次)。
//
// ⚠️ 不要给字段加 .default(): 那会让"未配置"被填成默认值,
//    而本插件的语义是"未配置 = 不注入环境变量 = 保持既有行为"。
export const Config = Schema.object({
  // ⚠️ 字段必须在【配置根的顶层】, 不能嵌套。
  //    面板表单把字段名当作配置根下的路径写: ops=[{op:'set',path:['backend'],...}]。
  //    嵌套一层(decide.backend)会让宿主的路径校验找不到 'backend' 而抛
  //    "Config field backend is not volatile" -> mutate 未落地 -> 界面只显示
  //    "保存失败, 已保留你的输入", 且不报任何具体原因(上游 catch 丢了异常)。
  //    实测踩过: 嵌套写法下 ops 的 path 就是 ["backend"] 而不是 ["decide","backend"]。
  //
  // ⚠️ 每个字段还要 .volatile() —— 否则 settings 服务不认为它可编辑, 面板里
  //    根本不会出现表单(实测: 不标就什么都没有, 也不报错)。
  backend: Schema.string()
    .description('决策后端: 留空=semif(本地,不联网) | jev=托管(内容会离开本机) | jevlocal=本地端点')
    .default('').volatile(),
  jevBaseUrl: Schema.string()
    .description('Jev 端点。TypeSafe: https://api.typesafe.ai | OpenRouter: https://openrouter.ai/api/v1 | 本地: http://127.0.0.1:30001')
    .default('https://api.typesafe.ai').volatile(),
  jevModel: Schema.string()
    .description('Jev 模型名: jev-latest(TypeSafe) | typesafe/jev-1.13(OpenRouter)')
    .default('jev-latest').volatile(),
}).description('分层智能体: 数据源 / 判定目标 / 决策后端')
// 注: key 不在这里 —— 它走凭据域(只写不读), 见 client.js

export const name = 'dsh-reflex'

// 探明 (本地 cordis 决定性实验): module-level inject 会让 apply 延迟到服务可见才执行;
// 真实 DSH 里 schedule 服务可能不在插件可见的隔离作用域, 导致 apply 永不执行。
// ds-bot 成功路径 = inject 不声明 + 运行时 ctx.inject(['schedule'], attach) 动态子插件。
export const inject = []

export function apply(ctx, config = {}) {
  try {
    return install(rtOf(ctx), ctx, normalize(cfgOf(config)))
  } catch (e) {
    // 兄弟插件绝不拖垮宿主: 任何初始化错误都降级为记录并跳过
    try { ctx.logger?.warn?.(`[dsh-reflex] init skipped: ${e.message}`) } catch {}
    return undefined
  }
}

function cfgOf(config) {
  return config?.dshReflex ?? config ?? {}
}
function normalize(c) {
  const cfg = {
    ...DEFAULTS,
    ...c,
    l0: { ...DEFAULTS.l0, ...(c?.l0 ?? {}) },
    l1: { ...DEFAULTS.l1, ...(c?.l1 ?? {}) },
    semif: { ...DEFAULTS.semif, ...(c?.semif ?? {}) },
    tuning: { ...DEFAULTS.tuning, ...(c?.tuning ?? {}) },
    decide: { ...DEFAULTS.decide, ...(c?.decide ?? {}) },
  }
  // 统一目录派生: 默认 homeDir/facts, homeDir/collectors; 显式传 storeDir/collectorsDir 优先
  cfg.l0.homeDir ||= join(DSH_HOME, 'dsh-reflex')
  cfg.l0.storeDir ||= process.env.REFLEX_FACT_DIR || join(cfg.l0.homeDir, 'facts')
  cfg.l0.collectorsDir ||= process.env.REFLEX_COLLECTORS_DIR || join(cfg.l0.homeDir, 'collectors')
  cfg.l0.logFile = join(cfg.l0.homeDir, 'dsh-reflex.log')
  return cfg
}

// 构造一个最小的 rt 视图 (兄弟插件只用 state + 会话定位, 不碰 ds-bot 内部)
function rtOf(ctx) {
  return { ctx }
}

// ================================================================
//  安装: 注册 L0/L1 定时器 + L2 唤醒 (通过 schedule 服务)
// ================================================================
function install(rt, ctx, cfg) {
  // 统一目录工作区根
  try { mkdirSync(cfg.l0.homeDir, { recursive: true }) } catch {}
  try { mkdirSync(cfg.l0.storeDir, { recursive: true }) } catch {}
  try { mkdirSync(cfg.l0.collectorsDir, { recursive: true }) } catch {}
  const logFile = cfg.l0.logFile
  // 日志按大小轮转: 超过 8MB 就留一份 .1 再重开, 避免无限增长 (2026-10-27 清理时已 8.3MB)
  try {
    if (existsSync(logFile) && statSync(logFile).size > 8 * 1024 * 1024) renameSync(logFile, logFile + '.1')
  } catch {}
  const log = (m, ...args) => {
    // 支持 printf 风格: 调用方写过 log('...%s...', x, y), 但旧实现只收一个参数,
    // 多余实参被静默丢掉 —— 日志里留下字面量 %s, 恰好把"哪个后端 / 去哪找 key"
    // 这类最有用的信息吞了。用 format 兜住, 以后再有 %s 调用也不会退化。
    const line = `[${new Date().toISOString()}] ${args.length ? format(m, ...args) : m}`
    try { appendFileSync(logFile, line + '\n') } catch {}
    try { ctx.logger?.info?.(line) } catch {}
  }
  // collectors/ 由使用者自己放在统一目录 —— 插件包【不内置】任何采集器。
  // 早期版本在包内也留一份并 seed 过来, 结果是同一脚本存在两份副本: 改了包内
  // 那份, 统一目录那份因为"已存在不覆盖"永远不更新, 插件实际跑的是旧版。
  // 采集器是使用者自己的东西(接哪些源、什么口径), 不由插件分发。

  // 自动部署 skill: 仓库 skill/<name>/ → agent skills 目录 (~/.agents/skills/<name>/)
  // 整个目录递归部署(有的 skill 带 scripts/ assets/ 边车, 只拷 SKILL.md 会装出个残废)。
  // 策略由 skill/<name>/.deploy.json 的 policy 决定:
  //   sync      (默认) 自有 skill —— 内容不同就覆盖, 随插件代码版本走
  //   seed-only 第三方 vendored —— 只在目标【整个缺失】时安装; 已存在则整体跳过。
  //             理由: 用户可能装了更新的上游版本, 不能悄悄把它降级成插件里的这份快照。
  function deploySkillDir(srcDir, dstDir) {
    let n = 0
    mkdirSync(dstDir, { recursive: true })
    for (const e of readdirSync(srcDir, { withFileTypes: true })) {
      if (e.name === '.DS_Store' || e.name === '__pycache__' || e.name === '.deploy.json') continue
      const s = join(srcDir, e.name), d = join(dstDir, e.name)
      if (e.isDirectory()) { n += deploySkillDir(s, d); continue }
      try {
        if (existsSync(d) && readFileSync(d).equals(readFileSync(s))) continue   // 内容一致不重写
        cpSync(s, d); n++
      } catch (err) { log(`skill file copy fail ${e.name}: ${err.message}`) }
    }
    return n
  }
  try {
    const pkgSkills = join(__dirname, 'skill')
    const skillsRoot = process.env.AGENTS_SKILLS_DIR || join(process.env.HOME || '', '.agents', 'skills')
    if (existsSync(pkgSkills)) {
      for (const skillName of readdirSync(pkgSkills)) {
        const srcDir = join(pkgSkills, skillName)
        if (!existsSync(join(srcDir, 'SKILL.md'))) continue
        const dstDir = join(skillsRoot, skillName)
        let policy = 'sync'
        try {
          const policyFile = join(srcDir, '.deploy.json')
          if (existsSync(policyFile)) policy = JSON.parse(readFileSync(policyFile, 'utf8')).policy ?? 'sync'
        } catch (e) { log(`skill deploy config ${skillName} parse fail: ${e.message}`) }
        if (policy === 'seed-only' && existsSync(dstDir)) {
          log(`skill ${skillName}: 已存在, 跳过 (seed-only — 不覆盖可能更新的上游版本)`)
          continue
        }
        try {
          const n = deploySkillDir(srcDir, dstDir)
          if (n) log(`skill deployed: ${skillName} (${n} 个文件) → ${dstDir}`)
        } catch (e) { log(`skill deploy ${skillName} fail: ${e.message}`) }
      }
    }
  } catch (e) { log(`deploy skills fail: ${e.message}`) }

  // ---------- 捆绑自检组件: defaults/reflex-health → 统一目录 (sync) ----------
  // 为什么收编: reflex-health 扫描的是本插件自己的日志格式("L0 x failed"/"L1[x] error"),
  // 与插件同源演进 —— 留在运行目录会随版本升级静默失配(日志改版=自检盲区, 无报错)。
  // sync 策略: 与包内不同即覆盖(旧版双副本分歧的教训由"覆盖+备份"化解)。
  // 用户本地改过时先留 .bak-user 再覆盖, 不静默丢定制。
  try {
    const healthDefaults = join(__dirname, 'defaults', 'reflex-health')
    if (existsSync(healthDefaults)) {
      let hn = 0
      for (const sub of ['collectors', 'targets']) {
        const srcDir = join(healthDefaults, sub)
        if (!existsSync(srcDir)) continue
        // cfg.l0.collectorsDir 可能未配置(:312 插件自己的读取也带同样兜底) —— 不兜底会
        // mkdirSync(undefined) 抛 TypeError 且被整个部署块的外层 catch 吞掉(2026-10-24 实测)。
        const dstDir = sub === 'collectors'
          ? (cfg.l0.collectorsDir ?? join(cfg.l0.homeDir, 'collectors'))
          : (cfg.l1.targetsDir ?? join(cfg.l0.homeDir, 'targets'))
        mkdirSync(dstDir, { recursive: true })
        for (const e of readdirSync(srcDir)) {
          // ⚠️ readdirSync 不带 withFileTypes 返回【字符串数组】, e 就是文件名本身;
          //    首版误写 e.name(Dirent 用法) → join(src, undefined) → TypeError 被 catch
          //    吞成一行日志, 部署永远失败(2026-10-24 两次重启实测, 栈回溯定位)。
          const sf = join(srcDir, e), df = join(dstDir, e)
          try {
            if (existsSync(df) && readFileSync(df).equals(readFileSync(sf))) continue
            if (existsSync(df)) { try { cpSync(df, df + '.bak-user', { force: true }) } catch {} }
            cpSync(sf, df)
            hn++
          } catch (err) { log(`health file copy fail ${e.name}: ${err.message}`) }
        }
      }
      if (hn) log(`health deployed: reflex-health (${hn} 个文件) → ${cfg.l0.homeDir}`)
    }
  } catch (e) { log(`health deploy fail: ${e.message}`) }

  // ---------- 常驻打分器: defaults/semif-resident → $REFLEX_HOME/runtime/semif-resident (sync) ----------
  // 为什么收编: 常驻进程的 socket 协议、create-only 语义、校验器调用必须与插件版本同源;
  // 留在运行目录会随版本升级静默失配(协议变了 → 打分一直走回退, 看不出来)。
  // 与 reflex-health 同策略: 内容不同即覆盖, 用户改过先留 .bak-user 再覆盖。
  try {
    const residentDefaults = join(__dirname, 'defaults', 'semif-resident')
    if (existsSync(residentDefaults)) {
      const dstDir = join(cfg.l0.homeDir, 'runtime', 'semif-resident')
      mkdirSync(dstDir, { recursive: true })
      let rn = 0
      for (const e of readdirSync(residentDefaults, { withFileTypes: true })) {
        if (e.isDirectory() || e.name === '.DS_Store') continue
        const s = join(residentDefaults, e.name), d = join(dstDir, e.name)
        try {
          if (existsSync(d) && readFileSync(d).equals(readFileSync(s))) continue
          if (existsSync(d)) { try { cpSync(d, d + '.bak-user', { force: true }) } catch {} }
          cpSync(s, d)
          if (e.name.endsWith('.sh') || e.name.endsWith('.py')) {
            try { chmodSync(d, 0o755) } catch {}
          }
          rn++
        } catch (err) { log(`semif-resident file copy fail ${e.name}: ${err.message}`) }
      }
      if (rn) log(`semif-resident deployed: ${rn} 个文件 → ${dstDir}`)
    }
  } catch (e) { log(`semif-resident deploy fail: ${e.message}`) }

  // ---------- 通用工具: defaults/tools → $REFLEX_HOME/tools (sync) ----------
  // 为什么收编: 这两个工具解决的是「加数据源」的通用痛点(手动跑≠插件跑、五件套手搓),
  // 且必须与插件版本同源 —— 留在运行目录时别人装插件拿不到, 手动跑的 env 口径也会随
  // 插件注入逻辑漂移(注入哪些变量由 index.js 决定, 工具跟不上就静默回退本地后端)。
  // 与 semif-resident 同策略: 内容不同即覆盖, 用户改过先留 .bak-user 再覆盖。
  try {
    const toolsDefaults = join(__dirname, 'defaults', 'tools')
    if (existsSync(toolsDefaults)) {
      const dstDir = join(cfg.l0.homeDir, 'tools')
      mkdirSync(dstDir, { recursive: true })
      let tn = 0
      for (const e of readdirSync(toolsDefaults)) {
        if (e === '.DS_Store') continue
        const s = join(toolsDefaults, e), d = join(dstDir, e)
        try {
          if (existsSync(d) && readFileSync(d).equals(readFileSync(s))) continue
          if (existsSync(d)) { try { cpSync(d, d + '.bak-user', { force: true }) } catch {} }
          cpSync(s, d)
          if (e.endsWith('.sh')) { try { chmodSync(d, 0o755) } catch {} }
          tn++
        } catch (err) { log(`tools file copy fail ${e}: ${err.message}`) }
      }
      if (tn) log(`tools deployed: ${tn} 个文件 → ${dstDir}`)
    }
  } catch (e) { log(`tools deploy fail: ${e.message}`) }

  // 投递服务: 用 ds-bot 同款机制 = ctx.sessionController.resolveAgent(sessionId) → agent.followup(message)
  // (schedule 服务在插件上下文不可见, 已探明; sessionController 是 ds-bot 必需服务, 对插件可见)
  let sessionCtrl = null
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['sessionController'], (sub) => {
        sessionCtrl = sub?.sessionController
        log(`sessionController attached (${sessionCtrl ? 'ok' : 'null'})`)
        try { sub?.effect?.(() => () => { if (sessionCtrl) sessionCtrl = null }, 'dsh-reflex: sessionController') } catch {}
      })
    } else {
      log('ctx.inject unavailable at install')
    }
  } catch (e) { log(`inject sessionController failed: ${e.message}`) }
  const sessionCtrlSvc = () => sessionCtrl

  // ---------- 定位目标 Bot 的 chat sessionId (读 state.json) ----------
  function botSessionId(name) {
    try {
      const state = JSON.parse(readFileSync(cfg.statePath, 'utf8'))
      for (const [id, b] of Object.entries(state.bots ?? {})) {
        if (b.name === name) {
          // chat session = bot 的 sessionId 字段, 无则 key 本身 (store.js: chatOf = botOf(botId)?.sessionId ?? botId)
          return b.sessionId ?? id
        }
      }
    } catch (e) { log(`botSessionId error: ${e.message}`) }
    return undefined
  }

  // ---------- 可投递对象清单（界面下拉用） ----------
  // 与 botSessionId 读同一个文件：界面上能选到的名字，必须是投得出去的名字。
  // 读失败返回空表 —— 页面降级成「没有下拉、按默认目标投」，不要让整页报错。
  function botTargets() {
    try {
      const state = JSON.parse(readFileSync(cfg.statePath, 'utf8'))
      const seen = new Set()
      const out = []
      for (const b of Object.values(state.bots ?? {})) {
        const name = typeof b?.name === 'string' ? b.name.trim() : ''
        if (!name || seen.has(name)) continue
        seen.add(name)
        out.push({ name, isDefault: name === cfg.l1.targetBot })
      }
      out.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name))
      return out
    } catch (e) { log(`botTargets error: ${e.message}`); return [] }
  }

  // ---------- 普通 DSH 会话清单（可选投递目标） ----------
  // sessionId 是 DSH 会话的稳定身份；标题只用于显示，可能为空或变化。
  // 排除：空白会话、subagent、以及已由上面的 Bot/群选项代表的会话。
  // 只保留最近 50 条，避免一个长列表把投递下拉变成不可用的巨菜单。
  const DSH_SESSION_LIMIT = 50
  let dshSessionCache = []
  let dshSessionRefresh = null
  function plainDshSessionIdSet() {
    const out = new Set()
    try {
      const state = JSON.parse(readFileSync(cfg.statePath, 'utf8'))
      for (const [id, bot] of Object.entries(state.bots ?? {})) out.add(String(bot?.sessionId ?? id))
      for (const id of Object.keys(state.rooms ?? {})) out.add(String(id))
    } catch (e) { /* state.json 不是必须的；没有 Bot/群时照常列普通会话 */ }
    return out
  }
  function refreshDshSessions() {
    if (dshSessionRefresh) return dshSessionRefresh
    const sc = sessionCtrlSvc()
    if (!sc?.list) { dshSessionCache = []; return Promise.resolve() }
    dshSessionRefresh = (async () => {
      try {
        const res = await sc.list({}, AbortSignal.timeout(2500))
        const excluded = plainDshSessionIdSet()
        const seen = new Set()
        dshSessionCache = (Array.isArray(res?.items) ? res.items : [])
          .filter((s) => s && typeof s.sessionId === 'string' && s.sessionId && !s.blank && s.origin !== 'subagent')
          .filter((s) => !excluded.has(s.sessionId) && !seen.has(s.sessionId) && seen.add(s.sessionId))
          .map((s) => {
            const rawTitle = s.projections?.values?.title ?? s.title
            const title = typeof rawTitle === 'string' ? rawTitle.replace(/\s+/g, ' ').trim() : ''
            const cwdBase = typeof s.cwd === 'string' && s.cwd ? basename(s.cwd) : ''
            return {
              sessionId: s.sessionId,
              title: (title || cwdBase || s.sessionId).slice(0, 160),
              cwd: typeof s.cwd === 'string' ? s.cwd : '',
              updatedAt: Number.isFinite(s.updatedAt) ? s.updatedAt : 0,
              running: !!s.running,
            }
          })
          .sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title))
          .slice(0, DSH_SESSION_LIMIT)
      } catch (e) {
        log(`dsh session list failed: ${e.message}`)
      } finally {
        dshSessionRefresh = null
      }
    })()
    return dshSessionRefresh
  }

  // 请求里带的投递对象：没带/空串 = 用配置默认（保持旧行为）；带了就必须真的存在。
  // 为什么不在失败时退回默认：用户手选了 A，悄悄投给 Chief 等于改了他的决定，而界面还会显示成功。
  function resolveRequestTarget(raw) {
    const picked = typeof raw === 'string' ? raw.trim() : ''
    if (!picked) return cfg.l1.targetBot
    if (!botSessionId(picked)) throw new Error(`没有这个 Bot：${picked}`)
    return picked
  }

  // ---------- L2 投递目标解析 ----------
  // 默认投 cfg.l1.targetBot 的私聊（Chief）。target 自己的 <name>.env.json 可用 wakeTo 覆盖：
  //   {"kind":"group","name":"昇腾Jev大赛"}     → 投进该群（rooms 的 key 就是群 session id）
  //   {"kind":"bot","name":"Chief"} 或 "Chief"  → 投进某 Bot 私聊
  // 为什么按名字找群：配置里写 session uuid 不可读，群一改名就失配；名字是用户侧稳定标识。
  // 找不到时返回 undefined 并让调用方【报错不投】，绝不静默退回私聊——否则告警悄悄改道。
  function resolveWakeTarget(wakeTo) {
    const to = wakeTo ?? cfg.l1.targetBot
    if (typeof to === 'string') return { sessionId: botSessionId(to), label: `bot:${to}` }
    if (to && to.kind === 'session') {
      return { sessionId: to.sessionId, label: `session:${to.title || to.sessionId}` }
    }
    if (to && to.kind === 'group') {
      try {
        const state = JSON.parse(readFileSync(cfg.statePath, 'utf8'))
        for (const [id, room] of Object.entries(state.rooms ?? {})) {
          if (room?.name === to.name) return { sessionId: id, label: `group:${to.name}` }
        }
      } catch (e) { log(`resolveWakeTarget group error: ${e.message}`) }
      return { sessionId: undefined, label: `group:${to.name}(not found)` }
    }
    const name = (to && to.name) ?? String(to)
    return { sessionId: botSessionId(name), label: `bot:${name}` }
  }

  // 复刻 dsh-llm createUserMessage (只加 id; 返回可被 followup 接受的 user 消息)
  function createUserMessageLike({ content, source }) {
    return { id: `msg-${randomUUID().replace(/-/g, '').slice(0, 24)}`, role: 'user', content, source }
  }

  // ---------- L2 唤醒: 经 sessionController 直接投递 (ds-bot 同款) ----------
  // 返回"是否真的投出去了"。调用方必须据此决定要不要记指纹 ——
  // 投递失败还记指纹, 这条告警就被永久去重、再也发不出来(2026-10-15 20:55 实测丢过一次:
  // 插件正在重载 → sessionController unavailable → 失败却记了指纹 → 那条"有人在等你回话"消失)。
  // 投递顺序: 先按 wakeTo 覆盖的目标投, 失败再退回默认 targetBot（Chief 私聊）。
  // 为什么必须有这一层: 告警系统最坏的失败不是「投错地方」, 是「以为投了其实没投」。
  // 覆盖目标可能是群(群被删/改名/room 无法 resolveAgent), 一旦失败又不能静默丢弃,
  // 就退回默认私聊并显式打一行 fallback 日志 —— 至少要有人看到。
  async function wakeL2(summary, wakeTo, mode) {
    const primary = wakeTo ?? cfg.l1.targetBot
    const order = [primary]
    if (wakeTo !== undefined && wakeTo !== null) order.push(cfg.l1.targetBot)
    let lastErr = null
    for (const to of order) {
      const ok = await wakeL2Once(summary, to, mode)
      if (ok) return true
      lastErr = to
    }
    if (order.length > 1) log(`L2 wake FALLBACK failed: 覆盖目标与默认目标都没投出去 (${JSON.stringify(order)})`)
    else log(`L2 wake failed: ${JSON.stringify(lastErr)}`)
    return false
  }

  /**
   * 这次投递要叫醒谁：`source.mentions = { ids, all }`，缺省 undefined = 谁都不叫。
   *
   * 为什么必须有这个值，而不是靠正文里的 @：ds-bot 的 openingCall() 只在
   * mentionsOf() 拿到 source.mentions.ids 时才选得出 speaker，正文 @ 一律不解析。
   * 所以「头部写了 @前沿研究」和「前沿研究真的被叫醒」是两件事，中间隔着这一个字段。
   *
   * 三条规则：
   *   ① 私聊没有「叫醒谁」这回事 → undefined。
   *   ② 配了 mentions → 原样奉上（配置层 setWakeToTarget 已逐 id 核过在群内）。
   *   ③ 没配 mentions 的群 → 叫醒 admin。「没有 @ 也得有人回应」是用户定的：
   *      群 mode=admin 时 admin 是唯一负责收口的人，谁都不叫等于这条告警白投。
   */
  function resolveWakeMentions(wakeTo) {
    if (wakeTo?.kind !== 'group') return undefined
    if (wakeTo.mentions?.length) return { ids: [...wakeTo.mentions], all: false }
    const admin = (groupMemberMap()[wakeTo.name] ?? []).find((m) => m.admin)
    if (admin) return { ids: [admin.id], all: false }
    return undefined
  }

  async function wakeL2Once(summary, wakeTo, mode) {
    try {
      const { sessionId, label } = resolveWakeTarget(wakeTo)
      if (!sessionId) { log(`L2 wake miss: no session for "${label}"`); return false }
      const sc = sessionCtrlSvc()
      if (!sc?.resolveAgent) { log('L2 wake failed: sessionController unavailable'); return false }
      const resolved = await sc.resolveAgent(sessionId)
      if ('error' in resolved) { log(`L2 wake failed: ${resolved.error?.message}`); return false }
      const agent = resolved.agent
      // text 由 target.render 产出完整结构化通知; 这里不再加前缀 (原 'detected' 前缀已移入 render)
      const text = summary
      const wakeMentions = resolveWakeMentions(wakeTo)
      const isDshSession = wakeTo?.kind === 'session'
      const message = createUserMessageLike({
        content: [{ type: 'text', text }],
        // senderSessionId 是 ds-bot 渲染的硬前提, 不是可选元数据:
        //   ds-bot 的 isRelayContext() 要求 typeof senderSessionId === 'string',
        //   缺失时该消息【既不进 relays 也不进 texts2】—— 正文完全不进渲染树,
        //   界面上只剩消息提醒气泡。2026-11-11 实测确认。
        //   roster 里查不到这个 id 时会回退到 senderName, 所以值本身随意, 非空即可。
        // role 必须是 'post'（不是 'request'）。
        // ds-bot 的群轮次只看三种来源能「开一轮」：kind=user、kind=schedule、kind=bot 且
        // role ∈ {post,kickoff,goal}（groups.js 的 opens() 谓词）。而只有 role='post' 的 bot 消息
        // 才会被塞进 relay 队列（turns.js 的 queueRoomMessage 前置条件）。
        // 用 'request' 时：消息进了群会话，但 opens() 判假 → 合成中转直接 finish(stop) →
        // 我们看到的「空 assistant 消息」，群里永远没人被叫到（2026-11-15 实测 32/32）。
        // 这不是改 ds-bot，而是按它已经公开的契约投递。
        // 私聊同样必须是 'post'（2026-11-16 实测，22 条唤醒全踩）：
        //   ① 渲染：parts.js 的 displayItems 只把 role='post' 的 bot 消息画成正文气泡；
        //      其余角色（request/reply/...）只画一行 "Message from 分层智能体"，正文不可见，
        //      点开走 state.exchanges 也查不到（那本账只有 ds-bot 自己的 deliver 会记）。
        //   ② 更严重的是回复一起消失：role='request' 命中 turns.js 的 expectsReply()
        //      → claimTrigger() 把那一轮写进 state.exchangeTurns → displayItems 的 hidden
        //      把该轮所有 assistant/message 全部丢弃。实测 part 6 里 22 次唤醒、12 个轮次
        //      被标记，12 条回复没在界面上出现过。
        //   改成 'post' 后两条同时消失：画成气泡 + 不标记交换轮，回复照常显示。
        // source.mentions 决定「这一投叫醒谁」，必须真写进去：
        //   ds-bot groups.js openingCall() 对 bot 发的 post 只有一条路能选出 speaker——
        //   mentionsOf() 返回的 source.mentions.ids；返回 undefined 时直接 at([], 'visible')，
        //   谁都不叫。正文里的 '@名字' 只是文本，openingSpeakers 永远不解析它
        //   （源码注释原话：ordinary Bot replies never parse body @Name into new wakes）。
        // 2026-12-01 实测：research-options 的头部写着 @前沿研究 @策略研究、两个 id 都在群内，
        // 群账本却是 anchor(662) → round(from 662, to 662, passed [], 80ms) —— 开了就收，0 人发言。
        // 普通 DSH 会话不属于 ds-bot 的 relay 协议：用 DSH 标准 user message source，
        // 不携带 roomId/mentions/role:post 等 ds-bot 专用字段。
        source: isDshSession
          ? { kind: 'user' }
          : { kind: 'bot', form: 'relay', role: 'post', exchangeId: randomUUID(), senderName: '分层智能体', senderSessionId: 'reflex-l1', roomId: sessionId, hop: 0, ...(wakeMentions !== undefined ? { mentions: wakeMentions } : {}) },
      })
      // 投递方式: followup 是排队(当前回合跑完才读), steer 是插话(打断当前回合立刻读)。
      // 缺省 followup —— 不打断正在进行的活。实时流(target 声明 wakeMode:"steer")才插话:
      // 实测(2026-11-19) 一轮长任务里三条实时转写唤醒排队 3~13 分钟才被读到,
      // 对"实时"来说瓶颈不在链路, 在轮次。
      const preferSteer = String(mode ?? '').toLowerCase() === 'steer'
      if (preferSteer && agent?.steer) agent.steer(message)
      else if (agent?.followup) agent.followup(message)
      else if (agent?.steer) agent.steer(message)
      else { log('L2 wake failed: agent has no followup/steer'); return false }
      log(`L2: woken "${label}" (${sessionId}) via sessionController`)
      return true
    } catch (e) {
      log(`L2 wake error: ${e.message}`)
      return false
    }
  }

  // ---------- L0: 数据源采集 (内置 builtin + 自动扫描的脚本源) ----------
  // collector 契约:
  //   - builtin: { builtin: async () => [facts...] }   JS 内联实现 (稳定/低延迟源)
  //   - script:  { cmd: 'path/to/script.sh' }          外部脚本, stdout 每行一个 JSON fact
  // fact 形如 { source?, metric, raw, meta? }; source 缺省用源名; ts 缺省由 collectOnce 补
  //
  // 脚本源自动发现: 插件启动时扫描 <collectorsDir> (默认 REFLEX_HOME/collectors/), 每个 *.sh 自动注册为源,
  // 源名 = 脚本文件名(去 .sh)。加一个脚本源 = 丢脚本到此目录即可 (文件存在即启用),
  // 【不需要】写进 profile 的 l0.sources、不需要重启; 去掉脚本或加 <name>.paused 即停。
  // 可选命名 companion 文件 <script>.env.json 提供该脚本源的 {intervalMs, env} 覆盖。
  const collectorsDir = cfg.l0.collectorsDir ?? join(cfg.l0.homeDir, 'collectors')
  const BUILTIN_SOURCES = {
    disk: {
      builtin: async () => {
        const { stdout } = await execFileP('df', ['-k', '/System/Volumes/Data'])
        const line = stdout.trim().split('\n')[1]?.trim().split(/\s+/)
        if (!line) return []
        const [, totalKb, usedKb, availKb] = line.map(Number)
        return [{
          source: 'disk', metric: 'data-volume',
          raw: {
            availableGB: +(availKb / 1048576).toFixed(2),
            usedPct: Math.round((usedKb / totalKb) * 100),
            totalGB: +(totalKb / 1048576).toFixed(2),
            usedGB: +(usedKb / 1048576).toFixed(2),
          },
          meta: { volume: '/System/Volumes/Data' },
        }]
      },
    },
    cpu: {
      builtin: async () => {
        const { stdout } = await execFileP('ps', ['-A', '-o', '%cpu='])
        const procs = stdout.trim().split('\n').map(Number).filter(n => Number.isFinite(n))
        const load1 = Math.round(loadavg()[0] * 100) / 100
        const top = procs.slice().sort((a, b) => b - a)[0] ?? 0
        return [{
          source: 'cpu', metric: 'load',
          raw: { load1, procCount: procs.length, topProcCpu: Math.round(top * 100) / 100 },
          meta: { scope: 'host' },
        }]
      },
    },
  }
  // 扫描脚本源: <collectorsDir>/<name>.sh → source "<name>"
  //   可选 <name>.env.json    → {intervalMs,env,timeoutMs} 覆盖运行参数
  //   可选 <name>.schema.json → 自描述字段, 进 manifest 供 L2 发现 (加源无需改插件代码)
  const SCRIPT_SOURCES = {}
  const SCRIPT_SCHEMAS = {}
  const SOURCES = { ...BUILTIN_SOURCES }   // 脚本源由 scanScriptSources() 动态并入 (可热重扫)

  function scanScriptSources() {
    // 可重入: 先清旧脚本条目再按目录现状重建 (内置源 BUILTIN_SOURCES 不受影响)。
    // 供 refreshDiscovery() 在目录变化时调用 —— 新脚本源落盘即生效, 无需重启。
    for (const k of Object.keys(SCRIPT_SOURCES)) delete SOURCES[k]
    for (const k of Object.keys(SCRIPT_SOURCES)) delete SCRIPT_SOURCES[k]
    for (const k of Object.keys(SCRIPT_SCHEMAS)) delete SCRIPT_SCHEMAS[k]
    try {
      if (existsSync(collectorsDir)) {
        for (const f of readdirSync(collectorsDir)) {
          if (!f.endsWith('.sh')) continue
          const name = f.slice(0, -3)
          // <name>.paused 即停：此前只有注释承诺、代码没实现（加文件无效）。
          if (existsSync(join(collectorsDir, `${name}.paused`))) continue
          const def = { cmd: join(collectorsDir, f), intervalMs: cfg.l0.scriptIntervalMs ?? 60_000 }
          const envFile = join(collectorsDir, `${name}.env.json`)
          if (existsSync(envFile)) {
            try { Object.assign(def, JSON.parse(readFileSync(envFile, 'utf8'))) } catch (e) { log(`collector env ${envFile} parse fail: ${e.message}`) }
          }
          const schemaFile = join(collectorsDir, `${name}.schema.json`)
          if (existsSync(schemaFile)) {
            try { SCRIPT_SCHEMAS[name] = JSON.parse(readFileSync(schemaFile, 'utf8')) } catch (e) { log(`collector schema ${schemaFile} parse fail: ${e.message}`) }
          }
          SCRIPT_SOURCES[name] = def
        }
      }
    } catch (e) { log(`scan collectors fail: ${e.message}`) }
    Object.assign(SOURCES, SCRIPT_SOURCES)
  }
  scanScriptSources()
  if (Object.keys(SCRIPT_SOURCES).length) log(`L0: auto-discovered script sources: [${Object.keys(SCRIPT_SOURCES).join(',')}]`)

  // ---------- 脚本驱动的 L1 target ----------
  // 与 collector 同构: <targetsDir>/<name>.sh 自动注册为 target, 配置 l1.targets 启用。
  // 职责分界 —— 这是本设计的关键:
  //   脚本负责【判定 + 条目内容】: 从 stdin 拿本轮新事实 → 组装 context → 调 SemIf → 判定 → 产出条目
  //   插件负责【投递纪律】  : 指纹去重、冷却、minIntervalMs 节流、pending 累积合并、排版信封、投递
  //   信封(heading/编号/合并说明/L0入口)必须由插件排: "其中 N 条为冷却期累积"这类信息来自跨轮统计,
  //   脚本根本不知道; 而且信封对所有 target 是同一套, 复制进脚本必然漂移。
  // 契约: stdin 收到本轮新事实(JSONL); stdout 输出一行 JSON; 无输出=本轮不唤醒; 非 0 退出=记 failed
  //   { wake, reason, fingerprint, header?, scanned?, items?: [{id,title,body}] }  或 { notice } 全权模式
  const targetsDir = cfg.l1.targetsDir ?? join(cfg.l0.homeDir, 'targets')
  // targets/ 与 tools/ 同样只从统一目录读, 插件包不内置 (与 collectors 同因)。
  // 判定脚本、回执脚本这些是使用者自己的口径与渠道, 不属于插件。

  const SCRIPT_TARGETS = {}
  function scanScriptTargets() {
    // 可重入: 先清旧条目再按目录现状重建 (供 refreshDiscovery 热加载)
    for (const k of Object.keys(SCRIPT_TARGETS)) delete SCRIPT_TARGETS[k]
    try {
      if (existsSync(targetsDir)) {
        for (const f of readdirSync(targetsDir)) {
          if (!f.endsWith('.sh')) continue
          const name = f.slice(0, -3)
          // <name>.paused 即停（与采集源同一约定）
          if (existsSync(join(targetsDir, `${name}.paused`))) continue
          const def = { target: name, type: 'script', cmd: join(targetsDir, f), displayName: name, timeoutMs: 120_000 }
          const envFile = join(targetsDir, `${name}.env.json`)
          if (existsSync(envFile)) {
            try { Object.assign(def, JSON.parse(readFileSync(envFile, 'utf8'))) } catch (e) { log(`target env ${envFile} parse fail: ${e.message}`) }
          }
          // 缺省唤醒闸门: 存在同名采集源 → 'auto'(跟随其采集间隔, 即每轮采集最多叫醒一次); 否则 0(不限制)
          if (def.minIntervalMs === undefined) def.minIntervalMs = SCRIPT_SOURCES[name] ? 'auto' : 0
          SCRIPT_TARGETS[name] = def
        }
      }
    } catch (e) { log(`scan targets fail: ${e.message}`) }
  }
  scanScriptTargets()
  if (Object.keys(SCRIPT_TARGETS).length) log(`L1: auto-discovered script targets: [${Object.keys(SCRIPT_TARGETS).join(',')}]`)


  // ---------- L0: 序列化存储 (JSONL, 按 source 隔离) ----------
  // 结构: <storeDir>/<source>/<YYYY-MM-DD>.jsonl — 各源独立目录, 便于读隔离/独立保留策略/敏感源(diff 权限)
  // 启动时迁移: 旧 root 混合文件 (*.jsonl) 按 source 拆分进各自子目录
  function migrateLegacyStore() {
    try {
      const rootFiles = existsSync(cfg.l0.storeDir) ? readdirSync(cfg.l0.storeDir).filter(f => f.endsWith('.jsonl')) : []
      for (const f of rootFiles) {
        const lines = readFileSync(join(cfg.l0.storeDir, f), 'utf8').split('\n').filter(Boolean)
        for (const line of lines) {
          try {
            const o = JSON.parse(line)
            const srcDir = join(cfg.l0.storeDir, o.source || 'unknown')
            mkdirSync(srcDir, { recursive: true })
            appendFileSync(join(srcDir, f), line + '\n')
          } catch {}
        }
        // 迁移后删除旧混合文件 (仅当确实写入了子目录)
        unlinkSync(join(cfg.l0.storeDir, f))
        log(`L0: migrated legacy ${f} → per-source dirs`)
      }
    } catch (e) { log(`migrate legacy fail: ${e.message}`) }
  }
  migrateLegacyStore()

  let factCounter = 0
  function appendFact(fact) {
    const date = new Date(fact.ts).toISOString().slice(0, 10)
    const srcDir = join(cfg.l0.storeDir, fact.source || 'unknown')
    try { mkdirSync(srcDir, { recursive: true }) } catch {}
    const file = join(srcDir, `${date}.jsonl`)
    const row = { id: `fact-${randomUUID().slice(0, 8)}`, seq: ++factCounter, ...fact, ...(fact.raw ? { raw: fact.raw } : {}) }
    appendFileSync(file, JSON.stringify(row) + '\n')
    return row
  }

  // ---------- L0: 自描述 manifest (让 L2 自主发现/访问 L0) ----------
  // 职责边界: 配置(启用哪些源)在 cordis.patch.yml 声明; manifest 只是 L0 的【发现层】——
  // 列出可用源与 schema, 供 L2 知道"能查什么、怎么查"。不镜像配置状态(enabled 不属于这里)。
  function writeManifest() {
    try {
      const sourceSchema = {
        disk:  { metric: 'data-volume', fields: { availableGB: '可用GB', usedPct: '使用率%', totalGB: '总量GB', usedGB: '已用GB' } },
        cpu:   { metric: 'load', fields: { load1: '1分钟负载', procCount: '进程数', topProcCpu: '最高进程CPU%' } },
        uptime:{ metric: 'uptime', fields: { seconds: '运行秒数', sinceBoot: '开机epoch' } },
        net:   { metric: 'traffic', fields: { iface: '接口', inBytes: '收字节累计', outBytes: '发字节累计' } },
        mail:  { metric: 'new-email', fields: { id: '邮件id', timeMs: '时间', subject: '标题', from: '发件人', labels: '标签' } },
      }
      const schema = {
        fact: {
          layout: '<storeDir>/<source>/<YYYY-MM-DD>.jsonl', eachLine: 'JSON 对象',
          fields: { id: 'string', seq: 'number(处理顺序)', ts: 'epoch ms', source: 'string(数据源)', metric: 'string', raw: 'object(源原始值)', meta: 'object(可选)' },
        },
        // 可用源及其 schema (发现层; 是否启用见配置, 不在此)
        // builtin 源用内联表; 脚本源优先读 <name>.schema.json 自描述, 否则 null
        sources: Object.keys(SOURCES).map(src => ({ source: src, type: SOURCES[src].builtin ? 'builtin' : 'script', schema: sourceSchema[src] ?? SCRIPT_SCHEMAS[src] ?? null })),
        cursorPath: join(dirname(cfg.l0.storeDir), 'cursor.json'),
        lastWakePath: join(dirname(cfg.l0.storeDir), 'last-wake.json'),
        // L1 监控目标 (发现层): 让 L2 知道"除了 facts 之外, 还有哪些 target 在盯着"
        l1Targets: Object.keys(ALL_TARGETS).map(k => ({
          target: k,
          type: ALL_TARGETS[k].isScript ? 'script' : 'builtin',
          name: ALL_TARGETS[k].name ?? k,
          minIntervalMs: ALL_TARGETS[k].minIntervalMs ?? 0,
          evalIntervalMs: ALL_TARGETS[k].evalIntervalMs ?? null,
        })),
        queryTips: [
          'list sources: ls <storeDir>/',
          'source disk: tail -1 <storeDir>/disk/{today}.jsonl',
          'source mail: tail -1 <storeDir>/mail/{today}.jsonl',
          'timeline: cat <storeDir>/*/*.jsonl',
        ],
      }
      writeFileSync(join(cfg.l0.storeDir, 'manifest.json'), JSON.stringify({ updatedAt: Date.now(), storeDir: cfg.l0.storeDir, schema }, null, 2))
    } catch (e) { log(`manifest write fail: ${e.message}`) }
  }

  // 每个脚本源按【自己的】intervalMs 节流 (来自 collectors/<name>.env.json)。
  // 注意: 这个字段以前只被存进 SCRIPT_SOURCES 却从未在采集循环里生效 ——
  // 所有脚本源实际都按 l0.intervalMs(默认 60s) 跑, 浏览器类源(feed-timeline)会被拉到
  // 每分钟启停一次 Chrome, 既费资源又容易被目标站限流。这里补上。
  const lastCollectAt = {}
  // 同一源的采集正在跑时，下一拍（尤其是 live-asr 的 250ms 快车道）不能再起一份：
  // 两份会读同一个 offset、各写一份 facts，并争抢 seen-*.json.tmp。
  const collecting = new Set()
  // 两阶段 offset 的 ack：collector 把候选状态写 <seen>.next，插件只有在
  // facts 全部 append 成功后写这个 ack；collector 下次启动才提升 .next（见 ADR-001）。
  function collectorAckPath(src) {
    return join(cfg.l0.homeDir, '.collector-acks', src)
  }
  function markCollectorAck(src) {
    try {
      const p = collectorAckPath(src)
      mkdirSync(dirname(p), { recursive: true })
      writeFileSync(p, String(Date.now()))
    } catch (e) { log(`collector ack write fail ${src}: ${e.message}`) }
  }
  // opts.scheduled: 由自适应调度节拍传 true —— 那时才按每个源自己的 intervalMs 门控。
  // 手工/测试直接调用 collectOnce() 不带该参数, 行为与改动前一致(每次都采),
  // 否则「跑一轮」这件事在测试里会随时序随机变空转。
  async function collectOnce(opts = {}) {
    const gated = !!opts.scheduled
    refreshDiscovery()                 // 新脚本源落盘即生效 (目录签名门控, 空载近零成本)
    const ts = Date.now()
    let count = 0
    // 启用集 = 配置声明(内置/显式脚本) ∪ 已发现的脚本源 (drop-in: 落盘即采集)
    const enabled = new Set(cfg.l0.sources)
    for (const name of Object.keys(SCRIPT_SOURCES)) enabled.add(name)
    for (const src of enabled) {
      const c = SOURCES[src]
      if (!c) continue
      // 声明了【比节拍更长】的独立间隔的源才额外节流 ——
      // 扫描循环给每个脚本源都塞了默认 intervalMs(= scriptIntervalMs), 若不加这个比较,
      // 默认值恰好等于节拍时会被反复跳过(抖动导致 60s 的源变成 120s 跑一次)。
      // 启动后 lastCollectAt 为空 → 首轮立即采一次。
      // 每个源按【自己声明的】intervalMs 跑: 比全局节拍慢(浏览器类)靠这里降频,
      // 比全局节拍快(live-asr 这类流式源)靠这里提速 —— 调度节拍 computeTickMs 会自动降到最小间隔。
      // 95% 容差: 节拍抖动时 60s 的源不会因为差 20ms 被推到 120s(旧实现用
      // 「> 全局节拍才生效」绕开同一个问题, 但那一绕也让快速源永远快不起来)。
      const everyMs = (c.intervalMs ?? 0) > 0 ? c.intervalMs : (cfg.l0.intervalMs ?? 60_000)
      if (gated && everyMs && ts - (lastCollectAt[src] ?? 0) < Math.floor(everyMs * 0.95)) continue
      if (collecting.has(src)) continue
      collecting.add(src)
      lastCollectAt[src] = ts
      try {
        let rows
        if (c.builtin) {
          rows = await c.builtin()
        } else if (c.cmd) {
          rows = await runScriptCollector(c, src)
        } else { continue }
        for (const r of rows) appendFact({ ts, ...r })
        // appendFact 全部成功后才确认；失败/超时/崩溃时不写 ack，collector 会从旧 offset 重放。
        if (c.cmd) markCollectorAck(src)
        count += rows.length
      } catch (e) { log(`L0 ${src} failed: ${e.message}`) }
      finally { collecting.delete(src) }
    }
    if (count) log(`L0: +${count} fact(s)`)
    return count
  }

  // 脚本驱动的 collector: 运行 cmd, 解析 stdout 每行一个 JSON fact
  // 用 bash -c 执行, 并注入自定义 CA 证书与完整 PATH (受控服务依赖, 否则 TLS 失败)
  //
  // ---------- 密钥: 自己读密钥库(见 scriptEnv 的说明) ----------
  // 格式与 ds-bot 的密钥库一致: { secrets: [ {name, value, scope, ...} ] }
  // 只按白名单取, 不把整库递给脚本。
  let secretsCache = { at: 0, values: new Map() }
  let warnedNoJevKey = false
  function loadSecrets() {
    const now = Date.now()
    if (now - secretsCache.at < 30_000) return secretsCache.values   // 30s 缓存: 别每轮都读盘
    const values = new Map()
    // 1) .credentials.yaml 的 refs 段 —— 只做极简解析, 不引 yaml 依赖:
    //    该段是扁平的 "KEY: value" 列表, 取白名单内的键即可。多行/引号也顺手处理。
    try {
      if (existsSync(cfg.credentialsFile)) {
        const text = readFileSync(cfg.credentialsFile, 'utf8')
        let inRefs = false
        for (const raw of text.split('\n')) {
          const line = raw.replace(/\s+$/, '')
          if (!line || line.trimStart().startsWith('#')) continue
          if (/^refs:\s*$/.test(line)) { inRefs = true; continue }
          if (inRefs && /^\S/.test(line)) break                    // 缩进结束, 离开 refs 段
          if (!inRefs) continue
          const m = /^\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/.exec(line)
          if (!m) continue
          const name = m[1]
          if (!cfg.secretAllow.includes(name)) continue     // 白名单之外一律不碰
          let v = m[2].trim()
          if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) {
            v = v.slice(1, -1)
          }
          if (v) values.set(name, v)
        }
      }
    } catch (e) {
      log(`凭据文件读取失败 ${cfg.credentialsFile}: ${e.message}`)
    }
    // 2) ds-bot 的密钥库(有则以它为准, 因为那是用户显式通过安全卡片存的)
    try {
      if (existsSync(cfg.secretsFile)) {
        const parsed = JSON.parse(readFileSync(cfg.secretsFile, 'utf8'))
        for (const entry of Array.isArray(parsed?.secrets) ? parsed.secrets : []) {
          const name = String(entry?.name ?? '')
          if (!name || typeof entry.value !== 'string') continue
          if (!cfg.secretAllow.includes(name)) continue
          if (entry.value.trim()) values.set(name, entry.value)
        }
      }
    } catch (e) {
      log(`密钥库读取失败 ${cfg.secretsFile}: ${e.message}`)
    }
    secretsCache = { at: now, values }
    return values
  }
  function secretValue(name) {
    if (!cfg.secretAllow.includes(name)) return undefined
    const v = loadSecrets().get(name)
    return typeof v === 'string' && v.trim() ? v : undefined
  }

  // 解包 volatile 字段。
  // ⚠️ 声明了 .volatile() 的字段在运行时不是裸值, 而是 `Volatile<T>` 取值器 ——
  //    官方写法是 `this.config.provider.get()`。直接当字符串用会静默出错:
  //    `cfg.backend === 'jev'` 永远 false, 于是"切后端"看起来配了却不生效,
  //    而且不报任何错。这里统一解包, 兼顾未标 volatile 的字段(仍是裸值)。
  function unwrap(v, fallback) {
    if (v === undefined || v === null) return fallback
    if (typeof v === 'object' && typeof v.get === 'function') {
      try { return v.get() ?? fallback } catch { return fallback }
    }
    return v
  }

  // 决策后端的唯一读取点。'' = 未配置(沿用 target 自己的默认 semif)。
  // 早先用三处各自的 trim 读同一字段: scriptEnv 注入环境变量、semifScoreBatch 分流、
  // 日志标签 —— 三份实现必然漂移, 所以收敛到这里。
  function configuredBackend() {
    return String(unwrap(cfg.backend, '') ?? '').trim()
  }

  // 脚本运行的公共环境: 统一目录 / 自定义 CA(只透传) / 完整 PATH / SemIf 打分脚本位置
  // (GUI 子进程 PATH 可能精简, 不补会导致 helper / 受控服务的 TLS 失败)
  //
  // 密钥注入: 这里【必须自己读】密钥库, 不能指望 process.env 里已经有。
  // ds-bot 把密钥注册进 DSH 的 shellEnv 服务(按需解析, 只对 DSH 的 bash 工具有效),
  // 而本插件是用 spawn 直接起子进程 —— 实测 process.env 里 DSH_SECRET_* 为 0 个。
  // 不自己读的话, REFLEX_JEV_API_KEY 永远是空的, 切到托管 Jev 必然失败。
  function scriptEnv(extra) {
    // 不内置任何平台专有的 CA 文件名 —— 需要自定义 CA 的环境在宿主侧设好
    // SSL_CERT_FILE / CURL_CA_BUNDLE / REQUESTS_CA_BUNDLE 即可, 这里只做透传兜底。
    const env = {
      ...process.env,
      REFLEX_HOME: cfg.l0.homeDir,
      // 标记"这次是插件在采集" —— 采集器据此区分正常采集与手工跑(排障)。
      // 手工跑的输出只进终端、不会成为 facts, 若它也写去重表, 那批邮件就被
      // 永久标记为已见、再也等不到 facts(实测踩过, 见 mail.sh 的 dry-run 分支)。
      REFLEX_PLUGIN_INVOKED: '1',
      PATH: `/usr/local/bin:/opt/homebrew/bin:/bin:/usr/bin:/sbin:/usr/sbin:${process.env.HOME}/.local/bin:${process.env.PATH ?? ''}`,
      // target 脚本要调 SemIf 时用它, 不必写死路径
      // 默认走影子包装: 真实打分不变(REFLEX_SHADOW_REAL=run_score.sh), 但全量分数(含阈值以下)
      // 落盘 shadow/ 供阈值拟合/回放/A-B。防递归由 wrapper 自带; 保留策略见 shadow_record.py。
      // ⚠️ tuning.skillDir 默认已含 /scripts(defaults 处), 再拼一层会得到 scripts/scripts
      // (2026-10-24 事故: ai-policy/edu-policy 判定层因此瘫痪 10h; 回归 tests/reflex-semif-degrade-regress.py)
      REFLEX_SEMIF_RUN: join(cfg.tuning.skillDir, 'shadow-semif.sh'),
      REFLEX_SHADOW_REAL: join(cfg.semif.skillDir, 'scripts', 'run_score.sh'),
      // 常驻打分器开关 (shadow wrapper 读): '1' 先试常驻、失败回退直调; '0' 完全直调。
      REFLEX_SEMIF_RESIDENT: cfg.l1.semifResident === false ? '0' : '1',
      // 调优工具目录 (shadow 包装 / 唤醒策略库), 随插件 skill 部署
      REFLEX_TUNING_DIR: cfg.tuning.skillDir,
      ...(extra ?? {}),
    }
    // CA 变量只在【真的有值】时才注入。空字符串不是"没设置": Node/OpenSSL 会把它当成
    // 「CA 文件路径 = ""」→ 所有 TLS 握手失败 → fetch failed。而这个失败发生在子进程里,
    // 表现成"某个 target 脚本一调 HTTPS 就挂, 手工跑又正常"(2026-11-19 实测, jev 打分整条静默失效)。
    const caFile = process.env.SSL_CERT_FILE || process.env.CURL_CA_BUNDLE || process.env.REQUESTS_CA_BUNDLE || ''
    if (caFile) {
      env.SSL_CERT_FILE = caFile
      env.CURL_CA_BUNDLE = caFile
      env.REQUESTS_CA_BUNDLE = caFile
    } else {
      for (const k of ['SSL_CERT_FILE', 'CURL_CA_BUNDLE', 'REQUESTS_CA_BUNDLE']) delete env[k]
    }
    // 决策后端: 只在显式配了才注入 —— 不配就别动, 让 target 自己的默认(semif)生效。
    // 注意 'semif' 也要注入: 它是"从默认切回本地"的显式选择。
    const backend = configuredBackend()
    if (backend) env.REFLEX_DECIDE_BACKEND = backend
    if (backend === 'jev' || backend === 'jevlocal') {
      env.REFLEX_JEV_BASE_URL = String(unwrap(cfg.jevBaseUrl, '') ?? '')
      env.REFLEX_JEV_MODEL = String(unwrap(cfg.jevModel, '') ?? '')
      const key = secretValue('JEV_API_KEY')
        ?? secretValue('REFLEX_JEV_API_KEY')
        ?? secretValue('TYPESAFE_API_KEY')
      // jev 打分器路径：shadow-semif.sh 按它分流（脚本 target 的 shadow / 回放 / A/B 都靠它）
      env.REFLEX_JEV_SCORE = join(__dirname, 'jev-score.mjs')
      if (key) {
        env.REFLEX_JEV_API_KEY = key
      } else if (!warnedNoJevKey) {
        warnedNoJevKey = true
        log('决策后端=%s 但没找到密钥(找过 %s 的 refs) —— 判定会因缺 key 失败。'
          + '存法: 把 JEV_API_KEY 写进凭据文件的 refs 段(或聊天里用 request_secret)',
          backend, cfg.credentialsFile, cfg.secretAllow.join('/'))
      }
    }
    return env
  }

  async function runScriptCollector(c, src) {
    const { stdout } = await execFileP('/bin/bash', [c.cmd], {
      timeout: (c.timeoutMs ?? 20_000),
      env: scriptEnv({
        ...(c.env ?? {}),
        REFLEX_SOURCE_NAME: src,
        REFLEX_ACK_FILE: collectorAckPath(src),
      }),
    })
    const rows = []
    for (const line of stdout.split('\n')) {
      const t = line.trim()
      if (!t) continue
      try {
        const o = JSON.parse(t)
        rows.push({ source: o.source ?? src, metric: o.metric ?? 'default', ...(o.raw !== undefined ? { raw: o.raw } : {}), ...(o.meta ? { meta: o.meta } : {}) })
      } catch { /* 忽略非 JSON 行 */ }
    }
    return rows
  }

  // 跑子进程并把 input 写进 stdin —— 异步 execFile 不支持 input 选项, 所以用 spawn 自己接
  function runWithStdin(cmd, args, input, { timeoutMs, env }) {
    return new Promise((resolve, reject) => {
      // detached: 让 bash 成为进程组组长；超时杀整组，避免后代进程继续持有管道
      // 把 Promise 拖到远超 timeoutMs（2026-12-28 实测 target 超时后仍等 5s）。
      const detached = process.platform !== 'win32'
      const child = spawnImpl(cmd, args, { env, detached })
      let out = '', err = '', timedOut = false, settled = false
      let timer = null, hardTimer = null
      const finish = (fn, value) => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        if (hardTimer) clearTimeout(hardTimer)
        fn(value)
      }
      const killGroup = () => {
        try {
          if (detached && child.pid) process.kill(-child.pid, 'SIGKILL')
          else child.kill('SIGKILL')
        } catch {
          try { child.kill('SIGKILL') } catch {}
        }
      }
      timer = setTimeout(() => {
        timedOut = true
        killGroup()
        // 万一仍有继承管道的进程，保证判定在有限时间内返回；调用方 fail-open 或重试。
        hardTimer = setTimeout(() => finish(reject, new Error(`timeout after ${timeoutMs}ms`)), 500)
      }, timeoutMs)
      child.stdout.on('data', d => { out += d })
      child.stderr.on('data', d => { err += d })
      child.on('error', e => finish(reject, e))
      child.on('close', code => {
        if (timedOut) return finish(reject, new Error(`timeout after ${timeoutMs}ms`))
        if (code !== 0) {
          const tail = err.trim().split('\n').filter(Boolean).pop() ?? ''
          return finish(reject, new Error(`exit ${code}${tail ? `: ${tail}` : ''}`))
        }
        finish(resolve, { stdout: out, stderr: err })
      })
      child.stdin.on('error', () => {})   // 脚本不读 stdin 时忽略 EPIPE
      child.stdin.end(input)
    })
  }

  // 脚本 target: 本轮新事实(JSONL)喂 stdin → 读回一行 JSON 决策; 无输出/无内容 = 本轮不唤醒
  async function runScriptTarget(t, facts) {
    const input = facts.length ? facts.map(f => JSON.stringify(f)).join('\n') + '\n' : ''
    const { stdout } = await runWithStdin('/bin/bash', [t.cmd], input, {
      timeoutMs: t.timeoutMs ?? 120_000,
      env: scriptEnv({
        // 用户画像: 内容类 target 组装 SemIf 决策 context 用 (由 profile patch 的 l1.profile 提供)
        REFLEX_PROFILE: cfg.l1.profile ?? '',
        REFLEX_TARGET: t.target,
        ...(t.env ?? {}),
      }),
    })
    for (const line of stdout.split('\n')) {
      const s = line.trim()
      if (!s) continue
      let o; try { o = JSON.parse(s) } catch { continue }
      if (!o || typeof o !== 'object') continue
      if (o.wake === false) {
        // 脚本跑了但本轮不唤醒: 记一行 —— 否则没命中的轮次完全静默, 排查时看不出 target 是死是活
        const why = typeof o.reason === 'string' ? o.reason
          : (Number.isFinite(o.scanned) ? `扫描 ${o.scanned} 条, 本轮无命中` : null)
        if (why) log(`L1[${t.target}]: ${why}`)
        return null
      }
      const items = Array.isArray(o.items) ? o.items : []
      const notice = typeof o.notice === 'string' && o.notice.trim() ? o.notice : null
      if (!items.length && !notice) return null
      return {
        kind: 'script-target',
        reason: typeof o.reason === 'string' ? o.reason : '脚本判定命中',
        fingerprint: (o.fingerprint && typeof o.fingerprint === 'object') ? o.fingerprint : null,
        header: typeof o.header === 'string' ? o.header : null,
        items, notice,
        notices: notice ? [notice] : [],
        scanned: Number.isFinite(o.scanned) ? o.scanned : 0,
        rounds: 1,
        carried: 0,
      }
    }
    return null
  }

  // 脚本 target 的累积合并: items 按 id 去重、新一轮排在前面; 自由文本 notice 只能整段拼接
  // 单封条目上限（2026-11-18 加）。
  // 起因：安静时段攒了一夜，07:00 一次放出 **87 条**（日志 L1[x-timeline] 22:59/23:00）。
  //       合并此前只做去重，没有上限；本轮实际只判 6 条、命中 1 条，其余全是旧条目。
  // 危害不是"多收了几条"：87 条挤一封后这封失去可读性，读的人要么整封跳过（漏掉真信号），
  //       要么逐条挑（成本从机器转移到人）。而"哪些值得看"本来就是这一层该做完的事。
  // 口径：合并后只留【最新】的 cap 条（next 在前 = 最新，prev 在后 = 较早），
  //       被丢的条数写进信封，不静默截断。cap <= 0 表示不限制。
  const DEFAULT_MAX_ITEMS = 12
  function mergeScriptDecisions(prev, next, cap = DEFAULT_MAX_ITEMS, maxAgeMs = 0) {
    // 暂存(prev)里的条目可以「过期作废」: 流式源(实时转写这类)的旧句子,
    // 十分钟后补投出去没有任何意义, 只会让用户看到早已过去的话。
    // 判据由 target 自己的 env.json 声明 pendingMaxAgeMs; 缺省 0 = 不过期(旧行为)。
    const now = Date.now()
    const stale = (it) => {
      if (!maxAgeMs || maxAgeMs <= 0) return false
      const ts = Number(it?.ts ?? 0)
      // 声明了保鲜期就必须带 ts: 没有时间戳的条目等同于「不知道多旧」——
      // 对实时流, 不知道多旧就是不能投(实测: 老格式条目没有 ts, 于是 12 分钟前的句子照样补投了两次)。
      if (!Number.isFinite(ts) || ts <= 0) return true
      return (now - ts) > maxAgeMs
    }
    const prevAll = prev?.items ?? []
    const expired = prevAll.filter(stale).length
    const prevItems = prevAll.filter(it => !stale(it))
    // pending 合并与 exactDedupe / stateFingerprint 使用同一身份：dedupe_id 优先。
    // 否则共享长页头、id 相同但 contentKey 不同的两道真题会在 pending 合并时丢一道。
    const itemIdentity = (it) => String(it?.dedupe_id ?? it?.id ?? '')
    const prevIds = new Set(prevItems.map(itemIdentity).filter(Boolean))
    const seen = new Set()
    const merged = [...(next?.items ?? []), ...prevItems].filter(it => {
      const id = itemIdentity(it)
      if (!id) return true
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
    const limit = Number.isFinite(cap) ? cap : DEFAULT_MAX_ITEMS
    const over = limit > 0 && merged.length > limit ? merged.length - limit : 0
    const items = over ? merged.slice(0, limit) : merged
    const notices = [...new Set([
      ...(next?.notice ? [next.notice] : []),
      ...(next?.notices ?? []),
      ...(prev?.notices ?? []),
      ...(prev?.notice ? [prev.notice] : []),
    ])]
    if (!items.length && !notices.length) return null
    return {
      kind: 'script-target',
      reason: next?.reason ?? prev?.reason ?? '脚本判定命中',
      header: next?.header ?? prev?.header ?? null,
      fingerprint: null,                       // 合并后交给 stateFingerprint 从 items 重新算
      items, notices,
      scanned: (prev?.scanned ?? 0) + (next?.scanned ?? 0),
      rounds: (prev?.rounds ?? 0) + (next?.rounds ?? 0),   // next 为 null 时(空跑补发)不计轮次
      carried: items.filter(it => prevIds.has(itemIdentity(it))).length,
      expired,
      dropped: over,
      droppedTotal: (prev?.droppedTotal ?? 0) + over,
      maxItems: limit > 0 ? limit : 0,
    }
  }

  // 排版信封 —— 由插件负责, 脚本只出 items[].title/body。
  // "其中 N 条为冷却期累积 / 跨 N 轮扫描" 这类信息来自插件跨轮统计, 脚本不可能知道。
  function renderScriptTarget(displayName, ctx, extra, wakeKey, wakeTo) {
    const items = ctx.items ?? []
    const parts = [`[分层智能体·L1·${displayName}] ${items.length ? `${items.length} 条值得关注` : '需要关注'}`]
    const meta = []
    if (ctx.carried) meta.push(`其中 ${ctx.carried} 条为此前暂存（冷却期或安静时段）`)
    if (ctx.droppedTotal) meta.push(`另有 ${ctx.droppedTotal} 条超出单封上限未列（上限 ${ctx.maxItems || DEFAULT_MAX_ITEMS} 条，保留最新的）`)
    if ((ctx.rounds ?? 1) > 1) meta.push(`跨 ${ctx.rounds} 轮扫描`)
    if (ctx.scanned) meta.push(`累计扫描 ${ctx.scanned} 条`)
    if (meta.length) parts.push(meta.join(' · '))
    if (ctx.header) parts.push(ctx.header)
    if (items.length) {
      parts.push('')
      items.forEach((it, i) => {
        const title = String(it?.title ?? '')
        const body = String(it?.body ?? '')
        if (title) parts.push(`${i + 1}. ${title}`)
        if (body) parts.push(body.split('\n').map(l => (title ? `   ${l}` : l)).join('\n'))
        // 每条 item 自己的打标 key（item 级标签，2026-11-13 加）。
        // 为什么需要：批级 key 只能标「这一批有没有好东西」，而一批 44 条里
        // 可能 1 条有用 43 条垃圾 —— 标成 1 就把 43 条垃圾记成正例特征。
        // 实测（47 条 item 级人工标签）：批级标签拟合出的阈值对 item 级
        // 分类几乎无区分力（正例均分 0.934 / 负例 0.918，差 0.016）。
        // 只有每条的 key 独立落盘，标签才能和 item 分数对齐。
        const itemKey = it?.wakeKey
        if (itemKey) parts.push(`   [标这条: \`wake_label ${itemKey} 1\` · \`wake_label ${itemKey} 0\`]`)
        parts.push('')
      })
    }
    const notices = ctx.notices ?? (ctx.notice ? [ctx.notice] : [])
    notices.forEach((nt, i) => {
      if (notices.length > 1) parts.push(`── 冷却期内累积的第 ${i + 1} 段 ──`)
      parts.push(nt)
      parts.push('')
    })
    if (extra) parts.push(extra)
    parts.push(`请评估并决策是否需要处理。需要更多数据时, L0 数据源入口: ${cfg.l0.storeDir}/manifest.json`)
    // 打标提示已全部下移到每条 item（见上方 forEach）。批级打标（wake_key 整批哈希）
    // 于 2026-11-13 移除：实测 107 条 item 标签对 8 条批级，批级已被取代；且批级
    // 语义是「这批里有没有好东西」，会把批内垃圾记成正例特征。唤醒级「这次好不好」
    // 由 wake_ledger 从日志+会话反推，不需人工再标一遍。
    let text = parts.join('\n')
    // 投进群且配了叫醒名单时：
    //   ① 正文里会被群解析成「叫醒」的 @ 必须转义（条目正文也可能带成员名）；
    //   ② 我们自己插的那行 @当前名 保持 ASCII @。
    // 顺序不能反：先转义正文、再拼叫醒行，否则自己那行也会被转义掉。
    if (wakeTo && wakeTo.kind === 'group' && (wakeTo.mentions?.length ?? 0)) {
      const members = groupMemberMap()[wakeTo.name] ?? []
      const byId = new Map(members.map((m) => [m.id, m.name]))
      const found = []
      const missing = []
      for (const id of wakeTo.mentions) {
        const nm = byId.get(id)
        if (nm) found.push(nm)
        else missing.push(id)
      }
      const applied = applyGroupMentions(text, botTargets().map((b) => b.name), found, missing)
      if (applied.escaped) log(`render ${displayName}: 转义正文 @ ${applied.escaped} 处（避免误叫醒）`)
      text = applied.text
    }
    return text
  }

  // ---------- L1: 增量读事实 (持久化游标 cursor.json, 跨重启不重读历史) ----------
  // 游标按 source 隔离: cursor = { <source>: { file, line } } — 各源独立消费位置
  const cursorPath = join(dirname(cfg.l0.storeDir), 'cursor.json')
  let cursor = {}
  try { if (existsSync(cursorPath)) cursor = JSON.parse(readFileSync(cursorPath, 'utf8')) ?? {} } catch (e) { log(`cursor read fail: ${e.message}`) }
  function saveCursor() { try { writeFileSync(cursorPath, JSON.stringify(cursor)) } catch (e) { log(`cursor write fail: ${e.message}`) } }

  // 返回 (facts, next: {src → {file, line}}) —— 每个源各自读到哪里; 不修改游标
  // (由调用方在决策后 advanceCursor)。存储: <storeDir>/<source>/<date>.jsonl。
  //
  // ⚠️ 游标必须【一个源一个】。曾经这里只记"最后一个有新行的源"的位置, 后果:
  //   disk/swap 这种每分钟产出的源永远轮不到推进, 每轮把历史全量重投一遍; 数组末尾
  //   .slice(-100) 一截, 排在字母表前面的源(cpu-top / jira-my-tasks)永远进不了批次 ——
  //   它们的 target 一次都没跑过, 是最难发现的那种死代码(2026-10-16 实测: cpu-load 与
  //   release-progress 从未被调用过)。见 tests/test-facts-cursor.mjs。
  const MAX_FACTS_PER_ROUND = 1000   // 安全网, 不是节流阀: 正常一轮只有几条, 见上面注释
  function readNewFacts() {
    // out 里带上位置: 截断时游标只能推进到【被返回的】最后一条, 不能越过没返回的。
    // 2026-11-19 实测: 单次读入 2500 条时, 旧实现只返回最后 1000 条却把游标推到 2500,
    // 前 1500 条被标记已消费、永远不再被读到(复现脚本: debug-nex/repro-bulk-truncation.mjs)。
    const out = []
    const dir = cfg.l0.storeDir
    try {
      const srcDirs = (existsSync(dir) ? readdirSync(dir) : []).filter(d => {
        try { if (d === 'manifest.json') return false; return statSync(join(dir, d)).isDirectory() } catch { return false }
      }).sort()
      for (const src of srcDirs) {
        const srcCursor = cursor[src] ?? { file: null, line: 0 }
        const files = readdirSync(join(dir, src)).filter(f => f.endsWith('.jsonl')).sort()
        for (const f of files) {
          if (srcCursor.file && f < srcCursor.file) continue
          const startIdx = (srcCursor.file === f) ? srcCursor.line : 0
          const lines = readFileSync(join(dir, src, f), 'utf8').split('\n').filter(Boolean)
          for (let i = startIdx; i < lines.length; i++) {
            let o; try { o = JSON.parse(lines[i]) } catch { continue }
            out.push({ o, src, file: f, line: i + 1 })   // 每个源各记各的
          }
        }
      }
    } catch (e) { log(`L1 read fail: ${e.message}`) }
    // 取【最前】N 条(积压按顺序排干)。不能取最后 N 条: 那样游标对齐后会停在原地,
    // 每轮返回同一批, 永远推不动; 不对齐则越过未返回的部分, 静默丢数据。
    const kept = out.slice(0, MAX_FACTS_PER_ROUND)
    if (out.length > kept.length) {
      // 不能静默: 截断此前不留痕迹, 丢了也查不出来。
      log(`L1: 本批事实 ${out.length} 条超过单轮上限, 余下 ${out.length - kept.length} 条留到下一轮`)
    }
    const next = {}
    for (const e of kept) next[e.src] = { file: e.file, line: e.line }
    return { facts: kept.map(e => e.o), next }
  }
  function advanceCursor(next) {
    let changed = false
    for (const [src, pos] of Object.entries(next ?? {})) {
      if (!pos?.file) continue
      const prev = cursor[src] ?? { file: null, line: 0 }
      const line = Math.max(prev.file === pos.file ? prev.line : 0, pos.line)
      if (prev.file === pos.file && prev.line === line) continue
      cursor[src] = { file: pos.file, line }
      changed = true
    }
    if (changed) saveCursor()
  }

  // ---------- L1: SemIf 调用 (通用; question/options 由 target 提供) ----------
  // 批量打分: 一次进程只加载一次模型, N 条 state 一起评 —— 逐条筛选场景(如推文)比 N 次单调用快得多
  let semifSeq = 0
  async function semifScoreBatch(rows, timeoutMs = 180_000, shadowTag = 'unknown') {
    // 决策后端分流: jev/jevlocal 走 SystemOne HTTP 端点, 不碰本地 MLX。
    // 原版此函数写死 run_score.sh, 内置 target(disk) 因此无视 backend 配置。
    const backendName = configuredBackend()
    if (backendName === 'jev' || backendName === 'jevlocal') {
      const jevKey = secretValue('JEV_API_KEY') ?? secretValue('REFLEX_JEV_API_KEY') ?? secretValue('TYPESAFE_API_KEY')
      const scored = await jevScoreBatch(rows, {
        baseUrl: String(unwrap(cfg.jevBaseUrl, '') ?? ''),
        model: String(unwrap(cfg.jevModel, '') ?? 'jev-latest'),
        apiKey: jevKey,
        timeoutMs,
        // 部分行失败不吞掉: 记日志但保留已成功的结果, 与 SemIf 路径的"整轮失败才抛"对齐。
        onError: (errs) => log(`jev 部分行失败(${errs.length}): ${errs.slice(0, 3).join('; ')}`),
      })
      // 影子记录: 原版只有 shadow-semif.sh 这条 bash 旁路, 而内置 target 从不经过它,
      // jev 分支更是完全不过 —— 于是"能判定但没有可拟合的样本"。这里直写同格式落盘。
      // 失败绝不影响判定(内部 try/catch), 关闭方式: REFLEX_SHADOW_DISABLED=1
      if (process.env.REFLEX_SHADOW_DISABLED !== '1') {
        jevWriteShadow({
          homeDir: cfg.l0.homeDir,
          tag: shadowTag,
          rows,
          results: scored,
          threshold: cfg.l1.threshold,
        })
      }
      return scored
    }
    const runScore = join(cfg.semif.skillDir, 'scripts', 'run_score.sh')
    const work = join(cfg.l0.storeDir, '..', 'work')
    try { mkdirSync(work, { recursive: true }) } catch {}
    const tag = `${process.pid}-${++semifSeq}`
    const inp = join(work, `dec-${tag}.jsonl`)
    const out = join(work, `res-${tag}.jsonl`)
    for (const f of [out, out.replace(/\.jsonl$/, '.summary.md')]) { try { if (existsSync(f)) unlinkSync(f) } catch {} }
    writeFileSync(inp, rows.map(r => JSON.stringify(r)).join('\n') + '\n')
    // 打分优先常驻（defaults/semif-resident 同步到运行目录）:
    // disk 这个内置 target 不经过 shadow wrapper, 这里单独接一次。
    // call.sh 的契约: 退出 0 = 已完成打分; 非 0 = 不可用, 回退直调 run_score.sh。
    const semifCall = join(cfg.l0.homeDir, 'runtime', 'semif-resident', 'call.sh')
    const residentOn = cfg.l1.semifResident !== false && existsSync(semifCall)
    const runScoring = async () => {
      if (residentOn) {
        try {
          await execFileP('bash', [semifCall, '--input', inp, '--output', out], { timeout: timeoutMs })
          return
        } catch (e) {
          // create-only: 常驻失败可能留下半成品, 先清再回退
          for (const f of [out, out.replace(/\.jsonl$/, '.summary.md')]) { try { if (existsSync(f)) unlinkSync(f) } catch {} }
          log(`常驻打分失败，回退直调: ${e.message}`)
        }
      }
      await execFileP('bash', [runScore, '--input', inp, '--output', out, '--offline'], { timeout: timeoutMs })
    }
    try {
      await runScoring()
    } catch (e1) {
      // 2026-10-26: 瞬时失败（spawn EAGAIN / 资源抖动 / 网络中断窗口）会让整轮 L1 丢分，
      // 重试一次即可恢复；第一次失败留下的半成品先清掉（run_score 是 create-only，
      // 输出文件已存在会直接报错）。
      log(`SemIf 打分失败，2s 后重试一次: ${e1.message}`)
      await new Promise(r => setTimeout(r, 2000))
      for (const f of [out, out.replace(/\.jsonl$/, '.summary.md')]) { try { if (existsSync(f)) unlinkSync(f) } catch {} }
      await runScoring()
    }
    const res = new Map()
    try {
      for (const line of readFileSync(out, 'utf8').split('\n')) {
        const t = line.trim(); if (!t) continue
        let o; try { o = JSON.parse(t) } catch { continue }
        const probs = {}; (o.option_ids ?? []).forEach((id, i) => { probs[id] = (o.probabilities ?? [])[i] })
        const vals = Object.keys(probs).map(k => probs[k])
        res.set(String(o.id), {
          winning: Object.keys(probs)[vals.indexOf(Math.max(...vals))],
          pYes: probs.yes ?? 0,
          probs,
        })
      }
    } finally {
      // 用完即删: 以前每轮决策都在 work/ 留下 dec-*/res-* 三个文件且永不清理,
      // 半个月攒了 4.2 万个文件 / 165MB (2026-10-27 清理时发现)。
      for (const f of [inp, out, out.replace(/\.jsonl$/, '.summary.md')]) {
        try { if (existsSync(f)) unlinkSync(f) } catch {}
      }
    }
    return res
  }
  async function semifDecide(state, question, options, shadowTag = 'unknown') {
    const m = await semifScoreBatch([{ id: 'l1', state, question, options }], 180_000, shadowTag)
    return m.get('l1') ?? { winning: 'insufficient', pYes: 0 }
  }

  // ---------- L1: 目标化决策框架 (v2) ----------
  // 每个 target 是自包含的决策闭环: collect(组装context) → interim(硬规则) → semif(本地模型) → wake(通知)
  // L2 通知自包含 target collect 产出的 context → L2 无状态可决策

  // 某个【脚本源】的真实采集间隔 —— 来自 collectors/<name>.env.json 的 intervalMs,
  // 插件启动扫描 collectors/ 时已放进 SCRIPT_SOURCES。
  // 用途: 内容类 target 的唤醒上限缺省跟随采集节奏, 避免写死魔数、改采集频率后忘了同步。
  const sourceIntervalMs = (src) =>
    SCRIPT_SOURCES[src]?.intervalMs ?? cfg.l0.scriptIntervalMs ?? cfg.l0.intervalMs ?? 60_000

  // 某个 target 的【判定节拍】—— 与唤醒闸门是两件事:
  //   minIntervalMs   管「叫不叫醒」(命中后也攒着/合并, 到点补发)
  //   evalIntervalMs  管「多久跑一次判定」
  // 缺省 = l1.intervalMs, 与改动前完全一致; 脚本 target 在 targets/<name>.env.json 里
  // 声明更小的 evalIntervalMs 即进快车道, 调度节拍自动降到全体的最小值(见 computeTickMs)。
  // 为什么必须分开: minIntervalMs=0 表示「每句都叫醒」, 但它不回答「多久判一次」——
  // 没有这个旋钮, 快车道会把磁盘那类 jev 判定也拖到 1Hz, 那是真花钱。
  const lastEvalAt = {}
  const targetEvalMs = (k) => {
    const own = ALL_TARGETS?.[k]?.evalIntervalMs
    return Number.isFinite(own) && own > 0 ? own : (cfg.l1.intervalMs ?? 60_000)
  }

  // feed-timeline 的 SemIf 判据与阈值: 已随该 target 一起迁到 targets/feed-timeline.sh
  // (校准记录与踩过的坑都在那个脚本的注释里 —— 判据归脚本, 插件不再持有它的措辞)
  const TARGETS = {
    disk: {
      name: '磁盘存储',
      interruptAlways: true,      // 硬规则不被安静时段拦住: 磁盘满是"现在就得知道"的事
      // 自己关心的源: 决定「有新事实时要立刻判」这条快速通道由哪些 fact 触发。
      // 不声明的话, 快车道下任何源每秒吐一条都会把它拖进 1Hz 的 jev 判定。
      sources: ['disk'],
      // ① 收集器: 该 target 作为"决策 context"的所有数据都在这组装 (含趋势, 供 L2 无状态决策)
      collect: async (facts) => {
        const diskFacts = facts.filter(f => f.source === 'disk')
        const latest = diskFacts[diskFacts.length - 1]?.raw
        if (!latest) return null
        // 趋势: 取窗口内前后对比 (fact 按 ts 排序, 取第一个和最后一个)
        const first = diskFacts[0]?.raw
        const trend = first && first.availableGB !== undefined
          ? { deltaGB: Math.round((latest.availableGB - first.availableGB) * 10) / 10, windowFacts: diskFacts.length }
          : null
        // 跨源关联: 顺手带上本轮的 swap 情况。磁盘骤降时, 这是"文件涨了"还是
        // "系统把内存换到磁盘"的第一判据 —— 2026-10-14 那次可用量 3 分钟掉 55GB,
        // 真凶是 swap 而非任何用户文件, 当时只能事后手工排查。
        const swapFacts = facts.filter(f => f.source === 'swap')
        const swLast = swapFacts[swapFacts.length - 1]?.raw
        const swFirst = swapFacts[0]?.raw
        const swap = swLast && swLast.usedMB !== undefined ? {
          usedGB: +(swLast.usedMB / 1024).toFixed(1),
          dirGB: swLast.vmDirMB ? +(swLast.vmDirMB / 1024).toFixed(1) : null,
          files: swLast.swapFiles ?? null,
          deltaGB: (swFirst && swFirst.usedMB !== undefined)
            ? +((swLast.usedMB - swFirst.usedMB) / 1024).toFixed(1) : null,
        } : null
        return {
          kind: 'disk',
          current: { availableGB: latest.availableGB, usedPct: latest.usedPct, totalGB: latest.totalGB, usedGB: latest.usedGB },
          trend,
          swap,
          policy: { lowAvailableGB: cfg.l1.hardRule.lowAvailableGB, highUsedPct: cfg.l1.hardRule.highUsedPct },
        }
      },
      // ② 硬规则预筛: 绝对可用量跌破低位线直接触发。只看可用量不看使用率:
      //    931GB 的盘上 90% = 还剩 93GB, 百分比触发在这种盘上等于常年误报
      //    (2026-12-13 实测: 58GB 可用却每半小时唤醒一次, 见 disk-gate.mjs)。
      interim: (ctx) => diskHardRule(ctx?.current, cfg.l1.hardRule),
      // 语义判定咨询门: 数值在安全区 (可用 ≥ 2×低位线、无骤降、无 swap 激增)
      // 时根本不调模型 —— 安全区里模型唯一能读到的信号就是「90% 好像很高」。
      semifGate: (ctx) => diskSemifGate(ctx),
      // ③ SemIf 专属配置
      semif: {
        question: '仅当 ctx.current.availableGB 已低于 policy.lowAvailableGB 的两倍、或窗口内可用空间骤降 ≥5GB、或 swap 激增且可用量同步下降时选 yes 需要唤醒 L2 处理。可用量仍高于上述范围时选 no; 数据不足选 insufficient。使用率百分比本身不是判据, 不要因百分比高而选 yes。',
        options: [
          { id: 'yes', description: '需要唤醒 L2。存在明确需决策的异常。' },
          { id: 'no', description: '无需唤醒 L2。空间充足或轻微波动。' },
          { id: 'insufficient', description: '数据不足, 无法判断。' },
        ],
      },
      // ④ 通知渲染: 把 target 的完整 context 渲染成 L2 可无状态决策的结构化文本
      //    末尾带 L0 入口指引 → L2 读 manifest.json 即可自主发现 L0 (主动推理)
      render: (ctx, extra) => {
        const c = ctx.current
        const t = ctx.trend
        return [
          `[分层智能体·L1·磁盘存储] 检测到需关注事件`,
          `状态: 可用 ${c.availableGB}GB / 已用 ${c.usedGB}GB (${c.usedPct}%) / 总量 ${c.totalGB}GB`,
          ...(t ? [`趋势: 窗口${t.windowFacts}条采样内变化 Δ${t.deltaGB >= 0 ? '+' : ''}${t.deltaGB}GB`] : []),
          ...(ctx.swap ? [`swap: 已用 ${ctx.swap.usedGB}GB` +
            (ctx.swap.dirGB !== null ? ` / 占用磁盘 ${ctx.swap.dirGB}GB` : '') +
            (ctx.swap.files !== null ? ` (${ctx.swap.files} 个 swapfile)` : '') +
            (ctx.swap.deltaGB ? ` / 窗口内 Δ${ctx.swap.deltaGB >= 0 ? '+' : ''}${ctx.swap.deltaGB}GB` : '')
          ] : []),
          // 判读只说明"swap 解释了多少", 不声称它是全部 —— 窗口内掉的空间很可能另有原因
          ...(t && ctx.swap && t.deltaGB < -1 && ctx.swap.deltaGB > 1
            ? [`判读: 窗口内可用空间减少 ${Math.abs(t.deltaGB)}GB, 其中 ${ctx.swap.deltaGB}GB 来自 swap 增长`]
            : []),
          `阈值: 可用<${ctx.policy.lowAvailableGB}GB (使用率仅作参考, 不进触发条件)`,
          ...(extra ? [extra] : []),
          `请评估并决策是否需要处理(如可清理缓存则执行)。需要更多数据时, L0 数据源入口: ${cfg.l0.storeDir}/manifest.json`,
        ].join('\n')
      },
    },
  }

  // 脚本 target 适配器: 把 targets/<name>.sh 包装成与内置 target 同形的对象,
  // 于是 decideOnce 的主循环一行都不用改 —— 去重/冷却/节流/累积/投递纪律全部复用。
  let scriptTargetAdapters = {}
  let ALL_TARGETS = { ...TARGETS }
  function rebuildScriptLayer() {
    // 可重入: 由 refreshDiscovery 在目录变化时调用 (脚本 target 落盘即生效, 无需重启)
    scriptTargetAdapters = Object.fromEntries(
      Object.entries(SCRIPT_TARGETS).map(([key, t]) => [key, {
        name: t.displayName ?? key,
        isScript: true,
        minIntervalMs: t.minIntervalMs === 'auto' ? sourceIntervalMs(key) : (t.minIntervalMs ?? 0),
        // 判定节拍必须显式搬过来: adapter 是白名单式赋值, 漏一个字段就等于没配。
        // (2026-11-19 踩过: env.json 写了 evalIntervalMs=200, 实际仍按 60s 判。)
        evalIntervalMs: t.evalIntervalMs,
        interruptAlways: !!t.interruptAlways,      // 由 <name>.env.json 配置, 默认遵守安静时段
        // 投递目标覆盖必须搬进 adapter：decideOnce 用的是 ALL_TARGETS，不是 SCRIPT_TARGETS。
        // 2026-11-14 踩过：env.json 里写了 wakeTo=群，启动日志也打印了路由，
        // 但这条没搬 → target.wakeTo 恒 undefined → 全部悄悄回落到 Chief 私聊。
        wakeTo: t.wakeTo,
        // 投递方式: "steer" = 插话打断当前回合(实时流用), 缺省 followup 排队
        wakeMode: t.wakeMode,
        // 条目型 target: 指纹相同即静默，不再「冷却期过后重新关注」
        exactDedupe: !!t.exactDedupe,
        // 题目级短期去重（screen-ocr 等 target 可选）：off | shadow | on
        questionDedupe: String(t.questionDedupe ?? 'off').toLowerCase(),
        collect: async (facts) => {
          // env.json 里声明了 sources 的 target: 只把【自己来源】的 facts 交给脚本。
          // 旧实现只判断“本批是否包含声明来源”，随后仍把整批（含其他源）传进去：
          // 2026-12-28 实测 live-asr 评分台账 9 行混入 screen-ocr 的 ID 和文本。
          const selected = Array.isArray(t.sources) && t.sources.length
            ? facts.filter(f => t.sources.includes(f.source))
            : facts
          if (!selected.length) return null
          return runScriptTarget(t, selected)
        },
        interim: (ctx) => !!ctx,
        interimReason: (ctx) => ctx?.reason ?? '脚本判定命中',
        // 暂存条目的保鲜期: 流式源要短(旧句子补投没意义), 事件型源缺省不过期。
        pendingMaxAgeMs: Number(t.pendingMaxAgeMs ?? 0),
        mergeCtx: (prev, next) => mergeScriptDecisions(prev, next, Number(t.maxItems ?? cfg.l1?.maxItems ?? DEFAULT_MAX_ITEMS), Number(t.pendingMaxAgeMs ?? 0)),
        render: (ctx, extra) => renderScriptTarget(t.displayName ?? key, ctx, extra, ctx?.__wakeKey, t.wakeTo),
      }]))
    ALL_TARGETS = { ...TARGETS, ...scriptTargetAdapters }
  }
  rebuildScriptLayer()
  if (Object.keys(scriptTargetAdapters).length) log(`L1: script targets registered: [${Object.keys(scriptTargetAdapters).join(',')}]`)
  // manifest 要列出 L1 监控目标, 所以延到这里再写 (ALL_TARGETS 此时才建好)
  writeManifest()


  // 目标指纹 + 冷却去重 (跨 target 各自独立)
  // lastWake 记录上次唤醒的"状态指纹+时间", 同状态或冷却期内不重复唤醒 → L2 无状态可行
  const lastWakePath = join(dirname(cfg.l0.storeDir), 'last-wake.json')
  let lastWake = {}
  try { if (existsSync(lastWakePath)) lastWake = JSON.parse(readFileSync(lastWakePath, 'utf8')) ?? {} } catch (e) { log(`last-wake read fail: ${e.message}`) }
  function saveLastWake(w) { lastWake = w; try { writeFileSync(lastWakePath, JSON.stringify(w)) } catch (e) { log(`last-wake write fail: ${e.message}`) } }
  // 题目级短期去重（Codex 2026-12-29 脑暴）：exactDedupe 只能按整屏 id/contentKey，
  // 同一题加动态背景会变成新键。这里用 target 生成的 qlines（已归一题面行）做
  // 高置信比较：至少 2 行、覆盖已存题面 ≥80%、候选没有新增题面行；证据不足一律放行。
  const QUESTION_TTL_MS = 10 * 60 * 1000
  const QUESTION_MEMORY_MAX = 64
  const questionDedupeLogPath = join(dirname(cfg.l0.storeDir), 'shadow', 'question-dedupe.jsonl')

  function questionLines(it) {
    if (!Array.isArray(it?.qlines)) return []
    return [...new Set(it.qlines.filter(x => typeof x === 'string' && x))]
  }
  function pruneRecentQuestions(list, now = Date.now()) {
    return (Array.isArray(list) ? list : [])
      .filter(e => e && Number.isFinite(e.at) && now - e.at <= QUESTION_TTL_MS && Array.isArray(e.qlines) && e.qlines.length)
      .sort((a, b) => (a.at || 0) - (b.at || 0))
      .slice(-QUESTION_MEMORY_MAX)
  }
  function charGramSet(s, n = 5) {
    const out = new Set()
    if (!s) return out
    if (s.length <= n) { out.add(s); return out }
    for (let i = 0; i <= s.length - n; i++) out.add(s.slice(i, i + n))
    return out
  }
  function questionMatchScore(storedLines, candidateLines) {
    const a = [...new Set((storedLines || []).filter(x => typeof x === 'string' && x))]
    const b = [...new Set((candidateLines || []).filter(x => typeof x === 'string' && x))]
    const empty = { matched: 0, coverage: 0, extra: 0, jaccard: 0, containment: 0, high: false }
    if (!a.length || !b.length) return empty
    const aset = new Set(a), bset = new Set(b)
    const matched = a.filter(x => bset.has(x)).length
    const extra = b.filter(x => !aset.has(x)).length
    const ga = charGramSet(a.join(''))
    const gb = charGramSet(b.join(''))
    let inter = 0
    for (const g of ga) if (gb.has(g)) inter++
    const union = (ga.size + gb.size - inter) || 1
    return {
      matched, coverage: matched / a.length, extra,
      jaccard: inter / union, containment: inter / ((Math.min(ga.size, gb.size)) || 1),
      high: matched >= 2 && (matched / a.length) >= 0.8 && extra === 0,
    }
  }
  function recordQuestionDedupe(targetKey, rec) {
    try {
      mkdirSync(dirname(questionDedupeLogPath), { recursive: true })
      appendFileSync(questionDedupeLogPath, JSON.stringify({ ts: new Date().toISOString(), target: targetKey, ...rec }) + '\n')
    } catch {}
  }
  function filterQuestionDuplicates(targetKey, ctx) {
    const mode = ALL_TARGETS?.[targetKey]?.questionDedupe ?? 'off'
    if (!ctx || !Array.isArray(ctx.items) || (mode !== 'on' && mode !== 'shadow')) return ctx
    const now = Date.now()
    const recent = pruneRecentQuestions(lastWake[targetKey]?.recentQuestions, now)
    const kept = []
    const local = []
    let suppressed = 0
    for (const it of ctx.items) {
      const lines = questionLines(it)
      if (!lines.length) { kept.push(it); continue }
      const candUrl = String(it?.id ?? '').startsWith('screen:url:') ? String(it.id) : ''
      let hit = null
      for (const e of [...recent, ...local]) {
        const storedUrl = String(e?.id ?? '').startsWith('screen:url:') ? String(e.id) : ''
        if (candUrl && storedUrl && candUrl !== storedUrl) continue // 两个明确不同的 URL slug：否决
        const score = questionMatchScore(e.qlines, lines)
        if (score.high) { hit = { entry: e, score }; break }
      }
      if (hit) {
        recordQuestionDedupe(targetKey, {
          mode, action: mode === 'on' ? 'suppressed' : 'wouldSuppress',
          candidateId: it.id ?? '', candidateDedupeId: it.dedupe_id ?? it.id ?? '',
          matchedId: hit.entry.id ?? '', matchedDedupeId: hit.entry.dedupe_id ?? '',
          ...hit.score,
        })
        log(`L1[${targetKey}]: 题目近似重复（${mode}）${it.id || '?'} ~ ${hit.entry.id || '?'}：覆盖 ${hit.score.coverage.toFixed(2)}，匹配 ${hit.score.matched} 行`)
        suppressed++
        if (mode === 'on') continue
      }
      local.push({ id: it.id, dedupe_id: it.dedupe_id, qkey: it.qkey, qlines: lines })
      kept.push(it)
    }
    if (!suppressed || mode !== 'on') return ctx
    const out = { ...ctx, items: kept }
    if (out.fingerprint && typeof out.fingerprint === 'object' && Array.isArray(out.fingerprint.ids)) {
      const ids = kept.map(it => String(it?.dedupe_id ?? it?.id ?? '')).filter(Boolean)
      out.fingerprint = { ...out.fingerprint, ids }
    }
    const hasNotice = (out.notices?.length ?? 0) > 0 || !!out.notice
    return (!kept.length && !hasNotice) ? null : out
  }

  // 一次成功投递只写一次 last-wake：保留历史 pushed，再把本批 ids 记进去。
  // 旧代码先 saveLastWake({fp}) 覆盖掉原 pushed，再 recordPushed({...lastWake})，
  // 于是每个 target 的「历史」永远只剩当前这一批（2026-12-28 现场 data 佐证）。
  function markDelivered(targetKey, fp, reason, ctx = null) {
    const at = Date.now()
    const prev = lastWake[targetKey] ?? {}
    const entry = { ...prev, fp, at, reason }
    // 只有成功投递才写题目记忆；投递失败/重试中不写（由 pending 保留）。
    const fresh = (Array.isArray(ctx?.items) ? ctx.items : []).filter(it => questionLines(it).length)
    if (fresh.length) {
      const byKey = new Map()
      for (const e of pruneRecentQuestions(prev.recentQuestions, at)) {
        byKey.set(e.qkey || e.dedupe_id || e.id || '', e)
      }
      for (const it of fresh) {
        const qlines = questionLines(it)
        const qkey = String(it.qkey || '') || createHash('sha1').update(qlines.slice().sort().join('\n')).digest('hex').slice(0, 16)
        byKey.set(qkey, { at, id: it.id ?? '', dedupe_id: it.dedupe_id ?? it.id ?? '', qkey, qlines })
      }
      entry.recentQuestions = [...byKey.values()].sort((a, b) => (a.at || 0) - (b.at || 0)).slice(-QUESTION_MEMORY_MAX)
    } else if (prev.recentQuestions) {
      entry.recentQuestions = pruneRecentQuestions(prev.recentQuestions, at)
    }
    if (ALL_TARGETS?.[targetKey]?.exactDedupe) {
      const ids = (fp?.ids ?? []).map(String).filter(Boolean)
      if (ids.length > 0) {
        saveLastWake(recordPushed({ ...lastWake, [targetKey]: entry }, targetKey, { ids }, at))
        return
      }
    }
    saveLastWake({ ...lastWake, [targetKey]: entry })
  }

  // 冷却期攒下的待唤醒内容 (只有声明了 mergeCtx 的 target 会用到):
  // 硬上限生效的那几轮不能白扫 —— 把筛出的条目攒下来, 到点合并成一条摘要发出, 避免漏报。
  // 注意: 必须持久化, 且 decideOnce 在没有新事实时也要跑 (否则"攒了但之后没新数据"就永远发不出去)。
  const pendingPath = join(dirname(cfg.l0.storeDir), 'pending-wakes.json')
  let pendingWakes = {}
  // 从磁盘重读 pending (磁盘为准)。两个理由:
  //   1) 插件热重载时新旧实例并存: 旧实例投递失败后写进 pending 的条目, 不能因为新实例
  //      install 时读到的是旧快照、之后 savePending 整份覆盖写回而消失 (2026-10-27 10:39 实测:
  //      arxiv-watch 的 8 条 pending 被新实例下一轮 savePending 整份覆盖, 补投丢了)。
  //   2) 每轮决策前重读, 旧实例留下的 pending 才能被活着的那个实例补投出去。
  function reloadPending() {
    try {
      if (!existsSync(pendingPath)) return pendingWakes
      const disk = JSON.parse(readFileSync(pendingPath, 'utf8'))
      if (disk && typeof disk === 'object') pendingWakes = disk
    } catch (e) { log(`pending reload fail: ${e.message}`) }
    return pendingWakes
  }
  reloadPending()
  function savePending(targetKey, ctx) {
    // read-modify-write: 只改自己这个 key, 不把磁盘上别的实例写的条目整份盖掉
    reloadPending()
    if (ctx) pendingWakes = { ...pendingWakes, [targetKey]: ctx }
    else { const rest = { ...pendingWakes }; delete rest[targetKey]; pendingWakes = rest }
    try { writeFileSync(pendingPath, JSON.stringify(pendingWakes)) } catch (e) { log(`pending write fail: ${e.message}`) }
    return pendingWakes
  }

  // 目标判定失败的 facts 重试缓冲（ADR-002）：判定期异常/超时不再永久吞掉这一批。
  // 只按 target 存它关心的 facts；成功（含明确不唤醒）即清掉。有上限/过期，避免坏 target 无限重试。
  const failedFactsPath = join(dirname(cfg.l0.storeDir), 'failed-facts.json')
  // 与 MAX_FACTS_PER_ROUND 对齐：否则一个 1000 条的批次在入缓冲时就被截断，
  // 崩溃重放会丢前半。超过 1000 说明 target 长期失败，只保留最新 1000 条。
  const FAILED_FACTS_MAX = 1000
  const FAILED_ATTEMPTS_MAX = 50
  const FAILED_MAX_AGE_MS = 30 * 60 * 1000
  let failedFacts = {}
  function reloadFailedFacts() {
    try {
      if (!existsSync(failedFactsPath)) { failedFacts = {}; return failedFacts }
      const disk = JSON.parse(readFileSync(failedFactsPath, 'utf8'))
      if (disk && typeof disk === 'object') failedFacts = disk
    } catch (e) { log(`failed-facts reload fail: ${e.message}`) }
    return failedFacts
  }
  function saveFailedFacts(next) {
    reloadFailedFacts()
    // 只改自己的 key，保留其他实例/其他 target 的记录
    failedFacts = { ...failedFacts, ...next }
    for (const k of Object.keys(failedFacts)) if (failedFacts[k] === null) delete failedFacts[k]
    try { writeFileSync(failedFactsPath, JSON.stringify(failedFacts)) } catch (e) { log(`failed-facts write fail: ${e.message}`) }
  }
  function clearFailedFacts(targetKey) {
    reloadFailedFacts()
    if (!failedFacts[targetKey]) return
    saveFailedFacts({ [targetKey]: null })
  }
  function rememberFailedFacts(targetKey, facts) {
    reloadFailedFacts()
    const prev = failedFacts[targetKey] && Array.isArray(failedFacts[targetKey].facts) ? failedFacts[targetKey] : { attempts: 0, facts: [] }
    const seen = new Set(prev.facts.map(f => f?.id).filter(Boolean))
    const merged = [...prev.facts]
    for (const f of facts) {
      if (!f) continue
      if (f.id && seen.has(f.id)) continue
      if (f.id) seen.add(f.id)
      merged.push(f)
    }
    const capped = merged.length > FAILED_FACTS_MAX ? merged.slice(-FAILED_FACTS_MAX) : merged
    saveFailedFacts({ [targetKey]: { attempts: (prev.attempts ?? 0) + 1, at: Date.now(), facts: capped } })
  }
  reloadFailedFacts()
  // 本轮/累积的条目数 —— 内置 target 用 notable[], 脚本 target 用 items[]
  const ctxItemCount = (ctx) => ctx?.items?.length ?? ctx?.notable?.length ?? 0

  const lastMergeLog = {}
  function stateFingerprint(targetKey, ctx) {
    if (targetKey === 'disk') {
      const c = ctx?.current
      if (!c) return null
      // 2026-12-10：可用空间按 5GB 分桶时，本机空闲在 57.5–67.5 之间来回晃，
      // 每穿过一次 62.5 就重报一次（一天四次，Δ+0GB，两个硬阈值一次都没越）。
      // 「状态型 target 重复提醒是对的」这个设计意图保留，但 5GB 是噪声不是状态变化：
      // 改成 20GB 分桶（±10GB 死区）；usedPct 仍按 5% 分桶。
      return { availBucket: Math.round((c.availableGB ?? 0) / 20), usedBucket: Math.round((c.usedPct ?? 0) / 5) }
    }
    // 脚本 target: 优先用脚本自己给的 fingerprint; 没给就用 items 的 id 集合兜底 ——
    // 指纹缺失会让 contentChanged 恒真, 变成每轮都唤醒, 所以兜底不能省
    if (ctx?.fingerprint && typeof ctx.fingerprint === 'object') return ctx.fingerprint
    const items = ctx?.items ?? ctx?.notable ?? []
    const ids = items.map(x => String(x?.dedupe_id ?? x?.id ?? x?.post?.id ?? '')).filter(Boolean).sort()
    return ids.length ? { ids } : null
  }
  function contentChanged(targetKey, fp) {
    const last = lastWake[targetKey]
    if (!last || !last.fp) return true                     // 该 target 无上次 → 视为新
    // 条目型 target 必须先按历史已推 ID 判断，不能先看「整批指纹有没有变」。
    // 2026-12-28 核实：旧顺序在 A→B→A 时因为 fp 与上一批不同直接 return true，
    // 完全绕过了 shouldWake 的历史检查；而保存时又覆盖了 pushed。两者叠加使
    //「最多记 500 条已推 ID」形同虚设。
    if (fp && ALL_TARGETS?.[targetKey]?.exactDedupe) {
      const ids = (fp?.ids ?? []).map(String).filter(Boolean)
      if (ids.length > 0) return shouldWake(lastWake, targetKey, { ids })
    }
    if (fp) {
      const changed = targetKey === 'disk'
        ? (last.fp.availBucket !== fp.availBucket || last.fp.usedBucket !== fp.usedBucket)  // 状态分桶变化
        : JSON.stringify(last.fp) !== JSON.stringify(fp)                                    // 内容指纹变化
      if (changed) return true
      if (ALL_TARGETS?.[targetKey]?.exactDedupe) return false
    }
    const cooldownMs = cfg.l1.cooldownMs ?? 30 * 60 * 1000
    if (Date.now() - (last.at ?? 0) < cooldownMs) return false
    return true                                             // 同状态但超过冷却期 → 重新关注
  }

  // 安静时段判定 (支持跨午夜, 如 18:00 -> 09:00)
  function isQuietNow(q) {
    if (!q || !q.from || !q.to) return false
    // 容忍数字: YAML 1.1 把「双位:两位」当 sexagesimal(时分), 所以
    //   from: 18:00        (无引号) -> 解析成 1080
    //   from: "18:00"      (有引号) -> 字符串
    // 谁写的 patch 都可能漏引号(宿主加载器重写整个文件时就会把引号去掉),
    // 而 1080 恰好就是"当日第 1080 分钟" = 18:00 —— 语义完全等价, 应当接受。
    // 不兜住的话这里会判格式错误并静默返回 false, 安静时段就悄悄失效了。
    const toMin = (v) => {
      if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v <= 1440 ? v : null
      const m = String(v).match(/^(\d{1,2}):(\d{2})$/)
      return m ? (Number(m[1]) * 60 + Number(m[2])) : null
    }
    const from = toMin(q.from), to = toMin(q.to)
    if (from === null || to === null) { log(`quietHours 格式错误(应为 HH:MM 或分钟数): ${JSON.stringify(q.from)}/${JSON.stringify(q.to)}`); return false }
    const d = new Date()
    const cur = d.getHours() * 60 + d.getMinutes()
    return from <= to ? (cur >= from && cur < to) : (cur >= from || cur < to)
  }

  // 启用集 = 配置声明(内置/显式脚本) ∪ 已发现的脚本 target (drop-in: 文件存在即生效)。
  // 由 rebuildActiveTargets()/refreshDiscovery() 维护 —— 加脚本 target 不再需要重启。
  let activeTargets = []
  function rebuildActiveTargets() {
    const cfgSet = new Set(cfg.l1.targets ?? ['disk'])
    activeTargets = Object.keys(ALL_TARGETS).filter(k => cfgSet.has(k) || SCRIPT_TARGETS[k])
  }
  rebuildActiveTargets()

  // 实际生效的源 = 配置声明的内置源 ∪ 已发现的脚本源
  const effectiveSources = () => {
    const s = new Set(cfg.l0.sources ?? [])
    for (const k of Object.keys(SCRIPT_SOURCES)) s.add(k)
    return [...s].filter(k => SOURCES[k])
  }
  // 配置卫生: 把脚本源/脚本 target 写进 l0.sources / l1.targets 是冗余的 ——
  // 它们按文件存在自动启用。点名提示, 免得以后又有人为了"启用"去改 profile 再重启。
  function warnRedundantConfig() {
    const redSrc = (cfg.l0.sources ?? []).filter(n => SCRIPT_SOURCES[n])
    const redTgt = (cfg.l1.targets ?? []).filter(n => SCRIPT_TARGETS[n])
    if (redSrc.length) log(`L0: l0.sources 里的 [${redSrc.join(',')}] 是脚本源, 已按文件存在自动启用; 可以删掉 (删了照样采集, 也不用重启)`)
    if (redTgt.length) log(`L1: l1.targets 里的 [${redTgt.join(',')}] 是脚本 target, 已自动启用; 可以删掉 (删了照样跑)`)
  }

  // ---------- 热发现: 新脚本源/target 落盘即生效, 无需重启 ----------
  // 门控: collectors/ 与 targets/ 的目录 mtime + .env.json mtime 签名变了才重扫
  // (空载成本 ≈ 两次 stat)。语义: 脚本源/target 以【文件存在】为准自动启用;
  // 移除文件或 <name>.paused 即退出。只有【内置源/内置 target】(disk/cpu) 由 l0.sources / l1.targets 门控。
  let lastDiscSig = null
  function discoverySig() {
    const mt = (p) => { try { return statSync(p).mtimeMs } catch { return 0 } }
    let sig = `${mt(collectorsDir)}|${mt(targetsDir)}`
    for (const dir of [collectorsDir, targetsDir]) {
      try { for (const f of readdirSync(dir)) if (f.endsWith('.env.json')) sig += `|${mt(join(dir, f))}` } catch {}
    }
    return sig
  }
  function refreshDiscovery() {
    const sig = discoverySig()
    if (sig === lastDiscSig) return
    const before = `${Object.keys(SCRIPT_SOURCES).join(',')}|${Object.keys(SCRIPT_TARGETS).join(',')}`
    scanScriptSources()
    scanScriptTargets()
    rebuildScriptLayer()
    rebuildActiveTargets()
    warnRedundantConfig()
    lastDiscSig = discoverySig()
    // manifest 是 L0 的【发现层】, 必须跟着【内容】刷新, 不能只跟【源名集合】刷新。
    // 只比名字会漏掉两类真实变化: ① <name>.sh 先落盘、<name>.schema.json 后补 —— 名字集合没变,
    // manifest 里该源 schema 就永久停在 null; ② 改 targets/<name>.env.json 的 minIntervalMs。
    // 两种情况下运行时内存读到的都是新值, 功能正常、界面看不出来, 属于最难发现的那种坏
    // (2026-11-27 建 baba-move 源时实际踩到)。这里已经过了 sig 门控(仅签名变化才走进来),
    // 所以每次多写一个小 JSON 的成本可忽略。
    writeManifest()
    const after = `${Object.keys(SCRIPT_SOURCES).join(',')}|${Object.keys(SCRIPT_TARGETS).join(',')}`
    if (before !== after) {
      log(`discovery refreshed: sources=[${Object.keys(SCRIPT_SOURCES).join(',')}] script-targets=[${Object.keys(SCRIPT_TARGETS).join(',')}]`)
    }
  }

  // ---------- 数据源管理：一张表 + 两个开关 (api/reflex) ----------
  // 语义复用磁盘事实: collectors/<name>.sh 在、<name>.paused 不在 = 采集中。
  // 列表逻辑在 sources.mjs（纯函数，有守门测试与破坏变体），这里只做接线与 IO。
  // 路由挂宿主已认证的 /api 通道（与 ds-bot 的 api/bot 同一机制），由会话 cookie 鉴权。
  const factsCountCache = new Map()   // file -> { mtimeMs, size, lines }
  function factsStat(name) {
    const d = new Date()
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const file = join(cfg.l0.storeDir, name, `${day}.jsonl`)
    try {
      const st = statSync(file)
      const hit = factsCountCache.get(file)
      if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return { factsToday: hit.lines, lastFactAt: st.mtimeMs }
      const text = readFileSync(file, 'utf8')
      const lines = text.length === 0 ? 0 : text.split('\n').filter(Boolean).length
      factsCountCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, lines })
      return { factsToday: lines, lastFactAt: st.mtimeMs }
    } catch { return { factsToday: 0, lastFactAt: null } }
  }
  const builtinNames = () => Object.keys(BUILTIN_SOURCES)
  /** 名字合法 + 确有 targets/<name>.sh。调优与改投递目标共用，避免两处各写一遍后走样。 */
  function requireScriptTarget(name, message) {
    if (!existsSync(join(targetsDir, `${name}.sh`))) {
      throw new Error(message ?? `没有这个 target：targets/${name}.sh 不存在`)
    }
  }

  function sourceRows() {
    // 带上 targetsDir：界面要靠 hasTarget 决定哪一行给「L1 调优」按钮、哪一行置灰。
    return scanSources(collectorsDir, { targetsDir }).map((row) => ({ ...row, ...factsStat(row.name) }))
  }
  /** 界面「投递目标」下拉的可选项：群（来自 rooms）+ Bot（来自 state.bots）+ 默认。 */
  /**
   * 群名 → 成员 [{id,name,admin}]。id 是 state.bots 的键，也正好是 room.members 的元素
   * （所以「成员」与「id」是同一空间，配置里存 id 就能抗改名）。
   *
   * 带 admin 标记是为了 resolveWakeMentions：群没配叫醒名单时，得叫醒唯一能收口的那个人。
   */
  function groupMemberMap() {
    try {
      const state = JSON.parse(readFileSync(cfg.statePath, 'utf8'))
      const byId = new Map(Object.entries(state.bots ?? {}).map(([id, b]) => [id, b?.name]))
      const out = {}
      for (const room of Object.values(state.rooms ?? {})) {
        const name = typeof room?.name === 'string' ? room.name.trim() : ''
        if (!name) continue
        out[name] = (room.members ?? [])
          .map((id) => ({ id, name: byId.get(id), admin: room.admin === id }))
          .filter((m) => m.name)
      }
      return out
    } catch (e) {
      log(`groupMemberMap error: ${e.message}`)
      return {}
    }
  }

  function wakeDestinations() {
    const groups = []
    try {
      const state = JSON.parse(readFileSync(cfg.statePath, 'utf8'))
      const seen = new Set()
      for (const room of Object.values(state.rooms ?? {})) {
        const name = typeof room?.name === 'string' ? room.name.trim() : ''
        if (name && !seen.has(name)) { seen.add(name); groups.push(name) }
      }
    } catch (e) { log(`wakeDestinations rooms error: ${e.message}`) }
    groups.sort((a, b) => a.localeCompare(b))
    return {
      groups,
      bots: botTargets().map((b) => b.name),
      sessions: dshSessionCache.map((s) => ({ ...s })),
      default: cfg.l1.targetBot,
      groupMembers: groupMemberMap(),
    }
  }

  /**
   * 重新设置某个 target 的投递目标（写 targets/<name>.env.json 的 wakeTo）。
   *
   * 三条拒绝都必须说人话，因为按钮就在用户眼前：
   *   没有这个 target / 没有这个群 / 没有这个 Bot。
   * 为什么写前要校验目标存在：resolveWakeTarget 找不到群会返回 undefined，
   * 而 wakeL2 会退回默认私聊——写一个拼错的群名，等于让告警【悄悄改道】。
   */
  function setWakeToTarget(body) {
    const name = String(body?.name ?? '').trim()
    if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error(`源名不合法：${name || '(空)'}`)
    requireScriptTarget(name)
    const wakeTo = normalizeWakeTo(body?.wakeTo ?? null)
    const dest = wakeDestinations()
    if (wakeTo?.kind === 'group' && !dest.groups.includes(wakeTo.name)) {
      throw new Error(`没有这个群：${wakeTo.name}（现在有：${dest.groups.join('、') || '无'}）`)
    }
    if (wakeTo?.kind === 'bot' && !dest.bots.includes(wakeTo.name)) {
      throw new Error(`没有这个 Bot：${wakeTo.name}（现在有：${dest.bots.join('、') || '无'}）`)
    }
    if (wakeTo?.kind === 'session' && !dest.sessions.some((s) => s.sessionId === wakeTo.sessionId)) {
      throw new Error(`没有这个 DSH 会话：${wakeTo.sessionId}（请刷新后重选；会话可能已删除）`)
    }
    // 叫醒名单必须逐 id 命中该群【当前】成员：写一个不在群里的 id，等于配了个永远不生效的点名。
    const members = wakeTo?.kind === 'group' ? (dest.groupMembers?.[wakeTo.name] ?? []) : []
    if (wakeTo?.kind === 'group' && wakeTo.mentions?.length) {
      const known = new Set(members.map((m) => m.id))
      const bad = wakeTo.mentions.filter((id) => !known.has(id))
      if (bad.length) {
        throw new Error(`这些成员不在「${wakeTo.name}」里：${bad.join('、')}（现在有：${members.map((m) => m.name).join('、') || '无'}）`)
      }
    }
    const nameOf = new Map(members.map((m) => [m.id, m.name]))
    const display = wakeTo?.kind === 'group' && wakeTo.mentions?.length
      ? `${wakeToDisplay(wakeTo)}（${wakeTo.mentions.map((id) => nameOf.get(id) ?? id).join('、')}）`
      : wakeToDisplay(wakeTo)
    const envFile = join(targetsDir, `${name}.env.json`)
    const prevText = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '{}\n'
    const nextText = applyWakeToToEnvText(prevText, wakeTo)
    const tmp = `${envFile}.tmp-${process.pid}`
    writeFileSync(tmp, nextText, { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, envFile)
    log(`targets: ${name} wakeTo → ${display}`)
    // mtime 变了 → discoverySig 变化 → 下一轮重装载，不用重启 DSH
    refreshDiscovery()
    return { name, wakeTo, display }
  }

  /**
   * 删除一个数据源：文件搬进 .trash/，不 rm。
   *
   * 三条边界：
   *   ① 内置源（disk/cpu）由 profile 控制，不许从这里删；
   *   ② target 默认不动，要一起删必须显式 alsoTarget —— 删采集器不该顺手带走判定脚本；
   *   ③ 删完立刻重扫，用户点完这一行就该消失，不是等下一个 tick。
   *
   * 为什么是「搬」不是「删」：源是用户自己攒的采集逻辑与判据，删错一次就得重写。
   * 搬进 .trash/<name>-<时间戳>/ 之后，改名移回就是撤销。
   */
  function removeSourceRequest(body) {
    const name = String(body?.name ?? '').trim()
    const alsoTarget = body?.alsoTarget === true
    const trashDir = join(cfg.l0.homeDir, '.trash')
    const result = removeSource(
      { collectorsDir, targetsDir, trashDir },
      name,
      { builtins: builtinNames(), alsoTarget },
    )
    const rel = result.moved.map((p) => basename(dirname(p)) + '/' + basename(p))
    log(`sources: removed [${rel.join(', ')}] → ${result.trashDir}${result.targetRemoved ? ' (+target)' : ''}`)
    return { name: result.name, moved: rel, trashDir: result.trashDir, targetRemoved: result.targetRemoved }
  }

  function builtinRows() {
    const declared = new Set(cfg.l0.sources ?? [])
    return builtinNames().map((name) => ({ name, builtin: true, enabled: declared.has(name) }))
  }
  // ---------- 新增数据源：三段式 (give / when / trigger) ----------
  // 界面上的三段 → 落盘 5 个文件（清单见 sources.mjs 的 planSourceFiles）。这一层只做三件事：
  // 把请求交给纯校验/渲染层、用 `bash -n` 按住语法、把路径翻成界面能读的相对路径。
  // 语义（水位、去重、判定）全在生成的脚本里 —— 生成物必须是能被人打开读懂的普通 shell。
  const PROBE_TIMEOUT_MS = 15_000
  const PROBE_MAX_STDOUT = 256 * 1024

  /** 写盘前跑一次 `bash -n`：采集命令语法错不该等到第一次采集才炸。 */
  function syntaxGuard(name) {
    return (path, content) => {
      const tmp = join(process.env.TMPDIR || '/tmp', `reflex-syntax-${process.pid}-${name}-${Date.now()}.sh`)
      try {
        writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 })
        const r = spawnSync('/bin/bash', ['-n', tmp], { encoding: 'utf8' })
        if (r.status !== 0) {
          const why = String(r.stderr || '').trim().split('\n').slice(0, 3).join(' / ')
          throw new Error(`生成脚本语法不通过（多半是采集命令本身写错了）：${why}`)
        }
      } finally {
        try { unlinkSync(tmp) } catch { /* 尽力清理，失败不影响判定 */ }
      }
    }
  }

  function createSourceFromRequest(body) {
    const spec = parseNewSource(body, { collectorsDir, targetsDir, builtins: builtinNames() })
    const result = createSource({ collectorsDir, targetsDir }, spec, { check: syntaxGuard(spec.name) })
    const rel = result.created.map((p) => basename(dirname(p)) + '/' + basename(p))
    log(`sources: created [${rel.join(', ')}] (trigger=${spec.trigger.mode})`)
    return {
      created: rel,
      files: planSourceFiles(spec).map((f) => f.dir + '/' + f.file),
      name: spec.name,
      intervalMs: spec.intervalMs,
      trigger: spec.trigger,
    }
  }

  /**
   * 一句话建源：把用户原话拼成提示词，投给 L1 的目标 bot（默认 Chief）去落盘。
   *
   * 为什么不在这里直接写文件：真正难的是「采集命令」——它必须自己输出 JSONL。让读过
   * reflex-datasource 的 bot 现场写并自验，比在界面上逼用户填六个字段现实。宿主只负责
   * 三件事：拼（纯函数在 sources.mjs）、投（复用 wakeL2 同一条通道）、把失败原因说清楚。
   *
   * 投不出去必须抛错 —— 界面回 ok:true 而消息没送到，是最坏的一种"以为做了"。
   */
  async function delegateCreate(body) {
    const prompt = buildDelegatePrompt(body?.sentence)
    const target = resolveRequestTarget(body?.target)
    // 用 wakeL2Once 而不是 wakeL2：后者会为目标失败自动退回默认目标，
    // 对"用户手选的收件人"是错的（选了 A 却投给 Chief，界面还显示交给了 A）。
    const delivered = await wakeL2Once(prompt, target, 'followup')
    if (!delivered) throw new Error(`没投到 ${target}：会话没找到或插件没连上（详见日志 L2 wake）`)
    log(`sources: delegate → ${target}（${prompt.length} 字符）`)
    return { target, chars: prompt.length }
  }

  /**
   * 逐行「L1 调优」：校验源存在且有判据，把调优提示词投给 Chief。
   *
   * 三个拒绝都必须说人话，因为按钮就在用户眼前，报「not found」等于没报：
   *   内置源（profile 控制）/ 没有这个源 / 这个源只采集没有 L1。
   * 不写盘：调优的落盘动作在 Chief 那边按 reflex-tuning 的分档规则决定。
   */
  async function tuneSourceRequest(body) {
    const name = String(body?.name ?? '').trim()
    // 先过名字与偏好校验（纯函数，报错直接给人话）；偏好是用户在弹窗里写的原话，原样进提示词
    const prompt = buildTunePrompt(name, body?.preference)
    if (builtinNames().includes(name)) {
      throw new Error(`内置源由 profile 控制，不支持一键调优：${name}`)
    }
    if (!existsSync(join(collectorsDir, `${name}.sh`))) throw new Error(`没有这个数据源：${name}`)
    requireScriptTarget(name, `${name} 没有 L1 判定（只采集），没有可调的东西`)
    const target = resolveRequestTarget(body?.target)
    const delivered = await wakeL2Once(prompt, target, 'followup')
    if (!delivered) throw new Error(`没投到 ${target}：会话没找到或插件没连上（详见日志 L2 wake）`)
    log(`sources: tune ${name} → ${target}（${prompt.length} 字符）`)
    // prefApplied 是给界面比对用的：旧宿主不认识 preference 会照旧回 ok:true，
    // 于是「写了要求却没带上」在界面上看起来完全成功 —— 必须让新宿主自报这一点。
    return { target, name, prefApplied: String(body?.preference ?? '').trim().length > 0 }
  }

  /** 试跑：跑一次采集命令，把 stdout 翻成「几行 / 几行合法 / 前几行」。不写任何文件。 */
  function probeCommand(body) {
    const cmd = String(body?.cmd ?? '').replace(/\r\n/g, '\n').trim()
    if (!cmd) return Promise.reject(new Error('采集命令不能为空'))
    if (cmd.length > NEW_SOURCE_LIMITS.cmdMax) {
      return Promise.reject(new Error(`采集命令太长：${cmd.length} 字符（上限 ${NEW_SOURCE_LIMITS.cmdMax}）`))
    }
    return new Promise((resolve, reject) => {
      const started = Date.now()
      let out = ''
      let err = ''
      let timedOut = false
      let child
      try {
        child = spawnImpl('/bin/bash', ['-c', cmd], { env: scriptEnv({}) })
      } catch (e) {
        reject(new Error(`起不来子进程：${e.message}`))
        return
      }
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, PROBE_TIMEOUT_MS)
      child.stdout.on('data', (d) => { if (out.length < PROBE_MAX_STDOUT) out += d })
      child.stderr.on('data', (d) => { if (err.length < 8192) err += d })
      child.on('error', (e) => { clearTimeout(timer); reject(new Error(`命令执行失败：${e.message}`)) })
      child.on('close', (code) => {
        clearTimeout(timer)
        resolve({
          ...summarizeProbe(out),
          cmd,
          code,
          timedOut,
          ms: Date.now() - started,
          stderrTail: err.trim().split('\n').filter(Boolean).slice(-1)[0] ?? '',
        })
      })
    })
  }

  async function reflexRoute(op, body) {
    // 会话清单来自 sessionController.list（异步）；在 list/setWakeTo 进入同步
    // respondToOp 之前刷新，wakeDestinations 才能同步返回最新列表。
    if (op === 'list' || op === 'setWakeTo') await refreshDshSessions()
    // probe 恒返回 Promise（起子进程不能阻塞宿主的事件循环），await 一次两种形态都收。
    return await respondToOp(op, body, {
      list: () => ({ sources: sourceRows(), builtin: builtinRows(), scannedAt: Date.now(), targetBot: cfg.l1.targetBot, targets: botTargets(), destinations: wakeDestinations() }),
      commit: (name, paused) => setPaused(collectorsDir, name, paused, { builtins: builtinNames() }),
      refresh: () => refreshDiscovery(),
      log,
      create: (payload) => createSourceFromRequest(payload),
      probe: (payload) => probeCommand(payload),
      delegate: (payload) => delegateCreate(payload),
      tune: (payload) => tuneSourceRequest(payload),
      setWakeTo: (payload) => setWakeToTarget(payload),
      remove: (payload) => removeSourceRequest(payload),
    })
  }
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['connection'], (sub) => {
        const connection = sub?.connection
        if (!connection?.fetch?.register) { log('connection.fetch 不可用：数据源管理路由未注册'); return }
        log(`connection 可见：注册 POST ${SOURCE_ROUTE}`)
        try {
          // 路径必须带前导斜杠：宿主用 endpointFromPath('/api', path) 校验，'/api/x' 才通过；
          // 客户端写相对地址 'api/reflex'（浏览器解析成 /api/reflex）。两处形状不同，别照抄对方。
          sub.effect(() => connection.fetch.register({
            path: SOURCE_ROUTE,
            methods: ['POST'],
            requestBody: 'buffered',
            fetch: async (request) => {
              let body = {}
              try { body = await request.json() } catch {}
              try {
                const result = await reflexRoute(String(body?.op ?? ''), body)
                return new Response(JSON.stringify(result), {
                  status: result.ok === false && /unknown op/.test(result.error ?? '') ? 400 : 200,
                  headers: { 'content-type': 'application/json' },
                })
              } catch (e) {
                return new Response(JSON.stringify({ ok: false, error: e?.message ?? String(e) }), {
                  status: 400, headers: { 'content-type': 'application/json' },
                })
              }
            },
          }), 'dsh-reflex: api/reflex route')
          log(`sources route registered: POST ${SOURCE_ROUTE}`)
        } catch (e) { log(`register api/reflex failed: ${e.message}`) }
      })
    }
  } catch (e) { log(`inject connection failed: ${e.message}`) }

  // 防重入: 脚本 target 可能要跑十几秒(要启浏览器、要调 SemIf), 一旦超过 l1.intervalMs,
  // setInterval 会让两轮决策并发 —— 它们会读到同一批事实各判一次, 造成重复唤醒。
  // 判定期持久化：在推进 facts 游标之前，把每个会处理这一批的 target 需要的 facts
  // 写入失败重试缓冲。进程在 advanceCursor 之后、target 执行前被杀，重启后仍会从
  // failed-facts.json 重试（ADR-002 的严格化）。target 成功（含不唤醒）后即清空。
  function enqueueFactsForTargets(facts) {
    if (!facts.length) return
    reloadFailedFacts()
    const now = Date.now()
    let changed = false
    const next = { ...failedFacts }
    for (const targetKey of activeTargets) {
      const target = ALL_TARGETS[targetKey]
      if (!target) continue
      const own = Array.isArray(target.sources) && target.sources.length
        ? facts.filter(f => target.sources.includes(f.source))
        : facts
      if (!own.length) continue
      const rateLimit = target.minIntervalMs ?? 0
      const quiet = isQuietNow(cfg.l1.quietHours) && !target.interruptAlways
      const limited = quiet || (!!rateLimit && (now - (lastWake[targetKey]?.at ?? 0)) < rateLimit)
      // 保持旧语义：不支持累积的 target 在限流/安静期直接跳过，不把事实留到以后。
      if (limited && typeof target.mergeCtx !== 'function') continue
      const prev = failedFacts[targetKey] && Array.isArray(failedFacts[targetKey].facts)
        ? failedFacts[targetKey] : { attempts: 0, at: now, facts: [] }
      const seen = new Set(prev.facts.map(f => f?.id).filter(Boolean))
      const merged = [...prev.facts]
      for (const f of own) {
        if (!f) continue
        if (f.id && seen.has(f.id)) continue
        if (f.id) seen.add(f.id)
        merged.push(f)
      }
      next[targetKey] = {
        ...prev,
        at: now,
        facts: merged.length > FAILED_FACTS_MAX ? merged.slice(-FAILED_FACTS_MAX) : merged,
      }
      changed = true
    }
    if (!changed) return
    failedFacts = next
    try { writeFileSync(failedFactsPath, JSON.stringify(failedFacts)) } catch (e) { log(`failed-facts write fail: ${e.message}`) }
  }

  let deciding = false
  async function decideOnce(opts = {}) {
    if (deciding) { log('L1: 上一轮决策尚未结束, 跳过本轮'); return }
    deciding = true
    try { return await decideOnceInner(opts) } finally { deciding = false }
  }

  async function decideOnceInner(opts = {}) {
    const gated = !!opts.scheduled
    refreshDiscovery()                 // 新脚本 target 落盘即生效 (与 L0 同一门控)
    reloadPending()                    // 磁盘为准: 别的实例(热重载残留)写进 pending 的条目也要补投
    reloadFailedFacts()
    // 测试钩子: wake-test 标记 → 强制唤醒 (端到端验证; 走真实 disk target.render 产出结构化通知)
    try {
      const marker = join(dirname(cfg.l0.storeDir), 'wake-test')
      if (existsSync(marker)) {
        unlinkSync(marker)
        log('L1: TEST-WAKE marker → forcing wakeL2 (via disk.render)')
        // 读最新 disk 事实组装 context, 用真实 render 生成结构化通知
        const { facts } = readNewFacts()
        const diskTarget = TARGETS.disk
        const ctx = await diskTarget.collect(facts)
        if (ctx) { await wakeL2(diskTarget.render(ctx, '(测试触发)')) }
        else { await wakeL2('端到端投递测试 (wake-test 标记触发, 无disk上下文)') }
        return
      }
    } catch (e) { log(`TEST-WAKE error: ${e.message}`) }
    const { facts, next } = readNewFacts()
    // 没有新事实时不能直接 return: 冷却期内攒下的 pending 需要在这里【到点补发】
    // 先持久化待判定 facts（按 target 入缓冲）再推进游标：崩溃后重启仍可重试。
    if (facts.length) enqueueFactsForTargets(facts)
    if (facts.length) advanceCursor(next)
    if (!facts.length && !Object.keys(pendingWakes).length && !Object.keys(failedFacts).length) return
    for (const targetKey of activeTargets) {
      const target = ALL_TARGETS[targetKey]
      // 判定门控。两条任一即判:
      //   ① 本轮有【属于自己的】新事实 —— 立刻判。这条不能靠时间: 跳过一轮,
      //      那批事实已被 readNewFacts 推进游标, 就永远没人再看它了(静默丢数据)。
      //   ② 距上次判定已过 evalIntervalMs(缺省=l1.intervalMs, 与改动前一致)——
      //      没有新事实时也要兜底跑, pending 的「到点补发」全靠这条。
      // 两者都没有 → 跳过, 快车道才不会把 jev 判定拖成 1Hz。
      const evalMs = targetEvalMs(targetKey)
      const due = Date.now() - (lastEvalAt[targetKey] ?? 0) >= Math.floor(evalMs * 0.95)
      // 该 target 本轮真正关心的 facts；sources 为空 = 全量（与 adapter 的过滤口径一致）
      const ownFacts = Array.isArray(target.sources) && target.sources.length
        ? facts.filter(f => target.sources.includes(f.source))
        : facts
      let retryFacts = []
      const retry = failedFacts[targetKey]
      if (retry) {
        if (Date.now() - (retry.at ?? 0) > FAILED_MAX_AGE_MS || (retry.attempts ?? 0) >= FAILED_ATTEMPTS_MAX) {
          log(`L1[${targetKey}]: 失败重试批次超过上限/过期（attempts=${retry.attempts ?? 0}），丢弃 ${retry.facts?.length ?? 0} 条`)
          clearFailedFacts(targetKey)
        } else if (Array.isArray(retry.facts) && retry.facts.length) {
          retryFacts = retry.facts
        }
      }
      const relevant = ownFacts.length > 0 || retryFacts.length > 0
      if (gated && !due && !relevant) continue
      lastEvalAt[targetKey] = Date.now()
      let targetFacts = ownFacts
      if (retryFacts.length) {
        const seen = new Set()
        targetFacts = []
        for (const f of [...retryFacts, ...ownFacts]) {
          const id = f?.id
          if (id) {
            if (seen.has(id)) continue
            seen.add(id)
          }
          targetFacts.push(f)
        }
      }
      try {
        const rateLimit = target.minIntervalMs ?? 0
        // 安静时段与唤醒闸门是同一类限制(都靠 pending 累积绕过), 所以合并成一个 limited。
        // interruptAlways 的 target(如磁盘硬规则)穿透安静时段 —— 磁盘满这类事没有"上班再说"。
        const quiet = isQuietNow(cfg.l1.quietHours) && !target.interruptAlways
        const limited = quiet || (!!rateLimit && (Date.now() - (lastWake[targetKey]?.at ?? 0)) < rateLimit)
        const limitWhy = quiet ? '处于安静时段'
          : `距上次唤醒不足 ${rateLimit >= 60000 ? Math.round(rateLimit / 60000) + ' 分钟' : Math.round(rateLimit / 1000) + ' 秒'}`
        const buffers = typeof target.mergeCtx === 'function'

        // 不支持累积的 target: 冷却期内直接短路, 连 collect 都不跑
        if (limited && !buffers) {
          log(`L1[${targetKey}]: ${limitWhy}, 本轮跳过`)
          continue
        }

        // 支持累积的 target: 冷却期内照常筛选, 命中项攒进 pending 等下次合并发出 (不漏报)
        let ctx = targetFacts.length ? await target.collect(targetFacts) : null
        // 判定成功执行（即使结论是不唤醒）→ 这一批失败重试已消费；异常则留在 catch 里累积。
        if (retryFacts.length) clearFailedFacts(targetKey)
        const pending = pendingWakes[targetKey]
        if (buffers && pending) {
          ctx = target.mergeCtx(pending, ctx)
          if (ctx) {
            // 只在「暂存的条目集合变了」时记一行。快车道是 1 秒一拍,
            // 每拍都记会把日志写成每秒一行(实测: 一个暂存条目挂 20 秒 = 20 行一样的字)。
            const sig = JSON.stringify((ctx.items ?? ctx.notable ?? []).map(x => String(x?.id ?? '')).sort())
            if (lastMergeLog[targetKey] !== sig) {
              lastMergeLog[targetKey] = sig
              log(`L1[${targetKey}]: 合并此前暂存 (共 ${ctxItemCount(ctx)} 条, 其中 ${ctx.carried ?? 0} 条为暂存`
                + (ctx.expired ? `, 过期作废 ${ctx.expired} 条` : '') + ')')
            }
          } else {
            // 合并结果为空 = 暂存里的条目全过期了。必须把这笔账销掉,
            // 否则它每拍都会被重新合并一次, 永远挂在盘上(死数据)。
            savePending(targetKey, null)
            delete lastMergeLog[targetKey]
            log(`L1[${targetKey}]: 暂存全部过期, 已清空`)
          }
        }
        if (!ctx) continue

        // exactDedupe 的混合批次：已经推过的 item 不再随新 item 一起重复送出。
        // 按 item 的去重键（dedupe_id 优先，screen-ocr 非 URL 题用 id:contentKey）过滤，
        // 并重算 fingerprint，避免旧 id 继续污染指纹。
        if (ALL_TARGETS?.[targetKey]?.exactDedupe && Array.isArray(ctx?.items)) {
          const pushed = lastWake[targetKey]?.pushed ?? {}
          const kept = ctx.items.filter(it => {
            const key = String(it?.dedupe_id ?? it?.id ?? '')
            return !key || !Object.prototype.hasOwnProperty.call(pushed, key)
          })
          if (kept.length !== ctx.items.length) {
            const droppedDup = ctx.items.length - kept.length
            ctx = { ...ctx, items: kept }
            if (ctx.fingerprint && typeof ctx.fingerprint === 'object' && Array.isArray(ctx.fingerprint.ids)) {
              const ids = kept.map(it => String(it?.dedupe_id ?? it?.id ?? '')).filter(Boolean)
              ctx = { ...ctx, fingerprint: { ...ctx.fingerprint, ids } }
            }
            log(`L1[${targetKey}]: 过滤已推送条目 ${droppedDup} 条，保留 ${kept.length} 条`)
          }
          const hasNotice = (ctx.notices?.length ?? 0) > 0 || !!ctx.notice
          if (!kept.length && !hasNotice) {
            if (pending) savePending(targetKey, null)
            continue
          }
        }

        ctx = filterQuestionDuplicates(targetKey, ctx)
        if (!ctx) {
          if (pending) savePending(targetKey, null)
          continue
        }

        const fp = stateFingerprint(targetKey, ctx)
        // 硬规则先决 (target 专属); 部分 target(如 feed-timeline)把 SemIf 前置进 collect, 用 interimReason 说明
        if (target.interim?.(ctx)) {
          const label = (typeof target.interimReason === 'function' ? target.interimReason(ctx) : target.interimReason) ?? '硬规则触发'
          if (limited) {
            savePending(targetKey, ctx)
            log(`L1[${targetKey}]: ${label} 但${limitWhy}, 已攒 ${ctxItemCount(ctx)} 条待下次合并`)
            continue
          }
          if (contentChanged(targetKey, fp)) {
            // 打标用的 wake_key 由【内容】决定，不能用时间戳：
            //   ① 重放一致性：同一批内容在任何时刻重放必须得到同一个 key，
            //      否则标签会重复记在不同 key 上，无法复用。
            //   ② 时间戳跨秒/跨天会撞或漂移，而内容指纹天然稳定。
            // 口径与 stateFingerprint 一致（item id 排序后取哈希），
            // 保证「同一批内容 = 同一个 key」。
            const _fp = stateFingerprint(targetKey, ctx)
            const _ids = (_fp?.ids ?? []).map(String).sort().join(',')
            const wakeKey = _ids
              ? `${targetKey}:${createHash('sha1').update(_ids).digest('hex').slice(0, 12)}`
              : null
            if (wakeKey) ctx = { ...ctx, __wakeKey: wakeKey }
            // 每条 item 生成自己的打标 key（2026-11-13）。
            // 用 item.id **原文**，不哈希：哈希不可逆，见到 key 不知道是哪条，
            // 归因时要暴力比对全部 id 才能反查（3500 条 × 每次分析）。
            // 原 id 可读、可反查、无碰撞，长度只多 7 个字符。
            // 保留批级 wakeKey 不动：它服务于「这一批值不值得」的粗粒度判断，
            // 两级并存，想粗标粗、想细标细。
            const _mkItemKey = (id) => (id ? `${targetKey}:i:${String(id)}` : null)
            if (Array.isArray(ctx?.items)) {
              ctx = {
                ...ctx,
                items: ctx.items.map(it => (it && it.id && !it.wakeKey)
                  ? { ...it, wakeKey: _mkItemKey(it.id), itemId: String(it.id) }
                  : it),
              }
            }
            log(`L1[${targetKey}]: ${label}`)
            const delivered = await wakeL2(target.render(ctx, `(${label})`), target.wakeTo, target.wakeMode)
            if (delivered) {
              markDelivered(targetKey, fp, label, ctx)
              if (pending) savePending(targetKey, null)
            } else {
              // 没投出去就不能记指纹: 记了这条内容会被永久去重, 告警静默消失(踩过)。
              // 攒进 pending, 下轮继续重试, 投递一恢复就补发。
              savePending(targetKey, ctx)
              log(`L1[${targetKey}]: 投递失败, 未记指纹, 已攒 ${ctxItemCount(ctx)} 条待下轮重试`)
            }
          } else {
            log(`L1[${targetKey}]: ${label} 但内容与上次唤醒相同且未过冷却期, 跳过重复唤醒`)
            // 内容与上次唤醒完全重合 → pending 已无新信息, 清掉避免无限累积
            if (pending) savePending(targetKey, null)
          }
          continue
        }
        // SemIf 边界 (target 专属 question) —— 走到这里说明该 target 没有在 collect 里前置判定
        if (limited) { log(`L1[${targetKey}]: 冷却中, 跳过 SemIf 边界判定`); continue }
        // 咨询门 (target 可选声明): 数值已能定案时不调模型。磁盘安全区里
        // 模型没有可裁量的信息, 调了只会把百分比读成「过高」反复误报。
        if (typeof target.semifGate === 'function' && !target.semifGate(ctx)) {
          log(`L1[${targetKey}]: 未达语义判定门(数值安全区), 跳过 SemIf`)
          continue
        }
        const state = {
          since: targetFacts[0]?.ts ?? Date.now(),
          count: targetFacts.length,
          ...ctx,
        }
        const d = await semifDecide(state, target.semif.question, target.semif.options, targetKey)
        // 日志必须说真话: 后端可切 semif/jev/jevlocal, 写死 "SemIf" 会让排障
        // 误判成"还在走本地模型"(本机 Intel Mac 上本地模型必然失败, 见 REFLEX-PATCH.md)。
        log(`L1[${targetKey}]: ${configuredBackend() || 'semif'} winning=${d.winning} pYes=${d.pYes.toFixed(3)}`)
        if (d.pYes >= cfg.l1.threshold) {
          if (contentChanged(targetKey, fp)) {
            const delivered = await wakeL2(target.render(ctx, `(SemIf pYes=${d.pYes.toFixed(2)})`), target.wakeTo, target.wakeMode)
            if (delivered) {
              markDelivered(targetKey, fp, 'semif', ctx)
              if (pending) savePending(targetKey, null)
            } else {
              savePending(targetKey, ctx)
              log(`L1[${targetKey}]: 投递失败, 未记指纹, 已攒 ${ctxItemCount(ctx)} 条待下轮重试`)
            }
          } else {
            log(`L1[${targetKey}]: SemIf 触发但状态冷却中, 跳过重复唤醒`)
          }
        }
      } catch (e) {
        log(`L1[${targetKey}] error: ${e.message}`)
        if (targetFacts.length) rememberFailedFacts(targetKey, targetFacts)
      }
    }
  }

  // ---------- 启动 ----------
  // 单节拍自适应调度: 节拍 = min(全局 L0/L1 间隔, 所有源/target 自己声明的更小间隔)。
  // 为什么不用两个固定 setInterval: 旧实现里「源声明 200ms」只会被当成 0(=每轮都采),
  // 而轮次本身 60s 一次 —— 快速源永远快不起来。这里把节拍与每个源/target 的
  // due 判定分开: 节拍只保证「到点有人跑」, 谁跑由 collectOnce/decideOnce 内部的 due 门控决定。
  // 下限 250ms: 配置写 0/负数时不至于忙等。
  const computeTickMs = () => {
    let t = Math.min(cfg.l0.intervalMs ?? 60_000, cfg.l1.intervalMs ?? 60_000)
    for (const n of Object.keys(SCRIPT_SOURCES)) {
      const iv = SCRIPT_SOURCES[n]?.intervalMs
      if (Number.isFinite(iv) && iv > 0 && iv < t) t = iv
    }
    for (const k of activeTargets) {
      const iv = targetEvalMs(k)
      if (Number.isFinite(iv) && iv > 0 && iv < t) t = iv
    }
    return Math.max(t, 250)
  }
  let tickTimer = null
  let stopped = false
  const armTick = () => {
    if (stopped) return
    const tick = computeTickMs()
    tickTimer = setTimeout(() => {
      // L0 先跑, 跑完立刻判 —— 不能让「同一拍里判定读到采集之前的游标」白丢一拍
      // (实测: 并发跑时决定性的那次判定抢先读到旧游标, 唤醒整整晚一拍)。
      // 但一个慢源(x-timeline 起浏览器要 60s)也不能把 L1 拖住, 所以加一拍兜底:
      // 采集没回来也照判, 只是本轮没有新事实。
      let fired = false
      const fireDecide = () => {
        if (fired) return
        fired = true
        clearTimeout(guard)
        decideOnce({ scheduled: true }).catch(e => log(`L1 err: ${e.message}`))
      }
      const guard = setTimeout(fireDecide, tick)
      guard.unref?.()
      collectOnce({ scheduled: true }).catch(e => log(`L0 err: ${e.message}`)).then(fireDecide)
      armTick()
    }, tick)
    tickTimer.unref?.()
  }
  // 配置卫生提示必须在启动时就报一次, 不能只挂在 refreshDiscovery 里 ——
  // 那条路径要等第一轮采集才走到, 而采集现在归调度器(是副作用)。
  try { warnRedundantConfig() } catch (e) { log(`配置卫生检查失败: ${e.message}`) }

  // 调度器是一个【副作用】, 所以走宿主的效果通道注册(照 cordis 惯例: 立即执行 setup,
  // 其返回值是 dispose)。这样做的实际好处: 测试里 ctx.effect 是空实现 → 计时器根本不起,
  // 「手工跑一轮 collectOnce/decideOnce」的用例不会跟后台节拍抢同一批事实。
  try {
    ctx.effect(() => {
      collectOnce({ scheduled: true }).catch(() => {})
      armTick()
      return () => { stopped = true; if (tickTimer) clearTimeout(tickTimer) }
    }, 'dsh-reflex: L0/L1 tick')
  } catch (e) { log(`L0/L1 调度注册失败: ${e.message}`) }

  const fastTicks = [['l0', cfg.l0.intervalMs], ['l1', cfg.l1.intervalMs]]
    .map(([k, v]) => `${k}=${v}ms`).join(' ')
  log(`dsh-reflex installed: ${fastTicks} tick=${computeTickMs()}ms target="${cfg.l1.targetBot}" sources=[${effectiveSources().join(',')}] targets=[${activeTargets.join(',')}]`)
  try {
    const routes = Object.keys(ALL_TARGETS).filter(k => ALL_TARGETS[k] && ALL_TARGETS[k].wakeTo)
      .map(k => `${k}→${resolveWakeTarget(ALL_TARGETS[k].wakeTo).label}`)
    if (routes.length) log(`L2 wake routes(override): ${routes.join(', ')}`)
  } catch (e) { log(`log wake routes fail: ${e.message}`) }
  // scriptEnv 一并返回: 密钥注入是"必须可验证"的逻辑(读代码相信不算证据),
  // 测试直接调它比对环境变量, 不必真跑一轮采集。
  return { collectOnce, decideOnce, wakeL2, scriptEnv }
}
