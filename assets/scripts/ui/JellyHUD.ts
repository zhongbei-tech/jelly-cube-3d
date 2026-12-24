// Jelly Cube 3D — Home / in-game HUD ported from the web build (web/style.css).
// The web DOM/CSS is the design source of truth: same layout, colours, radii,
// type scale and copy. Values below are CSS pixels; they are multiplied by
// this._u (design units per CSS px) so the UI keeps the web proportions.

import {
    _decorator,
    BlockInputEvents,
    Button,
    Color,
    Component,
    Graphics,
    Label,
    Node,
    UITransform,
    view,
    sys,
} from 'cc';
import {
    CHALLENGE_SIZES,
    ChallengeSize,
    fetchGlobalLeaderboard,
    formatDurationMs,
    getRecommendedChallenge,
} from '../core/JellyLeaderboard';
import { computeStars, TOTAL_LEVELS } from '../core/JellyLevels';
import { GameUIState, JellyGameController } from './JellyGameController';
import { PlatformBridge } from '../platform/PlatformBridge';
import { trace } from '../platform/JellyTrace';
import { JellyUIAtlas, JellyUIFrameName } from './JellyUIAtlas';

const { ccclass, property } = _decorator;

type ModalKind =
    | 'none'
    | 'pause'
    | 'win'
    | 'levels'
    | 'leaderboard'
    | 'hint'
    | 'tutorial'
    | 'menu';

const SITE = 'https://jelly-cube-3d.rwecho.workers.dev';

// web/style.css tokens
const C = {
    bg: '#f7eaff',
    ink: '#34223e',
    ink2: '#644478',
    dark: '#3e2a4e',
    purple: '#7448f5',
    purple2: '#9b6bff',
    card: '#f0e2fa',
    cardSoft: '#f8f0fd',
    gold: '#ffe8a8',
    goldInk: '#824a0a',
    pink: '#ff4f7e',
    orange: '#ff9e22',
    white: '#ffffff',
    line: '#e6d3f5',
    muted: '#7e6590',
    dot: '#8a7599',
};

function hex(value: string, alpha = 255): Color {
    const c = new Color();
    Color.fromHEX(c, value);
    c.a = alpha;
    return c;
}

function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

function parseHex(value: string): [number, number, number] {
    const c = hex(value);
    return [c.r, c.g, c.b];
}

@ccclass('JellyHUD')
export class JellyHUD extends Component {
    @property(JellyGameController)
    controller: JellyGameController | null = null;

    private _unsub: (() => void) | null = null;
    private _state: GameUIState | null = null;
    private _modal: ModalKind = 'none';
    private _lbSize: ChallengeSize = 3;
    private _doubleClaimed = false;

    private _homeRoot!: Node;
    private _gameRoot!: Node;
    private _modalRoot!: Node;
    private _bottomDock!: Node;
    private _skipReplayBtn!: Node;
    private _winShowcaseToken = 0;
    private _winShowcaseActive = false;
    private _toastNode!: Node;
    private _toastLabel!: Label;
    private _toastToken = 0;
    private _lastOnHome: boolean | null = null;
    private _rotateBtn: { node: Node; label: Label } | null = null;
    private _rotateOn = false;

    private _homePlay!: Label;
    private _homeDaily!: Label;
    private _titleLabel!: Label;
    private _subLabel!: Label;
    private _hintBtnLabel: Label | null = null;

    // layout scale: design units per CSS pixel
    private _u = 1.85;
    private _w = 720;
    private _h = 1280;
    // Notch / Dynamic Island and home-indicator strips, in design units.
    private _insetTop = 0;
    private _insetBottom = 0;

    private _mb: { card: Node; w: number; cursor: number; items: Node[] } | null = null;

    start(): void {
        // The canvas is aligned to the screen during load; read the visible
        // size here so the layout follows the real design resolution.
        const vs = view.getVisibleSize();
        this._w = Math.max(320, vs.width);
        this._h = Math.max(568, vs.height);
        // Design units per logical UI point: scale proportionally to screen size
        // (anchored to 390×760 phone baseline) so iPads scale UP cleanly instead of
        // shrinking into a narrow column with huge side margins.
        const vs2 = view.getVisibleSize();
        const aspect = vs2.width / Math.max(1, vs2.height);
        if (aspect >= 0.62) {
            // Tablet / iPad: scale nicely with viewport height so UI fills the screen comfortably
            this._u = Math.max(this._h / 780, this._w / 560);
        } else {
            const frame = view.getFrameSize();
            const dpr = view.getDevicePixelRatio() || 1;
            // Android JSB may report physical pixels with a DPR of 1.
            // Keep native phone controls in the same range as a 390 pt phone.
            const points = frame.width / Math.max(1, dpr);
            const logicalW = sys.isNative && sys.os === sys.OS.ANDROID
                ? Math.min(412, Math.max(360, points))
                : Math.max(320, points);
            this._u = this._w / logicalW;
        }
        // false: the default symmetric rect mirrors the larger of top/bottom
        // onto the other edge, which would push the dock down for a notch.
        const safe = sys.getSafeAreaRect(false);
        this._insetTop = Math.max(0, this._h - safe.y - safe.height);
        this._insetBottom = Math.max(0, safe.y);
        JellyUIAtlas.preload();
        this._buildLayout();
        // controller is assigned right after addComponent, so subscribe in
        // start (subscribe also pushes the current state immediately).
        if (this.controller) {
            this._unsub = this.controller.subscribe((s) => this._onStateChanged(s));
        }
    }

    onDestroy(): void {
        this._unsub?.();
    }

    update(): void {
        if (this._state && !this._state.onHome && !this._state.solved && this.controller) {
            const tStr = formatDurationMs(this.controller.getCurrentElapsedMs());
            this._setSubLabel(this._state, tStr);
        }
    }

    private _onStateChanged(state: GameUIState): void {
        const wasSolved = this._state?.solved ?? false;
        this._state = state;
        if (!state.solved) {
            this._winShowcaseToken++;
            this._winShowcaseActive = false;
        } else if (state.solved && !wasSolved) {
            this._doubleClaimed = false;
            this._modal = 'none';
            this._startWinShowcase(state);
        }
        this._refreshHUD();
    }

    private _startWinShowcase(state: GameUIState): void {
        const token = ++this._winShowcaseToken;
        this._winShowcaseActive = true;
        this._flashToast('Solved!');
        const finish = () => {
            if (token !== this._winShowcaseToken) return;
            this._winShowcaseActive = false;
            this._modal = 'win';
            this._refreshHUD();
            this._rebuildModal();
        };

        // Let the player admire the solved cube first, then auto-replay with a Skip button.
        if (!state.assistedSolve && state.lastPlayerMoveCount > 0) {
            this.scheduleOnce(() => {
                if (token !== this._winShowcaseToken || !this._winShowcaseActive) return;
                this.controller?.replayLastSolve(finish);
            }, 0.85);
        } else {
            this.scheduleOnce(finish, 0.85);
        }
    }

    private _skipWinShowcase(): void {
        this._winShowcaseToken++;
        this._winShowcaseActive = false;
        if (this._state?.replaying) {
            this.controller?.skipReplay();
        }
        this._modal = 'win';
        this._refreshHUD();
        this._rebuildModal();
    }

    // ------------------------------------------------------------ primitives
    private _uNode(parent: Node, name: string, w: number, h: number): Node {
        const n = new Node(name);
        n.layer = this.node.layer;
        n.parent = parent;
        n.addComponent(UITransform).setContentSize(w, h);
        return n;
    }

    private _surface(
        parent: Node,
        name: string,
        w: number,
        h: number,
        r: number,
        top: string,
        bottom?: string,
        _shadow = false,
    ): Node {
        const n = this._uNode(parent, name, w, h);
        const u = this._u;
        const resolved = JellyUIAtlas.resolveSurfaceFrame(w, h, r, top, u);
        const fillNode = this._uNode(n, 'Fill', w, h);
        if (resolved) {
            // Pure Sprite Sheet 3D jelly surface (no flat CSS Graphics box or fake shadows).
            JellyUIAtlas.bindSurface(fillNode, resolved.frame, resolved.sliced);
            return n;
        }
        let fill = top;
        if (bottom && bottom !== top) {
            const a = parseHex(top);
            const b = parseHex(bottom);
            fill = `#${[0, 1, 2]
                .map((i) => Math.round((a[i] + b[i]) / 2).toString(16).padStart(2, '0'))
                .join('')}`;
        }
        const g = fillNode.addComponent(Graphics);
        const draw = { x: -w / 2, y: -h / 2, w, h, r, color: fill, alpha: 255 };
        g.fillColor = hex(draw.color, draw.alpha);
        g.roundRect(draw.x, draw.y, draw.w, draw.h, draw.r);
        g.fill();
        (fillNode as unknown as { __draw?: typeof draw }).__draw = draw;
        return n;
    }

    // Cocos native can keep a Graphics mesh stale when its root is activated
    // after the first frame; replaying the stored draw commands fixes it.
    private _redrawGraphics(root: Node): void {
        const stack: Node[] = [root];
        while (stack.length > 0) {
            const node = stack.pop()!;
            const draw = (node as unknown as { __draw?: { x: number; y: number; w: number; h: number; r: number; color: string; alpha: number } }).__draw;
            const gfx = node.getComponent(Graphics);
            if (draw && gfx && gfx.enabled) {
                gfx.clear();
                gfx.fillColor = hex(draw.color, draw.alpha);
                gfx.roundRect(draw.x, draw.y, draw.w, draw.h, draw.r);
                gfx.fill();
            }
            stack.push(...node.children);
        }
    }

    private _label(
        parent: Node,
        text: string,
        size: number,
        color: Color,
        w: number,
        h: number,
        bold = false,
        align: 'left' | 'center' = 'center',
        singleLine = false,
    ): Label {
        const n = this._uNode(parent, 'Lbl', w, h);
        const lbl = n.addComponent(Label);
        lbl.useSystemFont = true;
        lbl.fontFamily = 'PingFang SC';
        lbl.string = text;
        lbl.fontSize = Math.round(size * this._u);
        lbl.lineHeight = Math.round(size * this._u * 1.3);
        lbl.color = color;
        lbl.isBold = bold;
        lbl.enableWrapText = !singleLine;
        lbl.overflow = singleLine ? Label.Overflow.SHRINK : Label.Overflow.CLAMP;
        lbl.horizontalAlign =
            align === 'left' ? Label.HorizontalAlign.LEFT : Label.HorizontalAlign.CENTER;
        lbl.verticalAlign = Label.VerticalAlign.CENTER;
        return lbl;
    }

    private _textButton(
        parent: Node,
        text: string,
        size: number,
        color: Color,
        onClick: () => void,
        w = 120,
        h = 24,
    ): Node {
        const n = this._uNode(parent, 'TextBtn', w, h);
        const lbl = n.addComponent(Label);
        lbl.useSystemFont = true;
        lbl.fontFamily = 'PingFang SC';
        lbl.string = text;
        lbl.fontSize = Math.round(size * this._u);
        lbl.lineHeight = Math.round(size * this._u * 1.3);
        lbl.color = color;
        lbl.horizontalAlign = Label.HorizontalAlign.CENTER;
        lbl.verticalAlign = Label.VerticalAlign.CENTER;
        const btn = n.addComponent(Button);
        btn.transition = Button.Transition.SCALE;
        btn.zoomScale = 0.94;
        n.on(Button.EventType.CLICK, onClick, this);
        return n;
    }

    private _button(
        parent: Node,
        name: string,
        w: number,
        h: number,
        r: number,
        fill: string,
        text: string,
        textColor: Color,
        fontSize: number,
        onClick: () => void,
        opts: { gradientTo?: string; bold?: boolean; shadow?: boolean; icon?: JellyUIFrameName; iconSize?: number } = {},
    ): { node: Node; label: Label } {
        const node = this._surface(parent, name, w, h, r, fill, opts.gradientTo, opts.shadow);
        const u = this._u;
        let labelX = 0;
        let labelW = w - 12 * u;
        if (opts.icon) {
            const iconSz = (opts.iconSize ?? Math.min((h / u) * 0.54, 22)) * u;
            if (!text) {
                JellyUIAtlas.mountIcon(node, opts.icon, iconSz, iconSz, 0, 1 * u);
            } else {
                const padL = Math.max(10 * u, iconSz * 0.52);
                JellyUIAtlas.mountIcon(node, opts.icon, iconSz, iconSz, -w / 2 + padL + iconSz * 0.42, 1 * u);
                labelX = iconSz * 0.56;
                labelW = Math.max(24 * u, w - iconSz - 24 * u);
            }
        }
        const label = this._label(
            node,
            text,
            fontSize,
            textColor,
            labelW,
            h,
            opts.bold ?? true,
        );
        label.node.setPosition(labelX, 1 * u, 0);
        if (textColor.r > 230 && textColor.g > 230 && textColor.b > 230) {
            label.enableShadow = true;
            label.shadowColor = hex('#2c1048', 110);
            label.shadowOffset.set(0, -1.2 * u);
            label.shadowBlur = 1.5 * u;
        }
        // Single-line button captions shrink instead of wrapping.
        label.enableWrapText = false;
        label.overflow = Label.Overflow.SHRINK;
        const btn = node.addComponent(Button);
        btn.transition = Button.Transition.SCALE;
        btn.zoomScale = 0.94;
        node.on(Button.EventType.CLICK, onClick, this);
        return { node, label };
    }

    // ---------------------------------------------------------------- layout
    private _buildLayout(): void {
        this._homeRoot = this._uNode(this.node, 'HomeRoot', this._w, this._h);
        this._gameRoot = this._uNode(this.node, 'GameRoot', this._w, this._h);

        this._buildHome();
        this._buildGameHud();

        this._toastNode = this._uNode(this.node, 'Toast', 260 * this._u, 26 * this._u);
        this._toastNode.setPosition(0, this._h / 2 - this._insetTop - 86 * this._u, 0);
        // Clean borderless floating text toast (crisp purple + soft white outline — zero box clutter)
        this._toastLabel = this._label(
            this._toastNode,
            '',
            13,
            hex(C.purple),
            260 * this._u,
            26 * this._u,
            true,
            'center',
            true,
        );
        this._toastLabel.enableOutline = true;
        this._toastLabel.outlineColor = hex(C.white);
        this._toastLabel.outlineWidth = Math.max(1, Math.round(1.8 * this._u));
        this._toastNode.active = false;

        this._modalRoot = this._uNode(this.node, 'ModalRoot', this._w, this._h);
    }

    private _buildHome(): void {
        const u = this._u;
        const W = this._w;
        const H = this._h;
        const insetTop = this._insetTop;
        const insetBottom = this._insetBottom;
        const cardW = Math.min(W * 0.92, 520 * u);
        const topW = cardW;
        const left = -topW / 2;
        const right = topW / 2;

        // top row: menu button (clean, uncluttered home header)
        const menuBtn = this._button(
            this._homeRoot,
            'HomeMenu',
            104 * u,
            38 * u,
            19 * u,
            '#ffffff',
            '☰ Menu',
            hex(C.purple),
            13,
            () => this._open('menu'),
        );
        menuBtn.node.setPosition(left + 52 * u, H / 2 - insetTop - 38 * u, 0);

        // Hero: 3D glossy jelly game logo directly from the Flow Sprite Sheet
        const logoW = Math.min(cardW * 0.72, 235 * u);
        const logoH = 124 * u;
        JellyUIAtlas.mountIcon(
            this._homeRoot,
            'logo_title',
            logoW,
            logoH,
            0,
            H / 2 - insetTop - 118 * u,
        );

        // Floating action buttons (no heavy tray box — keeps the 3D jelly cube airy & modern)
        const cardH = 114 * u;
        const cardY = -H / 2 + Math.max(26 * u, insetBottom + 16 * u) + cardH / 2;
        const card = this._uNode(this._homeRoot, 'HomeActions', cardW, cardH);
        card.setPosition(0, cardY, 0);

        const innerW = Math.min(cardW * 0.94, 420 * u);
        const top = cardH / 2;
        const cta = this._button(
            card,
            'HomePlay',
            innerW,
            56 * u,
            28 * u,
            C.purple,
            'Play Level 1',
            hex(C.white),
            17,
            () => this.controller?.startLevel(this._state?.unlockedLevel ?? 1),
            { gradientTo: C.purple2, bold: true, icon: 'icon_play', iconSize: 25 },
        );
        cta.node.setPosition(0, top - 28 * u, 0);
        this._homePlay = cta.label;

        const row2Y = top - 56 * u - 12 * u - 23 * u;
        const gap2 = 12 * u;
        const w2 = (innerW - gap2) / 2;
        const daily = this._button(
            card,
            'HomeDaily',
            w2,
            46 * u,
            23 * u,
            '#ffffff',
            'Daily (0d)',
            hex(C.dark),
            13.5,
            () => this.controller?.startDailyChallenge(),
            { icon: 'icon_calendar', iconSize: 22 },
        );
        daily.node.setPosition(-(w2 + gap2) / 2, row2Y, 0);
        this._homeDaily = daily.label;

        this._button(
            card,
            'HomeRanks',
            w2,
            46 * u,
            23 * u,
            '#ffffff',
            'Global Ranks',
            hex(C.dark),
            13.5,
            () => this._open('leaderboard'),
            { icon: 'icon_trophy', iconSize: 22 },
        ).node.setPosition((w2 + gap2) / 2, row2Y, 0);

    }

    private _buildGameHud(): void {
        const u = this._u;
        const W = this._w;
        const H = this._h;
        const topY = H / 2 - this._insetTop - 36 * u;
        const barW = Math.min(W * 0.90, 520 * u);
        const barLeft = -barW / 2;
        const barRight = barW / 2;

        // Clean symmetric top bar: Pause (left) — Level pill (center) — Rotate (right)
        const circleSz = 44 * u;
        const pauseX = barLeft + circleSz / 2;
        const rotateX = barRight - circleSz / 2;
        const levelW = Math.min(164 * u, barW - circleSz * 2 - 28 * u);

        this._button(
            this._gameRoot,
            'PauseBtn',
            circleSz,
            circleSz,
            circleSz / 2,
            '#ffffff',
            '',
            hex(C.ink),
            12,
            () => {
                this.controller?.setPaused(true);
                this._open('pause');
            },
            { icon: 'icon_pause', iconSize: 21 },
        ).node.setPosition(pauseX, topY, 0);

        const lvlNode = this._uNode(this._gameRoot, 'LevelPill', levelW, 28 * u);
        lvlNode.setPosition(0, topY + 6 * u, 0);
        this._titleLabel = this._label(
            lvlNode,
            'Level 1',
            18,
            hex(C.ink),
            levelW,
            28 * u,
            true,
            'center',
            true,
        );
        const lvlBtn = lvlNode.addComponent(Button);
        lvlBtn.transition = Button.Transition.SCALE;
        lvlBtn.zoomScale = 0.94;
        lvlNode.on(Button.EventType.CLICK, () => this._open('levels'), this);

        const rotate = this._button(
            this._gameRoot,
            'RotateBtn',
            circleSz,
            circleSz,
            circleSz / 2,
            '#ffffff',
            '',
            hex(C.ink),
            18,
            () => this._toggleRotate(),
            { icon: 'icon_rotate', iconSize: 23 },
        );
        rotate.node.setPosition(rotateX, topY, 0);
        this._rotateBtn = rotate;

        // Subtle borderless move/timer readout tucked cleanly under the center title
        this._subLabel = this._label(
            this._gameRoot,
            '0/1 · 00:00.0',
            12,
            hex(C.ink2),
            200 * u,
            20 * u,
            true,
            'center',
            true,
        );
        this._subLabel.node.setPosition(0, topY - 15 * u, 0);

        // Floating 3D jelly action buttons directly at bottom (no heavy outer tray box)
        const dockW = Math.min(W * 0.90, 480 * u);
        const dockH = 48 * u;
        const dock = this._uNode(this._gameRoot, 'BottomDock', dockW, dockH);
        dock.setPosition(
            0,
            -H / 2 + Math.max(24 * u, this._insetBottom + 14 * u) + dockH / 2,
            0,
        );
        this._bottomDock = dock;

        // Floating Skip Replay pill shown during post-solve admiration & auto-replay
        const skipBtn = this._button(
            this._gameRoot,
            'SkipReplayBtn',
            160 * u,
            46 * u,
            23 * u,
            '#ffffff',
            'Skip',
            hex(C.purple),
            15,
            () => this._skipWinShowcase(),
            { icon: 'icon_play', iconSize: 18 },
        );
        skipBtn.node.setPosition(
            0,
            -H / 2 + Math.max(24 * u, this._insetBottom + 14 * u) + 23 * u,
            0,
        );
        skipBtn.node.active = false;
        this._skipReplayBtn = skipBtn.node;

        const gap = 10 * u;
        const w1 = (dockW - gap * 2) / 3.15;
        const w3 = w1 * 1.15;
        this._button(
            dock,
            'UndoBtn',
            w1,
            dockH,
            dockH / 2,
            '#ffffff',
            'Undo',
            hex(C.purple),
            13.5,
            () => this.controller?.undoMove(),
            { icon: 'icon_undo', iconSize: 21 },
        ).node.setPosition(-(dockW / 2) + w1 / 2, 0, 0);
        const hintBtn = this._button(
            dock,
            'HintBtn',
            w1,
            dockH,
            dockH / 2,
            '#ff3e78',
            'Hint',
            hex(C.white),
            13.5,
            () => {
                if ((this._state?.hints ?? 0) > 0 || this.controller?.cubeView?.hasActiveHint()) {
                    void this.controller?.triggerHint('stock');
                } else {
                    this._open('hint');
                }
            },
            { icon: 'icon_hint', iconSize: 21 },
        );
        hintBtn.node.setPosition(-(dockW / 2) + w1 + gap + w1 / 2, 0, 0);
        this._hintBtnLabel = hintBtn.label;
        this._button(
            dock,
            'TutorialBtn',
            w3,
            dockH,
            dockH / 2,
            '#ff9a18',
            'Tutorial',
            hex(C.white),
            13.5,
            () => this._open('tutorial'),
            { icon: 'icon_tutorial', iconSize: 21 },
        ).node.setPosition(dockW / 2 - w3 / 2, 0, 0);
    }

    // ------------------------------------------------------------------ state
    private _setSubLabel(s: GameUIState, time: string): void {
        if (s.playMode === 'level' && s.level) {
            this._subLabel.string = `${s.moves}/${s.level.parMoves} · ${time}`;
        } else {
            this._subLabel.string = `${s.moves} moves · ${time}`;
        }
    }

    private _refreshHUD(): void {
        const s = this._state;
        if (!s) return;

        this._homeRoot.active = s.onHome;
        this._gameRoot.active = !s.onHome;
        if (this._lastOnHome !== s.onHome) {
            const root = s.onHome ? this._homeRoot : this._gameRoot;
            this.scheduleOnce(() => this._redrawGraphics(root), 0);
        }
        if (this._lastOnHome === true && !s.onHome && this._rotateOn) {
            this._rotateOn = false;
            if (this.controller) this.controller.rotateMode = false;
            this._paintRotateButton();
        }
        this._lastOnHome = s.onHome;
        this._homePlay.string = `Play Level ${s.unlockedLevel}`;
        this._homeDaily.string = `Daily (${s.dailyStreak}d)`;

        if (s.playMode === 'level' && s.level) {
            this._titleLabel.string = `Level ${s.level.id}`;
        } else if (s.playMode === 'daily') {
            this._titleLabel.string = 'Daily';
        } else if (s.playMode === 'challenge') {
            this._titleLabel.string = `${s.challengeSize}×${s.challengeSize}`;
        } else {
            this._titleLabel.string = `Free ${s.freeSize}×${s.freeSize}`;
        }
        this._setSubLabel(s, formatDurationMs(s.elapsedMs));
        if (this._hintBtnLabel) {
            this._hintBtnLabel.string = s.hints > 0 ? `Hint (${s.hints})` : 'Hint';
        }
        const showingShowcase = !s.onHome && (this._winShowcaseActive || s.replaying);
        if (this._bottomDock) this._bottomDock.active = !showingShowcase;
        if (this._skipReplayBtn) this._skipReplayBtn.active = showingShowcase;


        if (s.toast && s.toast !== this._toastLabel.string) {
            this._toastLabel.string = s.toast;
            this._toastNode.active = true;
            const token = ++this._toastToken;
            this.scheduleOnce(() => {
                if (token === this._toastToken) this._toastNode.active = false;
            }, 2.6);
        }

        if (this._modal !== 'none') this._rebuildModal();
    }

    // ------------------------------------------------------------------ modal
    private _toggleRotate(): void {
        this._rotateOn = !this._rotateOn;
        if (this.controller) this.controller.rotateMode = this._rotateOn;
        this._paintRotateButton();
        if (this._rotateOn) {
            this._flashToast('Drag to rotate view');
        }
    }

    private _paintRotateButton(): void {
        const btn = this._rotateBtn;
        if (!btn) return;
        const fill = btn.node.getChildByName('Fill');
        const draw = fill
            ? (fill as unknown as { __draw?: { color: string } }).__draw
            : undefined;
        if (draw) {
            draw.color = this._rotateOn ? C.purple : '#ffffff';
            this._redrawGraphics(btn.node);
        }
        if (fill) {
            JellyUIAtlas.bindSurface(
                fill,
                this._rotateOn ? 'btn_circle_purple' : 'btn_circle_white',
                false,
            );
        }
        btn.label.color = this._rotateOn ? hex(C.white) : hex(C.ink);
    }

    private _flashToast(text: string): void {
        this._toastLabel.string = text;
        const onHome = this._state?.onHome ?? true;
        this._toastNode.setPosition(
            0,
            this._h / 2 - this._insetTop - (onHome ? 188 : 88) * this._u,
            0,
        );
        this._toastNode.active = true;
        const token = ++this._toastToken;
        this.scheduleOnce(() => {
            if (token === this._toastToken) this._toastNode.active = false;
        }, 1.8);
    }


    private _open(kind: ModalKind): void {
        trace(`modal:${kind}`);
        this._modal = kind;
        this._rebuildModal();
    }

    private _close(): void {
        this._modal = 'none';
        this._rebuildModal();
    }

    private _rebuildModal(): void {
        this._modalRoot.removeAllChildren();
        this._mb = null;
        if (this.controller) this.controller.uiBlocking = this._modal !== 'none';
        if (this._modal === 'none' || !this._state) return;

        const u = this._u;
        const backdrop = this._uNode(this._modalRoot, 'Backdrop', this._w, this._h);
        const g = backdrop.addComponent(Graphics);
        g.fillColor = hex('#1c1028', 107);
        g.rect(-this._w / 2, -this._h / 2, this._w, this._h);
        g.fill();
        backdrop.addComponent(BlockInputEvents);
        backdrop.on(Node.EventType.TOUCH_END, () => {});

        const cardW = Math.min(this._w * 0.92, 400 * u);
        const card = this._uNode(backdrop, 'ModalCard', cardW, 0);
        this._mb = { card, w: cardW, cursor: 0, items: [] };

        switch (this._modal) {
            case 'pause':
                this._buildPause();
                break;
            case 'hint':
                this._buildHint();
                break;
            case 'tutorial':
                this._buildTutorial();
                break;
            case 'win':
                this._buildWin();
                break;
            case 'leaderboard':
                this._buildLeaderboard();
                break;
            case 'levels':
                this._buildLevels();
                break;
            case 'menu':
                this._buildMenu();
                break;
        }
        this._mbEnd();
    }

    private _mbAdd(node: Node, h: number, gap = 10): Node {
        const mb = this._mb!;
        node.parent = mb.card;
        node.setPosition(0, -(mb.cursor + h / 2), 0);
        mb.cursor += h + gap;
        mb.items.push(node);
        return node;
    }

    private _mbEnd(): void {
        const mb = this._mb;
        if (!mb) return;
        const u = this._u;
        const pad = 20 * u;
        const H = Math.max(120 * u, mb.cursor - 10 * u + pad * 2);
        mb.card.getComponent(UITransform)!.setContentSize(mb.w, H);
        const bg = this._surface(mb.card, 'CardBg', mb.w, H, 26 * u, '#fffcff', undefined, true);
        bg.setSiblingIndex(0);
        bg.setPosition(0, 0, 0);
        const shift = H / 2 - pad;
        for (const item of mb.items) {
            item.setPosition(item.position.x, item.position.y + shift, 0);
        }
        mb.card.setPosition(0, 0, 0);
        this._mb = null;
    }

    private _mbTitle(text: string, size = 20): void {
        const u = this._u;
        const node = this._uNode(this._mb!.card, 'Title', this._mb!.w - 40 * u, 28 * u);
        const lbl = node.addComponent(Label);
        lbl.useSystemFont = true;
        lbl.fontFamily = 'PingFang SC';
        lbl.string = text;
        lbl.fontSize = Math.round(size * u);
        lbl.lineHeight = Math.round(size * u * 1.3);
        lbl.color = hex('#382248');
        lbl.isBold = true;
        this._mbAdd(node, 28 * u, 10);
    }

    private _mbText(text: string, size = 14, color = '#664e76', h = 36): void {
        const u = this._u;
        const node = this._uNode(this._mb!.card, 'Text', this._mb!.w - 40 * u, h * u);
        const lbl = node.addComponent(Label);
        lbl.useSystemFont = true;
        lbl.fontFamily = 'PingFang SC';
        lbl.string = text;
        lbl.fontSize = Math.round(size * u);
        lbl.lineHeight = Math.round(size * u * 1.45);
        lbl.color = hex(color);
        lbl.enableWrapText = true;
        lbl.overflow = Label.Overflow.CLAMP;
        lbl.horizontalAlign = Label.HorizontalAlign.CENTER;
        lbl.verticalAlign = Label.VerticalAlign.CENTER;
        this._mbAdd(node, h * u, 8);
    }

    private _mbButton(
        text: string,
        kind: 'primary' | 'gold' | 'secondary',
        onClick: () => void,
        h = 44,
    ): void {
        const u = this._u;
        const fill =
            kind === 'primary' ? C.purple : kind === 'gold' ? C.orange : '#ece4f2';
        const color = kind === 'secondary' ? hex(C.dark) : hex(C.white);
        const gradient = kind === 'primary' ? C.purple2 : undefined;
        const btn = this._button(
            this._mb!.card,
            'ModalBtn',
            this._mb!.w - 40 * u,
            h * u,
            16 * u,
            fill,
            text,
            color,
            15,
            onClick,
            { gradientTo: gradient, bold: true },
        );
        this._mbAdd(btn.node, h * u, 10);
    }

    private _mbHeader(title: string, right?: Node): void {
        const mb = this._mb!;
        const u = this._u;
        const rowH = 32 * u;
        const row = this._uNode(mb.card, 'Header', mb.w - 40 * u, rowH);
        const lbl = this._label(
            row,
            title,
            20,
            hex('#382248'),
            mb.w - 40 * u - 60 * u,
            rowH,
            true,
            'left',
        );
        lbl.node.setPosition(-(mb.w - 40 * u) / 2 + (mb.w - 40 * u - 60 * u) / 2, 0, 0);
        if (right) {
            right.parent = row;
            right.setPosition((mb.w - 40 * u) / 2 - right.getComponent(UITransform)!.width / 2, 0, 0);
        }
        this._mbAdd(row, rowH, 10);
    }

    private _closeButton(): Node {
        const u = this._u;
        const btn = this._button(
            this._mb!.card,
            'CloseX',
            32 * u,
            32 * u,
            16 * u,
            '#f0e8f8',
            '✕',
            hex('#4a305c'),
            15,
            () => this._close(),
        );
        return btn.node;
    }

    private _buildMenu(): void {
        this._mbTitle('Menu');
        this._mbButton('Share Game', 'primary', () => {
            this._close();
            this.controller?.shareGame();
        });
        this._mbButton('Rate Game', 'secondary', () => {
            this._close();
            PlatformBridge.openStoreReview();
        });
        if (
            sys.isNative &&
            (sys.os === sys.OS.IOS || sys.os === sys.OS.ANDROID) &&
            PlatformBridge.isAdPrivacyOptionsRequired()
        ) {
            this._mbButton('Ad Privacy Choices', 'secondary', () => {
                PlatformBridge.showAdPrivacyOptions();
            });
        }
        this._mbButton('Report an Ad', 'secondary', () => sys.openURL(SITE + '/support/#ads'));
        this._mbButton('Privacy Policy', 'secondary', () => sys.openURL(SITE + '/privacy/'));
        this._mbButton('Close', 'secondary', () => this._close());
    }

    /** QA hook used by JellyBootstrap launch arguments. */
    debugOpen(kind: string): void {
        if (!this._state) {
            this.scheduleOnce(() => this.debugOpen(kind), 0.2);
            return;
        }
        if (
            kind === 'menu' ||
            kind === 'levels' ||
            kind === 'leaderboard' ||
            kind === 'pause' ||
            kind === 'hint' ||
            kind === 'tutorial'
        ) {
            this._open(kind);
        }
    }

    private _buildPause(): void {
        const s = this._state!;
        this._mbTitle('Paused');
        this._mbButton('🏠 Home', 'primary', () => {
            this._close();
            this.controller?.showHome();
        });
        this._mbButton('↻ Restart Level', 'secondary', () => {
            this._close();
            this.controller?.resetCurrent();
        });
        this._mbButton(s.muted ? '🔇 Sound: Off' : '🔊 Sound: On', 'secondary', () => {
            this.controller?.toggleMute();
        });
        this._mbButton('▶ Resume', 'secondary', () => {
            this._close();
            this.controller?.setPaused(false);
        });
    }

    private _buildHint(): void {
        this._mbTitle('Hints');
        this._mbText('Highlights the next slice.', 13, '#664e76', 24);
        this._mbButton('Watch Ad (+5 Hints)', 'gold', () => {
            this._close();
            void this.controller?.triggerHint('ad');
        });
        this._mbButton('Cancel', 'secondary', () => this._close());
    }

    private _buildTutorial(): void {
        this._mbTitle('Auto Solve');
        this._mbText('Step-by-step demo (unranked).', 13, '#664e76', 24);
        this._mbButton('Watch Ad', 'gold', () => {
            this._close();
            void this.controller?.triggerTutorial();
        });
        this._mbButton('Cancel', 'secondary', () => this._close());
    }

    private _buildWin(): void {
        const s = this._state!;
        const u = this._u;
        if (s.assistedSolve) {
            this._mbTitle('Tutorial Complete');
            this._mbText(
                'Step-by-step solve tutorial finished!\nTutorial runs do not count toward stars or global rankings.',
                14,
                '#664e76',
                52,
            );
            this._mbButton('Try It Yourself', 'primary', () => {
                this._close();
                this.controller?.resetCurrent();
            });
            this._mbButton('Back to Home', 'secondary', () => {
                this._close();
                this.controller?.showHome();
            });
            return;
        }

        const stars = s.playMode === 'level' && s.level ? computeStars(s.moves, s.level) : 3;
        this._mbTitle('Jelly Solved!');
        const starsNode = this._uNode(this._mb!.card, 'Stars', this._mb!.w - 40 * u, 52 * u);
        const starSpacing = 54 * u;
        for (let i = 0; i < 3; i++) {
            const earned = i < stars;
            const sz = i === 1 ? 50 * u : 42 * u;
            const yOff = i === 1 ? 4 * u : -2 * u;
            JellyUIAtlas.mountIcon(
                starsNode,
                'icon_star',
                sz,
                sz,
                (i - 1) * starSpacing,
                yOff,
                earned ? Color.WHITE : new Color(180, 170, 200, 110),
            );
        }
        this._mbAdd(starsNode, 52 * u, 8);

        if (s.playMode === 'challenge') {
            const best = s.bestRecords[s.challengeSize];
            this._mbText(
                best
                    ? `Personal best on this device: ${formatDurationMs(best.timeMs)} · ${best.moves} moves`
                    : 'Challenge result saved on this device.',
                14,
                C.purple,
                34,
            );
        } else if (s.lastDailyRewardLabel) {
            this._mbText(s.lastDailyRewardLabel, 14, C.purple, 24);
        }

        this._mbText(
            `Time: ${formatDurationMs(s.elapsedMs)} · ${s.moves} moves`,
            14,
            '#664e76',
            24,
        );

        if (s.lastPlayerMoveCount > 0) {
            this._mbButton(`Watch Replay (${s.lastPlayerMoveCount} moves)`, 'secondary', () => {
                this._close();
                this.controller?.replayLastSolve(() => {
                    this._modal = 'win';
                    this._rebuildModal();
                });
            });
        }
        if (s.playMode === 'challenge') {
            this._mbButton('Global Leaderboard', 'secondary', () => this._open('leaderboard'));
        }
        this._mbButton(
            s.playMode === 'level' && s.level && s.level.id < TOTAL_LEVELS ? 'Next Level' : 'Play Again',
            'primary',
            () => {
                this._close();
                if (s.playMode === 'level' && s.level && s.level.id < TOTAL_LEVELS) {
                    this.controller?.startLevel(s.level.id + 1);
                } else {
                    this.controller?.resetCurrent();
                }
            },
        );
    }

    private _buildLeaderboard(): void {
        const s = this._state!;
        const u = this._u;
        const mb = this._mb!;
        this._mbHeader('Leaderboard', this._closeButton());

        const tabsW = mb.w - 40 * u;
        const tabW = (tabsW - 4 * 5 * u) / 5;
        const tabs = this._uNode(mb.card, 'LbTabs', tabsW, 30 * u);
        CHALLENGE_SIZES.forEach((sz, i) => {
            const active = this._lbSize === sz;
            const b = this._button(
                tabs,
                `Tab_${sz}`,
                tabW,
                30 * u,
                12 * u,
                active ? C.purple : '#f0e8f8',
                `${sz}×${sz}`,
                active ? hex(C.white) : hex(C.dark),
                13,
                () => {
                    this._lbSize = sz;
                    this._rebuildModal();
                },
            );
            b.node.setPosition(-tabsW / 2 + tabW / 2 + i * (tabW + 5 * u), 0, 0);
        });
        this._mbAdd(tabs, 30 * u, 12);

        const rowCount = 6;
        const rowH = 28 * u;
        const rowsH = rowCount * (rowH + 5 * u);
        const rowsNode = this._uNode(mb.card, 'Rows', tabsW, rowsH);
        const renderRows = (entries: Array<{
            rank: number;
            name: string;
            region: string;
            timeMs: number;
            moves: number;
            isPlayer?: boolean;
        }>, emptyText: string) => {
            rowsNode.removeAllChildren();
            if (entries.length === 0) {
                this._label(rowsNode, emptyText, 12, hex('#846d91'), tabsW - 24 * u, rowsH, false);
                return;
            }
            const nameW = Math.max(80 * u, tabsW - 178 * u);
            entries.slice(0, 6).forEach((e, idx) => {
                const row = this._surface(
                    rowsNode,
                    `Row_${idx}`,
                    tabsW,
                    rowH,
                    12 * u,
                    e.isPlayer ? '#ede3ff' : '#f7f3fb',
                );
                row.setPosition(0, rowsH / 2 - rowH / 2 - idx * (rowH + 5 * u), 0);
                this._label(row, `#${e.rank}`, 12, hex(C.purple), 34 * u, rowH, true, 'left', true).node.setPosition(
                    -tabsW / 2 + 24 * u,
                    0,
                    0,
                );
                this._label(
                    row,
                    `${e.name} (${e.region})`,
                    12,
                    hex(C.ink),
                    nameW,
                    rowH,
                    false,
                    'left',
                    true,
                ).node.setPosition(-tabsW / 2 + 46 * u + nameW / 2, 0, 0);
                this._label(
                    row,
                    `${formatDurationMs(e.timeMs)} · ${e.moves}m`,
                    12,
                    hex(C.ink),
                    118 * u,
                    rowH,
                    true,
                    'left',
                    true,
                ).node.setPosition(tabsW / 2 - 64 * u, 0, 0);
            });
        };
        renderRows([], 'Loading…');
        this._mbAdd(rowsNode, rowsH, 12);

        fetchGlobalLeaderboard(this._lbSize, s.playerId).then((live) => {
            if (this._modal !== 'leaderboard' || !rowsNode.isValid) return;
            renderRows(
                live.entries,
                live.isLive ? 'No scores yet' : 'Offline',
            );
        });

        if (s.bestRecords[this._lbSize]) {
            const size = this._lbSize;
            this._mbText('Post your best time, moves, region and game ID publicly as Player.', 12, '#664e76', 40);
            let posting = false;
            this._mbButton('Post My Best', 'secondary', async () => {
                if (posting) return;
                posting = true;
                const ok = await this.controller?.postPersonalBest(size);
                posting = false;
                if (this._modal !== 'leaderboard' || this._lbSize !== size || !rowsNode.isValid) return;
                if (ok) this._rebuildModal();
                this._flashToast(ok ? 'Score posted' : 'Could not post. Try again later.');
            });
        }
        this._mbButton(`Start ${this._lbSize}×${this._lbSize} Race`, 'primary', () => {
            this._close();
            this.controller?.startChallenge(this._lbSize);
        });
    }

    private _buildLevels(): void {
        const s = this._state!;
        const u = this._u;
        const mb = this._mb!;
        this._mbTitle(`Select Level (1–${TOTAL_LEVELS})`);

        const cols = 5;
        const gap = 8 * u;
        const gridW = mb.w - 40 * u;
        const cellW = (gridW - gap * 4) / cols;
        const cellH = 44 * u;
        const rows = Math.ceil(TOTAL_LEVELS / cols);
        for (let r = 0; r < rows; r++) {
            const rowNode = this._uNode(mb.card, 'LvlRow', gridW, cellH);
            for (let c = 0; c < cols; c++) {
                const id = r * cols + c + 1;
                if (id > TOTAL_LEVELS) break;
                const unlocked = id <= s.unlockedLevel;
                const stars = s.levelStars[id] ?? 0;
                const cell = this._button(
                    rowNode,
                    `Lvl_${id}`,
                    cellW,
                    cellH,
                    12 * u,
                    unlocked ? '#f0e8f8' : '#ececef',
                    `${id}  ${unlocked ? '★'.repeat(stars) || '·' : '🔒'}`,
                    unlocked ? hex(C.dark) : hex('#9a9aa6'),
                    11,
                    () => {
                        if (!unlocked) return;
                        this._close();
                        this.controller?.startLevel(id);
                    },
                );
                cell.node.setPosition(-gridW / 2 + cellW / 2 + c * (cellW + gap), 0, 0);
            }
            this._mbAdd(rowNode, cellH, gap);
        }
        this._mbButton('Close', 'secondary', () => this._close());
    }
}
