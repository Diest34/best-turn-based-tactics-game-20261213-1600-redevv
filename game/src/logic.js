// Saltbanner Tactics — pure rules engine. No DOM, no rendering: the browser
// shell (main.js) and the headless test suite both drive these functions.
//
// The war: the Saltbanner Company holds three causeways against the Ashen
// Court. Every battle is a finite grid. Units act one at a time in speed
// (initiative) order, move through terrain that costs movement and grants
// cover, then attack, use a class ability, or wait. Rout the enemy force —
// or its captain — before your banner falls.

export const COLS = 12;
export const ROWS = 9;

// Terrain table. `cost` is movement points to enter; Infinity = impassable.
// `def` subtracts from incoming damage, `avo` subtracts from hit chance,
// `atk` adds to the damage of a unit standing there, `heal` restores HP at
// the start of the standing unit's turn.
export const TERRAIN = {
  '.': { name: 'Meadow', cost: 1, def: 0, avo: 0, atk: 0, heal: 0 },
  '=': { name: 'Causeway', cost: 1, def: 0, avo: 0, atk: 0, heal: 0 },
  'f': { name: 'Pinewood', cost: 2, def: 2, avo: 15, atk: 0, heal: 0 },
  'h': { name: 'Hill', cost: 2, def: 1, avo: 10, atk: 2, heal: 0 },
  's': { name: 'Shallows', cost: 3, def: -1, avo: -10, atk: 0, heal: 0 },
  '~': { name: 'Deep water', cost: Infinity, def: 0, avo: 0, atk: 0, heal: 0 },
  '#': { name: 'Old wall', cost: Infinity, def: 0, avo: 0, atk: 0, heal: 0 },
  '+': { name: 'Banner fort', cost: 1, def: 3, avo: 20, atk: 0, heal: 4 },
};

export const CLASSES = {
  knight:  { label: 'Knight',  hp: 34, atk: 11, def: 6, move: 4, minR: 1, maxR: 1, spd: 5,  hit: 92, crit: 5,
             ability: 'Aegis Wall', abilityText: 'Gain +6 DEF until your next turn; adjacent allies gain +3.' },
  lancer:  { label: 'Lancer',  hp: 28, atk: 12, def: 4, move: 6, minR: 1, maxR: 1, spd: 8,  hit: 90, crit: 10,
             ability: 'Tide Charge', abilityText: '+5 damage on your next attack this turn if you moved 3+ tiles.' },
  archer:  { label: 'Archer',  hp: 23, atk: 10, def: 3, move: 4, minR: 2, maxR: 3, spd: 7,  hit: 94, crit: 15,
             ability: 'Sky Volley', abilityText: 'Rain arrows on a 3x3 area within range 4 for 60% damage.' },
  mage:    { label: 'Tide Mage', hp: 21, atk: 13, def: 2, move: 4, minR: 1, maxR: 2, spd: 6, hit: 88, crit: 8,
             ability: 'Frost Nova', abilityText: 'Blast a 3x3 area within range 3; survivors are slowed (-2 move).' },
  cleric:  { label: 'Cleric',  hp: 24, atk: 7,  def: 3, move: 4, minR: 1, maxR: 2, spd: 6,  hit: 90, crit: 0,
             ability: 'Mend', abilityText: 'Restore 14 HP to an ally within range 3 (or yourself).' },
  rogue:   { label: 'Rogue',   hp: 25, atk: 10, def: 3, move: 6, minR: 1, maxR: 1, spd: 10, hit: 95, crit: 30,
             ability: 'Salt Veil', abilityText: 'Vanish: +40 avoid until your next turn and cleanse slow.' },
  // Ashen Court
  brute:   { label: 'Ash Brute', hp: 38, atk: 12, def: 4, move: 4, minR: 1, maxR: 1, spd: 4, hit: 86, crit: 5,
             ability: 'Crush', abilityText: 'Heavy blow.' },
  skirm:   { label: 'Cinder Skirmisher', hp: 24, atk: 10, def: 3, move: 6, minR: 1, maxR: 1, spd: 9, hit: 92, crit: 18,
             ability: 'Flank', abilityText: 'Fast and cruel.' },
  hexer:   { label: 'Hexer',   hp: 21, atk: 12, def: 2, move: 4, minR: 1, maxR: 2, spd: 6,  hit: 87, crit: 8,
             ability: 'Hex', abilityText: 'Cursed bolts.' },
  bowman:  { label: 'Ash Bowman', hp: 22, atk: 10, def: 2, move: 4, minR: 2, maxR: 3, spd: 7, hit: 93, crit: 12,
             ability: 'Volley', abilityText: 'Long ash arrows.' },
  warden:  { label: 'Warden Captain', hp: 52, atk: 14, def: 7, move: 4, minR: 1, maxR: 1, spd: 5, hit: 90, crit: 10,
             ability: 'Dread Banner', abilityText: 'The Court breaks if he falls.' },
};

let nextId = 1;
export function makeUnit(cls, side, name, x, y, mods = {}) {
  const base = CLASSES[cls];
  const u = {
    id: nextId++, cls, side, name, x, y,
    maxHp: base.hp + (mods.hp || 0), hp: base.hp + (mods.hp || 0),
    atk: base.atk + (mods.atk || 0), def: base.def + (mods.def || 0),
    move: base.move, minR: base.minR, maxR: base.maxR,
    spd: base.spd + (mods.spd || 0), hit: base.hit, crit: base.crit,
    boss: !!mods.boss, acted: false, alive: true,
    guard: 0, veil: 0, slow: 0, charge: 0, cooldown: 0, movedTiles: 0,
  };
  return u;
}

// Three finite campaign maps. Rows are strings of terrain glyphs.
export const MAPS = [
  {
    id: 'harbor', title: 'I · Harbor Steps', objective: 'Rout the Ashen landing party',
    brief: 'Dawn. Ashen sails crowd the harbor mouth. Hold the steps, use the pinewood for cover, and drive them back into the sea.',
    grid: [
      '~~~..ff....~',
      '~~...ff..h.~',
      '~..=.....h..',
      '..f===ff....',
      '.ff==++==f..',
      '..f===ff....',
      '~..=.....h..',
      '~~...ff..h.~',
      '~~~..ff....~',
    ],
    player: [
      ['knight', 'Bram', 4, 4], ['lancer', 'Sella', 3, 2], ['archer', 'Ivo', 2, 4],
      ['mage', 'Miren', 3, 6], ['cleric', 'Odile', 2, 5], ['rogue', 'Pax', 4, 6],
    ],
    enemy: [
      ['brute', 'Ghor', 8, 4], ['skirm', 'Vex', 9, 2], ['bowman', 'Ash', 10, 4],
      ['hexer', 'Mora', 10, 6], ['skirm', 'Rill', 9, 6], ['brute', 'Dain', 8, 3],
    ],
  },
  {
    id: 'causeway', title: 'II · Pine Causeway', objective: 'Break the causeway guard',
    brief: 'The only dry road north runs between two lakes. Hills command it; the shallows slow anyone foolish enough to wade.',
    grid: [
      '~~~ff....ff~',
      '~~.ff.hh.ff.',
      '~..h====h...',
      '.ff.====.ff.',
      '..ss====ss..',
      '.ff.====.ff.',
      '~..h====h...',
      '~~.ff.hh.ff.',
      '~~~ff....ff~',
    ],
    player: [
      ['knight', 'Bram', 3, 4], ['lancer', 'Sella', 2, 2], ['archer', 'Ivo', 1, 4],
      ['mage', 'Miren', 2, 6], ['cleric', 'Odile', 1, 5], ['rogue', 'Pax', 3, 6],
    ],
    enemy: [
      ['warden', 'Capt. Vane', 9, 4, { boss: true }], ['brute', 'Ghor', 8, 3],
      ['bowman', 'Ash', 10, 2], ['hexer', 'Mora', 10, 6], ['skirm', 'Vex', 8, 6],
      ['skirm', 'Rill', 8, 2], ['brute', 'Dain', 9, 5],
    ],
  },
  {
    id: 'court', title: 'III · The Sunken Court', objective: 'Defeat Warden-General Sareth',
    brief: 'Their court drowned a century ago and never stopped holding session. End it: bring down Sareth, and the tide goes out for good.',
    grid: [
      'ff..~~##~~.f',
      'f...~~..~~..',
      '..h..====h..',
      '.ff.=++++=.f',
      '....=+##+=..',
      '.ff.=++++=.f',
      '..h..====h..',
      'f...~~..~~..',
      'ff..~~##~~.f',
    ],
    player: [
      ['knight', 'Bram', 2, 4], ['lancer', 'Sella', 1, 2], ['archer', 'Ivo', 0, 4],
      ['mage', 'Miren', 1, 6], ['cleric', 'Odile', 0, 5], ['rogue', 'Pax', 2, 6],
    ],
    enemy: [
      ['warden', 'Sareth', 8, 4, { boss: true, hp: 18, atk: 2, def: 1 }],
      ['brute', 'Ghor', 7, 3], ['brute', 'Dain', 7, 5], ['hexer', 'Mora', 9, 2],
      ['hexer', 'Ilsa', 9, 6], ['bowman', 'Ash', 10, 4], ['skirm', 'Vex', 7, 1],
      ['skirm', 'Rill', 7, 7],
    ],
  },
];

export function terrainAt(map, x, y) {
  if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
  return TERRAIN[map.grid[y][x]];
}
export function glyphAt(map, x, y) { return map.grid[y][x]; }
export const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
export const key = (x, y) => x + ',' + y;

export function unitAt(units, x, y) {
  return units.find((u) => u.alive && u.x === x && u.y === y) || null;
}

// Dijkstra over terrain costs. Enemies block passage; allies may be passed
// through but not stopped on. Returns Map key -> {x,y,cost,prev}.
export function reachable(map, units, unit) {
  const budget = Math.max(0, unit.move - (unit.slow > 0 ? 2 : 0));
  const out = new Map();
  const start = { x: unit.x, y: unit.y, cost: 0, prev: null };
  out.set(key(unit.x, unit.y), start);
  const frontier = [start];
  while (frontier.length) {
    frontier.sort((a, b) => a.cost - b.cost);
    const cur = frontier.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx, ny = cur.y + dy;
      const t = terrainAt(map, nx, ny);
      if (!t || !isFinite(t.cost)) continue;
      const occ = unitAt(units, nx, ny);
      if (occ && occ.side !== unit.side) continue;
      const cost = cur.cost + t.cost;
      if (cost > budget) continue;
      const k = key(nx, ny);
      if (!out.has(k) || out.get(k).cost > cost) {
        const node = { x: nx, y: ny, cost, prev: cur };
        out.set(k, node);
        frontier.push(node);
      }
    }
  }
  // Cannot end on an occupied tile (other than own start).
  for (const [k, node] of [...out]) {
    const occ = unitAt(units, node.x, node.y);
    if (occ && occ.id !== unit.id) out.delete(k);
  }
  return out;
}

export function pathTo(reach, x, y) {
  const node = reach.get(key(x, y));
  if (!node) return null;
  const path = [];
  for (let n = node; n; n = n.prev) path.unshift({ x: n.x, y: n.y });
  return path;
}

// Tiles a unit could strike from a given position (Manhattan ring).
export function attackTiles(unit, fromX = unit.x, fromY = unit.y) {
  const tiles = [];
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const d = Math.abs(x - fromX) + Math.abs(y - fromY);
    if (d >= unit.minR && d <= unit.maxR) tiles.push({ x, y });
  }
  return tiles;
}
export function canHit(attacker, target, fromX = attacker.x, fromY = attacker.y) {
  const d = Math.abs(target.x - fromX) + Math.abs(target.y - fromY);
  return d >= attacker.minR && d <= attacker.maxR;
}
export function targetsFrom(units, unit, fromX = unit.x, fromY = unit.y) {
  return units.filter((u) => u.alive && u.side !== unit.side && canHit(unit, u, fromX, fromY));
}

// Combat forecast: expected damage, hit and crit chances with terrain.
export function forecast(map, attacker, target, bonusAtk = 0) {
  const at = terrainAt(map, attacker.x, attacker.y);
  const tt = terrainAt(map, target.x, target.y);
  const dmg = Math.max(1, attacker.atk + bonusAtk + (at ? at.atk : 0)
    - target.def - (tt ? tt.def : 0) - (target.guard || 0));
  const hit = Math.max(30, Math.min(100, attacker.hit - (tt ? tt.avo : 0) - (target.veil || 0)));
  const counter = canHit(target, attacker);
  let counterDmg = 0, counterHit = 0;
  if (counter) {
    counterDmg = Math.max(1, target.atk + (tt ? tt.atk : 0) - attacker.def
      - (at ? at.def : 0) - (attacker.guard || 0));
    counterHit = Math.max(30, Math.min(100, target.hit - (at ? at.avo : 0) - (attacker.veil || 0)));
  }
  return { dmg, hit, crit: attacker.crit, counter, counterDmg, counterHit };
}

// Deterministic RNG so staged scenes and tests are reproducible.
export function makeRng(seed = 1) {
  let s = (seed >>> 0) || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Resolve one strike. Returns event list [{kind:'hit'|'miss'|'crit'|'counter'..., unit, dmg}]
export function strike(map, attacker, target, rng, bonusAtk = 0) {
  const f = forecast(map, attacker, target, bonusAtk);
  const events = [];
  const roll = rng() * 100;
  if (roll < f.hit) {
    const crit = rng() * 100 < f.crit;
    const dmg = crit ? Math.round(f.dmg * 1.7) : f.dmg;
    target.hp = Math.max(0, target.hp - dmg);
    if (target.hp === 0) target.alive = false;
    events.push({ kind: crit ? 'crit' : 'hit', from: attacker, to: target, dmg });
  } else {
    events.push({ kind: 'miss', from: attacker, to: target, dmg: 0 });
  }
  if (target.alive && f.counter) {
    const croll = rng() * 100;
    if (croll < f.counterHit) {
      const crit = rng() * 100 < target.crit;
      const dmg = crit ? Math.round(f.counterDmg * 1.7) : f.counterDmg;
      attacker.hp = Math.max(0, attacker.hp - dmg);
      if (attacker.hp === 0) attacker.alive = false;
      events.push({ kind: crit ? 'counter-crit' : 'counter', from: target, to: attacker, dmg });
    } else {
      events.push({ kind: 'counter-miss', from: target, to: attacker, dmg: 0 });
    }
  }
  return events;
}

// Initiative: fastest first; ties broken player-first, then by id (stable).
export function initiative(units) {
  return units.filter((u) => u.alive)
    .sort((a, b) => b.spd - a.spd || (a.side === b.side ? a.id - b.id : a.side === 'player' ? -1 : 1));
}

export function battleOutcome(units) {
  const players = units.filter((u) => u.side === 'player' && u.alive);
  const enemies = units.filter((u) => u.side === 'enemy' && u.alive);
  const boss = units.find((u) => u.boss);
  if (players.length === 0) return 'defeat';
  if (enemies.length === 0) return 'victory';
  if (boss && !boss.alive) return 'victory';
  return null;
}

// Enemy AI: choose a destination + optional target maximizing expected value.
// Scores kills, damage, finishing wounded units, good terrain, and closing
// distance; penalizes standing in many player threat ranges. Pure: it only
// reads state, so tests can assert the choice.
export function planEnemy(map, units, unit) {
  const reach = reachable(map, units, unit);
  const foes = units.filter((u) => u.alive && u.side !== unit.side);
  let best = null;
  for (const node of reach.values()) {
    const terr = terrainAt(map, node.x, node.y);
    const targets = targetsFrom(units, unit, node.x, node.y);
    const threat = foes.reduce((n, f) => n + (canHit(f, { x: node.x, y: node.y }) ? 1 : 0), 0);
    const nearest = Math.min(...foes.map((f) => Math.abs(f.x - node.x) + Math.abs(f.y - node.y)));
    let score = terr.def * 1.6 + terr.avo * 0.05 + terr.heal * 1.2 - nearest * 1.1 - threat * 2.2;
    let target = null;
    for (const t of targets) {
      const ghost = { ...unit, x: node.x, y: node.y };
      const f = forecast(map, ghost, t);
      let value = f.dmg * (f.hit / 100) * 3;
      if (f.dmg >= t.hp) value += 40;                    // secure the kill
      else value += (1 - t.hp / t.maxHp) * 8;            // focus the wounded
      if (t.cls === 'cleric' || t.cls === 'mage') value += 5; // hunt soft targets
      if (f.counter) value -= f.counterDmg * (f.counterHit / 100) * 1.6;
      if (!target || value > target.value) target = { unit: t, value };
    }
    if (target) score += target.value;
    if (!best || score > best.score) best = { x: node.x, y: node.y, target: target ? target.unit : null, score };
  }
  return best;
}

// Ability helpers -----------------------------------------------------------
export function abilityRange(unit) {
  if (unit.cls === 'archer') return 4;
  if (unit.cls === 'mage' || unit.cls === 'cleric') return 3;
  return 0; // self / stance abilities
}
export function areaTiles(cx, cy) {
  const tiles = [];
  for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
    if (x >= 0 && y >= 0 && x < COLS && y < ROWS) tiles.push({ x, y });
  }
  return tiles;
}
export function applyArea(map, units, caster, cx, cy, rng) {
  const events = [];
  for (const t of areaTiles(cx, cy)) {
    const u = unitAt(units, t.x, t.y);
    if (!u || u.side === caster.side) continue;
    const scale = caster.cls === 'archer' ? 0.6 : 0.75;
    const terr = terrainAt(map, u.x, u.y);
    const dmg = Math.max(1, Math.round((caster.atk - u.def - (terr ? terr.def : 0)) * scale));
    u.hp = Math.max(0, u.hp - dmg);
    if (u.hp === 0) u.alive = false;
    if (caster.cls === 'mage' && u.alive) u.slow = 2;
    events.push({ kind: caster.cls === 'mage' ? 'frost' : 'volley', from: caster, to: u, dmg });
  }
  return events;
}
export function healAmount(caster) { return 14; }

export function startBattle(mapIndex, seed = 7) {
  nextId = 1;
  const map = MAPS[mapIndex];
  const units = [
    ...map.player.map(([cls, name, x, y, mods]) => makeUnit(cls, 'player', name, x, y, mods)),
    ...map.enemy.map(([cls, name, x, y, mods]) => makeUnit(cls, 'enemy', name, x, y, mods)),
  ];
  return { map, mapIndex, units, round: 1, queue: initiative(units).map((u) => u.id), rng: makeRng(seed) };
}
