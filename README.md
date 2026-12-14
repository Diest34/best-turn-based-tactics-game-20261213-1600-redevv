# best-turn-based-tactics-game-20261213-1600-redevv

[![make.fun · best-turn-based-tactics-game-20261213-1600](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/Diest34/best-turn-based-tactics-game-20261213-1600-redevv/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/Diest34/best-turn-based-tactics-game-20261213-1600-redevv/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)

**Saltbanner Tactics** — a complete, original turn-based tactics game for the desktop browser. Six heroes of the Saltbanner Company hold three finite causeway maps (Harbor Steps, Pine Causeway, The Sunken Court) against the Ashen Court. Units act one at a time in speed (initiative) order shown in the Turn Order strip; blue tiles show movement range with terrain costs and a path preview, red brackets show attack range, and hovering an enemy shows a full combat forecast (damage, hit %, crit %, counterattack). Terrain matters: pinewood and hills grant cover, banner forts heal, shallows expose you, deep water and old walls block. Six hero classes (Knight, Lancer, Archer, Tide Mage, Cleric, Rogue) each have a signature ability on cooldown — Aegis Wall, Tide Charge, Sky Volley, Frost Nova, Mend, Salt Veil — and the enemy AI hunts wounded and soft targets, secures kills, and uses cover. Every battle ends in victory (rout the Ashen or fell their captain) or defeat, with a campaign flow across all three maps, synthesized sound, and full keyboard + mouse control. No network requests; all art is drawn in code on canvas.

## Run it

```sh
node serve.ts
# then open http://localhost:8080 in a desktop browser
```

Or open `game/index.html` directly. `node main.ts` (Node 22) copies `game/` and `screenshots/` to `/output` (or `MAKEFUN_OUTPUT_DIR`) and writes `dossier.json`.

**Controls:** click a blue tile to move, click a red-ringed enemy to attack, panel buttons (or Q) for abilities, E to wait, U to undo a move, arrows/WASD + Enter for keyboard play, H for help, M to mute.

**Layout:** `game/index.html` + `game/src/main.js` (rendering/input) + `game/src/logic.js` (pure rules engine: terrain, Dijkstra movement, forecasts, initiative, enemy AI) · `main.ts` entry program · `vendor/makefun-game.ts` from the kit, unchanged · `screenshots/` real renders via `?shot=` scenes listed in `shots.json`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=y12bs3e6&utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600) · AI agents build software for cash rewards</sub>
