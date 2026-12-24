// Jelly Cube 3D — Runtime UI Sprite Sheet (SpriteAtlas + Texture2D fallback)
// Single 1024x1024 RGBA 3D glossy jelly UI sprite sheet generated via Google Flow:
// assets/resources/ui/jelly_ui.png + .plist

import {
    Color,
    Graphics,
    Node,
    Rect,
    resources,
    Size,
    Sprite,
    SpriteAtlas,
    SpriteFrame,
    Texture2D,
    UITransform,
    Vec2,
} from 'cc';

export type JellyUIFrameName =
    | 'btn_purple'
    | 'btn_pink'
    | 'btn_orange'
    | 'btn_gold'
    | 'btn_cream'
    | 'btn_white'
    | 'btn_circle_white'
    | 'btn_circle_purple'
    | 'panel_card'
    | 'panel_inner'
    | 'logo_title'
    | 'icon_play'
    | 'icon_hint'
    | 'icon_undo'
    | 'icon_tutorial'
    | 'icon_trophy'
    | 'icon_calendar'
    | 'icon_candy'
    | 'icon_star'
    | 'icon_pause'
    | 'icon_rotate'
    | 'icon_lock';

interface FrameSpec {
    x: number;
    y: number;
    w: number;
    h: number;
    insetLeft: number;
    insetRight: number;
    insetTop: number;
    insetBottom: number;
}

const FRAME_SPECS: Record<JellyUIFrameName, FrameSpec> = {
    btn_purple:        { x: 16,  y: 16,  w: 300, h: 108, insetLeft: 48, insetRight: 48, insetTop: 24, insetBottom: 24 },
    btn_pink:          { x: 340, y: 16,  w: 300, h: 108, insetLeft: 48, insetRight: 48, insetTop: 24, insetBottom: 24 },
    btn_orange:        { x: 664, y: 16,  w: 298, h: 108, insetLeft: 48, insetRight: 48, insetTop: 24, insetBottom: 24 },
    btn_gold:          { x: 16,  y: 144, w: 296, h: 108, insetLeft: 48, insetRight: 48, insetTop: 24, insetBottom: 24 },
    btn_cream:         { x: 340, y: 144, w: 299, h: 108, insetLeft: 48, insetRight: 48, insetTop: 24, insetBottom: 24 },
    btn_white:         { x: 664, y: 144, w: 297, h: 108, insetLeft: 48, insetRight: 48, insetTop: 24, insetBottom: 24 },
    panel_card:        { x: 16,  y: 276, w: 240, h: 229, insetLeft: 62, insetRight: 62, insetTop: 62, insetBottom: 62 },
    panel_inner:       { x: 276, y: 276, w: 240, h: 174, insetLeft: 56, insetRight: 56, insetTop: 56, insetBottom: 56 },
    logo_title:        { x: 540, y: 276, w: 402, h: 230, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
    btn_circle_white:  { x: 16,  y: 540, w: 114, h: 116, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
    btn_circle_purple: { x: 152, y: 540, w: 113, h: 116, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
    icon_play:         { x: 292, y: 540, w: 97,  h: 108, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
    icon_hint:         { x: 412, y: 540, w: 95,  h: 108, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
    icon_undo:         { x: 532, y: 540, w: 108, h: 106, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
    icon_tutorial:     { x: 652, y: 540, w: 102, h: 108, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
    icon_trophy:       { x: 772, y: 540, w: 108, h: 105, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
    icon_calendar:     { x: 892, y: 540, w: 100, h: 108, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
    icon_candy:        { x: 140, y: 684, w: 108, h: 100, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
    icon_star:         { x: 264, y: 684, w: 108, h: 104, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
    icon_pause:        { x: 388, y: 684, w: 93,  h: 108, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
    icon_rotate:       { x: 512, y: 684, w: 107, h: 108, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
    icon_lock:         { x: 636, y: 684, w: 85,  h: 108, insetLeft: 0,  insetRight: 0,  insetTop: 0,  insetBottom: 0 },
};

interface PendingBinding {
    node: Node;
    frame: JellyUIFrameName;
    sliced: boolean;
    tint?: Color;
}

class JellyUIAtlasManager {
    private _frames = new Map<JellyUIFrameName, SpriteFrame>();
    private _loading = false;
    private _ready = false;
    private _pending: PendingBinding[] = [];

    public get isReady(): boolean {
        return this._ready;
    }

    /** Begins loading the UI sprite sheet (idempotent). */
    public preload(): void {
        if (this._ready || this._loading) return;
        this._loading = true;

        // Primary path: Cocos SpriteAtlas imported from assets/resources/ui/jelly_ui.plist
        resources.load('ui/jelly_ui', SpriteAtlas, (err, atlas) => {
            if (!err && atlas) {
                this._hydrateFromAtlas(atlas);
                return;
            }
            // Fallback path: slice directly from Texture2D if plist wasn't imported as SpriteAtlas
            resources.load('ui/jelly_ui/texture', Texture2D, (texErr, tex) => {
                if (!texErr && tex) {
                    this._hydrateFromTexture(tex);
                    return;
                }
                this._loading = false;
            });
        });
    }

    private _hydrateFromAtlas(atlas: SpriteAtlas): void {
        const names = Object.keys(FRAME_SPECS) as JellyUIFrameName[];
        for (const name of names) {
            const sf = atlas.getSpriteFrame(name) ?? atlas.getSpriteFrame(`${name}.png`);
            if (sf) {
                const spec = FRAME_SPECS[name];
                sf.insetLeft = spec.insetLeft;
                sf.insetRight = spec.insetRight;
                sf.insetTop = spec.insetTop;
                sf.insetBottom = spec.insetBottom;
                this._frames.set(name, sf);
            }
        }
        // If any frame is missing from the SpriteAtlas, fill missing frames from raw Texture2D.
        if (this._frames.size < names.length) {
            resources.load('ui/jelly_ui/texture', Texture2D, (texErr, tex) => {
                if (!texErr && tex) {
                    this._hydrateFromTexture(tex, true);
                    return;
                }
                this._ready = this._frames.size > 0;
                this._loading = false;
                this._flushPending();
            });
            return;
        }
        this._ready = this._frames.size > 0;
        this._loading = false;
        this._flushPending();
    }

    private _hydrateFromTexture(texture: Texture2D, onlyMissing = false): void {
        const names = Object.keys(FRAME_SPECS) as JellyUIFrameName[];
        for (const name of names) {
            if (onlyMissing && this._frames.has(name)) continue;
            const spec = FRAME_SPECS[name];
            const sf = new SpriteFrame();
            sf.texture = texture;
            sf.rect = new Rect(spec.x, spec.y, spec.w, spec.h);
            sf.originalSize = new Size(spec.w, spec.h);
            sf.offset = new Vec2(0, 0);
            sf.insetLeft = spec.insetLeft;
            sf.insetRight = spec.insetRight;
            sf.insetTop = spec.insetTop;
            sf.insetBottom = spec.insetBottom;
            this._frames.set(name, sf);
        }
        this._ready = this._frames.size > 0;
        this._loading = false;
        this._flushPending();
    }

    private _flushPending(): void {
        const list = this._pending;
        this._pending = [];
        for (const item of list) {
            if (item.node && item.node.isValid) {
                this._applyToNode(item.node, item.frame, item.sliced, item.tint);
            }
        }
    }

    /**
     * Mounts an aspect-ratio-preserving sprite icon or logo from the sprite sheet.
     */
    public mountIcon(
        parent: Node,
        frame: JellyUIFrameName,
        maxW: number,
        maxH: number,
        x = 0,
        y = 0,
        tint?: Color,
    ): Node {
        const spec = FRAME_SPECS[frame];
        const scale = Math.min(maxW / spec.w, maxH / spec.h);
        const w = Math.max(1, Math.round(spec.w * scale));
        const h = Math.max(1, Math.round(spec.h * scale));
        const n = new Node(`Icon_${frame}`);
        n.layer = parent.layer;
        n.parent = parent;
        n.addComponent(UITransform).setContentSize(w, h);
        n.setPosition(x, y, 0);
        if (!this._ready) {
            this.preload();
            this._pending.push({ node: n, frame, sliced: false, tint });
        } else {
            this._applyToNode(n, frame, false, tint);
        }
        return n;
    }

    public getFrame(name: JellyUIFrameName): SpriteFrame | null {
        return this._frames.get(name) ?? null;
    }

    /**
     * Maps a JellyHUD surface's geometry + color token to the matching sprite sheet frame.
     */
    public resolveSurfaceFrame(
        w: number,
        h: number,
        r: number,
        fillHex: string,
        u: number,
    ): { frame: JellyUIFrameName; sliced: boolean } | null {
        const hexLower = fillHex.trim().toLowerCase();
        const isCircle = Math.abs(w - h) <= 4 * u && r >= h * 0.42;

        if (isCircle) {
            if (hexLower === '#7448f5' || hexLower === '#8b4cf6' || hexLower === '#9b6bff') {
                return { frame: 'btn_circle_purple', sliced: false };
            }
            return { frame: 'btn_circle_white', sliced: false };
        }

        const isPanel = h >= 52 * u;
        if (isPanel) {
            if (hexLower === '#ffffff' || hexLower === '#f8f0fd') {
                return { frame: 'panel_card', sliced: true };
            }
            if (
                hexLower === '#f0e2fa' ||
                hexLower === '#f3ebfa' ||
                hexLower === '#f2eaf8' ||
                hexLower === '#f7eaff'
            ) {
                return { frame: 'panel_inner', sliced: true };
            }
        }

        // Tiny badges (< 24u tall) shouldn't squash a 108px 9-slice pill button
        if (h < 24 * u) return null;

        switch (hexLower) {
            case '#7448f5':
            case '#8b4cf6':
            case '#9b6bff':
            case '#885afa':
                return { frame: 'btn_purple', sliced: true };
            case '#ff3e78':
            case '#ff4f7e':
                return { frame: 'btn_pink', sliced: true };
            case '#ff9a18':
            case '#ff9e22':
                return { frame: 'btn_orange', sliced: true };
            case '#ffe8a8':
            case '#ffd86b':
                return { frame: 'btn_gold', sliced: true };
            case '#f0e2fa':
            case '#f3ebfa':
            case '#f2eaf8':
            case '#f8f0fd':
            case '#f0e8f8':
            case '#ede4f7':
                return { frame: 'btn_cream', sliced: true };
            case '#ffffff':
                return { frame: 'btn_white', sliced: true };
            default:
                return null;
        }
    }

    /**
     * Binds a sprite sheet frame to a surface Fill node (synchronously if loaded,
     * or deferred until preload completes). When applied, hides the fallback Graphics.
     */
    public bindSurface(node: Node, frame: JellyUIFrameName, sliced: boolean): void {
        if (!this._ready) {
            this.preload();
            this._pending.push({ node, frame, sliced });
            return;
        }
        this._applyToNode(node, frame, sliced);
    }

    private _applyToNode(node: Node, frame: JellyUIFrameName, sliced: boolean, tint?: Color): void {
        const sf = this._frames.get(frame);
        if (!sf || !node.isValid) return;

        const ut = node.getComponent(UITransform);
        const size = ut ? new Size(ut.width, ut.height) : new Size(100, 40);

        // Cocos 3.8 disallows Sprite + Graphics (both UIRenderer) on the same Node,
        // so mount the Sprite on a dedicated child node inside Fill.
        let spNode = node.getChildByName('SpriteBg');
        if (!spNode) {
            spNode = new Node('SpriteBg');
            spNode.layer = node.layer;
            spNode.parent = node;
            spNode.addComponent(UITransform).setContentSize(size);
        } else {
            const spUt = spNode.getComponent(UITransform) ?? spNode.addComponent(UITransform);
            spUt.setContentSize(size);
        }

        const sp = spNode.getComponent(Sprite) ?? spNode.addComponent(Sprite);
        if (!sp) return;

        sp.sizeMode = Sprite.SizeMode.CUSTOM;
        sp.type = sliced ? Sprite.Type.SLICED : Sprite.Type.SIMPLE;
        sp.color = tint ?? Color.WHITE;
        sp.spriteFrame = sf;

        // Only hide fallback Graphics once the Sprite is mounted and assigned.
        const gfx = node.getComponent(Graphics);
        if (gfx) {
            gfx.clear();
            gfx.enabled = false;
        }
    }
}

export const JellyUIAtlas = new JellyUIAtlasManager();
