package com.jellycube3d.bridge;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

import androidx.annotation.NonNull;

import com.cocos.lib.CocosHelper;
import com.cocos.lib.CocosJavascriptJavaBridge;
import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.RequestConfiguration;
import com.google.ads.mediation.admob.AdMobAdapter;

import com.google.android.gms.ads.rewarded.RewardedAd;
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.UserMessagingPlatform;
public class AdMobBridge {
    // Production App ID (AndroidManifest.xml APPLICATION_ID): ca-app-pub-2271052258925299~2443463295
    private static final String REWARDED_UNIT_ID = "ca-app-pub-2271052258925299/9079650680";
    private static Activity sActivity;
    private static RewardedAd sRewardedAd;
    private static boolean sRewardedLoading = false;
    private static ConsentInformation sConsentInformation;
    private static boolean sCanRequestAds = false;
    private static boolean sAdsInitializationStarted = false;

    public static void init(Activity activity) {
        sActivity = activity;
        MobileAds.setRequestConfiguration(MobileAds.getRequestConfiguration().toBuilder()
                .setTagForChildDirectedTreatment(RequestConfiguration.TAG_FOR_CHILD_DIRECTED_TREATMENT_TRUE)
                .setMaxAdContentRating(RequestConfiguration.MAX_AD_CONTENT_RATING_G)
                .build());
        sConsentInformation = UserMessagingPlatform.getConsentInformation(activity);
        ConsentRequestParameters params = new ConsentRequestParameters.Builder().setTagForUnderAgeOfConsent(true).build();
        // UMP requires a fresh consent-information update at every launch.
        sConsentInformation.requestConsentInfoUpdate(
            activity,
            params,
            () -> UserMessagingPlatform.loadAndShowConsentFormIfRequired(
                activity,
                formError -> {
                    sCanRequestAds = sConsentInformation.canRequestAds();
                    initializeAdsIfAllowed();
                }
            ),
            requestError -> {
                // An update can fail offline. UMP retains any valid prior choice.
                sCanRequestAds = sConsentInformation.canRequestAds();
                initializeAdsIfAllowed();
            }
        );
    }

    private static void initializeAdsIfAllowed() {
        if (sActivity == null || !sCanRequestAds) return;
        if (sAdsInitializationStarted) {
            preloadAds();
            return;
        }
        sAdsInitializationStarted = true;
        MobileAds.initialize(sActivity, initializationStatus -> preloadAds());
    }

    public static void showPrivacyOptions() {
        if (sActivity == null || sConsentInformation == null) return;
        sActivity.runOnUiThread(() -> UserMessagingPlatform.showPrivacyOptionsForm(
            sActivity,
            formError -> {
                sCanRequestAds = sConsentInformation.canRequestAds();
                if (!sCanRequestAds) {
                    sRewardedAd = null;
                }
                if (sCanRequestAds) preloadAds();
            }
        ));
    }

    public static boolean isPrivacyOptionsRequired() {
        return sConsentInformation != null
            && sConsentInformation.getPrivacyOptionsRequirementStatus()
                == ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED;
    }

    public static void preloadAds() {
        if (sActivity == null || !sCanRequestAds) return;
        sActivity.runOnUiThread(() -> {
            Bundle extras = new Bundle();
            extras.putString("npa", "1");
            AdRequest req = new AdRequest.Builder().addNetworkExtrasBundle(AdMobAdapter.class, extras).build();
            boolean debug = (sActivity.getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            String unit = debug ? "ca-app-pub-3940256099942544/5224354917" : REWARDED_UNIT_ID;
            if (sRewardedAd == null && !sRewardedLoading) {
                sRewardedLoading = true;
                RewardedAd.load(sActivity, unit, req, new RewardedAdLoadCallback() {
                    @Override
                    public void onAdLoaded(@NonNull RewardedAd ad) {
                        sRewardedAd = ad;
                        sRewardedLoading = false;
                    }

                    @Override
                    public void onAdFailedToLoad(@NonNull LoadAdError err) {
                        sRewardedAd = null;
                        sRewardedLoading = false;
                    }
                });
            }
        });
    }

    private static void evalJs(String cbName, boolean ok) {
        CocosHelper.runOnGameThread(() -> CocosJavascriptJavaBridge.evalString(
            "globalThis['" + cbName + "'] && globalThis['" + cbName + "'](" + (ok ? "true" : "false") + ");"
        ));
    }

    public static void showRewardedAd(String placement, String cbName) {
        if (sActivity == null || !sCanRequestAds) {
            evalJs(cbName, false);
            return;
        }
        sActivity.runOnUiThread(() -> {
            if (sRewardedAd == null) {
                preloadAds();
                evalJs(cbName, false);
                return;
            }
            RewardedAd ad = sRewardedAd;
            sRewardedAd = null;
            final boolean[] earned = { false };

            ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                @Override
                public void onAdDismissedFullScreenContent() {
                    evalJs(cbName, earned[0]);
                    preloadAds();
                }

                @Override
                public void onAdFailedToShowFullScreenContent(@NonNull AdError adError) {
                    evalJs(cbName, false);
                    preloadAds();
                }
            });

            ad.show(sActivity, rewardItem -> earned[0] = true);
        });
    }

    public static void requestReview() {
        if (sActivity == null) return;
        sActivity.runOnUiThread(() -> {
            String pkg = sActivity.getPackageName();
            try {
                sActivity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + pkg)));
            } catch (Exception e) {
                sActivity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + pkg)));
            }
        });
    }

    public static void share(String message) {
        if (sActivity == null) return;
        sActivity.runOnUiThread(() -> {
            Intent share = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,
                    message + " https://play.google.com/store/apps/details?id=" + sActivity.getPackageName());
            sActivity.startActivity(Intent.createChooser(share, "Share Jelly Cube 3D"));
        });
    }
}
