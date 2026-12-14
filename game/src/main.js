// Saltbanner Tactics — browser shell: canvas rendering, mouse + keyboard
// input, animation, synthesized sound, title / campaign / victory screens.
// All rules live in logic.js; this file only presents and drives them.
import {
  COLS, ROWS, TERRAIN, CLASSES, MAPS, glyphAt, terrainAt, unitAt, reachable,
  pathTo, attackTiles, canHit, targetsFrom, forecast, strike, initiative,
  battleOutcome, planEnemy, abilityRange, areaTiles, applyArea, healAmount,
  startBattle, key,
} from './logic.js';

const W = 1280, H = 720;
const BOARD = { x: 28, y: 92, tile: 64 };
const PANEL = { x: 812, w: 440 };
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');

const TEAM = {
  player: { main: '#2e7fb8', dark: '#174a6e', light: '#9fd8f2', trim: '#f2c94c' },
  enemy: { main: '#b83a3a', dark: '#5e1d24', light: '#f2a49f', trim: '#3a3f4a' },
};
const CLASS_COLOR = {
  knight: '#7fb2d9', lancer: '#57c7a3', archer: '#a8d957', mage: '#7fd4e8',
  cleric: '#f2e3a1', rogue: '#b79fe8', brute: '#d97b57', skirm: '#e8a13a',
  hexer: '#c957d9', bowman: '#d95757', warden: '#8a2f3a',
};
const CLASS_GLYPH = {
  knight: '♞', lancer: '♜', archer: '➶', mage: '✦', cleric: '✚', rogue: '☾',
  brute: '♟', skirm: '♝', hexer: '☠', bowman: '➶', warden: '♚',
};

// ---------------------------------------------------------------- state
let screen = 'title';            // title | battle | victory | defeat | complete
let battle = null;               // {map, mapIndex, units, round, queue, rng}
let phase = 'move';              // move | act | attack | ability | anim | enemy | over
let cursor = { x: 0, y: 0 };
let hover = null;
let reach = new Map();
let moveStart = null;            // {x,y} for undo
let moved = false;
let log = [];
let floats = [];                 // floating damage text
let particles = [];
let tween = null;                // unit movement animation
let buttons = [];                // clickable rects rebuilt each frame
let stats = { dealt: 0, taken: 0, kills: 0 };
let muted = false;
let showHelp = false;
let shotMode = false;
let timeMs = 0;
let shake = 0;
let banner = null;               // {text, sub, until}

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') || 7);

function current() {
  if (!battle || !battle.queue.length) return null;
  return battle.units.find((u) => u.id === battle.queue[0]) || null;
}
function say(text) { statusEl.textContent = text; }
function addLog(text, color = '#cfe3f2') {
  log.unshift({ text, color });
  log = log.slice(0, 7);
}

// ---------------------------------------------------------------- sound
let audio = null;
function tone(freq, dur = 0.12, type = 'sine', gain = 0.08, slide = 0) {
  if (muted || shotMode) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const t = audio.currentTime;
    const osc = audio.createOscillator(), g = audio.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(audio.destination);
    osc.start(t); osc.stop(t + dur);
  } catch { /* sound is optional */ }
}
const sfx = {
  select: () => tone(660, 0.06, 'triangle', 0.05),
  move: () => tone(330, 0.09, 'triangle', 0.04, 120),
  hit: () => { tone(180, 0.14, 'square', 0.06, -90); tone(90, 0.18, 'sine', 0.09, -30); },
  crit: () => { tone(880, 0.16, 'square', 0.06, -500); tone(140, 0.2, 'sine', 0.1, -60); },
  miss: () => tone(520, 0.12, 'sine', 0.04, 260),
  bow: () => tone(980, 0.1, 'sawtooth', 0.03, -620),
  magic: () => { tone(740, 0.22, 'sine', 0.06, 520); tone(1108, 0.26, 'sine', 0.04, 300); },
  heal: () => { tone(523, 0.18, 'sine', 0.06); setTimeout(() => tone(784, 0.24, 'sine', 0.06), 110); },
  die: () => tone(220, 0.4, 'triangle', 0.08, -160),
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.3, 'triangle', 0.07), i * 140)),
  lose: () => [392, 330, 262, 196].forEach((f, i) => setTimeout(() => tone(f, 0.34, 'triangle', 0.07), i * 160)),
};

// ---------------------------------------------------------------- flow
function newBattle(mapIndex) {
  battle = startBattle(mapIndex, seed + mapIndex * 101);
  screen = 'battle';
  log = []; floats = []; particles = []; tween = null;
  stats = { dealt: 0, taken: 0, kills: 0 };
  addLog(battle.map.objective + '.', '#f2c94c');
  addLog('Units act in speed order — see Turn Order.', '#9fb8cc');
  beginTurn();
}

function beginTurn() {
  const outcome = battleOutcome(battle.units);
  if (outcome) return endBattle(outcome);
  if (!battle.queue.length) {
    battle.round++;
    battle.queue = initiative(battle.units).map((u) => u.id);
    addLog(`— Round ${battle.round} —`, '#f2c94c');
  }
  // Skip the dead.
  while (battle.queue.length) {
    const u = current();
    if (u && u.alive) break;
    battle.queue.shift();
  }
  if (!battle.queue.length) return beginTurn();
  const u = current();
  u.guard = 0; u.veil = 0; u.charge = 0; u.movedTiles = 0;
  if (u.cooldown > 0) u.cooldown--;
  const terr = terrainAt(battle.map, u.x, u.y);
  if (terr && terr.heal && u.hp < u.maxHp) {
    const healed = Math.min(terr.heal, u.maxHp - u.hp);
    u.hp += healed;
    addFloat(u.x, u.y, `+${healed}`, '#7fe8a8');
    addLog(`${u.name} recovers ${healed} HP on the banner fort.`);
  }
  moved = false; moveStart = { x: u.x, y: u.y };
  cursor = { x: u.x, y: u.y };
  reach = reachable(battle.map, battle.units, u);
  banner = { text: u.side === 'player' ? `${u.name}'s turn` : `${u.name} — enemy turn`,
             sub: CLASSES[u.cls].label, until: timeMs + 1100 };
  say(`${u.name}, ${CLASSES[u.cls].label}, ${u.hp} of ${u.maxHp} HP. ${u.side === 'player' ? 'Click a blue tile to move, a red-ringed enemy to attack.' : 'Enemy is acting.'}`);
  if (u.side === 'enemy') {
    phase = 'enemy';
    if (!shotMode) setTimeout(enemyAct, 620);
  } else {
    phase = 'move';
  }
}

function endTurn() {
  const u = current();
  if (u) {
    if (u.slow > 0) u.slow--;
    u.acted = true;
  }
  battle.queue.shift();
  const outcome = battleOutcome(battle.units);
  if (outcome) return endBattle(outcome);
  beginTurn();
}

function endBattle(outcome) {
  phase = 'over';
  screen = outcome === 'victory'
    ? (battle.mapIndex >= MAPS.length - 1 ? 'complete' : 'victory')
    : 'defeat';
  if (outcome === 'victory') sfx.win(); else sfx.lose();
  say(outcome === 'victory' ? 'Victory! The causeway is held.' : 'Defeat. The banner has fallen.');
}

function addFloat(x, y, text, color = '#fff', big = false) {
  floats.push({ x, y, text, color, big, born: timeMs });
}
function burst(x, y, color, n = 16) {
  const cx = BOARD.x + (x + 0.5) * BOARD.tile, cy = BOARD.y + (y + 0.5) * BOARD.tile;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (x * 7 + y * 3) % 1;
    particles.push({ x: cx, y: cy, vx: Math.cos(a) * (40 + (i % 5) * 22),
      vy: Math.sin(a) * (40 + (i % 5) * 22) - 30, color, born: timeMs, life: 520 });
  }
}

function animateMove(unit, path, done) {
  if (!path || path.length < 2) { done(); return; }
  phase = 'anim';
  tween = { unit, path, seg: 0, t: 0, done, fromX: unit.x, fromY: unit.y };
  sfx.move();
}

function describeEvents(events) {
  for (const e of events) {
    if (e.kind === 'miss' || e.kind === 'counter-miss') {
      addFloat(e.to.x, e.to.y, 'MISS', '#cfe3f2');
      addLog(`${e.from.name} misses ${e.to.name}.`);
      sfx.miss();
    } else {
      const crit = e.kind.includes('crit');
      addFloat(e.to.x, e.to.y, (crit ? 'CRIT ' : '') + '-' + e.dmg, crit ? '#ffd24c' : '#ff8a7a', crit);
      burst(e.to.x, e.to.y, e.to.side === 'enemy' ? '#ffb199' : '#9fd8f2', crit ? 26 : 15);
      addLog(`${e.from.name} ${e.kind.startsWith('counter') ? 'counters' : 'hits'} ${e.to.name} for ${e.dmg}${crit ? ' (critical!)' : ''}.`,
        e.to.side === 'enemy' ? '#a8e8b8' : '#ffb199');
      if (e.to.side === 'enemy') stats.dealt += e.dmg; else stats.taken += e.dmg;
      if (crit) { sfx.crit(); shake = 6; } else sfx.hit();
      if (!e.to.alive) {
        addLog(`${e.to.name} falls!`, '#ffd24c');
        burst(e.to.x, e.to.y, '#ffffff', 30);
        if (e.to.side === 'enemy') stats.kills++;
        sfx.die();
      }
    }
  }
}

function playerAttack(target) {
  const u = current();
  const bonus = u.charge && u.movedTiles >= 3 ? u.charge : 0;
  if (u.cls === 'archer') sfx.bow();
  if (u.cls === 'mage' || u.cls === 'cleric') sfx.magic();
  const events = strike(battle.map, u, target, battle.rng, bonus);
  describeEvents(events);
  phase = 'anim';
  setTimeout(endTurn, shotMode ? 0 : 780);
}

function playerAbilityAt(x, y) {
  const u = current();
  u.cooldown = 3;
  if (u.cls === 'archer' || u.cls === 'mage') {
    if (u.cls === 'archer') sfx.bow(); else sfx.magic();
    const events = applyArea(battle.map, battle.units, u, x, y, battle.rng);
    if (!events.length) addLog(`${u.name}'s ${CLASSES[u.cls].ability} finds no target.`);
    for (const e of events) {
      addFloat(e.to.x, e.to.y, '-' + e.dmg, u.cls === 'mage' ? '#9fe8ff' : '#ffd24c');
      burst(e.to.x, e.to.y, u.cls === 'mage' ? '#9fe8ff' : '#f2c94c', 18);
      addLog(`${CLASSES[u.cls].ability} hits ${e.to.name} for ${e.dmg}${e.kind === 'frost' ? ' and slows them' : ''}.`, '#a8e8b8');
      stats.dealt += e.dmg;
      if (!e.to.alive) { addLog(`${e.to.name} falls!`, '#ffd24c'); stats.kills++; sfx.die(); }
    }
    phase = 'anim';
    setTimeout(endTurn, shotMode ? 0 : 820);
    return;
  }
  if (u.cls === 'cleric') {
    const target = unitAt(battle.units, x, y);
    if (!target || target.side !== 'player') return;
    const healed = Math.min(healAmount(u), target.maxHp - target.hp);
    target.hp += healed;
    addFloat(target.x, target.y, '+' + healed, '#7fe8a8', true);
    burst(target.x, target.y, '#7fe8a8', 20);
    addLog(`${u.name} mends ${target.name} for ${healed} HP.`, '#a8e8b8');
    sfx.heal();
    phase = 'anim';
    setTimeout(endTurn, shotMode ? 0 : 720);
  }
}

function useStanceAbility() {
  const u = current();
  if (!u || u.cooldown > 0) return;
  u.cooldown = 3;
  if (u.cls === 'knight') {
    u.guard = 6;
    for (const a of battle.units) {
      if (a.alive && a.side === 'player' && a.id !== u.id &&
          Math.abs(a.x - u.x) + Math.abs(a.y - u.y) === 1) a.guard = Math.max(a.guard, 3);
    }
    addLog(`${u.name} raises the Aegis Wall (+6 DEF, allies +3).`, '#9fd8f2');
    burst(u.x, u.y, '#9fd8f2', 18); sfx.magic();
  } else if (u.cls === 'lancer') {
    u.charge = 5;
    addLog(`${u.name} lowers the lance — Tide Charge armed (+5 after moving 3+).`, '#9fd8f2');
    sfx.select();
  } else if (u.cls === 'rogue') {
    u.veil = 40; u.slow = 0;
    addLog(`${u.name} vanishes into the Salt Veil (+40 avoid).`, '#d8c8ff');
    burst(u.x, u.y, '#b79fe8', 18); sfx.magic();
  }
  phase = moved ? 'act' : 'move';
}

function enemyAct() {
  const u = current();
  if (!u || screen !== 'battle') return;
  const plan = planEnemy(battle.map, battle.units, u);
  const reachNow = reachable(battle.map, battle.units, u);
  const path = plan ? pathTo(reachNow, plan.x, plan.y) : null;
  const finish = () => {
    u.movedTiles = path ? path.length - 1 : 0;
    if (plan && plan.target && plan.target.alive && canHit(u, plan.target)) {
      if (u.cls === 'bowman') sfx.bow();
      if (u.cls === 'hexer') sfx.magic();
      describeEvents(strike(battle.map, u, plan.target, battle.rng));
      setTimeout(endTurn, 820);
    } else {
      addLog(`${u.name} advances.`);
      setTimeout(endTurn, 420);
    }
  };
  if (path && path.length > 1) animateMove(u, path, finish);
  else finish();
}

// ---------------------------------------------------------------- input
function tileFromEvent(ev) {
  const rect = canvas.getBoundingClientRect();
  const px = (ev.clientX - rect.left) / rect.width * W;
  const py = (ev.clientY - rect.top) / rect.height * H;
  return { px, py,
    tx: Math.floor((px - BOARD.x) / BOARD.tile),
    ty: Math.floor((py - BOARD.y) / BOARD.tile) };
}
function inBoard(x, y) { return x >= 0 && y >= 0 && x < COLS && y < ROWS; }

function clickTile(x, y) {
  if (screen !== 'battle' || phase === 'anim' || phase === 'enemy' || phase === 'over') return;
  const u = current();
  if (!u || u.side !== 'player') return;
  cursor = { x, y };
  const occ = unitAt(battle.units, x, y);

  if (phase === 'ability') {
    const range = abilityRange(u);
    if (Math.abs(x - u.x) + Math.abs(y - u.y) <= range) {
      if (u.cls === 'cleric') {
        if (occ && occ.side === 'player') return playerAbilityAt(x, y);
      } else return playerAbilityAt(x, y);
    }
    phase = moved ? 'act' : 'move';
    return;
  }
  // Attack: click a red-ringed enemy in range from here.
  if (occ && occ.side === 'enemy' && canHit(u, occ)) return playerAttack(occ);
  // Move: click a blue tile.
  if (!moved && reach.has(key(x, y)) && !(x === u.x && y === u.y)) {
    const path = pathTo(reach, x, y);
    animateMove(u, path, () => {
      u.movedTiles = path.length - 1;
      moved = true;
      phase = 'act';
      reach = new Map();
      say(`${u.name} moved. Click a red-ringed enemy to attack, use an ability, or press E to wait.`);
    });
    return;
  }
  sfx.select();
}

canvas.addEventListener('pointermove', (ev) => {
  const { tx, ty } = tileFromEvent(ev);
  hover = inBoard(tx, ty) ? { x: tx, y: ty } : null;
  if (hover && screen === 'battle') cursor = hover;
});
canvas.addEventListener('pointerdown', (ev) => {
  const { px, py, tx, ty } = tileFromEvent(ev);
  for (const b of buttons) {
    if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h && !b.disabled) {
      b.action(); return;
    }
  }
  if (inBoard(tx, ty)) clickTile(tx, ty);
});
window.addEventListener('keydown', (ev) => {
  const k = ev.key.toLowerCase();
  if (k === 'm') { muted = !muted; return; }
  if (k === 'h') { showHelp = !showHelp; return; }
  if (screen === 'title' && (k === 'enter' || k === ' ')) { newBattle(0); return; }
  if ((screen === 'victory' || screen === 'complete' || screen === 'defeat') && k === 'enter') {
    newBattle(screen === 'victory' ? battle.mapIndex + 1 : screen === 'complete' ? 0 : battle.mapIndex);
    return;
  }
  if (screen !== 'battle') return;
  const dirs = { arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0],
                 arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1] };
  if (dirs[k]) {
    cursor.x = Math.max(0, Math.min(COLS - 1, cursor.x + dirs[k][0]));
    cursor.y = Math.max(0, Math.min(ROWS - 1, cursor.y + dirs[k][1]));
    hover = { ...cursor };
    ev.preventDefault(); return;
  }
  if (k === 'enter' || k === ' ') { clickTile(cursor.x, cursor.y); ev.preventDefault(); return; }
  if (k === 'escape') { phase = moved ? 'act' : 'move'; showHelp = false; return; }
  const u = current();
  if (!u || u.side !== 'player' || phase === 'anim' || phase === 'enemy') return;
  if (k === 'e') { addLog(`${u.name} waits.`); endTurn(); }
  if (k === 'q') abilityButton();
  if (k === 'u') undoMove();
});

function abilityButton() {
  const u = current();
  if (!u || u.side !== 'player' || u.cooldown > 0 || phase === 'anim' || phase === 'enemy') return;
  if (abilityRange(u) > 0) { phase = 'ability'; sfx.select(); }
  else useStanceAbility();
}
function undoMove() {
  const u = current();
  if (!u || !moved || phase === 'anim' || phase === 'enemy') return;
  u.x = moveStart.x; u.y = moveStart.y; u.movedTiles = 0;
  moved = false; phase = 'move';
  reach = reachable(battle.map, battle.units, u);
  sfx.select();
}

// ---------------------------------------------------------------- drawing
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(str, x, y, size = 14, color = '#eef4fa', align = 'left', weight = 600, font = 'system-ui, sans-serif') {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
function wrap(str, x, y, maxW, size = 13, color = '#cfe3f2', lh = 17, weight = 500) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  const words = str.split(' ');
  let line = '', yy = y;
  for (const word of words) {
    if (ctx.measureText(line + word).width > maxW && line) {
      text(line.trim(), x, yy, size, color, 'left', weight);
      line = ''; yy += lh;
    }
    line += word + ' ';
  }
  if (line.trim()) text(line.trim(), x, yy, size, color, 'left', weight);
  return yy + lh;
}
// Stable per-tile pseudo-random for texture.
function tileRand(x, y, n) {
  let s = (x * 374761393 + y * 668265263 + n * 2246822519) >>> 0;
  s = (s ^ (s >> 13)) >>> 0; s = Math.imul(s, 1274126177) >>> 0;
  return ((s ^ (s >> 16)) >>> 0) / 4294967296;
}

function drawBackdrop() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#10283e'); g.addColorStop(0.55, '#0a1a2a'); g.addColorStop(1, '#06101c');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // Distant waves + stars of sea-spray.
  ctx.strokeStyle = 'rgba(127,212,232,0.10)'; ctx.lineWidth = 2;
  for (let i = 0; i < 26; i++) {
    const x = tileRand(i, 3, 1) * W, y = tileRand(i, 7, 2) * H;
    ctx.beginPath(); ctx.arc(x, y, 14 + tileRand(i, 1, 3) * 22, Math.PI * 1.08, Math.PI * 1.62); ctx.stroke();
  }
}

function drawTile(map, x, y) {
  const px = BOARD.x + x * BOARD.tile, py = BOARD.y + y * BOARD.tile, t = BOARD.tile;
  const glyph = glyphAt(map, x, y);
  const r = tileRand(x, y, 0);
  const base = {
    '.': ['#4d7c4a', '#55854e'], '=': ['#9a8a6d', '#a59477'], 'f': ['#3d6b40', '#437348'],
    'h': ['#7d8a52', '#87945a'], 's': ['#4a8aa8', '#5296b4'], '~': ['#1d5a7d', '#21648a'],
    '#': ['#6b6f78', '#74787f'], '+': ['#8a7a4d', '#96865a'],
  }[glyph];
  const g = ctx.createLinearGradient(px, py, px, py + t);
  g.addColorStop(0, base[0]); g.addColorStop(1, base[1]);
  ctx.fillStyle = g; ctx.fillRect(px, py, t, t);
  ctx.strokeStyle = 'rgba(10,22,34,0.35)'; ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, t - 1, t - 1);

  if (glyph === '.' || glyph === 'f' || glyph === 'h') {
    ctx.strokeStyle = 'rgba(20,50,24,0.5)'; ctx.lineWidth = 1.6;
    for (let i = 0; i < 5; i++) {
      const gx = px + 6 + tileRand(x, y, i + 1) * (t - 12);
      const gy = py + 10 + tileRand(x, y, i + 9) * (t - 14);
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx - 2, gy - 6);
      ctx.moveTo(gx + 3, gy); ctx.lineTo(gx + 5, gy - 6); ctx.stroke();
    }
  }
  if (glyph === 'f') {
    for (let i = 0; i < 3; i++) {
      const tx = px + 14 + tileRand(x, y, 20 + i) * (t - 28);
      const ty = py + 16 + tileRand(x, y, 30 + i) * (t - 24);
      const s = 0.8 + tileRand(x, y, 40 + i) * 0.5;
      ctx.fillStyle = '#4a3421'; ctx.fillRect(tx - 2 * s, ty + 8 * s, 4 * s, 8 * s);
      for (let layer = 0; layer < 3; layer++) {
        const wdt = (22 - layer * 5) * s, top = ty - 16 * s + layer * 8 * s;
        ctx.fillStyle = ['#1f4d2e', '#27613a', '#2f7345'][layer];
        ctx.beginPath(); ctx.moveTo(tx - wdt / 2, top + 14 * s);
        ctx.lineTo(tx, top); ctx.lineTo(tx + wdt / 2, top + 14 * s); ctx.closePath(); ctx.fill();
      }
    }
  }
  if (glyph === 'h') {
    ctx.fillStyle = 'rgba(90,96,58,0.9)';
    ctx.beginPath(); ctx.ellipse(px + t / 2, py + t * 0.68, t * 0.42, t * 0.3, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#a8b878';
    ctx.beginPath(); ctx.ellipse(px + t / 2, py + t * 0.52, t * 0.24, t * 0.17, 0, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = 'rgba(60,64,36,0.7)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px + 14, py + 46); ctx.lineTo(px + 26, py + 34);
    ctx.lineTo(px + 38, py + 44); ctx.lineTo(px + 50, py + 34); ctx.stroke();
  }
  if (glyph === '~' || glyph === 's') {
    ctx.strokeStyle = glyph === '~' ? 'rgba(159,216,242,0.55)' : 'rgba(220,245,255,0.65)';
    ctx.lineWidth = 2.2;
    for (let i = 0; i < 3; i++) {
      const wy = py + 14 + i * 18 + r * 4;
      const off = Math.sin(timeMs / 700 + x + i) * 3;
      ctx.beginPath();
      ctx.arc(px + 16 + off, wy, 9, Math.PI * 1.05, Math.PI * 1.75);
      ctx.arc(px + 40 + off, wy, 9, Math.PI * 1.05, Math.PI * 1.75);
      ctx.stroke();
    }
    if (glyph === 's') { ctx.fillStyle = 'rgba(214,196,150,0.5)';
      ctx.beginPath(); ctx.ellipse(px + 20 + r * 24, py + 44, 13, 5, 0, 0, Math.PI * 2); ctx.fill(); }
  }
  if (glyph === '=') {
    ctx.strokeStyle = 'rgba(70,58,40,0.55)'; ctx.lineWidth = 2;
    for (let i = 1; i < 3; i++) {
      ctx.beginPath(); ctx.moveTo(px + 3, py + i * t / 3); ctx.lineTo(px + t - 3, py + i * t / 3); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(px + t / 2, py + 3); ctx.lineTo(px + t / 2, py + t - 3); ctx.stroke();
    ctx.fillStyle = 'rgba(255,244,214,0.16)';
    ctx.fillRect(px + 5, py + 5, t - 10, 7);
  }
  if (glyph === '#') {
    ctx.fillStyle = '#565b64'; ctx.fillRect(px + 4, py + 10, t - 8, t - 16);
    ctx.strokeStyle = 'rgba(20,22,28,0.6)'; ctx.lineWidth = 2;
    for (let row = 0; row < 3; row++) {
      const yy = py + 10 + row * 16;
      ctx.beginPath(); ctx.moveTo(px + 4, yy + 16); ctx.lineTo(px + t - 4, yy + 16); ctx.stroke();
      for (let col = 0; col < 3; col++) {
        const xx = px + 4 + ((col + (row % 2) * 0.5) * (t - 8) / 3);
        ctx.beginPath(); ctx.moveTo(xx, yy); ctx.lineTo(xx, yy + 16); ctx.stroke();
      }
    }
    ctx.fillStyle = '#7d828c';
    for (let i = 0; i < 4; i++) ctx.fillRect(px + 4 + i * (t - 8) / 4, py + 2, (t - 8) / 4 - 3, 9);
  }
  if (glyph === '+') {
    ctx.strokeStyle = '#f2c94c'; ctx.lineWidth = 2.4;
    ctx.strokeRect(px + 6, py + 6, t - 12, t - 12);
    ctx.fillStyle = '#5a4632'; ctx.fillRect(px + t / 2 - 2, py + 8, 4, 34);
    const wave = Math.sin(timeMs / 420 + x) * 3;
    ctx.fillStyle = '#2e7fb8';
    ctx.beginPath(); ctx.moveTo(px + t / 2 + 2, py + 9);
    ctx.quadraticCurveTo(px + t / 2 + 16, py + 12 + wave, px + t / 2 + 26, py + 10 + wave);
    ctx.quadraticCurveTo(px + t / 2 + 15, py + 19 + wave, px + t / 2 + 2, py + 21);
    ctx.closePath(); ctx.fill();
    text('⚑', px + t / 2 + 12, py + 15, 13, '#f2c94c', 'center', 700);
  }
}

function drawUnit(u, cx, cy, scale = 1, opts = {}) {
  const team = TEAM[u.side];
  const bob = opts.still ? 0 : Math.sin(timeMs / 480 + u.id * 1.7) * 1.6;
  const s = scale * (u.boss ? 1.18 : 1);
  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.scale(s, s);
  if (opts.dim) ctx.globalAlpha = 0.55;
  // Shadow + team ring
  ctx.fillStyle = 'rgba(4,12,20,0.4)';
  ctx.beginPath(); ctx.ellipse(0, 24, 19, 6, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = team.main; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(0, 23, 20, 7, 0, 0, Math.PI * 2); ctx.stroke();
  // Cloak / body
  const g = ctx.createLinearGradient(0, -12, 0, 24);
  g.addColorStop(0, CLASS_COLOR[u.cls]); g.addColorStop(1, team.dark);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(-13, 23); ctx.quadraticCurveTo(-15, -4, -8, -11);
  ctx.lineTo(8, -11); ctx.quadraticCurveTo(15, -4, 13, 23);
  ctx.quadraticCurveTo(0, 18, -13, 23); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(6,16,26,0.55)'; ctx.lineWidth = 1.6; ctx.stroke();
  // Belt + chest emblem
  ctx.fillStyle = team.trim; ctx.fillRect(-10, 7, 20, 4);
  text(CLASS_GLYPH[u.cls], 0, -1, 15, '#ffffff', 'center', 700);
  // Head
  ctx.fillStyle = u.side === 'enemy' ? '#d8b49a' : '#f2c9a0';
  ctx.beginPath(); ctx.arc(0, -19, 9.5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(6,16,26,0.4)'; ctx.lineWidth = 1.2; ctx.stroke();
  // Eyes
  ctx.fillStyle = '#1c2733';
  ctx.beginPath(); ctx.arc(-3.4, -19, 1.3, 0, Math.PI * 2); ctx.arc(3.4, -19, 1.3, 0, Math.PI * 2); ctx.fill();
  // Headgear per class
  ctx.fillStyle = team.dark;
  if (u.cls === 'knight' || u.cls === 'warden' || u.cls === 'brute') {
    ctx.beginPath(); ctx.arc(0, -21, 10.5, Math.PI, 0); ctx.fill();
    ctx.fillRect(-10.5, -22, 21, 4);
    ctx.fillStyle = team.trim; ctx.fillRect(-1.6, -33, 3.2, 8); // plume / crest
    if (u.boss) { ctx.fillStyle = '#f2c94c';
      for (let i = -1; i <= 1; i++) { ctx.beginPath();
        ctx.moveTo(i * 7 - 3, -29); ctx.lineTo(i * 7, -38); ctx.lineTo(i * 7 + 3, -29); ctx.fill(); } }
  } else if (u.cls === 'mage' || u.cls === 'hexer' || u.cls === 'cleric') {
    ctx.beginPath(); ctx.moveTo(-12, -24); ctx.lineTo(0, -42); ctx.lineTo(12, -24); ctx.closePath();
    ctx.fillStyle = CLASS_COLOR[u.cls]; ctx.fill();
    ctx.fillStyle = team.trim; ctx.fillRect(-12, -26, 24, 4);
  } else if (u.cls === 'rogue' || u.cls === 'skirm') {
    ctx.beginPath(); ctx.arc(0, -20, 11, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-11, -20); ctx.lineTo(-14, -6); ctx.lineTo(-6, -12); ctx.closePath(); ctx.fill();
  } else {
    ctx.beginPath(); ctx.arc(0, -22, 10, Math.PI, 0); ctx.fill(); // hair / cap
    ctx.fillStyle = team.trim; ctx.fillRect(-10, -24, 20, 3);
  }
  // Weapon (right hand)
  ctx.strokeStyle = '#d9e2ec'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  const wx = 15, wy = 2;
  if (u.cls === 'knight' || u.cls === 'warden') {
    ctx.beginPath(); ctx.moveTo(wx, wy + 8); ctx.lineTo(wx + 7, wy - 16); ctx.stroke();
    ctx.strokeStyle = team.trim; ctx.lineWidth = 3.4;
    ctx.beginPath(); ctx.moveTo(wx - 3, wy + 4); ctx.lineTo(wx + 5, wy + 9); ctx.stroke();
    // Shield (left)
    ctx.fillStyle = team.main;
    ctx.beginPath(); ctx.moveTo(-20, -6); ctx.lineTo(-9, -6); ctx.lineTo(-9, 8);
    ctx.quadraticCurveTo(-14.5, 15, -20, 8); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = team.trim; ctx.lineWidth = 2; ctx.stroke();
    text('⚓', -14.5, 2, 11, '#fff', 'center', 700);
  } else if (u.cls === 'lancer') {
    ctx.strokeStyle = '#8a6a42'; ctx.lineWidth = 3.4;
    ctx.beginPath(); ctx.moveTo(wx - 4, wy + 16); ctx.lineTo(wx + 9, wy - 26); ctx.stroke();
    ctx.fillStyle = '#e8f0f8';
    ctx.beginPath(); ctx.moveTo(wx + 9, wy - 34); ctx.lineTo(wx + 5, wy - 24); ctx.lineTo(wx + 13, wy - 24); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#57c7a3';
    ctx.beginPath(); ctx.moveTo(wx + 8, wy - 24); ctx.lineTo(wx + 20, wy - 19 + Math.sin(timeMs / 300) * 2);
    ctx.lineTo(wx + 7, wy - 15); ctx.closePath(); ctx.fill();
  } else if (u.cls === 'archer' || u.cls === 'bowman') {
    ctx.strokeStyle = '#8a6a42'; ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.arc(wx + 2, wy - 4, 17, -Math.PI * 0.42, Math.PI * 0.42); ctx.stroke();
    ctx.strokeStyle = 'rgba(240,248,255,0.85)'; ctx.lineWidth = 1.4;
    const bx = wx + 2 + Math.cos(Math.PI * 0.42) * 17;
    ctx.beginPath(); ctx.moveTo(bx, wy - 4 - Math.sin(Math.PI * 0.42) * 17);
    ctx.lineTo(bx, wy - 4 + Math.sin(Math.PI * 0.42) * 17); ctx.stroke();
    ctx.strokeStyle = '#d9e2ec'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(wx - 8, wy - 4); ctx.lineTo(wx + 16, wy - 4); ctx.stroke();
  } else if (u.cls === 'mage' || u.cls === 'hexer' || u.cls === 'cleric') {
    ctx.strokeStyle = '#6a4a2e'; ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.moveTo(wx, wy + 16); ctx.lineTo(wx + 4, wy - 22); ctx.stroke();
    const glow = 0.65 + Math.sin(timeMs / 260 + u.id) * 0.35;
    ctx.fillStyle = u.cls === 'cleric' ? '#ffe89a' : u.cls === 'mage' ? '#9fe8ff' : '#e89aff';
    ctx.globalAlpha = glow;
    ctx.beginPath(); ctx.arc(wx + 4, wy - 27, 6.5, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = opts.dim ? 0.55 : 1;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(wx + 4, wy - 27, 2.6, 0, Math.PI * 2); ctx.fill();
  } else if (u.cls === 'rogue' || u.cls === 'skirm') {
    ctx.beginPath(); ctx.moveTo(wx, wy + 6); ctx.lineTo(wx + 10, wy - 8); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-wx, wy + 6); ctx.lineTo(-wx - 10, wy - 8); ctx.stroke();
  } else { // brute axe
    ctx.strokeStyle = '#6a4a2e'; ctx.lineWidth = 3.6;
    ctx.beginPath(); ctx.moveTo(wx - 2, wy + 14); ctx.lineTo(wx + 6, wy - 16); ctx.stroke();
    ctx.fillStyle = '#c8d2dc';
    ctx.beginPath(); ctx.moveTo(wx + 6, wy - 20); ctx.quadraticCurveTo(wx + 20, wy - 14, wx + 16, wy - 2);
    ctx.quadraticCurveTo(wx + 9, wy - 6, wx + 5, wy - 6); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

function drawHpBar(u, cx, cy, w = 46) {
  const ratio = Math.max(0, u.hp / u.maxHp);
  ctx.fillStyle = 'rgba(4,12,20,0.75)'; rr(cx - w / 2 - 1, cy - 1, w + 2, 8, 3); ctx.fill();
  ctx.fillStyle = ratio > 0.5 ? '#57d977' : ratio > 0.25 ? '#f2c94c' : '#e5534b';
  if (ratio > 0) { rr(cx - w / 2, cy, w * ratio, 6, 3); ctx.fill(); }
  text(`${u.hp}`, cx + w / 2 + 9, cy + 3, 11, '#ffffff', 'left', 800);
}

function drawBoard() {
  const map = battle.map;
  // Frame
  ctx.fillStyle = '#0d2236';
  rr(BOARD.x - 8, BOARD.y - 8, COLS * BOARD.tile + 16, ROWS * BOARD.tile + 16, 14); ctx.fill();
  ctx.strokeStyle = '#c9a227'; ctx.lineWidth = 2.4;
  rr(BOARD.x - 8, BOARD.y - 8, COLS * BOARD.tile + 16, ROWS * BOARD.tile + 16, 14); ctx.stroke();

  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) drawTile(map, x, y);

  const u = current();
  const playerTurn = u && u.side === 'player' && screen === 'battle' &&
    phase !== 'anim' && phase !== 'enemy' && phase !== 'over';

  if (playerTurn && phase === 'ability' && abilityRange(u) > 0) {
    // Ability range + 3x3 preview under cursor
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      if (Math.abs(x - u.x) + Math.abs(y - u.y) <= abilityRange(u)) {
        ctx.fillStyle = 'rgba(185,120,255,0.20)';
        ctx.fillRect(BOARD.x + x * BOARD.tile + 2, BOARD.y + y * BOARD.tile + 2, BOARD.tile - 4, BOARD.tile - 4);
      }
    }
    if (hover && Math.abs(hover.x - u.x) + Math.abs(hover.y - u.y) <= abilityRange(u)) {
      for (const t of areaTiles(hover.x, hover.y)) {
        ctx.fillStyle = u.cls === 'cleric' ? 'rgba(87,217,119,0.4)' : 'rgba(255,120,90,0.45)';
        ctx.fillRect(BOARD.x + t.x * BOARD.tile + 2, BOARD.y + t.y * BOARD.tile + 2, BOARD.tile - 4, BOARD.tile - 4);
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.6;
        ctx.strokeRect(BOARD.x + t.x * BOARD.tile + 2, BOARD.y + t.y * BOARD.tile + 2, BOARD.tile - 4, BOARD.tile - 4);
      }
    }
  } else if (playerTurn) {
    // Attack-range ring tiles (red corner brackets) from current position.
    for (const t of attackTiles(u)) {
      const px = BOARD.x + t.x * BOARD.tile, py = BOARD.y + t.y * BOARD.tile, s = BOARD.tile;
      ctx.fillStyle = 'rgba(229,83,75,0.13)';
      ctx.fillRect(px + 2, py + 2, s - 4, s - 4);
      ctx.strokeStyle = 'rgba(255,110,95,0.85)'; ctx.lineWidth = 2.4;
      const c = 11;
      for (const [cx, cy, dx, dy] of [[px + 3, py + 3, 1, 1], [px + s - 3, py + 3, -1, 1],
                                      [px + 3, py + s - 3, 1, -1], [px + s - 3, py + s - 3, -1, -1]]) {
        ctx.beginPath(); ctx.moveTo(cx + dx * c, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy + dy * c); ctx.stroke();
      }
    }
    // Movement range (blue) with cost pips.
    if (!moved && phase === 'move') {
      for (const node of reach.values()) {
        if (node.x === u.x && node.y === u.y) continue;
        const px = BOARD.x + node.x * BOARD.tile, py = BOARD.y + node.y * BOARD.tile;
        ctx.fillStyle = 'rgba(66,165,245,0.42)';
        rr(px + 3, py + 3, BOARD.tile - 6, BOARD.tile - 6, 8); ctx.fill();
        ctx.strokeStyle = 'rgba(190,230,255,0.8)'; ctx.lineWidth = 1.4;
        rr(px + 3, py + 3, BOARD.tile - 6, BOARD.tile - 6, 8); ctx.stroke();
      }
      // Path preview to cursor
      if (hover && reach.has(key(hover.x, hover.y))) {
        const path = pathTo(reach, hover.x, hover.y);
        if (path && path.length > 1) {
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3.4; ctx.setLineDash([2, 7]); ctx.lineCap = 'round';
          ctx.beginPath();
          path.forEach((p, i) => {
            const cx = BOARD.x + (p.x + 0.5) * BOARD.tile, cy = BOARD.y + (p.y + 0.5) * BOARD.tile;
            if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
          });
          ctx.stroke(); ctx.setLineDash([]);
        }
      }
    }
  }

  // Cursor
  if (screen === 'battle' && inBoard(cursor.x, cursor.y)) {
    const px = BOARD.x + cursor.x * BOARD.tile, py = BOARD.y + cursor.y * BOARD.tile;
    ctx.strokeStyle = '#ffd24c'; ctx.lineWidth = 3;
    rr(px + 2, py + 2, BOARD.tile - 4, BOARD.tile - 4, 9); ctx.stroke();
  }

  // Units sorted by row for overlap.
  const sorted = battle.units.filter((x) => x.alive).sort((a, b) => a.y - b.y);
  for (const unit of sorted) {
    let cx = BOARD.x + (unit.x + 0.5) * BOARD.tile;
    let cy = BOARD.y + (unit.y + 0.52) * BOARD.tile;
    if (tween && tween.unit.id === unit.id) {
      const a = tween.path[tween.seg], b = tween.path[tween.seg + 1];
      if (a && b) {
        const fx = BOARD.x + (a.x + 0.5) * BOARD.tile, fy = BOARD.y + (a.y + 0.52) * BOARD.tile;
        const tx = BOARD.x + (b.x + 0.5) * BOARD.tile, ty = BOARD.y + (b.y + 0.52) * BOARD.tile;
        cx = fx + (tx - fx) * tween.t; cy = fy + (ty - fy) * tween.t - Math.sin(tween.t * Math.PI) * 7;
      }
    }
    const isCurrent = u && unit.id === u.id && screen === 'battle';
    if (isCurrent) {
      const pulse = 1 + Math.sin(timeMs / 240) * 0.06;
      ctx.strokeStyle = unit.side === 'player' ? '#ffd24c' : '#ff6e5f';
      ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.ellipse(cx, cy + 24, 25 * pulse, 9 * pulse, 0, 0, Math.PI * 2); ctx.stroke();
      text('▼', cx, cy - 52 + Math.sin(timeMs / 240) * 3, 17,
        unit.side === 'player' ? '#ffd24c' : '#ff6e5f', 'center', 800);
    }
    // Targetable enemy ring
    if (playerTurn && unit.side === 'enemy' && canHit(u, unit) && phase !== 'ability') {
      ctx.strokeStyle = '#ff5040'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cx, cy - 4, 27 + Math.sin(timeMs / 200) * 2, 0, Math.PI * 2); ctx.stroke();
      text('⚔', cx + 24, cy - 30, 16, '#ff8a7a', 'center', 800);
    }
    if (unit.guard > 0) text('🛡', cx - 24, cy - 28, 14, '#9fd8f2', 'center', 700);
    if (unit.slow > 0) text('❄', cx + 24, cy + 14, 14, '#9fe8ff', 'center', 700);
    if (unit.veil > 0) ctx.globalAlpha = 0.6;
    drawUnit(unit, cx, cy, 1, { dim: false });
    ctx.globalAlpha = 1;
    drawHpBar(unit, cx - 4, cy + 30);
    if (unit.boss || isCurrent) {
      ctx.fillStyle = 'rgba(4,12,20,0.72)';
      const wdt = ctx.measureText(unit.name).width + 34;
      rr(cx - wdt / 2, cy - 68, wdt, 17, 8); ctx.fill();
      text((unit.boss ? '♚ ' : '') + unit.name, cx, cy - 59, 12,
        unit.side === 'player' ? '#ffe89a' : '#ffb199', 'center', 800);
    }
  }

  // Particles + floats
  for (const p of particles) {
    const age = (timeMs - p.born) / p.life;
    if (age >= 1) continue;
    ctx.globalAlpha = 1 - age; ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x + p.vx * age, p.y + p.vy * age + 60 * age * age, 3.4 - age * 2, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const f of floats) {
    const age = (timeMs - f.born) / 1150;
    if (age >= 1) continue;
    const cx = BOARD.x + (f.x + 0.5) * BOARD.tile;
    const cy = BOARD.y + f.y * BOARD.tile - 6 - age * 38;
    ctx.globalAlpha = 1 - age * age;
    ctx.font = `900 ${f.big ? 27 : 21}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(4,12,20,0.85)';
    ctx.strokeText(f.text, cx, cy);
    ctx.fillStyle = f.color; ctx.fillText(f.text, cx, cy);
  }
  ctx.globalAlpha = 1;
}

function button(x, y, w, h, label, action, opts = {}) {
  const disabled = !!opts.disabled;
  const g = ctx.createLinearGradient(x, y, x, y + h);
  if (disabled) { g.addColorStop(0, '#2a3644'); g.addColorStop(1, '#1d2733'); }
  else if (opts.primary) { g.addColorStop(0, '#c9a227'); g.addColorStop(1, '#9a7a14'); }
  else if (opts.danger) { g.addColorStop(0, '#8a3a34'); g.addColorStop(1, '#642824'); }
  else { g.addColorStop(0, '#2e5a7d'); g.addColorStop(1, '#1d425e'); }
  ctx.fillStyle = g; rr(x, y, w, h, 10); ctx.fill();
  ctx.strokeStyle = disabled ? '#3d4c5e' : 'rgba(255,232,154,0.65)'; ctx.lineWidth = 1.6;
  rr(x, y, w, h, 10); ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, opts.size || 15,
    disabled ? '#7d8fa3' : opts.primary ? '#1c1606' : '#ffffff', 'center', 800);
  buttons.push({ x, y, w, h, action, disabled });
}

function drawTopBar() {
  ctx.fillStyle = 'rgba(8,20,34,0.92)'; ctx.fillRect(0, 0, W, 76);
  ctx.strokeStyle = 'rgba(201,162,39,0.7)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, 76); ctx.lineTo(W, 76); ctx.stroke();
  text('⚓', 44, 38, 30, '#f2c94c', 'center', 700);
  text('SALT BANNER', 68, 27, 25, '#ffffff', 'left', 900, 'Georgia, serif');
  text('T A C T I C S', 69, 55, 14, '#9fd8f2', 'left', 800);
  if (battle && screen !== 'title') {
    text(battle.map.title, 430, 27, 20, '#ffe89a', 'left', 800, 'Georgia, serif');
    const foes = battle.units.filter((x) => x.side === 'enemy' && x.alive).length;
    const allies = battle.units.filter((x) => x.side === 'player' && x.alive).length;
    text(`Round ${battle.round}   ·   Banner ${allies}   ·   Ashen ${foes}   ·   ${battle.map.objective}`,
      430, 55, 14, '#cfe3f2', 'left', 600);
  }
  button(1052, 16, 92, 44, showHelp ? '✕ Help' : '? Help', () => { showHelp = !showHelp; }, { size: 14 });
  button(1156, 16, 92, 44, muted ? '🔇 Muted' : '🔊 Sound', () => { muted = !muted; }, { size: 14 });
}

function drawPanel() {
  const x = PANEL.x, w = PANEL.w;
  ctx.fillStyle = 'rgba(10,26,42,0.94)';
  rr(x, 92, w, 576, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(201,162,39,0.75)'; ctx.lineWidth = 2;
  rr(x, 92, w, 576, 14); ctx.stroke();
  const u = current();
  let y = 116;

  // Turn order
  text('TURN ORDER', x + 18, y, 14, '#f2c94c', 'left', 900);
  text(`round ${battle.round}`, x + w - 18, y, 13, '#9fb8cc', 'right', 600);
  y += 14;
  const order = battle.queue.map((id) => battle.units.find((z) => z.id === id)).filter((z) => z && z.alive);
  const nextRound = initiative(battle.units).filter((z) => !order.includes(z));
  const chips = [...order, ...nextRound];
  let cx = x + 18;
  chips.forEach((unit, i) => {
    const isNow = i === 0 && order.length > 0;
    const cw = isNow ? 58 : 46;
    if (cx + cw > x + w - 14) { cx = x + 18; y += 56; }
    const upcoming = i >= order.length;
    ctx.globalAlpha = upcoming ? 0.45 : 1;
    ctx.fillStyle = isNow ? '#3d3410' : unit.side === 'player' ? '#173a54' : '#47202a';
    rr(cx, y, cw, 48, 9); ctx.fill();
    ctx.strokeStyle = isNow ? '#ffd24c' : unit.side === 'player' ? '#2e7fb8' : '#b83a3a';
    ctx.lineWidth = isNow ? 2.6 : 1.6; rr(cx, y, cw, 48, 9); ctx.stroke();
    drawUnit(unit, cx + cw / 2, y + 21, 0.5, { still: true });
    text(unit.name.split(' ').pop().slice(0, 7), cx + cw / 2, y + 41, 10.5,
      isNow ? '#ffe89a' : '#dbe9f5', 'center', 800);
    if (i < chips.length - 1) text('›', cx + cw + 3, y + 24, 14, '#7d8fa3', 'center', 800);
    ctx.globalAlpha = 1;
    cx += cw + 7;
  });
  y += 60;

  // Current unit card
  if (u) {
    ctx.fillStyle = u.side === 'player' ? 'rgba(23,58,84,0.85)' : 'rgba(71,32,42,0.85)';
    rr(x + 14, y, w - 28, 112, 11); ctx.fill();
    ctx.strokeStyle = 'rgba(255,232,154,0.4)'; ctx.lineWidth = 1.4;
    rr(x + 14, y, w - 28, 112, 11); ctx.stroke();
    drawUnit(u, x + 58, y + 58, 1.05, { still: true });
    text(u.name, x + 104, y + 24, 21, '#ffffff', 'left', 900, 'Georgia, serif');
    text(`${CLASSES[u.cls].label}${u.boss ? ' · BOSS' : ''} · ${u.side === 'player' ? 'Saltbanner' : 'Ashen Court'}`,
      x + 104, y + 47, 13, '#9fd8f2', 'left', 700);
    // HP bar
    const ratio = Math.max(0, u.hp / u.maxHp);
    ctx.fillStyle = 'rgba(4,12,20,0.8)'; rr(x + 104, y + 58, 250, 15, 7); ctx.fill();
    ctx.fillStyle = ratio > 0.5 ? '#57d977' : ratio > 0.25 ? '#f2c94c' : '#e5534b';
    if (ratio > 0) { rr(x + 105, y + 59, 248 * ratio, 13, 6); ctx.fill(); }
    text(`HP ${u.hp} / ${u.maxHp}`, x + 229, y + 66, 12, '#ffffff', 'center', 900);
    const rng = u.minR === u.maxR ? `${u.maxR}` : `${u.minR}–${u.maxR}`;
    text(`MOV ${Math.max(0, u.move - (u.slow ? 2 : 0))}   RNG ${rng}   ATK ${u.atk}   DEF ${u.def}${u.guard ? '+' + u.guard : ''}   SPD ${u.spd}   CRIT ${u.crit}%`,
      x + 104, y + 90, 13.5, '#dbe9f5', 'left', 700);
    text(`✦ ${CLASSES[u.cls].ability}${u.cooldown ? ` (ready in ${u.cooldown})` : ''}`,
      x + 104, y + 108, 13, u.cooldown ? '#7d8fa3' : '#ffe89a', 'left', 800);
    y += 122;
  }

  // Action buttons
  const playerTurn = u && u.side === 'player' && phase !== 'anim' && phase !== 'enemy' && phase !== 'over';
  const targets = playerTurn ? targetsFrom(battle.units, u) : [];
  const bw = (w - 40) / 2;
  button(x + 14, y, bw, 42, targets.length ? `⚔ Attack (${targets.length})` : '⚔ Attack',
    () => { if (targets.length === 1) playerAttack(targets[0]); else say('Click a red-ringed enemy to attack.'); },
    { disabled: !playerTurn || !targets.length, danger: true });
  button(x + 26 + bw, y, bw, 42, u ? `✦ ${CLASSES[u.cls].ability}` : '✦ Ability',
    abilityButton, { disabled: !playerTurn || !u || u.cooldown > 0 });
  y += 50;
  button(x + 14, y, bw, 38, '↩ Undo move', undoMove, { disabled: !playerTurn || !moved });
  button(x + 26 + bw, y, bw, 38, '⏭ Wait  [E]',
    () => { if (playerTurn) { addLog(`${u.name} waits.`); endTurn(); } },
    { disabled: !playerTurn, primary: true });
  y += 46;

  // Context card: forecast / hovered unit / terrain / ability help
  ctx.fillStyle = 'rgba(16,38,58,0.9)';
  rr(x + 14, y, w - 28, 88, 11); ctx.fill();
  ctx.strokeStyle = 'rgba(127,212,232,0.35)'; ctx.lineWidth = 1.3;
  rr(x + 14, y, w - 28, 88, 11); ctx.stroke();
  const hoverUnit = hover ? unitAt(battle.units, hover.x, hover.y) : null;
  if (phase === 'ability' && u) {
    text(`✦ ${CLASSES[u.cls].ability} — choose a target`, x + 28, y + 20, 15, '#e8ccff', 'left', 900);
    wrap(CLASSES[u.cls].abilityText + ' Esc cancels.', x + 28, y + 44, w - 56, 13, '#dbe9f5', 18);
  } else if (u && hoverUnit && hoverUnit.side !== u.side && u.side === 'player' && canHit(u, hoverUnit)) {
    const f = forecast(battle.map, u, hoverUnit, u.charge && u.movedTiles >= 3 ? u.charge : 0);
    text(`⚔ Forecast — ${u.name} → ${hoverUnit.name}`, x + 28, y + 20, 15, '#ffb199', 'left', 900);
    text(`Damage ${f.dmg}   Hit ${f.hit}%   Crit ${f.crit}%`, x + 28, y + 46, 15, '#ffffff', 'left', 800);
    text(f.counter ? `Counter: ${f.counterDmg} dmg at ${f.counterHit}% if they survive`
                   : 'No counterattack — out of their range.',
      x + 28, y + 70, 13, f.counter ? '#ffd24c' : '#a8e8b8', 'left', 700);
  } else if (hoverUnit) {
    const t = terrainAt(battle.map, hoverUnit.x, hoverUnit.y);
    text(`${hoverUnit.name} — ${CLASSES[hoverUnit.cls].label}`, x + 28, y + 20, 15, '#ffffff', 'left', 900);
    text(`HP ${hoverUnit.hp}/${hoverUnit.maxHp} · ATK ${hoverUnit.atk} · DEF ${hoverUnit.def} · MOV ${hoverUnit.move} · RNG ${hoverUnit.minR}–${hoverUnit.maxR}`,
      x + 28, y + 46, 13.5, '#dbe9f5', 'left', 700);
    text(`Standing on ${t.name}${t.def ? ` (+${t.def} DEF` : ''}${t.avo ? `, +${t.avo} avoid` : ''}${t.def || t.avo ? ')' : ''}`,
      x + 28, y + 70, 13, '#9fb8cc', 'left', 600);
  } else if (hover && inBoard(hover.x, hover.y)) {
    const t = terrainAt(battle.map, hover.x, hover.y);
    text(`${t.name}`, x + 28, y + 20, 15, '#ffe89a', 'left', 900);
    const bits = [];
    bits.push(isFinite(t.cost) ? `Move cost ${t.cost}` : 'Impassable');
    if (t.def) bits.push(`${t.def > 0 ? '+' : ''}${t.def} DEF`);
    if (t.avo) bits.push(`${t.avo > 0 ? '+' : ''}${t.avo} avoid`);
    if (t.atk) bits.push(`+${t.atk} ATK from here`);
    if (t.heal) bits.push(`heals ${t.heal} HP / turn`);
    wrap(bits.join(' · ') + '.', x + 28, y + 46, w - 56, 13.5, '#dbe9f5', 19);
    if (u && u.side === 'player') {
      text(moved ? 'Attack a red-ringed enemy, use an ability, or Wait.'
                 : 'Blue tiles: move · Red brackets: attack range.',
        x + 28, y + 78, 12.5, '#9fd8f2', 'left', 700);
    }
  }
  y += 98;

  // Battle log
  text('BATTLE LOG', x + 18, y, 12.5, '#f2c94c', 'left', 900);
  y += 17;
  for (const entry of log.slice(0, 4)) {
    text('• ' + entry.text, x + 18, y, 12.5, entry.color, 'left', 550);
    y += 18;
  }
}

function drawTitle() {
  // Painted harbor backdrop: sky, sea, causeway, banners, both hosts.
  const sky = ctx.createLinearGradient(0, 76, 0, 430);
  sky.addColorStop(0, '#274b6e'); sky.addColorStop(0.6, '#c97e4a'); sky.addColorStop(1, '#e8a85c');
  ctx.fillStyle = sky; ctx.fillRect(0, 76, W, 360);
  ctx.fillStyle = '#ffe9b0';
  ctx.beginPath(); ctx.arc(1010, 300, 62, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,220,150,0.35)';
  ctx.beginPath(); ctx.arc(1010, 300, 92, 0, Math.PI * 2); ctx.fill();
  // Ashen sails
  for (const [sx, sy, s] of [[150, 300, 1], [300, 330, 0.75], [1080, 350, 0.85]]) {
    ctx.fillStyle = '#3a2a30';
    ctx.beginPath(); ctx.moveTo(sx - 46 * s, sy + 26 * s); ctx.lineTo(sx + 46 * s, sy + 26 * s);
    ctx.lineTo(sx + 30 * s, sy + 42 * s); ctx.lineTo(sx - 30 * s, sy + 42 * s); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#2a1e22'; ctx.lineWidth = 4 * s;
    ctx.beginPath(); ctx.moveTo(sx, sy + 26 * s); ctx.lineTo(sx, sy - 66 * s); ctx.stroke();
    ctx.fillStyle = '#7a2f36';
    ctx.beginPath(); ctx.moveTo(sx, sy - 64 * s);
    ctx.quadraticCurveTo(sx + 44 * s, sy - 34 * s, sx, sy - 2 * s); ctx.closePath(); ctx.fill();
    text('☠', sx + 13 * s, sy - 32 * s, 20 * s, '#e8d8c8', 'center', 700);
  }
  const sea = ctx.createLinearGradient(0, 430, 0, H);
  sea.addColorStop(0, '#1d5a7d'); sea.addColorStop(1, '#0a2a42');
  ctx.fillStyle = sea; ctx.fillRect(0, 430, W, H - 430);
  ctx.strokeStyle = 'rgba(220,245,255,0.4)'; ctx.lineWidth = 2.4;
  for (let i = 0; i < 30; i++) {
    const x = tileRand(i, 11, 1) * W, y = 448 + tileRand(i, 13, 2) * 240;
    ctx.beginPath(); ctx.arc(x, y, 16, Math.PI * 1.05, Math.PI * 1.7); ctx.stroke();
  }
  // Causeway with a grid hint
  ctx.save();
  ctx.translate(640, 720);
  ctx.transform(1, 0, -0.22, 0.42, 0, 0);
  for (let gy = 0; gy < 5; gy++) for (let gx = -4; gx < 4; gx++) {
    ctx.fillStyle = (gx + gy) % 2 ? '#5d7d4e' : '#678a55';
    if (gx === -1 || gx === 0) ctx.fillStyle = (gy % 2) ? '#9a8a6d' : '#a59477';
    ctx.fillRect(gx * 92, -gy * 92 - 92, 90, 90);
  }
  ctx.restore();
  // The two hosts facing off
  const heroes = [['knight', 'player'], ['lancer', 'player'], ['archer', 'player'],
                  ['mage', 'player'], ['cleric', 'player'], ['rogue', 'player']];
  heroes.forEach(([cls, side], i) => {
    drawUnit({ cls, side, id: i + 1, boss: false }, 330 + (i % 3) * 86, 560 + Math.floor(i / 3) * 86, 1.25);
  });
  const foes = [['warden', 'enemy'], ['brute', 'enemy'], ['hexer', 'enemy'],
                ['bowman', 'enemy'], ['skirm', 'enemy'], ['brute', 'enemy']];
  foes.forEach(([cls, side], i) => {
    drawUnit({ cls, side, id: i + 21, boss: cls === 'warden' }, 800 + (i % 3) * 86, 560 + Math.floor(i / 3) * 86, 1.25);
  });

  // Title block
  ctx.fillStyle = 'rgba(6,16,28,0.55)';
  rr(290, 104, 700, 196, 18); ctx.fill();
  ctx.strokeStyle = 'rgba(242,201,76,0.8)'; ctx.lineWidth = 2.4;
  rr(290, 104, 700, 196, 18); ctx.stroke();
  text('⚓  SALTBANNER  ⚓', 640, 152, 54, '#ffffff', 'center', 900, 'Georgia, serif');
  text('T A C T I C S', 640, 196, 30, '#f2c94c', 'center', 900);
  text('Six heroes. Three causeways. One tide that must not come in.',
    640, 234, 16.5, '#dbe9f5', 'center', 600);
  text('Turn-based grid battles · initiative order · terrain, abilities & counters',
    640, 262, 13.5, '#9fd8f2', 'center', 600);

  // Map cards + start
  MAPS.forEach((map, i) => {
    const x = 196 + i * 306, y = 322, w = 282, h = 104;
    ctx.fillStyle = 'rgba(10,26,42,0.92)'; rr(x, y, w, h, 13); ctx.fill();
    ctx.strokeStyle = 'rgba(201,162,39,0.75)'; ctx.lineWidth = 2; rr(x, y, w, h, 13); ctx.stroke();
    // Mini map preview
    const cell = 7;
    for (let gy = 0; gy < ROWS; gy++) for (let gx = 0; gx < COLS; gx++) {
      ctx.fillStyle = { '.': '#4d7c4a', '=': '#9a8a6d', 'f': '#2f5d36', 'h': '#7d8a52',
        's': '#4a8aa8', '~': '#1d5a7d', '#': '#6b6f78', '+': '#c9a227' }[map.grid[gy][gx]];
      ctx.fillRect(x + 16 + gx * cell, y + 16 + gy * cell, cell - 1, cell - 1);
    }
    text(map.title, x + 116, y + 28, 15, '#ffe89a', 'left', 900, 'Georgia, serif');
    wrap(map.objective + '.', x + 116, y + 52, w - 130, 12.5, '#dbe9f5', 16);
    text(`${map.enemy.length} Ashen · ${map.player.length} heroes`, x + 116, y + 88, 12, '#9fb8cc', 'left', 700);
    buttons.push({ x, y, w, h, action: () => newBattle(i), disabled: false });
  });
  button(490, 448, 300, 58, '▶  Begin the Campaign', () => newBattle(0), { primary: true, size: 19 });
  ctx.fillStyle = 'rgba(6,16,28,0.78)';
  rr(400, 684, 480, 28, 14); ctx.fill();
  text('Click a map to jump straight in · Enter starts · H help · M mute',
    640, 699, 13, '#cfe3f2', 'center', 600);
}

function drawEndOverlay() {
  ctx.fillStyle = 'rgba(4,12,22,0.62)'; ctx.fillRect(0, 76, W, H - 76);
  const won = screen === 'victory' || screen === 'complete';
  const x = 340, y = 168, w = 600, h = 392;
  ctx.fillStyle = 'rgba(10,26,42,0.97)'; rr(x, y, w, h, 18); ctx.fill();
  ctx.strokeStyle = won ? '#f2c94c' : '#b83a3a'; ctx.lineWidth = 3; rr(x, y, w, h, 18); ctx.stroke();
  text(won ? '⚑' : '☠', 640, y + 58, 46, won ? '#f2c94c' : '#e5534b', 'center', 700);
  text(screen === 'complete' ? 'THE TIDE GOES OUT' : won ? 'VICTORY' : 'THE BANNER FALLS',
    640, y + 112, 38, '#ffffff', 'center', 900, 'Georgia, serif');
  const survivors = battle.units.filter((u) => u.side === 'player' && u.alive);
  const line = screen === 'complete'
    ? 'Sareth is down and the Sunken Court is silent at last. The causeways are yours, and the harbor bells ring again.'
    : won ? `${battle.map.title} is held. ${survivors.length} of the Company still stand. The Ashen fall back to their ships — for now.`
    : 'The Ashen take the causeway. Regroup, use the pinewood and hills, and try the battle again.';
  wrap(line, x + 56, y + 152, w - 112, 15, '#dbe9f5', 21);
  const statsLine = `Rounds ${battle.round}    ·    Enemies felled ${stats.kills}    ·    Damage dealt ${stats.dealt}    ·    Damage taken ${stats.taken}`;
  text(statsLine, 640, y + 228, 14.5, '#9fd8f2', 'center', 800);
  // Survivor portraits
  survivors.forEach((u, i) => {
    drawUnit(u, 640 + (i - (survivors.length - 1) / 2) * 76, y + 282, 1, { still: true });
  });
  if (screen === 'victory') {
    button(470, y + 322, 340, 52, `▶  Next: ${MAPS[battle.mapIndex + 1].title}`,
      () => newBattle(battle.mapIndex + 1), { primary: true, size: 16 });
  } else if (screen === 'complete') {
    button(490, y + 322, 300, 52, '↻  Play the campaign again', () => newBattle(0), { primary: true, size: 16 });
  } else {
    button(490, y + 322, 300, 52, '↻  Retry this battle', () => newBattle(battle.mapIndex), { primary: true, size: 16 });
  }
  button(x + 24, y + 322, 150, 52, 'Maps', () => { screen = 'title'; battle = null; }, { size: 15 });
}

function drawHelp() {
  ctx.fillStyle = 'rgba(4,12,22,0.72)'; ctx.fillRect(0, 76, W, H - 76);
  const x = 250, y = 108, w = 780, h = 540;
  ctx.fillStyle = 'rgba(10,26,42,0.98)'; rr(x, y, w, h, 16); ctx.fill();
  ctx.strokeStyle = '#c9a227'; ctx.lineWidth = 2.4; rr(x, y, w, h, 16); ctx.stroke();
  text('How to play — Saltbanner Tactics', 640, y + 42, 26, '#ffe89a', 'center', 900, 'Georgia, serif');
  const lines = [
    ['Turn order', 'Units act one at a time, fastest first (see the Turn Order strip). Gold ▼ marks the acting unit.'],
    ['Move', 'Blue tiles are reachable this turn; terrain costs movement (pinewood/hill 2, shallows 3, deep water and walls block). Hover shows the path. Undo is free until you attack.'],
    ['Attack', 'Red brackets show attack range; red-ringed enemies can be struck now. Hover one for the forecast: damage, hit %, crit %, and their counterattack. Archers cannot shoot adjacent foes (range 2–3).'],
    ['Abilities [Q]', 'Each hero has a signature ability on a 3-turn cooldown: Aegis Wall, Tide Charge, Sky Volley (3×3), Frost Nova (3×3 + slow), Mend, Salt Veil.'],
    ['Terrain', 'Pinewood +2 DEF/+15 avoid · Hill +1 DEF/+2 ATK · Banner fort +3 DEF, heals 4/turn · Shallows expose you (−1 DEF).'],
    ['Win / lose', 'Rout the Ashen force — or fell their captain — on each of the 3 maps. If the whole Company falls, the battle is lost.'],
    ['Keys', 'Arrows/WASD move the cursor · Enter/Space confirm · Q ability · E wait · U undo · Esc cancel · H help · M mute. Mouse does everything too.'],
  ];
  let yy = y + 84;
  for (const [head, body] of lines) {
    text(head, x + 36, yy + 8, 15, '#f2c94c', 'left', 900);
    yy = wrap(body, x + 190, yy + 8, w - 226, 13.5, '#dbe9f5', 18) + 8;
  }
  button(565, y + h - 62, 150, 44, 'Close  [H]', () => { showHelp = false; }, { primary: true });
}

function drawBanner() {
  if (!banner || timeMs > banner.until) return;
  const age = 1 - (banner.until - timeMs) / 1100;
  const alpha = age < 0.15 ? age / 0.15 : age > 0.8 ? (1 - age) / 0.2 : 1;
  ctx.globalAlpha = Math.max(0, alpha);
  ctx.fillStyle = 'rgba(6,16,28,0.82)';
  rr(212, 330, 400, 74, 14); ctx.fill();
  ctx.strokeStyle = '#c9a227'; ctx.lineWidth = 2; rr(212, 330, 400, 74, 14); ctx.stroke();
  text(banner.text, 412, 358, 25, '#ffffff', 'center', 900, 'Georgia, serif');
  text(banner.sub, 412, 386, 14, '#9fd8f2', 'center', 700);
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- staged shots
// Deterministic scenes for screenshots/: real game state, arranged mid-battle.
function stageShot(name) {
  shotMode = true;
  timeMs = 4000;
  if (name === 'title') { screen = 'title'; battle = null; return; }
  if (name === 'victory') {
    newBattle(2);
    battle.round = 7;
    stats = { dealt: 214, taken: 96, kills: 8 };
    for (const u of battle.units) {
      if (u.side === 'enemy') { u.alive = false; u.hp = 0; }
      else u.hp = Math.max(9, u.hp - 8);
    }
    log = [{ text: 'Sareth falls! The Court breaks.', color: '#ffd24c' }];
    screen = 'complete'; phase = 'over';
    return;
  }
  if (name === 'ability') {
    newBattle(2);
    battle.round = 4;
    const place = { Bram: [5, 4, 27], Sella: [4, 2, 21], Ivo: [3, 4, 19], Miren: [5, 5, 18],
      Odile: [3, 6, 24], Pax: [5, 6, 17], Sareth: [8, 4, 46], Ghor: [7, 3, 29], Dain: [7, 5, 33],
      Mora: [9, 2, 15], Ilsa: [9, 6, 21], Ash: [10, 4, 22], Vex: [7, 4, 14], Rill: [8, 7, 19] };
    for (const u of battle.units) {
      const p = place[u.name];
      if (p) { u.x = p[0]; u.y = p[1]; u.hp = p[2]; }
    }
    const miren = battle.units.find((u) => u.name === 'Miren');
    battle.queue = [miren.id, ...initiative(battle.units).filter((u) => u.id !== miren.id).map((u) => u.id)];
    moved = false; moveStart = { x: miren.x, y: miren.y };
    reach = reachable(battle.map, battle.units, miren);
    phase = 'ability';
    hover = { x: 7, y: 4 }; cursor = { x: 7, y: 4 };
    banner = null;
    log = [
      { text: 'Frost Nova ready — four Ashen in the blast.', color: '#9fe8ff' },
      { text: 'Pax hits Vex for 12 (critical!).', color: '#a8e8b8' },
      { text: 'Ghor hits Bram for 5.', color: '#ffb199' },
      { text: '— Round 4 —', color: '#f2c94c' },
    ];
    return;
  }
  // Default: mid-battle on the Pine Causeway, archer to act.
  newBattle(1);
  battle.round = 3;
  const place = { Bram: [5, 4, 26], Sella: [5, 2, 22], Ivo: [4, 4, 20], Miren: [3, 6, 17],
    Odile: [3, 5, 24], Pax: [6, 6, 18], 'Capt. Vane': [7, 4, 41], Ghor: [6, 3, 30],
    Ash: [9, 2, 16], Mora: [9, 6, 21], Vex: [6, 5, 13], Rill: [7, 1, 24], Dain: [8, 5, 34] };
  for (const u of battle.units) {
    const p = place[u.name];
    if (p) { u.x = p[0]; u.y = p[1]; u.hp = p[2]; }
  }
  const ivo = battle.units.find((u) => u.name === 'Ivo');
  battle.queue = [ivo.id, ...initiative(battle.units).filter((u) => u.id !== ivo.id).map((u) => u.id)];
  moved = false; moveStart = { x: ivo.x, y: ivo.y };
  reach = reachable(battle.map, battle.units, ivo);
  phase = 'move';
  hover = { x: 6, y: 3 }; cursor = { x: 6, y: 3 };
  banner = null;
  log = [
    { text: 'Ivo takes aim — Ghor in range (range 2–3).', color: '#ffe89a' },
    { text: 'Sella hits Vex for 9.', color: '#a8e8b8' },
    { text: 'Ash hits Miren for 7.', color: '#ffb199' },
    { text: '— Round 3 —', color: '#f2c94c' },
  ];
}

// ---------------------------------------------------------------- loop
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
function frame(now) {
  const dt = Math.min(50, now - last);
  last = now;
  if (!shotMode) timeMs += dt;
  // Movement tween
  if (tween) {
    tween.t += dt / 150;
    if (tween.t >= 1) {
      tween.seg++; tween.t = 0;
      const node = tween.path[tween.seg];
      if (node) { tween.unit.x = node.x; tween.unit.y = node.y; }
      if (tween.seg >= tween.path.length - 1) {
        const done = tween.done;
        tween = null;
        done();
      }
    }
  }
  floats = floats.filter((f) => timeMs - f.born < 1150);
  particles = particles.filter((p) => timeMs - p.born < p.life);

  ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  if (shake > 0) {
    ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    shake = Math.max(0, shake - dt / 28);
  }
  buttons = [];
  drawBackdrop();
  if (screen === 'title') {
    drawTitle();
  } else if (battle) {
    drawBoard();
    drawPanel();
    drawBanner();
    if (screen === 'victory' || screen === 'defeat' || screen === 'complete') drawEndOverlay();
  }
  drawTopBar();
  if (showHelp) drawHelp();
  requestAnimationFrame(frame);
}

const shot = params.get('shot');
if (shot) stageShot(shot);
requestAnimationFrame(frame);
