import os, sys, zipfile, plistlib, subprocess, json, pathlib, re
from pathlib import Path
root=Path(__file__).resolve().parents[1]
def check(value, why):
    if not value: raise SystemExit(why)
pkg='tech.zhongbei.jellycube3d'
v=json.loads((root/'release/version.json').read_text())
ipa,aab=Path(sys.argv[1]),Path(sys.argv[2])
with zipfile.ZipFile(ipa) as z:
    name=next(k for k in z.namelist() if re.fullmatch('Payload/[^/]+[.]app/Info.plist',k))
    directory=name[:-len('Info.plist')]
    info=plistlib.loads(z.read(name))
    check(info['CFBundleIdentifier']==pkg and info['CFBundleVersion']==str(v['build']) and info['CFBundleShortVersionString']==v['version'],'Wrong iOS identity')
    check(directory+'_CodeSignature/CodeResources' in z.namelist(),'Missing signature')
    check(directory+'PrivacyInfo.xcprivacy' in z.namelist(),'Missing privacy manifest')
    for f in z.namelist():
        if f.endswith('PrivacyInfo.xcprivacy'): plistlib.loads(z.read(f))
    ids=json.loads((root/'firebase/admob.local.json').read_text())
    check(info['GADApplicationIdentifier']==ids['ios']['app'],'Wrong iOS ad configuration')
    if not pkg.endswith('claybloom'):
        check(info.get('FirebaseCrashlyticsCollectionEnabled') is False and info.get('FIREBASE_ANALYTICS_COLLECTION_ENABLED') is False,'Missing consent defaults')
        check(plistlib.loads(z.read(directory+'GoogleService-Info.plist'))['BUNDLE_ID']==pkg,'Wrong iOS Firebase client')
with zipfile.ZipFile(aab) as z:
    check(any(k.startswith('META-INF/') and k.endswith(('.RSA','.DSA','.EC')) for k in z.namelist()),'Unsigned Android bundle')
    manifest=z.read('base/manifest/AndroidManifest.xml')
    check(pkg.encode() in manifest and v['version'].encode() in manifest,'Wrong Android identity')
    if not pkg.endswith('claybloom'):
        check(b'firebase_analytics_collection_enabled' in manifest and b'firebase_crashlytics_collection_enabled' in manifest,'Missing Android privacy defaults')
    check(not any(k.endswith(('.p8','.p12','.jks','.keystore','admob.local.json','google-services.json')) for k in z.namelist()),'Unexpected credential files')
subprocess.run(['jarsigner','-verify',aab],check=True,stdout=subprocess.DEVNULL)
print('Checked store packages and privacy configuration.')
