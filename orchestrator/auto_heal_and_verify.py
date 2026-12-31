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
ESM_FILES = {"is-land.js", "snow-fall.js", "details-utils.js", "instantpage.js"}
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


def heal_html_file(hf: pathlib.Path, bk_dir: pathlib.Path) -> list[str]:
    actions: list[str] = []
    orig = hf.read_text(encoding="utf-8", errors="ignore")
    txt = orig
    is_redirect = 'http-equiv="refresh"' in txt.lower()

    if not is_redirect:
        # 1. Idempotently ensure mobile-normalize.css is the first stylesheet in <head>
        norm_rx = re.compile(r'[ \t]*<link[^>]+href=["\'][^"\']*mobile-normalize\.css[^"\']*["\'][^>]*/?>[ \t]*\n?', re.I)
        norm_tag = '<link rel="stylesheet" href="/assets/css/mobile-normalize.css?v=1">'
        norm_matches = list(norm_rx.finditer(txt))
        first_css = re.search(r'<link[^>]+rel=["\']stylesheet["\'][^>]*>', txt, re.I)
        if not (len(norm_matches) == 1 and first_css and norm_matches[0].start() <= first_css.start()):
            txt = norm_rx.sub("", txt)
            first_css = re.search(r'<link[^>]+rel=["\']stylesheet["\'][^>]*>', txt, re.I)
            if first_css:
                txt = txt[:first_css.start()] + norm_tag + "\n" + txt[first_css.start():]
            elif "</head>" in txt:
                txt = re.sub(r"</head>", f"{norm_tag}\n</head>", txt, count=1, flags=re.I)
            actions.append(f"{hf.name}: ensured mobile-normalize.css first in head")

        # 2. Idempotently ensure mobile-minimal.css appears once before </head>
        min_rx = re.compile(r'[ \t]*<link[^>]+href=["\'][^"\']*mobile-minimal\.css[^"\']*["\'][^>]*/?>[ \t]*\n?', re.I)
        min_tag = '<link rel="stylesheet" href="/assets/css/mobile-minimal.css?v=3">'
        min_matches = list(min_rx.finditer(txt))
        if len(min_matches) != 1 or 'mobile-minimal.css?v=3' not in min_matches[0].group(0):
            txt = min_rx.sub("", txt)
            if "</head>" in txt:
                txt = re.sub(r"</head>", f"{min_tag}\n</head>", txt, count=1, flags=re.I)
            actions.append(f"{hf.name}: ensured mobile-minimal.css?v=3")

        # 3. Strip eager/legacy script tags only if present
        for lazy_mod in ("snow-fall.js", "details-utils.js", "instantpage.js", "snow-ambient"):
            rx = re.compile(rf'[ \t]*<script[^>]+src=["\'][^"\']*{re.escape(lazy_mod)}[^"\']*["\'][^>]*>\s*</script>[ \t]*\n?', re.I)
            if rx.search(txt):
                txt, n_rem = rx.subn("", txt)
                actions.append(f"{hf.name}: removed {n_rem} eager/legacy {lazy_mod} script tag(s)")

        # 4. Idempotently ensure is-land.js then mobile-minimal.js appear once before </body>
        is_rx = re.compile(r'[ \t]*<script[^>]+src=["\'][^"\']*is-land\.js[^"\']*["\'][^>]*>\s*</script>[ \t]*\n?', re.I)
        mm_rx = re.compile(r'[ \t]*<script[^>]+src=["\'][^"\']*mobile-minimal\.js[^"\']*["\'][^>]*>\s*</script>[ \t]*\n?', re.I)
        is_m = list(is_rx.finditer(txt))
        mm_m = list(mm_rx.finditer(txt))
        if not (
            len(is_m) == 1
            and len(mm_m) == 1
            and is_m[0].end() <= mm_m[0].start()
            and 'mobile-minimal.js?v=3' in mm_m[0].group(0)
        ):
            txt = is_rx.sub("", txt)
            txt = mm_rx.sub("", txt)
            if "</body>" in txt:
                block = (
                    '<script type="module" src="/assets/js/is-land.js?v=1"></script>\n'
                    '<script defer src="/assets/js/mobile-minimal.js?v=3"></script>\n'
                )
                txt = re.sub(r"</body>", f"{block}</body>", txt, count=1, flags=re.I)
            actions.append(f"{hf.name}: ensured is-land.js + mobile-minimal.js?v=3 order")

        fix_rx = re.compile(r'[ \t]*<link[^>]+href=["\'][^"\']*jade-theme-fix\.css[^"\']*["\'][^>]*/?>[ \t]*\n?', re.I)
        if fix_rx.search(txt):
            txt, n_fix = fix_rx.subn("", txt)
            actions.append(f"{hf.name}: stripped {n_fix} legacy jade-theme-fix.css tag(s)")

        # 5. Remove Calculator controls from any static ribbon / thumb-zone dock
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

    # 6. Strip RCS1000052
    if RCS_RX.search(txt):
        txt = strip_rcs(txt)
        actions.append(f"{hf.name}: stripped RCS1000052")

    # 7. Auto-repair ONLY executable JS inline scripts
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


def run_static_gates() -> list[str]:
    errs: list[str] = []

    for rel in (
        "assets/js/is-land.js",
        "assets/js/snow-fall.js",
        "assets/js/details-utils.js",
        "assets/js/instantpage.js",
        "assets/js/mobile-minimal.js",
        "assets/js/jade-three-fx.js",
        "assets/css/mobile-normalize.css",
        "assets/css/mobile-minimal.css",
    ):
        p = ROOT / rel
        if not p.exists() or p.stat().st_size < 100:
            errs.append(f"MISSING_OR_EMPTY_ASSET: {rel}")

    for cf in sorted((ROOT / "assets/css").glob("*.css")):
        if not css_braces_balanced(cf.read_text(encoding="utf-8", errors="ignore")):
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

    for hf in sorted(ROOT.glob("*.html")):
        txt = hf.read_text(encoding="utf-8", errors="ignore")
        is_redirect = 'http-equiv="refresh"' in txt.lower()
        if RCS_RX.search(txt):
            errs.append(f"RCS_PRESENT: {hf.name}")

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
            for tag in ("header", "main", "footer"):
                if len(re.findall(rf"<{tag}\b", txt, re.I)) != len(re.findall(rf"</{tag}>", txt, re.I)):
                    errs.append(f"UNBALANCED_{tag.upper()}: {hf.name}")

    for jf in sorted(list((ROOT / "assets/js").glob("*.js")) + list((ROOT / "js").glob("*.js"))):
        if jf.name == "three.min.js":
            continue
        if jf.name in ESM_FILES:
            tmp_mjs = pathlib.Path(f"/tmp/rcc_chk_{jf.stem}.mjs")
            shutil.copy2(jf, tmp_mjs)
            r = subprocess.run(["node", "--check", str(tmp_mjs)], capture_output=True, text=True)
            tmp_mjs.unlink(missing_ok=True)
        else:
            r = subprocess.run(["node", "--check", str(jf)], capture_output=True, text=True)
        if r.returncode != 0:
            errs.append(f"JS_SYNTAX_ERROR: {jf.relative_to(ROOT)}: {r.stderr.strip()}")

    return errs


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


def run_obscura_runtime_audit(obscura_bin: str) -> dict:
    ready_file = pathlib.Path(tempfile.gettempdir()) / f"obscura-ready-{os.getpid()}.txt"
    ready_file.unlink(missing_ok=True)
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
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await pw.chromium.connectOverCDP(process.env.RCC_OBSCURA_WS);
  const ctx = browser.contexts()[0] || (await browser.newContext());
  const results = [];

  const cases = [
    { name: "home-mobile", path: "/", vp: { width: 390, height: 844 }, isMobile: true },
    { name: "faq-mobile", path: "/faq.html", vp: { width: 390, height: 844 }, isMobile: true },
    { name: "deeds-mobile", path: "/deed-lawyer-matara.html", vp: { width: 390, height: 844 }, isMobile: true },
    { name: "calc-mobile", path: "/sri-lanka-stamp-duty-calculator.html", vp: { width: 390, height: 844 }, isMobile: true },
    { name: "home-desktop", path: "/", vp: { width: 1440, height: 900 }, isMobile: false }
  ];

  for (const c of cases) {
    const page = await ctx.newPage();
    await page.setViewportSize(c.vp);
    const pageErrors = [];
    const consoleErrors = [];
    const failedLocal = [];

    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("console", (m) => {
      if (m.type() === "error" && !/WebGL/i.test(m.text())) {
        consoleErrors.push(m.text());
      }
    });
    page.on("response", (res) => {
      if (res.url().startsWith(base) && res.status() >= 400) {
        failedLocal.push({ url: res.url(), status: res.status() });
      }
    });

    await page.goto(`${base}${c.path}`, { waitUntil: "load" });
    await page.waitForTimeout(500);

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
            visibleRibbonCalc.push({ href, text: (el.textContent || "").trim().slice(0, 40), parent: cls.trim().slice(0, 50) });
            break;
          }
          cur = cur.parentElement;
        }
      });

      const snowEl = document.getElementById("rcc-mobile-snow") || document.getElementById("rcc-mobile-snow-canvas");
      const snowSt = snowEl ? getComputedStyle(snowEl) : null;
      const bodyText = document.body ? document.body.innerText || "" : "";

      return {
        title: document.title,
        rcsPresent: /RCS\s*[-–—:#]?\s*1000052/i.test(document.documentElement.innerHTML),
        headerFixed: Boolean(hst && hst.position === "fixed"),
        headerTop: hrect ? Math.round(hrect.top) : -1,
        headerZ: hst ? Number(hst.zIndex || 0) : 0,
        headerBgAlpha: bgAlpha,
        horizontalOverflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        visibleRibbonCalc,
        mobileSnowFound: Boolean(snowEl),
        mobileSnowPointer: snowSt ? snowSt.pointerEvents : null,
        mobileSnowZ: snowSt ? Number(snowSt.zIndex || 0) : 0,
        mobileState: window.__RCC_MOBILE_STATE__ || null,
        clientPhoneVisible: bodyText.includes("223 9429") || bodyText.includes("423 6429"),
        clientEmailVisible: bodyText.includes("ramyachandra@sltnet.lk")
      };
    });

    results.push({ name: c.name, isMobile: c.isMobile, ...snap, pageErrors, consoleErrors, failedLocal });
    await page.close();
  }

  await browser.close();
  srv.close();

  const failed = results.some((r) => {
    if (r.rcsPresent || r.pageErrors.length || r.consoleErrors.length || r.failedLocal.length) return true;
    if (!r.headerFixed || r.headerTop !== 0 || r.headerZ < 2000000000 || r.headerBgAlpha < 0.99) return true;
    if (r.visibleRibbonCalc.length > 0) return true;
    if (r.isMobile && r.horizontalOverflowPx > 2) return true;
    if (r.isMobile && (!r.mobileSnowFound || r.mobileSnowPointer !== "none" || !(r.headerZ > r.mobileSnowZ))) return true;
    if (!r.isMobile && r.mobileSnowFound) return true;
    if (r.name === "home-mobile" && (!r.clientPhoneVisible || !r.clientEmailVisible)) return true;
    return false;
  });

  emit({ ok: !failed, engine: "obscura-cdp", wsEndpoint: process.env.RCC_OBSCURA_WS, results });
})().catch((err) => {
  try { srv.close(); } catch {}
  emit({ ok: false, error: String(err) });
});
"""
        env = os.environ.copy()
        env["RCC_OBSCURA_WS"] = endpoint
        proc = subprocess.run(["node", "-e", node_script], capture_output=True, text=True, env=env, timeout=100)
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
    for hf in sorted(ROOT.glob("*.html")):
        healed.extend(heal_html_file(hf, bk_dir))

    static_errors = run_static_gates()
    if static_errors:
        print(json.dumps({"ok": False, "healed": healed, "static_errors": static_errors}, indent=2))
        sys.exit(1)

    runtime = run_obscura_runtime_audit(obscura_bin)
    if not runtime.get("ok"):
        for hf in sorted(ROOT.glob("*.html")):
            healed.extend(heal_html_file(hf, bk_dir))
        runtime = run_obscura_runtime_audit(obscura_bin)

    report = {
        "ok": bool(runtime.get("ok")) and len(static_errors) == 0,
        "healed_count": len(healed),
        "healed": healed,
        "static_errors": static_errors,
        "obscura_runtime": runtime,
    }
    print(json.dumps(report, indent=2))
    if not report["ok"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
