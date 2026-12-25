#!/usr/bin/env python3
"""Launch NoorCast locally on any OS.

Why: browsers block getUserMedia / Web Bluetooth on file:// URLs. This serves
the folder over http://localhost so camera, mic and micro:bit BLE work.

Usage: double-click, or `python start.py` (or `python3 start.py`).
"""
import http.server
import os
import socket
import sys
import threading
import urllib.request
import webbrowser

PREFERRED_PORT = 8765


class Handler(http.server.SimpleHTTPRequestHandler):
    # Some Windows registries map .js to text/plain, which browsers refuse for
    # the service worker (offline mode). Pin the types the app needs.
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".css": "text/css",
        ".html": "text/html",
        ".json": "application/json",
        ".svg": "image/svg+xml",
        ".woff2": "font/woff2",
    }

    def end_headers(self):
        # Without this Chrome reuses old files after an update, even on F5.
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def already_running(port: int) -> bool:
    """True if NoorCast is already served on this port."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/manifest.json", timeout=1) as r:
            return b"NoorCast" in r.read(2000)
    except (OSError, ValueError):
        return False


def pick_port(start: int) -> int:
    """Return the first free port >= start (falls back to OS-assigned)."""
    for p in range(start, start + 50):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(("127.0.0.1", p)) != 0:
                return p
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main() -> None:
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    # Same address every time: the browser stores the session per address, so a
    # second server on another port would look like an empty NoorCast.
    if already_running(PREFERRED_PORT):
        url = f"http://localhost:{PREFERRED_PORT}/index.html"
        print(f"NoorCast is already running at {url}")
        webbrowser.open(url)
        return
    port = pick_port(PREFERRED_PORT)
    url = f"http://localhost:{port}/index.html"

    # Threading: Chrome keeps spare connections open, which can block a
    # single-threaded server. 127.0.0.1: not reachable from the network.
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler) as httpd:
        print(f"NoorCast serving at {url}")
        print("Press Ctrl+C to stop.")
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nStopped.")
            sys.exit(0)


if __name__ == "__main__":
    main()
