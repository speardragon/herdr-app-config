"""Herdr desk: notes (Markdown) and drawings (SVG plus a layer drawn by hand) kept as plain files.

Shared by bin/desk (the CLI agents write with) and bin/server.py (what the apps read and edit).
The files live outside the app folder, which is a shared git working tree:

  $HERDR_DESK_DIR or ~/.local/share/herdr-desk/
    memo/<id>.md      front matter (title, created, updated, pinned, by, agent, where) + Markdown
    draw/<id>.svg     the drawing as it was written (checked and cleaned)
    draw/<id>.json    title and times, and `ink`: what a person drew over it
    .trash/<kind>/    deleted items, until restored
    .shots/           PNG previews (desk draw shot)

Times are epoch milliseconds. `by` is who wrote the content last: "ai" or "me".
"""

import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET

KINDS = ("memo", "draw")
ID_RE = re.compile(r"[a-z0-9]{4,16}")
SVG_NS = "http://www.w3.org/2000/svg"
XLINK_NS = "http://www.w3.org/1999/xlink"
ET.register_namespace("", SVG_NS)
ET.register_namespace("xlink", XLINK_NS)

BODY_LIMIT = 1024 * 1024
INK_LIMIT = 4000
BLANK_SVG = f'<svg xmlns="{SVG_NS}" viewBox="0 0 1200 800" width="1200" height="800"></svg>'


class DeskError(Exception):
    """A request that cannot be carried out; `code` is the HTTP status the server answers with."""

    def __init__(self, message, code=400, **more):
        super().__init__(message)
        self.code = code
        self.more = more


def root():
    return os.environ.get("HERDR_DESK_DIR") or os.path.expanduser("~/.local/share/herdr-desk")


def folder(*parts):
    return os.path.join(root(), *parts)


def ensure():
    for path in (root(), folder("memo"), folder("draw")):
        os.makedirs(path, mode=0o700, exist_ok=True)


def now_ms():
    return int(time.time() * 1000)


def check_kind(kind):
    if kind not in KINDS:
        raise DeskError("kind는 memo 또는 draw여야 해요")
    return kind


def check_id(value):
    if not isinstance(value, str) or not ID_RE.fullmatch(value):
        raise DeskError("id가 올바르지 않아요")
    return value


def _base36(n):
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    out = ""
    while n:
        n, r = divmod(n, 36)
        out = digits[r] + out
    return out or "0"


def new_id(kind):
    """Short and in time order: the second it was made, in base 36."""
    ensure()
    ext = "md" if kind == "memo" else "json"
    n = int(time.time())
    while os.path.exists(folder(kind, f"{_base36(n)}.{ext}")):
        n += 1
    return _base36(n)


def write_atomic(path, text):
    # A reader (the server, another agent) never sees half a file
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".tmp-")
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(text)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def _read(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def _rev(*paths):
    parts = []
    for path in paths:
        try:
            st = os.stat(path)
            parts.append(f"{st.st_mtime_ns:x}.{st.st_size:x}")
        except OSError:
            parts.append("-")
    return ":".join(parts)


def revs():
    """One short value per kind that changes whenever anything in it does (what the pages poll)."""
    out = {}
    for kind in KINDS:
        rows = []
        try:
            with os.scandir(folder(kind)) as it:
                for entry in it:
                    if entry.name.startswith("."):
                        continue
                    st = entry.stat()
                    rows.append(f"{entry.name}:{st.st_mtime_ns}:{st.st_size}")
        except OSError:
            pass
        out[kind] = hashlib.sha1("|".join(sorted(rows)).encode()).hexdigest()[:12]
    return out


def who():
    """The agent writing, from herdr-core's environment: its terminal and where that sits."""
    agent = os.environ.get("HC_TERMINAL_ID") or None
    where = None
    if agent and shutil.which("hc"):
        try:
            out = subprocess.run(["hc", "ls"], capture_output=True, text=True, timeout=3).stdout
            for term in json.loads(out).get("terminals", []):
                if term.get("address") == agent:
                    where = term.get("where") or term.get("name")
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
    return agent, where


# ---------- Memo ----------

FRONT = ("title", "created", "updated", "pinned", "by", "agent", "where")
_LIST_ITEM = re.compile(r"^\s*([-*+]|\d+[.)])\s")
_TASK = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s")


def _memo_parse(text):
    meta, body = {}, text
    if text.startswith("---\n"):
        end = text.find("\n---\n", 3)
        if end != -1:
            for line in text[4:end].split("\n"):
                key, sep, value = line.partition(":")
                if not sep:
                    continue
                value = value.strip()
                try:
                    meta[key.strip()] = json.loads(value)
                except ValueError:
                    meta[key.strip()] = value
            body = text[end + 5:]
    return meta, body


def _memo_dump(meta, body):
    head = "".join(f"{k}: {json.dumps(meta[k], ensure_ascii=False)}\n" for k in FRONT if meta.get(k) is not None)
    return f"---\n{head}---\n{body}"


def _plain(line):
    line = re.sub(r"^\s*(#{1,6}|>+|[-*+]|\d+[.)])\s+", "", line.strip())
    line = re.sub(r"^\[[ xX]\]\s+", "", line)
    line = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", line)
    return re.sub(r"[*_~`]+", "", line).strip()


def _title_of(body):
    for line in body.split("\n"):
        text = _plain(line)
        if text:
            return text[:80]
    return ""


def _preview(body, skip_first):
    lines = [t for t in (_plain(l) for l in body.split("\n") if not l.strip().startswith("```")) if t]
    if skip_first and lines:
        lines = lines[1:]
    return " ".join(lines)[:180]


def _tasks(body):
    """[done, total] of the checkboxes the page shows: not the ones inside a code block."""
    done = total = 0
    fence = None
    for line in body.split("\n"):
        mark = re.match(r"\s*(```|~~~)", line)
        if mark:
            if not fence:
                fence = mark.group(1)
            elif line.strip().startswith(fence):
                fence = None
            continue
        hit = None if fence else _TASK.match(line)
        if hit:
            total += 1
            done += hit.group(1) != " "
    return [done, total] if total else None


def _memo_view(mid, text, path, full=True):
    meta, body = _memo_parse(text)
    titled = bool(meta.get("title"))
    tasks = _tasks(body)
    out = {
        "kind": "memo",
        "id": mid,
        "title": meta.get("title") or _title_of(body) or "제목 없는 메모",
        "titled": titled,
        "created": meta.get("created") or 0,
        "updated": meta.get("updated") or meta.get("created") or 0,
        "pinned": bool(meta.get("pinned")),
        "by": meta.get("by") or "ai",
        "agent": meta.get("agent"),
        "where": meta.get("where"),
        "rev": _rev(path),
    }
    if tasks:
        out["tasks"] = tasks
    if full:
        out["body"] = body
    else:
        out["preview"] = _preview(body, not titled)
    return out


def memo_path(mid):
    return folder("memo", f"{check_id(mid)}.md")


def memo_read(mid, full=True):
    path = memo_path(mid)
    if not os.path.isfile(path):
        raise DeskError("그 메모를 찾지 못했어요", 404)
    return _memo_view(mid, _read(path), path, full)


def memo_save(mid=None, *, title=None, body=None, pinned=None, by="ai", agent=None, where=None, base=None, quiet=False):
    """Create (no id) or change a memo. None leaves a field as it is; title "" goes back to the
    first line. `base` is the rev the editor started from: a different one on disk is a conflict.
    `quiet` keeps the author and time (ticking a checkbox is not rewriting the memo)."""
    ensure()
    if body is not None and len(body.encode("utf-8")) > BODY_LIMIT:
        raise DeskError("메모가 너무 길어요 (1MB까지)", 413)
    now = now_ms()
    if mid is None:
        if not (body or "").strip() and not (title or "").strip():
            raise DeskError("내용이 비어 있어요")
        mid = new_id("memo")
        meta, old = {"created": now, "updated": now, "by": by, "agent": agent, "where": where}, ""
    else:
        current = memo_read(mid)
        if base is not None and base != current["rev"]:
            raise DeskError("그 사이에 메모가 바뀌었어요", 409, current=current)
        meta, old = _memo_parse(_read(memo_path(mid)))
    text = old if body is None else body
    if text and not text.endswith("\n"):
        text += "\n"
    changed = text != old
    if title is not None and (title.strip() or None) != meta.get("title"):
        meta["title"] = title.strip()[:120] or None
        changed = True
    if pinned is not None:
        meta["pinned"] = bool(pinned) or None
    if changed and not quiet:
        meta.update(updated=now, by=by)
        if by == "ai":
            meta.update(agent=agent, where=where)
    write_atomic(memo_path(mid), _memo_dump(meta, text))
    return memo_read(mid)


def memo_append(mid, text, **writer):
    current = memo_read(mid)
    body, add = current["body"].rstrip("\n"), text.strip("\n")
    if not add.strip():
        raise DeskError("덧붙일 내용이 비어 있어요")
    last = body.rsplit("\n", 1)[-1] if body else ""
    # One list stays one list: no blank line between its items
    glue = "\n" if _LIST_ITEM.match(last) and _LIST_ITEM.match(add.split("\n", 1)[0]) else "\n\n"
    return memo_save(mid, body=(body + glue + add) if body else add, **writer)


# ---------- Drawings ----------

_BAD_TAGS = {"script", "foreignObject", "iframe", "object", "embed", "audio", "video", "canvas", "link", "meta", "handler", "listener", "base"}
_BAD_VALUE = re.compile(r"javascript:|vbscript:|expression\(|@import|url\(\s*['\"]?\s*(?!#|data:image/)", re.I)
_TEXT_SIZE = {"title": 30, "h": 20, "t": 16, "sub": 14, "label": 13}

KIT_DEFS = (
    f'<defs xmlns="{SVG_NS}">'
    '<marker id="ah" viewBox="0 0 10 10" refX="8.6" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">'
    '<path d="M1.2 1.6 9 5 1.2 8.4Z" fill="context-stroke" stroke="context-stroke" stroke-width="1" stroke-linejoin="round"/></marker>'
    '<filter id="sh" x="-20%" y="-20%" width="140%" height="150%">'
    '<feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#191f28" flood-opacity="0.12"/></filter>'
    "</defs>"
)

# name: (strong, soft fill, soft border, text on soft)
PALETTE = {
    "blue": ("#3182f6", "#e8f3ff", "#c9e2ff", "#1b64da"),
    "green": ("#03b26c", "#e5f8ef", "#b9ecd4", "#02885a"),
    "red": ("#f04452", "#ffecee", "#ffc9cf", "#d22030"),
    "orange": ("#fe9800", "#fff3e0", "#ffdfad", "#c66a00"),
    "yellow": ("#ffc342", "#fff8dc", "#ffe69b", "#a26b00"),
    "purple": ("#8b5cf6", "#f3edff", "#dccbff", "#6b3fd4"),
    "teal": ("#18a5a5", "#e1f6f5", "#b0e7e4", "#0c7f7f"),
    "pink": ("#f0509f", "#ffeef6", "#ffc8e1", "#cf2d7e"),
    "gray": ("#8b95a1", "#f2f4f6", "#d1d6db", "#4e5968"),
}


def _kit_css():
    css = [
        'svg{font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard","Noto Sans KR","Malgun Gothic",sans-serif}',
        "text{fill:#191f28;font-size:16px}",
        ".t{font-weight:600;text-anchor:middle;dominant-baseline:central}",
        ".title{font-size:30px;font-weight:700;letter-spacing:-.02em}",
        ".h{font-size:20px;font-weight:700}",
        ".sub{font-size:14px;font-weight:500;fill:#6b7684}",
        ".label{font-size:13px;font-weight:600;fill:#4e5968;text-anchor:middle;dominant-baseline:central;paint-order:stroke;stroke:#fff;stroke-width:6px;stroke-linejoin:round}",
        '.mono{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace}',
        ".c{text-anchor:middle}.l{text-anchor:start}.r{text-anchor:end}.mid{dominant-baseline:central}",
        ".box{fill:#fff;stroke:#d1d6db;stroke-width:1.5}",
        ".note{fill:#fff3a8;stroke:none;filter:url(#sh)}",
        ".group{fill:#f9fafb;stroke:#b0b8c1;stroke-width:1.5;stroke-dasharray:7 6}",
        ".line,.arrow{fill:none;stroke:#4e5968;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
        ".arrow{marker-end:url(#ah)}.both{marker-start:url(#ah)}",
        ".dash{stroke-dasharray:7 6}.thin{stroke-width:1.5}.thick{stroke-width:3.5}",
        ".hl{fill:#ffe45c;opacity:.5;stroke:none}.shadow{filter:url(#sh)}.dot{fill:#4e5968;stroke:none}",
    ]
    for name, (strong, soft, edge, ink) in PALETTE.items():
        css.append(f".box.{name},.group.{name}{{fill:{soft};stroke:{edge}}}")
        css.append(f".solid.{name}{{fill:{strong};stroke:none}}")
        css.append(f".line.{name},.arrow.{name}{{stroke:{strong}}}")
        css.append(f".dot.{name}{{fill:{strong}}}")
        css.append(f"text.{name}{{fill:{ink}}}")
    css.append("text.on{fill:#fff}")
    return "".join(css)


KIT_CSS = _kit_css()


def _local(tag):
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""


def _num(value, default=None):
    m = re.match(r"\s*(-?\d+(?:\.\d+)?)", str(value or ""))
    return float(m.group(1)) if m else default


def _parse_svg(text):
    text = (text or "").strip()
    if not text:
        raise DeskError("SVG가 비어 있어요")
    if len(text.encode("utf-8")) > BODY_LIMIT:
        raise DeskError("SVG가 너무 커요 (1MB까지)", 413)
    # A bare fragment (<rect/>…) is taken as the contents of a default canvas
    if not re.search(r"<svg[\s>]", text[:4000]):
        text = f'<svg xmlns="{SVG_NS}" viewBox="0 0 1200 800">{text}</svg>'
    try:
        el = ET.fromstring(text)
    except ET.ParseError as error:
        line, col = error.position
        rows = text.split("\n")
        near = rows[line - 1].strip()[:160] if 0 < line <= len(rows) else ""
        raise DeskError(f"SVG를 읽지 못했어요 ({line}행 {col}열): {error.msg if hasattr(error, 'msg') else error}\n  {near}") from None
    if _local(el.tag) != "svg":
        raise DeskError("가장 바깥 요소가 <svg>여야 해요")
    for node in el.iter():
        if isinstance(node.tag, str) and not node.tag.startswith("{"):
            node.tag = f"{{{SVG_NS}}}{node.tag}"
    return el


def _sanitize(el):
    for parent in list(el.iter()):
        for child in list(parent):
            if not isinstance(child.tag, str) or _local(child.tag) in _BAD_TAGS:
                parent.remove(child)
        for key in list(parent.attrib):
            name, value = _local(key).lower(), parent.attrib[key]
            if name.startswith("on") or _BAD_VALUE.search(value):
                del parent.attrib[key]
            elif name == "href" and not value.strip().startswith(("#", "data:image/")):
                del parent.attrib[key]
        if _local(parent.tag) == "style" and parent.text:
            parent.text = _BAD_VALUE.sub("", parent.text)


def _size(el):
    box = [float(n) for n in re.findall(r"-?\d+(?:\.\d+)?", el.get("viewBox", ""))]
    if len(box) != 4 or box[2] <= 0 or box[3] <= 0:
        box = [0.0, 0.0, _num(el.get("width"), 1200.0), _num(el.get("height"), 800.0)]
    box[2], box[3] = min(max(box[2], 16.0), 20000.0), min(max(box[3], 16.0), 20000.0)
    fmt = lambda n: f"{n:g}"
    el.set("viewBox", " ".join(fmt(n) for n in box))
    el.set("width", fmt(box[2]))
    el.set("height", fmt(box[3]))
    return box


def svg_clean(text):
    """Check and clean a drawing as it comes in. Returns (xml, width, height)."""
    el = _parse_svg(text)
    _sanitize(el)
    box = _size(el)
    return ET.tostring(el, encoding="unicode"), box[2], box[3]


def _char_em(ch):
    o = ord(ch)
    if ch == " ":
        return 0.28
    if o >= 0x2E80 or 0x1100 <= o <= 0x11FF:
        return 1.0
    if ch in "il.,:;'|!jtfr()[]{}/\\-":
        return 0.36
    if ch in "mwMW@%":
        return 0.88
    if ch.isupper():
        return 0.7
    return 0.58


def _text_em(text):
    return sum(_char_em(c) for c in text)


def _wrap(text, limit):
    """Lines of at most `limit` em: at spaces (Korean reads better whole-word), by letter for a long word."""
    lines = []
    for para in text.split("\n"):
        para = " ".join(para.split())
        if not para:
            continue
        line = ""
        for word in para.split(" "):
            trial = f"{line} {word}" if line else word
            if limit is None or _text_em(trial) <= limit:
                line = trial
                continue
            if line:
                lines.append(line)
            line = ""
            for ch in word:
                if line and _text_em(line + ch) > limit:
                    lines.append(line)
                    line = ch
                else:
                    line += ch
        if line:
            lines.append(line)
    return lines


def _wrap_texts(el):
    """<text data-w="240">긴 문장</text> and text with line breaks become lines of <tspan>.
    The block is centered on y, as kit text is; class "top" (or data-top) starts it at y."""
    for node in el.iter(f"{{{SVG_NS}}}text"):
        width = _num(node.get("data-w"))
        plain = len(node) == 0
        if width is None and not (plain and "\n" in (node.text or "").strip()):
            continue
        classes = (node.get("class") or "").split()
        size = _num(node.get("font-size")) or _num((re.search(r"font-size:\s*([\d.]+)", node.get("style", "")) or [None, None])[1])
        if not size:
            size = next((_TEXT_SIZE[c] for c in classes if c in _TEXT_SIZE), 16)
        bold = 1.04 if {"t", "h", "title"} & set(classes) else 1.0
        lines = _wrap("".join(node.itertext()), None if width is None else width / (size * bold))
        if not lines:
            continue
        for child in list(node):
            node.remove(child)
        node.text = None
        gap = 1.3 if "title" in classes else 1.42
        top = "top" in classes or node.get("data-top") is not None
        for i, line in enumerate(lines):
            dy = gap if i else (0 if top else -(len(lines) - 1) * gap / 2)
            span = ET.SubElement(node, f"{{{SVG_NS}}}tspan", {"x": node.get("x", "0"), "dy": f"{dy:.3f}em"})
            span.text = line


_INK_TYPES = {"pen", "hl", "line", "arrow", "rect", "ellipse", "text"}
_COLOR = re.compile(r"#[0-9a-fA-F]{3,8}")


def ink_clean(items):
    """What a person drew, as the page sends it: only known shapes, numbers and colors get through."""
    if not isinstance(items, list) or len(items) > INK_LIMIT:
        raise DeskError("그린 내용이 올바르지 않아요")
    out = []
    for item in items:
        if not isinstance(item, dict) or item.get("t") not in _INK_TYPES:
            continue
        pts = item.get("p")
        if not isinstance(pts, list) or len(pts) < 2 or len(pts) > 20000 or not all(isinstance(n, (int, float)) for n in pts):
            continue
        clean = {
            "id": str(item.get("id") or "")[:24],
            "t": item["t"],
            "c": item["c"] if isinstance(item.get("c"), str) and _COLOR.fullmatch(item["c"]) else "#191f28",
            "w": min(max(float(item.get("w") or 3), 0.5), 60.0),
            "p": [round(float(n), 1) for n in pts],
        }
        if item["t"] == "text":
            clean["text"] = str(item.get("text") or "")[:600]
            clean["s"] = min(max(float(item.get("s") or 20), 8.0), 160.0)
            if not clean["text"].strip():
                continue
        out.append(clean)
    return out


def _ink_svg(items):
    group = ET.Element(f"{{{SVG_NS}}}g", {"fill": "none", "stroke-linecap": "round", "stroke-linejoin": "round"})
    for it in items:
        p, kind = it["p"], it["t"]
        attrs = {"stroke": it["c"], "stroke-width": f"{it['w']:g}"}
        if kind in ("pen", "hl"):
            pairs = [f"{p[i]:g} {p[i + 1]:g}" for i in range(0, len(p) - 1, 2)]
            if len(pairs) == 1:
                pairs.append(pairs[0])
            attrs["d"] = "M" + "L".join(pairs)
            if kind == "hl":
                attrs["opacity"] = "0.35"
            ET.SubElement(group, f"{{{SVG_NS}}}path", attrs)
        elif kind in ("line", "arrow") and len(p) >= 4:
            attrs.update(x1=f"{p[0]:g}", y1=f"{p[1]:g}", x2=f"{p[2]:g}", y2=f"{p[3]:g}")
            if kind == "arrow":
                attrs["marker-end"] = "url(#ah)"
            ET.SubElement(group, f"{{{SVG_NS}}}line", attrs)
        elif kind == "rect" and len(p) >= 4:
            attrs.update(x=f"{min(p[0], p[2]):g}", y=f"{min(p[1], p[3]):g}", width=f"{abs(p[2] - p[0]):g}", height=f"{abs(p[3] - p[1]):g}", rx="10")
            ET.SubElement(group, f"{{{SVG_NS}}}rect", attrs)
        elif kind == "ellipse" and len(p) >= 4:
            attrs.update(cx=f"{(p[0] + p[2]) / 2:g}", cy=f"{(p[1] + p[3]) / 2:g}", rx=f"{abs(p[2] - p[0]) / 2:g}", ry=f"{abs(p[3] - p[1]) / 2:g}")
            ET.SubElement(group, f"{{{SVG_NS}}}ellipse", attrs)
        elif kind == "text":
            node = ET.SubElement(group, f"{{{SVG_NS}}}text", {"x": f"{p[0]:g}", "y": f"{p[1]:g}", "fill": it["c"], "stroke": "none", "font-size": f"{it['s']:g}", "font-weight": "600"})
            for i, line in enumerate(it["text"].split("\n")):
                span = ET.SubElement(node, f"{{{SVG_NS}}}tspan", {"x": f"{p[0]:g}", "dy": "1.3em" if i else "0"})
                span.text = line
    return group


_NAMES = {"pen": "펜", "hl": "형광펜", "line": "선", "arrow": "화살표", "rect": "사각형", "ellipse": "원", "text": "글자"}


def ink_describe(items):
    """One line per thing a person drew, for an agent reading the board as text."""
    rows = []
    for it in items:
        xs, ys = it["p"][0::2], it["p"][1::2]
        where = f"x {min(xs):.0f}~{max(xs):.0f}, y {min(ys):.0f}~{max(ys):.0f}"
        label = f' "{it["text"]}"' if it["t"] == "text" else ""
        rows.append(f"- {_NAMES[it['t']]}{label} ({it['c']}) {where}")
    return rows


def svg_render(svg, ink=None, paper=False):
    """The drawing as it is shown: kit styles and arrowheads added, long text wrapped, and what a
    person drew on top. `paper` puts a white sheet under it (PNG previews)."""
    el = _parse_svg(svg)
    _wrap_texts(el)
    box = _size(el)
    style = ET.Element(f"{{{SVG_NS}}}style")
    style.text = KIT_CSS
    el.insert(0, style)
    el.insert(0, ET.fromstring(KIT_DEFS))
    if paper:
        el.insert(0, ET.Element(f"{{{SVG_NS}}}rect", {"x": f"{box[0]:g}", "y": f"{box[1]:g}", "width": f"{box[2]:g}", "height": f"{box[3]:g}", "fill": "#fff"}))
    if ink:
        el.append(_ink_svg(ink))
    return ET.tostring(el, encoding="unicode")


def draw_paths(did):
    check_id(did)
    return folder("draw", f"{did}.svg"), folder("draw", f"{did}.json")


def _draw_meta(did):
    svg_path, meta_path = draw_paths(did)
    if not os.path.isfile(meta_path):
        raise DeskError("그 그림을 찾지 못했어요", 404)
    try:
        meta = json.loads(_read(meta_path))
    except ValueError:
        meta = {}
    return meta, svg_path, meta_path


def _draw_view(did, meta, svg_path, meta_path):
    return {
        "kind": "draw",
        "id": did,
        "title": meta.get("title") or "제목 없는 그림",
        "created": meta.get("created") or 0,
        "updated": meta.get("updated") or meta.get("created") or 0,
        "by": meta.get("by") or "ai",
        "agent": meta.get("agent"),
        "where": meta.get("where"),
        "w": meta.get("w") or 1200,
        "h": meta.get("h") or 800,
        "inks": len(meta.get("ink") or []),
        "rev": _rev(svg_path, meta_path),
    }


def draw_read(did, raw=False):
    """A drawing with its picture: `svg` as shown (kit added), or as written with raw=True."""
    meta, svg_path, meta_path = _draw_meta(did)
    out = _draw_view(did, meta, svg_path, meta_path)
    source = _read(svg_path) if os.path.isfile(svg_path) else BLANK_SVG
    out["svg"] = source if raw else svg_render(source)
    out["ink"] = meta.get("ink") or []
    return out


def draw_save(did=None, *, title=None, svg=None, by="ai", agent=None, where=None):
    """Create (no id) or change a drawing. None leaves the title or the picture as it is."""
    ensure()
    now = now_ms()
    if did is None:
        did = new_id("draw")
        meta = {"created": now, "by": by, "agent": agent, "where": where, "ink": []}
        svg = BLANK_SVG if svg is None else svg
        svg_path, meta_path = draw_paths(did)
    else:
        meta, svg_path, meta_path = _draw_meta(did)
    if title is not None:
        meta["title"] = title.strip()[:120] or None
    if svg is not None:
        clean, width, height = svg_clean(svg)
        write_atomic(svg_path, clean)
        meta.update(w=width, h=height, updated=now, by=by)
        if by == "ai":
            meta.update(agent=agent, where=where)
    write_atomic(meta_path, json.dumps(meta, ensure_ascii=False))
    return _draw_view(did, meta, svg_path, meta_path)


def draw_append(did, fragment, *, viewbox=None, **writer):
    """Add elements on top of what is there (a full <svg> gives its children)."""
    meta, svg_path, _ = _draw_meta(did)
    base = _parse_svg(_read(svg_path) if os.path.isfile(svg_path) else BLANK_SVG)
    added = _parse_svg(fragment)
    if not len(added):
        raise DeskError("덧그릴 요소가 없어요")
    for child in list(added):
        base.append(child)
    if viewbox:
        base.set("viewBox", viewbox)
        for key in ("width", "height"):
            base.attrib.pop(key, None)
    return draw_save(did, svg=ET.tostring(base, encoding="unicode"), **writer)


def draw_ink(did, items):
    """Replace what a person drew. The picture's own time does not move: nothing new from the AI."""
    meta, svg_path, meta_path = _draw_meta(did)
    meta["ink"] = ink_clean(items)
    meta["inkAt"] = now_ms()
    write_atomic(meta_path, json.dumps(meta, ensure_ascii=False))
    return _draw_view(did, meta, svg_path, meta_path)


# ---------- Both ----------

def listing(kind):
    check_kind(kind)
    ensure()
    items = []
    with os.scandir(folder(kind)) as it:
        names = sorted(entry.name for entry in it)
    for name in names:
        stem, _, ext = name.rpartition(".")
        if not ID_RE.fullmatch(stem):
            continue
        try:
            if kind == "memo" and ext == "md":
                path = folder(kind, name)
                items.append(_memo_view(stem, _read(path), path, full=False))
            elif kind == "draw" and ext == "json":
                items.append(_draw_view(stem, *_draw_meta(stem)))
        except (OSError, DeskError):
            continue
    items.sort(key=lambda item: item["updated"], reverse=True)
    return items


def find(kind, ref):
    """An item by id, by "latest", or by words from its title when exactly one matches."""
    items = listing(kind)
    if not items:
        raise DeskError("아직 아무것도 없어요", 404)
    if ref in ("latest", "last", "최근"):
        return items[0]["id"]
    if ID_RE.fullmatch(ref) and any(item["id"] == ref for item in items):
        return ref
    hits = [item for item in items if ref.lower() in item["title"].lower()]
    if len(hits) == 1:
        return hits[0]["id"]
    if not hits:
        raise DeskError(f'"{ref}"에 맞는 것을 찾지 못했어요', 404)
    raise DeskError("여러 개가 맞아요. id로 골라 주세요:\n" + "\n".join(f"  {h['id']}  {h['title']}" for h in hits[:8]))


def _files(kind, item):
    return [f"{item}.md"] if kind == "memo" else [f"{item}.svg", f"{item}.json"]


def delete(kind, item):
    check_kind(kind)
    check_id(item)
    os.makedirs(folder(".trash", kind), mode=0o700, exist_ok=True)
    moved = False
    for name in _files(kind, item):
        if os.path.isfile(folder(kind, name)):
            os.replace(folder(kind, name), folder(".trash", kind, name))
            moved = True
    if not moved:
        raise DeskError("지울 것을 찾지 못했어요", 404)


def restore(kind, item):
    check_kind(kind)
    check_id(item)
    moved = False
    for name in _files(kind, item):
        if os.path.isfile(folder(".trash", kind, name)):
            os.replace(folder(".trash", kind, name), folder(kind, name))
            moved = True
    if not moved:
        raise DeskError("되돌릴 것을 찾지 못했어요", 404)


DRAW_GUIDE = """\
그림판에 그리는 법 — SVG 한 장을 통째로 넘겨요.

  desk draw new -t "제목" --shot <<'SVG'
  <svg viewBox="0 0 1200 700">
    <text class="title" x="60" y="80">로그인 흐름</text>
    <text class="sub" x="60" y="112">브라우저가 토큰을 받기까지</text>

    <rect class="box blue" x="80" y="200" width="240" height="110" rx="18"/>
    <text class="t" x="200" y="255">브라우저</text>

    <rect class="box green" x="480" y="200" width="240" height="110" rx="18"/>
    <text class="t" x="600" y="255" data-w="200">인증 서버 (토큰을 발급하고 서명해요)</text>

    <path class="arrow blue" d="M320 255 H472"/>
    <text class="label" x="396" y="255">POST /login</text>
  </svg>
  SVG

크기
- viewBox는 내용에 맞게 정해요. 가로 1200 기준이 화면에 잘 맞고, 세로는 내용만큼(600~1400).
- 가장자리 60px은 비워 두세요. 요소 사이 간격은 40px 이상.

미리 준비된 클래스 (style 없이 class만 쓰면 돼요)
- 글자   title(30 굵게) · h(20 굵게) · t(16, 가로·세로 가운데 정렬 — 상자 중심 좌표에 두면 돼요)
         sub(14 회색) · label(13, 흰 테두리 — 선 위에 올려도 읽혀요) · mono
         정렬: c(가운데) l(왼쪽) r(오른쪽) mid(세로 가운데) · on(진한 바탕 위 흰 글자)
- 상자   box(흰 바탕) · box + 색(연한 바탕) · solid + 색(진한 바탕) · note(포스트잇) · group(점선 묶음) · shadow
- 선     line · arrow(끝에 화살촉) · both(양쪽) · dash(점선) · thin · thick — 색 이름을 붙이면 그 색
- 기타   hl(형광 강조 사각형) · dot(점)
- 색     blue green red orange yellow purple teal pink gray
         예: class="box blue", class="solid red", class="arrow green dash", <text class="t blue">

긴 글자
- <text class="t" x="200" y="255" data-w="200">긴 문장…</text> 처럼 data-w(폭 px)를 주면 알아서 줄을 바꿔요.
  여러 줄은 y를 중심으로 세로 가운데에 놓여요. 위에서부터 쓰려면 class에 top을 더해요.
- 글자 안에서 줄을 직접 바꾸고 싶으면 그냥 줄바꿈을 넣어요.
- 상자 제목 아래에 두 줄짜리 설명을 둘 때는 설명에 top을 더하세요. 안 그러면 가운데 정렬된
  설명이 위로 올라와 제목과 겹쳐요.
- 폭 어림: 한글 한 글자 ≈ 글자 크기, 영문·숫자 ≈ 글자 크기의 0.6배.

잘 그리는 요령
- 한 장에 핵심 하나. 상자는 5~9개가 읽기 좋아요. 더 많으면 group으로 묶거나 장을 나눠요.
- 색은 뜻으로 써요(예: 파랑=요청, 초록=성공, 빨강=실패). 한 장에 3~4색까지.
- 화살표는 상자 테두리에서 8px쯤 떨어져 끝나게 그려요. 꺾이는 선은 path의 H·V를 써요.
- 도형·그래프·아이콘처럼 클래스에 없는 것은 평소 SVG대로 자유롭게 그려요.
- script, foreignObject, 바깥 이미지 주소는 지워져요.

확인하고 고치기
- --shot 을 붙이면 PNG 경로가 나와요. 그 파일을 읽어서 글자가 넘치거나 겹치는지 보고,
  desk draw set <id> 로 다시 넘겨 고쳐요.
- 조금만 덧그릴 때: desk draw append <id> <<'SVG' … SVG (요소만 넘겨도 돼요)
- 사람이 그림 위에 펜으로 표시한 것은 desk draw show <id> 와 shot 에 함께 나와요.
"""
