"""Verify URL reachability for all visible entries using only the Python standard library."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
from pathlib import Path
import re
import ssl
import subprocess
import sys
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data'
UA = 'Mozilla/5.0 (compatible; iclablist-link-checker/1.0)'


def extract_title(raw_bytes):
    for enc in ('utf-8', 'cp932', 'euc-jp', 'iso-2022-jp'):
        try:
            text = raw_bytes.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        text = raw_bytes.decode('utf-8', errors='ignore')
    m = re.search(r'<title[^>]*>(.*?)</title>', text, re.I | re.S)
    if not m:
        return ''
    return re.sub(r'\s+', ' ', m.group(1)).strip()[:120]


def make_ssl_context():
    for cafile in (
        '/etc/ssl/certs/ca-certificates.crt',
        '/etc/pki/tls/certs/ca-bundle.crt',
        '/etc/ssl/cert.pem',
    ):
        if Path(cafile).is_file():
            return ssl.create_default_context(cafile=cafile)
    return ssl.create_default_context()


def check_one(row, timeout=15):
    url = row['url']
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'text/html,*/*'})
    ctx = make_ssl_context()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            status = getattr(resp, 'status', 200)
            final_url = resp.geturl()
            body = resp.read(65536)
            return {
                'id': row['id'],
                'url': url,
                'ok': 200 <= status < 400,
                'status': status,
                'final_url': final_url,
                'title': extract_title(body),
                'error': None,
            }
    except urllib.error.HTTPError as exc:
        return {
            'id': row['id'],
            'url': url,
            'ok': False,
            'status': exc.code,
            'final_url': exc.geturl(),
            'title': '',
            'error': f'HTTP {exc.code}',
        }
    except Exception as exc:
        # Fallback to system curl when Python's bundled OpenSSL rejects newer TLS servers.
        if 'TLSV1_ALERT_PROTOCOL_VERSION' in str(exc):
            try:
                proc = subprocess.run(
                    ['curl', '-sSL', '--max-time', str(timeout), '-A', UA,
                     '-w', '\n__META__%{http_code}\t%{url_effective}', url],
                    capture_output=True,
                )
                if proc.returncode == 0 and b'\n__META__' in proc.stdout:
                    body, meta = proc.stdout.rsplit(b'\n__META__', 1)
                    code_s, final_url = meta.decode('utf-8', 'ignore').split('\t', 1)
                    status = int(code_s)
                    return {
                        'id': row['id'],
                        'url': url,
                        'ok': 200 <= status < 400,
                        'status': status,
                        'final_url': final_url.strip(),
                        'title': extract_title(body[:65536]),
                        'error': None,
                    }
            except Exception:
                pass
        # Retry once with relaxed SSL check only to distinguish cert-chain issues from dead hosts.
        if 'CERTIFICATE_VERIFY_FAILED' in str(exc) or 'SSL' in str(exc):
            try:
                relaxed = ssl._create_unverified_context()
                with urllib.request.urlopen(req, timeout=timeout, context=relaxed) as resp:
                    status = getattr(resp, 'status', 200)
                    body = resp.read(65536)
                    return {
                        'id': row['id'],
                        'url': url,
                        'ok': 200 <= status < 400,
                        'status': status,
                        'final_url': resp.geturl(),
                        'title': extract_title(body),
                        'error': 'SSL_VERIFY_WARN',
                    }
            except Exception as exc2:
                exc = exc2
        return {
            'id': row['id'],
            'url': url,
            'ok': False,
            'status': 0,
            'final_url': url,
            'title': '',
            'error': str(exc)[:160],
        }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--workers', type=int, default=16)
    parser.add_argument('--timeout', type=int, default=15)
    parser.add_argument('--json-out', type=Path, default=None)
    args = parser.parse_args()

    entries = json.loads((DATA / 'entries.json').read_text(encoding='utf-8'))
    visible = [e for e in entries if e['visible']]

    results = []
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = [pool.submit(check_one, row, args.timeout) for row in visible]
        for fut in as_completed(futs):
            results.append(fut.result())

    results.sort(key=lambda r: r['id'])
    ok_count = sum(1 for r in results if r['ok'])
    fail = [r for r in results if not r['ok']]
    ssl_warn = [r for r in results if r['error'] == 'SSL_VERIFY_WARN']

    print(f'Checked {len(results)} visible URLs: {ok_count} OK ({len(ssl_warn)} SSL warn), {len(fail)} FAILED')
    for r in fail:
        print(f'  FAIL {r["id"]}: {r["status"]} {r["error"]} -> {r["url"]}')

    if args.json_out:
        args.json_out.write_text(
            json.dumps(results, ensure_ascii=False, indent=2) + '\n',
            encoding='utf-8',
        )

    sys.exit(1 if fail else 0)


if __name__ == '__main__':
    main()
