#!/usr/bin/env python3
"""screen-ocr 题面提取、OCR 异常清理与高置信相似度纯函数（无 I/O，便于回放）。

设计目标（ADR 后续）：
- 去重的是「题目」而不是「整屏 OCR 全文」。同一题换背景/窗口/时钟不应重复唤醒；
  不同题（哪怕共享长页头/模板）不能被合并。
- 只做确定性变换；证据不足时返回不重复（放行给上层 exactDedupe，宁可多叫不漏题）。
"""
import difflib
import hashlib
import re
import unicodedata

# 题面结构标记：和 target 的粗筛保持同源（宁松不严）
TASK_RE = re.compile(
    r"示例|输入\s*[:：]|输出\s*[:：]|返回|时间复杂度|空间复杂度|要求\s*[:：]"
    r"|实现一个|设计一个|给定一个|请实现|请设计|编写一个|写一个函数|约束|限制"
    r"|example|input\s*[:：]|output\s*[:：]|constraint|given|implement|design"
    r"|write (a|an|the)|complexity|follow[- ]up|requirements?",
    re.I,
)

# 明显属于后台日志/连接状态的行，不能进入题面特征（避免 DSH/终端日志稀释题目）
BG_RE = re.compile(
    r"\bdsh\b|\brc\.\d\b|ble\s+with|data\s*loss|plugin\s+manager|exemption"
    r"|https?://|\bhostIceMs\b|\bpeerDeviceId\b|\bprefetch\b|WebRTC",
    re.I,
)

_PUNCT = str.maketrans({"：": ":", "，": ",", "（": "(", "）": ")", "；": ";",
                        "！": "!", "？": "?", "、": ",", "。": "."})


def normalize_content(text):
    """题目内容归一：NFKC + 去掉排版标点/markdown，只保留字母、数字、CJK 与数学符号。"""
    if not isinstance(text, str):
        return ""
    s = unicodedata.normalize("NFKC", text).translate(_PUNCT)
    # OCR 会把同一公式识别成 O(n^{2}) 或 O(n^2)；上标/下标的分组花括号不改变题意。
    s = re.sub(r"([\^_])\{([^{}]+)\}", r"\1\2", s)
    out = []
    for ch in s:
        if ch.isalnum() or ch in "+-*/=<>()[]{}^":
            out.append(ch)
    return "".join(out)


def clean_ocr_noise(text, min_run=20):
    """压缩 OCR 退化产生的连续重复行/重复 token；原文由 producer 另行保存。"""
    if not isinstance(text, str):
        return ""
    lines = []
    last = None
    run = 0
    for line in text.splitlines():
        key = line.strip()
        if key and key == last:
            run += 1
        else:
            last = key if key else None
            run = 1
        if run <= 2:
            lines.append(line)
    out = []
    for line in lines:
        toks = line.split()
        if len(toks) >= min_run:
            compact = []
            prev = None
            n = 0
            for t in toks:
                if t == prev:
                    n += 1
                else:
                    prev = t
                    n = 1
                if n <= 2:
                    compact.append(t)
            line = " ".join(compact)
        out.append(line)
    return "\n".join(out)


def extract_question_lines(core, limit=12):
    """从 OCR core 中抽取题目相关行，返回归一后的内容串（保持出现顺序）。"""
    if not isinstance(core, str):
        return []
    text = clean_ocr_noise(core)
    out = []
    for raw in text.splitlines():
        s = raw.strip()
        if len(s) < 8 or len(s) > 2000:
            continue
        if BG_RE.search(s):
            continue
        if not TASK_RE.search(s):
            continue
        c = normalize_content(s)
        if len(c) < 6:
            continue
        out.append(c)
        if len(out) >= limit:
            break
    return out


def question_features(core):
    lines = extract_question_lines(core)
    qkey = hashlib.sha1("\n".join(sorted(lines)).encode("utf-8")).hexdigest()[:16] if lines else ""
    return {"qlines": lines, "qkey": qkey}


def _grams(s, n=5):
    s = s or ""
    if len(s) <= n:
        return {s} if s else set()
    return {s[i:i + n] for i in range(len(s) - n + 1)}


def similarity(stored_lines, candidate_lines):
    """返回匹配诊断；lines 必须已经过 normalize_content。"""
    a = list(dict.fromkeys(x for x in (stored_lines or []) if x))
    b = list(dict.fromkeys(x for x in (candidate_lines or []) if x))
    if not a or not b:
        return {"matched": 0, "coverage": 0.0, "extra": len(b), "jaccard": 0.0,
                "containment": 0.0, "high_confidence": False}
    aset, bset = set(a), set(b)
    matched = sum(1 for x in a if x in bset)
    extra = [x for x in b if x not in aset]
    # 字符 5-gram 只作 shadow 诊断；不用于自动压制
    ga = _grams("".join(a))
    gb = _grams("".join(b))
    inter = len(ga & gb)
    union = len(ga | gb) or 1
    containment = inter / (min(len(ga), len(gb)) or 1)
    # 高置信规则：至少 2 条题面行命中、覆盖已存题面 ≥80%、候选没有新增题面行。
    # 有新增题面行 -> 可能是“旧题+新题”同屏，不能整屏压掉（放行）。
    high = matched >= 2 and (matched / len(a)) >= 0.8 and len(extra) == 0
    return {"matched": matched, "coverage": round(matched / len(a), 4),
            "extra": len(extra), "jaccard": round(inter / union, 4),
            "containment": round(containment, 4), "high_confidence": high}


def is_high_confidence_duplicate(stored_lines, candidate_lines):
    return similarity(stored_lines, candidate_lines)["high_confidence"]
