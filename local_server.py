"""Runs the REAL backend code (backend/api.py, engine.py, common.py) on http://localhost:8787
with AWS stubbed out (in-memory DynamoDB, SNS prints to the console). No AWS login needed.

  python scripts/local_server.py                 # mock risk engine
  RISK_ENGINE_URL=<model url> RISK_ENGINE_KEY=<model key> python scripts/local_server.py   # real model

Frontend .env:  VITE_API_URL=http://localhost:8787   VITE_DEMO_KEY=demo123
The poller is not run here (it only touches feed_mode == LIVE trips).
"""
import json, os, re, sys, types
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

os.environ.setdefault("TABLE_NAME", "local")
os.environ.setdefault("TOPIC_ARN", "arn:local:topic")
os.environ.setdefault("DEMO_KEY", "demo123")
os.environ.setdefault("RISK_ENGINE_URL", "mock")
os.environ.setdefault("AWS_DEFAULT_REGION", "ap-south-1")

# ---- stub boto3 / botocore (only if the real ones are not installed) ----
class ClientError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.response = {"Error": {"Code": code}}

class FakeTable:
    def __init__(self):
        self.items = {}
    def get_item(self, Key, **_):
        item = self.items.get((Key["pk"], Key["sk"]))
        return {"Item": json.loads(json.dumps(item), parse_float=Decimal)} if item else {}
    def put_item(self, Item, ConditionExpression=None, ExpressionAttributeValues=None):
        key = (Item["pk"], Item["sk"])
        old = self.items.get(key)
        if ConditionExpression and old is not None and old.get("rev") != ExpressionAttributeValues[":r"]:
            raise ClientError("ConditionalCheckFailedException")
        self.items[key] = json.loads(json.dumps(Item, default=lambda d: float(d) if d % 1 else int(d)))
    def scan(self):
        return {"Items": list(self.items.values())}

class FakeSNS:
    def publish(self, **kw):
        print(f"[SNS stub] {kw['Subject']}: {kw['Message']}")

try:
    import boto3  # noqa: F401
    from botocore.exceptions import ClientError  # noqa: F811
    print("real boto3 found - set up AWS creds or uninstall it to use the stub")
    sys.exit(1)
except ImportError:
    boto3 = types.ModuleType("boto3")
    boto3.resource = lambda *_a, **_k: types.SimpleNamespace(Table=lambda _n: FakeTable())
    boto3.client = lambda *_a, **_k: FakeSNS()
    botocore = types.ModuleType("botocore")
    exc = types.ModuleType("botocore.exceptions")
    exc.ClientError = ClientError
    sys.modules.update({"boto3": boto3, "botocore": botocore, "botocore.exceptions": exc})

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
import api  # noqa: E402

ROUTES = [
    ("GET", r"^/v1/trips/([^/]+)$", "GET /v1/trips/{id}"),
    ("POST", r"^/v1/trips/([^/]+)/evaluate$", "POST /v1/trips/{id}/evaluate"),
    ("POST", r"^/v1/trips/([^/]+)/approve$", "POST /v1/trips/{id}/approve"),
    ("POST", r"^/v1/demo/scenario$", "POST /v1/demo/scenario"),
    ("POST", r"^/mock/v1/risk/evaluate$", "POST /mock/v1/risk/evaluate"),
]
CORS = {"access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST",
        "access-control-allow-headers": "content-type,x-demo-key"}  # same as template.yaml

class H(BaseHTTPRequestHandler):
    def _send(self, code, body=b"", ctype="application/json"):
        self.send_response(code)
        for k, v in CORS.items():
            self.send_header(k, v)
        self.send_header("content-type", ctype)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._send(204)

    def _handle(self, method):
        path = self.path.split("?")[0]
        n = int(self.headers.get("content-length") or 0)
        raw = self.rfile.read(n).decode() if n else ""
        for m, pat, key in ROUTES:
            hit = re.match(pat, path)
            if m == method and hit:
                event = {"routeKey": key, "body": raw,
                         "headers": {k.lower(): v for k, v in self.headers.items()},
                         "pathParameters": {"id": hit.group(1)} if hit.groups() else {}}
                res = api.handler(event, None)
                print(f"{method} {path} -> {res['statusCode']}")
                return self._send(res["statusCode"], res["body"].encode())
        self._send(404, b'{"message":"Not Found"}')

    def do_GET(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")

    def log_message(self, *_):
        pass

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8787"))
    print(f"Fog Guardian local backend on http://localhost:{port}  (risk engine: {os.environ['RISK_ENGINE_URL'][:40]}, demo key: {os.environ['DEMO_KEY']})")
    ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
