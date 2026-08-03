#!/usr/bin/env python3
"""Dev server for the storefront study.

    python3 tools/serve.py [port]        # default 8791

`python3 -m http.server` sends no cache headers at all, so Chrome falls back to
heuristic freshness and will happily keep serving an app.js you edited a minute
ago — from memory cache, through a hard reload, and into a brand new tab. This
sends `Cache-Control: no-store` on everything, which is what you want while
editing and costs nothing on a localhost static build.

Product images are the one exception: there are 6,640 of them and they never
change once fetched, so they keep a long cache lifetime and the PLPs stay quick.
"""

import functools, http.server, importlib.util, json, os, socketserver, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8791


def load_intent():
    """intent-proxy.py has a hyphen in its name and so cannot be imported the
    normal way. Loading it is allowed to fail — no engine reachable at all —
    because the concierge treats a dead /api/intent as a signal to ask the
    shopper a question, not as an error worth showing them."""
    path = os.path.join(ROOT, 'tools', 'intent-proxy.py')
    try:
        spec = importlib.util.spec_from_file_location('intent_proxy', path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        # Which engine will serve requests: `api` when ANTHROPIC_API_KEY is set,
        # `cli` when the machine has a Claude subscription logged in, `none`
        # when neither. Printed once at startup so a slow first turn is not a
        # mystery — and never shown to a shopper.
        print(f'  intent → {mod.describe_engine()}')
        return mod
    except Exception as e:
        print(f'  intent proxy unavailable ({type(e).__name__}) — the concierge '
              f'will ask rather than guess')
        return None


INTENT = load_intent()


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_POST(self):
        if self.path.rstrip('/') != '/api/intent':
            self.send_error(404)
            return
        length = int(self.headers.get('Content-Length', 0) or 0)
        body = self.rfile.read(length).decode('utf-8') if length else '{}'
        if INTENT is None:
            status, payload = 503, {'error': 'intent proxy not loaded',
                                    'fallback': True}
        else:
            status, payload = INTENT.handle_request(body)
        out = json.dumps(payload).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def end_headers(self):
        if self.path.startswith('/data/images/'):
            self.send_header('Cache-Control', 'public, max-age=86400')
        else:
            self.send_header('Cache-Control', 'no-store, must-revalidate')
            self.send_header('Pragma', 'no-cache')
        super().end_headers()

    def log_message(self, fmt, *args):        # one line per request is enough
        if '404' in (args[1] if len(args) > 1 else ''):
            super().log_message(fmt, *args)


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == '__main__':
    os.chdir(ROOT)
    with Server(('', PORT), functools.partial(Handler, directory=ROOT)) as httpd:
        print(f'nicobar-clone → http://localhost:{PORT}  (ctrl-c to stop)')
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print('\nstopped')
