#!/usr/bin/env python3
from __future__ import annotations

import html as html_mod
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import xml.etree.ElementTree as ET
from collections import Counter
from html.parser import HTMLParser

ROOT = pathlib.Path.cwd()
RCS_RX = re.compile(r"RCS\s*[-–—:#]?\s*1000052", re.I)
RIBBON_CLASS_RX = re.compile(
    r"(?:dock|ribbon|thumb|mobile[-_ ]?(?:bar|cta|actions|dock|nav[-_ ]?bar)|bottom[-_ ]?(?:bar|nav|dock)|sticky[-_ ]?(?:bar|cta|ribbon)|floating[-_ ]?(?:bar|cta)|quick[-_ ]?(?:bar|actions))",
    re.I,
)
CALC_RX = re.compile(r"(?:stamp[-_ ]?duty[-_ ]?calculator|calculator\.html|\bcalculator\b|\bstamp\s+duty\b)", re.I)
VOID_TAGS = {
    "area", "base", "br", "col", "embed", "hr", "img", "input",
    "link", "meta", "param", "source", "track", "wbr",
}
ESM_FILES = {"is-land.js", "snow-fall.js", "details-utils.js", "instantpage.js", "lozad.es.js"}
EXEC_JS_TYPES = {"", "text/javascript", "application/javascript", "module"}


class SpanParser(HTMLParser):
    def __init__(self, doc: str) -> None:
        super().__init__(convert_charrefs=False)
        self.doc = doc
        self.line_starts = [0]
        for i, ch in enumerate(doc):
            if ch == "\n":
                self.line_starts.append(i + 1)
        self.stack: list[dict] = []
        self.nodes: list[dict] = []

    def pos(self) -> int:
        ln, col = self.getpos()
        return self.line_starts[ln - 1] + col

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        s = self.pos()
        adict = {k.lower(): (v or "") for k, v in attrs}
        node = {
            "tag": t,
            "attrs": adict,
            "start": s,
            "end": None,
            "parent": self.stack[-1] if self.stack else None,
        }
        self.nodes.append(node)
        if t not in VOID_TAGS:
            self.stack.append(node)
        else:
            m = re.search(r">", self.doc[s:])
            node["end"] = s + (m.end() if m else 1)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        p = self.pos()
        m = re.search(r">", self.doc[p:])
        e = p + (m.end() if m else len(tag) + 3)
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i]["tag"] == t:
                n = self.stack.pop(i)
                n["end"] = e
                break


def strip_rcs(s: str) -> str:
    for pat in (
        r";\s*(?:(?:e-?ROC|ROC)\s*)?(?:Reg(?:istration)?\.?\s*No\.?:?\s*)?RCS\s*[-–—:#]?\s*1000052",
        r"\(\s*(?:(?:e-?ROC|ROC)\s*)?(?:Reg(?:istration)?\.?\s*No\.?:?\s*)?RCS\s*[-–—:#]?\s*1000052\s*\)",
        r",\s*(?:(?:e-?ROC|ROC)\s*)?(?:Reg(?:istration)?\.?\s*No\.?:?\s*)?RCS\s*[-–—:#]?\s*1000052",
        r"RCS\s*[-–—:#]?\s*1000052",
    ):
        s = re.sub(pat, "", s, flags=re.I)
    return re.sub(r"\(\s*\)", "", s)


def check_inline_js(code: str) -> tuple[bool, str]:
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", f"import vm from 'vm'; new vm.Script({json.dumps(code)});"],
        capture_output=True,
        text=True,
    )
    return proc.returncode == 0, proc.stderr.strip()


def in_ribbon_ancestor(node: dict) -> bool:
    cur = node.get("parent")
    while cur is not None:
        cls_id = f"{cur['attrs'].get('class', '')} {cur['attrs'].get('id', '')}"
        if "dropdown" in cls_id.lower():
            return False
        if RIBBON_CLASS_RX.search(cls_id):
            return True
        cur = cur.get("parent")
    return False


def css_braces_balanced(css_text: str) -> bool:
    cleaned = re.sub(r"/\*[\s\S]*?\*/", "", css_text)
    cleaned = re.sub(r"'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"", "", cleaned)
    return cleaned.count("{") == cleaned.count("}")


def heal_jade_theme_css(bk_dir: pathlib.Path) -> list[str]:
    actions: list[str] = []
    p = ROOT / "assets/css/jade-theme.css"
    if not p.exists():
        return actions
    orig = p.read_text(encoding="utf-8")
    upd, nz = re.subn(r"(z-index\s*:\s*)99999(\s*!important)?(?!\d)", r"\g<1>2147483000 !important", orig, flags=re.I)
    upd, nh = re.subn(r"#062c24[0-9a-f]{2}\b", "rgb(2, 20, 14)", upd, flags=re.I)
    upd, nr = re.subn(r"rgba\(\s*6\s*,\s*44\s*,\s*36\s*,\s*(?:0?\.\d+)\s*\)", "rgb(2, 20, 14)", upd, flags=re.I)
    upd, nc = re.subn(r"cursor\s*:\s*none\s*(!important)?\s*;", "cursor: auto;", upd, flags=re.I)
    if upd != orig and css_braces_balanced(upd):
        bk_dir.mkdir(parents=True, exist_ok=True)
        dst = bk_dir / "jade-theme.css"
        if not dst.exists():
            shutil.copy2(p, dst)
        p.write_text(upd, encoding="utf-8")
        actions.append(f"assets/css/jade-theme.css: locked header/cursor z={nz}, hex={nh}, rgba={nr}, cursor={nc}")
    return actions


def heal_html_file(hf: pathlib.Path, bk_dir: pathlib.Path) -> list[str]:
    actions: list[str] = []
    orig = hf.read_text(encoding="utf-8", errors="ignore")
    txt = orig
    is_redirect = 'http-equiv="refresh"' in txt.lower()

    if not is_redirect:
        # 1. Strip cursor animation canvas completely
        cur_rx = re.compile(r'[ \t]*<canvas[^>]+id=["\']rcc-three-cursor["\'][^>]*>\s*</canvas>[ \t]*\n?', re.I)
        if cur_rx.search(txt):
            txt, n_cur = cur_rx.subn("", txt)
            actions.append(f"{hf.name}: removed {n_cur} rcc-three-cursor canvas(es)")

        # 2. Idempotently ensure mobile-normalize.css then mobile-tokens.css appear FIRST in <head>
        norm_rx = re.compile(r'[ \t]*<link[^>]+href=["\'][^"\']*mobile-normalize\.css[^"\']*["\'][^>]*/?>[ \t]*\n?', re.I)
        tok_rx = re.compile(r'[ \t]*<link[^>]+href=["\'][^"\']*mobile-tokens\.css[^"\']*["\'][^>]*/?>[ \t]*\n?', re.I)
        norm_m = list(norm_rx.finditer(txt))
        tok_m = list(tok_rx.finditer(txt))
        first_css = re.search(r'<link[^>]+rel=["\']stylesheet["\'][^>]*>', txt, re.I)
        if not (
            len(norm_m) == 1
            and len(tok_m) == 1
            and first_css
            and norm_m[0].start() <= first_css.start()
            and norm_m[0].end() <= tok_m[0].start()
            and "mobile-tokens.css?v=6" in tok_m[0].group(0)
        ):
            txt = norm_rx.sub("", txt)
            txt = tok_rx.sub("", txt)
            first_css = re.search(r'<link[^>]+rel=["\']stylesheet["\'][^>]*>', txt, re.I)
            block = (
                '<link rel="stylesheet" href="/assets/css/mobile-normalize.css?v=1">\n'
                '<link rel="stylesheet" href="/assets/css/mobile-tokens.css?v=6">\n'
            )
            if first_css:
                txt = txt[:first_css.start()] + block + txt[first_css.start():]
            elif "</head>" in txt:
                txt = re.sub(r"</head>", f"{block}</head>", txt, count=1, flags=re.I)
            actions.append(f"{hf.name}: ensured mobile-normalize.css + mobile-tokens.css?v=6 first in head")

        # 3. Idempotently ensure mobile-minimal.css?v=7 appears once before </head>
        min_rx = re.compile(r'[ \t]*<link[^>]+href=["\'][^"\']*mobile-minimal\.css[^"\']*["\'][^>]*/?>[ \t]*\n?', re.I)
        min_tag = '<link rel="stylesheet" href="/assets/css/mobile-minimal.css?v=7">'
        min_m = list(min_rx.finditer(txt))
        if len(min_m) != 1 or "mobile-minimal.css?v=7" not in min_m[0].group(0):
            txt = min_rx.sub("", txt)
            if "</head>" in txt:
                txt = re.sub(r"</head>", f"{min_tag}\n</head>", txt, count=1, flags=re.I)
            actions.append(f"{hf.name}: updated mobile-minimal.css?v=7")

        # 4. Cache-bust jade-theme.css, jade-header.js, and jade-three-fx.js to ?v=6
        for asset_path, ver in (
            ("/assets/css/jade-theme.css", "v=6"),
            ("/assets/js/jade-header.js", "v=6"),
            ("/assets/js/jade-three-fx.js", "v=6"),
        ):
            pat = r'(["\x27])' + re.escape(asset_path) + r'(?:\?[^"\x27]*)?(["\x27])'
            bumped = re.sub(pat, lambda m, ap=asset_path, v=ver: m.group(1) + ap + "?" + v + m.group(2), txt, flags=re.I)
            if bumped != txt:
                txt = bumped
                actions.append(f"{hf.name}: bumped {asset_path} to ?{ver}")

        # 5. Strip eager/legacy script tags only if present
        for lazy_mod in ("snow-fall.js", "details-utils.js", "instantpage.js", "lozad.es.js", "snow-ambient"):
            rx = re.compile(rf'[ \t]*<script[^>]+src=["\'][^"\']*{re.escape(lazy_mod)}[^"\']*["\'][^>]*>\s*</script>[ \t]*\n?', re.I)
            if rx.search(txt):
                txt, n_rem = rx.subn("", txt)
                actions.append(f"{hf.name}: removed {n_rem} eager/legacy {lazy_mod} script tag(s)")

        # 6. Idempotently ensure is-land.js then mobile-minimal.js?v=7 appear once before </body>
        is_rx = re.compile(r'[ \t]*<script[^>]+src=["\'][^"\']*is-land\.js[^"\']*["\'][^>]*>\s*</script>[ \t]*\n?', re.I)
        mm_rx = re.compile(r'[ \t]*<script[^>]+src=["\'][^"\']*mobile-minimal\.js[^"\']*["\'][^>]*>\s*</script>[ \t]*\n?', re.I)
        is_m = list(is_rx.finditer(txt))
        mm_m = list(mm_rx.finditer(txt))
        if not (
            len(is_m) == 1
            and len(mm_m) == 1
            and is_m[0].end() <= mm_m[0].start()
            and "mobile-minimal.js?v=7" in mm_m[0].group(0)
        ):
            txt = is_rx.sub("", txt)
            txt = mm_rx.sub("", txt)
            if "</body>" in txt:
                block = (
                    '<script type="module" src="/assets/js/is-land.js?v=1"></script>\n'
                    '<script defer src="/assets/js/mobile-minimal.js?v=7"></script>\n'
                )
                txt = re.sub(r"</body>", f"{block}</body>", txt, count=1, flags=re.I)
            actions.append(f"{hf.name}: ensured is-land.js + mobile-minimal.js?v=7 order")

        fix_rx = re.compile(r'[ \t]*<link[^>]+href=["\'][^"\']*jade-theme-fix\.css[^"\']*["\'][^>]*/?>[ \t]*\n?', re.I)
        if fix_rx.search(txt):
            txt, n_fix = fix_rx.subn("", txt)
            actions.append(f"{hf.name}: stripped {n_fix} legacy jade-theme-fix.css tag(s)")

        # 7. Enforce rel="noopener noreferrer" on all target="_blank" anchors
        def fix_blank_rel(m: re.Match) -> str:
            tag = m.group(0)
            if re.search(r'\brel=["\'][^"\']*noopener[^"\']*noreferrer[^"\']*["\']', tag, re.I):
                return tag
            if re.search(r'\brel=["\']([^"\']*)["\']', tag, re.I):
                def merge_rel(rm: re.Match) -> str:
                    toks = rm.group(1).split()
                    for t in ("noopener", "noreferrer"):
                        if t not in toks:
                            toks.append(t)
                    return f'rel="{" ".join(toks)}"'
                new_tag = re.sub(r'\brel=["\']([^"\']*)["\']', merge_rel, tag, count=1, flags=re.I)
            else:
                new_tag = tag[:-1] + ' rel="noopener noreferrer">'
            if new_tag != tag:
                actions.append(f"{hf.name}: hardened target=_blank with rel=noopener noreferrer")
            return new_tag

        txt = re.sub(r'<a\b[^>]*\btarget=["\']_blank["\'][^>]*>', fix_blank_rel, txt, flags=re.I)

        # 8. Remove Calculator controls from any static ribbon / thumb-zone dock
        parser = SpanParser(txt)
        parser.feed(txt)
        removals: list[tuple[int, int, str]] = []
        for node in parser.nodes:
            if node["end"] is None or node["tag"] not in ("a", "button"):
                continue
            if not in_ribbon_ancestor(node):
                continue
            raw = txt[node["start"]:node["end"]]
            plain = html_mod.unescape(re.sub(r"<[^>]+>", " ", raw))
            href = node["attrs"].get("href", "")
            aria = node["attrs"].get("aria-label", "")
            if CALC_RX.search(href) or CALC_RX.search(plain) or CALC_RX.search(aria):
                target = node
                par = node.get("parent")
                if par and par["tag"] == "li" and par["end"] is not None:
                    inner_li = txt[par["start"]:par["end"]]
                    if len(re.findall(r"<(a|button)\b", inner_li, re.I)) == 1:
                        target = par
                removals.append((target["start"], target["end"], plain.strip()[:60]))

        clean_spans: list[tuple[int, int, str]] = []
        for s, e, lbl in sorted(removals, key=lambda x: x[0]):
            if clean_spans and s < clean_spans[-1][1]:
                continue
            clean_spans.append((s, e, lbl))
        for s, e, lbl in reversed(clean_spans):
            txt = txt[:s] + txt[e:]
            actions.append(f"{hf.name}: removed static ribbon calculator control ({lbl})")

    # 9. Strip RCS1000052
    if RCS_RX.search(txt):
        txt = strip_rcs(txt)
        actions.append(f"{hf.name}: stripped RCS1000052")

    # 10. Auto-repair ONLY executable JS inline scripts
    script_rx = re.compile(r'(<script(?![^>]*\bsrc=)[^>]*>)([\s\S]*?)(</script>)', re.I)

    def fix_inline(m: re.Match) -> str:
        open_t, body, close_t = m.group(1), m.group(2), m.group(3)
        type_m = re.search(r'\btype=["\']([^"\']+)["\']', open_t, re.I)
        stype = type_m.group(1).strip().lower() if type_m else ""
        if stype not in EXEC_JS_TYPES or not body.strip():
            return m.group(0)
        ok, err = check_inline_js(body)
        if ok:
            return m.group(0)
        cand = re.sub(r"^\s*;+\s*", "", body)
        if check_inline_js(cand)[0]:
            actions.append(f"{hf.name}: repaired leading semicolon in inline script")
            return open_t + cand + close_t
        actions.append(f"{hf.name}: removed unrecoverable inline JS ({err.splitlines()[0] if err else 'SyntaxError'})")
        return ""

    txt = script_rx.sub(fix_inline, txt)

    if txt != orig:
        bk_dir.mkdir(parents=True, exist_ok=True)
        dst = bk_dir / hf.name
        if not dst.exists():
            shutil.copy2(hf, dst)
        hf.write_text(txt, encoding="utf-8")

    return actions


def run_static_gates() -> tuple[list[str], list[str], list[str]]:
    errs: list[str] = []
    warnings: list[str] = []
    non_redirect_pages: list[str] = []

    for rel in (
        "assets/js/is-land.js",
        "assets/js/snow-fall.js",
        "assets/js/details-utils.js",
        "assets/js/instantpage.js",
        "assets/js/lozad.es.js",
        "assets/js/mobile-minimal.js",
        "assets/js/jade-three-fx.js",
        "assets/js/jade-header.js",
        "assets/js/three.min.js",
        "assets/css/jade-theme.css",
        "assets/css/mobile-normalize.css",
        "assets/css/mobile-tokens.css",
        "assets/css/mobile-minimal.css",
    ):
        p = ROOT / rel
        if not p.exists() or p.stat().st_size < 100:
            errs.append(f"MISSING_OR_EMPTY_ASSET: {rel}")

    for cf in sorted(list((ROOT / "assets/css").glob("*.css")) + list((ROOT / "css").glob("*.css"))):
        ct = cf.read_text(encoding="utf-8", errors="ignore")
        if not css_braces_balanced(ct):
            errs.append(f"UNBALANCED_CSS_BRACES: {cf.relative_to(ROOT)}")

    ard = ROOT / ".well-known/ard.json"
    if not ard.exists():
        ard.parent.mkdir(parents=True, exist_ok=True)
        ard.write_text('{\n  "entries": []\n}\n', encoding="utf-8")
    else:
        try:
            d = json.loads(ard.read_text(encoding="utf-8"))
            if not isinstance(d, dict) or not isinstance(d.get("entries"), list):
                errs.append("INVALID_ARD_MANIFEST")
        except Exception as exc:
            errs.append(f"ARD_JSON_PARSE_ERROR: {exc}")

    sm = ROOT / "sitemap.xml"
    if sm.exists():
        try:
            tree = ET.fromstring(sm.read_text(encoding="utf-8"))
            for elem in tree.iter():
                if elem.tag.endswith("loc") and elem.text:
                    parsed = urllib.parse.urlparse(elem.text.strip())
                    rel = "index.html" if parsed.path in ("", "/") else parsed.path.lstrip("/")
                    if not (ROOT / rel).exists():
                        errs.append(f"SITEMAP_TARGET_MISSING: {elem.text.strip()} -> {rel}")
        except Exception as exc:
            errs.append(f"SITEMAP_XML_ERROR: {exc}")

    for hf in sorted(ROOT.glob("*.html")):
        txt = hf.read_text(encoding="utf-8", errors="ignore")
        is_redirect = 'http-equiv="refresh"' in txt.lower()
        if RCS_RX.search(txt):
            errs.append(f"RCS_PRESENT: {hf.name}")
        if "rcc-three-cursor" in txt:
            errs.append(f"CURSOR_CANVAS_STILL_IN_HTML: {hf.name}")

        for i, m in enumerate(re.finditer(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>([\s\S]*?)</script>', txt, re.I), 1):
            try:
                json.loads(m.group(1).strip())
            except Exception as exc:
                errs.append(f"JSONLD_INVALID: {hf.name}#{i}: {exc}")

        for attr, ref in re.findall(r'\b(href|src)=["\']([^"\']+)["\']', txt, re.I):
            ref_clean = ref.split("?")[0].split("#")[0].strip()
            if not ref_clean or ref_clean == "/" or ref_clean.startswith(("http://", "https://", "mailto:", "tel:", "data:", "javascript:", "//")):
                continue
            if not (ROOT / ref_clean.lstrip("/")).exists():
                errs.append(f"BROKEN_LOCAL_ASSET: {hf.name} {attr}='{ref}'")

        if not is_redirect:
            non_redirect_pages.append("/" if hf.name == "index.html" else f"/{hf.name}")
            for tag in ("header", "main", "footer", "nav"):
                o = len(re.findall(rf"<{tag}\b", txt, re.I))
                c = len(re.findall(rf"</{tag}>", txt, re.I))
                if o != c:
                    errs.append(f"UNBALANCED_{tag.upper()}: {hf.name} ({o} vs {c})")
            no_script = re.sub(r"<(script|style)\b[\s\S]*?</\1>", "", txt, flags=re.I)
            ids = re.findall(r'\bid=["\']([^"\']+)["\']', no_script)
            dups = [k for k, v in Counter(ids).items() if v > 1]
            if dups:
                errs.append(f"DUPLICATE_DOM_IDS:{hf.name}:{dups}")

    for jf in sorted(list((ROOT / "assets/js").glob("*.js")) + list((ROOT / "js").glob("*.js"))):
        if jf.name == "three.min.js":
            continue
        if jf.name in ESM_FILES:
            tmp_mjs = pathlib.Path(tempfile.gettempdir()) / f"rcc_chk_{os.getpid()}_{jf.stem}.mjs"
            shutil.copy2(jf, tmp_mjs)
            r = subprocess.run(["node", "--check", str(tmp_mjs)], capture_output=True, text=True)
            tmp_mjs.unlink(missing_ok=True)
        else:
            r = subprocess.run(["node", "--check", str(jf)], capture_output=True, text=True)
        if r.returncode != 0:
            errs.append(f"JS_SYNTAX_ERROR: {jf.relative_to(ROOT)}: {r.stderr.strip()}")

    return errs, warnings, non_redirect_pages


def parse_ready_endpoint(raw_ep: str) -> str:
    raw_ep = raw_ep.strip()
    if not raw_ep:
        return ""
    if raw_ep.startswith("{"):
        meta = json.loads(raw_ep)
        host = meta.get("host", "127.0.0.1")
        port = meta["port"]
        ws_path = meta.get("websocket_path", "/devtools/browser")
        if not ws_path.startswith("/"):
            ws_path = "/" + ws_path
        return f"ws://{host}:{port}{ws_path}"
    if raw_ep.startswith(("ws://", "http://")):
        return raw_ep
    return f"ws://{raw_ep}"


def run_obscura_runtime_audit(obscura_bin: str, pages: list[str]) -> dict:
    ready_file = pathlib.Path(tempfile.gettempdir()) / f"obscura-ready-{os.getpid()}.txt"
    cases_file = pathlib.Path(tempfile.gettempdir()) / f"obscura-cases-{os.getpid()}.json"
    ready_file.unlink(missing_ok=True)

    cases = []
    for p in pages:
        cases.append({"name": f"mob:{p}", "path": p, "vp": {"width": 390, "height": 844}, "isMobile": True})
        cases.append({"name": f"desk:{p}", "path": p, "vp": {"width": 1440, "height": 900}, "isMobile": False})
    cases_file.write_text(json.dumps(cases), encoding="utf-8")

    obs_proc = subprocess.Popen(
        [obscura_bin, "serve", "--port", "0", "--ready-file", str(ready_file), "--allow-private-network"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        endpoint = ""
        for _ in range(50):
            if ready_file.exists():
                raw_ep = ready_file.read_text(encoding="utf-8", errors="ignore").strip()
                if raw_ep:
                    try:
                        endpoint = parse_ready_endpoint(raw_ep)
                        if endpoint:
                            break
                    except Exception:
                        pass
            if obs_proc.poll() is not None:
                err_txt = obs_proc.stderr.read().strip() if obs_proc.stderr else ""
                return {"ok": False, "error": f"OBSCURA_EXITED_EARLY: {err_txt[:300]}"}
            time.sleep(0.2)
        if not endpoint:
            return {"ok": False, "error": "OBSCURA_READY_FILE_TIMEOUT"}

        node_script = r"""
const http = require("http");
const fs = require("fs");
const path = require("path");

function loadPlaywright() {
  for (const c of [
    "playwright",
    "playwright-core",
    path.join(process.cwd(), "node_modules/playwright"),
    path.join(process.cwd(), "node_modules/playwright-core"),
    path.join(process.env.HOME || "", ".npm-global/lib/node_modules/playwright"),
    "/opt/homebrew/lib/node_modules/playwright",
    "/usr/local/lib/node_modules/playwright"
  ]) {
    try { return require(c); } catch {}
  }
  return null;
}

const emit = (obj) => console.log("__RCC_OBSCURA_JSON__" + JSON.stringify(obj));
const pw = loadPlaywright();
if (!pw) {
  emit({ ok: false, error: "PLAYWRIGHT_CLIENT_MISSING" });
  process.exit(0);
}

const root = process.cwd();
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon"
};

const srv = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || "/").split("?")[0]);
  const fp = path.join(root, u === "/" ? "index.html" : u.replace(/^\/+/, ""));
  if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
    res.writeHead(200, { "Content-Type": mime[path.extname(fp).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(fp).pipe(res);
  } else {
    res.writeHead(404);
    res.end("Not Found");
  }
});

(async () => {
  const cases = JSON.parse(fs.readFileSync(process.env.RCC_CASES_FILE, "utf8"));
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await pw.chromium.connectOverCDP(process.env.RCC_OBSCURA_WS);
  const ctx = browser.contexts()[0] || (await browser.newContext());
  const failedPages = [];
  const interactionChecks = {};
  let checkedCount = 0;

  for (const c of cases) {
    const page = await ctx.newPage();
    await page.setViewportSize(c.vp);
    const pageErrors = [];
    const consoleErrors = [];
    const failedLocal = [];

    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
    page.on("response", (res) => {
      if (res.url().startsWith(base) && res.status() >= 400) {
        failedLocal.push({ url: res.url(), status: res.status() });
      }
    });

    await page.goto(`${base}${c.path}`, { waitUntil: "load" });
    await page.waitForTimeout(650);

    const snap = await page.evaluate(() => {
      const hdr = document.querySelector("header, .site-header");
      const hst = hdr ? getComputedStyle(hdr) : null;
      const hrect = hdr ? hdr.getBoundingClientRect() : null;
      const m = ((hst && hst.backgroundColor) || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      const bgAlpha = m ? (m[4] === undefined ? 1 : parseFloat(m[4])) : 0;

      const visibleRibbonCalc = [];
      document.querySelectorAll("a, button").forEach((el) => {
        const href = (el.getAttribute("href") || "").toLowerCase();
        const txt = (el.textContent || "").toLowerCase();
        if (!(href.includes("calculator") || txt.includes("calculator"))) return;
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (st.display === "none" || st.visibility === "hidden" || r.width < 2 || r.height < 2) return;
        let cur = el.parentElement;
        while (cur && cur !== document.body) {
          const cst = getComputedStyle(cur);
          const cls = `${cur.className || ""} ${cur.id || ""}`.toLowerCase();
          if ((cst.position === "fixed" || cst.position === "sticky") && !cls.includes("dropdown")) {
            visibleRibbonCalc.push({ href, text: (el.textContent || "").trim().slice(0, 40) });
            break;
          }
          cur = cur.parentElement;
        }
      });

      const snowEl = document.getElementById("rcc-mobile-snow") || document.getElementById("rcc-mobile-snow-canvas");
      const snowSt = snowEl ? getComputedStyle(snowEl) : null;
      const contactCard = document.getElementById("rcc-mobile-contact-card");
      const contactCardVis = Boolean(contactCard && getComputedStyle(contactCard).display !== "none" && contactCard.getBoundingClientRect().height > 40);
      const bottomBar = document.getElementById("rcc-mobile-bottom-bar");
      const bottomBarVis = Boolean(bottomBar && getComputedStyle(bottomBar).display !== "none" && bottomBar.getBoundingClientRect().height >= 48);
      const bodyText = document.body ? document.body.innerText || "" : "";

      return {
        rcsPresent: /RCS\s*[-–—:#]?\s*1000052/i.test(document.documentElement.innerHTML),
        cursorCanvasPresent: Boolean(document.getElementById("rcc-three-cursor")),
        fxState: window.__RCC_FX_STATE__ || null,
        mobileState: window.__RCC_MOBILE_STATE__ || null,
        headerFixed: Boolean(hst && hst.position === "fixed"),
        headerTop: hrect ? Math.round(hrect.top) : -1,
        headerZ: hst ? Number(hst.zIndex || 0) : 0,
        headerBgAlpha: bgAlpha,
        horizontalOverflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        visibleRibbonCalc,
        mobileSnowFound: Boolean(snowEl),
        mobileSnowPointer: snowSt ? snowSt.pointerEvents : null,
        mobileSnowZ: snowSt ? Number(snowSt.zIndex || 0) : 0,
        contactCardVis,
        bottomBarVis,
        clientPhoneVisible: bodyText.includes("223 9429") && bodyText.includes("423 6429"),
        clientEmailVisible: bodyText.includes("ramyachandra@sltnet.lk")
      };
    });

    await page.evaluate(() => window.scrollTo(0, 600));
    await page.waitForTimeout(100);
    const hdrScroll = await page.evaluate(() => {
      const hdr = document.querySelector("header, .site-header");
      const hst = hdr ? getComputedStyle(hdr) : null;
      const hr = hdr ? hdr.getBoundingClientRect() : null;
      return { pos: hst ? hst.position : null, top: hr ? Math.round(hr.top) : -1, z: hst ? Number(hst.zIndex || 0) : 0 };
    });

    if (c.name === "mob:/") {
      const burger = page.locator("#nav-mobile-toggle, .nav-mobile-toggle").first();
      let opened = false;
      if ((await burger.count()) > 0) {
        await burger.click();
        await page.waitForTimeout(200);
        opened = await page.evaluate(() => {
          const nav = document.querySelector("header nav, .nav-links, .mobile-nav, #nav-menu");
          if (!nav) return false;
          const st = getComputedStyle(nav);
          return st.display !== "none" && st.visibility !== "hidden" && nav.getBoundingClientRect().height > 40;
        });
      }
      interactionChecks.mobileMenu = { opened };
    }

    if (c.name === "desk:/") {
      const dd = page.locator("header button.nav-dropdown-toggle");
      const n = await dd.count();
      let exp = 0;
      for (let i = 0; i < n; i++) {
        await dd.nth(i).click();
        await page.waitForTimeout(100);
        if ((await dd.nth(i).getAttribute("aria-expanded")) === "true") exp++;
      }
      interactionChecks.desktopDropdowns = { count: n, expanded: exp };
    }

    checkedCount++;
    const issues = [];
    if (snap.rcsPresent) issues.push("RCS_PRESENT");
    if (snap.cursorCanvasPresent) issues.push("CURSOR_CANVAS_PRESENT");
    if (snap.fxState && snap.fxState.cursorMode !== "removed") issues.push({ cursorMode: snap.fxState.cursorMode });
    if (pageErrors.length) issues.push({ pageErrors });
    if (consoleErrors.length) issues.push({ consoleErrors });
    if (failedLocal.length) issues.push({ failedLocal });
    if (!snap.headerFixed || snap.headerTop !== 0 || snap.headerZ < 2000000000 || snap.headerBgAlpha < 0.99) {
      issues.push({ header: { fixed: snap.headerFixed, top: snap.headerTop, z: snap.headerZ, alpha: snap.headerBgAlpha } });
    }
    if (hdrScroll.pos !== "fixed" || hdrScroll.top !== 0 || hdrScroll.z < 2000000000) {
      issues.push({ hdrScroll });
    }
    if (snap.visibleRibbonCalc.length > 0) issues.push({ visibleRibbonCalc: snap.visibleRibbonCalc });
    if (snap.horizontalOverflowPx > 1) issues.push({ horizontalOverflowPx: snap.horizontalOverflowPx });

    if (c.isMobile) {
      if (!snap.mobileSnowFound || snap.mobileSnowPointer !== "none" || !(snap.headerZ > snap.mobileSnowZ)) {
        issues.push({ snow: { found: snap.mobileSnowFound, ptr: snap.mobileSnowPointer, z: snap.mobileSnowZ } });
      }
      if (!snap.contactCardVis || !snap.clientPhoneVisible || !snap.clientEmailVisible) {
        issues.push({ mobileContact: { card: snap.contactCardVis, bar: snap.bottomBarVis, phone: snap.clientPhoneVisible, email: snap.clientEmailVisible } });
      }
    } else {
      if (snap.mobileSnowFound) issues.push("DESKTOP_SNOW_SHOULD_BE_OFF");
      if (snap.contactCardVis || snap.bottomBarVis) issues.push("MOBILE_CONTACT_UI_LEAKED_TO_DESKTOP");
    }

    if (issues.length) failedPages.push({ name: c.name, issues });
    await page.close();
  }

  await browser.close();
  srv.close();

  const interFail =
    !interactionChecks.mobileMenu?.opened ||
    !interactionChecks.desktopDropdowns ||
    interactionChecks.desktopDropdowns.expanded < 2;

  emit({
    ok: failedPages.length === 0 && !interFail,
    engine: "obscura-cdp",
    wsEndpoint: process.env.RCC_OBSCURA_WS,
    checked_cases: checkedCount,
    failed_cases: failedPages,
    interaction_checks: interactionChecks
  });
})().catch((err) => {
  try { srv.close(); } catch {}
  emit({ ok: false, error: String(err) });
});
"""
        env = os.environ.copy()
        env["RCC_OBSCURA_WS"] = endpoint
        env["RCC_CASES_FILE"] = str(cases_file)
        proc = subprocess.run(["node", "-e", node_script], capture_output=True, text=True, env=env, timeout=240)
        marker = "__RCC_OBSCURA_JSON__"
        payload_line = next((l[len(marker):] for l in reversed(proc.stdout.splitlines()) if l.startswith(marker)), "")
        if not payload_line:
            return {"ok": False, "error": f"NO_SENTINEL_OUTPUT: stderr={proc.stderr.strip()[:300]}"}
        try:
            return json.loads(payload_line)
        except Exception as exc:
            return {"ok": False, "error": f"JSON_DECODE_ERROR: {exc}"}
    finally:
        ready_file.unlink(missing_ok=True)
        cases_file.unlink(missing_ok=True)
        obs_proc.terminate()
        try:
            obs_proc.wait(timeout=5)
        except Exception:
            obs_proc.kill()


def main() -> None:
    bk_dir = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path("/tmp/rcc-autoheal-bk")
    obscura_bin = os.environ.get("OBSCURA_BIN", str(pathlib.Path.home() / ".local/bin/obscura"))
    if not (pathlib.Path(obscura_bin).exists() and os.access(obscura_bin, os.X_OK)):
        print(json.dumps({"ok": False, "fatal": f"OBSCURA_NOT_EXECUTABLE: {obscura_bin}"}, indent=2))
        sys.exit(1)

    healed: list[str] = []
    healed.extend(heal_jade_theme_css(bk_dir))
    for hf in sorted(ROOT.glob("*.html")):
        healed.extend(heal_html_file(hf, bk_dir))

    static_errors, warnings, non_redirect_pages = run_static_gates()
    if static_errors:
        print(json.dumps({"ok": False, "healed": healed, "warnings": warnings, "static_errors": static_errors}, indent=2))
        sys.exit(1)

    runtime = run_obscura_runtime_audit(obscura_bin, non_redirect_pages)
    if not runtime.get("ok"):
        healed.extend(heal_jade_theme_css(bk_dir))
        for hf in sorted(ROOT.glob("*.html")):
            healed.extend(heal_html_file(hf, bk_dir))
        runtime = run_obscura_runtime_audit(obscura_bin, non_redirect_pages)

    report = {
        "ok": bool(runtime.get("ok")) and len(static_errors) == 0,
        "healed_count": len(healed),
        "healed": healed,
        "warnings": warnings,
        "static_errors": static_errors,
        "obscura_runtime": runtime,
    }
    print(json.dumps(report, indent=2))
    if not report["ok"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
