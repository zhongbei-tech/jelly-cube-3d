import { GameData } from '../GameData';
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
    Vec3,
    tween,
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
import { computeStars, goalText, HINTS_PER_VIDEO, TOTAL_LEVELS } from '../core/JellyLevels';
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
    | 'free'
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
    private _guideNode!: Node;
    private _trailTime = 0;
    private _confetti!: Graphics;
    private _celebrateTime = 3;
    private _goalLabel!: Label;
    private _instruction!: Label;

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
        GameData.start();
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

    update(dt: number): void {
        if (this._celebrateTime < 2.2) {
            this._celebrateTime += dt;
            this._drawConfetti(this._celebrateTime);
        }
        if (this._state && !this._state.onHome && !this._state.solved && this.controller) {
            const tStr = formatDurationMs(this.controller.getCurrentElapsedMs());
            this._setSubLabel(this._state, tStr);
            const arrow = this._modal === 'none' && this._state.guiding ? this.controller.guideSwipe() : null;
            if (!arrow) {
                this._guideNode.active = false;
                this._trailTime = 0;
            } else {
                this._guideNode.active = true;
                this._guideNode.setPosition(arrow.x * this._w, arrow.y * this._h, 0);
                this._guideNode.angle = arrow.angle;
                this._trailTime = (this._trailTime + dt) % 1.65;
                this._drawSwipe(this._trailTime);
            }
        }
    }

    private _onStateChanged(state: GameUIState): void {
        const wasSolved = this._state?.solved ?? false;
        this._state = state;
        if (!state.solved) {
            if (this._celebrateTime < 2.2) this._confetti.clear();
            this._celebrateTime = 3;
            this._winShowcaseToken++;
            this._winShowcaseActive = false;
        } else if (state.solved && !wasSolved) {

            this._modal = 'none';
            this._startWinShowcase(state);
        }
        this._refreshHUD();
    }

    private _startWinShowcase(state: GameUIState): void {
        const token = ++this._winShowcaseToken;
        this._winShowcaseActive = true;
        if (!state.assistedSolve) this._celebrateTime = 0;
        this._toastNode.active = false;
        const finish = () => {
            if (token !== this._winShowcaseToken) return;
            this._winShowcaseActive = false;
            this._modal = 'win';
            this._refreshHUD();
        };

        this.scheduleOnce(finish, 0.9);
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
        this._confetti = this._uNode(this.node, 'Confetti', this._w, this._h).addComponent(Graphics);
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

        const topY = H / 2 - insetTop - 32 * u;
        this._button(this._homeRoot, 'HomeMenu', 88*u, 42*u, 21*u, C.white,
            'Menu', hex(C.purple), 15, () => this._open('menu')).node.setPosition(left+44*u, topY, 0);
        this._button(this._homeRoot, 'LevelMap', 88*u, 42*u, 21*u, C.white,
            'Levels', hex(C.purple), 15, () => this._open('levels')).node.setPosition(right-44*u, topY, 0);
        const available = topY - H * 0.218 - 28*u;
        const logoH = Math.min(136*u, available * 0.9, W*0.364);
        JellyUIAtlas.mountIcon(this._homeRoot, 'logo_title', logoH * 1.76, logoH, 0,
            topY - 22*u - available * 0.5);

        // Floating action buttons (no heavy tray box — keeps the 3D jelly cube airy & modern)
        const cardH = 132 * u;
        const cardY = -H / 2 + Math.max(26 * u, insetBottom + 16 * u) + cardH / 2;
        const card = this._uNode(this._homeRoot, 'HomeActions', cardW, cardH);
        card.setPosition(0, cardY, 0);

        const innerW = Math.min(cardW * 0.96, 410 * u);
        const top = cardH / 2;
        const cta = this._button(
            card,
            'HomePlay',
            innerW,
            64 * u,
            32 * u,
            C.purple,
            'Play Level 1',
            hex(C.white),
            21,
            () => this.controller?.startLevel(this._state?.unlockedLevel ?? 1),
            { gradientTo: C.purple2, bold: true, icon: 'icon_play', iconSize: 29 },
        );
        cta.node.setPosition(0, top - 32 * u, 0);
        this._homePlay = cta.label;

        const row2Y = top - 64 * u - 14 * u - 25 * u;
        const gap2 = 12 * u;
        const w2 = (innerW - gap2) / 2;
        const daily = this._button(
            card,
            'HomeDaily',
            w2,
            50 * u,
            23 * u,
            '#ffffff',
            'Daily',
            hex(C.dark),
            15,
            () => this.controller?.startDailyChallenge(),
            { icon: 'icon_calendar', iconSize: 22 },
        );
        daily.node.setPosition(-(w2 + gap2) / 2, row2Y, 0);
        this._homeDaily = daily.label;

        this._button(
            card,
            'HomeRanks',
            w2,
            50 * u,
            23 * u,
            '#ffffff',
            'Race',
            hex(C.dark),
            15,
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

        this._surface(this._gameRoot, 'ScoreCard', levelW + 8*u, 58*u, 22*u, C.white)
            .setPosition(0, topY, 0);
        const lvlNode = this._uNode(this._gameRoot, 'LevelPill', levelW, 28 * u);
        lvlNode.setPosition(0, topY + 9 * u, 0);
        this._titleLabel = this._label(
            lvlNode,
            'Level 1',
            19,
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
            13,
            hex(C.ink2),
            200 * u,
            20 * u,
            true,
            'center',
            true,
        );
        this._subLabel.node.setPosition(0, topY - 12 * u, 0);

        // Floating 3D jelly action buttons directly at bottom (no heavy outer tray box)
        const dockW = Math.min(W * 0.90, 480 * u);
        this._goalLabel = this._label(this._gameRoot, '', 18, hex(C.dark), barW, 34*u, true, 'center', true);
        this._goalLabel.node.setPosition(0, topY - 60*u, 0);
        this._goalLabel.enableOutline = true;
        this._goalLabel.outlineWidth = 2*u;
        this._goalLabel.outlineColor = hex(C.white, 215);

        // Hollow start marker and outlined arrow, projected onto the target slice.
        this._guideNode = this._uNode(this._gameRoot, 'Swipe', 144*u, 44*u);
        this._guideNode.addComponent(Graphics);
        this._guideNode.active = false;

        const dockH = 51 * u;
        const dock = this._uNode(this._gameRoot, 'BottomDock', dockW, dockH);
        dock.setPosition(
            0,
            -H / 2 + Math.max(24 * u, this._insetBottom + 14 * u) + dockH / 2,
            0,
        );
        this._bottomDock = dock;
        this._instruction = this._label(dock, '', 16, hex(C.white), dockW, 34*u, true, 'center', true);
        this._instruction.node.setPosition(0, 57*u, 0);
        this._instruction.enableOutline = true;
        this._instruction.outlineColor = hex('#45218d', 195);
        this._instruction.outlineWidth = 1.6*u;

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
            15,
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
            15,
            () => {
                if (this._state?.lesson || this._state?.correction || this._state?.guiding || (this._state?.hints ?? 0) > 0) {
                    this.controller?.triggerHint();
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
            '#ffffff',
            'Learn',
            hex(C.purple),
            15,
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
        if (!this.controller?.rotateMode && this._rotateOn) {
            this._rotateOn = false;
            if (this.controller) this.controller.rotateMode = false;
            this._paintRotateButton();
        }
        this._lastOnHome = s.onHome;
        this._homePlay.string = s.unlockedLevel === 1 ? 'Start Playing' : `Play Level ${s.unlockedLevel}`;
        this._homeDaily.string = s.dailyDoneToday ? 'Daily Done' : 'Daily Puzzle';
        this._goalLabel.string = s.solved ? (s.replaying ? 'Your replay' : 'Solved!') : goalText(s.level?.goal ?? 'solved');
        this._instruction.string = this._rotateOn ? 'Drag to look around · Tap rotate to play'
            : s.guiding && s.correction ? 'Swipe back or tap Undo · Free'
            : s.guiding && s.turnsLeft ? `Follow the light · Step ${3 - s.turnsLeft} of 2`
            : s.guiding ? 'Follow the light with your finger'
            : s.lesson ? (s.level?.id === 2 ? 'Which column will match the colors?' : 'Try a turn or tap Guide for help')
            : s.playMode === 'level' && s.level ? `Earn 3 stars in ${s.level.parMoves} ${s.level.parMoves === 1 ? 'move' : 'moves'}`
            : 'Swipe a row or column to turn it';
        if (!s.guiding || s.solved) this._guideNode.active = false;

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
            this._hintBtnLabel.string = s.lesson ? 'Guide' : s.correction ? 'Fix free' : s.turnsLeft ? 'Guide' : s.hints > 0 ? `Hint (${s.hints})` : 'Hints';
        }
        const showingShowcase = !s.onHome && (this._winShowcaseActive || s.replaying);
        if (this._bottomDock) this._bottomDock.active = !showingShowcase && !s.solved;
        if (this._skipReplayBtn) this._skipReplayBtn.active = showingShowcase;


        if (s.toast) this._flashToast(s.toast);

        if (this._modal !== 'none') this._rebuildModal();
    }

    // ------------------------------------------------------------------ modal
    private _toggleRotate(): void {
        this._rotateOn = !this._rotateOn;
        if (this.controller) this.controller.rotateMode = this._rotateOn;
        this._paintRotateButton();
        this._refreshHUD();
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
            onHome ? -this._h * 0.235 : this._h / 2 - this._insetTop - 131 * this._u,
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
        for (const child of [...this._modalRoot.children]) child.destroy();
        this._modalRoot.removeAllChildren();
        this._mb = null;
        if (this.controller) this.controller.uiBlocking = this._modal !== 'none';
        if (this._modal === 'none' || !this._state) return;

        const u = this._u;
        const backdrop = this._uNode(this._modalRoot, 'Backdrop', this._w, this._h);
        const g = backdrop.addComponent(Graphics);
        g.fillColor = hex('#251050', this._modal === 'win' ? 65 : 112);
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
            case 'free':
                this._buildFree();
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
        const room = this._h - this._insetTop - this._insetBottom - 20*u;
        const scale = Math.min(1, room/H);
        mb.card.setScale(scale, scale, 1);
        mb.card.setPosition(0, (this._insetBottom - this._insetTop) / 2, 0);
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
        this._mbHeader('Menu', this._closeButton());
        this._mbButton('Free Play', 'primary', () => this._open('free'));
        this._mbButton(this._state?.muted ? 'Sound Off' : 'Sound On', 'secondary', () => this.controller?.toggleMute());
        this._mbButton('Share Game', 'secondary', () => {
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
        this._mbButton(GameData.available ? 'Privacy & Data' : 'Privacy Policy', 'secondary', () => {
            const policy = SITE + '/privacy/';
            if (!GameData.manage(policy)) sys.openURL(policy);
        });
    }

    private _buildFree(): void {
        this._mbHeader('Free Play', this._closeButton());
        this._mbText('Pick a cube and solve at your own pace.', 14, C.ink2, 40);
        const u = this._u, mb = this._mb!;
        const w = (mb.w - 60*u)/3;
        for (let r = 0; r < 3; r++) {
            const row = this._uNode(mb.card, 'Sizes', mb.w, 48*u);
            for (let c = 0; c < 3; c++) {
                const n = 2 + r*3 + c;
                this._button(row, 'Size', w, 48*u, 16*u, C.white, `${n}×${n}`, hex(C.purple), 16,
                    () => { this._close(); this.controller?.startFreePlay(n); })
                    .node.setPosition((c-1)*(w+10*u),0,0);
            }
            this._mbAdd(row, 48*u);
        }
    }

    /** QA hook used by JellyBootstrap launch arguments. */
    debugOpen(kind: string): void {
        if (!this._state) {
            this.scheduleOnce(() => this.debugOpen(kind), 0.2);
            return;
        }
        if (
            kind === 'menu' || kind === 'free' ||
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
        this._mbButton('Home', 'secondary', () => {
            this._close();
            this.controller?.showHome();
        });
        this._mbButton('Restart', 'secondary', () => {
            this._close();
            this.controller?.resetCurrent();
        });
        this._mbButton(s.muted ? 'Sound Off' : 'Sound On', 'secondary', () => {
            this.controller?.toggleMute();
        });
        this._mbButton('Resume', 'primary', () => {
            this._close();
            this.controller?.setPaused(false);
        });
    }

    private _drawSwipe(t: number): void {
        const u = this._u, g = this._guideNode.getComponent(Graphics)!;
        g.clear();
        const f = Math.min(1, Math.max(0, (t-0.22)/0.98));
        const x = f*f*(3-2*f)*74;
        const opacity = Math.min(1, (1.65-t)*4);
        const disc = (cx: number, radius: number, color: string, alpha: number) => {
            g.fillColor = hex(color, Math.floor(alpha * opacity));
            g.circle(cx*u, 0, radius*u);
            g.fill();
        };
        for (let i=0; i<12; i++) {
            const k=i/12;
            disc(x*k, 1+3*k, '#6936da', 50);
            disc(x*k, 0.9+2*k, '#fff6aa', 90+145*k);
        }
        disc(0, 4, C.white, 220);
        disc(x, 18, '#6038bb', 40);
        disc(x, 14, '#fff7be', 118);
        disc(x, 10.5, '#8040ca', 170);
        disc(x, 9, C.white, 255);
        disc(x, 6.2, '#ffbf33', 255);
        disc(x-1, 3, '#ffed96', 255);
    }

    private _drawConfetti(t: number): void {
        const g = this._confetti, u = this._u;
        g.clear();
        if (t >= 2.2) return;
        const colors = ['#ffe65e','#ff5582','#ffffff','#1cecd5','#ffab32','#ad79ff'];
        for (let i=0; i<68; i++) {
            const age = t - (i%7)*0.039;
            if (age < 0) continue;
            const side = i%2 ? 1 : -1;
            const x = side*this._w*(0.46 - (0.08 + (i*17%37)*0.013)*age);
            const y = this._h*(-0.18 + (0.85 + (i*13%31)*0.018)*age - 0.77*age*age);
            if (Math.abs(y)>this._h*0.52) continue;
            const a = i*4.1+age*(5+i%11);
            const dx = Math.cos(a)*5*u, dy = Math.sin(a)*5*u;
            const k = 0.15+0.4*Math.abs(Math.cos(a*0.74));
            g.fillColor = hex(colors[i%6], Math.round(255*Math.min(1,(2.2-t)*2)));
            g.moveTo(x+dx-dy*k, y+dy+dx*k);
            g.lineTo(x-dx-dy*k, y-dy+dx*k);
            g.lineTo(x-dx+dy*k, y-dy-dx*k);
            g.lineTo(x+dx+dy*k, y+dy-dx*k);
            g.close();
            g.fill();
        }
    }

    private _buildHint(): void {
        this._mbTitle('More hints');
        this._mbText('Each hint guides up to two turns. Undo and demos are free.', 15, C.ink2, 62);
        this._mbButton(`Watch video ad for ${HINTS_PER_VIDEO} hints`, 'gold', () => {
            this._close();
            void this.controller?.refillHints();
        });
        this._mbButton('Keep playing', 'secondary', () => this._close());
    }

    private _buildTutorial(): void {
        this._mbTitle('How to play');
        this._mbText(goalText(this._state?.level?.goal ?? 'solved'), 16, C.purple, 38);
        this._mbText('Swipe a row or column to turn it. Tap the rotate button to look around, then tap again to resume.', 15, C.ink2, 84);
        this._mbText('Hints guide two turns. Fix free helps you retrace a move. The demo earns no stars or race time.', 14, C.ink2, 76);
        this._mbButton('Keep playing', 'primary', () => this._close());
        this._mbButton('Watch free demo', 'secondary', () => {
            this._close();
            this.controller?.triggerTutorial();
        });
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
        this._mbTitle(s.playMode === 'level' ? `Level ${s.level!.id} Complete!` : 'Jelly Solved!', 22);
        const starsNode = this._uNode(this._mb!.card, 'Stars', this._mb!.w - 40 * u, 52 * u);
        const starSpacing = 54 * u;
        for (let i = 0; i < 3; i++) {
            const earned = i < stars;
            const sz = i === 1 ? 50 * u : 42 * u;
            const yOff = i === 1 ? 4 * u : -2 * u;
            const star = JellyUIAtlas.mountIcon(
                starsNode,
                'icon_star',
                sz,
                sz,
                (i - 1) * starSpacing,
                yOff,
                earned ? Color.WHITE : new Color(180, 170, 200, 110),
            );
            if (earned) {
                star.setScale(0.01,0.01,1);
                tween(star).delay(i*0.13)
                    .to(0.26, { scale: new Vec3(1,1,1) }, {easing: 'backOut'}).start();
            }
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
            `${formatDurationMs(s.elapsedMs)}   ·   ${s.moves} ${s.moves === 1 ? 'move' : 'moves'}`,
            14,
            '#664e76',
            24,
        );

        if (s.lastPlayerMoveCount > 0) {
            this._mbButton('Watch Replay', 'secondary', () => {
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
        this._mbTitle('Choose a level');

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
                    id === s.unlockedLevel ? C.purple : unlocked ? C.white : '#ececef',
                    stars ? `${id} ${'★'.repeat(stars)}` : `${id}`,
                    id === s.unlockedLevel ? hex(C.white) : unlocked ? hex(C.dark) : hex('#9a9aa6'),
                    15,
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
