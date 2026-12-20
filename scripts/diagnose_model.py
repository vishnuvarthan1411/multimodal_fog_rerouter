"""Tries common ways of sending the key to the model and prints the status of each.
Run with .venv active:  python scripts/diagnose_model.py
Needs RISK_ENGINE_URL and RISK_ENGINE_KEY set in the terminal. The key is never printed.
"""
import json
import os
import sys
import urllib.error
import urllib.request

url = os.environ.get("RISK_ENGINE_URL", "")
key = os.environ.get("RISK_ENGINE_KEY", "")
if not url or not key:
    sys.exit("Set RISK_ENGINE_URL and RISK_ENGINE_KEY first.")
print("URL:", url)
print("Key length:", len(key), "(expected 32)", "| has spaces/quotes:", any(c in key for c in ' "\'\n'))

variants = {
    "x-api-key": {"x-api-key": key},
    "Authorization: Bearer": {"Authorization": "Bearer " + key},
    "Authorization (raw)": {"Authorization": key},
    "api-key": {"api-key": key},
    "no key (control)": {},
}
for name, extra in variants.items():
    headers = {"content-type": "application/json", **extra}
    req = urllib.request.Request(url, data=b"{}", method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            status, body = r.status, r.read(300).decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        status, body = e.code, e.read(300).decode("utf-8", "replace")
    except Exception as e:
        status, body = "ERR", repr(e)
    body = body.replace(key, "<key>")
    print(f"{name:24} -> {status}  {body}")
print("\nStatus 400/422 means the key was accepted (the empty test body is rejected). 401/403 means the key or header is rejected.")
