#!/usr/bin/env python3
"""Filesystem indexer, metadata probe, thumbnail cache, and subtitle converter
for the Herdr HTML (~/dev/html) and Video (~/dev/video) web apps."""

import hashlib
import html as html_mod
import json
import mimetypes
import os
import re
import shutil
import subprocess
import tempfile
import threading
from urllib.parse import quote

BIN = os.path.dirname(os.path.abspath(__file__))
MOD = os.path.dirname(BIN)

HTML_EXTS = {".html", ".htm"}
VIDEO_EXTS = {".mp4", ".mov", ".webm", ".m4v", ".mkv"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
SUB_EXTS = {".vtt", ".srt"}

MIME_MAP = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".vtt": "text/vtt; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".pdf": "application/pdf",
}

_HTML_META_LOCK = threading.Lock()
_HTML_META_CACHE = {}

_VIDEO_META_LOCK = threading.Lock()
_VIDEO_META_MEM = {}
_VIDEO_META_LOADED = set()

_THUMB_LOCKS_GUARD = threading.Lock()
_THUMB_LOCKS = {}
_HTML_CHROME_SEM = threading.Semaphore(2)

_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
_H1_RE = re.compile(r"<h1[^>]*>(.*?)</h1>", re.IGNORECASE | re.DOTALL)
_META_DESC_RE = re.compile(
    r'<meta\b(?=[^>]*\bname=["\']description["\'])(?=[^>]*\bcontent=["\']([^"\']+)["\'])[^>]*>',
    re.IGNORECASE | re.DOTALL,
)
_TAG_RE = re.compile(r"<[^>]+>")
_DATE_PREFIX_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})[-_\s]+(.+)$")
_NAT_SPLIT_RE = re.compile(r"(\d+)")
_SRT_TIME_RE = re.compile(r"(\d{1,2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}),(\d{3})")


def html_root():
    return os.path.expanduser(os.environ.get("HERDR_HTML_DIR", "~/dev/html"))


def video_root():
    return os.path.expanduser(os.environ.get("HERDR_VIDEO_DIR", "~/dev/video"))


def default_cache_dir():
    return os.path.join(MOD, ".cache")


def mime_for(path):
    ext = os.path.splitext(path)[1].lower()
    if ext in MIME_MAP:
        return MIME_MAP[ext]
    guessed, _ = mimetypes.guess_type(path)
    return guessed or "application/octet-stream"


def safe_join(root, rel_path):
    """Resolve `rel_path` safely within `root`. Rejects dotfiles, `..`, absolute paths,
    null bytes, and symlinks pointing outside `root`."""
    if not rel_path or "\x00" in rel_path:
        return None
    norm = rel_path.replace("\\", "/").strip("/")
    if not norm:
        return None
    parts = [p for p in norm.split("/") if p]
    if not parts:
        return None
    for part in parts:
        if part in (".", "..") or part.startswith("."):
            return None
    root_real = os.path.realpath(root)
    candidate = os.path.realpath(os.path.join(root_real, *parts))
    if candidate != root_real and not candidate.startswith(root_real + os.sep):
        return None
    return candidate


def natural_key(text):
    return [int(tok) if tok.isdigit() else tok.lower() for tok in _NAT_SPLIT_RE.split(text or "")]


def prettify_stem(stem):
    """Turn a filename stem into a clean display title and optional YYYY-MM-DD date."""
    date = None
    body = stem
    m = _DATE_PREFIX_RE.match(stem)
    if m:
        date, body = m.group(1), m.group(2)
    cleaned = re.sub(r"[-_]+", " ", body).strip()
    return (cleaned or stem), date


def _clean_text(raw, limit=180):
    text = _TAG_RE.sub("", raw or "")
    text = html_mod.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit]


def _parse_html_meta(full_path, rel_path, mtime_ns, size):
    key = (full_path, mtime_ns, size)
    with _HTML_META_LOCK:
        cached = _HTML_META_CACHE.get(key)
    if cached is not None:
        return cached

    stem = os.path.splitext(os.path.basename(rel_path))[0]
    fallback_title, date = prettify_stem(stem)
    title = ""
    description = ""
    try:
        with open(full_path, "rb") as fh:
            head = fh.read(16384).decode("utf-8", errors="replace")
        m = _TITLE_RE.search(head)
        if m:
            title = _clean_text(m.group(1), 140)
        if not title:
            m = _H1_RE.search(head)
            if m:
                title = _clean_text(m.group(1), 140)
        m = _META_DESC_RE.search(head)
        if m:
            description = _clean_text(m.group(1), 220)
    except OSError:
        pass

    result = (title or fallback_title, description, date)
    with _HTML_META_LOCK:
        if len(_HTML_META_CACHE) > 2000:
            _HTML_META_CACHE.clear()
        _HTML_META_CACHE[key] = result
    return result


def list_html(root=None, force=False):
    """Index HTML files under `root` (defaults to ~/dev/html)."""
    base = os.path.realpath(root or html_root())
    if force:
        with _HTML_META_LOCK:
            _HTML_META_CACHE.clear()
    if not os.path.isdir(base):
        return {"rev": "empty", "root": base, "folders": [], "items": []}

    items = []
    folder_counts = {}
    digest_parts = []

    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = sorted(
            d for d in dirnames
            if not d.startswith(".") and os.path.realpath(os.path.join(dirpath, d)).startswith(base + os.sep)
        )
        for fname in sorted(filenames):
            if fname.startswith("."):
                continue
            ext = os.path.splitext(fname)[1].lower()
            if ext not in HTML_EXTS:
                continue
            full = os.path.realpath(os.path.join(dirpath, fname))
            if not full.startswith(base + os.sep) or not os.path.isfile(full):
                continue
            try:
                st = os.stat(full)
            except OSError:
                continue
            rel = os.path.relpath(full, base).replace(os.sep, "/")
            parts = rel.split("/")
            folder = parts[0] if len(parts) > 1 else ""
            title, description, date = _parse_html_meta(full, rel, st.st_mtime_ns, st.st_size)
            items.append({
                "path": rel,
                "name": fname,
                "folder": folder,
                "title": title,
                "description": description,
                "date": date,
                "mtime": int(st.st_mtime * 1000),
                "size": st.st_size,
            })
            folder_counts[folder] = folder_counts.get(folder, 0) + 1
            digest_parts.append(f"{rel}:{st.st_mtime_ns}:{st.st_size}")

    items.sort(key=lambda it: (-it["mtime"], natural_key(it["path"])))
    folders = [
        {"name": name, "count": count}
        for name, count in sorted(folder_counts.items(), key=lambda kv: (kv[0] == "", natural_key(kv[0])))
    ]
    rev = hashlib.sha256("\n".join(sorted(digest_parts)).encode("utf-8")).hexdigest()[:16] if digest_parts else "empty"
    return {"rev": rev, "root": base, "folders": folders, "items": items}


# ---------- Video metadata, subtitles, thumbnails ----------

def _meta_cache_path(cache_dir):
    return os.path.join(cache_dir, "video-meta.json")


def _load_video_meta_cache(cache_dir):
    path = _meta_cache_path(cache_dir)
    with _VIDEO_META_LOCK:
        if path in _VIDEO_META_LOADED:
            return
        _VIDEO_META_LOADED.add(path)
        try:
            with open(path, encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, dict):
                _VIDEO_META_MEM.update(data)
        except (OSError, ValueError):
            pass


def _save_video_meta_cache(cache_dir):
    path = _meta_cache_path(cache_dir)
    os.makedirs(cache_dir, exist_ok=True)
    with _VIDEO_META_LOCK:
        payload = json.dumps(_VIDEO_META_MEM, ensure_ascii=False)
    tmp = f"{path}.tmp.{os.getpid()}"
    try:
        with open(tmp, "w", encoding="utf-8") as fh:
            fh.write(payload)
        os.replace(tmp, path)
    except OSError:
        try:
            os.remove(tmp)
        except OSError:
            pass


def _probe_video(full_path, mtime_ns, size, cache_dir):
    _load_video_meta_cache(cache_dir)
    key = f"{full_path}|{mtime_ns}|{size}"
    with _VIDEO_META_LOCK:
        cached = _VIDEO_META_MEM.get(key)
    if cached is not None:
        return cached, False

    info = {"duration": None, "width": None, "height": None, "codec": None, "quality": None}
    ffprobe = shutil.which("ffprobe")
    if ffprobe:
        try:
            proc = subprocess.run(
                [
                    ffprobe, "-v", "quiet", "-print_format", "json",
                    "-show_format", "-show_streams", full_path,
                ],
                capture_output=True, text=True, timeout=6,
            )
            if proc.returncode == 0 and proc.stdout:
                data = json.loads(proc.stdout)
                fmt = data.get("format") or {}
                dur = fmt.get("duration")
                if dur is not None:
                    try:
                        info["duration"] = round(float(dur), 2)
                    except (TypeError, ValueError):
                        pass
                for stream in data.get("streams") or []:
                    if stream.get("codec_type") == "video":
                        w = stream.get("width")
                        h = stream.get("height")
                        info["width"] = int(w) if w else None
                        info["height"] = int(h) if h else None
                        info["codec"] = stream.get("codec_name")
                        if info["duration"] is None and stream.get("duration"):
                            try:
                                info["duration"] = round(float(stream["duration"]), 2)
                            except (TypeError, ValueError):
                                pass
                        break
                h = info["height"] or 0
                w = info["width"] or 0
                long_edge = max(w, h)
                short_edge = min(w, h) if (w and h) else 0
                if short_edge >= 2160 or long_edge >= 3840:
                    info["quality"] = "4K"
                elif short_edge >= 720 or long_edge >= 1280:
                    info["quality"] = "HD"
                elif w or h:
                    info["quality"] = "SD"
        except (OSError, ValueError, subprocess.SubprocessError):
            pass

    with _VIDEO_META_LOCK:
        _VIDEO_META_MEM[key] = info
    return info, True


def _read_json_sidecar(path):
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


_LANG_LABELS = {
    "ko": "한국어", "kor": "한국어", "kr": "한국어",
    "en": "English", "eng": "English",
    "ja": "日本語", "jpn": "日本語", "jp": "日本語",
    "zh": "中文", "zho": "中文",
}


def _find_subtitles(base_root, video_full):
    directory = os.path.dirname(video_full)
    stem = os.path.splitext(os.path.basename(video_full))[0]
    subs = []
    try:
        entries = sorted(os.listdir(directory))
    except OSError:
        return subs
    for fname in entries:
        if fname.startswith("."):
            continue
        ext = os.path.splitext(fname)[1].lower()
        if ext not in SUB_EXTS:
            continue
        sub_stem = os.path.splitext(fname)[0]
        if sub_stem == stem:
            lang = ""
            label = "자막"
        elif sub_stem.startswith(stem + "."):
            suffix = sub_stem[len(stem) + 1:].strip()
            lang = suffix.lower()
            label = _LANG_LABELS.get(lang, suffix.upper() if len(suffix) <= 4 else suffix)
        else:
            continue
        full = os.path.realpath(os.path.join(directory, fname))
        if full.startswith(base_root + os.sep) and os.path.isfile(full):
            subs.append({
                "path": os.path.relpath(full, base_root).replace(os.sep, "/"),
                "label": label,
                "lang": lang,
            })
    return subs


def _find_sidecar_poster(base_root, target_path, meta):
    """Look for an explicit poster image next to a video file or inside a series directory."""
    is_dir = os.path.isdir(target_path)
    directory = target_path if is_dir else os.path.dirname(target_path)
    candidates = []
    if isinstance(meta.get("poster"), str) and meta["poster"].strip():
        candidates.append(meta["poster"].strip())
    if is_dir:
        for name in ("poster", "cover", "thumb", "thumbnail", "folder"):
            for ext in (".jpg", ".jpeg", ".png", ".webp"):
                candidates.append(name + ext)
    else:
        stem = os.path.splitext(os.path.basename(target_path))[0]
        for ext in (".jpg", ".jpeg", ".png", ".webp"):
            candidates.append(stem + ext)
    for cand in candidates:
        full = os.path.realpath(os.path.join(directory, cand))
        if (
            full.startswith(base_root + os.sep)
            and os.path.isfile(full)
            and os.path.splitext(full)[1].lower() in IMAGE_EXTS
        ):
            return full
    return None


def _build_video_record(base_root, full_path, cache_dir, dirty_flag):
    st = os.stat(full_path)
    rel = os.path.relpath(full_path, base_root).replace(os.sep, "/")
    stem = os.path.splitext(os.path.basename(rel))[0]
    sidecar = _read_json_sidecar(os.path.join(os.path.dirname(full_path), f"{stem}.meta.json"))
    info, probed = _probe_video(full_path, st.st_mtime_ns, st.st_size, cache_dir)
    if probed:
        dirty_flag[0] = True
    fallback_title, date = prettify_stem(stem)
    title = sidecar.get("title") if isinstance(sidecar.get("title"), str) and sidecar["title"].strip() else fallback_title
    desc = sidecar.get("description") if isinstance(sidecar.get("description"), str) else ""
    year = sidecar.get("year") if isinstance(sidecar.get("year"), (int, str)) else (int(date[:4]) if date else None)
    tags = [str(t) for t in sidecar.get("tags", []) if isinstance(t, str)][:6] if isinstance(sidecar.get("tags"), list) else []
    return {
        "path": rel,
        "name": os.path.basename(rel),
        "title": title,
        "description": desc,
        "year": year,
        "tags": tags,
        "duration": info["duration"],
        "width": info["width"],
        "height": info["height"],
        "quality": info["quality"],
        "codec": info["codec"],
        "size": st.st_size,
        "mtime": int(st.st_mtime * 1000),
        "mtime_ns": st.st_mtime_ns,
        "subtitles": _find_subtitles(base_root, full_path),
        "thumbPath": rel,
    }


def _collect_videos_recursive(base_root, folder_full):
    found = []
    for dirpath, dirnames, filenames in os.walk(folder_full):
        dirnames[:] = sorted(
            (d for d in dirnames if not d.startswith(".") and os.path.realpath(os.path.join(dirpath, d)).startswith(base_root + os.sep)),
            key=natural_key,
        )
        for fname in sorted(filenames, key=natural_key):
            if fname.startswith("."):
                continue
            if os.path.splitext(fname)[1].lower() not in VIDEO_EXTS:
                continue
            full = os.path.realpath(os.path.join(dirpath, fname))
            if full.startswith(base_root + os.sep) and os.path.isfile(full):
                found.append(full)
    found.sort(key=lambda p: natural_key(os.path.relpath(p, folder_full)))
    return found


def list_video(root=None, cache_dir=None, force=False):
    """Scan VIDEO_ROOT:
    - root/*.mp4 -> standalone movie (category: "")
    - <category>/*.mp4 -> standalone movie (category: <category>)
    - <category>/<series>/**/*.mp4 -> series with naturally sorted episodes (category: <category>)
    """
    raw_root = root or video_root()
    os.makedirs(raw_root, exist_ok=True)
    base = os.path.realpath(raw_root)
    cdir = cache_dir or default_cache_dir()

    if force:
        with _VIDEO_META_LOCK:
            _VIDEO_META_MEM.clear()
            _VIDEO_META_LOADED.clear()

    items = []
    categories_map = {}
    digest_parts = []
    dirty = [False]

    def add_category(cat):
        if cat:
            categories_map[cat] = categories_map.get(cat, 0) + 1

    try:
        top_entries = sorted(os.listdir(base), key=natural_key)
    except OSError:
        top_entries = []

    for entry in top_entries:
        if entry.startswith("."):
            continue
        full = os.path.realpath(os.path.join(base, entry))
        if not full.startswith(base + os.sep):
            continue

        # Case 1: Root-level standalone video
        if os.path.isfile(full) and os.path.splitext(entry)[1].lower() in VIDEO_EXTS:
            try:
                rec = _build_video_record(base, full, cdir, dirty)
            except OSError:
                continue
            digest_parts.append(f"{rec['path']}:{rec['mtime_ns']}:{rec['size']}")
            rec.pop("mtime_ns", None)
            items.append({"id": f"v:{rec['path']}", "type": "movie", "category": "", **rec})
            continue

        # Case 2: 1st-level folder = Category rail
        if not os.path.isdir(full):
            continue
        category = entry
        try:
            sub_entries = sorted(os.listdir(full), key=natural_key)
        except OSError:
            continue

        for sub in sub_entries:
            if sub.startswith("."):
                continue
            sub_full = os.path.realpath(os.path.join(full, sub))
            if not sub_full.startswith(base + os.sep):
                continue

            # 2a: Direct video file inside category -> standalone movie
            if os.path.isfile(sub_full) and os.path.splitext(sub)[1].lower() in VIDEO_EXTS:
                try:
                    rec = _build_video_record(base, sub_full, cdir, dirty)
                except OSError:
                    continue
                digest_parts.append(f"{rec['path']}:{rec['mtime_ns']}:{rec['size']}")
                rec.pop("mtime_ns", None)
                items.append({"id": f"v:{rec['path']}", "type": "movie", "category": category, **rec})
                add_category(category)
                continue

            # 2b: 2nd-level directory -> series (if it contains at least one video)
            if os.path.isdir(sub_full):
                video_files = _collect_videos_recursive(base, sub_full)
                if not video_files:
                    continue
                episodes = []
                total_size = 0
                max_mtime = 0
                best_quality = None
                quality_rank = {"4K": 3, "HD": 2, "SD": 1}
                for idx, vf in enumerate(video_files, start=1):
                    try:
                        ep = _build_video_record(base, vf, cdir, dirty)
                    except OSError:
                        continue
                    digest_parts.append(f"{ep['path']}:{ep['mtime_ns']}:{ep['size']}")
                    ep.pop("mtime_ns", None)
                    ep["number"] = idx
                    episodes.append(ep)
                    total_size += ep["size"]
                    max_mtime = max(max_mtime, ep["mtime"])
                    q = ep.get("quality")
                    if q and quality_rank.get(q, 0) > quality_rank.get(best_quality, 0):
                        best_quality = q

                if not episodes:
                    continue
                rel_dir = os.path.relpath(sub_full, base).replace(os.sep, "/")
                series_meta = _read_json_sidecar(os.path.join(sub_full, "meta.json"))
                fallback_title, date = prettify_stem(sub)
                title = (
                    series_meta.get("title").strip()
                    if isinstance(series_meta.get("title"), str) and series_meta["title"].strip()
                    else fallback_title
                )
                desc = series_meta.get("description") if isinstance(series_meta.get("description"), str) else ""
                year = series_meta.get("year") if isinstance(series_meta.get("year"), (int, str)) else (int(date[:4]) if date else None)
                tags = [str(t) for t in series_meta.get("tags", []) if isinstance(t, str)][:6] if isinstance(series_meta.get("tags"), list) else []
                poster_full = _find_sidecar_poster(base, sub_full, series_meta)
                thumb_path = rel_dir if poster_full else episodes[0]["path"]
                items.append({
                    "id": f"s:{rel_dir}",
                    "type": "series",
                    "category": category,
                    "path": rel_dir,
                    "name": sub,
                    "title": title,
                    "description": desc,
                    "year": year,
                    "tags": tags,
                    "quality": best_quality,
                    "duration": episodes[0]["duration"],
                    "size": total_size,
                    "mtime": max_mtime,
                    "episodeCount": len(episodes),
                    "episodes": episodes,
                    "thumbPath": thumb_path,
                    "previewPath": episodes[0]["path"],
                })
                add_category(category)

    if dirty[0]:
        _save_video_meta_cache(cdir)

    items.sort(key=lambda it: (-it["mtime"], natural_key(it["title"])))
    categories = [
        {"name": name, "count": count}
        for name, count in sorted(categories_map.items(), key=lambda kv: natural_key(kv[0]))
    ]
    rev = hashlib.sha256("\n".join(sorted(digest_parts)).encode("utf-8")).hexdigest()[:16] if digest_parts else "empty"
    return {"rev": rev, "root": base, "categories": categories, "items": items}


def _thumb_lock(key):
    with _THUMB_LOCKS_GUARD:
        lock = _THUMB_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _THUMB_LOCKS[key] = lock
        return lock


def ensure_thumb(rel_path, root=None, cache_dir=None):
    """Return `(file_path, mime_type)` for a video or series thumbnail, generating and
    caching a 640px JPEG via ffmpeg if no custom poster exists. Returns `(None, None)` on failure."""
    base = os.path.realpath(root or video_root())
    cdir = cache_dir or default_cache_dir()
    full = safe_join(base, rel_path)
    if not full or not os.path.exists(full):
        return None, None

    if os.path.isdir(full):
        meta = _read_json_sidecar(os.path.join(full, "meta.json"))
        poster = _find_sidecar_poster(base, full, meta)
        if poster:
            return poster, mime_for(poster)
        vids = _collect_videos_recursive(base, full)
        if not vids:
            return None, None
        full = vids[0]
    else:
        stem = os.path.splitext(os.path.basename(full))[0]
        meta = _read_json_sidecar(os.path.join(os.path.dirname(full), f"{stem}.meta.json"))
        poster = _find_sidecar_poster(base, full, meta)
        if poster:
            return poster, mime_for(poster)

    if not os.path.isfile(full) or os.path.splitext(full)[1].lower() not in VIDEO_EXTS:
        return None, None

    try:
        st = os.stat(full)
    except OSError:
        return None, None

    digest = hashlib.sha256(f"{full}|{st.st_mtime_ns}|{st.st_size}".encode("utf-8")).hexdigest()[:24]
    thumbs_dir = os.path.join(cdir, "video-thumbs")
    os.makedirs(thumbs_dir, exist_ok=True)
    out_path = os.path.join(thumbs_dir, f"{digest}.jpg")
    if os.path.isfile(out_path) and os.path.getsize(out_path) > 0:
        return out_path, "image/jpeg"

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return None, None

    info, _ = _probe_video(full, st.st_mtime_ns, st.st_size, cdir)
    dur = info.get("duration")
    seek = min(max(dur * 0.15, 1.0), 15.0) if (dur and dur > 2.0) else 0.5

    lock = _thumb_lock(digest)
    with lock:
        if os.path.isfile(out_path) and os.path.getsize(out_path) > 0:
            return out_path, "image/jpeg"
        tmp = f"{out_path}.tmp.{threading.get_ident()}.jpg"
        for ss in (f"{seek:.2f}", "0.0"):
            try:
                proc = subprocess.run(
                    [
                        ffmpeg, "-y", "-ss", ss, "-i", full,
                        "-frames:v", "1",
                        "-vf", "scale='min(640,iw)':-2:force_original_aspect_ratio=decrease",
                        "-q:v", "4", tmp,
                    ],
                    capture_output=True, timeout=12,
                )
                if proc.returncode == 0 and os.path.isfile(tmp) and os.path.getsize(tmp) > 0:
                    os.replace(tmp, out_path)
                    return out_path, "image/jpeg"
            except (OSError, subprocess.SubprocessError):
                pass
            finally:
                if os.path.exists(tmp):
                    try:
                        os.remove(tmp)
                    except OSError:
                        pass
    return None, None


def find_chrome():
    """Find a local Chromium-based browser binary capable of --headless=new screenshots."""
    candidates = (
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        shutil.which("google-chrome"),
        shutil.which("chromium"),
        shutil.which("chromium-browser"),
    )
    for path in candidates:
        if path and os.path.isfile(path):
            return path
    return None


def ensure_html_thumb(rel_path, root=None, cache_dir=None, render_url=None):
    """Render and cache a 640px 16:10 JPEG screenshot of an HTML file under HTML_ROOT
    using local headless Chrome (and macOS `sips` if available). Returns `(path, mime)` or `(None, None)`."""
    base = os.path.realpath(root or html_root())
    cdir = cache_dir or default_cache_dir()
    full = safe_join(base, rel_path)
    if not full or not os.path.isfile(full) or os.path.splitext(full)[1].lower() not in HTML_EXTS:
        return None, None
    try:
        st = os.stat(full)
    except OSError:
        return None, None

    digest = hashlib.sha256(f"html|{full}|{st.st_mtime_ns}|{st.st_size}".encode("utf-8")).hexdigest()[:24]
    thumbs_dir = os.path.join(cdir, "html-thumbs")
    os.makedirs(thumbs_dir, exist_ok=True)
    sips = shutil.which("sips")
    out_ext = ".jpg" if sips else ".png"
    out_mime = "image/jpeg" if sips else "image/png"
    out_path = os.path.join(thumbs_dir, f"{digest}{out_ext}")
    if os.path.isfile(out_path) and os.path.getsize(out_path) > 0:
        return out_path, out_mime

    chrome = find_chrome()
    if not chrome:
        return None, None

    target_url = render_url or ("file://" + quote(full))
    lock = _thumb_lock("html:" + digest)
    with lock:
        if os.path.isfile(out_path) and os.path.getsize(out_path) > 0:
            return out_path, out_mime
        with _HTML_CHROME_SEM:
            if os.path.isfile(out_path) and os.path.getsize(out_path) > 0:
                return out_path, out_mime
            work = tempfile.mkdtemp(prefix="herdr-html-thumb-")
            raw_png = os.path.join(work, "shot.png")
            profile_dir = os.path.join(work, "profile")
            tmp_out = f"{out_path}.tmp.{threading.get_ident()}{out_ext}"
            try:
                cmd = [
                    chrome,
                    "--headless=new",
                    "--disable-gpu",
                    "--no-sandbox",
                    "--no-first-run",
                    "--no-default-browser-check",
                    "--disable-extensions",
                    "--disable-background-networking",
                    "--hide-scrollbars",
                    "--mute-audio",
                    "--allow-file-access-from-files",
                    f"--user-data-dir={profile_dir}",
                    "--window-size=1280,800",
                    f"--screenshot={raw_png}",
                    target_url,
                ]
                proc = subprocess.run(cmd, capture_output=True, timeout=18)
                if proc.returncode != 0 or not os.path.isfile(raw_png) or os.path.getsize(raw_png) == 0:
                    return None, None
                if sips:
                    conv = subprocess.run(
                        [sips, "-Z", "640", "-s", "format", "jpeg", "-s", "formatOptions", "84", raw_png, "--out", tmp_out],
                        capture_output=True, timeout=8,
                    )
                    if conv.returncode == 0 and os.path.isfile(tmp_out) and os.path.getsize(tmp_out) > 0:
                        os.replace(tmp_out, out_path)
                        return out_path, out_mime
                shutil.move(raw_png, tmp_out)
                os.replace(tmp_out, out_path)
                return out_path, "image/png"
            except (OSError, subprocess.SubprocessError):
                return None, None
            finally:
                if os.path.exists(tmp_out):
                    try:
                        os.remove(tmp_out)
                    except OSError:
                        pass
                shutil.rmtree(work, ignore_errors=True)


def srt_to_vtt(text):
    """Convert SubRip (.srt) text into valid WebVTT (.vtt)."""
    body = (text or "").lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    lines = []
    for line in body.split("\n"):
        if "-->" in line:
            line = _SRT_TIME_RE.sub(r"\1.\2 --> \3.\4", line)
        lines.append(line)
    return "WEBVTT\n\n" + "\n".join(lines).strip() + "\n"


def parse_range(header_value, total_size):
    """Parse an HTTP Range header (RFC 7233 single byte range).
    Returns:
      - None if no Range header was sent
      - (start, end) inclusive tuple if valid
      - "invalid" if the Range is malformed or unsatisfiable (416)
    """
    if not header_value:
        return None
    val = header_value.strip()
    if not val.lower().startswith("bytes="):
        return "invalid"
    spec = val[6:].split(",", 1)[0].strip()
    if "-" not in spec or total_size <= 0:
        return "invalid"
    start_s, end_s = spec.split("-", 1)
    start_s, end_s = start_s.strip(), end_s.strip()
    try:
        if not start_s:
            if not end_s:
                return "invalid"
            suffix = int(end_s)
            if suffix <= 0:
                return "invalid"
            start = max(0, total_size - suffix)
            end = total_size - 1
        else:
            start = int(start_s)
            end = int(end_s) if end_s else total_size - 1
    except ValueError:
        return "invalid"
    if start < 0 or start >= total_size or end < start:
        return "invalid"
    end = min(end, total_size - 1)
    return (start, end)
