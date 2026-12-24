// iOS AdMob Bridge for Cocos Creator 3.8.6 (GoogleMobileAds SDK)
// Production App ID (Info.plist GADApplicationIdentifier): ca-app-pub-2271052258925299~4315636529

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <TargetConditionals.h>
#import <GoogleMobileAds/GoogleMobileAds.h>
#import <UserMessagingPlatform/UserMessagingPlatform.h>
#include "cocos/bindings/jswrapper/SeApi.h"
#include "cocos/application/ApplicationManager.h"
#include <string>

#if DEBUG || TARGET_OS_SIMULATOR
static NSString *const kIosRewardedUnitId = @"ca-app-pub-3940256099942544/1712485313";
#else
static NSString *const kIosRewardedUnitId = @"ca-app-pub-2271052258925299/2302936450";
#endif

@interface AdMobBridge : NSObject <GADFullScreenContentDelegate>
+ (instancetype)shared;
+ (void)preloadAds;
+ (void)showRewardedAd:(NSString *)placement callback:(NSString *)cbName;
+ (void)showPrivacyOptions;
+ (BOOL)isPrivacyOptionsRequired;
+ (void)loadAds;
+ (void)share:(NSString *)message;
@end

@implementation AdMobBridge {
    GADRewardedAd *_rewardedAd;
    BOOL _rewardedLoading;
    NSString *_pendingRewardCb;
    BOOL _rewardEarned;
    BOOL _consentFlowStarted;
    BOOL _adsInitializationStarted;
}

+ (NSString *)launchValue:(NSString *)key {
    NSString *value = [[NSUserDefaults standardUserDefaults] stringForKey:key];
    return value ?: @"";
}

+ (instancetype)shared {
    static AdMobBridge *instance = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        instance = [[AdMobBridge alloc] init];
    });
    return instance;
}

+ (UIViewController *)rootVC {
    UIWindow *keyWindow = nil;
    for (UIWindowScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if ([scene isKindOfClass:[UIWindowScene class]] &&
            scene.activationState == UISceneActivationStateForegroundActive) {
            for (UIWindow *w in scene.windows) {
                if (w.isKeyWindow) { keyWindow = w; break; }
            }
            if (!keyWindow) keyWindow = scene.windows.firstObject;
            if (keyWindow) break;
        }
    }
    UIViewController *vc = keyWindow.rootViewController;
    while (vc.presentedViewController) {
        vc = vc.presentedViewController;
    }
    return vc;
}

+ (void)evalJsCallback:(NSString *)cbName ok:(BOOL)ok {
    if (!cbName || cbName.length == 0) return;
    NSString *js = [NSString stringWithFormat:@"globalThis['%@'] && globalThis['%@'](%@);",
                    cbName, cbName, ok ? @"true" : @"false"];
    std::string script([js UTF8String]);
    if (CC_CURRENT_ENGINE() && CC_CURRENT_ENGINE()->getScheduler()) {
        CC_CURRENT_ENGINE()->getScheduler()->performFunctionInCocosThread([script]() {
            se::ScriptEngine::getInstance()->evalString(script.c_str());
        });
    }
}

+ (void)preloadAds {
    AdMobBridge *s = [self shared];
    if (!s->_consentFlowStarted) {
        s->_consentFlowStarted = YES;
        dispatch_async(dispatch_get_main_queue(), ^{
            GADRequestConfiguration *config = GADMobileAds.sharedInstance.requestConfiguration;
            config.ageRestrictedTreatment = GADAgeRestrictedTreatmentChild;
            config.maxAdContentRating = GADMaxAdContentRatingGeneral;
            config.publisherPrivacyPersonalizationState = GADPublisherPrivacyPersonalizationStateDisabled;
            config.coarseLocationCollectionEnabled = NO;
            UMPRequestParameters *parameters = [[UMPRequestParameters alloc] init];
            parameters.tagForUnderAgeOfConsent = YES;
            [UMPConsentInformation.sharedInstance
                requestConsentInfoUpdateWithParameters:parameters
                                     completionHandler:^(NSError *requestError) {
                if (requestError) {
                    if (UMPConsentInformation.sharedInstance.canRequestAds) {
                        [self preloadAds];
                    }
                    return;
                }
                [UMPConsentForm loadAndPresentIfRequiredFromViewController:nil
                    completionHandler:^(NSError *formError) {
                        if (UMPConsentInformation.sharedInstance.canRequestAds) {
                            [self preloadAds];
                        }
                    }];
            }];
        });
        return;
    }
    if (!UMPConsentInformation.sharedInstance.canRequestAds) return;

    if (!s->_adsInitializationStarted) {
        s->_adsInitializationStarted = YES;
        [GADMobileAds.sharedInstance startWithCompletionHandler:^(GADInitializationStatus *status) {
            [self loadAds];
        }];
        return;
    }
    [self loadAds];
}

+ (void)loadAds {
    AdMobBridge *s = [self shared];
    if (!UMPConsentInformation.sharedInstance.canRequestAds) return;

    if (!s->_rewardedAd && !s->_rewardedLoading) {
        s->_rewardedLoading = YES;
        [GADRewardedAd loadWithAdUnitID:kIosRewardedUnitId
                                request:[GADRequest request]
                      completionHandler:^(GADRewardedAd *ad, NSError *error) {
            s->_rewardedLoading = NO;
            if (!error && ad) {
                ad.fullScreenContentDelegate = s;
                s->_rewardedAd = ad;
            }
        }];
    }

}

+ (void)showPrivacyOptions {
    dispatch_async(dispatch_get_main_queue(), ^{
        UIViewController *vc = [self rootVC];
        if (!vc) return;
        [UMPConsentForm presentPrivacyOptionsFormFromViewController:vc
            completionHandler:^(NSError *error) {
                AdMobBridge *s = [self shared];
                if (!UMPConsentInformation.sharedInstance.canRequestAds) {
                    s->_rewardedAd = nil;
                } else {
                    [self preloadAds];
                }
            }];
    });
}

+ (BOOL)isPrivacyOptionsRequired {
    return UMPConsentInformation.sharedInstance.privacyOptionsRequirementStatus ==
        UMPPrivacyOptionsRequirementStatusRequired;
}

+ (void)showRewardedAd:(NSString *)placement callback:(NSString *)cbName {
    dispatch_async(dispatch_get_main_queue(), ^{
        AdMobBridge *s = [self shared];
        if (!UMPConsentInformation.sharedInstance.canRequestAds || !s->_rewardedAd) {
            [self preloadAds];
            [self evalJsCallback:cbName ok:NO];
            return;
        }
        UIViewController *vc = [self rootVC];
        if (!vc) {
            [self evalJsCallback:cbName ok:NO];
            return;
        }
        GADRewardedAd *ad = s->_rewardedAd;
        s->_rewardedAd = nil;
        s->_pendingRewardCb = [cbName copy];
        s->_rewardEarned = NO;

        [ad presentFromRootViewController:vc userDidEarnRewardHandler:^{
            s->_rewardEarned = YES;
        }];
    });
}

#pragma mark - GADFullScreenContentDelegate

- (void)adDidDismissFullScreenContent:(id<GADFullScreenPresentingAd>)ad {
    if (_pendingRewardCb) {
        NSString *cb = _pendingRewardCb;
        BOOL ok = _rewardEarned;
        _pendingRewardCb = nil;
        _rewardEarned = NO;
        [AdMobBridge evalJsCallback:cb ok:ok];
    }
    [AdMobBridge preloadAds];
}

- (void)ad:(id<GADFullScreenPresentingAd>)ad didFailToPresentFullScreenContentWithError:(NSError *)error {
    if (_pendingRewardCb) {
        NSString *cb = _pendingRewardCb;
        _pendingRewardCb = nil;
        _rewardEarned = NO;
        [AdMobBridge evalJsCallback:cb ok:NO];
    }
    [AdMobBridge preloadAds];
}

+ (void)share:(NSString *)message {
    dispatch_async(dispatch_get_main_queue(), ^{
        UIViewController *vc = [self rootVC];
        if (!vc) return;
        NSURL *url = [NSURL URLWithString:@"https://apps.apple.com/app/id6829958415"];
        UIActivityViewController *sheet = [[UIActivityViewController alloc]
            initWithActivityItems:@[message, url] applicationActivities:nil];
        sheet.popoverPresentationController.sourceView = vc.view;
        sheet.popoverPresentationController.sourceRect = CGRectMake(CGRectGetMidX(vc.view.bounds), CGRectGetMidY(vc.view.bounds), 1, 1);
        [vc presentViewController:sheet animated:YES completion:nil];
    });
}
@end
