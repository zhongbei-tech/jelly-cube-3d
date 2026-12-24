// Jelly Cube 3D — 3D Cubelet Scene View, Analytic Raycast, & Spring Physics

import {
    _decorator,
    Camera,
    Component,
    EffectAsset,
    geometry,
    Material,
    Mat4,
    MeshRenderer,
    Node,
    Quat,
    Vec3,
    Vec4,
    view,
} from 'cc';
import {
    FACE_B,
    FACE_D,
    FACE_F,
    FACE_L,
    FACE_R,
    FACE_U,
    JellyCube,
    JellyCubelet,
    JellyMove,
    Mat3i,
} from '../core/JellyEngine';
import { hexToRgbNormalized, FACE_COLORS } from '../core/JellyPalette';
import { getCubieCoreMesh, getCubieStickerMesh, getSkyMesh } from './JellyMeshFactory';

const { ccclass, property } = _decorator;

const CUBIE_STEP = 0.52; // Doubled lattice unit * 0.52 = 1.04 world spacing

export interface CubieHit {
    cubie: JellyCubelet;
    worldNormal: Vec3;
    worldPoint: Vec3;
}

interface TurnSpring {
    axis: number;
    coordinates: number[];
    angleDeg: number;
    velocityDeg: number;
}

const STICKER_LOCAL_EULER: Record<number, Vec3> = {
    [FACE_U]: new Vec3(-90, 0, 0),
    [FACE_D]: new Vec3(90, 0, 0),
    [FACE_F]: new Vec3(0, 0, 0),
    [FACE_B]: new Vec3(0, 180, 0),
    [FACE_R]: new Vec3(0, 90, 0),
    [FACE_L]: new Vec3(0, -90, 0),
};

function mat3iToQuat(m: Mat3i): Quat {
    const a = m.m;
    const mat4 = new Mat4(
        a[0], a[3], a[6], 0,
        a[1], a[4], a[7], 0,
        a[2], a[5], a[8], 0,
        0, 0, 0, 1,
    );
    const q = new Quat();
    Mat4.toRTS(mat4, q, null, null);
    return q;
}

function axisVec(axis: number): Vec3 {
    if (axis === 0) return new Vec3(1, 0, 0);
    if (axis === 1) return new Vec3(0, 1, 0);
    return new Vec3(0, 0, 1);
}

@ccclass('JellyCubeView')
export class JellyCubeView extends Component {
    @property(EffectAsset)
    jellyEffect: EffectAsset | null = null;

    @property(Camera)
    camera: Camera | null = null;

    private _cube: JellyCube | null = null;
    private _cubieNodes = new Map<number, Node>();
    private _skyNode: Node | null = null;

    private _coreMat: Material | null = null;
    private _flavorMats: Material[] = [];
    private _skyMat: Material | null = null;

    private _turnSprings: TurnSpring[] = [];
    private _activeTurn: { axis: number; coordinate: number; angleDeg: number } | null = null;
    private _hintAnim: {
        axis: number;
        coordinates: number[];
        sign: number;
        elapsed: number;
        duration: number;
    } | null = null;

    // Drop / squash-and-stretch spring
    private _lift = 0;
    private _liftVel = 0;
    private _squashY = 1;
    private _squashVel = 0;

    onLoad(): void {
        this._ensureMaterials();
        this._ensureSky();
    }

    private _ensureMaterials(): void {
        if (this._coreMat) return;
        const makeMat = (r: number, g: number, b: number, a: number): Material => {
            const mat = new Material();
            if (this.jellyEffect) {
                mat.initialize({ effectAsset: this.jellyEffect, technique: a > 0.7 ? 0 : 1 });
            } else {
                mat.initialize({ effectName: 'builtin-unlit' });
            }
            mat.setProperty('mainColor', new Vec4(r, g, b, a));
            return mat;
        };

        this._coreMat = makeMat(0.42, 0.28, 0.63, 0.58);
        this._flavorMats = FACE_COLORS.map(hex => {
            const [r,g,b] = hexToRgbNormalized(hex);
            const mat = makeMat(r,g,b,0.96);
            if (this.jellyEffect) mat.setProperty('jellyParams', new Vec4(0.54, 0.72, 2.3, 68));
            return mat;
        });
        if (this.jellyEffect) {
            this._skyMat = new Material();
            this._skyMat.initialize({ effectAsset: this.jellyEffect, technique: 0 });
            this._skyMat.setProperty('mainColor', new Vec4(0.26, 0.80, 0.98, 1));
            this._skyMat.setProperty('emissiveColor', new Vec4(0.286, 0.204, 0.714, 1));
            this._skyMat.setProperty('lightDir', new Vec4(0, 0, 1, 4));
        }
    }

    private _ensureSky(): void {
        if (this._skyNode || !this._skyMat || !this.camera) return;
        const sky = new Node('CandySky');
        sky.parent = this.camera.node;
        const mr = sky.addComponent(MeshRenderer);
        mr.mesh = getSkyMesh();
        mr.material = this._skyMat;
        sky.setPosition(0, 0, -60);
        const h = 60 * Math.tan(this.camera.fov * Math.PI / 360);
        const vs = view.getVisibleSize();
        const aspect = vs.width / vs.height;
        sky.setScale(h * aspect * 1.01, h * 1.01, 1);
        this._skyMat.setProperty('useTexture', aspect);
        this._skyNode = sky;
    }

    bindCube(cube: JellyCube): void {
        this._cube = cube;
        this._turnSprings.length = 0;
        this._lift = this._liftVel = this._squashVel = 0;
        this._squashY = 1;
        this.node.setScale(1,1,1);
        this._activeTurn = null;

        for (const n of this._cubieNodes.values()) {
            n.destroy();
        }
        this._cubieNodes.clear();

        this._ensureMaterials();
        this._ensureSky();

        const coreMesh = getCubieCoreMesh();
        const stickerMesh = getCubieStickerMesh();

        for (const cubie of cube.cubies) {
            const node = new Node(`Cubie_${cubie.id}`);
            node.parent = this.node;

            const coreMr = node.addComponent(MeshRenderer);
            coreMr.mesh = coreMesh;
            if (this._coreMat) coreMr.material = this._coreMat;

            for (const face of cubie.stickers) {
                const pad = new Node(`Sticker_${face}`);
                pad.parent = node;
                pad.setRotationFromEuler(STICKER_LOCAL_EULER[face]);
                const padMr = pad.addComponent(MeshRenderer);
                padMr.mesh = stickerMesh;
                padMr.material = this._flavorMats[face];
            }

            this._cubieNodes.set(cubie.id, node);
        }

        this._hintAnim = null;
        this.syncImmediate();
    }

    /** Analytic ray-cubelet intersection for crisp 60/120fps touch picking. */
    pickCubelet(screenX: number, screenY: number): CubieHit | null {
        if (!this._cube || !this.camera) return null;
        const ray = this.camera.screenPointToRay(screenX, screenY);

        let bestT = Number.POSITIVE_INFINITY;
        let bestCubie: JellyCubelet | null = null;
        const bestNormal = new Vec3();
        const half = 0.48;

        for (const cubie of this._cube.cubies) {
            const cx = cubie.pos.x * CUBIE_STEP;
            const cy = cubie.pos.y * CUBIE_STEP;
            const cz = cubie.pos.z * CUBIE_STEP;

            const box = new geometry.AABB(cx, cy, cz, half, half, half);
            const t = geometry.intersect.rayAABB(ray, box);
            if (t > 0 && t < bestT) {
                bestT = t;
                bestCubie = cubie;
                const hitPt = new Vec3();
                Vec3.scaleAndAdd(hitPt, ray.o, ray.d, t);
                const dx = hitPt.x - cx;
                const dy = hitPt.y - cy;
                const dz = hitPt.z - cz;
                const ax = Math.abs(dx);
                const ay = Math.abs(dy);
                const az = Math.abs(dz);
                if (ax >= ay && ax >= az) bestNormal.set(Math.sign(dx), 0, 0);
                else if (ay >= ax && ay >= az) bestNormal.set(0, Math.sign(dy), 0);
                else bestNormal.set(0, 0, Math.sign(dz));
            }
        }

        if (!bestCubie) return null;
        const worldPoint = new Vec3();
        Vec3.scaleAndAdd(worldPoint, ray.o, ray.d, bestT);
        return { cubie: bestCubie, worldNormal: bestNormal, worldPoint };
    }

    setInteractiveTurn(axis: number, coordinate: number, angleDeg: number): void {
        this._activeTurn = { axis, coordinate, angleDeg };
    }

    clearInteractiveTurn(): void {
        this._activeTurn = null;
    }

    /** Adds an elastic spring residual after a discrete move is committed. */
    animateMove(move: JellyMove, residualAngleDeg: number, initialVelocityDeg = 0): void {
        this._hintAnim = null;
        this._turnSprings.push({
            axis: move.axis,
            coordinates: [...move.coordinates],
            angleDeg: residualAngleDeg,
            velocityDeg: initialVelocityDeg,
        });
    }

    /** Visually demonstrates the suggested slice rotation continuously until the player moves. */
    playHintMotion(move: JellyMove): void {
        this._hintAnim = {
            axis: move.axis,
            coordinates: [...move.coordinates],
            sign: move.quarterTurns >= 0 ? 1 : -1,
            elapsed: 0,
            duration: 1.6,
        };
    }

    clearHintMotion(): void {
        this._hintAnim = null;
    }

    hasActiveHint(): boolean {
        return this._hintAnim !== null;
    }

    triggerDrop(): void {
        this._lift = 1.35;
        this._liftVel = 0;
        this._squashY = 1.08;
        this._squashVel = 0;
    }

    triggerSolveBounce(): void {
        this._lift = 0.55;
        this._liftVel = 2.6;
        this._squashY = 1.24;
        this._squashVel = -3.0;
    }

    syncImmediate(): void {
        if (!this._cube) return;
        for (const cubie of this._cube.cubies) {
            const node = this._cubieNodes.get(cubie.id);
            if (!node) continue;
            node.setPosition(
                cubie.pos.x * CUBIE_STEP,
                cubie.pos.y * CUBIE_STEP,
                cubie.pos.z * CUBIE_STEP,
            );
            node.setRotation(mat3iToQuat(cubie.orientation));
        }
    }

    update(dt: number): void {
        if (!this._cube) return;
        const step = Math.min(dt, 0.033);

        if (this._hintAnim) {
            this._hintAnim.elapsed = (this._hintAnim.elapsed + step) % this._hintAnim.duration;
        }
        let hintAngleDeg = 0;
        if (this._hintAnim) {
            const phase = this._hintAnim.elapsed / this._hintAnim.duration;
            // Gentle pulse for the first 60% of each cycle, brief pause before repeating
            if (phase < 0.6) {
                hintAngleDeg = Math.sin((phase / 0.6) * Math.PI) * 7 * this._hintAnim.sign;
            }
        }

        // 1. Update slice turn springs (snappy, bouncy jelly settle)
        const stiffness = 280;
        const damping = 13.5;
        for (let i = this._turnSprings.length - 1; i >= 0; i--) {
            const s = this._turnSprings[i];
            const accel = -stiffness * s.angleDeg - damping * s.velocityDeg;
            s.velocityDeg += accel * step;
            s.angleDeg += s.velocityDeg * step;
            if (Math.abs(s.angleDeg) < 0.15 && Math.abs(s.velocityDeg) < 1.0) {
                this._turnSprings.splice(i, 1);
                // Subtle squash impulse when a slice snaps into place
                this._squashVel -= 0.9;
            }
        }

        // 2. Update drop & squash spring
        if (this._lift > 0 || Math.abs(this._liftVel) > 0.01) {
            this._liftVel -= 26 * step;
            this._lift += this._liftVel * step;
            if (this._lift <= 0) {
                this._lift = 0;
                if (this._liftVel < -1.2) {
                    this._squashVel = this._liftVel * 0.45;
                    this._liftVel = -this._liftVel * 0.28;
                } else {
                    this._liftVel = 0;
                }
            }
        }
        const sqAccel = -190 * (this._squashY - 1) - 12 * this._squashVel;
        this._squashVel += sqAccel * step;
        this._squashY += this._squashVel * step;
        const squashXZ = 1 / Math.sqrt(Math.max(0.65, this._squashY));

        // The node and all colored faces deform as one continuous object.
        this.node.setScale(squashXZ, this._squashY, squashXZ);

        // 4. Update all cubie transforms
        const tmpPos = new Vec3();
        const tmpQuat = new Quat();
        const axisRot = new Quat();

        for (const cubie of this._cube.cubies) {
            const node = this._cubieNodes.get(cubie.id);
            if (!node) continue;

            tmpPos.set(
                cubie.pos.x * CUBIE_STEP,
                cubie.pos.y * CUBIE_STEP + this._lift,
                cubie.pos.z * CUBIE_STEP,
            );
            tmpQuat.set(mat3iToQuat(cubie.orientation));

            for (const s of this._turnSprings) {
                if (!s.coordinates.includes(cubie.pos.at(s.axis))) continue;
                const rad = (s.angleDeg * Math.PI) / 180;
                const av = axisVec(s.axis);
                Quat.fromAxisAngle(axisRot, av, rad);
                Vec3.transformQuat(tmpPos, tmpPos, axisRot);
                Quat.multiply(tmpQuat, axisRot, tmpQuat);
            }

            if (this._activeTurn && cubie.pos.at(this._activeTurn.axis) === this._activeTurn.coordinate) {
                const rad = (this._activeTurn.angleDeg * Math.PI) / 180;
                const av = axisVec(this._activeTurn.axis);
                Quat.fromAxisAngle(axisRot, av, rad);
                Vec3.transformQuat(tmpPos, tmpPos, axisRot);
                Quat.multiply(tmpQuat, axisRot, tmpQuat);
            }

            if (this._hintAnim && this._hintAnim.coordinates.includes(cubie.pos.at(this._hintAnim.axis))) {
                const rad = (hintAngleDeg * Math.PI) / 180;
                const av = axisVec(this._hintAnim.axis);
                Quat.fromAxisAngle(axisRot, av, rad);
                Vec3.transformQuat(tmpPos, tmpPos, axisRot);
                Quat.multiply(tmpQuat, axisRot, tmpQuat);
            }

            node.setPosition(tmpPos);
            node.setRotation(tmpQuat);
        }
    }
}
