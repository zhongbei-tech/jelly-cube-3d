#import <UIKit/UIKit.h>
#import <FirebaseCore/FirebaseCore.h>
#import <FirebaseAnalytics/FirebaseAnalytics.h>
#import <FirebaseCrashlytics/FirebaseCrashlytics.h>

static const BOOL LegacyAnalytics = NO;
static NSString *const Usage = @"northend.usage.v1";
static NSString *const Crashes = @"northend.crashes.v1";

@interface NEGameData : NSObject
@end

@implementation NEGameData
+ (void)apply {
    NSUserDefaults *prefs = NSUserDefaults.standardUserDefaults;
    BOOL usage = [prefs boolForKey:Usage], crashes = [prefs boolForKey:Crashes];
    if (!FIRApp.defaultApp) {
        if (!usage && !crashes && !LegacyAnalytics) return;
        [FIRApp configure];
    }
    if (!LegacyAnalytics) [FIRAnalytics setAnalyticsCollectionEnabled:usage];
    FIRCrashlytics *sdk = [FIRCrashlytics crashlytics];
    if (!crashes) [sdk deleteUnsentReports];
    [sdk setCrashlyticsCollectionEnabled:crashes];
}
+ (BOOL)start {
    dispatch_async(dispatch_get_main_queue(), ^{ [self apply]; });
    return YES;
}
+ (void)event:(NSString *)name json:(NSString *)json {
    if (LegacyAnalytics || name.length > 40 || ![NSUserDefaults.standardUserDefaults boolForKey:Usage]) return;
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!FIRApp.defaultApp || ![NSUserDefaults.standardUserDefaults boolForKey:Usage]) return;
        NSDictionary *data = [NSJSONSerialization JSONObjectWithData:[json dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
        if (![data isKindOfClass:NSDictionary.class]) return;
        NSMutableDictionary *safe = NSMutableDictionary.dictionary;
        for (NSString *key in @[@"level", @"level_id", @"stage", @"success", @"score", @"moves", @"duration", @"stars", @"attempt"])
            if ([data[key] isKindOfClass:NSNumber.class]) safe[key] = data[key];
        [FIRAnalytics logEventWithName:name parameters:safe];
    });
}
+ (void)show:(NSString *)policy {
    UIViewController *root = nil;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (![scene isKindOfClass:UIWindowScene.class] || scene.activationState != UISceneActivationStateForegroundActive) continue;
        for (UIWindow *window in ((UIWindowScene *)scene).windows) if (window.isKeyWindow) root = window.rootViewController;
    }
    if (!root || root.presentedViewController) return;
    BOOL zh = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
    NSString *message = zh ? @"Google Firebase 可收集使用事件和设备信息以改进游戏，或收集崩溃堆栈和设备信息以修复故障。均可选，可随时关闭。未成年人请由监护人选择。" :
        @"Firebase can collect usage events and device data to improve play, or crash logs and device data to fix errors. Both are optional. Parents should choose for minors.";
    if (LegacyAnalytics) message = zh ? @"允许 Firebase 收集崩溃堆栈和设备信息以修复故障，可随时关闭。" :
        @"Allow Firebase to collect crash logs and device data to fix errors. Optional. Change here anytime.";
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:zh ? @"数据选项" : @"Data choices" message:message preferredStyle:UIAlertControllerStyleAlert];
    NSUserDefaults *prefs = NSUserDefaults.standardUserDefaults;
    for (NSString *key in LegacyAnalytics ? @[Crashes] : @[Usage, Crashes]) {
        BOOL enabled = [prefs boolForKey:key];
        NSString *label = [key isEqual:Usage] ? (zh ? @"使用统计" : @"usage analytics") : (zh ? @"崩溃报告" : @"crash reports");
        NSString *verb = enabled ? (zh ? @"关闭" : @"Disable ") : (zh ? @"允许" : @"Allow ");
        [alert addAction:[UIAlertAction actionWithTitle:[verb stringByAppendingString:label] style:UIAlertActionStyleDefault handler:^(UIAlertAction *action){
            [prefs setBool:!enabled forKey:key];
            [self apply];
        }]];
    }
    if ([policy hasPrefix:@"https://"]) {
        [alert addAction:[UIAlertAction actionWithTitle:zh ? @"隐私政策" : @"Privacy policy" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action){
            [UIApplication.sharedApplication openURL:[NSURL URLWithString:policy] options:@{} completionHandler:nil];
        }]];
    }
    [alert addAction:[UIAlertAction actionWithTitle:zh ? @"返回" : @"Back" style:UIAlertActionStyleCancel handler:nil]];
    [root presentViewController:alert animated:YES completion:nil];
}
+ (BOOL)manage:(NSString *)policy {
    dispatch_async(dispatch_get_main_queue(), ^{ [self show:policy]; });
    return YES;
}
@end
