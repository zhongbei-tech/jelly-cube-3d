#!/usr/bin/env python3
"""Upload a signed bundle to Play internal testing only, then read it back."""
import argparse
import json
import os
import pathlib
import sys
import time
import urllib.request
import urllib.error

NOTES_ROOT = pathlib.Path(__file__).resolve().parent.parent / 'release/play-store/release-notes'


def auth(sa):
    import jwt
    now = int(time.time())
    assertion = jwt.encode(
        {'iss': sa['client_email'],
         'scope': 'https://www.googleapis.com/auth/androidpublisher',
         'aud': sa['token_uri'], 'iat': now, 'exp': now + 3600},
        sa['private_key'], algorithm='RS256')
    body = ('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion='
            + assertion).encode()
    req = urllib.request.Request(sa['token_uri'], data=body,
        headers={'Content-Type': 'application/x-www-form-urlencoded'})
    return json.load(urllib.request.urlopen(req, timeout=60))['access_token']


def load_notes(version: str) -> list:
    base = NOTES_ROOT / version
    if not base.is_dir():
        raise SystemExit(
            f'Missing what-is-new notes: {base}/ with at least en-US.txt. '
            'Every release version must ship user-facing notes.')
    notes = []
    for f in sorted(base.glob('*.txt')):
        text = f.read_text().strip()[:500]
        if text:
            notes.append({'language': f.stem, 'text': text})
    if not any(n['language'] == 'en-US' for n in notes):
        raise SystemExit('en-US.txt what-is-new notes are mandatory.')
    return notes


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--package', default='tech.zhongbei.jellycube3d')
    ap.add_argument('--aab', required=True)
    ap.add_argument('--version', required=True)
    args = ap.parse_args()

    key = json.loads(os.environ['GOOGLE_PLAY_SERVICE_ACCOUNT_JSON'])
    api = ('https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'
           + args.package)
    upload = ('https://androidpublisher.googleapis.com/upload/androidpublisher/v3/'
              'applications/' + args.package)
    token = auth(key)
    headers = {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'}

    def call(method, path, data=None, ctype='application/json'):
        payload = json.dumps(data).encode() if isinstance(data, (dict, list)) else (data or b'')
        req = urllib.request.Request(api + path, data=payload, method=method,
                                     headers=dict(headers, **{'Content-Type': ctype}))
        with urllib.request.urlopen(req, timeout=300) as resp:
            raw = resp.read()
            return json.loads(raw) if raw else {}

    edit = call('POST', '/edits')['id']
    

    aab = pathlib.Path(args.aab).read_bytes()
    req = urllib.request.Request(f'{upload}/edits/{edit}/bundles?uploadType=media',
                                 data=aab, method='POST',
                                 headers=dict(headers, **{'Content-Type': 'application/octet-stream'}))
    with urllib.request.urlopen(req, timeout=600) as resp:
        bundle = json.load(resp)
    code = str(bundle['versionCode'])
    if code != os.environ['BUILD']: raise SystemExit('Wrong AAB version code')

    notes = load_notes(args.version)
    internal = {'name': f'{args.version} ({code}) internal',
                'versionCodes': [code], 'status': 'completed', 'releaseNotes': notes}
    call('PUT', f'/edits/{edit}/tracks/internal',
         {'track': 'internal', 'releases': [internal]})
    # Only this internal track was edited. Some Play accounts disallow this flag.
    try:
        call('POST', f'/edits/{edit}:commit?changesNotSentForReview=true')
    except urllib.error.HTTPError as exc:
        message = exc.read().decode('utf-8', errors='replace').lower()
        if (exc.code != 400 or 'changesnotsentforreview' not in message or
                not any(term in message for term in ('must not be set', 'cannot be set', 'not allowed'))):
            raise
        call('POST', f'/edits/{edit}:commit')

    # Read back on a fresh edit: commit failures discard the whole edit, so a
    # successful read is the real confirmation.
    check = call('POST', '/edits')['id']
    try:
        for track in ('internal',):
            tr = call('GET', f'/edits/{check}/tracks/{track}')
            codes = [c for r in tr.get('releases', [])
                     for c in r.get('versionCodes', [])]
            if code not in codes:
                raise SystemExit(f'committed bundle missing from {track} track')
    finally:
        call('DELETE', f'/edits/{check}')
    print(f'Play upload verified on internal for versionCode {code}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
