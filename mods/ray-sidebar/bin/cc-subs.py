#!/usr/bin/env python3
# Claude Code's own sub-agents (the Agent tool), for the sidebar.
# Args: <address>[=<pid>] ... (no pid: asked of `hc get`).
#   or: --detail <sub-agent .jsonl>: its task, calls and last words (for the popup; no cache).
# Prints {address: [{id, name, kind, model, depth, status, started, ended}]}, ms.
# - running: no completion seen since its transcript last moved
# - done / failed: finished less than KEEP_MS ago (then dropped)
# Completion: a <task-notification> naming its tool-use id (background), or the
# Agent call's tool_result (foreground), in the parent's or any sub-agent's transcript.
import json, os, re, subprocess, sys, time
from pathlib import Path

HOME = Path.home()
PROJECTS = HOME / ".claude" / "projects"
SESSIONS = HOME / ".claude" / "sessions"
CACHE = Path(__file__).resolve().parent.parent / ".cache" / "cc-subs.json"
KEEP_MS = 60_000
STALE_MS = 30 * 60_000  # no completion and no write this long: killed with its session

NOTE = re.compile(r"<tool-use-id>(toolu_\w+)</tool-use-id>.*?<status>(\w+)</status>", re.S)
RESULT = re.compile(r'"tool_use_id":"(toolu_\w+)"')
STAMP = re.compile(r'"timestamp":"([^"]+)"')


def ms(iso):
    from datetime import datetime
    try:
        return int(datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp() * 1000)
    except Exception:
        return 0


def pid_of(address):
    try:
        out = subprocess.run(["hc", "get", address, "--json"], capture_output=True, text=True, timeout=3).stdout
        return (json.loads(out).get("foreground") or {}).get("pid")
    except Exception:
        return None


def alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except Exception:
        return False


def session_file(pid, cache):
    try:
        rec = json.loads((SESSIONS / f"{pid}.json").read_text())
    except Exception:
        return None
    sid = rec.get("sessionId")
    if not sid:
        return None
    known = cache.setdefault("where", {}).get(sid)
    if known and Path(known).exists():
        return Path(known)
    guess = PROJECTS / re.sub(r"[^A-Za-z0-9]", "-", rec.get("cwd") or "") / f"{sid}.jsonl"
    found = guess if guess.exists() else next(PROJECTS.glob(f"*/{sid}.jsonl"), None)
    if found:
        cache["where"][sid] = str(found)
    return found


# Reads what a transcript gained since last time and keeps every completion in it:
# {tool-use id: [status, ms]}. Only ids in `wanted` count for tool_result.
def scan(path, cache, wanted):
    files = cache.setdefault("files", {})
    st = files.get(str(path)) or {"at": 0, "done": {}, "ts": 0}
    try:
        size = path.stat().st_size
    except OSError:
        return st["done"]
    if size < st["at"]:
        st = {"at": 0, "done": {}, "ts": 0}
    if size > st["at"]:
        with open(path, "rb") as f:
            f.seek(st["at"])
            chunk = f.read(size - st["at"])
        cut = chunk.rfind(b"\n") + 1  # a half-written last line waits for the next look
        for line in chunk[:cut].decode("utf-8", "replace").splitlines():
            t = STAMP.search(line)
            # Lines without a timestamp (api-request-blob) repeat earlier ones: they never set a time
            stamped = bool(t)
            if stamped:
                st["ts"] = ms(t.group(1)) or st.get("ts", 0)
            at = st.get("ts", 0)
            if "<task-notification>" in line:
                for tid, status in NOTE.findall(line.replace("\\n", "\n")):
                    if stamped or tid not in st["done"]:
                        st["done"][tid] = [status, at]
            elif '"tool_result"' in line:
                for tid in RESULT.findall(line):
                    if tid in wanted and (stamped or tid not in st["done"]):
                        st["done"][tid] = ["completed", at]
        st["at"] += cut
    files[str(path)] = st
    return st["done"]


def first_stamp(path):
    try:
        with open(path, "rb") as f:
            for _ in range(5):
                t = STAMP.search(f.readline().decode("utf-8", "replace"))
                if t:
                    return ms(t.group(1))
    except OSError:
        pass
    return 0


def subs_of(pid, cache, now):
    parent = session_file(pid, cache)
    if not parent:
        return []
    folder = parent.with_suffix("") / "subagents"
    if not folder.is_dir():
        return []
    metas = []
    for m in folder.glob("agent-*.meta.json"):
        log = m.with_name(m.name[: -len(".meta.json")] + ".jsonl")
        try:
            mtime = int(log.stat().st_mtime * 1000)
        except OSError:
            continue
        if now - mtime > STALE_MS + KEEP_MS:
            continue  # long over: not worth reading its meta
        try:
            metas.append((json.loads(m.read_text()), log, mtime))
        except Exception:
            continue
    if not metas:
        return []
    wanted = {meta.get("toolUseId") for meta, _, _ in metas if meta.get("requestShape") != "background"}
    done = dict(scan(parent, cache, wanted))
    for _, log, _ in metas:
        done.update(scan(log, cache, wanted))
    live = alive(pid)
    out = []
    for meta, log, mtime in metas:
        tid = meta.get("toolUseId")
        fin = done.get(tid)
        # A resumed agent writes again after its notice
        if fin and fin[1] + 2000 >= mtime:
            if now - fin[1] > KEEP_MS:
                continue
            status, ended = ("failed" if fin[0] in ("failed", "killed", "error") else "done"), fin[1]
        elif live and now - mtime < STALE_MS:
            status, ended = "running", None
        else:
            continue
        out.append({
            "id": log.stem.removeprefix("agent-"),
            "name": meta.get("description") or meta.get("agentType") or "agent",
            "kind": meta.get("agentType"),
            "model": meta.get("model"),
            "depth": meta.get("spawnDepth") or 1,
            "status": status,
            "started": first_stamp(log),
            "ended": ended,
            "file": str(log),
        })
    out.sort(key=lambda s: s["started"])
    return out


TARGET_KEYS = ("description", "file_path", "path", "command", "pattern", "url", "query", "prompt", "skill")


def target_of(inp):
    if not isinstance(inp, dict):
        return ""
    for k in TARGET_KEYS:
        v = inp.get(k)
        if isinstance(v, str) and v.strip():
            return v.strip().splitlines()[0][:200]
    for v in inp.values():
        if isinstance(v, str) and v.strip():
            return v.strip().splitlines()[0][:200]
    return ""


def text_of(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text")
    return ""


def detail(path):
    task, words, calls, by_id = "", "", [], {}
    with open(path, "rb") as f:
        for raw in f:
            try:
                o = json.loads(raw)
            except Exception:
                continue
            m = o.get("message") or {}
            c = m.get("content")
            if o.get("type") == "user":
                if not task and not (isinstance(c, list) and any(isinstance(b, dict) and b.get("type") == "tool_result" for b in c)):
                    task = text_of(c).strip()
                if isinstance(c, list):
                    for b in c:
                        if isinstance(b, dict) and b.get("type") == "tool_result" and b.get("tool_use_id") in by_id:
                            by_id[b["tool_use_id"]]["state"] = "err" if b.get("is_error") else "ok"
            elif o.get("type") == "assistant" and isinstance(c, list):
                for b in c:
                    if not isinstance(b, dict):
                        continue
                    if b.get("type") == "text" and b.get("text", "").strip():
                        words = b["text"].strip()
                    elif b.get("type") == "tool_use":
                        call = {"name": b.get("name") or "?", "target": target_of(b.get("input")), "state": "run", "ts": ms(o.get("timestamp") or "")}
                        by_id[b.get("id")] = call
                        calls.append(call)
    return {"task": task[:4000], "calls": calls[-200:], "count": len(calls), "words": words[:4000]}


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "--detail":
        try:
            print(json.dumps(detail(Path(sys.argv[2])), ensure_ascii=False))
        except OSError:
            print("{}")
        return
    try:
        cache = json.loads(CACHE.read_text())
    except Exception:
        cache = {}
    now = int(time.time() * 1000)
    result = {}
    for arg in sys.argv[1:]:
        address, _, pid = arg.partition("=")
        pid = int(pid) if pid.isdigit() else pid_of(address)
        result[address] = subs_of(pid, cache, now) if pid else []
    # Forget files not touched in a day
    cache["files"] = {k: v for k, v in cache.get("files", {}).items() if Path(k).exists() and now - Path(k).stat().st_mtime * 1000 < 86_400_000}
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    tmp = CACHE.with_suffix(".tmp")
    tmp.write_text(json.dumps(cache))
    tmp.replace(CACHE)
    print(json.dumps(result, ensure_ascii=False))


main()
