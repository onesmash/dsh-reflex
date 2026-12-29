#!/usr/bin/env python3
"""dsh-reflex 轻量维护：日志/数据 JSONL/评分台账轮转与 facts 归档。

由 reflex-health 采集器每 10 分钟调用一次；单次只做 stat 与超阈值操作，失败静默退出，
绝不影响健康采集。规则可用 $REFLEX_HOME/rotate-config.json 覆盖（见 DEFAULT_FILES）。

设计：
  * 采用 rename + 创建新文件（不是 copytruncate），避免写入者仍有 fd 时丢片段。
  * 轮转后旧归档仍可能被老进程写入；因此归档压缩/清理要求 mtime 足够旧（默认 24h），
    避免把正在写的归档 gzip 掉或删除。
  * facts 按日期文件归档压缩；正在被 cursor.json 指向的文件永不压缩/删除。
  * 只保留最近 N 个归档；`keep` 是轮转时最大归档数（不含当前活跃文件）。
"""
import glob
import gzip
import json
import os
import shutil
import sys
import time

HOME = os.path.expanduser("~")
REFLEX = os.environ.get("REFLEX_HOME") or os.path.join(HOME, ".dsh", "dsh-reflex")

DEFAULT_FILES = [
    {"path": os.path.join(REFLEX, "dsh-reflex.log"), "maxBytes": 8 * 1024 * 1024, "keep": 3},
    {"path": os.path.join(REFLEX, "shadow", "live-asr-gate.jsonl"), "maxBytes": 5 * 1024 * 1024, "keep": 5},
    {"path": os.path.join(REFLEX, "shadow", "screen-ocr-gate.jsonl"), "maxBytes": 5 * 1024 * 1024, "keep": 5},
    {"path": os.path.join(HOME, "screen-capture", "loop.log"), "maxBytes": 2 * 1024 * 1024, "keep": 2},
    {"path": os.path.join(HOME, "screen-capture", "ocr.jsonl"), "maxBytes": 50 * 1024 * 1024, "keep": 2},
    {"path": os.path.join(HOME, "audio-capture", "live.log"), "maxBytes": 32 * 1024 * 1024, "keep": 2},
    {"path": os.path.join(HOME, "audio-capture", "record.log"), "maxBytes": 32 * 1024 * 1024, "keep": 2},
    {"path": os.path.join(HOME, "audio-capture", "mic.log"), "maxBytes": 16 * 1024 * 1024, "keep": 2},
    {"path": os.path.join(HOME, "audio-capture", "asr.out.log"), "maxBytes": 16 * 1024 * 1024, "keep": 2},
    {"path": os.path.join(HOME, "audio-capture", "live", "stdout.log"), "maxBytes": 2 * 1024 * 1024, "keep": 2},
    {"path": os.path.join(HOME, "audio-capture", "live", "mic.stdout.log"), "maxBytes": 2 * 1024 * 1024, "keep": 2},
]


def load_config():
    cfg = {
        "files": DEFAULT_FILES,
        "facts": {"compressDays": 14, "deleteDays": 365},
        "archives": {"compressHours": 24, "deleteDays": 30},
    }
    p = os.path.join(REFLEX, "rotate-config.json")
    try:
        with open(p, encoding="utf-8") as f:
            user = json.load(f) or {}
        if isinstance(user.get("files"), list):
            cfg["files"] = user["files"]
        for k in ("facts", "archives"):
            if isinstance(user.get(k), dict):
                cfg[k].update(user[k])
    except FileNotFoundError:
        pass
    except Exception:
        pass
    return cfg


def archives_for(path):
    """按文件名前缀匹配我们生成的归档：<path>.<timestamp>[.gz]"""
    base = os.path.dirname(path) or "."
    name = os.path.basename(path)
    if not os.path.isdir(base):
        return []
    out = []
    for fn in os.listdir(base):
        if not fn.startswith(name + "."):
            continue
        tail = fn[len(name) + 1:]
        if not tail[:1].isdigit():
            continue
        out.append(os.path.join(base, fn))
    return out


def rotate_file(path, max_bytes, keep, now_ts):
    try:
        st = os.stat(path)
    except OSError:
        return
    if st.st_size <= max_bytes:
        return
    archive = f"{path}.{time.strftime('%Y%m%d-%H%M%S', time.localtime(now_ts))}"
    n = 1
    while os.path.exists(archive):
        archive = f"{path}.{time.strftime('%Y%m%d-%H%M%S', time.localtime(now_ts))}-{n}"
        n += 1
    try:
        os.rename(path, archive)
        # 立即建一个空的新活跃文件；写入者下一次 O_APPEND/重新打开即落到这里。
        with open(path, "a", encoding="utf-8"):
            pass
    except OSError:
        return
    # 只清理足够旧或数量明显超限的归档，避免删掉仍被旧 fd 写入的归档。
    arch = sorted((p for p in archives_for(path) if not p.endswith(".gz")),
                  key=lambda p: os.path.getmtime(p))
    while len(arch) > keep:
        old = arch.pop(0)
        try:
            # 最近 24h 的归档先留着；它可能仍是某个长驻进程的写入目标。
            if time.time() - os.path.getmtime(old) < 24 * 3600:
                arch.insert(0, old)
                break
            os.unlink(old)
        except OSError:
            break


def age_archives(cfg):
    now = time.time()
    compress_after = float(cfg["archives"].get("compressHours", 24)) * 3600
    delete_after = float(cfg["archives"].get("deleteDays", 30)) * 86400
    seen = set()
    for rule in cfg["files"]:
        path = os.path.expanduser(str(rule.get("path") or ""))
        if not path:
            continue
        for p in archives_for(path):
            if p in seen:
                continue
            seen.add(p)
            try:
                age = now - os.path.getmtime(p)
            except OSError:
                continue
            if p.endswith(".gz"):
                if delete_after > 0 and age > delete_after:
                    try: os.unlink(p)
                    except OSError: pass
                continue
            if compress_after > 0 and age > compress_after:
                tmp = p + ".gz.tmp"
                try:
                    with open(p, "rb") as src, gzip.open(tmp, "wb") as dst:
                        shutil.copyfileobj(src, dst)
                    os.replace(tmp, p + ".gz")
                    os.unlink(p)
                except OSError:
                    try: os.unlink(tmp)
                    except OSError: pass
            elif delete_after > 0 and age > delete_after:
                try: os.unlink(p)
                except OSError: pass


def age_facts(cfg):
    now = time.time()
    compress_after = float(cfg["facts"].get("compressDays", 14)) * 86400
    delete_after = float(cfg["facts"].get("deleteDays", 365)) * 86400
    cursor = {}
    try:
        with open(os.path.join(REFLEX, "cursor.json"), encoding="utf-8") as f:
            cursor = json.load(f) or {}
    except Exception:
        cursor = {}
    protected = {(d.get("file") if isinstance(d, dict) else None) for d in cursor.values()}
    for src_dir in glob.glob(os.path.join(REFLEX, "facts", "*")):
        if not os.path.isdir(src_dir):
            continue
        for p in glob.glob(os.path.join(src_dir, "*.jsonl")) + glob.glob(os.path.join(src_dir, "*.jsonl.gz")):
            if os.path.basename(p) in protected or (os.path.basename(p)[:-3] if p.endswith(".gz") else None) in protected:
                continue
            try:
                age = now - os.path.getmtime(p)
            except OSError:
                continue
            if p.endswith(".gz"):
                if delete_after > 0 and age > delete_after:
                    try: os.unlink(p)
                    except OSError: pass
                continue
            if compress_after > 0 and age > compress_after:
                tmp = p + ".gz.tmp"
                try:
                    with open(p, "rb") as src, gzip.open(tmp, "wb") as dst:
                        shutil.copyfileobj(src, dst)
                    os.replace(tmp, p + ".gz")
                    os.unlink(p)
                except OSError:
                    try: os.unlink(tmp)
                    except OSError: pass
            elif delete_after > 0 and age > delete_after:
                try: os.unlink(p)
                except OSError: pass


def main():
    cfg = load_config()
    now = time.time()
    for rule in cfg["files"]:
        path = os.path.expanduser(str(rule.get("path") or ""))
        if not path:
            continue
        try:
            rotate_file(path, int(rule.get("maxBytes", 8 * 1024 * 1024)),
                        int(rule.get("keep", 2)), now)
        except Exception:
            pass
    try:
        age_archives(cfg)
    except Exception:
        pass
    try:
        age_facts(cfg)
    except Exception:
        pass
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        sys.exit(0)
