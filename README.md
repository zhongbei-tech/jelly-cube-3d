# Jelly Cube 3D

A 3D twisty puzzle built with Cocos Creator 3.8.6 for iOS and Android. Guide the glowing swipe through the first three puzzles, solve 30 levels, play the daily challenge or practice with cubes from 2×2 to 10×10.

[Website](https://jelly-cube-3d.rwecho.workers.dev/) · [Support](https://jelly-cube-3d.rwecho.workers.dev/support/) · [Privacy](https://jelly-cube-3d.rwecho.workers.dev/privacy/) · [Leaderboard data requests](https://jelly-cube-3d.rwecho.workers.dev/delete/)

## Run and test

Open this directory with Cocos Creator 3.8.6. Preview `assets/scenes/main.scene`. Install the development dependencies before running the checks.

```sh
npm test
python3 tests/release_privacy.py
```

- `assets/scripts/core/` contains the puzzle, levels, palette, personal records and storage.
- `assets/scripts/view/` builds the 3D mesh and handles the camera and animation.
- `assets/scripts/ui/` handles gestures, hints, completion and replay.
- `assets/scripts/platform/` connects the interface to the native bridges.

## Hints and privacy in 2.1.3

The first three lessons, undo, correction and demos are free. One hint guides up to two turns. An optional rewarded video grants five hints when the player runs out. The player can decline and keep playing. The game uses one palette.

Both mobile platforms request child-directed, non-personalized ads at the general content rating. The iOS build does not request tracking permission. Opening Race fetches the leaderboard. Scores stay on the device until the player selects Post My Best.

## Release

Both stores use `tech.zhongbei.jellycube3d`. Read the store version and build number from `release/version.json`. The release workflow in `.github/workflows/release.yml` builds signed packages, uploads to TestFlight and the Play internal track, and prepares the Play production draft. Check submission and rollout separately in each console.

The build scripts in `tools/` inject the files in `native/ios/` and `native/android/` into Creator's generated projects. Keep store screenshots, videos, private keys and build artifacts outside version control.

Support · hello@zhongbei.tech
