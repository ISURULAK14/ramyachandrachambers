#!/bin/zsh
set -euo pipefail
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

"$OBS" fetch "https://ramyachandrachambers.com/" --eval "(function(){ const r = { url: '/', title: document.title, rcs: /RCS\\s*[-–—:#]?\\s*1000052/i.test(document.documentElement.innerHTML) }; if (r.rcs) throw new Error('LIVE_RCS_LEAK'); return JSON.stringify(r); })()"
"$OBS" fetch "https://ramyachandrachambers.com/faq.html" --eval "(function(){ const r = { url: '/faq.html', title: document.title, rcs: /RCS\\s*[-–—:#]?\\s*1000052/i.test(document.documentElement.innerHTML) }; if (r.rcs) throw new Error('LIVE_FAQ_RCS_LEAK'); return JSON.stringify(r); })()"
"$OBS" fetch "https://ramyachandrachambers.com/.well-known/ard.json" --dump original | /usr/bin/python3 -c 'import json, sys; s = sys.stdin.read(); i, j = s.find("{"), s.rfind("}"); assert i != -1 and j != -1, f"NO_JSON_IN_ARD_OUTPUT: {s[:200]}"; d = json.loads(s[i:j+1]); assert isinstance(d, dict) and isinstance(d.get("entries"), list), "INVALID_LIVE_ARD"; print("LIVE_ARD_VALID:", d)'

if [ -f orchestrator/run_cycle.py ]; then
  /usr/bin/python3 orchestrator/run_cycle.py \
    --goal "Obscura-only mobile minimal UX, zero glitches, zero RCS1000052, valid ARD" \
    --brainstorm "ramyachandrachambers.com mobile minimal UX SEO/GEO/AEO/security"
fi
if [ -f dashboard/snapshot.json ]; then
  npx wrangler kv key put --binding DASH_KV --remote latest_snapshot --path dashboard/snapshot.json
fi
