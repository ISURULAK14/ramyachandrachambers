#!/usr/bin/env python3
from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET

SITE = "https://ramyachandrachambers.com"
HDRS = {"User-Agent": "RCC-Obscura-Audit/1.0"}

req_sm = urllib.request.Request(f"{SITE}/sitemap.xml", headers=HDRS)
xml_txt = urllib.request.urlopen(req_sm, timeout=20).read().decode("utf-8")
urls = [e.text.strip() for e in ET.fromstring(xml_txt).iter() if e.tag.endswith("loc") and e.text]
bad = []
for u in urls:
    try:
        req = urllib.request.Request(u, headers=HDRS)
        with urllib.request.urlopen(req, timeout=20) as r:
            if int(r.status) != 200:
                bad.append({"url": u, "status": int(r.status)})
    except urllib.error.HTTPError as e:
        bad.append({"url": u, "status": int(e.code)})
    except Exception as e:
        bad.append({"url": u, "status": str(e)})
print(json.dumps({"live_sitemap_urls": len(urls), "live_non_200": bad}, indent=2))
if bad or not urls:
    sys.exit(1)
