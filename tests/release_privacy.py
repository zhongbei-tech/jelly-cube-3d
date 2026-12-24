"""Check the production templates that Creator copies into both native builds."""
from pathlib import Path
import plistlib
root=Path(__file__).resolve().parents[1]
def read(name):
    return (root/name).read_text()
ios=read('native/ios/AdMobBridge.mm')
android=read('native/android/AdMobBridge.java')
hud=read('assets/scripts/ui/JellyHUD.ts')
controller=read('assets/scripts/ui/JellyGameController.ts')
for stale in ('requestTrackingAuthorization','NSUserTrackingUsageDescription','InterstitialAd','BannerView','FirebaseAnalytics'):
    assert stale not in ios+android+read('native/ios/Info.plist.admob.snippet.xml')+read('tools/build_ios.sh')+read('tools/build_android.sh'),stale
for flag in ('GADAgeRestrictedTreatmentChild','GADMaxAdContentRatingGeneral','GADPublisherPrivacyPersonalizationStateDisabled','tagForUnderAgeOfConsent = YES'):
    assert flag in ios
for flag in ('TAG_FOR_CHILD_DIRECTED_TREATMENT_TRUE','MAX_AD_CONTENT_RATING_G','setTagForUnderAgeOfConsent(true)','"npa", "1"'):
    assert flag in android
assert 'ratedRewardClaimed' not in controller and '+100 Hints' not in hud+controller
assert 'Report an Ad' in hud and 'Post My Best' in hud
assert controller.count('submitGlobalScore(')==1
assert 'submitGlobalScore(' in controller.split('async postPersonalBest(')[1].split('\n    }')[0]
manifest=plistlib.loads((root/'tools/ios/PrivacyInfo.xcprivacy').read_bytes())
assert manifest['NSPrivacyTracking'] is False
assert all(not row['NSPrivacyCollectedDataTypeTracking'] for row in manifest['NSPrivacyCollectedDataTypes'])
print('Native advertising, sharing and score submission checks passed.')
