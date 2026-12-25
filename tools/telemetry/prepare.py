"""Vendor-local opt-in telemetry setup. No Firebase identifiers or keys in source."""
import json, plistlib, re, shutil, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PACKAGE = 'tech.zhongbei.jellycube3d'
VALLEY = PACKAGE == 'tech.zhongbei.tungtungtung'
platform, proj = sys.argv[1], Path(sys.argv[2]).resolve()
folder = ROOT/'native'/platform if VALLEY else ROOT/'firebase'
android = folder/'google-services.json'
apple = folder/'GoogleService-Info.plist'
enabled = (android if platform == 'android' else apple).is_file()
if enabled:
    if platform == 'android':
        config = json.loads(android.read_text())
        if not any(c['client_info']['android_client_info']['package_name'] == PACKAGE for c in config['client']):
            raise SystemExit('Wrong Firebase package')
        project = config['project_info']['project_id']
    else:
        config = plistlib.loads(apple.read_bytes())
        if config['BUNDLE_ID'] != PACKAGE:
            raise SystemExit('Wrong Firebase bundle')
        project = config['PROJECT_ID']
    identity = ROOT/'firebase/telemetry.local.json'
    if not identity.is_file() or project != json.loads(identity.read_text())['project']:
        raise SystemExit('Firebase project mismatch')
elif VALLEY:
    raise SystemExit('Cozy Valley requires its own local configuration')
print('Firebase opt-in support:', 'configured' if enabled else 'inactive (no local config)')

def section(path, addition, anchor=None, xml=False):
    start, end = ('<!-- NE data -->', '<!-- /NE data -->') if xml else ('// NE data', '// /NE data')
    if path.suffix == '.pro': start, end = '# NE data', '# /NE data'
    src = re.sub(re.escape(start)+'.*?'+re.escape(end)+'\\n?', '', path.read_text(), flags=re.S)
    if addition:
        block = start+'\n'+addition.strip()+'\n'+end+'\n'
        if anchor:
            if anchor not in src: raise SystemExit('Missing build anchor: '+anchor)
            src = src.replace(anchor, block+anchor, 1)
        else: src=src.rstrip()+'\n'+block
    path.write_text(src)

if platform == 'android':
    app = ROOT/'native/engine/android/app'
    gradle = app/'build.gradle'
    manifest = Path(sys.argv[3])
    service = app/'google-services.json'
    code = app/'src/com/northend/privacy/GameData.java'
    if enabled:
        code.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(HERE/'GameData.java', code)
        shutil.copyfile(android, service)
    elif code.is_file() and 'package com.northend.privacy;' in code.read_text():
        code.unlink()
    # Do not let cached, generated files activate collection on builds without the local config.
    build = proj/'build.gradle'
    classpath = "classpath 'com.google.firebase:firebase-crashlytics-gradle:3.0.8'"
    deps = "apply plugin: 'com.google.firebase.crashlytics'\n"
    if not VALLEY:
        classpath += "\n        classpath 'com.google.gms:google-services:4.4.3'"
        deps = "apply plugin: 'com.google.gms.google-services'\n" + deps
    deps += """dependencies {
    implementation platform('com.google.firebase:firebase-bom:35.3.0')
    implementation 'com.google.firebase:firebase-analytics'
    implementation 'com.google.firebase:firebase-crashlytics-ndk'
}
android.buildTypes.release.firebaseCrashlytics {
    nativeSymbolUploadEnabled true
}
"""
    section(build,classpath if enabled else '',"classpath 'com.android.tools.build:gradle:")
    section(gradle,deps if enabled else '')
    section(app/'proguard-rules.pro','-keep class com.northend.privacy.GameData { *; }' if enabled else '')
    meta = ['firebase_crashlytics_collection_enabled','google_analytics_adid_collection_enabled',
            'google_analytics_default_allow_ad_personalization_signals','google_analytics_default_allow_ad_user_data',
            'google_analytics_default_allow_ad_storage']
    if not VALLEY:
        meta += ['firebase_analytics_collection_enabled','google_analytics_automatic_screen_reporting_enabled']
    xml = '\n'.join(f'<meta-data android:name="{x}" android:value="false"/>' for x in meta)
    if not VALLEY:
        xml += '\n<provider android:name="com.google.firebase.provider.FirebaseInitProvider" android:authorities="${applicationId}.firebaseinitprovider" tools:node="remove"/>'
    section(manifest,xml if enabled else '', '</application>',True)
elif platform == 'ios':
    podfile = proj/'Podfile'
    src=re.sub(r'(?ms)^ *# NE data\n.*?^ *# /NE data\n','',podfile.read_text())
    if enabled:
        deps="  # NE data\n  use_modular_headers!\n  pod 'FirebaseCrashlytics', '12.19.0'\n"
        if 'use_modular_headers!' in src: deps=deps.replace('  use_modular_headers!\n','')
        if not VALLEY: deps+="  pod 'FirebaseAnalytics/Core', '12.19.0'\n"
        deps+='  # /NE data\n'
        src,n=re.subn(r"(?m)^ *pod 'Google-Mobile-Ads-SDK'.*$",lambda m:m[0]+'\n'+deps.rstrip(),src,count=1)
        if n!=1: raise SystemExit('AdMob Podfile target missing')
    podfile.write_text(src)
    # A local resource copy goes into the generated project only.
    local = proj/'GoogleService-Info.plist'
    if enabled: shutil.copyfile(apple,local)
    elif local.exists(): local.unlink()
    for file in [ROOT/'native/engine/ios/Info.plist', *proj.glob('CMakeFiles/*-mobile.dir/Info.plist')]:
        if not file.exists(): continue
        obj=plistlib.loads(file.read_bytes())
        for key in ('FIREBASE_ANALYTICS_COLLECTION_ENABLED','FirebaseCrashlyticsCollectionEnabled',
                    'FirebaseAutomaticScreenReportingEnabled','GOOGLE_ANALYTICS_IDFV_COLLECTION_ENABLED',
                    'GOOGLE_ANALYTICS_DEFAULT_ALLOW_AD_PERSONALIZATION_SIGNALS','GOOGLE_ANALYTICS_DEFAULT_ALLOW_AD_USER_DATA',
                    'GOOGLE_ANALYTICS_DEFAULT_ALLOW_AD_STORAGE'):
            obj[key]=False
        file.write_bytes(plistlib.dumps(obj,sort_keys=False))
else:
    raise SystemExit('Unknown platform')
