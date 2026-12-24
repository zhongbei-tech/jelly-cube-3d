import assert from 'node:assert/strict';
import {
    createSeededRng,
    invertMove,
    JellyCube,
    Mat3i,
    rotationMatrix,
} from '../assets/scripts/core/JellyEngine';
import {
    computeStars,
    getDailyChallengeDef,
    isLesson,
    lessonDelay,
    HINTS_PER_VIDEO,
    TURNS_PER_HINT,
    goalText,
    getLevelDef,
    setupCubeForLevel,
    TOTAL_LEVELS,
} from '../assets/scripts/core/JellyLevels';
import {
    formatDurationMs,
    getCheckInReward,
    getDailyStreakReward,
    getRecommendedChallenge,
} from '../assets/scripts/core/JellyLeaderboard';
import { hexToRgbNormalized, FACE_COLORS } from '../assets/scripts/core/JellyPalette';
import { defaultSaveData, loadSaveData, persistSaveData } from '../assets/scripts/core/JellyStorage';

// 1. Rotation matrices stay orthogonal and have determinant 1
for (let axis = 0; axis < 3; axis++) {
    for (let q = -4; q <= 4; q++) {
        const m = rotationMatrix(axis, q);
        assert.equal(m.isOrthogonal, true, `axis=${axis} q=${q} should be orthogonal`);
    }
}
assert.equal(Mat3i.IDENTITY.isOrthogonal, true);

// 2. Cube size cubie counts (2x2 -> 8, 3x3 -> 26, 4x4 -> 56, 5x5 -> 98, 9x9 -> 386)
assert.equal(new JellyCube(2).cubies.length, 8);
assert.equal(new JellyCube(3).cubies.length, 26);
assert.equal(new JellyCube(4).cubies.length, 56);
assert.equal(new JellyCube(5).cubies.length, 98);
assert.equal(new JellyCube(9).cubies.length, 386);
assert.equal(new JellyCube(10).cubies.length, 488);

// 3. Scramble & invert solution stack via hintNextMove
for (const size of [2, 3, 4, 5, 9, 10]) {
    const cube = new JellyCube(size);
    assert.equal(cube.isSolved(), true);
    const rng = createSeededRng(12345 + size);
    const moves = cube.scramble(10, rng);
    assert.equal(cube.isSolved(), false);

    // Solving via hintNextMove should always return to solved
    let guard = 0;
    while (!cube.isSolved() && guard < 30) {
        const hint = cube.hintNextMove();
        assert.ok(hint, 'hint should exist while unsolved');
        cube.applyMove(hint, true);
        guard++;
    }
    assert.equal(cube.isSolved(), true, `size ${size} should solve via hints`);
    assert.ok(guard <= moves.length, 'hints should not exceed scramble length');
}

// 4. Undo restores exact state
{
    const cube = new JellyCube(3);
    cube.applyMove({ axis: 0, coordinates: [2], quarterTurns: 1 }, true);
    assert.equal(cube.isSolved(), false);
    assert.equal(cube.canUndo, true);
    cube.undo();
    assert.equal(cube.isSolved(), true);
    assert.equal(cube.canUndo, false);
}

// 5. All 30 levels + daily challenge setup cleanly and are solvable via hints
for (let id = 1; id <= TOTAL_LEVELS; id++) {
    const level = getLevelDef(id);
    const cube = new JellyCube(level.cubeSize);
    setupCubeForLevel(cube, level);
    assert.equal(cube.matchesGoal(level.goal), false, `level ${id} should start unsolved`);

    let steps = 0;
    while (!cube.matchesGoal(level.goal) && steps < level.scrambleSteps + 2) {
        const hint = cube.hintNextMove();
        if (!hint) break;
        cube.applyMove(hint, true);
        steps++;
    }
    assert.equal(
        cube.matchesGoal(level.goal),
        true,
        `level ${id} (${level.goal}) should reach goal via hints`,
    );
}

{
    const daily = getDailyChallengeDef('2026-11-20');
    const cube = new JellyCube(daily.cubeSize);
    setupCubeForLevel(cube, daily);
    assert.equal(cube.isSolved(), false);
    assert.equal(computeStars(daily.parMoves, daily), 3);
    assert.equal(computeStars(daily.parMoves + 2, daily), 2);
    assert.equal(computeStars(daily.parMoves + 6, daily), 1);
}

// A lesson can recover after a wrong swipe, one quarter-turn at a time.
assert.equal(isLesson(0), false);
assert.equal(isLesson(4), false);
for (let id=1; id<=3; id++) {
    assert.equal(isLesson(id), true);
    const level = getLevelDef(id);
    const cube = new JellyCube(level.cubeSize);
    setupCubeForLevel(cube, level);
    const first = cube.hintNextMove()!;
    cube.applyMove(invertMove(first), true);
    for (let i=0; i<level.parMoves+3 && !cube.isSolved(); i++) {
        const h = cube.hintNextMove()!;
        cube.applyMove({...h, quarterTurns: Math.sign(h.quarterTurns)}, true);
    }
    assert.ok(cube.isSolved());
}
assert.equal(new Set([1,11,12,16].map(id => goalText(getLevelDef(id).goal))).size, 4);

assert.deepEqual([lessonDelay(1,0),lessonDelay(2,0),lessonDelay(2,1),lessonDelay(3,0)], [0,0,3,5]);
assert.equal(HINTS_PER_VIDEO*TURNS_PER_HINT,10);
let recoveries = 0;
for (let id=4; id<=TOTAL_LEVELS; id++) {
    const level = getLevelDef(id);
    const cube = new JellyCube(level.cubeSize);
    for (let axis=0;axis<3;axis++) for (let c=1-cube.size;c<cube.size;c+=2) for (const q of [-1,1]) {
        setupCubeForLevel(cube,level);
        const first = cube.hintNextMove()!;
        assert.equal(cube.correction(), null);
        if (first.axis===axis && first.coordinates[0]===c && first.quarterTurns===q) continue;
        cube.applyMove({axis,coordinates:[c],quarterTurns:q});
        if (cube.matchesGoal(level.goal)) continue;
        const fix=cube.correction();
        assert.ok(fix);
        assert.deepEqual(cube.undo(), fix);
        assert.equal(cube.playerMoveCount,0);
        assert.deepEqual(cube.hintNextMove(),first);
        recoveries++;
    }
}
assert.equal(recoveries,488);

// 6. The six colors must remain distinct on every face.
assert.equal(new Set(FACE_COLORS).size, 6);
assert.deepEqual(hexToRgbNormalized('#FF0080').map((v) => Math.round(v * 255)), [255, 0, 128]);

const save = defaultSaveData();
save.hints = 8;
save.unlockedLevel = 5;
persistSaveData(save);
const reloaded = loadSaveData();
assert.equal(reloaded.hints, 8);
assert.equal(reloaded.unlockedLevel, 5);

// Suppress unused import warning if invertMove is only used in levels
assert.ok(invertMove({ axis: 0, coordinates: [2], quarterTurns: 1 }).quarterTurns === -1);

// 7. Challenge recommendation & Global Leaderboard
assert.equal(getRecommendedChallenge(1).size, 3);
assert.equal(getRecommendedChallenge(12).size, 4);
assert.equal(getRecommendedChallenge(22).size, 5);
assert.equal(getRecommendedChallenge(28).size, 9);
assert.equal(getRecommendedChallenge(30).size, 10);
assert.equal(getDailyStreakReward(7).hints, 5);
assert.equal(getCheckInReward(1).hints, 1);
assert.equal(getCheckInReward(7).hints, 2);
assert.equal(defaultSaveData().hints, 3);
assert.equal(formatDurationMs(65400), '01:05.4');

console.log('All JellyCube3D core tests passed!');
