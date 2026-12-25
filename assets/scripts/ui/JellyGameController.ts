import { GameData } from '../GameData';
// Jelly Cube 3D — Main Cocos Game Controller (Input, Modes, Timer, Replay, & Ads)

import {
    _decorator,
    Camera,
    Component,
    EventMouse,
    EventTouch,
    Input,
    input,
    screen,
    Vec2,
    Vec3,
} from 'cc';
import { JellyCube, JellyMove, PatternGoal } from '../core/JellyEngine';
import {
    ChallengeSize,
    getCheckInReward,
    getDailyStreakReward,
    scrambleStepsForChallenge,
    submitGlobalScore,
} from '../core/JellyLeaderboard';
import {
    isLesson,
    lessonDelay,
    TURNS_PER_HINT,
    HINTS_PER_VIDEO,
    computeStars,
    getDailyChallengeDef,
    getLevelDef,
    JellyLevelDef,
    setupCubeForLevel,
    TOTAL_LEVELS,
} from '../core/JellyLevels';
import {
    JellySaveData,
    loadSaveData,
    persistSaveData,
    todayDateKey,
} from '../core/JellyStorage';
import { JellyAudio } from '../platform/JellyAudio';
import { PlatformBridge } from '../platform/PlatformBridge';
import { JellyCameraRig } from '../view/JellyCameraRig';
import { CubieHit, JellyCubeView } from '../view/JellyCubeView';

const { ccclass, property } = _decorator;

export type JellyPlayMode = 'level' | 'daily' | 'challenge' | 'free';

export interface GameUIState {
    onHome: boolean;
    playMode: JellyPlayMode;
    level: JellyLevelDef | null;
    challengeSize: ChallengeSize;
    freeSize: number;
    moves: number;
    elapsedMs: number;
    canUndo: boolean;
    solved: boolean;
    replaying: boolean;
    assistedSolve: boolean;
    hints: number;
    unlockedLevel: number;
    levelStars: Record<number, number>;
    bestRecords: JellySaveData['bestRecords'];
    dailyStreak: number;
    dailyDoneToday: boolean;
    lastDailyRewardLabel: string;
    playerId: string;
    playerName: string;
    lastPlayerMoveCount: number;
    lesson: boolean;
    guiding: boolean;
    correction: boolean;
    turnsLeft: number;
    muted: boolean;
    toast: string;
}

type StateListener = (state: GameUIState) => void;

interface ActiveDrag {
    startScreen: Vec2;
    hit: CubieHit;
    lockedAxis: number;
    lockedCoord: number;
    screenAxisDir: Vec2;
    angleDeg: number;
}

@ccclass('JellyGameController')
export class JellyGameController extends Component {
    @property(JellyCubeView)
    cubeView: JellyCubeView | null = null;

    @property(JellyCameraRig)
    cameraRig: JellyCameraRig | null = null;

    @property(Camera)
    camera: Camera | null = null;

    private _cube = new JellyCube(3);
    private _save: JellySaveData = loadSaveData();
    private _onHome = true;
    private _guide: JellyMove | null = null;
    private _homeTime = 0;
    private _adPending = false;
    private _turnsLeft = 0;
    private _lessonWait = 0;

    private _planLesson(): void {
        if (!this.lesson || this._solved || this._autoSolving) return;
        this._lessonWait = this._cube.correction() ? 0 : lessonDelay(this._currentLevel.id, this._cube.playerMoveCount);
        if (!this._lessonWait) this._showGuide();
    }

    private get lesson(): boolean {
        return this._playMode === 'level' && isLesson(this._currentLevel.id);
    }

    private _showGuide(): void {
        this._lessonWait = 0;
        this._guide = this._cube.correction() ?? this._cube.hintNextMove();
        if (this._guide) this.cubeView?.playHintMotion(this._guide);
    }

    /** Use the same world-space tangent as the drag recognizer. Normalized
     * screen coordinates stay aligned after a camera orbit or a size change. */
    guideSwipe(): { x: number; y: number; angle: number } | null {
        const m = this._guide, cam = this.camera;
        if (!m || !cam || this._drag || this.rotateMode || this._orbiting) return null;
        const v = cam.node.worldPosition;
        const pos = [v.x, v.y, v.z];
        const a = (m.axis + 1) % 3, b = (m.axis + 2) % 3;
        const face = Math.abs(pos[a]) > Math.abs(pos[b]) ? a : b;
        const p = [0, 0, 0], n = [0, 0, 0], axis = [0, 0, 0];
        p[m.axis] = m.coordinates[0] * 0.52;
        n[face] = Math.sign(pos[face]);
        p[face] = n[face] * (this._cube.size * 0.52 - 0.02);
        axis[m.axis] = Math.sign(m.quarterTurns);
        const dir = Vec3.cross(new Vec3(), new Vec3(...axis), new Vec3(...n));
        // Start partway across the row so the swipe has room to travel.
        const anchor = Vec3.scaleAndAdd(new Vec3(), new Vec3(...p), dir, -0.48);
        const from = cam.worldToScreen(anchor);
        const to = cam.worldToScreen(Vec3.add(new Vec3(), anchor, dir));
        const size = screen.windowSize;
        return { x: from.x / size.width - 0.5, y: from.y / size.height - 0.5,
            angle: Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI };
    }
    private _playMode: JellyPlayMode = 'level';
    private _currentLevel: JellyLevelDef = getLevelDef(1);
    private _challengeSize: ChallengeSize = 3;
    private _freeSize = 3;
    private _solved = false;
    private _paused = false;
    private _assistedSolve = false;
    private _autoSolving = false;
    private _replaying = false;
    private _replaySeq = 0;
    private _replayIdx = 0;
    private _replayOnComplete: (() => void) | null = null;
    private _toast = '';
    private _lastDailyRewardLabel = '';
    private _lastScrambleMoves: JellyMove[] = [];
    private _lastPlayerMoves: JellyMove[] = [];

    private _runStartMs: number | null = null;
    private _elapsedMs = 0;

    /** Set by the HUD while a modal covers the cube. */
    uiBlocking = false;
    /** Camera-drag mode: true while the rotate toggle is on. */
    rotateMode = false;

    private _drag: ActiveDrag | null = null;
    private _orbiting = false;
    private _lastTouch = new Vec2();
    private _listeners = new Set<StateListener>();

    start(): void {
        // cubeView/cameraRig are assigned by JellyBootstrap right after
        // addComponent; start runs after that wiring.
        JellyAudio.setMuted(this._save.muted);
        this.showHome();
        this._autoDailyCheckIn();
    }

    onEnable(): void {
        input.on(Input.EventType.TOUCH_START, this._onTouchStart, this);
        input.on(Input.EventType.TOUCH_MOVE, this._onTouchMove, this);
        input.on(Input.EventType.TOUCH_END, this._onTouchEnd, this);
        input.on(Input.EventType.TOUCH_CANCEL, this._onTouchEnd, this);
        input.on(Input.EventType.MOUSE_WHEEL, this._onMouseWheel, this);
    }

    onDisable(): void {
        input.off(Input.EventType.TOUCH_START, this._onTouchStart, this);
        input.off(Input.EventType.TOUCH_MOVE, this._onTouchMove, this);
        input.off(Input.EventType.TOUCH_END, this._onTouchEnd, this);
        input.off(Input.EventType.TOUCH_CANCEL, this._onTouchEnd, this);
        input.off(Input.EventType.MOUSE_WHEEL, this._onMouseWheel, this);
    }

    update(dt: number): void {
        if (this._lessonWait > 0 && !this.uiBlocking && !this._drag && !this.rotateMode &&
            !this._paused && !this._solved && !this._onHome && !this._autoSolving) {
            this._lessonWait -= dt;
            if (this._lessonWait <= 0) {
                this._showGuide();
                this._emit();
            }
        }
        if (this._onHome && !this._orbiting && this.cameraRig) {
            this._homeTime += dt;
            this.cameraRig.orbitBy(dt * 12 * Math.cos(this._homeTime * 0.8), 0);
        }
    }

    subscribe(fn: StateListener): () => void {
        this._listeners.add(fn);
        fn(this.getUIState());
        return () => this._listeners.delete(fn);
    }

    getCurrentElapsedMs(): number {
        if (this._runStartMs !== null && !this._solved && !this._paused) {
            return Date.now() - this._runStartMs;
        }
        return this._elapsedMs;
    }

    getUIState(): GameUIState {
        const today = todayDateKey();
        return {
            onHome: this._onHome,
            playMode: this._playMode,
            level: this._playMode === 'level' || this._playMode === 'daily' ? this._currentLevel : null,
            challengeSize: this._challengeSize,
            freeSize: this._freeSize,
            moves: this._solved ? this._lastPlayerMoves.length : this._cube.playerMoveCount,
            elapsedMs: this.getCurrentElapsedMs(),
            canUndo: this._cube.canUndo && !this._solved,
            solved: this._solved,
            replaying: this._replaying,
            assistedSolve: this._assistedSolve,
            hints: this._save.hints,
            unlockedLevel: this._save.unlockedLevel,
            levelStars: { ...this._save.levelStars },
            bestRecords: { ...this._save.bestRecords },
            dailyStreak: this._save.dailyStreak,
            dailyDoneToday: this._save.dailyCompletedDate === today,
            lastDailyRewardLabel: this._lastDailyRewardLabel,
            playerId: this._save.playerId,
            playerName: this._save.playerName,
            lastPlayerMoveCount: this._lastPlayerMoves.length,
            lesson: this.lesson,
            guiding: this._guide !== null,
            correction: !this._solved && !this._autoSolving && !!this._cube.correction(),
            turnsLeft: this._turnsLeft,
            muted: this._save.muted,
            toast: this._toast,
        };
    }

    private _emit(toast?: string): void {
        if (toast !== undefined) this._toast = toast;
        const snapshot = this.getUIState();
        this._toast = '';
        for (const fn of this._listeners) fn(snapshot);
    }

    private _autoDailyCheckIn(): void {
        const today = todayDateKey();
        if (this._save.lastCheckInDate === today) return;
        this._save.lastCheckInDate = today;
        this._save.checkInStreak += 1;
        const reward = getCheckInReward(this._save.checkInStreak);
        this._save.hints += reward.hints;
        persistSaveData(this._save);
        this._emit();
    }

    private _resetTimer(): void {
        this._turnsLeft = this._lessonWait = 0;
        this._guide = null;
        this.rotateMode = false;
        this._drag = null;
        this._orbiting = false;
        this._runStartMs = null;
        this._elapsedMs = 0;
        this._paused = false;
    }

    // --------------------------------------------------------- Navigation & Modes
    showHome(): void {
        this._onHome = true;
        this._solved = false;
        this._homeTime = 0;
        this._resetTimer();
        this._autoSolving = false;
        this._replaying = false;
        this._paused = false;
        this._cube = new JellyCube(3);
        setupCubeForLevel(this._cube, getLevelDef(18));
        this.cubeView?.bindCube(this._cube);
        this.cameraRig?.resetView(3, true);
        this._emit('');
    }

    startLevel(levelId: number): void {
        GameData.event('level_start', {level: levelId});
        this._onHome = false;
        this._playMode = 'level';
        const clamped = Math.max(1, Math.min(TOTAL_LEVELS, levelId));
        this._currentLevel = getLevelDef(clamped);
        this._cube = new JellyCube(this._currentLevel.cubeSize);
        setupCubeForLevel(this._cube, this._currentLevel);
        this._solved = false;
        this._assistedSolve = false;
        this._autoSolving = false;
        this._resetTimer();

        this.cubeView?.bindCube(this._cube);
        this.cameraRig?.resetView(this._currentLevel.cubeSize);
        this._planLesson();
        this._emit('');
    }

    startDailyChallenge(): void {
        this._onHome = false;
        this._playMode = 'daily';
        this._currentLevel = getDailyChallengeDef(todayDateKey());
        this._cube = new JellyCube(this._currentLevel.cubeSize);
        setupCubeForLevel(this._cube, this._currentLevel);
        this._solved = false;
        this._assistedSolve = false;
        this._autoSolving = false;
        this._resetTimer();

        this.cubeView?.bindCube(this._cube);
        this.cameraRig?.resetView(this._currentLevel.cubeSize);
        this._emit('');
    }

    startChallenge(size: ChallengeSize): void {
        this._onHome = false;
        this._playMode = 'challenge';
        this._challengeSize = size;
        this._cube = new JellyCube(size);
        this._lastScrambleMoves = this._cube.scramble(scrambleStepsForChallenge(size));
        this._solved = false;
        this._assistedSolve = false;
        this._autoSolving = false;
        this._resetTimer();

        this.cubeView?.bindCube(this._cube);
        this.cameraRig?.resetView(size);
        this._emit(`${size}×${size} Speedrun ready! Twist to start`);
    }

    startFreePlay(size = this._freeSize): void {
        this._onHome = false;
        this._playMode = 'free';
        this._freeSize = size;
        this._cube = new JellyCube(size);
        this._lastScrambleMoves = this._cube.scramble(size === 2 ? 6 : size === 4 ? 14 : size >= 9 ? 20 : 10);
        this._solved = false;
        this._assistedSolve = false;
        this._autoSolving = false;
        this._resetTimer();

        this.cubeView?.bindCube(this._cube);
        this.cameraRig?.resetView(size);
        this._emit('');
    }

    setPaused(paused: boolean): void {
        if (paused && !this._paused && this._runStartMs !== null && !this._solved) {
            this._elapsedMs = Date.now() - this._runStartMs;
            this._paused = true;
        } else if (!paused && this._paused) {
            if (this._runStartMs !== null) {
                this._runStartMs = Date.now() - this._elapsedMs;
            }
            this._paused = false;
        }
        this._emit();
    }

    undoMove(residual?: number): void {
        if (this._solved || this._autoSolving || this._replaying) return;
        const wasCorrecting = !!this._cube.correction() && !!this._guide;
        const inv = this._cube.undo();
        if (!inv) {
            this._emit('Nothing to undo');
            return;
        }
        this.cubeView?.syncImmediate();
        this.cubeView?.animateMove(inv, residual ?? -inv.quarterTurns * 90, 0);
        this._guide = null;
        if (this.lesson) this._planLesson();
        else if (this._turnsLeft || (wasCorrecting && this._cube.correction())) this._showGuide();
        JellyAudio.playSnap(-1);
        PlatformBridge.vibrate('light', this._save.haptics);
        this._emit();
    }

    resetCurrent(): void {
        if (this._playMode === 'level') this.startLevel(this._currentLevel.id);
        else if (this._playMode === 'daily') this.startDailyChallenge();
        else if (this._playMode === 'challenge') this.startChallenge(this._challengeSize);
        else this.startFreePlay(this._freeSize);
    }

    triggerHint(): void {
        if (this._solved || this._autoSolving || this._adPending || !this._cube.hintNextMove()) return;
        if (!this.lesson && !this._guide && !this._cube.correction() && !this._turnsLeft) {
            if (!this._save.hints) return;
            this._turnsLeft = TURNS_PER_HINT;
            this._save.hints--;
            persistSaveData(this._save);
        }
        this.rotateMode = false;
        this._showGuide();
        this._emit('');
    }

    async refillHints(): Promise<void> {
        if (this._adPending || this.lesson || this._autoSolving || this._solved || this._save.hints > 0) return;
        this._adPending = true;
        try {
            const earned = await PlatformBridge.showRewardedAd('hint');
            if (earned) {
                this._save.hints += HINTS_PER_VIDEO;
                persistSaveData(this._save);
                this._emit(`${HINTS_PER_VIDEO} hints added`);
            } else this._emit('No reward yet. Keep playing for free.');
        } catch {
            this._emit('Video unavailable. Try again later.');
        } finally {
            this._adPending = false;
        }
    }

    triggerTutorial(): void {
        if (this._solved || this._autoSolving || this._adPending) return;
        const cube = this._cube;
        this._guide = null;
        this.cubeView?.clearHintMotion();
        this._turnsLeft = this._lessonWait = 0;
        this._assistedSolve = true;
        this._autoSolving = true;
        this._emit('Tutorial running (unranked)');

        const step = () => {
            if (cube !== this._cube || !this._autoSolving || this._solved) return;
            if (this.uiBlocking) {
                this.scheduleOnce(step, 0.2);
                return;
            }
            const next = this._cube.hintNextMove();
            if (!next) {
                this._autoSolving = false;
                return;
            }
            this._applyCommittedMove(next, -next.quarterTurns * 90);
            if (!this._solved && this._autoSolving) {
                this.scheduleOnce(() => step(), 0.75);
            }
        };
        this.scheduleOnce(() => step(), 0.75);
    }

    replayLastSolve(onComplete: () => void): void {
        if (this._replaying || this._lastPlayerMoves.length === 0) return;
        this._replaying = true;
        this._replayOnComplete = onComplete;
        const seq = ++this._replaySeq;
        if (this._playMode === 'level' || this._playMode === 'daily') {
            setupCubeForLevel(this._cube, this._currentLevel);
        } else {
            this._cube.applyPresetScramble(this._lastScrambleMoves);
        }
        this.cubeView?.bindCube(this._cube);

        this._replayIdx = 0;
        const total = this._lastPlayerMoves.length;
        this._emit(`Replaying 0 / ${total}`);

        const step = () => {
            if (!this._replaying || seq !== this._replaySeq) return;
            if (this._replayIdx >= total) {
                this._replaying = false;
                const cb = this._replayOnComplete;
                this._replayOnComplete = null;
                this.cubeView?.triggerSolveBounce();
                JellyAudio.playSolveChord();
                this._emit();
                this.scheduleOnce(() => {
                    if (seq === this._replaySeq) cb?.();
                }, 0.6);
                return;
            }
            const m = this._lastPlayerMoves[this._replayIdx++];
            this._cube.applyMove(m, false);
            this.cubeView?.syncImmediate();
            this.cubeView?.animateMove(m, -m.quarterTurns * 90, 0);
            JellyAudio.playSnap(this._cube.solvedFaceCount());
            this._emit(`Replaying ${this._replayIdx} / ${total}`);
            this.scheduleOnce(() => step(), 0.36);
        };
        this.scheduleOnce(() => step(), 0.36);
    }

    skipReplay(): void {
        this._replaySeq++;
        if (this._replaying) {
            this._replaying = false;
            while (this._replayIdx < this._lastPlayerMoves.length) {
                this._cube.applyMove(this._lastPlayerMoves[this._replayIdx++], false);
            }
            this.cubeView?.syncImmediate();
            this.cubeView?.triggerSolveBounce();
        }
        const cb = this._replayOnComplete;
        this._replayOnComplete = null;
        this._emit();
        cb?.();
    }

    shareGame(): void {
        void PlatformBridge.shareGame(
            'Jelly Cube 3D',
            `I reached Level ${this._save.unlockedLevel} in Jelly Cube 3D!`,
        );
    }

    async postPersonalBest(size: ChallengeSize): Promise<boolean> {
        const record = this._save.bestRecords[size];
        if (!record) return false;
        return submitGlobalScore(size, this._save.playerId, 'Player', record);
    }

    toggleMute(): void {
        this._save.muted = !this._save.muted;
        JellyAudio.setMuted(this._save.muted);
        persistSaveData(this._save);
        this._emit();
    }

    // --------------------------------------------------------- Touch & 3D Gesture
    private _onTouchStart(e: EventTouch): void {
        const loc = e.getLocation();
        this._lastTouch.set(loc.x, loc.y);

        if (this.uiBlocking || this._adPending || this._autoSolving || this._replaying || this._paused) {
            this._orbiting = false;
            return;
        }
        if (this._onHome || this.rotateMode) {
            this._orbiting = true;
            return;
        }

        const hit = this.cubeView?.pickCubelet(loc.x, loc.y) ?? null;
        if (hit && !this._solved) {
            if (this._runStartMs === null) this._runStartMs = Date.now();
            this._drag = {
                startScreen: new Vec2(loc.x, loc.y),
                hit,
                lockedAxis: -1,
                lockedCoord: 0,
                screenAxisDir: new Vec2(1, 0),
                angleDeg: 0,
            };
            return;
        }

        // Play mode: a drag off the cube is ignored so a near miss never
        // spins the camera; the rotate toggle owns camera gestures instead.
        this._orbiting = false;
    }

    private _onTouchMove(e: EventTouch): void {
        const loc = e.getLocation();
        const dx = loc.x - this._lastTouch.x;
        const dy = loc.y - this._lastTouch.y;
        this._lastTouch.set(loc.x, loc.y);

        if (this._orbiting) {
            this.cameraRig?.orbitBy(dx, dy);
            return;
        }

        if (!this._drag || !this.camera) return;

        const totalDx = loc.x - this._drag.startScreen.x;
        const totalDy = loc.y - this._drag.startScreen.y;
        const totalDist = Math.hypot(totalDx, totalDy);
        if (totalDist < 18) return;
        if (this._drag.lockedAxis < 0) {
            this._lockSliceAxis(new Vec2(totalDx, totalDy));
        } else if (totalDist < 80) {
            this._maybeRelock(new Vec2(totalDx, totalDy));
        }

        if (this._drag.lockedAxis >= 0) {
            const totalDx = loc.x - this._drag.startScreen.x;
            const totalDy = loc.y - this._drag.startScreen.y;
            const proj = totalDx * this._drag.screenAxisDir.x + totalDy * this._drag.screenAxisDir.y;
            const fraction = proj / Math.min(screen.windowSize.width, screen.windowSize.height);
            this._drag.angleDeg = Math.max(-90, Math.min(90, fraction * 540));
            this.cubeView?.clearHintMotion();
            this.cubeView?.setInteractiveTurn(
                this._drag.lockedAxis,
                this._drag.lockedCoord,
                this._drag.angleDeg,
            );
        }
    }

    private _onTouchEnd(): void {
        this._orbiting = false;

        if (!this._drag) return;
        const drag = this._drag;
        this._drag = null;
        this.cubeView?.clearInteractiveTurn();

        if (this._guide) this.cubeView?.playHintMotion(this._guide);
        if (drag.lockedAxis < 0) return;

        const travelled = Math.hypot(
            this._lastTouch.x - drag.startScreen.x,
            this._lastTouch.y - drag.startScreen.y,
        );
        if (travelled < 24) {
            this.cubeView?.animateMove(
                { axis: drag.lockedAxis, coordinates: [drag.lockedCoord], quarterTurns: 0 },
                0,
                0,
            );
            return;
        }

        const quarters = Math.round(drag.angleDeg / 90);
        if (quarters !== 0) {
            const move: JellyMove = {
                axis: drag.lockedAxis,
                coordinates: [drag.lockedCoord],
                quarterTurns: quarters,
            };
            const residual = drag.angleDeg - quarters * 90;
            this._applyCommittedMove(move, residual);
        } else {
            this.cubeView?.animateMove(
                { axis: drag.lockedAxis, coordinates: [drag.lockedCoord], quarterTurns: 0 },
                drag.angleDeg,
                0,
            );
        }
    }

    private _onMouseWheel(e: EventMouse): void {
        this.cameraRig?.zoomBy(-e.getScrollY() * 0.005);
    }

    // Two in-plane axes can be dragged on the touched face. Score both by how
    // well the gesture projects onto their screen-space tangents, and only
    // commit to one once the gesture is long and clearly dominant; this is
    // what stops a diagonal flick from picking the wrong axis.
    private _axisScores(dragVec: Vec2): Array<{ axis: number; dir: Vec2; score: number }> {
        const drag = this._drag;
        if (!drag || !this.camera) return [];
        const n = drag.hit.worldNormal;
        const p = drag.hit.worldPoint;
        const originScreen = this.camera.worldToScreen(p);

        const nAxis = Math.abs(n.x) > 0.5 ? 0 : Math.abs(n.y) > 0.5 ? 1 : 2;
        const out: Array<{ axis: number; dir: Vec2; score: number }> = [];
        for (let axis = 0; axis < 3; axis++) {
            if (axis === nAxis) continue;
            const axisV = new Vec3(axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0);
            const tangent = new Vec3();
            Vec3.cross(tangent, axisV, n);
            const tipWorld = new Vec3(
                p.x + tangent.x * 0.5,
                p.y + tangent.y * 0.5,
                p.z + tangent.z * 0.5,
            );
            const tipScreen = this.camera.worldToScreen(tipWorld);
            const dir = new Vec2(tipScreen.x - originScreen.x, tipScreen.y - originScreen.y);
            const len = dir.length();
            if (len < 0.001) continue;
            dir.multiplyScalar(1 / len);
            out.push({ axis, dir, score: Math.abs(dragVec.x * dir.x + dragVec.y * dir.y) });
        }
        out.sort((a, b) => b.score - a.score);
        return out;
    }

    private _applyAxisLock(pick: { axis: number; dir: Vec2 }): void {
        if (!this._drag) return;
        this._drag.lockedAxis = pick.axis;
        this._drag.lockedCoord = this._drag.hit.cubie.pos.at(pick.axis);
        this._drag.screenAxisDir = pick.dir;
        PlatformBridge.vibrate('light', this._save?.haptics ?? true);
    }

    private _lockSliceAxis(dragVec: Vec2): void {
        const scores = this._axisScores(dragVec);
        if (scores.length === 0) return;
        const [best, second] = scores;
        const dist = dragVec.length();
        const ratio = best.score / Math.max(0.001, second?.score ?? 0);
        // Short gesture: needs a clear winner. Longer gesture: accept the best.
        if (ratio < 1.25 && dist < 42) return;
        this._applyAxisLock(best);
    }

    private _maybeRelock(dragVec: Vec2): void {
        if (!this._drag || this._drag.lockedAxis < 0) return;
        const locked = this._drag.lockedAxis;
        const scores = this._axisScores(dragVec);
        const best = scores[0];
        if (!best || best.axis === locked) return;
        const current = scores.find((x) => x.axis === locked);
        if (!current) return;
        // Let a deliberate change of direction win before the turn commits.
        if (best.score > current.score * 1.6 && best.score > 26) {
            this._applyAxisLock(best);
        }
    }

    private _applyCommittedMove(move: JellyMove, residualAngleDeg: number): void {
        if (this._runStartMs === null) {
            this._runStartMs = Date.now();
        }
        const guide = this._guide;
        const followed = guide && guide.axis === move.axis && guide.coordinates[0] === move.coordinates[0]
            && Math.sign(guide.quarterTurns) === Math.sign(move.quarterTurns);
        if (followed && this._cube.correction()) {
            // A guided correction should leave the same score as tapping Undo.
            this.undoMove(residualAngleDeg);
            return;
        }
        if (followed && this._turnsLeft) this._turnsLeft--;
        this._guide = null;
        this._cube.applyMove(move, true);
        this.cubeView?.syncImmediate();
        this.cubeView?.animateMove(move, residualAngleDeg, 0);
        JellyAudio.playSnap(this._cube.solvedFaceCount());
        PlatformBridge.vibrate('light', this._save.haptics);

        const goal: PatternGoal =
            this._playMode === 'free' || this._playMode === 'challenge'
                ? 'solved'
                : this._currentLevel.goal;
        if (this._cube.matchesGoal(goal)) {
            this._onGoalReached();
        } else {
            if (!this._autoSolving) {
                if (this.lesson) this._planLesson();
                else if (this._turnsLeft || (guide && this._cube.correction())) this._showGuide();
            }
            this._emit('');
        }
    }

    private _onGoalReached(): void {
        this._solved = true;
        this._autoSolving = false;
        this._elapsedMs = this._runStartMs !== null ? Date.now() - this._runStartMs : 0;
        this._lastPlayerMoves = this._cube.getPlayerMoves();
        this._lastDailyRewardLabel = '';

        this.cubeView?.triggerSolveBounce();
        JellyAudio.playSolveChord();
        PlatformBridge.vibrate('success', this._save.haptics);

        if (!this._assistedSolve) {
            if (this._playMode === 'level') {
                const stars = computeStars(this._cube.playerMoveCount, this._currentLevel);
                const prev = this._save.levelStars[this._currentLevel.id] ?? 0;
                if (stars > prev) this._save.levelStars[this._currentLevel.id] = stars;
                if (
                    this._currentLevel.id >= this._save.unlockedLevel &&
                    this._currentLevel.id < TOTAL_LEVELS
                ) {
                    this._save.unlockedLevel = this._currentLevel.id + 1;
                }
            } else if (this._playMode === 'daily') {
                const today = todayDateKey();
                if (this._save.dailyCompletedDate !== today) {
                    this._save.dailyCompletedDate = today;
                    this._save.dailyStreak += 1;
                    const rewardInfo = getDailyStreakReward(this._save.dailyStreak);
                    this._save.hints += rewardInfo.hints;
                    this._lastDailyRewardLabel = rewardInfo.label;
                }
            } else if (this._playMode === 'challenge') {
                const rec = {
                    timeMs: Math.round(this._elapsedMs),
                    moves: this._solved ? this._lastPlayerMoves.length : this._cube.playerMoveCount,
                    date: todayDateKey(),
                };
                const prev = this._save.bestRecords[this._challengeSize];
                if (!prev || this._elapsedMs < prev.timeMs) {
                    this._save.bestRecords[this._challengeSize] = rec;
                }
            }
            persistSaveData(this._save);
        }

        this._emit();
    }
}
