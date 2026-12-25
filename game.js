/* AURORA: PSYCORE — beat-synced one-touch runner
   Audio playback clock is the single source of truth for obstacles, scoring and visuals. */

const canvas = document.querySelector('#world');
const ctx = canvas.getContext('2d');
const $ = (sel) => document.querySelector(sel);

const BPM = 120;
const BEAT = 60 / BPM;          // quarter-note duration in seconds
const JUMP_AIR_TIME = 0.64;     // full jump arc in seconds

let W = 0, H = 0, DPR = 1;
let mode = 'home';
let running = false;            // a run is in progress (false after crash / pause does not change it)
let alive = true;
let paused = false;
let lastNow = 0;

let score = 0, combo = 0, maxCombo = 0, best = 0;
let groups = [];                // scheduled beat groups (one or two obstacles sharing one jump)
let sparks = [];
let nextGroupBeat = 4, rhythmIndex = 0;
let hitFlash = 0;

let player = { x: 0, y: 0, vy: 0, r: 14, grounded: true, rot: 0 };
let phys = { floorY: 0, groundY: 0, jumpHeight: 0, gravity: 0, jumpV: 0, peakT: JUMP_AIR_TIME / 2 };

let audio = null, musicGain = null, masterGain = null, beatTimer = null;
let beatEpoch = 0, beatIndex = 0, muted = false;
const heldPointers = new Set();
let keyHeld = false;
let judgeTimer = 0;

const beatBars = Array.from(document.querySelectorAll('.beat-meter i'));

try { best = parseInt(localStorage.getItem('aurora_best') || '0', 10) || 0; } catch (_) { best = 0; }

/* Musical phrases: every group gets one jump. Gaps are in beats (1 beat = 0.5 s at 120 BPM).
   Minimum gap is 2 beats (1.0 s) so the 0.64 s jump always lands before the next jump. */
const RHYTHM = [
  { kind: 'single', gap: 2 },
  { kind: 'single', gap: 2 },
  { kind: 'pair',   gap: 2 },
  { kind: 'tall',   gap: 2 },
  { kind: 'single', gap: 4 },   // breathing rest
  { kind: 'pair',   gap: 2 },
  { kind: 'single', gap: 2 },
  { kind: 'tall',   gap: 2 },
  { kind: 'single', gap: 2 },
  { kind: 'pair',   gap: 3 },
];

const rand = (a, b) => a + Math.random() * (b - a);

/* ------------------------------------------------------------------ */
/* Audio: original synthesized psytrance pulse + central clock         */
/* ------------------------------------------------------------------ */

function ensureAudio() {
  if (!audio) {
    const AC = window.AudioContext || window.webkitAudioContext;
    audio = new AC();
    musicGain = audio.createGain();
    musicGain.gain.value = muted ? 0 : 0.24;
    musicGain.connect(audio.destination);
    masterGain = audio.createGain();
    masterGain.gain.value = 0.55;
    masterGain.connect(musicGain);
    beatTimer = setInterval(tickAudio, 25);
  }
  if (audio.state === 'suspended') audio.resume();
}

function audioStop() {
  if (beatTimer) clearInterval(beatTimer);
  beatTimer = null;
  if (audio) {
    try { audio.close(); } catch (_) {}
  }
  audio = null;
  musicGain = null;
  masterGain = null;
  beatIndex = 0;
}

function scheduleKick(t) {
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(138, t);
  o.frequency.exponentialRampToValueAtTime(43, t + 0.13);
  g.gain.setValueAtTime(0.001, t);
  g.gain.exponentialRampToValueAtTime(0.85, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
  o.connect(g); g.connect(masterGain);
  o.start(t); o.stop(t + 0.25);
}

function scheduleBass(t, f) {
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = 'sawtooth';
  o.frequency.value = f;
  g.gain.setValueAtTime(0.001, t);
  g.gain.linearRampToValueAtTime(0.13, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
  o.connect(g); g.connect(masterGain);
  o.start(t); o.stop(t + 0.17);
}

function scheduleHat(t) {
  const n = audio.createBufferSource();
  const buf = audio.createBuffer(1, Math.floor(audio.sampleRate * 0.035), audio.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  n.buffer = buf;
  const f = audio.createBiquadFilter();
  f.type = 'highpass'; f.frequency.value = 7500;
  const g = audio.createGain();
  g.gain.value = 0.065;
  n.connect(f); f.connect(g); g.connect(masterGain);
  n.start(t);
}

function tickAudio() {
  if (!audio || audio.state !== 'running' || !running || !alive || paused) return;
  const now = audio.currentTime;
  const step = BEAT / 2;
  const ahead = 0.12;
  // If the app was stalled, skip missed steps instead of firing a burst of old notes.
  let guard = 0;
  while (beatEpoch + beatIndex * step < now - 0.08 && guard++ < 2000) beatIndex++;
  while (beatEpoch + beatIndex * step < now + ahead) {
    const t = beatEpoch + beatIndex * step;
    const sub = ((beatIndex % 8) + 8) % 8;
    if (sub % 2 === 0) {
      scheduleKick(t);
      scheduleBass(t, [55, 55, 65.4, 73.4][Math.floor(sub / 2)]);
    } else {
      scheduleHat(t);
    }
    beatIndex++;
  }
}

/* ------------------------------------------------------------------ */
/* Layout and run state                                                */
/* ------------------------------------------------------------------ */

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  setupMetrics(true);
}
window.addEventListener('resize', resize);

function setupMetrics(keepPlayer) {
  const oldGround = phys.groundY;
  const r = Math.max(11, Math.min(17, H * 0.026));
  phys.floorY = H * 0.72;
  phys.jumpHeight = H * 0.30;
  phys.gravity = (8 * phys.jumpHeight) / (JUMP_AIR_TIME * JUMP_AIR_TIME);
  phys.jumpV = -(4 * phys.jumpHeight) / JUMP_AIR_TIME;
  phys.peakT = JUMP_AIR_TIME / 2;
  phys.groundY = phys.floorY - r;
  player.r = r;
  player.x = W * 0.24;
  if (keepPlayer && running && !player.grounded) {
    // Preserve relative height if the window is resized mid-jump.
    const rel = (oldGround - player.y) / Math.max(1, oldGround);
    player.y = phys.groundY - rel * phys.groundY;
  } else {
    player.y = phys.groundY;
  }
}

function showOverlay(id, show) {
  const el = $(id);
  if (el) el.classList.toggle('hidden', !show);
}

function startRun() {
  ensureAudio();
  mode = 'game';
  running = true;
  alive = true;
  paused = false;

  $('#home').classList.add('hidden');
  $('#game').classList.remove('hidden');
  showOverlay('#pauseOverlay', false);
  showOverlay('#overOverlay', false);

  score = 0; combo = 0; maxCombo = 0;
  groups = []; sparks = []; hitFlash = 0;
  nextGroupBeat = 4; rhythmIndex = 0;
  heldPointers.clear(); keyHeld = false;
  player.vy = 0; player.grounded = true; player.rot = 0;
  setupMetrics(false);

  // AudioContext time at beat 0 of this run. Everything gameplay-related derives from this.
  beatEpoch = (audio ? audio.currentTime : 0) + 0.30;
  beatIndex = 0;

  scheduleUntil(16);
  updateHUD();
  lastNow = performance.now();
}

function pause() {
  if (mode !== 'game' || !alive || !running) return;
  paused = !paused;
  showOverlay('#pauseOverlay', paused);
  heldPointers.clear();
  keyHeld = false;
  if (audio) {
    if (paused) { try { audio.suspend(); } catch (_) {} }
    else { try { audio.resume(); } catch (_) {} }
  }
  lastNow = performance.now();
}

function exitToMenu() {
  running = false; alive = false; paused = false;
  mode = 'home';
  heldPointers.clear(); keyHeld = false;
  showOverlay('#pauseOverlay', false);
  showOverlay('#overOverlay', false);
  $('#home').classList.remove('hidden');
  $('#game').classList.add('hidden');
  groups = []; sparks = []; hitFlash = 0;
  audioStop();
}

function crash() {
  if (!alive || mode !== 'game') return;
  alive = false;
  running = false;
  hitFlash = 1;
  burst(player.x, player.y, '#ef4cc9', 32, 1.3);
  if (score > best) {
    best = score;
    try { localStorage.setItem('aurora_best', String(best)); } catch (_) {}
  }
  $('#finalScore').textContent = String(score).padStart(6, '0');
  $('#finalCombo').textContent = String(maxCombo);
  $('#finalBest').textContent = String(best);
  if (audio) { try { audio.suspend(); } catch (_) {} }
  showOverlay('#overOverlay', true);
  updateHUD();
}

/* ------------------------------------------------------------------ */
/* Beat-synced obstacle scheduling                                     */
/* ------------------------------------------------------------------ */

function createGroup(beat, spec) {
  const jumpTime = beatEpoch + beat * BEAT;
  const g = {
    beat, jumpTime, kind: spec.kind,
    obstacles: [], evaluated: false, jumpRating: null, jumpDelta: 0,
    hit: false, passed: false,
  };
  if (spec.kind === 'pair') {
    // Close pair: one jump clears both. Offsets stay narrow enough that GOOD (±120 ms) jumps remain safe.
    g.obstacles.push({ offset: -0.05, wFrac: 0.026, hFrac: rand(0.10, 0.115) });
    g.obstacles.push({ offset: 0.05, wFrac: 0.026, hFrac: rand(0.10, 0.115) });
  } else if (spec.kind === 'tall') {
    g.obstacles.push({ offset: 0, wFrac: 0.024, hFrac: 0.17 });
  } else {
    g.obstacles.push({ offset: 0, wFrac: rand(0.027, 0.034), hFrac: rand(0.11, 0.155) });
  }
  groups.push(g);
}

function scheduleUntil(beatAhead) {
  let guard = 0;
  while (nextGroupBeat < beatAhead && guard++ < 100) {
    const spec = RHYTHM[rhythmIndex % RHYTHM.length];
    rhythmIndex++;
    createGroup(nextGroupBeat, spec);
    nextGroupBeat += spec.gap;
  }
}

function worldSpeed() { return W * 0.48; }

// An obstacle center crosses the player at jumpTime + peakT + offset,
// so a beat-perfect jump reaches its apex exactly over the obstacle.
function obstacleX(o, g, audioNow) {
  const centerTime = g.jumpTime + phys.peakT + o.offset;
  return player.x + (centerTime - audioNow) * worldSpeed() - (W * o.wFrac) / 2;
}

/* ------------------------------------------------------------------ */
/* Jumping, timing evaluation and physics                              */
/* ------------------------------------------------------------------ */

function isHeld() { return keyHeld || heldPointers.size > 0; }

function judgeFeedback(rating, delta) {
  const el = $('#judge');
  const color = rating === 'PERFECT' ? '#6af6f1' : rating === 'GREAT' ? '#b8ff6a' : rating === 'GOOD' ? '#ffd166' : '#ef4cc9';
  el.style.color = color;
  el.style.textShadow = '0 0 16px ' + color;
  let text = rating;
  if (rating !== 'OFF BEAT' && rating !== 'GOOD' && Math.abs(delta) > 0.02) text += delta < 0 ? ' · EARLY' : ' · LATE';
  el.textContent = text;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(judgeTimer);
  judgeTimer = setTimeout(() => el.classList.remove('show'), 550);
}

function evaluateJump(audioNow) {
  if (!audio) return;
  // Find the closest un-evaluated group inside the judgement horizon.
  let target = null, bestDist = 0.30;
  for (const g of groups) {
    if (g.evaluated) continue;
    const d = Math.abs(g.jumpTime - audioNow);
    if (d <= bestDist) { bestDist = d; target = g; }
  }
  if (!target) return; // free jump during a rest: no penalty

  const delta = audioNow - target.jumpTime;
  const abs = Math.abs(delta);
  target.evaluated = true;
  target.jumpDelta = delta;

  // Windows (Perfect ±35 ms, Great ±75 ms, Good ±120 ms) are chosen so every rated jump
  // also physically clears even the tallest obstacle; no "GOOD" that still crashes.
  if (abs <= 0.035) {
    target.jumpRating = 'PERFECT';
    combo++; maxCombo = Math.max(maxCombo, combo);
    score += 1000;
    judgeFeedback('PERFECT', delta);
  } else if (abs <= 0.075) {
    target.jumpRating = 'GREAT';
    combo++; maxCombo = Math.max(maxCombo, combo);
    score += 650;
    judgeFeedback('GREAT', delta);
  } else if (abs <= 0.12) {
    target.jumpRating = 'GOOD';
    combo++; maxCombo = Math.max(maxCombo, combo);
    score += 350;
    judgeFeedback('GOOD', delta);
  } else {
    target.jumpRating = 'OFFBEAT';
    combo = 0;
    judgeFeedback('OFF BEAT', delta);
  }
  updateHUD();
}

function tryJump(fromHold) {
  if (mode !== 'game' || !running || !alive || paused || !player.grounded) return;
  player.vy = phys.jumpV;
  player.grounded = false;
  burst(player.x, player.y + player.r * 0.6, '#68fff1', fromHold ? 7 : 11, 0.8);
  evaluateJump(audio ? audio.currentTime : 0);
}

function checkCollision(audioNow) {
  const hb = player.r * 0.76;
  const floorY = phys.floorY;
  for (const g of groups) {
    if (g.hit || g.passed) continue;
    for (const o of g.obstacles) {
      const w = W * o.wFrac;
      const x = obstacleX(o, g, audioNow);
      const top = floorY - H * o.hFrac;
      if (player.x + hb > x && player.x - hb < x + w && player.y + hb > top) {
        g.hit = true;
        crash();
        return;
      }
    }
  }
}

function updateGame(dt) {
  const audioNow = audio ? audio.currentTime : 0;
  const songTime = audioNow - beatEpoch;
  const beatPos = songTime / BEAT;

  scheduleUntil(beatPos + 16);

  // Physics runs in small fixed sub-steps so 60 Hz and 120 Hz behave identically.
  let remaining = dt;
  let guard = 0;
  while (remaining > 0.0001 && alive && guard++ < 12) {
    const h = Math.min(remaining, 1 / 120);
    remaining -= h;

    if (!player.grounded) {
      player.vy += phys.gravity * h;
      player.y += player.vy * h;
      player.rot += h * 7.2;
      if (player.y >= phys.groundY) {
        player.y = phys.groundY;
        player.vy = 0;
        player.grounded = true;
        burst(player.x, phys.floorY, '#68fff1', 6, 0.55);
        if (isHeld()) tryJump(true); // holding = auto-jump on landing, like a rhythm runner hold
      }
    }
    if (alive) checkCollision(audioNow);
  }

  // Award cleared obstacles and prune groups that are already behind the player.
  for (const g of groups) {
    if (!g.passed && !g.hit && audioNow > g.jumpTime + phys.peakT + 0.32) {
      g.passed = true;
      if (!g.jumpRating) combo = 0;
      score += 120;
      updateHUD();
    }
  }
  groups = groups.filter((g) => !(g.passed && audioNow > g.jumpTime + 2.2));
}

function burst(x, y, color, count, power = 1) {
  if (sparks.length > 320) return;
  for (let i = 0; i < count; i++) {
    sparks.push({
      x, y,
      vx: rand(-190, 190) * power,
      vy: rand(-240, 70) * power,
      life: rand(0.28, 0.65),
      max: 0.65,
      color,
    });
  }
}

function updateSparks(dt) {
  for (const s of sparks) {
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.vy += 420 * dt;
    s.life -= dt;
  }
  sparks = sparks.filter((s) => s.life > 0);
}

/* ------------------------------------------------------------------ */
/* HUD                                                                 */
/* ------------------------------------------------------------------ */

function updateHUD() {
  $('#score').textContent = String(score).padStart(6, '0');
  $('#combo').innerHTML = 'COMBO <b>' + combo + '</b>';
}

function updateBeatMeter() {
  let onIndex = -1;
  if (mode === 'game' && audio) {
    const song = audio.currentTime - beatEpoch;
    if (song >= 0) {
      const frac = ((song / BEAT) % 1 + 1) % 1;
      onIndex = Math.min(beatBars.length - 1, Math.floor(frac * beatBars.length));
    }
  }
  for (let i = 0; i < beatBars.length; i++) beatBars[i].classList.toggle('on', i === onIndex);
}

function beatPulse() {
  if (!audio || mode !== 'game') return 0.3 + 0.2 * Math.sin(performance.now() * 0.0022);
  const song = audio.currentTime - beatEpoch;
  if (song < 0) return 0;
  const frac = ((song / BEAT) % 1 + 1) % 1;
  return Math.exp(-frac * 5.5);
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function drawBackground(now, pulse) {
  ctx.clearRect(0, 0, W, H);
  const floorY = phys.floorY || H * 0.72;

  const grad = ctx.createRadialGradient(W * 0.74, H * 0.43, 10, W * 0.72, H * 0.48, W * 0.7);
  grad.addColorStop(0, `rgba(25,40,65,${0.34 + pulse * 0.14})`);
  grad.addColorStop(1, 'rgba(7,9,18,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Star field
  for (let i = 0; i < 72; i++) {
    const x = (i * 137.5) % W;
    const y = (i * 83.7) % Math.max(1, floorY - 30);
    const tw = 0.2 + 0.2 * Math.sin(now * 0.001 + i);
    ctx.fillStyle = `rgba(133,231,244,${tw})`;
    ctx.fillRect(x, y, 1.2, 1.2);
  }

  // Perspective floor grid
  ctx.strokeStyle = 'rgba(87,247,239,.12)';
  ctx.lineWidth = 1;
  for (let j = 0; j < 7; j++) {
    const y = floorY + 18 + j * j * 4;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  for (let x = -W; x < W * 2; x += 95) {
    ctx.beginPath(); ctx.moveTo(W / 2, floorY); ctx.lineTo(x, H); ctx.stroke();
  }

  // Ground slab
  ctx.fillStyle = '#080b14';
  ctx.fillRect(0, floorY + 1, W, H - floorY);
  ctx.strokeStyle = `rgba(89,255,241,${0.42 + pulse * 0.4})`;
  ctx.lineWidth = 2;
  ctx.shadowColor = '#38fff0';
  ctx.shadowBlur = 12;
  ctx.beginPath(); ctx.moveTo(0, floorY); ctx.lineTo(W, floorY); ctx.stroke();
  ctx.shadowBlur = 0;

  // Energy ribbons
  for (let k = 0; k < 3; k++) {
    ctx.beginPath();
    for (let x = 0; x <= W; x += 12) {
      const y = H * (0.25 + k * 0.1) + Math.sin(x * 0.009 + now * 0.0005 + k * 2) * 22 + Math.sin(x * 0.003 - now * 0.00025) * 20;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `rgba(${k === 1 ? '177,74,231' : '70,235,228'},${0.09 + pulse * 0.06})`;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function drawObstacles(audioNow, pulse) {
  const floorY = phys.floorY;
  for (const g of groups) {
    if (g.passed || g.hit) continue;
    for (const o of g.obstacles) {
      const w = W * o.wFrac;
      const h = H * o.hFrac;
      const x = obstacleX(o, g, audioNow);
      if (x > W + 40 || x + w < -40) continue;
      const y = floorY - h;
      const cut = Math.min(12, w * 0.42);

      ctx.save();
      ctx.shadowColor = '#ef4cc9';
      ctx.shadowBlur = 16 + pulse * 9;
      const body = ctx.createLinearGradient(x, y, x, floorY);
      body.addColorStop(0, '#2a1236');
      body.addColorStop(0.55, '#160e25');
      body.addColorStop(1, '#0b0a16');
      ctx.fillStyle = body;
      ctx.strokeStyle = '#ff58c6';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y + cut);
      ctx.lineTo(x + cut, y);
      ctx.lineTo(x + w - cut, y);
      ctx.lineTo(x + w, y + cut);
      ctx.lineTo(x + w, floorY);
      ctx.lineTo(x, floorY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Inner energy core so the obstacle reads clearly as hazard
      ctx.shadowBlur = 10;
      ctx.fillStyle = `rgba(255,120,220,${0.55 + pulse * 0.35})`;
      ctx.fillRect(x + w * 0.5 - 1.5, y + cut + 3, 3, Math.max(8, h * 0.36));
      ctx.fillStyle = 'rgba(255,190,240,.75)';
      ctx.beginPath();
      const my = y + h * 0.62;
      ctx.moveTo(x + w * 0.5, my - 6);
      ctx.lineTo(x + w * 0.5 + 6, my);
      ctx.lineTo(x + w * 0.5, my + 6);
      ctx.lineTo(x + w * 0.5 - 6, my);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
}

// Expanding ring on the floor at the player's lane: contracts to a bright beat at every kick.
function drawBeatRing(audioNow) {
  if (!audio) return;
  const song = audioNow - beatEpoch;
  if (song < 0) return;
  const frac = ((song / BEAT) % 1 + 1) % 1;
  const rad = player.r + 8 + frac * Math.min(W * 0.085, 58);
  ctx.save();
  ctx.strokeStyle = `rgba(106,246,241,${(1 - frac) * 0.5})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(player.x, phys.floorY + 2, rad, rad * 0.26, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = `rgba(106,246,241,${(1 - frac) * 0.18})`;
  ctx.beginPath();
  ctx.ellipse(player.x, phys.floorY + 2, rad * 0.7, rad * 0.18, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPlayer(now) {
  const py = player.y;
  // Speed trail
  if (mode === 'game' && running) {
    const tg = ctx.createLinearGradient(player.x - 70, 0, player.x, 0);
    tg.addColorStop(0, 'rgba(98,255,240,0)');
    tg.addColorStop(1, 'rgba(98,255,240,.3)');
    ctx.strokeStyle = tg;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(player.x - 70, py); ctx.lineTo(player.x - 4, py); ctx.stroke();
  }

  ctx.save();
  ctx.translate(player.x, py);
  ctx.rotate(player.rot);
  ctx.shadowColor = '#61fff3';
  ctx.shadowBlur = 25;
  const g = ctx.createRadialGradient(-5, -6, 2, 0, 0, player.r * 1.5);
  g.addColorStop(0, '#efffff');
  g.addColorStop(0.25, '#67fff3');
  g.addColorStop(0.6, '#2879aa');
  g.addColorStop(1, '#32205c');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -player.r);
  ctx.lineTo(player.r * 0.82, 0);
  ctx.lineTo(0, player.r);
  ctx.lineTo(-player.r * 0.82, 0);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#a0ffff';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // Inner core facet
  ctx.rotate(-player.rot);
  ctx.fillStyle = 'rgba(230,255,252,.85)';
  ctx.beginPath();
  ctx.arc(-player.r * 0.14, -player.r * 0.18, player.r * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawMenuCore(now) {
  const pulse = beatPulse();
  const cx = W * 0.75, cy = H * 0.47, r = Math.min(W, H) * 0.14;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(now * 0.00008);
  for (let q = 0; q < 3; q++) {
    ctx.save();
    ctx.rotate(q * Math.PI / 3);
    ctx.strokeStyle = `rgba(${q === 1 ? '208,77,239' : '85,250,239'},${0.26 + pulse * 0.2})`;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(0, 0, r * 1.8, r * 0.55, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }
  const gg = ctx.createRadialGradient(-r * 0.3, -r * 0.4, 2, 0, 0, r);
  gg.addColorStop(0, '#e7fffb');
  gg.addColorStop(0.12, '#62fbf0');
  gg.addColorStop(0.34, '#2796a9');
  gg.addColorStop(0.58, '#30205f');
  gg.addColorStop(0.72, '#080d1b');
  gg.addColorStop(0.77, '#57fff0');
  gg.addColorStop(1, '#11172b');
  ctx.shadowColor = '#5effef';
  ctx.shadowBlur = 26 + pulse * 20;
  ctx.fillStyle = gg;
  ctx.beginPath(); ctx.ellipse(0, 0, r * 0.78, r * 0.78, Math.PI / 4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function draw(now) {
  const pulse = beatPulse();
  drawBackground(now, pulse);

  if (mode === 'game') {
    const audioNow = audio ? audio.currentTime : 0;
    drawBeatRing(audioNow);
    drawObstacles(audioNow, pulse);
    drawPlayer(now);

    for (const s of sparks) {
      ctx.globalAlpha = Math.max(0, s.life / s.max);
      ctx.fillStyle = s.color;
      ctx.fillRect(s.x, s.y, 3, 3);
    }
    ctx.globalAlpha = 1;

    if (hitFlash > 0) {
      ctx.fillStyle = `rgba(239,76,201,${hitFlash * 0.18})`;
      ctx.fillRect(0, 0, W, H);
    }
  } else {
    drawMenuCore(now);
  }
}

/* ------------------------------------------------------------------ */
/* Main loop                                                           */
/* ------------------------------------------------------------------ */

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - lastNow) / 1000, 0.05);
  lastNow = now;

  if (mode === 'game' && running && alive && !paused) updateGame(dt);
  updateSparks(dt);
  hitFlash = Math.max(0, hitFlash - dt * 2.4);
  updateBeatMeter();
  draw(now);
}

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

$('#playBtn').addEventListener('click', startRun);
$('#pauseBtn').addEventListener('click', pause);
$('#resumeBtn').addEventListener('click', pause);
$('#exitBtn').addEventListener('click', exitToMenu);
$('#retryBtn').addEventListener('click', startRun);
$('#overExitBtn').addEventListener('click', exitToMenu);
$('#soundToggle').addEventListener('click', (e) => {
  muted = !muted;
  if (musicGain && audio) musicGain.gain.setTargetAtTime(muted ? 0 : 0.24, audio.currentTime, 0.04);
  e.currentTarget.textContent = muted ? '♪' : '♫';
});

const isInteractive = (target) => target && target.closest && target.closest('button, .pause-overlay');

window.addEventListener('pointerdown', (e) => {
  if (mode !== 'game' || !running || !alive || paused) return;
  if (isInteractive(e.target)) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  heldPointers.add(e.pointerId);
  tryJump(false);
}, { passive: false });

function releasePointer(e) { heldPointers.delete(e.pointerId); }
window.addEventListener('pointerup', releasePointer);
window.addEventListener('pointercancel', releasePointer);

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code === 'ArrowUp') {
    e.preventDefault();
    if (mode !== 'game') return;
    if (!alive) { if (!e.repeat) startRun(); return; }
    if (paused) return;
    keyHeld = true;
    if (!e.repeat) tryJump(false);
  }
  if (e.code === 'Escape' && mode === 'game' && alive) pause();
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' || e.code === 'ArrowUp') keyHeld = false;
});

window.addEventListener('blur', () => {
  heldPointers.clear();
  keyHeld = false;
  if (mode === 'game' && running && alive && !paused) pause();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && mode === 'game' && running && alive && !paused) pause();
});

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

resize();
lastNow = performance.now();
requestAnimationFrame(frame);
