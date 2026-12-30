#!/bin/zsh
set -euo pipefail
cd "$HOME/ANTIGRAVITY/website"

[ -f "$HOME/.config/rcc-orchestrator.env" ] && source "$HOME/.config/rcc-orchestrator.env"
OBSCURA="${OBSCURA_BIN:-$HOME/.local/bin/obscura}"
CDP_PORT="${OBSCURA_CDP_PORT:-9222}"

if [ ! -x "$OBSCURA" ]; then
  echo "ERROR: Obscura binary not executable at $OBSCURA" >&2
  exit 1
fi

# Static hard gates: zero RCS1000052, valid JSON-LD, valid JS syntax
python3 - <<'PY'
import json, pathlib, re, subprocess, sys
root = pathlib.Path.cwd()
rcs = re.compile(r"RCS\s*[-–—:#]?\s*1000052", re.I)
bad = []
for p in sorted(list(root.glob("*.html")) + [root / "robots.txt", root / "llms.txt", root / "llms-full.txt", root / "feed.xml"]):
    if not p.exists(): continue
    txt = p.read_text(encoding="utf-8", errors="ignore")
    if rcs.search(txt):
        bad.append(f"RCS_FOUND:{p.name}")
    if p.suffix == ".html":
        for i, m in enumerate(re.finditer(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>([\s\S]*?)</script>', txt, re.I), 1):
            try: json.loads(m.group(2).strip())
            except Exception as e: bad.append(f"JSONLD_ERR:{p.name}#{i}:{e}")
for jf in sorted(list((root / "assets/js").glob("*.js")) + list((root / "js").glob("*.js"))):
    if jf.name == "three.min.js": continue
    r = subprocess.run(["node", "--check", str(jf)], capture_output=True, text=True)
    if r.returncode != 0: bad.append(f"JS_SYNTAX:{jf}:{r.stderr.strip()}")
if bad:
    print(json.dumps({"static_gate_failed": bad}, indent=2))
    sys.exit(1)
print("STATIC_GATES_OK")
PY

# Start Obscura CDP server (no Chrome/Brave/Safari)
"$OBSCURA" serve --port "$CDP_PORT" --allow-private-network >/tmp/obscura-orch.log 2>&1 &
OBS_PID=$!
trap 'kill $OBS_PID 2>/dev/null || true' EXIT
sleep 2

# Run existing orchestrator cycle if present
if [ -f orchestrator/run_cycle.py ]; then
  /usr/bin/python3 orchestrator/run_cycle.py \
    --goal "Obscura-enforced verification, zero JS/page errors, indexing" \
    --brainstorm "ramyachandrachambers.com SEO/GEO/AEO/security"
fi

# Organic browser verification over Obscura CDP
node - <<'NODE'
const http = require("http"), fs = require("fs"), path = require("path");
let pw;
for (const c of ["playwright", path.join(process.cwd(), "node_modules/playwright"), "/opt/homebrew/lib/node_modules/playwright"]) {
  try { pw = require(c); break; } catch {}
}
if (!pw) { console.error("PLAYWRIGHT_MISSING"); process.exit(2); }

const root = process.cwd();
const mime = { ".html":"text/html; charset=utf-8", ".css":"text/css; charset=utf-8", ".js":"application/javascript; charset=utf-8", ".json":"application/json", ".svg":"image/svg+xml", ".png":"image/png", ".webp":"image/webp", ".woff2":"font/woff2" };
const srv = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || "/").split("?")[0]);
  const fp = path.join(root, u === "/" ? "index.html" : u.replace(/^\/+/, ""));
  if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
    res.writeHead(200, { "Content-Type": mime[path.extname(fp).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(fp).pipe(res);
  } else { res.writeHead(404); res.end("Not Found"); }
});

(async () => {
  const port = process.env.OBSCURA_CDP_PORT || 9222;
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await pw.chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const ctx = browser.contexts()[0] || (await browser.newContext({ viewport: { width: 1440, height: 900 } }));
  const results = [];
  for (const pth of ["/", "/faq.html"]) {
    const page = await ctx.newPage();
    const pageErrors = [], consoleErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
    await page.goto(`${base}${pth}`, { waitUntil: "load" });
    await page.waitForTimeout(250);
    const info = await page.evaluate(() => {
      const hdr = document.querySelector("header, .site-header");
      const st = hdr ? getComputedStyle(hdr) : null;
      return {
        title: document.title,
        headerPos: st ? st.position : null,
        headerZ: st ? Number(st.zIndex || 0) : 0,
        rcsPresent: /RCS\s*[-–—:#]?\s*1000052/i.test(document.documentElement.innerHTML)
      };
    });
    results.push({ path: pth, ...info, pageErrors, consoleErrors });
    await page.close();
  }
  await browser.close();
  srv.close();
  console.log(JSON.stringify({ engine: "obscura", results }, null, 2));
  if (results.some((r) => r.pageErrors.length || r.consoleErrors.length || r.rcsPresent || r.headerPos !== "fixed")) {
    process.exit(1);
  }
})();
NODE

if [ -f dashboard/snapshot.json ]; then
  npx wrangler kv key put --binding DASH_KV --remote latest_snapshot --path dashboard/snapshot.json
fi
