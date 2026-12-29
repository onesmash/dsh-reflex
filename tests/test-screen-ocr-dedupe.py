#!/usr/bin/env python3
"""题面提取/OCR 异常清理/高置信相似去重的纯函数回归。"""
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
MOD = os.path.join(HERE, "..", "defaults", "tools", "screen_ocr_dedupe.py")
spec = importlib.util.spec_from_file_location("screen_ocr_dedupe", MOD)
d = importlib.util.module_from_spec(spec)
spec.loader.exec_module(d)

fails = []


def check(name, cond, extra=""):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or not extra else f"  <- {extra}"))
    if not cond:
        fails.append(name)


# ① OCR 重复 token/行清理
noisy = "题目正常\n" + ("\n".join(["WESP"] * 100)) + "\n" + "WESP " * 100
cleaned = d.clean_ocr_noise(noisy)
check("重复行压缩到至多 2 行", cleaned.count("WESP") < 20, str(cleaned[:120]))
check("正常文本不被清理破坏", "题目正常" in cleaned)

# ② 同题 + 额外背景行 → 题面行仍一致
a = "\n".join([
    "请设计一个支持 push、pop、top 操作，并能在常数时间内检索到最小元素的栈。实现 MinStack 类：",
    "示例 输入：[\"MinStack\",\"push\"] 输出：[null,null]",
    "要求：时间复杂度 O(1)，空间复杂度 O(n)。",
])
b = a + "\n" + "ble with dsh 0.4.0-rc.2: requirements may cause data loss; plugin manager; exemption"
fa, fb = d.question_features(a), d.question_features(b)
check("同题提取题面行", len(fa["qlines"]) == 3 and d.similarity(fa["qlines"], fb["qlines"])["high_confidence"] is True,
      f"a={fa['qlines']} b={fb['qlines']}")
check("背景日志行没有进入题面特征", all("dsh" not in x.lower() and "pluginmanager" not in x.lower() for x in fb["qlines"]))

# ③ 关键约束变化（O(1) vs O(log n)）不得判重
c = a.replace("O(1)", "O(log n)")
fc = d.question_features(c)
check("约束变化不判重", d.similarity(fa["qlines"], fc["qlines"])["high_confidence"] is False,
      f"a={fa['qlines']} c={fc['qlines']}")

# ③b OCR/LaTeX 花括号抖动（O(n^{2}) vs O(n^2)）仍应判为同题
tex = "示例：输入 s = \"babad\" 输出 \"bab\"\n要求：时间复杂度 O(n^{2})，空间复杂度 O(n^{2})。"
plain = "示例：输入 s = \"babad\" 输出 \"bab\"\n要求：时间复杂度 O(n^2)，空间复杂度 O(n^2)。"
fte, fpl = d.question_features(tex), d.question_features(plain)
check("LaTeX 上标花括号归一后同题",
      fte["qlines"] == fpl["qlines"] and d.similarity(fte["qlines"], fpl["qlines"])["high_confidence"] is True,
      f"tex={fte['qlines']} plain={fpl['qlines']}")

# ④ 同屏旧题+新题（候选多出题面行）不得整屏压制
d_lines = fb["qlines"] + ["实现一个 LRU 缓存，支持 get 和 put 操作，并说明时间复杂度。"]
check("候选多出新题面行时放行", d.similarity(fa["qlines"], d_lines)["high_confidence"] is False)

# ⑤ 历史真实数据：如果存在，验证 MinStack 两次采样判为同题
import glob, gzip
facts_path = os.path.expanduser("~/.dsh/dsh-reflex/facts/screen-ocr/2026-12-29.jsonl")
if os.path.exists(facts_path):
    by = {}
    for line in open(facts_path, encoding="utf-8"):
        try:
            r = json.loads(line).get("raw") or {}
        except Exception:
            continue
        if r.get("id") in ("screen:4a9069734968d8d1", "screen:53aab22b9c8809fb"):
            by[r["id"]] = r.get("core") or ""
    if len(by) == 2:
        f1 = d.question_features(by["screen:4a9069734968d8d1"])
        f2 = d.question_features(by["screen:53aab22b9c8809fb"])
        sim = d.similarity(f1["qlines"], f2["qlines"])
        check("真实 MinStack 两屏判为高置信同题", sim["high_confidence"] is True, str(sim))

print("\n" + (f"FAILED: {fails}" if fails else "ALL PASS"))
sys.exit(1 if fails else 0)
