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

import functools, http.server, os, socketserver, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8791


class Handler(http.server.SimpleHTTPRequestHandler):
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
