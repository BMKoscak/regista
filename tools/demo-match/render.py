#!/usr/bin/env python3
"""Render Regista's generated demo match.

  python3 tools/demo-match/render.py              # full render into public/demo/
  python3 tools/demo-match/render.py --preview 3 12.5 40   # PNG stills into tools/demo-match/out/

Needs Node (for the Vite dev server), Python Playwright, Chrome or Chromium, and ffmpeg with libx264.
Set CHROME=/path/to/chrome to choose the browser binary.
"""
import argparse
import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent / 'out'
PORT = 5199


def wait_for_server(url, timeout=40):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            urllib.request.urlopen(url, timeout=2)
            return
        except Exception:
            time.sleep(0.4)
    raise RuntimeError('Vite dev server did not start')


def main():
    from playwright.sync_api import sync_playwright

    ap = argparse.ArgumentParser()
    ap.add_argument('--preview', nargs='*', type=float)
    ap.add_argument('--wide', action='store_true', help='film from one fixed tripod instead of the broadcast camera')
    args = ap.parse_args()

    OUT.mkdir(exist_ok=True)
    vite = subprocess.Popen(['npx', 'vite', '--port', str(PORT), '--strictPort', '--bypass-lock'], cwd=ROOT,
                            stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, start_new_session=True)
    try:
        base = f'http://localhost:{PORT}/tools/demo-match/index.html'
        extra = '&wide=1' if args.wide else ''
        wait_for_server(base)
        chrome = os.environ.get('CHROME') or shutil.which('google-chrome') or shutil.which('chromium')
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=chrome) if chrome else p.chromium.launch()
            size = {'width': 1920, 'height': 1080} if args.wide else {'width': 1280, 'height': 720}
            page = browser.new_page(viewport=size, accept_downloads=True)
            page.on('console', lambda m: print('  [page]', m.text) if m.type in ('error', 'warning') else None)
            if args.preview is not None:
                for t in args.preview or [3]:
                    page.goto(f'{base}?t={t}{extra}')
                    page.wait_for_function('window.__done === true', timeout=60000)
                    name = f"{'wide-' if args.wide else ''}frame-{t:06.2f}.png"
                    page.locator('canvas').screenshot(path=str(OUT / name))
                    print('wrote', OUT / name)
                return

            files = {}
            page.on('download', lambda d: files.__setitem__(d.suggested_filename, d))
            page.goto(f'{base}?render=1{extra}')
            last = ''
            while True:
                st = page.evaluate('window.__status || ""')
                if st != last:
                    print(' ', st)
                    last = st
                if st.startswith('error'):
                    sys.exit(1)
                if page.evaluate('window.__done === true') and len(files) >= 4:
                    break
                time.sleep(1)
            for name, d in files.items():
                d.save_as(str(OUT / name))
            browser.close()
    finally:
        # Stop npx and the Vite process it started.
        try:
            os.killpg(vite.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass

    demo = ROOT / 'public' / 'demo'
    demo.mkdir(parents=True, exist_ok=True)
    if args.wide:
        # The tripod version: no poster, and the ground truth stays in out/ for checking the AI camera.
        subprocess.run([
            'ffmpeg', '-y', '-loglevel', 'error', '-i', str(OUT / 'demo-wide-video.mp4'), '-i', str(OUT / 'demo-wide-audio.wav'),
            '-c:v', 'libx264', '-preset', 'slow', '-crf', '30', '-tune', 'animation', '-pix_fmt', 'yuv420p', '-g', '25',
            '-c:a', 'aac', '-b:a', '96k', '-shortest', '-movflags', '+faststart', str(demo / 'demo-wide.mp4'),
        ], check=True)
        shutil.copy(OUT / 'demo-wide.json', demo / 'demo-wide.json')
        size = (demo / 'demo-wide.mp4').stat().st_size / 1e6
        print(f'wrote public/demo/demo-wide.mp4 ({size:.1f} MB), demo-wide.json')
        return
    subprocess.run([
        'ffmpeg', '-y', '-loglevel', 'error', '-i', str(OUT / 'demo-video.mp4'), '-i', str(OUT / 'demo-audio.wav'),
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '30', '-tune', 'animation', '-pix_fmt', 'yuv420p', '-g', '25',
        '-c:a', 'aac', '-b:a', '96k', '-shortest', '-movflags', '+faststart', str(demo / 'demo-match.mp4'),
    ], check=True)
    subprocess.run([
        'ffmpeg', '-y', '-loglevel', 'error', '-ss', '30', '-i', str(demo / 'demo-match.mp4'), '-frames:v', '1',
        '-q:v', '3', str(demo / 'demo-poster.jpg'),
    ], check=True)
    shutil.copy(OUT / 'demo-match.json', demo / 'demo-match.json')
    size = (demo / 'demo-match.mp4').stat().st_size / 1e6
    print(f'wrote public/demo/demo-match.mp4 ({size:.1f} MB), demo-match.json, demo-poster.jpg')


if __name__ == '__main__':
    main()
