#!/bin/zsh
set -euo pipefail
setopt nullglob
cd "$HOME/ANTIGRAVITY/website"

[ -f "$HOME/.config/rcc-orchestrator.env" ] && source "$HOME/.config/rcc-orchestrator.env"
OBS="${OBSCURA_BIN:-$HOME/.local/bin/obscura}"
if [ ! -x "$OBS" ]; then
  echo "FATAL: Obscura binary missing at $OBS. Refusing Chrome/Brave/Safari fallback." >&2
  exit 1
fi

TS="$(date +%Y%m%d-%H%M%S)"
BK_DIR="$HOME/Desktop/rcc-backups/orch-heal-${TS}"

"$OBS" --version
/usr/bin/python3 orchestrator/auto_heal_and_verify.py "$BK_DIR"

check_live_page() {
  local url="$1"
  local label="$2"
  local out
  out="$("$OBS" fetch "$url" --eval "(function(){ const html = document.documentElement.innerHTML; const r = { url: '$label', title: document.title, rcs: /RCS\\s*[-–—:#]?\\s*1000052/i.test(html), cursor: Boolean(document.getElementById('rcc-three-cursor')), v6Mob: html.includes('mobile-minimal.js?v=6'), v6Fx: html.includes('jade-three-fx.js?v=6') }; if (r.rcs) throw new Error('LIVE_RCS_LEAK'); if (r.cursor) throw new Error('LIVE_CURSOR_PRESENT'); if (!r.v6Mob || !r.v6Fx) throw new Error('LIVE_STALE_V6:' + JSON.stringify(r)); return JSON.stringify(r); })()" 2>&1)"
  echo "$out"
  if echo "$out" | grep -q "ERROR obscura::console"; then
    echo "LIVE_CONSOLE_ERROR_DETECTED on $url" >&2
    return 1
  fi
}

if [ "${SKIP_LIVE_CHECKS:-0}" != "1" ]; then
  check_live_page "https://ramyachandrachambers.com/?v6check=${TS}" "/"
  check_live_page "https://ramyachandrachambers.com/faq.html?v6check=${TS}" "/faq.html"
  check_live_page "https://ramyachandrachambers.com/deed-lawyer-matara.html?v6check=${TS}" "/deed-lawyer-matara.html"
  "$OBS" fetch "https://ramyachandrachambers.com/.well-known/ard.json" --dump original | /usr/bin/python3 -c 'import json, sys; s = sys.stdin.read(); i, j = s.find("{"), s.rfind("}"); assert i != -1 and j != -1, f"NO_JSON_IN_ARD_OUTPUT: {s[:200]}"; d = json.loads(s[i:j+1]); assert isinstance(d, dict) and isinstance(d.get("entries"), list), "INVALID_LIVE_ARD"; print("LIVE_ARD_VALID:", d)'

  /usr/bin/python3 - <<'PY'
import json, sys, urllib.request, xml.etree.ElementTree as ET
SITE = "https://ramyachandrachambers.com"
xml_txt = urllib.request.urlopen(f"{SITE}/sitemap.xml", timeout=20).read().decode("utf-8")
urls = [e.text.strip() for e in ET.fromstring(xml_txt).iter() if e.tag.endswith("loc") and e.text]
bad = []
for u in urls:
    try:
        with urllib.request.urlopen(u, timeout=20) as r:
            if int(r.status) != 200:
                bad.append({"url": u, "status": int(r.status)})
    except Exception as e:
        bad.append({"url": u, "status": str(e)})
print(json.dumps({"live_sitemap_urls": len(urls), "live_non_200": bad}, indent=2))
if bad or len(urls) == 0:
    sys.exit(1)
PY
fi

if [ -f orchestrator/run_cycle.py ]; then
  /usr/bin/python3 orchestrator/run_cycle.py \
    --goal "Obscura-only mobile minimal UX, zero cursor FX, clear mobile contact details, zero glitches, zero RCS1000052, valid ARD" \
    --brainstorm "ramyachandrachambers.com mobile minimal UX SEO/GEO/AEO/security"
fi
if [ -f dashboard/snapshot.json ]; then
  npx wrangler kv key put --binding DASH_KV --remote latest_snapshot --path dashboard/snapshot.json
fi
