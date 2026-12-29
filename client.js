window.__ModuleLoader__.load({
	id: "dsh-reflex",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		const react = require("react");
		const react_jsx_runtime = require("react/jsx-runtime");
		const ui = require("@deepseek-ai/dsh-client-ui-primitives");

		//#region locales
		const NS = "dshReflex.config";

		const zh = {
			title: "分层智能体",
			description: "选择 L1 语义判定用哪个后端，以及托管 Jev 的端点和模型。",
			backend: "决策后端",
			backendHint: "留空=semif（本地模型，不联网）｜jev=TypeSafe 托管（内容会离开本机）｜jevlocal=本地同款端点",
			jevBaseUrl: "Jev 端点",
			jevBaseUrlHint: "TypeSafe: https://api.typesafe.ai ｜ OpenRouter: https://openrouter.ai/api ｜ Vercel: https://ai-gateway.vercel.sh/typesafe/v1 ｜ 本地: http://127.0.0.1:30001",
			jevModel: "Jev 模型",
			jevModelHint: "TypeSafe/local: jev-latest ｜ OpenRouter: typesafe/jev-1.13 ｜ Vercel: typesafe-ai/jev。生产环境请钉住具体版本。",
			cfgTitle: "判定后端",
			cfgShow: "展开配置",
			cfgHide: "收起",
			cfgNow: "当前",
			cfgSummaryUnknown: "读不到当前配置",
			cfgBackendDefault: "semif（本地模型，默认）",
			cfgNoHook: "宿主没有提供配置表单接口，无法在这里修改 —— 请到设置 → 插件 → 分层智能体 里改。",
			apiKey: "Jev API key",
			apiKeyHint: "存进 DSH 的凭据存储(只有上行写入, 没有读回路径)。插件从凭据文件的 refs 段按 JEV_API_KEY 读取。",
			apiKeySet: "已设置",
			apiKeyUnset: "未设置",
			overridden: "已覆盖",
			reset: "恢复默认",
			readOnly: "本部署的设置为只读。",
			unavailable: "插件未加载，暂时无法配置。",
			save: "保存",
			saving: "保存中…",
			saveFailed: "保存失败，已保留你的输入。",
			saveError: "保存被拒绝的原因：",
			diagNotLanded: "保存未生效 —— 改动没有被接受。",
			diagErrorPrefix: "保存出错：",
			// —— 数据源页面（主列整页） ——
			srcNav: "Trigger",
			srcTitle: "Trigger",
			srcDesc: "采集源负责抓数据；判定（L1）决定什么情况叫醒你。这里开关每一路采集：暂停写的是磁盘上的 <name>.paused 标记，采集器下一轮读到，不用改 profile，也不用重启。",
			srcRefresh: "刷新",
			srcLoading: "读取中…",
			srcSummary: "{n} 个采集中 · {m} 个已暂停",
			srcColName: "名称",
			srcColEvery: "间隔",
			srcColToday: "今日",
			srcColLast: "最近成功",
			srcColState: "状态",
			srcColAction: "操作",
			srcColDest: "投递",
			destDefault: "默认（跟随宿主）",
			destTitle: "这个源的告警投到哪里。改完立即生效，不用重启 DSH。",
			destStale: "宿主是旧版：重启 DSH 之后才能改投递目标。",
			destNoTarget: "只采集、不判定，没有可设的投递目标",
			destSession: "DSH 会话：",
			destSessionGone: "（已失效）",
			delBtn: "删除",
			delTitle: "删除数据源",
			delBody: "文件会被移进回收目录（.trash/），不是直接删掉 —— 改名移回就能恢复。",
			delFiles: "会移走这些文件（存在才动）：",
			delAlsoTarget: "同时删除判定脚本 targets/{name}.sh",
			delAlsoTargetHint: "不勾就只删采集器，L1 判定脚本留在原地。",
			delCancel: "取消",
			delConfirm: "删除",
			delBusy: "正在删除…",
			delDone: "已移到回收目录：",
			delFailed: "没删成：",
			aboutBtn: "说明",
			aboutTitle: "这个源是干什么的（读自采集器脚本头部注释，不是另写的）",
			aboutJudge: "判定",
			destMentions: "叫醒",
			destMentionsTitle: "投进群后要 @ 谁。不叫醒任何人时，群里没有 Bot 会接手这条。",
			destMentionsEmpty: "这个群没有可叫醒的成员",
			srcPause: "暂停采集",
			srcResume: "恢复采集",
			srcWorking: "处理中…",
			srcStateOn: "采集中",
			srcStateIdle: "无数据",
			srcStatePaused: "已暂停",
			srcStateFailed: "失败",
			srcBuiltinTitle: "内置源",
			srcBuiltinHint: "由 profile 的 l0.sources 控制，改后需重载 DSH。",
			srcBuiltinAct: "profile 控制",
			srcEmpty: "collectors 目录还没有脚本：把 <name>.sh 放进去即启用。",
			srcLoadFail: "读取失败",
			srcRetry: "重试",
			srcFollowing: "跟随全局",
			srcAdd: "添加数据源",
			srcAddBack: "返回列表",
			addDesc: "三段式：采什么 → 多久 → 何时叫醒。填完点创建，脚本落盘即生效。",
			addGive: "采什么",
			addGiveHint: "一条命令，它的输出就是数据：每行一个 JSON 对象。去重、首跑建水位、失败标记都由这一层包好。",
			addName: "名称",
			addNameHint: "会变成 collectors/<name>.sh 的文件名，也是 targets 里的源名。",
			addNameRule: "a-z 0-9 . _ -",
			addOptional: "选填",
			addInterval: "采集间隔",
			addProbeHint: "15 秒超时 · 只读输出，不写盘",
			addWritesTitle: "会写入",
			addTriggerLegend: "叫醒条件",
			unitMin: "分钟",
			unitHour: "小时",
			unitSec: "秒",
			addAbout: "一句话用途",
			addAboutHint: "选填。写进脚本头与 schema，方便以后自己看懂。",
			addCmd: "采集命令",
			addCmdHint: "例：curl -s https://example.com/api | jq -c '.[]'。可用 $REFLEX_HOME 定位状态文件。",
			addProbe: "试跑",
			addProbing: "试跑中…",
			addProbeLines: "输出 {lines} 行，其中 {valid} 行是合法 JSON",
			addProbeEmpty: "命令没有输出（退出 0 + 空输出 = 本轮无新数据）",
			addProbeTimeout: "跑了 15 秒还没结束，已被杀掉",
			addProbeRc: "退出码 {code}（非 0 会被记成 failed，没找到数据请接 || true）",
			addProbeStderr: "stderr 末行：",
			addWhen: "多久采一次",
			addWhenHint: "采集间隔。落盘即生效（热发现）：不用改 profile，也不用重启。",
			addTrigger: "什么时候叫醒我",
			addTriggerHint: "决定要不要生成 targets/<name>.sh。不命中就一个字都不输出。",
			addModeAll: "任何新条目",
			addModeAllHint: "每有一条新数据就叫醒。源本身只产出值得看的东西时选这个。",
			addModeMatch: "命中关键词",
			addModeMatchHint: "内容里出现任意一个关键词才叫。适合盯人名、公司名、事件词。",
			addModeSemantic: "语义判据（先影子）",
			addModeSemanticHint: "写一句判据，本地模型逐条打分。先只记账不叫醒，攒够样本再拟合阈值。",
			addModeOff: "只采集，不叫醒",
			addModeOffHint: "只进 L0 事实层，留给 L2 自己查。",
			addKeywords: "关键词",
			addKeywordsHint: "逗号 / 顿号 / 换行分隔，命中任意一个即可",
			addCriteria: "判据",
			addCriteriaHint: "一句话。措辞一变分数会整体位移，所以先影子。",
			addPreview: "将要做的事",
			addFiles: "会写 collectors/{name}.sh 与两个配置；TRIGGER 不是「只采集」时再写 targets/{name}.sh 与它的配置。",
			addCreate: "创建",
			addCreating: "创建中…",
			addCancel: "取消",
			addNeedName: "先给这个源起个名字",
			addNeedCmd: "还没有采集命令",
			addNeedKeywords: "「命中关键词」至少写一个词",
			addNeedCriteria: "「语义判据」需要一句话",
			addNeedReload: "宿主里的插件还是旧版（不认识 create）：重启 DSH 之后这个入口才能真的写盘。",
			createdOk: "已创建 {name}：开始采集，首跑只建水位（不发存量）。",
			// 一句话建源（2026-11-25 起界面只剩这一个入口）
			addAskTitle: "一句话加监控",
			addAskPlaceholder: "例：盯着 arxiv cs.SE 有新论文就叫我",
			addAskSend: "交给 {target}",
			targetLabel: "投给",
			targetDefault: "默认",
			targetMismatch: "宿主是旧版：实际投给了 {actual}，不是 {want}。重启 DSH 之后才会按你选的投。",
			addAskSending: "投递中…",
			addAskSent: "已交给 {target}：它去写采集器并自验，建好后列表里会出现这一行（它正忙时会排队）。",
			addAskHint: "不用填字段：原话会原样交给 Chief，由它按 reflex-datasource 写采集器并跑一遍验证。",
			addAskNeedSentence: "先写一句话：监控什么、什么情况叫你。",
			addAskTooLong: "那句话太长了（上限 500 字），拆成两个监控更清楚。",
			addAskReload: "宿主里的插件还是旧版（不认识 delegate）：重启 DSH 之后这个按钮才真的把话交给 Chief。",
			// 逐行判定调优
			tuneBtn: "调优",
			tuneTitle: "调这个源的判定：阈值与判据（交给 Chief 按 reflex-tuning 执行）",
			tuneNoTarget: "这个源只采集、不判定，没有可调的东西",
			staleHost: "宿主里的插件是旧版（列表里没有 hasTarget）：重启 DSH 之后「调优」按钮才可点。",
			tuneRunning: "投递中…",
			tuneSent: "已把 {name} 的判定调优请求交给 {target}",
			tuneDialogTitle: "调优这个源的判定",
			tuneDialogWhat: "它会先读现场（影子样本、当前阈值、判据原文），再按样本量决定能不能动手。你写的要求会原样交给它。",
			tuneDialogSource: "数据源",
			tuneDialogWho: "交给",
			tunePrefLabel: "你的要求（可选）",
			tunePrefPlaceholder: "例：宁可少叫我几次，也别漏掉事故；阈值按最近两周的样本校准",
			tunePrefHint: "最多 500 字。留空就按现有口径调。Ctrl/⌘ + Enter 开始，Esc 取消。",
			tuneStart: "开始调优",
			tuneCancel: "取消",
			tunePrefDropped: "已投给 {target}，但你写的要求没带上（宿主里的插件是旧版）：重启 DSH 之后重发才会带上。",
			tuneTooLong: "要求太长了（上限 500 字），挑最要紧的两三句。",
			tuneReload: "宿主里的插件还是旧版（不认识 tune）：重启 DSH 之后这个按钮才生效。",
			srcNew: "新"
		};

		const en = {
			title: "Layered Agent",
			description: "Which backend scores L1 decisions, and the hosted Jev endpoint and model.",
			backend: "Decision backend",
			backendHint: "Blank = semif (local model, no network) | jev = TypeSafe hosted (content leaves this machine) | jevlocal = same wire format on a local endpoint",
			jevBaseUrl: "Jev endpoint",
			jevBaseUrlHint: "TypeSafe: https://api.typesafe.ai | OpenRouter: https://openrouter.ai/api | Vercel: https://ai-gateway.vercel.sh/typesafe/v1 | local: http://127.0.0.1:30001",
			jevModel: "Jev model",
			jevModelHint: "TypeSafe/local: jev-latest | OpenRouter: typesafe/jev-1.13 | Vercel: typesafe-ai/jev. Pin a version in production.",
			cfgTitle: "Decision backend",
			cfgShow: "Configure",
			cfgHide: "Collapse",
			cfgNow: "Current",
			cfgSummaryUnknown: "Current settings unavailable",
			cfgBackendDefault: "semif (local model, default)",
			cfgNoHook: "The host does not offer a settings form here — change it under Settings → Plugins → Layered Agent.",
			apiKey: "Jev API key",
			apiKeyHint: "Stored in DSH's credential store (write-only: no read path returns it). The plugin reads it from the credentials file's refs section under JEV_API_KEY.",
			apiKeySet: "Set",
			apiKeyUnset: "Not set",
			overridden: "Overridden",
			reset: "Reset to default",
			readOnly: "This deployment stores settings read-only.",
			unavailable: "This plugin is not loaded, so it cannot be configured right now.",
			save: "Save",
			saving: "Saving…",
			saveFailed: "The deployment did not accept these values; they were left for you to correct.",
			saveError: "Why the save was refused:",
			diagNotLanded: "Save did not take effect — the change was not accepted.",
			diagErrorPrefix: "Save failed: ",
			// —— sources page (global main panel) ——
			srcNav: "Trigger",
			srcTitle: "Trigger",
			srcDesc: "Collectors gather data; judgement (L1) decides what wakes you. Each switch writes <name>.paused on disk, which the collector reads on its next round — no profile edit, no restart.",
			srcRefresh: "Refresh",
			srcLoading: "Loading…",
			srcSummary: "{n} collecting · {m} paused",
			srcColName: "Name",
			srcColEvery: "Every",
			srcColToday: "Today",
			srcColLast: "Last success",
			srcColState: "State",
			srcColAction: "Action",
			srcColDest: "Deliver to",
			destDefault: "Default (follow host)",
			destTitle: "Where this source's alerts go. Takes effect immediately; no DSH restart needed.",
			destStale: "Host is older: restart DSH before changing the delivery target.",
			destNoTarget: "Collect only, no decision step: no delivery target to set",
			destSession: "DSH session: ",
			destSessionGone: " (missing)",
			delBtn: "Delete",
			delTitle: "Delete source",
			delBody: "The files move into .trash/ instead of being deleted — rename them back to undo.",
			delFiles: "Files that move (only the ones that exist):",
			delAlsoTarget: "Also delete its target script targets/{name}.sh",
			delAlsoTargetHint: "Leave it unchecked to delete only the collector.",
			delCancel: "Cancel",
			delConfirm: "Delete",
			delBusy: "Deleting…",
			delDone: "Moved to the trash folder: ",
			delFailed: "Not deleted: ",
			aboutBtn: "What",
			aboutTitle: "What this source does (read from the collector script header, not written twice)",
			aboutJudge: "Decides",
			destMentions: "Call",
			destMentionsTitle: "Who to @ when this lands in the group. With nobody called, no Bot picks it up.",
			destMentionsEmpty: "This group has no member to call",
			srcPause: "Pause",
			srcResume: "Resume",
			srcWorking: "Working…",
			srcStateOn: "Collecting",
			srcStateIdle: "No data",
			srcStatePaused: "Paused",
			srcStateFailed: "Failed",
			srcBuiltinTitle: "Built-in sources",
			srcBuiltinHint: "Controlled by the profile's l0.sources; reload DSH after changing them.",
			srcBuiltinAct: "Profile-controlled",
			srcEmpty: "No scripts in collectors yet — drop a <name>.sh there to enable one.",
			srcLoadFail: "Read failed",
			srcRetry: "Retry",
			srcFollowing: "Follows global",
			srcAdd: "Add data source",
			srcAddBack: "Back to list",
			addDesc: "Three stages: feed, every, wake. Create writes the scripts; they apply straight from disk.",
			addGive: "What it feeds",
			addGiveHint: "One command; its output is the data, one JSON object per line. Dedup, first-run watermark and failure marking are handled here.",
			addName: "Name",
			addNameHint: "Becomes the file name collectors/<name>.sh and the source name in targets.",
			addNameRule: "a-z 0-9 . _ -",
			addOptional: "optional",
			addInterval: "Interval",
			addProbeHint: "15s timeout · reads output, writes nothing",
			addWritesTitle: "Writes",
			addTriggerLegend: "Wake condition",
			unitMin: "min",
			unitHour: "h",
			unitSec: "s",
			addAbout: "One-line purpose",
			addAboutHint: "Optional. Written into the script header and the schema.",
			addCmd: "Collect command",
			addCmdHint: "e.g. curl -s https://example.com/api | jq -c '.[]'. $REFLEX_HOME points at the state directory.",
			addProbe: "Try it",
			addProbing: "Running…",
			addProbeLines: "{lines} lines, {valid} of them valid JSON",
			addProbeEmpty: "The command printed nothing (exit 0 + empty output = nothing new this round)",
			addProbeTimeout: "Still running after 15s, so it was killed",
			addProbeRc: "Exit code {code} (non-zero is recorded as failed; append || true when empty is normal)",
			addProbeStderr: "Last stderr line: ",
			addWhen: "How often it runs",
			addWhenHint: "Collection interval. Applies from disk (hot discovery): no profile edit, no restart.",
			addTrigger: "When to wake you",
			addTriggerHint: "Decides whether targets/<name>.sh is written. No hit means no output at all.",
			addModeAll: "Any new item",
			addModeAllHint: "Wake on every new fact. Use it when the source only emits things worth seeing.",
			addModeMatch: "Keyword hit",
			addModeMatchHint: "Wake only when the content contains one of the keywords.",
			addModeSemantic: "Semantic criterion (shadow first)",
			addModeSemanticHint: "One criterion; the local model scores each item. Shadow mode only records — fit a threshold later.",
			addModeOff: "Collect only",
			addModeOffHint: "Facts land in L0 for L2 to look up; nothing wakes.",
			addKeywords: "Keywords",
			addKeywordsHint: "Separated by commas or newlines; any hit wakes",
			addCriteria: "Criterion",
			addCriteriaHint: "One sentence. Wording shifts scores, so shadow first.",
			addPreview: "What will happen",
			addFiles: "Writes collectors/{name}.sh plus two config files; unless TRIGGER is collect-only, also targets/{name}.sh and its config.",
			addCreate: "Create",
			addCreating: "Creating…",
			addCancel: "Cancel",
			addNeedName: "Give this source a name first",
			addNeedCmd: "No collect command yet",
			addNeedKeywords: "Keyword mode needs at least one keyword",
			addNeedCriteria: "Semantic mode needs one sentence",
			addNeedReload: "The loaded plugin is older than this page (it does not know create). Restart DSH, then this button writes files.",
			createdOk: "Created {name}: collecting now; the first run only builds the watermark (no backlog).",
			// one-line creation (the only entry point since 2026-11-25)
			addAskTitle: "Add a monitor in one line",
			addAskPlaceholder: "e.g. tell me when arxiv cs.SE has a new paper",
			addAskSend: "Send to {target}",
			targetLabel: "Deliver to",
			targetDefault: "default",
			targetMismatch: "The loaded plugin is older: it delivered to {actual}, not {want}. Restart DSH to honor your choice.",
			addAskSending: "Sending…",
			addAskSent: "Handed to {target}: it writes the collector and verifies it; the row shows up here once created (it queues while busy).",
			addAskHint: "No fields: your words go to Chief verbatim, and it follows reflex-datasource to write the collector and verify it.",
			addAskNeedSentence: "Write one line: what to watch, and when to tell you.",
			addAskTooLong: "That line is too long (max 500 characters); two smaller monitors are clearer.",
			addAskReload: "The loaded plugin is older than this page (it does not know delegate). Restart DSH, then this button really hands the line to Chief.",
			// per-row judgement tuning
			tuneBtn: "Tune",
			tuneTitle: "Tune this source's judgement (threshold / criteria); Chief runs it via reflex-tuning",
			tuneNoTarget: "This source only collects and never judges; nothing to tune",
			staleHost: "The loaded plugin is older than this page (the list has no hasTarget). Restart DSH to enable the Tune buttons.",
			tuneRunning: "Sending…",
			tuneSent: "Judgement tuning request for {name} handed to {target}",
			tuneDialogTitle: "Tune this source's judgement",
			tuneDialogWhat: "It reads the current state first — shadow samples, the live threshold, the criteria text — then decides from the sample count whether it may touch anything. Your note goes through verbatim.",
			tuneDialogSource: "Source",
			tuneDialogWho: "Goes to",
			tunePrefLabel: "Your requirement (optional)",
			tunePrefPlaceholder: "e.g. wake me less often, but never miss an incident; calibrate on the last two weeks",
			tunePrefHint: "Up to 500 characters. Empty tunes against the current criteria. Ctrl/⌘ + Enter starts, Esc cancels.",
			tuneStart: "Start tuning",
			tuneCancel: "Cancel",
			tunePrefDropped: "Handed to {target}, but without your requirement — the loaded plugin is older than this page. Restart DSH, then send again to include it.",
			tuneTooLong: "That requirement is too long (500 characters max). Keep the two or three points that matter.",
			tuneReload: "The loaded plugin is older than this page (it does not know tune). Restart DSH, then this button works.",
			srcNew: "new"
		};

		function formLabels(t) {
			return {
				unavailable: t("unavailable"),
				readOnly: t("readOnly"),
				saveFailed: t("saveFailed"),
				save: t("save"),
				saving: t("saving")
			};
		}
		//#endregion

		//#region card
		/** 密钥在宿主凭据域里的引用名。插件读的是凭据文件 refs 段的同名键。 */
		const API_KEY_REF = "JEV_API_KEY";
		/** 只写控件在表单里暂存用的字段名。 */
		const API_KEY_FIELD = "apiKey";

		/**
		 * 桥接本插件配置命名空间的表单到插件页的暂存表单。
		 *
		 * 字段名必须与宿主 Config schema 里声明的键一致（decide.backend 等）——
		 * schema 是"这段配置能被面板服务"的前提，这里只是把它渲染出来。
		 *
		 * 密钥走另一条路：它**不在 Config schema 里**，而是通过凭据域写入
		 * （`credentials.set` 单向上行，没有任何读回路径）。插件侧从凭据文件的
		 * refs 段按同名键读取，两边对得上。
		 */
		var CardController = class {
			constructor(scope, ctx) {
				this.ctx = ctx;
				// 诊断文案必须跟随界面语言 —— 原来这两句是中文硬编码,
				// 英文界面下会中英混排。
				this.t = (ctx && ctx.locale && typeof ctx.locale.bind === "function")
					? ctx.locale.bind(NS)
					: (key) => key;
				this.credential = { ref: "", configured: false, writable: true };
				this.form = new ui.SettingsFormModel(scope, [
					// ⚠️ 字段名就是【配置根下的路径】, 必须与宿主 Config schema 的顶层键一致。
					//    嵌套(decide.backend)会让表单写出 path:["backend"] 而校验失败。
					ui.settingsTextField("backend"),
					ui.settingsTextField("jevBaseUrl"),
					ui.settingsTextField("jevModel")
				], [{ field: API_KEY_FIELD, write: (text) => this.writeKey(text) }]);
				// 把 scope.mutate 包起来记录真实失败原因。
				// 为什么: 上游 save() 里 `catch (_error) { this.failed = true }` 把异常丢了,
				// 而且 `if (!landed) { this.failed = true; return }` 连异常都没有 ——
				// 两种失败在界面上是同一句话, desktop 版又没有开发者工具可查。
				this.diag = "";
				const inner = scope.mutate.bind(scope);
				const self = this;
				scope.mutate = async function (ops, revision) {
					try {
						const ok = await inner(ops, revision);
						if (!ok) {
							// 只说人话 —— 原来把 writable/revision/ops 的原始 JSON 也摊在
							// 界面上, 用户看不懂, 而真正的原因早已被上游吞掉(见上面的注释)。
							self.diag = self.t("diagNotLanded");
						}
						return ok;
					} catch (error) {
						self.diag = self.t("diagErrorPrefix")
							+ (error && error.message ? error.message : String(error));
						throw error;
					}
				};
				this.store = this.form.bind(() => this.projection());
				this.unsubscribe = scope.subscribe(() => { this.readCredential(); });
				this.readCredential();
			}
			projection() {
				return {
					...this.form.shell(),
					backend: this.form.field("backend"),
					jevBaseUrl: this.form.field("jevBaseUrl"),
					jevModel: this.form.field("jevModel"),
					apiKey: this.form.field(API_KEY_FIELD),
					apiKeyConfigured: this.credential.configured,
					apiKeyWritable: this.credential.writable,
					scopeWritable: this.form.shell().writable,
					diag: this.diag
				};
			}
			/** 问凭据域：这个引用现在配了没有、能不能写。回复只带状态，不带值。 */
			async readCredential() {
				const ref = API_KEY_REF;
				const response = await this.ctx.remote.credentials.describe([ref]);
				if (!response || !response.ok) return;
				const view = response.value ? response.value[ref] : undefined;
				const next = {
					ref,
					configured: view ? view.configured === true : false,
					writable: view ? view.writable !== false : true
				};
				if (next.configured === this.credential.configured && next.writable === this.credential.writable) return;
				this.credential = next;
				this.store.set(this.projection());
			}
			/** 写入暂存的密钥，再回读"宿主是否已持有"。 */
			async writeKey(value) {
				await this.ctx.remote.credentials.set(API_KEY_REF, value);
				await this.readCredential();
				return this.credential.configured;
			}
			/** 页面 slot 注入的那一面：快照 + 表单动作。 */
			inject() {
				return { hooks: { card: this.store }, ...this.form.actions() };
			}
			dispose() {
				this.unsubscribe();
				this.form.dispose();
			}
		};

		//#endregion

		//#region sources page
		/**
		 * 数据源页面：侧栏一行入口 + 主列整页。
		 *
		 * 为什么是整页而不是弹层：弹层锚在侧栏底部，宽度被侧栏挤到 560px，十行源要横向缩，
		 * 点到别处还会消失。宿主有 root 级 keyed `main` 槽（Plugins 页同款）：侧栏入口点一下
		 * 由侧栏自己调 `selectPanel(id)`，主列换成这一页；入口 id 与 main 的 key 必须相同，
		 * 否则点了没反应 —— 由 tests/check-sources-panel.mjs 守这条。
		 */
		const SRC_ROUTE = "api/reflex";
		const SRC_PANEL_ID = "reflex-sources";
		/** 一次面板请求。统一成 {ok:true,...} 或抛错，调用方只处理一种失败形态。 */
		async function reflexCall(op, extra) {
			const res = await fetch(SRC_ROUTE, {
				method: "POST",
				credentials: "same-origin",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ op, ...(extra || {}) })
			});
			let body = null;
			try { body = await res.json(); } catch (e) { /* 非 JSON = 宿主没挂上路由 */ }
			if (!res.ok || !body || body.ok !== true) {
				const why = body && body.error ? body.error : "HTTP " + res.status;
				throw new Error(why);
			}
			return body;
		}
		/**
		 * 上一次成功的 list 结果。
		 * 数据源页每次挂载都会重跑 load()，没有这份缓存，用户点开侧栏要先看一屏空白、
		 * 再等一个网络来回；有它，首帧直接铺上次的表，新数据在后台补上。
		 */
		let listCache = null;
		/** 一次成功的返回同时写进缓存 —— 缓存只有这一个写入口，不和界面各走一条路。 */
		const rememberList = (data) => { listCache = data; return data; };
		/**
		 * 预热：插件加载时先取一次，这样第一次点开侧栏也不必等网络。
		 * 失败静默 —— 真正打开页面时 load() 还会再试一次并把原因显示出来，
		 * 预热失败不该拖垮插件加载。
		 */
		void (async () => {
			try { rememberList(await reflexCall("list")); } catch (e) { /* 预热失败留给页面去报 */ }
		})();
		function everyLabel(ms, t) {
			const tr = typeof t === "function" ? t : (k) => k;
			if (!Number.isFinite(ms) || ms <= 0) return tr("srcFollowing");
			if (ms % 3600000 === 0) return ms / 3600000 + " " + tr("unitHour");
			if (ms % 60000 === 0) return ms / 60000 + " " + tr("unitMin");
			return Math.round(ms / 1000) + " " + tr("unitSec");
		}
		function clockLabel(ts) {
			if (!Number.isFinite(ts) || ts <= 0) return "—";
			const d = new Date(ts);
			const hh = String(d.getHours()).padStart(2, "0");
			const mm = String(d.getMinutes()).padStart(2, "0");
			return hh + ":" + mm;
		}
		/** 状态四态：只有失败用红；暂停是用户的选择，保持中性。 */
		function stateOf(row, t) {
			if (row.paused) return { text: t("srcStatePaused"), color: "var(--dsw-alias-label-secondary,#9ca3af)" };
			if (row.failed) return { text: t("srcStateFailed"), color: "#c0392b" };
			if (!row.factsToday) return { text: t("srcStateIdle"), color: "var(--dsw-alias-label-secondary,#9ca3af)" };
			return { text: t("srcStateOn"), color: "#2f855a" };
		}
		/** 侧栏图标：闪电 —— trigger 的通用符号（Zapier 那类自动化工具里 trigger 就是它）。 */
		function TriggerIcon(props) {
			const size = props && props.size ? props.size : 16;
			return react_jsx_runtime.jsx("svg", {
				width: size, height: size, viewBox: "0 0 16 16", fill: "none",
				"aria-hidden": "true", focusable: "false",
				children: react_jsx_runtime.jsx("path", {
					d: "M9.1 1.9 3.9 8.6h3.3l-.5 5.5 5.4-6.9H8.6z",
					stroke: "currentColor", strokeWidth: "1.3", strokeLinejoin: "round"
				}, "b")
			});
		}
		/**
		 * 词典缺失时的英文兜底。
		 * DSH 支持的语言比本插件登记的多（这里只有 zh/en）；若直接取 key，
		 * 切到日语/法语时页面会显示 "srcTitle" 这种字样 —— 宁可回退英文。
		 */
		const SRC_FALLBACK = {
			srcNav: "Trigger", srcTitle: "Trigger",
			srcDesc: "Collectors gather data; judgement (L1) decides what wakes you. Each switch writes <name>.paused on disk, which the collector reads on its next round — no profile edit, no restart.",
			srcRefresh: "Refresh", srcLoading: "Loading…", srcSummary: "{n} collecting · {m} paused",
			srcColName: "Name", srcColEvery: "Every", srcColToday: "Today", srcColLast: "Last success",
			srcColState: "State", srcColAction: "Action",
			srcColDest: "Deliver to", destDefault: "Default (follow host)",
			destTitle: "Where this source's alerts go. Takes effect immediately; no DSH restart needed.",
			destStale: "Host is older: restart DSH before changing the delivery target.",
			destNoTarget: "Collect only, no decision step: no delivery target to set",
			destSession: "DSH session: ",
			destSessionGone: " (missing)",
			delBtn: "Delete",
			delTitle: "Delete source",
			delBody: "The files move into .trash/ instead of being deleted — rename them back to undo.",
			delFiles: "Files that move (only the ones that exist):",
			delAlsoTarget: "Also delete its target script targets/{name}.sh",
			delAlsoTargetHint: "Leave it unchecked to delete only the collector.",
			delCancel: "Cancel",
			delConfirm: "Delete",
			delBusy: "Deleting…",
			delDone: "Moved to the trash folder: ",
			delFailed: "Not deleted: ",
			aboutBtn: "What",
			aboutTitle: "What this source does (read from the collector script header, not written twice)",
			aboutJudge: "Decides",
			destMentions: "Call",
			destMentionsTitle: "Who to @ when this lands in the group. With nobody called, no Bot picks it up.",
			destMentionsEmpty: "This group has no member to call",
			srcPause: "Pause", srcResume: "Resume", srcWorking: "Working…",
			srcStateOn: "Collecting", srcStateIdle: "No data", srcStatePaused: "Paused", srcStateFailed: "Failed",
			srcBuiltinTitle: "Built-in sources",
			srcBuiltinHint: "Controlled by the profile's l0.sources; reload DSH after changing them.",
			srcBuiltinAct: "Profile-controlled",
			srcEmpty: "No scripts in collectors yet — drop a <name>.sh there to enable one.",
			srcLoadFail: "Read failed", srcRetry: "Retry", srcFollowing: "Follows global",
srcAdd: "Add data source",
srcAddBack: "Back to list",
addDesc: "Three stages: feed, every, wake. Create writes the scripts; they apply straight from disk.",
addGive: "What it feeds",
addGiveHint: "One command; its output is the data, one JSON object per line. Dedup, first-run watermark and failure marking are handled here.",
addName: "Name",
addNameHint: "Becomes the file name collectors/<name>.sh and the source name in targets.",
addNameRule: "a-z 0-9 . _ -",
addOptional: "optional",
addInterval: "Interval",
addProbeHint: "15s timeout · reads output, writes nothing",
addWritesTitle: "Writes",
addTriggerLegend: "Wake condition",
unitMin: "min",
unitHour: "h",
unitSec: "s",
addAbout: "One-line purpose",
addAboutHint: "Optional. Written into the script header and the schema.",
addCmd: "Collect command",
addCmdHint: "e.g. curl -s https://example.com/api | jq -c '.[]'. $REFLEX_HOME points at the state directory.",
addProbe: "Try it",
addProbing: "Running…",
addProbeLines: "{lines} lines, {valid} of them valid JSON",
addProbeEmpty: "The command printed nothing (exit 0 + empty output = nothing new this round)",
addProbeTimeout: "Still running after 15s, so it was killed",
			addProbeRc: "Exit code {code} (non-zero is recorded as failed; append || true when empty is normal)",
addProbeStderr: "Last stderr line: ",
addWhen: "How often it runs",
addWhenHint: "Collection interval. Applies from disk (hot discovery): no profile edit, no restart.",
addTrigger: "When to wake you",
addTriggerHint: "Decides whether targets/<name>.sh is written. No hit means no output at all.",
addModeAll: "Any new item",
addModeAllHint: "Wake on every new fact. Use it when the source only emits things worth seeing.",
addModeMatch: "Keyword hit",
addModeMatchHint: "Wake only when the content contains one of the keywords.",
addModeSemantic: "Semantic criterion (shadow first)",
addModeSemanticHint: "One criterion; the local model scores each item. Shadow mode only records — fit a threshold later.",
addModeOff: "Collect only",
addModeOffHint: "Facts land in L0 for L2 to look up; nothing wakes.",
addKeywords: "Keywords",
addKeywordsHint: "Separated by commas or newlines; any hit wakes",
addCriteria: "Criterion",
addCriteriaHint: "One sentence. Wording shifts scores, so shadow first.",
addPreview: "What will happen",
addFiles: "Writes collectors/{name}.sh plus two config files; unless TRIGGER is collect-only, also targets/{name}.sh and its config.",
addCreate: "Create",
addCreating: "Creating…",
addCancel: "Cancel",
addNeedName: "Give this source a name first",
addNeedCmd: "No collect command yet",
addNeedKeywords: "Keyword mode needs at least one keyword",
addNeedCriteria: "Semantic mode needs one sentence",
			addNeedReload: "The loaded plugin is older than this page (it does not know create). Restart DSH, then this button writes files.",
createdOk: "Created {name}: collecting now; the first run only builds the watermark (no backlog).",
addAskTitle: "Add a monitor in one line",
addAskPlaceholder: "e.g. tell me when arxiv cs.SE has a new paper",
addAskSend: "Send to {target}",
targetLabel: "Deliver to",
targetDefault: "default",
targetMismatch: "The loaded plugin is older: it delivered to {actual}, not {want}. Restart DSH to honor your choice.",
addAskSending: "Sending…",
addAskSent: "Handed to {target}: it writes the collector and verifies it; the row shows up here once created (it queues while busy).",
addAskHint: "No fields: your words go to Chief verbatim, and it follows reflex-datasource to write the collector and verify it.",
addAskNeedSentence: "Write one line: what to watch, and when to tell you.",
addAskTooLong: "That line is too long (max 500 characters); two smaller monitors are clearer.",
addAskReload: "The loaded plugin is older than this page (it does not know delegate). Restart DSH, then this button really hands the line to Chief.",
tuneBtn: "Tune",
tuneTitle: "Tune this source's judgement (threshold / criteria); Chief runs it via reflex-tuning",
tuneNoTarget: "This source only collects and never judges; nothing to tune",
staleHost: "The loaded plugin is older than this page (the list has no hasTarget). Restart DSH to enable the Tune buttons.",
tuneRunning: "Sending…",
tuneSent: "Judgement tuning request for {name} handed to {target}",
tuneDialogTitle: "Tune this source's judgement",
tuneDialogWhat: "It reads the current state first — shadow samples, the live threshold, the criteria text — then decides from the sample count whether it may touch anything. Your note goes through verbatim.",
tuneDialogSource: "Source",
tuneDialogWho: "Goes to",
tunePrefLabel: "Your requirement (optional)",
tunePrefPlaceholder: "e.g. wake me less often, but never miss an incident; calibrate on the last two weeks",
tunePrefHint: "Up to 500 characters. Empty tunes against the current criteria. Ctrl/⌘ + Enter starts, Esc cancels.",
tuneStart: "Start tuning",
tuneCancel: "Cancel",
tunePrefDropped: "Handed to {target}, but without your requirement — the loaded plugin is older than this page. Restart DSH, then send again to include it.",
tuneTooLong: "That requirement is too long (500 characters max). Keep the two or three points that matter.",
tuneReload: "The loaded plugin is older than this page (it does not know tune). Restart DSH, then this button works.",
srcNew: "new"
		};
		/** 取一条文案：当前语言没有就回退英文，再没有才回 key。 */
		function srcText(t, key) {
			const value = typeof t === "function" ? t(key) : key;
			return !value || value === key ? (SRC_FALLBACK[key] || key) : value;
		}
		/** 页面样式。作为 <style> 元素渲染在组件里，卸载即移除，不写 document.head。 */
		const SRC_CSS = `.rfx-page{position:relative;--rfx-line:var(--dsw-alias-border-l1,#ececec);--rfx-line2:var(--dsw-alias-border-l2,#dedede);--rfx-ink2:var(--dsw-alias-label-secondary,#6b7280);--rfx-ink3:var(--dsw-alias-label-tertiary,#9ca3af);--rfx-brand:var(--dsw-alias-brand-primary,#4d6bfe);--rfx-on-brand:var(--dsw-alias-label-primary-inverted,#fff);--rfx-err:color-mix(in srgb,#e5484d 62%,var(--dsw-alias-label-primary,#111));--rfx-panel:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.06));--rfx-card:var(--dsw-alias-bg-layer-1,transparent);display:flex;flex-direction:column;flex:1;min-height:0;height:100%;box-sizing:border-box;padding:0 clamp(20px,3.2vw,40px);color:var(--dsw-alias-label-primary,#111);container-type:inline-size}
.rfx-inner{display:flex;flex-direction:column;flex:1;min-height:0;width:100%;max-width:1080px;margin:0 auto}
.rfx-head{flex:none;display:flex;align-items:flex-end;justify-content:space-between;gap:16px;padding:calc(var(--dsh-frame-top-clearance,44px) + 4px) 0 14px;border-bottom:1px solid var(--rfx-line)}
.rfx-title{margin:0;font-size:18px;font-weight:600;line-height:1.3;text-wrap:balance}
.rfx-desc{margin:5px 0 0;font-size:12.5px;line-height:1.55;color:var(--rfx-ink2);text-wrap:pretty}
.rfx-headActions{display:flex;align-items:center;gap:8px;flex:none}
.rfx-body{flex:1;min-height:0;overflow:auto;padding:0 0 8px;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--rfx-ink3) 45%,transparent) transparent}
.rfx-body::-webkit-scrollbar{width:10px;height:10px}
.rfx-body::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--rfx-ink3) 45%,transparent);border-radius:999px}
.rfx-body::-webkit-scrollbar-track{background:transparent}
.rfx-ask{margin:16px 0 4px;padding:14px;border:1px solid var(--rfx-line);border-radius:var(--dsw-radius-md,10px);background:var(--rfx-panel)}
.rfx-cfg{margin:16px 0 8px;padding:0;border:1px solid var(--rfx-line);border-radius:var(--dsw-radius-md,10px);background:var(--rfx-card);overflow:hidden}.rfx-cfgHead{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 14px}.rfx-cfgHeadText{min-width:0;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}.rfx-cfgTitle{margin:0;font-size:13px;font-weight:600;line-height:1.4}.rfx-cfgNow{margin:0;font-size:12px;line-height:1.4;color:var(--rfx-ink3);font-variant-numeric:tabular-nums}.rfx-cfgToggle{flex:none}.rfx-cfgBody{padding:0 14px 14px;border-top:1px solid var(--rfx-line)}.rfx-cfgNote{margin:12px 0 0;font-size:12.5px;line-height:1.55;color:var(--rfx-ink3)}.rfx-askTitle{margin:0 0 9px;font-size:13px;font-weight:600}
.rfx-askRow{display:flex;align-items:center;gap:8px}.rfx-targetWrap{display:inline-flex;align-items:center;gap:6px;flex:none}.rfx-targetLabel{font-size:12.5px;color:var(--rfx-ink3);white-space:nowrap}.rfx-target{width:auto;min-width:132px;max-width:220px;padding-right:26px;cursor:pointer}
.rfx-input{box-sizing:border-box;width:100%;font:inherit;font-size:13px;padding:8px 10px;min-height:36px;border-radius:var(--dsw-radius-sm,8px);border:1px solid var(--rfx-line2);background:var(--rfx-card);color:inherit;transition:border-color 140ms ease,box-shadow 140ms ease}
.rfx-input::placeholder{color:var(--rfx-ink3)}
.rfx-input:focus-visible{outline:none;border-color:var(--rfx-brand);box-shadow:0 0 0 3px color-mix(in srgb,var(--rfx-brand) 16%,transparent)}
.rfx-askInput{flex:1;min-width:0}
.rfx-hint{margin:7px 0 0;font-size:11.5px;line-height:1.55;color:var(--rfx-ink2);text-wrap:pretty}
.rfx-saveMsg{font-size:12px;line-height:1.45;color:var(--rfx-err)}
.rfx-saveMsg:empty{display:none}.rfx-saveMsg--ok{color:var(--rfx-ink2)}
.rfx-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;flex:none;border:1px solid var(--rfx-line2);background:var(--rfx-card);color:inherit;border-radius:var(--dsw-radius-sm,8px);padding:0 12px;min-height:32px;font:inherit;font-size:12.5px;cursor:pointer;transition:background-color 140ms ease,border-color 140ms ease,transform 120ms ease,color 140ms ease}
.rfx-btn:hover:not(:disabled){background:var(--rfx-panel);border-color:var(--rfx-ink3)}
.rfx-btn:active:not(:disabled){transform:translateY(1px)}
.rfx-btn:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--rfx-brand) 22%,transparent)}
.rfx-btn:disabled{opacity:.5;cursor:default}
.rfx-askSend{min-width:104px}
.rfx-btnPrimary{border-color:var(--rfx-brand);background:var(--rfx-brand);color:var(--rfx-on-brand)}
.rfx-btnPrimary:hover:not(:disabled){background:color-mix(in srgb,var(--rfx-brand) 88%,#000);border-color:color-mix(in srgb,var(--rfx-brand) 88%,#000);color:var(--rfx-on-brand)}
.rfx-bar{display:flex;align-items:center;gap:10px;padding:12px 0 4px;font-size:12px;color:var(--rfx-ink2)}
.rfx-table{width:100%;border-collapse:collapse;font-size:13px}
.rfx-th{text-align:left;font-weight:600;color:var(--rfx-ink2);padding:8px 10px;border-bottom:1px solid var(--rfx-line2);white-space:nowrap}
.rfx-td{padding:11px 10px;border-bottom:1px solid var(--rfx-line);vertical-align:middle}
.rfx-name{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px}
.rfx-nameRow{display:inline-flex;align-items:center;gap:8px}
.rfx-muted{color:var(--rfx-ink3)}
.rfx-num{font-variant-numeric:tabular-nums}
.rfx-dot{display:inline-block;width:7px;height:7px;border-radius:999px;margin-right:6px;vertical-align:1px}
.rfx-sec{margin-top:30px}
.rfx-secTitle{margin:0;font-size:13px;font-weight:600}
.rfx-secHint{margin:3px 0 4px;font-size:12px;color:var(--rfx-ink2)}
.rfx-error{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:10px 0;padding:10px 12px;border-radius:var(--dsw-radius-md,10px);border:1px solid rgba(192,57,43,.35);background:rgba(192,57,43,.06);color:var(--rfx-err);font-size:13px}
.rfx-staleMsg{margin:0 0 12px}.rfx-rowBtns{display:inline-flex;align-items:center;gap:6px}.rfx-tune{min-width:52px}.rfx-tuneMsg{margin:8px 0 0}
.rfx-nameCell{display:inline-flex;flex-direction:column;gap:2px;min-width:0;max-width:260px}
.rfx-aboutLine{font-size:11.5px;line-height:1.35;color:var(--rfx-ink3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:help}
.rfx-about{position:relative;display:inline-block}
.rfx-about>summary{list-style:none;cursor:pointer;font-size:11px;line-height:1;padding:3px 6px;border:1px solid var(--rfx-line2);border-radius:999px;color:var(--rfx-ink3)}
.rfx-about>summary::-webkit-details-marker{display:none}
.rfx-about[open]>summary{border-color:var(--rfx-brand);color:var(--rfx-brand)}
.rfx-aboutPanel{position:absolute;left:0;top:calc(100% + 4px);z-index:30;width:min(320px,70vw);max-height:260px;overflow:auto;padding:9px 11px;border:1px solid var(--rfx-line2);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:0 8px 24px rgba(0,0,0,.14);font-size:12px;line-height:1.6;white-space:normal;color:var(--dsw-alias-label-primary,#111)}
.rfx-aboutLead{margin:0 0 6px;font-weight:600}
.rfx-aboutRow{margin:0 0 4px}
.rfx-aboutKey{color:var(--rfx-ink3);margin-right:6px}
.rfx-aboutDetail{margin:6px 0 0;font-size:11.5px;line-height:1.55;color:var(--rfx-ink2);white-space:pre-wrap;font-family:inherit}
.rfx-destCell{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
.rfx-sources .rfx-dest{max-width:min(340px,32vw);width:auto;min-width:0}
.rfx-mentions{position:relative;display:inline-block}
.rfx-mentions>summary{list-style:none;cursor:pointer;min-height:28px;padding:0 9px;font-size:12px}
.rfx-mentions>summary::-webkit-details-marker{display:none}
.rfx-mentions[open]>summary{border-color:var(--rfx-brand);color:var(--rfx-brand)}
.rfx-mentionsList{position:absolute;right:0;top:calc(100% + 4px);z-index:30;min-width:150px;max-height:240px;overflow:auto;padding:6px;border:1px solid var(--rfx-line2);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:0 8px 24px rgba(0,0,0,.14)}
.rfx-mentionItem{display:flex;align-items:center;gap:7px;padding:3px 5px;font-size:12px;white-space:nowrap;cursor:pointer;border-radius:4px}
.rfx-mentionItem:hover{background:var(--rfx-panel)}
.rfx-mentionEmpty{padding:4px 6px;font-size:11.5px;color:var(--rfx-ink3)}
@container (max-width:560px){.rfx-askRow{flex-wrap:wrap}.rfx-askSend{width:100%}}
@media (max-width:640px){.rfx-head{flex-wrap:wrap;align-items:flex-start}.rfx-askRow{flex-wrap:wrap}.rfx-askSend{width:100%}.rfx-targetWrap{width:100%}.rfx-target{width:100%;max-width:none}}
@container (max-width:560px){.rfx-sources .rfx-th,.rfx-sources .rfx-td{padding-left:6px;padding-right:6px}.rfx-sources thead th:nth-child(3),.rfx-sources thead th:nth-child(4),.rfx-sources tbody td:nth-child(3),.rfx-sources tbody td:nth-child(4){display:none}.rfx-sources .rfx-btn{padding:0 8px;font-size:12px}.rfx-sources .rfx-name{word-break:break-all}.rfx-sources .rfx-th:last-child,.rfx-sources .rfx-td:last-child{white-space:nowrap}}
@media (pointer:coarse){.rfx-btn{min-height:44px}.rfx-input{min-height:44px}}
@media (prefers-reduced-motion:reduce){.rfx-page *{transition:none!important;animation:none!important}}
/* 调优弹窗：遮罩 + 卡片。遮罩是 absolute 而不是 fixed —— 实测（Chrome 1440/390）
   container-type: inline-size 并没有让 .rfx-page 成为 fixed 后代的包含块，fixed 会按视口铺满：
   弹窗于是浮在整个宿主窗口中间，跟它所属的这一页脱节。absolute + .rfx-page{position:relative}
   让它只盖这一页、在页内居中，侧栏与对话区仍然可见。
   操作条（取消 / 开始调优）是 .rfx-dialogBody 的兄弟，不随正文滚动。 */
.rfx-scrim{position:absolute;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(11,11,12,.52)}
.rfx-dialog{display:flex;flex-direction:column;width:min(440px,100%);max-height:min(82vh,600px);background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;border:1px solid var(--rfx-line2);border-radius:var(--dsw-radius-lg,14px);box-shadow:0 24px 64px -24px rgba(0,0,0,.55),0 2px 10px rgba(0,0,0,.12);overflow:hidden;animation:rfx-dlg-in 140ms cubic-bezier(.2,.8,.2,1)}
@keyframes rfx-dlg-in{from{opacity:0;transform:translateY(6px) scale(.985)}to{opacity:1;transform:none}}
.rfx-dialogHead{flex:none;padding:15px 16px 11px;border-bottom:1px solid var(--rfx-line)}
.rfx-dialogTitle{margin:0;font-size:14px;font-weight:600;line-height:1.35;text-wrap:balance}
.rfx-dialogMeta{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:7px 0 0;font-size:12px;color:var(--rfx-ink2)}
.rfx-dialogKey{color:var(--rfx-ink3)}
.rfx-dialogBody{flex:1;min-height:0;overflow:auto;padding:13px 16px 2px}
.rfx-dialogWhat{margin:0 0 11px}
.rfx-field{display:block}
.rfx-fieldLabel{display:block;margin:0 0 6px;font-size:12px;font-weight:600;color:var(--rfx-ink2)}
.rfx-textarea{min-height:92px;line-height:1.55;resize:vertical}
.rfx-textarea:focus{outline:none;border-color:var(--rfx-brand);box-shadow:0 0 0 3px color-mix(in srgb,var(--rfx-brand) 16%,transparent)}
.rfx-dialogErr{margin:10px 0;padding:8px 10px;border-radius:var(--dsw-radius-sm,8px);border:1px solid rgba(192,57,43,.35);background:rgba(192,57,43,.07);color:var(--rfx-err);font-size:12.5px;line-height:1.5}
.rfx-del{color:var(--rfx-ink3)}
.rfx-del:hover:not(:disabled){color:#b4342a;border-color:rgba(180,52,42,.45);background:rgba(180,52,42,.06)}
.rfx-delFiles{list-style:none;margin:8px 0 10px;padding:9px 11px;border:1px solid var(--rfx-line);border-radius:var(--dsw-radius-sm,8px);background:var(--rfx-panel);font-size:12px;line-height:1.7}
.rfx-delFiles code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px}
.rfx-delOpt{display:flex;align-items:flex-start;gap:7px;margin:10px 0 0;font-size:12.5px;line-height:1.5;cursor:pointer}
.rfx-delOpt input{margin:2px 0 0}
.rfx-delDanger{color:#b4342a}
.rfx-dialogFoot{flex:none;display:flex;justify-content:flex-end;gap:8px;padding:11px 16px;border-top:1px solid var(--rfx-line);background:var(--rfx-panel)}
@container (max-width:560px){.rfx-dialogFoot .rfx-btn{flex:1}}
`;
		/**
		 * 一句话 → 请求体。纯函数：界面到底发了什么，测试可以直接调一次看到。
		 *
		 * 2026-11-25 起界面只剩一个输入框：用户说一句，宿主把原话拼成提示词投给 Chief，
		 * 由它按 reflex-datasource 落盘。这里只做 trim，绝不"帮用户改写需求"——
		 * 改写过的原话，建出来的就是另一个监控。
		 */
		function delegateBody(sentence, target) {
			const body = { op: "delegate", sentence: String(sentence || "").trim() };
			const to = String(target || "").trim();
			if (to) body.target = to;          // 不传 = 让宿主用它自己的默认目标，别在这里替它编一个
			return body;
		}
		/**
		 * 逐行「L1 调优」→ 请求体。只发一个源名：有没有这个源、有没有 L1 由宿主判
		 * （只有宿主手里有 collectors/targets 两个目录）。
		 */
		function tuneBody(name, target, preference) {
			const body = { op: "tune", name: String(name || "").trim() };
			const to = String(target || "").trim();
			if (to) body.target = to;
			const pref = String(preference || "").trim();
			if (pref) body.preference = pref;   // 空偏好不传：与旧宿主、旧行为逐字一致
			return body;
		}
		/**
		 * 响应里的实际投递目标与用户选的不一致 —— 只有一个原因：宿主是旧版，它不认 target，
		 * 照旧投给了默认目标却回 ok:true。返回实际目标（非空 = 不一致），由调用方显式告警。
		 */
		function targetMismatch(chosen, actual) {
			const want = String(chosen || "").trim();
			const got = String(actual || "").trim();
			if (!want || !got || want === got) return "";
			return got;
		}
		/** 本地只挡「还没写」和「长得离谱」；其余交给宿主，错了它给准话。上限与宿主同一个数。 */
		const SENTENCE_MAX = 500;
		/** 调优偏好的上限：sources.mjs 的 TUNE_PREFERENCE_MAX 是同一个数，两边都挡。 */
		const PREFERENCE_MAX = 500;
		/** @returns {string} 文案 key；空串 = 可以发 */
		function preferenceBlocker(preference) {
			const pref = String(preference || "").trim();
			if (pref.length > PREFERENCE_MAX) return "tuneTooLong";
			return "";
		}
		/** @returns {string} 对应的文案 key；空串 = 可以发 */
		function sentenceBlocker(sentence) {
			const s = String(sentence || "").trim();
			if (!s) return "addAskNeedSentence";
			if (s.length > SENTENCE_MAX) return "addAskTooLong";
			return "";
		}
		/** 上一次点开弹窗的那个「调优」按钮：关闭时把焦点还回去，键盘用户不会掉到页首。 */
		let lastTuneTrigger = null;
		let lastDelTrigger = null;

		/**
		 * 调优弹窗：纯展示，不持状态。
		 *
		 * 为什么拆成纯组件：静态渲染（tests/render-sources-page.mjs）与面板断言
		 * （tests/check-sources-panel.mjs）都要能在不点按钮的情况下把它画出来/读到，
		 * 状态留在 SourcesPage 里，这里只负责按 props 出标记。
		 *
		 * 键盘：Esc 取消、Ctrl/⌘+Enter 开始、Tab 在弹窗内循环（焦点不逃到背后的表）。
		 * 请求进行中禁用取消与开始，避免用户以为取消掉了、其实已经投出去。
		 */
		function TuneDialog(props) {
			const p = props || {};
			const tr = typeof p.tr === "function" ? p.tr : (k) => k;
			const phase = p.phase || "idle";
			const sending = phase === "sending";
			const onKeyDown = (event) => {
				const key = event && event.key;
				if (key === "Escape") {
					if (sending) return;
					event.preventDefault();
					if (typeof p.onCancel === "function") p.onCancel();
					return;
				}
				if (key === "Enter" && (event.metaKey || event.ctrlKey)) {
					event.preventDefault();
					if (!sending && typeof p.onStart === "function") p.onStart();
					return;
				}
				if (key !== "Tab") return;
				const root = event.currentTarget;
				if (!root || typeof root.querySelectorAll !== "function") return;
				const items = Array.prototype.slice
					.call(root.querySelectorAll("textarea,button,select,input,a[href]"))
					.filter((el) => !el.disabled);
				if (!items.length) return;
				const first = items[0];
				const last = items[items.length - 1];
				const active = typeof document !== "undefined" ? document.activeElement : null;
				if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); }
				else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
			};
			const onScrim = (event) => {
				if (sending) return;
				if (event && event.target === event.currentTarget && typeof p.onCancel === "function") p.onCancel();
			};
			return react_jsx_runtime.jsx("div", {
				className: "rfx-scrim",
				onMouseDown: onScrim,
				children: react_jsx_runtime.jsxs("div", {
					className: "rfx-dialog",
					role: "dialog",
					"aria-modal": "true",
					"aria-labelledby": "rfx-tune-title",
					"aria-describedby": "rfx-tune-what rfx-tune-hint",
					onKeyDown: onKeyDown,
					children: [
						react_jsx_runtime.jsxs("header", { className: "rfx-dialogHead", children: [
							react_jsx_runtime.jsx("h2", { className: "rfx-dialogTitle", id: "rfx-tune-title", children: tr("tuneDialogTitle") }),
							react_jsx_runtime.jsxs("p", { className: "rfx-dialogMeta", children: [
								react_jsx_runtime.jsx("span", { className: "rfx-dialogKey", children: tr("tuneDialogSource") }),
								react_jsx_runtime.jsx("code", { className: "rfx-name", children: p.name || "" }),
								react_jsx_runtime.jsx("span", { className: "rfx-dialogKey", children: tr("tuneDialogWho") }),
								react_jsx_runtime.jsx("span", { className: "rfx-dialogWho", children: p.target || "Chief" })
							] })
						] }),
						react_jsx_runtime.jsxs("div", { className: "rfx-dialogBody", children: [
							react_jsx_runtime.jsx("p", { className: "rfx-hint rfx-dialogWhat", id: "rfx-tune-what", children: tr("tuneDialogWhat") }),
							react_jsx_runtime.jsxs("label", { className: "rfx-field", htmlFor: "rfx-tune-pref", children: [
								react_jsx_runtime.jsx("span", { className: "rfx-fieldLabel", children: tr("tunePrefLabel") }),
								react_jsx_runtime.jsx("textarea", {
									id: "rfx-tune-pref",
									className: "rfx-input rfx-textarea",
									rows: 3,
									maxLength: PREFERENCE_MAX,
									placeholder: tr("tunePrefPlaceholder"),
									"aria-describedby": "rfx-tune-hint",
									autoFocus: true,
									disabled: sending,
									value: p.value || "",
									onChange: p.onInput
								})
							] }),
							react_jsx_runtime.jsx("p", { className: "rfx-hint", id: "rfx-tune-hint", children: tr("tunePrefHint") }),
							p.error
								? react_jsx_runtime.jsx("div", { className: "rfx-dialogErr", role: "alert", children: p.error })
								: null
						] }),
						react_jsx_runtime.jsxs("footer", { className: "rfx-dialogFoot", children: [
							react_jsx_runtime.jsx("button", {
								type: "button", className: "rfx-btn", disabled: sending,
								onClick: () => { if (typeof p.onCancel === "function") p.onCancel(); },
								children: tr("tuneCancel")
							}),
							react_jsx_runtime.jsx("button", {
								type: "button", className: "rfx-btn rfx-btnPrimary", disabled: sending,
								onClick: () => { if (typeof p.onStart === "function") p.onStart(); },
								children: sending ? tr("tuneRunning") : tr("tuneStart")
							})
						] })
					]
				})
			});
		}

		function SourcesPage(props) {
			const t = typeof props.t === "function" ? props.t : (k) => k;
			const tr = (k) => srcText(t, k);
			// 判定后端就地可配：配置表单原先只挂在「插件详情页」的 plugins.row.config 槽，
			// 要先进设置 → 插件 → dsh-reflex 才能看到。而这一页是日常入口，改后端的人
			// 恰恰是看这一页的人。2026-11-30 起插件详情页那份已删除，这里是唯一入口。
			// 读状态用宿主注入的 hook（官方 settings-shell 同款）：inject() 把 store 交给
			// hooks.card，宿主把它变成 props.useCard。自己造 useSyncExternalStore 会绕开
			// 宿主对订阅与卸载的管理。
			const useCard = typeof props.useCard === "function" ? props.useCard : null;
			const cardState = useCard ? useCard((snapshot) => snapshot) : null;
			const [cfgOpen, setCfgOpen] = react.useState(false);
			// 卡片所在行没被服务时（插件被禁用/未加载），明确说"不可配置"，不显示空表单。
			const cfgAvailable = !!(cardState && cardState.available !== false);
			// 首帧就用缓存：useState 只认第一次传进去的值，所以这里不是「每次渲染都新建」的浪费，
			// 而是「挂载时把上次的表直接铺出来」。写成惰性初始化（传函数）在宿主与测试桩里语义不一致，不划算。
			const [view, setView] = react.useState(listCache
				? { phase: "ready", data: listCache, error: "" }
				: { phase: "loading", data: null, error: "" });
			const [apiMs, setApiMs] = react.useState(0);
			const [busy, setBusy] = react.useState("");
			// 一句话建源：输入框里是用户原话，send 是这条请求的投递状态。
			// 三个状态必须都看得见：投递中 / 已交给 Chief / 没投出去。少一个就会出现
			// 「点了没反应」这种最坏的观感 —— 用户不知道是坏了还是在排队。
			const [ask, setAsk] = react.useState("");
			const [send, setSend] = react.useState({ phase: "idle", error: "", target: "" });
			// 投给谁："" = 还没选，跟随宿主给的默认目标。选择不持久化——每次打开都回到默认，
			// 免得「上次选了谁」变成界面上看不见的隐形状态。
			const [target, setTarget] = react.useState("");
			// 当前要投给谁：用户选过就用它，否则跟随宿主给的默认目标。
			// 写成函数而不是常量，是因为它要在 sendAsk/tuneRow 这两个先定义的闭包里用。
			const pickTarget = () => {
				const picked = String(target || "").trim();
				if (picked) return picked;
				return String((view.data && view.data.targetBot) || "Chief");
			};
			// 逐行调优：调哪个源、投递结果。按钮就在行里，失败原因必须回到同一个源上，
			// 不能只在页面顶部飘一句「投递失败」——用户不知道是哪一行。
			const [tuning, setTuning] = react.useState("");
			const [tuneMsg, setTuneMsg] = react.useState({ phase: "idle", name: "", error: "", target: "" });
			const [delMsg, setDelMsg] = react.useState({ phase: "idle", name: "", trashDir: "", error: "" });
			// 调优弹窗：null = 关着。开着时持有这一次的偏好与投递状态，
			// 投递失败不清空输入 —— 用户不用重打一遍。
			const [dlg, setDlg] = react.useState(null);
			/** 删除确认弹窗：{ name, hasTarget, alsoTarget, phase, error }。null = 关着。 */
			const [del, setDel] = react.useState(null);
			const load = react.useCallback(async () => {
				setView((prev) => ({ phase: prev.data ? "ready" : "loading", data: prev.data, error: "" }));
				const t0 = typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
				try {
					const data = rememberList(await reflexCall("list"));
					const ms = Math.round((typeof performance !== "undefined" && performance.now ? performance.now() : Date.now()) - t0);
					setApiMs(ms);
					setView({ phase: "ready", data, error: "" });
				} catch (e) {
					setView({ phase: "error", data: null, error: e && e.message ? e.message : String(e) });
				}
			}, []);
			react.useEffect(() => { void load(); }, [load]);
			const toggle = async (row) => {
				setBusy(row.name);
				try {
					setView({ phase: "ready", data: rememberList(await reflexCall(row.paused ? "resume" : "pause", { name: row.name })), error: "" });
				} catch (e) {
					setView((prev) => ({ ...prev, error: e && e.message ? e.message : String(e) }));
				} finally { setBusy(""); }
			};
			// 改投递目标：只发一个 op，落盘与校验都由宿主做。
			// "" = 跟随宿主默认；"group:<名>" / "bot:<名>" / "session:<id>" 与宿主的 wakeTo 形状对齐。
			const setDest = async (row, value) => {
				let wakeTo = null;
				if (value) {
					if (value.indexOf("group:") === 0) wakeTo = { kind: "group", name: value.slice(6) };
					else if (value.indexOf("session:") === 0) {
						const sid = value.slice(8);
						const d = view.data && view.data.destinations;
						const hit = d && Array.isArray(d.sessions) ? d.sessions.find((s) => s.sessionId === sid) : null;
						wakeTo = { kind: "session", sessionId: sid };
						if (hit && hit.title) wakeTo.title = hit.title;
					} else wakeTo = { kind: "bot", name: value.slice(4) };
				}
				setBusy(row.name);
				try {
					setView({ phase: "ready", data: rememberList(await reflexCall("setWakeTo", { name: row.name, wakeTo })), error: "" });
				} catch (e) {
					setView((prev) => ({ ...prev, error: e && e.message ? e.message : String(e) }));
				} finally { setBusy(""); }
			};
			// 改「叫醒名单」：名单里存成员 id（不是名字），落盘与成员校验都由宿主做。
			// 只对群目标有意义；私聊下界面不显示这个控件。
			const setMentions = async (row, ids) => {
				const cur = row && row.wakeTo;
				if (!cur || cur.kind !== "group") return;
				const wakeTo = { kind: "group", name: cur.name, mentions: ids };
				setBusy(row.name);
				try {
					setView({ phase: "ready", data: rememberList(await reflexCall("setWakeTo", { name: row.name, wakeTo })), error: "" });
				} catch (e) {
					setView((prev) => ({ ...prev, error: e && e.message ? e.message : String(e) }));
				} finally { setBusy(""); }
			};
			const onAsk = (event) => setAsk(event && event.target ? event.target.value : "");
			const onTarget = (event) => setTarget(event && event.target ? event.target.value : "");
			const sendAsk = async () => {
				const blocker = sentenceBlocker(ask);
				if (blocker) { setSend({ phase: "error", error: tr(blocker), target: "" }); return; }
				setSend({ phase: "running", error: "", target: "" });
				const to = pickTarget();
				try {
					const sent = await reflexCall("delegate", delegateBody(ask, to));
					const actual = sent && sent.target ? String(sent.target) : "";
					const wrong = targetMismatch(to, actual);
					if (wrong) {
						// 投出去了，但投给了别人：旧宿主不认 target。原话留在框里，别让用户重打一遍。
						setSend({ phase: "error", error: tr("targetMismatch").split("{actual}").join(actual).split("{want}").join(to), target: actual });
						return;
					}
					setSend({ phase: "ok", error: "", target: actual || to });
					setAsk("");
				} catch (e) {
					const why = e && e.message ? e.message : String(e);
					// 宿主还是旧版插件时会回 "unknown op: delegate"：这句话对人没用，换成该做的事
					setSend({ phase: "error", error: /unknown op/.test(why) ? tr("addAskReload") : why, target: "" });
				}
			};

			// 点「调优」先弹窗，不直接投递：调优是要写要求的事，一个没有输入的单按钮
			// 只能让用户猜「它到底按什么标准调」。表单在弹窗里，投递在「开始调优」上。
			const openTune = (row, event) => {
				if (event && event.currentTarget) lastTuneTrigger = event.currentTarget;
				setDlg({ name: row.name, pref: "", phase: "idle", error: "" });
			};
			const closeTune = () => {
				setDlg(null);
				const el = lastTuneTrigger;
				lastTuneTrigger = null;
				if (el && typeof el.focus === "function") el.focus();
			};
			/** 打开删除确认。默认不勾「同时删 target」—— 删采集器不该顺手带走判定脚本。 */
			const openDel = (row, event) => {
				if (event && event.currentTarget) lastDelTrigger = event.currentTarget;
				setDel({ name: row.name, hasTarget: !!row.hasTarget, alsoTarget: false, phase: "idle", error: "" });
			};
			const closeDel = () => {
				setDel(null);
				const el = lastDelTrigger;
				lastDelTrigger = null;
				if (el && typeof el.focus === "function") el.focus();
			};
			/** 真的删。失败留在弹窗里说原因，成功才关窗并回写回收目录路径。 */
			const runDel = async () => {
				if (!del || del.phase === "sending") return;
				const name = del.name;
				setDel((d) => (d ? { ...d, phase: "sending", error: "" } : d));
				try {
					const data = await reflexCall("remove", { name, alsoTarget: del.alsoTarget === true });
					rememberList(data);
					setView({ phase: "ready", data, error: "" });
					setDel(null);
					setDelMsg({ phase: "ok", name, trashDir: (data && data.trashDir) || "", error: "" });
				} catch (e) {
					setDel((d) => (d ? { ...d, phase: "idle", error: String(e && e.message ? e.message : e) } : d));
				}
			};
			const onDlgInput = (event) => {
				const value = event && event.target ? event.target.value : "";
				setDlg((d) => (d ? { ...d, pref: value, error: "" } : d));
			};
			const startTune = async () => {
				if (!dlg) return;
				const blocked = preferenceBlocker(dlg.pref);
				if (blocked) { setDlg((d) => (d ? { ...d, error: tr(blocked) } : d)); return; }
				const to = pickTarget();
				setDlg((d) => (d ? { ...d, phase: "sending", error: "" } : d));
				setTuning(dlg.name);
				try {
					const r = await reflexCall("tune", tuneBody(dlg.name, to, dlg.pref));
					const actual = r && r.target ? String(r.target) : "";
					const wrong = targetMismatch(to, actual);
					if (wrong) {
						// 投出去了，但投给了别人：留着输入，把「实际投给了谁」说清楚
						setDlg((d) => (d ? { ...d, phase: "idle", error: tr("targetMismatch").split("{actual}").join(actual).split("{want}").join(to) } : d));
						return;
					}
					closeTune();
					// 写了要求却没被带上：旧宿主不认识 preference，照旧回 ok。不能报「已交给」了事。
					const dropped = String(dlg.pref || "").trim() && !(r && r.prefApplied === true);
					setTuneMsg(dropped
						? { phase: "error", name: dlg.name, error: tr("tunePrefDropped").split("{target}").join(actual || to), target: actual || to }
						: { phase: "ok", name: dlg.name, error: "", target: actual || to });
				} catch (e) {
					const why = e && e.message ? e.message : String(e);
					// 宿主还是旧版插件时会回 "unknown op: tune"：这句话对人没用，换成该做的事
					setDlg((d) => (d ? { ...d, phase: "idle", error: /unknown op/.test(why) ? tr("tuneReload") : why } : d));
				} finally { setTuning(""); }
			};

			// ---------- 列表 ----------
			const data = view.data;
			const rows = (data && data.sources) || [];
			// 旧版宿主不返回 hasTarget：整排「调优」按钮会变灰且没有一个字解释，用户只会说"点不动"。
			const hostTooOld = rows.length > 0 && rows.every((r) => typeof r.hasTarget !== "boolean");
			// 投递对象下拉：宿主给了 targets 才渲染（旧版宿主没有这个字段，页面按默认目标投）。
			const targets = (data && data.targets) || [];
			const chosenTarget = pickTarget();
			const targetOptions = targets.length && !targets.some((x) => x.name === chosenTarget)
				? targets.concat([{ name: chosenTarget, isDefault: false }])
				: targets;
			const builtin = (data && data.builtin) || [];
			const pausedCount = rows.filter((r) => r.paused).length;
			const summary = tr("srcSummary")
				.replace("{n}", String(rows.length - pausedCount))
				.replace("{m}", String(pausedCount));
			const stateOfRow = (row) => stateOf(row, tr);
			const rowNode = (r) => {
				const st = stateOfRow(r);
				return react_jsx_runtime.jsxs("tr", { children: [
					react_jsx_runtime.jsx("td", { className: "rfx-td", children: react_jsx_runtime.jsxs("span", { className: "rfx-nameCell", children: [
						react_jsx_runtime.jsxs("span", { className: "rfx-nameRow", children: [
							react_jsx_runtime.jsx("span", { className: "rfx-name", children: r.name }),
							(r.about && (r.about.summary || r.about.detail)) || r.judge
								? react_jsx_runtime.jsxs("details", { className: "rfx-about", children: [
									react_jsx_runtime.jsx("summary", { title: tr("aboutTitle"), children: tr("aboutBtn") }, "s"),
									react_jsx_runtime.jsxs("div", { className: "rfx-aboutPanel", children: [
										r.about && r.about.summary ? react_jsx_runtime.jsx("p", { className: "rfx-aboutLead", children: r.about.summary }) : null,
										r.judge ? react_jsx_runtime.jsxs("p", { className: "rfx-aboutRow", children: [
											react_jsx_runtime.jsx("span", { className: "rfx-aboutKey", children: tr("aboutJudge") }),
											r.judge
										] }) : null,
										r.about && r.about.detail ? react_jsx_runtime.jsx("pre", { className: "rfx-aboutDetail", children: r.about.detail }) : null
									] })
								] }, "a") : null
						] }),
						r.about && r.about.summary
							? react_jsx_runtime.jsx("span", { className: "rfx-aboutLine", title: r.about.summary, children: r.about.summary })
							: null
					] }) }, "n"),
					react_jsx_runtime.jsx("td", { className: "rfx-td rfx-muted", children: everyLabel(r.intervalMs, tr) }, "e"),
					react_jsx_runtime.jsx("td", { className: "rfx-td rfx-num", children: String(r.factsToday || 0) }, "t"),
					react_jsx_runtime.jsx("td", { className: "rfx-td rfx-num rfx-muted", children: clockLabel(r.lastFactAt) }, "l"),
					react_jsx_runtime.jsx("td", { className: "rfx-td", children: react_jsx_runtime.jsxs("span", { children: [
						react_jsx_runtime.jsx("span", { className: "rfx-dot", style: { background: st.color } }, "d"),
						st.text
					] }) }, "s"),
					react_jsx_runtime.jsx("td", { className: "rfx-td", children: (() => {
						if (!r.hasTarget) return react_jsx_runtime.jsx("span", { className: "rfx-muted", children: tr("destNoTarget") });
						const d = view.data && view.data.destinations;
						if (!d) return react_jsx_runtime.jsx("span", { className: "rfx-muted", children: tr("destStale") });
						const cur = r.wakeTo ? (r.wakeTo.kind === "group" ? "group:" + r.wakeTo.name : r.wakeTo.kind === "session" ? "session:" + r.wakeTo.sessionId : "bot:" + r.wakeTo.name) : "";
						const sessOpts = (d.sessions || []).map((s) => ["session:" + s.sessionId, tr("destSession") + s.title + "（" + s.sessionId.slice(0, 8) + "）"]);
						if (r.wakeTo && r.wakeTo.kind === "session" && !sessOpts.some(([v]) => v === cur)) {
							sessOpts.push([cur, tr("destSession") + (r.wakeTo.title || r.wakeTo.sessionId) + tr("destSessionGone")]);
						}
						const opts = [["", d.default ? tr("destDefault") + "（" + d.default + "）" : tr("destDefault")]]
							.concat((d.groups || []).map((n) => ["group:" + n, "群：" + n]))
							.concat((d.bots || []).map((n) => ["bot:" + n, "Bot：" + n]))
							.concat(sessOpts);
						const picker = react_jsx_runtime.jsx("select", {
							className: "rfx-btn rfx-dest",
							value: cur,
							disabled: busy === r.name,
							title: tr("destTitle"),
							onChange: (event) => void setDest(r, event && event.target ? event.target.value : ""),
							children: opts.map(([v, label]) => react_jsx_runtime.jsx("option", { value: v, children: label }, v))
						}, "sel");
						// 「叫醒」只对群有意义：私聊里没有人需要被点名，所以干脆不渲染这个控件
						if (cur.indexOf("group:") !== 0) return picker;
						const groupName = cur.slice(6);
						const roster = (d.groupMembers && d.groupMembers[groupName]) || [];
						const picked = (r.wakeTo && r.wakeTo.mentions) || [];
						const summaryText = picked.length ? tr("destMentions") + " " + picked.length : tr("destMentions");
						return react_jsx_runtime.jsxs("span", { className: "rfx-destCell", children: [picker,
							react_jsx_runtime.jsxs("details", {
								className: "rfx-mentions",
								children: [
									react_jsx_runtime.jsx("summary", { className: "rfx-btn", title: tr("destMentionsTitle"), children: summaryText }, "s"),
									roster.length
										? react_jsx_runtime.jsx("div", { className: "rfx-mentionsList", children: roster.map((m) => react_jsx_runtime.jsx("label", {
												className: "rfx-mentionItem",
												children: [
													react_jsx_runtime.jsx("input", {
														type: "checkbox",
														checked: picked.indexOf(m.id) >= 0,
														disabled: busy === r.name,
														onChange: (event) => {
															const on = Boolean(event && event.target && event.target.checked);
															const next = on ? picked.concat([m.id]) : picked.filter((x) => x !== m.id);
															void setMentions(r, next);
														}
													}, "c"),
													m.name
												]
											}, m.id)) })
										: react_jsx_runtime.jsx("div", { className: "rfx-mentionEmpty", children: tr("destMentionsEmpty") }, "e")
								]
							}, "m")
						] }, "cell");
					})() }, "d"),
					react_jsx_runtime.jsx("td", { className: "rfx-td", children: react_jsx_runtime.jsxs("span", { className: "rfx-rowBtns", children: [
						react_jsx_runtime.jsx("button", {
							type: "button", className: "rfx-btn rfx-tune",
							disabled: !r.hasTarget || tuning === r.name,
							title: hostTooOld ? tr("staleHost") : (r.hasTarget ? tr("tuneTitle") : tr("tuneNoTarget")),
							onClick: (event) => openTune(r, event),
							children: tuning === r.name ? tr("tuneRunning") : tr("tuneBtn")
						}),
						react_jsx_runtime.jsx("button", {
						type: "button", className: "rfx-btn", disabled: busy === r.name,
						onClick: () => void toggle(r),
						children: busy === r.name ? tr("srcWorking") : (r.paused ? tr("srcResume") : tr("srcPause"))
						}),
						react_jsx_runtime.jsx("button", {
							type: "button", className: "rfx-btn rfx-del", disabled: busy === r.name,
							title: tr("delTitle"),
							onClick: (event) => openDel(r, event),
							children: tr("delBtn")
						})
					] }) }, "a")
				] }, r.name);
			};

			// 收起时的一行现状：改之前先能看清现在是什么，不用展开去找。
			// 后端为空的语义是「沿用 target 自己的默认（semif）」，要写成一句话，
			// 不能显示成空字符串（用户会以为没配好）。
			const cfgSummary = (tr2, state) => {
				if (!state) return tr2("cfgSummaryUnknown");
				const raw = state.backend ? String(state.backend.text || "").trim() : "";
				const name = raw === "" ? tr2("cfgBackendDefault") : raw;
				const model = state.jevModel ? String(state.jevModel.text || "").trim() : "";
				// 只有走托管/本地端点时模型才有意义；semif 下不提模型，免得误导。
				const tail = raw === "" || raw === "semif" || model === "" ? "" : " · " + model;
				return tr2("cfgNow") + " " + name + tail;
			};

			// 表单本体：与插件详情页共用同一个 CardController（props.useCard 绑定的那份 store），
			// 所以两处改的是同一份草稿、同一份保存状态，不会出现「这边保存了那边还是旧的」。
			const renderCfgForm = () => {
				const state = cardState;
				const disabled = !state.writable;
				const field = (id, key, label, hint) =>
					(0, react_jsx_runtime.jsx)(ui.SettingsValueField, {
						id,
						label,
						hint,
						overriddenLabel: t("overridden"),
						resetLabel: t("reset"),
						disabled,
						...state[key],
						onEdit: (v) => props.edit(key, v),
						onReset: () => props.resetField(key)
					});
				return (0, react_jsx_runtime.jsxs)(ui.SettingsForm, {
					labels: formLabels(t),
					state,
					onSave: () => void props.save(),
					onDiscard: props.discard,
					children: [
						field("rfx-cfg-backend", "backend", t("backend"), t("backendHint")),
						field("rfx-cfg-baseurl", "jevBaseUrl", t("jevBaseUrl"), t("jevBaseUrlHint")),
						field("rfx-cfg-model", "jevModel", t("jevModel"), t("jevModelHint")),
						(0, react_jsx_runtime.jsx)(ui.SettingsSecretField, {
							id: "rfx-cfg-apikey",
							label: t("apiKey"),
							hint: t("apiKeyHint"),
							disabled: !state.apiKeyWritable,
							text: state.apiKey ? state.apiKey.text : "",
							configured: state.apiKeyConfigured,
							stateLabel: state.apiKeyConfigured ? t("apiKeySet") : t("apiKeyUnset"),
							onEdit: (v) => props.edit(API_KEY_FIELD, v)
						})
					]
				});
			};

			return react_jsx_runtime.jsxs("div", { className: "rfx-page", children: [
				react_jsx_runtime.jsx("style", { children: SRC_CSS }, "css"),
				react_jsx_runtime.jsxs("div", { className: "rfx-inner", children: [
					react_jsx_runtime.jsxs("header", { className: "rfx-head", children: [
						react_jsx_runtime.jsxs("div", { children: [
							react_jsx_runtime.jsx("h1", { className: "rfx-title", children: tr("srcTitle") }),
							react_jsx_runtime.jsx("p", { className: "rfx-desc", children: tr("srcDesc") })
						] }),
						react_jsx_runtime.jsxs("div", { className: "rfx-headActions", children: [
							react_jsx_runtime.jsx("button", { type: "button", className: "rfx-btn", onClick: () => void load(), children: tr("srcRefresh") })
						] })
					] }),
					hostTooOld ? react_jsx_runtime.jsx("p", { className: "rfx-saveMsg rfx-staleMsg", role: "status", children: tr("staleHost") }) : null,
					// 判定后端：默认收起。它不是每次都要改的东西，展开才占位置 ——
					// 收起时不显示任何表单元素，只一行摘要，避免把日常入口变成设置页。
					react_jsx_runtime.jsxs("section", { className: "rfx-cfg", "aria-labelledby": "rfx-cfg-title", children: [
						react_jsx_runtime.jsxs("div", { className: "rfx-cfgHead", children: [
							react_jsx_runtime.jsxs("div", { className: "rfx-cfgHeadText", children: [
								react_jsx_runtime.jsx("h2", { className: "rfx-cfgTitle", id: "rfx-cfg-title", children: t("cfgTitle") }),
								react_jsx_runtime.jsx("p", { className: "rfx-cfgNow", children: cfgSummary(tr, cardState) })
							] }),
							react_jsx_runtime.jsx("button", {
								type: "button",
								className: "rfx-btn rfx-cfgToggle",
								"aria-expanded": cfgOpen,
								"aria-controls": "rfx-cfg-body",
								onClick: () => setCfgOpen((v) => !v),
								children: cfgOpen ? t("cfgHide") : t("cfgShow")
							})
						] }),
						// 收起时不渲染表单（连 DOM 都不进），只留上面那行摘要。
						cfgOpen ? react_jsx_runtime.jsx("div", { className: "rfx-cfgBody", id: "rfx-cfg-body", children:
							!useCard
								? react_jsx_runtime.jsx("p", { className: "rfx-cfgNote", role: "status", children: t("cfgNoHook") })
								: !cfgAvailable
									? react_jsx_runtime.jsx("p", { className: "rfx-cfgNote", role: "status", children: t("unavailable") })
									: renderCfgForm()
						}) : null
					] }),
					react_jsx_runtime.jsxs("div", { className: "rfx-body", children: [
						react_jsx_runtime.jsxs("section", { className: "rfx-ask", "aria-labelledby": "rfx-ask-title", children: [
							react_jsx_runtime.jsx("h2", { className: "rfx-askTitle", id: "rfx-ask-title", children: tr("addAskTitle") }),
							react_jsx_runtime.jsxs("div", { className: "rfx-askRow", children: [
								react_jsx_runtime.jsx("input", {
									id: "rfx-ask", type: "text", className: "rfx-input rfx-askInput",
									placeholder: tr("addAskPlaceholder"),
									value: ask, maxLength: SENTENCE_MAX,
									"aria-describedby": "rfx-ask-hint",
									onChange: onAsk,
									onKeyDown: (event) => { if (event && event.key === "Enter") void sendAsk(); }
								}),
								targets.length ? react_jsx_runtime.jsxs("label", { className: "rfx-targetWrap", children: [
									react_jsx_runtime.jsx("span", { className: "rfx-targetLabel", children: tr("targetLabel") }),
									react_jsx_runtime.jsx("select", {
										className: "rfx-input rfx-target",
										value: chosenTarget,
										"aria-label": tr("targetLabel"),
										onChange: onTarget,
										children: targetOptions.map((x) => react_jsx_runtime.jsx("option", {
											value: x.name,
											children: x.isDefault ? x.name + "（" + tr("targetDefault") + "）" : x.name
										}, x.name))
									})
								] }) : null,
								react_jsx_runtime.jsx("button", {
									type: "button", className: "rfx-btn rfx-btnPrimary rfx-askSend",
									disabled: send.phase === "running",
									onClick: () => void sendAsk(),
									children: send.phase === "running" ? tr("addAskSending") : tr("addAskSend").split("{target}").join(chosenTarget)
								})
							] }),
							react_jsx_runtime.jsx("p", { className: "rfx-hint", id: "rfx-ask-hint", children: tr("addAskHint") }),
							react_jsx_runtime.jsx("div", {
								className: send.phase === "ok" ? "rfx-saveMsg rfx-saveMsg--ok" : "rfx-saveMsg",
								role: "status", "aria-live": "polite",
								children: send.phase === "error" ? send.error
									: send.phase === "ok" ? tr("addAskSent").replace("{target}", send.target || "Chief")
										: send.phase === "running" ? tr("addAskSending") : ""
							})
						] }),
						tuneMsg.phase === "idle" ? null : react_jsx_runtime.jsx("div", {
							className: (tuneMsg.phase === "ok" ? "rfx-saveMsg rfx-tuneMsg rfx-saveMsg--ok" : "rfx-saveMsg rfx-tuneMsg"),
							role: "status", "aria-live": "polite",
							children: tuneMsg.phase === "error" ? tuneMsg.error
								: tr("tuneSent").split("{name}").join(tuneMsg.name).split("{target}").join(tuneMsg.target || "Chief")
						}),
						delMsg.phase === "idle" ? null : react_jsx_runtime.jsx("div", {
							className: "rfx-saveMsg rfx-tuneMsg rfx-saveMsg--ok",
							role: "status", "aria-live": "polite",
							children: tr("delDone") + (delMsg.trashDir || "")
						}),
						react_jsx_runtime.jsx("div", { className: "rfx-bar", children: data ? summary + (apiMs > 150 ? " · " + apiMs + " ms" : "") : tr("srcLoading") }),
						view.error ? react_jsx_runtime.jsxs("div", { className: "rfx-error", children: [
							react_jsx_runtime.jsx("span", { children: tr("srcLoadFail") + "：" + view.error }),
							react_jsx_runtime.jsx("button", { type: "button", className: "rfx-btn", onClick: () => void load(), children: tr("srcRetry") })
						] }) : null,
						data && rows.length === 0 && !view.error
							? react_jsx_runtime.jsx("p", { className: "rfx-muted", children: tr("srcEmpty") })
							: null,
						rows.length > 0 ? react_jsx_runtime.jsxs("table", { className: "rfx-table rfx-sources", children: [
							react_jsx_runtime.jsx("thead", { children: react_jsx_runtime.jsxs("tr", { children: [
								react_jsx_runtime.jsx("th", { className: "rfx-th", children: tr("srcColName") }),
								react_jsx_runtime.jsx("th", { className: "rfx-th", children: tr("srcColEvery") }),
								react_jsx_runtime.jsx("th", { className: "rfx-th", children: tr("srcColToday") }),
								react_jsx_runtime.jsx("th", { className: "rfx-th", children: tr("srcColLast") }),
								react_jsx_runtime.jsx("th", { className: "rfx-th", children: tr("srcColState") }),
								react_jsx_runtime.jsx("th", { className: "rfx-th", children: tr("srcColDest") }),
								react_jsx_runtime.jsx("th", { className: "rfx-th", children: tr("srcColAction") })
							] }) }),
							react_jsx_runtime.jsx("tbody", { children: rows.map(rowNode) })
						] }) : null,
						builtin.length > 0 ? react_jsx_runtime.jsxs("section", { className: "rfx-sec", children: [
							react_jsx_runtime.jsx("h2", { className: "rfx-secTitle", children: tr("srcBuiltinTitle") }),
							react_jsx_runtime.jsx("p", { className: "rfx-secHint", children: tr("srcBuiltinHint") }),
							react_jsx_runtime.jsx("table", { className: "rfx-table", children: react_jsx_runtime.jsx("tbody", { children: builtin.map((b) => react_jsx_runtime.jsxs("tr", { children: [
								react_jsx_runtime.jsx("td", { className: "rfx-td", children: react_jsx_runtime.jsx("span", { className: "rfx-name", children: b.name }) }),
								react_jsx_runtime.jsx("td", { className: "rfx-td rfx-muted", children: b.enabled ? tr("srcStateOn") : tr("srcStatePaused") }),
								react_jsx_runtime.jsx("td", { className: "rfx-td rfx-muted", children: tr("srcBuiltinAct") })
							] }, b.name)) }) })
						] }) : null
					] })
				] }),
				del ? react_jsx_runtime.jsx(DelDialog, {
					tr,
					name: del.name,
					hasTarget: del.hasTarget,
					alsoTarget: del.alsoTarget,
					phase: del.phase,
					error: del.error,
					onAlsoTarget: (v) => setDel((d) => (d ? { ...d, alsoTarget: v } : d)),
					onCancel: closeDel,
					onConfirm: () => void runDel()
				}) : null,
				dlg ? react_jsx_runtime.jsx(TuneDialog, {
					tr,
					name: dlg.name,
					target: chosenTarget,
					value: dlg.pref,
					phase: dlg.phase,
					error: dlg.error,
					onInput: onDlgInput,
					onCancel: closeTune,
					onStart: () => void startTune()
				}) : null
			] });
		}
		/**
		 * 删除确认。
		 *
		 * 文案不吓人也不含糊：说清楚「移到回收目录、可撤销」，而不是让用户猜。
		 * 破坏性按钮用 .rfx-delDanger 单独标红，取消在左、删除在右 —— 手滑点到的位置最不危险。
		 */
		function DelDialog(props) {
			const p = props || {};
			const tr = typeof p.tr === "function" ? p.tr : (k) => k;
			const name = String(p.name || "");
			const sending = p.phase === "sending";
			const onKeyDown = (event) => {
				const key = event && event.key;
				if (key === "Escape") {
					if (sending) return;
					event.preventDefault();
					if (typeof p.onCancel === "function") p.onCancel();
				}
			};
			const onScrim = (event) => {
				if (sending) return;
				if (event && event.target === event.currentTarget && typeof p.onCancel === "function") p.onCancel();
			};
			const files = ["collectors/" + name + ".sh", name + ".env.json", name + ".schema.json", name + ".paused"];
			return react_jsx_runtime.jsx("div", {
				className: "rfx-scrim",
				onMouseDown: onScrim,
				children: react_jsx_runtime.jsxs("div", {
					className: "rfx-dialog",
					role: "dialog",
					"aria-modal": "true",
					"aria-labelledby": "rfx-del-title",
					onKeyDown: onKeyDown,
					children: [
						react_jsx_runtime.jsxs("header", { className: "rfx-dialogHead", children: [
							react_jsx_runtime.jsx("h2", { className: "rfx-dialogTitle", id: "rfx-del-title", children: tr("delTitle") }),
							react_jsx_runtime.jsxs("p", { className: "rfx-dialogMeta", children: [
								react_jsx_runtime.jsx("span", { className: "rfx-dialogKey", children: name })
							] })
						] }),
						react_jsx_runtime.jsxs("div", { className: "rfx-dialogBody", children: [
							react_jsx_runtime.jsx("p", { className: "rfx-dialogWhat", children: tr("delBody") }),
							react_jsx_runtime.jsxs("p", { className: "rfx-dialogWhat", children: [tr("delFiles")] }),
							react_jsx_runtime.jsx("ul", { className: "rfx-delFiles", children: files.map((f) => react_jsx_runtime.jsx("li", { children: react_jsx_runtime.jsx("code", { children: f }) }, f)) }),
							p.hasTarget ? react_jsx_runtime.jsxs("label", {
								className: "rfx-delOpt",
								children: [
									react_jsx_runtime.jsx("input", {
										type: "checkbox",
										checked: p.alsoTarget === true,
										disabled: sending,
										onChange: (event) => { if (typeof p.onAlsoTarget === "function") p.onAlsoTarget(!!(event && event.target && event.target.checked)); }
									}),
									// 数组里的元素必须有 key：宿主 runtime 在带兄弟的数组上会读 .key，
									// 缺 key 时抛 "Cannot read properties of undefined (reading 'key')"，
									// 而 slot 一旦崩就 abdicate，整个 main 面板变空白（不是只坏这一个弹窗）。
									react_jsx_runtime.jsxs("span", { children: [
										react_jsx_runtime.jsx("strong", { children: tr("delAlsoTarget").split("{name}").join(name) }, "s"),
										react_jsx_runtime.jsx("br", {}, "br"),
										react_jsx_runtime.jsx("span", { className: "rfx-muted", children: tr("delAlsoTargetHint") }, "h")
									] })
								]
							}) : null,
							p.error ? react_jsx_runtime.jsx("p", { className: "rfx-dialogErr", role: "alert", children: tr("delFailed") + p.error }) : null
						] }),
						react_jsx_runtime.jsxs("footer", { className: "rfx-dialogFoot", children: [
							react_jsx_runtime.jsx("button", { type: "button", className: "rfx-btn", disabled: sending, onClick: p.onCancel, children: tr("delCancel") }),
							react_jsx_runtime.jsx("button", { type: "button", className: "rfx-btn rfx-delDanger", disabled: sending, onClick: p.onConfirm, children: sending ? tr("delBusy") : tr("delConfirm") })
						] })
					]
				})
			});
		}

		//#endregion

		//#region index
		/** 本插件配置所在的 profile 行 id（cordis.patch.yml 里那条 `- id:`）。 */
		const ROW_NS = "dsh-reflex";
		/** 需要的客户端服务。 */
		// ⚠️ "remote" 与 "remote.credentials" 是必需的, 不是可选的。
		//    Cordis 里访问未声明的服务会抛 "cannot get property X without inject" ——
		//    而 CardController 构造时就会调 readCredential() 访问 ctx.remote,
		//    所以漏声明会让【整个配置卡片渲染失败】, 界面上什么都没有,
		//    也不会有任何错误提示(desktop 版没 console 时完全不可见)。
		//    官方 web-search 同样声明了这两个(settings-web-search 的 client.js)。
		const inject = ["slots", "locale", "remote", "remote.credentials", "configForms"];

		function apply(ctx) {
			const t = ctx.locale.bind(NS);
			// 注册词典 —— 签名是 register(namespace, lang, dict), 三个参数。
			// 原来写成 register(NS, { zh, en })(把字典对象当成了 lang), 所以两份词典
			// 从未注册进去: 界面取不到词条, 只能回退到兜底文案 —— 表现为"多语言没生效"。
			// 写法对齐官方实现见 ds-bot/client.js 的 installLocale。
			// 注意 effect 必须【双箭头】: 单箭头时返回值会被当作 dispose 立刻执行。
			ctx.effect(() => {
				const offs = [];
				for (const [lang, dict] of [["zh", zh], ["en", en]]) {
					try {
						const off = ctx.locale.register(NS, lang, dict);
						if (typeof off === "function") offs.push(off);
					} catch (e) { /* locale 服务不可用时静默降级, 不拖垮宿主 */ }
				}
				return () => { for (const off of offs) { try { off(); } catch (e) { /* 忽略 */ } } };
			}, "dsh-reflex: dictionaries");
			const card = new CardController(ctx.configForms.get(ROW_NS), ctx);
			ctx.effect(() => () => card.dispose(), "dsh-reflex: form subscription");
			// whileServed: 宿主服务该行的配置时注册，停止服务时注销 ——
			// 与官方设置页同一套写法, 所以插件被禁用时这一页不会残留。
			// 数据源是主列整页，不是弹层：main 槽的 keyed 页 + sidebar.panellist 入口
			// （Plugins 页同款）。侧栏自己调 selectPanel(id)，所以两个 id 必须相同 ——
			// 不一致就是点了没反应，而界面上没有任何报错。
			ctx.effect(() => ctx.slots.inject("main", () => ctx.slots.register({
				name: "main",
				key: SRC_PANEL_ID,
				locale: NS,
				// 把配置卡片的 store 与动作一起注进来（官方 settings-shell 同款）：
				// inject() 里的 hooks.card 会被宿主变成 props.useCard，页面因此能就地
				// 渲染与插件详情页同一份草稿。不注的话页面拿不到表单状态，只能退回
				// 「去设置里改」的提示 —— 那就等于这个功能没做。
				inject: () => card.inject()
			}, SourcesPage)), "dsh-reflex: sources page");
			ctx.effect(() => ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
				name: "sidebar.panellist",
				id: SRC_PANEL_ID,
				order: 10,
				label: () => srcText(t, "srcNav"),
				locale: NS
			}, TriggerIcon)), "dsh-reflex: trigger nav");
			// 原来这里还注册了 plugins.row.config（插件详情页里的那张配置卡）。
			// 2026-11-30 删除：同一份表单已经在 Trigger 页顶部的「判定后端」区块里，
			// 两个入口改同一份草稿，留着只会让人不知道该去哪个。CardController 本身保留 ——
			// Trigger 页正是靠它的 inject() 拿 store。
		}
		//#endregion

		exports.NS = NS;
		exports.reflexCall = reflexCall;
		exports.SourcesPage = SourcesPage;
		exports.TriggerIcon = TriggerIcon;
		exports.delegateBody = delegateBody;
		exports.tuneBody = tuneBody;
		exports.preferenceBlocker = preferenceBlocker;
		exports.targetMismatch = targetMismatch;
		exports.sentenceBlocker = sentenceBlocker;
		exports.SRC_CSS = SRC_CSS;
		exports.TuneDialog = TuneDialog;
		exports.DelDialog = DelDialog;
		exports.zh = zh;
		exports.en = en;
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
