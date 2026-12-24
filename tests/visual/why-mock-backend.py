"""Loopback-only synthetic read-only facts for browser layout verification."""
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse, parse_qs
import json

FACTS = [
    {"id": "00000000-0000-4000-8000-000000000001", "question": "why is the sky blue", "answer": "Sunlight scatters through air molecules. Blue light scatters more than most visible colours.", "category": "science", "fun_fact": "Sunsets look red for the same reason.", "code": "WHY-AAA001"},
    {"id": "00000000-0000-4000-8000-000000000002", "question": "why do plants need light", "answer": "Plants use light to make their own food from water and carbon dioxide.", "category": "nature", "fun_fact": "Leaves are like tiny solar panels.", "code": "WHY-AAA002"},
    {"id": "00000000-0000-4000-8000-000000000003", "question": "why does the Moon change shape", "answer": "The Sun lights different sides of the Moon as it moves around Earth.", "category": "space", "fun_fact": "A lunar cycle is about 29.5 days.", "code": "WHY-AAA003"},
    {"id": "00000000-0000-4000-8000-000000000004", "question": "why do birds have wings", "answer": "Wings let many birds move through the air by creating lift.", "category": "animals", "fun_fact": "Some birds cannot fly.", "code": "WHY-AAA004"},
]

class FixtureHandler(BaseHTTPRequestHandler):
    def respond(self):
        url = urlparse(self.path)
        query = parse_qs(url.query)
        data = []
        if url.path == "/rest/v1/facts":
            data = FACTS
            if query.get("select") == ["id"]:
                data = [{"id": fact["id"]} for fact in data]
            elif "id" in query:
                data = [fact for fact in data if fact["id"] in query["id"][0]]
            elif self.headers.get("Range") or "offset" in query:
                data = FACTS[:1]
        body = json.dumps(data).encode()
        total = len(FACTS) if url.path == "/rest/v1/facts" else 0
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        self.send_header("Content-Range", f"0-{len(data)-1}/{total}" if data else "*/0")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    do_GET = respond
    do_HEAD = respond
    do_OPTIONS = respond

    def deny_write(self):
        self.send_response(403)
        self.end_headers()

    do_POST = deny_write
    do_PATCH = deny_write
    do_PUT = deny_write
    do_DELETE = deny_write

if __name__ == "__main__":
    HTTPServer(("127.0.0.1", 19876), FixtureHandler).serve_forever()
