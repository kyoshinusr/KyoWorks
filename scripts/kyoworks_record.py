"""Record the KyoWorks ?demo=1 tour to a WebM with headless Edge (stdlib only: no ffmpeg, no websocket package).

Needs scripts/kyoworks_serve.py running.  python scripts/kyoworks_record.py [out.webm] [W,H]   (KW_STILLS=<dir>: also a JPEG every 0.5 s)
Edge's DevTools screencast sends JPEG frames of the whole page; a blank page in the same Edge then replays them on a canvas
at their own timestamps into MediaRecorder (VP9), and the WebM comes back over the same connection. Edge gets a throwaway
profile under %TEMP% and a local debugging port; the script stops the Edge it started.
"""
import base64
import json
import os
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request

EDGE = r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'


class WS:
    """A minimal WebSocket client for the DevTools protocol (text frames, client masking, fragmented reads)."""

    def __init__(self, url):
        rest = url.split('://', 1)[1]
        hostport, path = rest.split('/', 1)
        host, port = hostport.split(':')
        self.s = socket.create_connection((host, int(port)))
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall(('GET /%s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                        'Sec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n' % (path, hostport, key)).encode())
        buf = b''
        while b'\r\n\r\n' not in buf:
            buf += self.s.recv(4096)
        if b' 101 ' not in buf.split(b'\r\n', 1)[0]:
            raise RuntimeError('websocket handshake failed')
        self.buf = buf.split(b'\r\n\r\n', 1)[1]
        self.next_id = 0

    def send(self, method, params=None):
        self.next_id += 1
        data = json.dumps({'id': self.next_id, 'method': method, 'params': params or {}}).encode()
        n = len(data)
        head = bytes([0x81]) + (bytes([0x80 | n]) if n < 126 else bytes([0x80 | 126]) + struct.pack('>H', n) if n < 65536
                                else bytes([0x80 | 127]) + struct.pack('>Q', n))
        mask = os.urandom(4)
        self.s.sendall(head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))
        return self.next_id

    def _frame(self):
        """One whole frame from the buffer, or None; nothing is consumed until the frame is complete (safe with timeouts)."""
        b = self.buf
        if len(b) < 2:
            return None
        n, at = b[1] & 0x7F, 2
        if n == 126:
            if len(b) < 4:
                return None
            n, at = struct.unpack('>H', b[2:4])[0], 4
        elif n == 127:
            if len(b) < 10:
                return None
            n, at = struct.unpack('>Q', b[2:10])[0], 10
        if len(b) < at + n:
            return None
        self.buf = b[at + n:]
        return b[0] & 0x80, b[at:at + n]

    def recv(self):
        msg = b''
        while True:
            f = self._frame()
            if f is None:
                chunk = self.s.recv(1 << 20)  # may raise socket.timeout: the buffer is left intact
                if not chunk:
                    raise EOFError
                self.buf += chunk
                continue
            msg += f[1]
            if f[0]:
                return json.loads(msg)

    def call(self, method, params=None, on_event=None):
        i = self.send(method, params)
        while True:
            m = self.recv()
            if m.get('id') == i:
                if 'error' in m:
                    raise RuntimeError('%s: %s' % (method, m['error']))
                return m.get('result', {})
            if on_event:
                on_event(m)


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join('build_out', 'kyoworks_shots', 'motion.webm')
    w, h = (sys.argv[2] if len(sys.argv) > 2 else '1600,900').split(',')
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
    prof = os.path.join(tempfile.gettempdir(), 'kyoworks_edge_record')
    p = subprocess.Popen([EDGE, '--headless=new', '--remote-debugging-port=%d' % port, '--user-data-dir=' + prof, '--no-first-run',
                          '--use-angle=d3d11', '--ignore-gpu-blocklist', '--hide-scrollbars', '--window-size=%s,%s' % (w, h), 'about:blank'],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(30):
            time.sleep(0.5)
            try:
                pages = [pg for pg in json.load(urllib.request.urlopen('http://127.0.0.1:%d/json' % port, timeout=2)) if pg.get('type') == 'page']
                if pages:
                    break
            except Exception:
                pass
        ws = WS(pages[0]['webSocketDebuggerUrl'])
        frames = []

        def on_event(m):
            if m.get('method') == 'Page.screencastFrame':
                prm = m['params']
                frames.append((prm['metadata']['timestamp'], prm['data']))
                ws.send('Page.screencastFrameAck', {'sessionId': prm['sessionId']})

        ws.call('Page.enable')
        ws.call('Page.startScreencast', {'format': 'jpeg', 'quality': 82, 'maxWidth': int(w), 'maxHeight': int(h)}, on_event)
        ws.call('Page.navigate', {'url': 'http://127.0.0.1:8765/?demo=1'}, on_event)
        t0 = time.time()
        while time.time() - t0 < 60:
            title = ws.call('Runtime.evaluate', {'expression': 'document.title', 'returnByValue': True}, on_event)['result'].get('value', '')
            if title == 'DEMO DONE':
                break
            if title.startswith('DEMO ERROR'):
                print(title); return 1
            end = time.time() + 0.4
            ws.s.settimeout(0.4)
            try:
                while time.time() < end:
                    on_event(ws.recv())
            except (socket.timeout, TimeoutError):
                pass
            ws.s.settimeout(None)
        ws.call('Page.stopScreencast', None, on_event)
        if len(frames) < 10:
            print('too few frames: %d' % len(frames)); return 1
        ts0 = frames[0][0]
        print('frames %d over %.1f s' % (len(frames), frames[-1][0] - ts0))
        stills = os.environ.get('KW_STILLS')  # a folder: also save one JPEG every 0.5 s, to check the recording
        if stills:
            os.makedirs(stills, exist_ok=True); nxt = 0.0
            for t, d in frames:
                if t - ts0 >= nxt:
                    with open(os.path.join(stills, 'f%05.1f.jpg' % (t - ts0)), 'wb') as f:
                        f.write(base64.b64decode(d))
                    nxt += 0.5
        # replay the frames on a canvas into MediaRecorder, in a blank page of the same Edge
        ws.call('Page.navigate', {'url': 'about:blank'}); time.sleep(0.5)
        ws.call('Runtime.evaluate', {'expression': 'window.F = [];'})
        for i in range(0, len(frames), 20):
            chunk = [[round((t - ts0) * 1000), d] for t, d in frames[i:i + 20]]
            ws.call('Runtime.evaluate', {'expression': 'window.F.push(...%s); 0' % json.dumps(chunk)})
        js = """(async () => {
          const F = window.F, img = new Image(), c = document.createElement('canvas'); c.width = %s; c.height = %s;
          const g = c.getContext('2d'); document.body.append(c);
          const load = (d) => new Promise((r) => { img.onload = r; img.src = 'data:image/jpeg;base64,' + d; });
          await load(F[0][1]); g.drawImage(img, 0, 0, c.width, c.height);
          const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
          const rec = new MediaRecorder(c.captureStream(30), { mimeType: mime, videoBitsPerSecond: 8e6 }), parts = [];
          rec.ondataavailable = (e) => parts.push(e.data); const done = new Promise((r) => { rec.onstop = r; });
          rec.start(); const start = performance.now();
          for (const [t, d] of F) { await load(d); const wait = t - (performance.now() - start); if (wait > 0) await new Promise((r) => setTimeout(r, wait)); g.drawImage(img, 0, 0, c.width, c.height); }
          await new Promise((r) => setTimeout(r, 300)); rec.stop(); await done;
          const b = new Blob(parts, { type: 'video/webm' });
          return await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result.split(',')[1]); fr.readAsDataURL(b); });
        })()""" % (w, h)
        res = ws.call('Runtime.evaluate', {'expression': js, 'awaitPromise': True, 'returnByValue': True, 'timeout': 120000})
        data = base64.b64decode(res['result']['value'])
        os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
        with open(out, 'wb') as f:
            f.write(data)
        print('%s %d KB' % (out, len(data) // 1024))
        return 0
    finally:
        subprocess.run(['taskkill', '/PID', str(p.pid), '/T', '/F'], capture_output=True)


if __name__ == '__main__':
    sys.exit(main())
