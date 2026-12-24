"""Compare public ChatGPT web labels with the checked-in fixture, without executing web code."""
import concurrent.futures
import http.client
import json
from pathlib import Path
import re
import runpy
import tempfile

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / 'test/fixtures/chatgpt-catalog-labels.json'
# Only first-party static files under the public startup directory. No redirects,
# browser profile, cookies, credentials, URL parameters or remote code execution.
ASSETS = '/cdn/assets/startup-v2/optimized/assets/'
CHUNK = re.compile(re.escape(ASSETS) + r'([a-zA-Z0-9_.-]{1,128}\.js)\b')
CATALOG = re.compile(r'assets/([A-Za-z]{2,3}(?:-[A-Za-z0-9]+)?\.[0-9a-f]{10}\.json)\b')


def fetch(path):
    conn = http.client.HTTPSConnection('chatgpt.com', timeout=30)
    try:
        conn.request('GET', path)
        response = conn.getresponse()
        if response.status != 200:
            raise RuntimeError(f'Public resource unavailable (HTTP {response.status})')
        limit = 16 * 1024 * 1024
        data = response.read(limit + 1)
        if not data or len(data) > limit:
            raise RuntimeError('Empty or oversized public resource')
        return data.decode('utf-8')
    finally:
        conn.close()


def capture(tmp):
    page = fetch('/')
    build = re.search(r'data-build="([a-f0-9]{8,64})"', page)
    chunks = sorted(set(CHUNK.findall(page)))
    if not build or not 1 <= len(chunks) <= 100:
        raise RuntimeError('Cannot identify public build and startup scripts')
    js, catalogs = tmp / 'js', tmp / 'catalogs'
    js.mkdir()
    catalogs.mkdir()

    def download(name):
        data = fetch(ASSETS + name)
        folder = js if name.endswith('.js') else catalogs
        (folder / name).write_text(data, encoding='utf-8')
        return CATALOG.findall(data) if folder == js else []

    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        names = {name for group in pool.map(download, chunks) for name in group}
        if not 1 <= len(names) <= 120:
            raise RuntimeError('Cannot identify translation catalogs')
        list(pool.map(download, sorted(names)))
    out = tmp / 'captured.json'
    generate = runpy.run_path(str(ROOT / 'scripts/chatgpt-catalog-fixture.py'))['main']
    generate(catalogs, js, build[1][:8], out)
    return json.loads(out.read_text(encoding='utf-8'))


def differences(expected, actual):
    # Web build and asset hashes change even when the labels do not.
    for locale in sorted(expected['catalogs'].keys() ^ actual['catalogs'].keys()):
        yield f'Catalog coverage changed for {locale}'
    old, new = expected['messages'], actual['messages']
    for key in sorted(old.keys() | new.keys()):
        left, right = old.get(key, {}), new.get(key, {})
        for locale in sorted(left.keys() | right.keys()):
            if left.get(locale) != right.get(locale):
                yield f'{key} changed for {locale}'


def main():
    baseline = json.loads(FIXTURE.read_text(encoding='utf-8'))
    with tempfile.TemporaryDirectory() as work:
        current = capture(Path(work))
    changes = list(differences(baseline, current))
    print(f"Checked build {current['build']} against {baseline['build']}")
    if changes:
        print(*changes, sep='\n')
        raise SystemExit('Label drift detected. Review the affected controls before updating the fixture.')
    print('Catalog coverage and all monitored labels match.')


if __name__ == '__main__':
    main()
