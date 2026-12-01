"""Run Error Ledger on your computer: python3 dev.py, then open http://localhost:5173
Serves the files and answers /api/config from your .env, like Vercel does."""
import http.server, json, os, socketserver

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("PORT", "5173"))

def read_env():
    env = {}
    path = os.path.join(ROOT, ".env")
    if os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    return env

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def do_GET(self):
        if self.path.split("?")[0] == "/api/config":
            env = read_env()
            body = json.dumps({"url": env.get("SUPABASE_URL", ""), "anonKey": env.get("SUPABASE_ANON_KEY", ""),
                               "ownerEmail": env.get("OWNER_EMAIL", "")}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        # Never serve secrets or the dev server itself
        if os.path.basename(self.path.split("?")[0]).startswith(".env") or self.path.startswith("/.git"):
            self.send_error(404)
            return
        super().do_GET()

    def end_headers(self):
        if self.path.endswith(".html") or self.path == "/":
            self.send_header("Content-Type", "text/html; charset=utf-8")
        super().end_headers()

socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(("127.0.0.1", PORT), Handler) as httpd:
    print(f"Error Ledger running at http://localhost:{PORT}")
    httpd.serve_forever()
