import { native, sys } from 'cc';

// Optional native telemetry. No event buffering while the player has not opted in.
export const GameData = {
    available: false,
    start() {
        if (!sys.isNative) return;
        try {
            if (sys.os === sys.OS.ANDROID) GameData.available = !!native.reflection.callStaticMethod('com/northend/privacy/GameData', 'start', '()Z');
            if (sys.os === sys.OS.IOS) {
                // The Cocos typings require an Android signature even for zero-argument iOS selectors.
                const ios = native.reflection as { callStaticMethod(cls: string, selector: string): unknown };
                GameData.available = !!ios.callStaticMethod('NEGameData', 'start');
            }
        } catch { /* SDK absent on offline builds. */ }
    },
    manage(policy = ''): boolean {
        if (!GameData.available) return false;
        try {
            if (sys.os === sys.OS.ANDROID)
                return !!native.reflection.callStaticMethod('com/northend/privacy/GameData', 'manage', '(Ljava/lang/String;)Z', policy);
            if (sys.os === sys.OS.IOS) return !!native.reflection.callStaticMethod('NEGameData', 'manage:', policy);
        } catch { /* Keep the original privacy page available. */ }
        return false;
    },
    event(name: string, fields: Record<string, string | boolean | number> = {}) {
        if (!GameData.available) return;
        try {
            const params = JSON.stringify(fields);
            if (sys.os === sys.OS.ANDROID)
                native.reflection.callStaticMethod('com/northend/privacy/GameData', 'event', '(Ljava/lang/String;Ljava/lang/String;)V', name, params);
            if (sys.os === sys.OS.IOS) native.reflection.callStaticMethod('NEGameData', 'event:json:', name, params);
        } catch { /* No retries or local queue. */ }
    },
};
