# ADR

## ADR-001：采集 offset 两阶段确认（`.next` + ack）

**背景**：collector 先把 facts 打到 stdout，再写 `seen-*.json` 的字节 offset；插件在 collector 退出后才把 facts 落到 `facts/` 存储。若 collector 写完 offset 后插件崩溃/写盘失败，这段生产者数据会被标记为已消费且永远不再读。

**备选方案**：
1. 直接提交 offset（现状）——简单，但有不可恢复的丢数窗口。
2. 插件把 facts 持久化后回写 offset——需要把 offset 从脚本协议里搬到插件，改动所有 collector，收益大但侵入大。
3. Collector 两阶段：候选状态写 `<state>.next`，插件只在 `appendFact` 全部成功后写 `$REFLEX_HOME/.collector-acks/<source>`；collector 下次启动发现 ack 比 `.next` 新才 `os.replace(.next, state)` 提升为已提交。手工运行（无 `REFLEX_PLUGIN_INVOKED=1`）保持立即提交，兼容现有脚本。

**选择**：方案 3。

**影响**：
- 采集/facts 持久化至少一次（at-least-once）：崩溃后可能回放一小段，但不再丢数。回放由稳定 ID / exactDedupe 吸收。
- 只有采用两阶段协议的 collector 受益；其余 collector 照旧但插件写 ack 无副作用。
- 状态文件增加 `.next` 和 `.collector-acks/`，需纳入清理/备份范围。

## ADR-002：Target 失败重试缓冲（`failed-facts.json`）

**背景**：`decideOnce` 在进入 target 循环前就 `advanceCursor`。target 脚本超时/异常退出/输出损坏时只记日志，这一批 facts 永久越过。

**备选方案**：
1. 把 `advanceCursor` 移到整个循环之后——一个 target 失败会导致已成功的其他 target 重复执行，语义错误。
2. 不推进游标，整批重读——会让所有 target 都重复处理，且无法按 target 隔离。
3. 每个 target 独立保存失败批次的 facts 到持久化 `failed-facts.json`；游标照常推进（避免重复读其他源），失败的 target 下一轮把重试 facts 与新 facts 合并后再判；成功（含明确“不唤醒”）后清除。失败记录带上限、过期时间与尝试次数，防止永久故障造成无界重试。

**选择**：方案 3。

**影响**：
- 脚本 target 异常/超时不再吞掉那一批事实；同源其他 target 不受影响。
- 崩溃窗口（`advanceCursor` 之后、target 执行前进程被杀）仍在；彻底解决需要持久化待判定批次（本 ADR 不覆盖）。重试缓冲是有限步改进，不承诺严格 exactly-once。

## ADR-003：事件身份与去重键分离

**背景**：
- live-asr 的 id 是流相对 `end`（`live-asr:{end}`），sox 重启后流时间从 0 重新计；两场面试同一偏移结束会撞 id，exactDedupe 可能压制新语音。当前 556 条合格转写暂未观察到重复 end，但结构风险成立。
- screen-ocr 的 fallback id 是最长三行摘要；现场 192 个不同 core 共用一个 id（飞书页），且合成实验证明两道不同题目共用长页头会得到同一个 id。配合 exactDedupe 历史，真实新题可能被永久压制。

**决策**：
- ASR：生产者每次进程启动生成 `sid`（会话 ID，持久化写入每条 transcript 记录），collector 用 `live-asr:{sid}:{end:.2f}` 作为 id；无 `sid` 的旧记录保持原 id（兼容）。
- OCR：保留现有 `raw.id` 作为题目/页面身份；collector 额外写 `contentKey`（规范化 core 的 sha1）。target 只为 URL slug 身份用 `id` 去重（同一题页面状态变化仍稳定）；非 URL 身份用 `id:contentKey` 作为 `fingerprint.ids` 里的去重键。这样两道题共享长页头时内容键不同仍会唤醒；同一题 OCR 轻微抖动由 producer 的 0.99 同屏过滤吸收。代价是非 URL 题在较大 OCR 变体下可能多唤醒一次（可接受：漏题比重投更糟）。

**影响**：
- 去重键和展示/标注 id 可以不同；`fingerprint.ids` 使用去重键，`items[].id` 保持可读。
- 旧 pushed 记录里的旧格式 id 不迁移；URL 题保持原 id，非 URL 题升级后首次会视为新内容（一次性）。

## ADR-004：Collector 文件身份与轮转处理

**背景**：offset 只在 `size < offset` 时重置；同名文件被替换为更大文件、或同 inode 截断后快速增长，会从旧偏移读到新文件中间；状态损坏会从 0 全量回放。

**决策**：state 增加 `ino` 与 `head`（文件前 256 字节 sha1）。启动时发现 inode 或 head 变化则 offset 重置为 0；`size < offset` 仍重置。旧 state 无这些字段时沿用旧行为（只按 offset），下次写入时补全。

**影响**：文件替换/截断后可能回放内容（由 id/去重吸收），不会把新文件中间截断；文件身份校验只在 collector 内，不改变 producer 格式。

## ADR-005：判定结果协议校验（fail-open，不改变 jev 归一策略）

**背景**：target 旧代码只取 `probs.get("yes", 0.0)`；缺 yes、长度不一致、NaN/越界概率会被当成正常分数（可能与阈值比较后静默压制）。但 `jev-score` 现有单测明确要求“端点缺某选项时补 0 并重新归一”，所以不在 CLI 层破坏该行为，而在业务 target 边界做严格校验。

**决策**：两个 target 的 `score()` 要求 `option_ids` 恰为 `{yes,no}`、`probabilities` 等长、有限、在 [0,1]、sum 在 1±0.05；否则返回 `(None, "bad scorer result: ...")`，走既有 fail-open 并让台账 `p_yes=None` 暴露异常。同步用 `TemporaryDirectory` 清理评分临时目录。

**影响**：协议异常不再伪装为正常概率；合法但极端的概率（如 0/1）仍可。`jev-score` 归一策略保持不变，后续若要更严可另立 ADR。

## ADR-006：不可变原图与临时目录生命周期

**背景**：screen-ocr fact 的 `shot` 全指向 `last.jpg`，历史消息查看旧题时图已漂移；producer/target 的 `mkdtemp` 从不清理。

**决策**：
- producer 每条落盘记录把缩略图复制到 `~/screen-capture/shots/<时间>-<textHash>.jpg`，写入 `rec.shot`；保留最近 300 张；仍覆盖写 `last.jpg` 兼容旧消费者。
- collector 优先透传 `rec.shot`，旧记录无该字段才回退 `last.jpg`。
- producer 的 mkdtemp 用 `atexit` 清理；target 评分用 `TemporaryDirectory` 自动清理。

**影响**：历史记录原图稳定，磁盘增长有界；旧 JSONL/旧引用继续可用。

## ADR-007：健康检查覆盖流式源并修正 paused 判定

**背景**：reflex-health 的 `source-silent` 只默认覆盖 disk/swap/mail；且暂停判定查 `$REFLEX_HOME/<src>.paused`，实际 marker 在 `$REFLEX_HOME/collectors/<src>.paused`，若把流式源纳入阈值会在暂停时误报静默。

**决策**：健康脚本同时检查 `collectors/<src>.paused` 与旧路径。**不把 live-asr / screen-ocr 纳入 `source-silent`**：它们是事件型源，用户不在面试/共享屏幕时没有新事实是正常状态；纳入静默阈值会在恢复后必然误报（screen-ocr 前台是本机工作台时每轮都会跳过）。它们仍受日志里的 `L0 <src> failed` / `L1[<src>] error` / `wake-failed` 检查覆盖；生产者进程级心跳留待单独实现。

**影响**：暂停期间与无内容期不误报；采集器硬失败仍会被健康检查发现；真正需要“进程还活着”的探针后续以独立指标补充。

## ADR-002 修订：游标推进前持久化待判定 facts

**背景**：原实现先 `advanceCursor(next)`，再按 target 执行；进程在两者之间被杀仍会丢整批。failed-facts 只覆盖可捕获的 target 异常。

**决策**：在 `advanceCursor` 之前调用 `enqueueFactsForTargets(facts)`：把每个活跃 target 关心的这一批 facts 持久化进 `failed-facts.json`（按 fact.id 去重，单 target 上限 1000 = 单轮 facts 上限），再推进游标。target 成功（含 `wake:false`）即清空对应条目；进程崩溃则重启后从持久化缓冲重试。限流且不支持 mergeCtx 的 target 保持旧语义：不入缓冲、直接跳过。

**影响**：关闭了“游标已推进但 target 未执行”的崩溃窗口；代价是每轮有一次小文件写入。失败缓冲的 30 分钟/50 次上限仍生效，超过后按既有规则丢弃并记日志。`failed-facts.json` 角色从“失败重试”扩展为“待判定持久化缓冲”。

## ADR-008：shadow 评分完全异步化

**背景**：shadow 模式只观察评分、不应用阈值，但旧实现同步等待 scorer，慢评分会阻塞业务唤醒（live-asr 尤其）。

**决策**：两个 target 在 `shadow` 模式下不再等待 scorer：构造评分 payload，通过独立 Python 子进程（`start_new_session=True`，stdout/stderr 到 DEVNULL）在后台调用 scorer 并追加 `shadow/*-gate.jsonl`；target 立即输出业务唤醒（p_yes=None，note="shadow async"）。`on` 模式仍同步评分并保留 fail-open/连续性告警；`off` 不同步评分。
后台子进程使用 `TemporaryDirectory`，带与同步路径一致的协议校验；超时/异常写 `p_yes=null` 与原因。子进程被独立 session 隔离，不受插件超时杀 target 进程组影响。

**影响**：shadow 永不阻塞业务链路，但 ledger 写入会比唤醒晚几秒；`trailing_failures` 在 shadow 下基于已落盘记录判断，可能短暂滞后。评分仍受 scorer 自身 timeout 约束，后台进程不无限堆积（每次 target 触发一个、通常瞬间结束）。

## ADR-009：日志/facts/ledger 轮转（rotate-artifacts.py）

**背景**：`dsh-reflex.log` 曾 8MB+、`live.log`/`record.log` 40MB+，`facts/` 与 gate ledger 持续增长；旧实现只在插件 install 时按 8MB 轮转一次 `dsh-reflex.log`。

**决策**：新增 `defaults/tools/rotate-artifacts.py`，由 `reflex-health` 每 10 分钟调用一次：
- 大活跃文件（reflex 日志、gate ledger、screen/audio 日志）超过阈值后 **rename 为 `<file>.<timestamp>`** 并创建新的空活跃文件；不 copytruncate，避免写入者 fd 丢失片段。
- 归档的压缩/删除要求 mtime 足够旧（默认 24h/30d），避免仍被长驻进程（sox 等）写入的归档被误删。
- `facts/*/*.jsonl` 默认 14 天后 gzip、365 天后删除；`cursor.json` 指向的活跃文件永不压缩/删除。
- 规则可由 `$REFLEX_HOME/rotate-config.json` 覆盖。

**影响**：磁盘占用有界；rename 后长驻 fd 可能继续写旧归档一段时间，但不会丢数据；facts 旧文件归档后不再被 `readNewFacts` 读，但 cursor 受保护且只保留必要历史。

## ADR-010：screen-ocr 题目级短期去重（P0/P1/P2 结果）

**背景**：同一道题在屏幕上出现时，背景窗口变化/OCR 退化（例如 2547 个重复 `WESP`）会改变整屏 `contentKey` 与 `stable_id`，exactDedupe 无法识别同题；语义评分对“题目+背景”仍给高分，第二屏在 60s 冷却后经 pending 补投，造成重复唤醒。另发现 `mergeScriptDecisions` 仍按 `id` 合并 pending，会合并掉同 `id` 不同 `contentKey` 的两道题（漏题）。

**决策**：
- P0：pending 合并统一使用 `dedupe_id ?? id`，与 exactDedupe/stateFingerprint 一致。
- P1：新增 `defaults/tools/screen_ocr_dedupe.py` 纯函数：OCR 重复行/token 清理、题面行提取（TASK_RE + 背景日志行过滤）、归一化内容签名、相似度诊断/高置信判重。target 在 `strip_editor_pane` 后清理派生文本并输出 `qlines/qkey`；原始 OCR 仍原样保留。
- P2：plugin 维护每个成功投递 target 的 `recentQuestions`（TTL 10 分钟、最多 64 条、只存题面行/qkey/id），投递成功才记录；pending/新批次都先过滤高置信同题。高置信规则：至少 2 条归一题面行命中、已存题面覆盖率 ≥80%、候选不得有新增题面行（避免“旧题+新题”同屏时漏新题）；URL slug 冲突则否决。`questionDedupe` 支持 off/shadow/on，shadow 写 `shadow/question-dedupe.jsonl` 但不压制；当前 screen-ocr 设为 on。证据不足/题面提取失败保持放行。
- 保留全屏截图、ADR-003 的整屏身份与 exactDedupe，不做模糊传递（A≈B、B≈C 不推导 A≈C）；模糊相似度仅写 shadow 诊断，不自动压制。

**验证**：真实 MinStack 两屏题面 4/4 行匹配（高置信同题），738 条历史 facts 的离线回放中 39 条 wouldSuppress / 8 个唯一对，均为同题不同 OCR/背景版本；P0/P1/P2 单测及既有测试通过。2026-12-29 实测发现 OCR 会对同一题面输出 `O(n^{2})` / `O(n^2)` 两种复杂度写法；归一化已去掉 `^`/`_` 后的分组花括号并补回归测试，真实两屏的 qlines/qkey 现完全一致。
