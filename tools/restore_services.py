"""Materialize only the game-specific client configuration on an ephemeral runner."""
from pathlib import Path
import base64, json, os, plistlib, re
root = Path(__file__).resolve().parents[1]
package = 'tech.zhongbei.jellycube3d'
valley = package.endswith('.tungtungtung')
directory = root/'firebase'
os.umask(0o077)
def restore(key, file):
    data = base64.b64decode(os.environ[key], validate=True)
    if not data or b'private_key' in data:
        raise SystemExit('Invalid client configuration')
    file.parent.mkdir(parents=True, exist_ok=True)
    with file.open('xb') as stream:
        stream.write(data)
    return data

def mask(value):
    if isinstance(value, str) and len(value) >= 6 and '\n' not in value:
        print('::add-mask::'+value, flush=True)
    elif isinstance(value, list):
        for item in value: mask(item)
    elif isinstance(value, dict):
        for item in value.values(): mask(item)

if package != 'tech.zhongbei.claybloom':
    android = root/'native/android' if valley else directory
    ios = root/'native/ios' if valley else directory
    identity = json.loads(restore('GAME_FIREBASE_PROJECT_B64',directory/'telemetry.local.json'))
    droid = json.loads(restore('GAME_FIREBASE_ANDROID_B64',android/'google-services.json'))
    apple = plistlib.loads(restore('GAME_FIREBASE_IOS_B64',ios/'GoogleService-Info.plist'))
    for data in (identity, droid, apple): mask(data)
    if not (identity['project']==droid['project_info']['project_id']==apple['PROJECT_ID'] and
            apple['BUNDLE_ID']==package and any(c['client_info']['android_client_info']['package_name']==package for c in droid['client'])):
        raise SystemExit('Mismatched Firebase applications')
ads = json.loads(restore('GAME_ADMOB_B64',directory/'admob.local.json'))
mask(ads)
for platform in ('android','ios'):
    app = ads[platform]['app']
    unit = ads[platform]['reward']
    if not (re.fullmatch(r'ca-app-pub-\d{16}~\d{10}',app) and re.fullmatch(r'ca-app-pub-\d{16}/\d{10}',unit)
            and app.split('~')[0]==unit.split('/')[0] and '3940256099942544' not in app):
        raise SystemExit('Invalid production ad settings')
    if valley:
        with open(os.environ['GITHUB_ENV'],'a') as env:
            print('ADMOB_'+platform.upper()+'_APP='+app,file=env)
            print('ADMOB_'+platform.upper()+'_REWARDED='+unit,file=env)
for rel in ['tools/build_android.sh', 'tools/build_ios.sh', 'native/android/AdMobBridge.java', 'native/ios/AdMobBridge.mm', 'native/android/AndroidManifest.admob.snippet.xml', 'native/ios/Info.plist.admob.snippet.xml']:
    file = root/rel
    text = file.read_text()
    for platform in ('android','ios'):
        for key in ('app','reward'):
            text = text.replace('__NE_'+platform.upper()+'_'+key.upper()+'__',ads[platform][key])
    file.write_text(text)
