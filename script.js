// === Rhythm Flow ===

const game = document.getElementById('game');
const ctx = game.getContext('2d');
const W = game.width;
const H = game.height;

const LANES = 3;
const LANE_W = W / LANES;
const HIT_Y = H - 130;
const HIT_R = 40;
const PERFECT_WIN = 22;
const GOOD_WIN = 55;
const HIT_WIN = 80;
const HS_KEY = 'rhythmflow.highscore.v1';

// === Difficulty profiles ===
const DIFFS = {
    easy:   { name: 'EASY',   fallMul: 0.78, beatMul: 1.30, bombMul: 0.55, ramp: 100000, color: '#2bff88' },
    normal: { name: 'NORMAL', fallMul: 1.00, beatMul: 1.00, bombMul: 1.00, ramp: 75000,  color: '#4ea8ff' },
    hard:   { name: 'HARD',   fallMul: 1.25, beatMul: 0.80, bombMul: 1.55, ramp: 55000,  color: '#ff3860' },
};

let phase = 'menu'; // menu | playing | paused | gameover
let diff = 'normal';
let highScore = parseInt(localStorage.getItem(HS_KEY) || '0', 10);

const state = makeState();

function makeState() {
    return {
        notes: [],
        particles: [],
        floats: [],
        score: 0,
        combo: 0,
        maxCombo: 0,
        lives: 3,
        livesAnimated: 3,
        fever: 0,
        feverActive: false,
        feverTimer: 0,
        timeScale: 1,
        slowTimer: 0,
        shield: 1,
        boosterCharge: 0,
        boosterActive: false,
        boosterTimer: 0,
        laneFlash: [0, 0, 0],
        laneApproach: [0, 0, 0],
        nextBeat: 900,
        beatInterval: 540,
        elapsed: 0,
        shake: 0,
        flash: { color: null, life: 0 },
        stats: { perfect: 0, good: 0, hits: 0, misses: 0 },
        tutorialTimer: 5000,
    };
}

function resetGame() {
    Object.assign(state, makeState());
    state.beatInterval = 560 * DIFFS[diff].beatMul;
}

// === Audio (Web Audio synth) ===
let audio = null;
function ensureAudio() {
    if (audio) return;
    try {
        audio = new (window.AudioContext || window.webkitAudioContext)();
    } catch (e) { audio = null; }
}
function tone(freq, dur, type = 'sine', vol = 0.14, attack = 0.005) {
    if (!audio) return;
    const osc = audio.createOscillator();
    const g = audio.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    osc.connect(g);
    g.connect(audio.destination);
    const t = audio.currentTime;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.start(t);
    osc.stop(t + dur + 0.02);
}
function sweepTone(f1, f2, dur, type = 'sine', vol = 0.14) {
    if (!audio) return;
    const osc = audio.createOscillator();
    const g = audio.createGain();
    osc.type = type;
    osc.connect(g);
    g.connect(audio.destination);
    const t = audio.currentTime;
    osc.frequency.setValueAtTime(f1, t);
    osc.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.start(t);
    osc.stop(t + dur + 0.02);
}
const sfx = {
    perfect()   { tone(1320, 0.16, 'sine', 0.16); tone(1760, 0.18, 'triangle', 0.08); },
    good()      { tone(880, 0.10, 'sine', 0.13); },
    slow()      { sweepTone(800, 200, 0.45, 'sine', 0.13); },
    doublet()   { tone(880, 0.10, 'sine', 0.14); setTimeout(() => tone(1320, 0.14, 'sine', 0.14), 60); },
    miss()      { tone(140, 0.18, 'sawtooth', 0.10); },
    bomb()      { sweepTone(220, 60, 0.35, 'square', 0.18); },
    fever()     { tone(523, 0.08, 'square', 0.10); setTimeout(() => tone(659, 0.08, 'square', 0.10), 70); setTimeout(() => tone(880, 0.18, 'square', 0.12), 140); },
    heart()     { sweepTone(440, 150, 0.35, 'sawtooth', 0.16); },
    gameOver()  { sweepTone(440, 60, 1.2, 'sawtooth', 0.18); },
};

// === Spawning ===
function spawnNote() {
    const r = Math.random();
    const profile = DIFFS[diff];
    const t = state.elapsed;

    // Progressive difficulty: only normals first 8s, add slow at 8s, bomb at 14s, doublet at 24s
    const allowSlow = t > 8000;
    const allowBomb = t > 14000;
    const allowDouble = t > 24000;

    let cumulative = 0;
    const weights = {
        doublet: allowDouble ? 0.08 : 0,
        bomb:    allowBomb ? 0.12 * profile.bombMul : 0,
        slow:    allowSlow ? 0.06 : 0,
    };
    weights.normal = 1 - weights.doublet - weights.bomb - weights.slow;

    let pick = 'normal';
    cumulative = weights.doublet;
    if (r < cumulative) pick = 'doublet';
    else if (r < (cumulative += weights.bomb)) pick = 'bomb';
    else if (r < (cumulative += weights.slow)) pick = 'slow';

    if (pick === 'doublet') {
        const base = Math.random() < 0.5 ? 0 : 1;
        const id = 'd' + Math.random();
        state.notes.push({ type: 'doublet', lane: base, y: -50, hit: false, dead: false, pairId: id });
        state.notes.push({ type: 'doublet', lane: base + 1, y: -50, hit: false, dead: false, pairId: id });
    } else {
        state.notes.push({ type: pick, lane: rndLane(), y: -50, hit: false, dead: false });
    }
}
function rndLane() { return Math.floor(Math.random() * LANES); }

// === Perspective helpers ===
function noteScale(y) {
    const t = Math.max(0, Math.min(1, y / HIT_Y));
    return 0.45 + Math.pow(t, 1.3) * 0.55;
}
function laneX(lane, y) {
    const t = Math.max(0, Math.min(1, y / HIT_Y));
    const target = (lane + 0.5) * LANE_W;
    const cx = W / 2;
    return cx + (target - cx) * (0.28 + t * 0.72);
}

// === Update loop ===
function update(dtMs) {
    if (phase !== 'playing') return;
    const dt = dtMs;
    const scaled = dt * state.timeScale;
    state.elapsed += scaled;

    state.nextBeat -= scaled;
    while (state.nextBeat <= 0) {
        spawnNote();
        state.nextBeat += state.beatInterval;
    }

    const profile = DIFFS[diff];
    const ramp = Math.min(1, state.elapsed / profile.ramp);
    const fallSpeed = (320 + ramp * 230) * profile.fallMul;
    state.beatInterval = (560 - ramp * 230) * profile.beatMul;

    // Move notes + handle misses
    for (const n of state.notes) {
        n.y += fallSpeed * scaled / 1000;
        if (!n.hit && n.y > HIT_Y + HIT_WIN) {
            if (n.type === 'normal' || n.type === 'slow' || n.type === 'doublet') {
                onMissNote(n);
            }
            n.dead = true;
        } else if (n.y > H + 80) {
            n.dead = true;
        }
    }
    state.notes = state.notes.filter(n => !n.dead);

    // Lane approach intensity (brightness for hit zone)
    for (let i = 0; i < LANES; i++) {
        let nearest = Infinity;
        for (const n of state.notes) {
            if (n.lane !== i || n.hit) continue;
            const d = HIT_Y - n.y;
            if (d >= -HIT_WIN && d < nearest) nearest = d;
        }
        state.laneApproach[i] = nearest === Infinity ? 0 : Math.max(0, 1 - Math.abs(nearest) / 280);
        state.laneFlash[i] = Math.max(0, state.laneFlash[i] - dt / 220);
    }

    // Particles
    for (const p of state.particles) {
        p.x += p.vx * dt / 1000;
        p.y += p.vy * dt / 1000;
        p.vy += 600 * dt / 1000;
        p.life -= dt;
    }
    state.particles = state.particles.filter(p => p.life > 0);

    // Floating texts
    for (const f of state.floats) {
        f.y += f.vy * dt / 1000;
        f.life -= dt;
    }
    state.floats = state.floats.filter(f => f.life > 0);

    if (state.slowTimer > 0) {
        state.slowTimer -= dt;
        if (state.slowTimer <= 0) state.timeScale = 1;
    }

    if (state.feverActive) {
        state.feverTimer -= dt;
        state.fever = Math.max(0, state.feverTimer / 6000) * 100;
        if (state.feverTimer <= 0) {
            state.feverActive = false;
            state.fever = 0;
            setMode('NORMAL', false);
            state.shield = Math.max(state.shield, 1);
            updateShieldUI();
        }
    }

    if (state.boosterActive) {
        state.boosterTimer -= dt;
        if (state.boosterTimer <= 0) {
            state.boosterActive = false;
            state.boosterCharge = 0;
            updateBoosterUI();
        }
    }

    state.shake = Math.max(0, state.shake - dt / 250);
    if (state.flash.life > 0) state.flash.life -= dt;
    if (state.tutorialTimer > 0) state.tutorialTimer -= dt;

    updateHUD();
}

// === Drawing ===
function draw() {
    ctx.clearRect(0, 0, W, H);

    const sh = state.shake;
    const sx = (Math.random() - 0.5) * sh * 8;
    const sy = (Math.random() - 0.5) * sh * 8;
    ctx.save();
    ctx.translate(sx, sy);

    drawCorridor();
    drawHitZone();
    drawNotes();
    drawParticles();
    drawFloats();
    drawTutorial();

    if (state.flash.life > 0) {
        ctx.globalAlpha = state.flash.life / 320;
        ctx.fillStyle = state.flash.color;
        ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = 1;
    }

    ctx.restore();
    drawSideGlow();
}

function drawCorridor() {
    // Horizontal depth lines
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.07)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 14; i++) {
        const t = Math.pow(i / 14, 1.5);
        const y = t * HIT_Y;
        const half = W * 0.5 * (0.2 + t * 0.8);
        ctx.beginPath();
        ctx.moveTo(W / 2 - half, y);
        ctx.lineTo(W / 2 + half, y);
        ctx.stroke();
    }

    // Lane dividers + edges with perspective
    for (let i = 0; i <= LANES; i++) {
        const xBottom = i * LANE_W;
        const xTop = W / 2 + (xBottom - W / 2) * 0.28;
        const isEdge = i === 0 || i === LANES;
        ctx.strokeStyle = isEdge ? 'rgba(0, 240, 255, 0.55)' : 'rgba(0, 240, 255, 0.22)';
        ctx.lineWidth = isEdge ? 2.5 : 1.2;
        if (isEdge) {
            ctx.shadowColor = '#00f0ff';
            ctx.shadowBlur = 12;
        }
        ctx.beginPath();
        ctx.moveTo(xTop, 0);
        ctx.lineTo(xBottom, H);
        ctx.stroke();
        ctx.shadowBlur = 0;
    }

    // Lane glow when notes approaching
    for (let i = 0; i < LANES; i++) {
        const a = state.laneApproach[i];
        if (a <= 0.05) continue;
        const xBottom = i * LANE_W;
        const xTop = W / 2 + (xBottom - W / 2) * 0.28;
        const xBottom2 = (i + 1) * LANE_W;
        const xTop2 = W / 2 + (xBottom2 - W / 2) * 0.28;
        const grad = ctx.createLinearGradient(0, 0, 0, HIT_Y);
        const col = state.feverActive ? '255, 210, 63' : '0, 240, 255';
        grad.addColorStop(0, `rgba(${col}, 0)`);
        grad.addColorStop(1, `rgba(${col}, ${a * 0.22})`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(xTop, 0);
        ctx.lineTo(xTop2, 0);
        ctx.lineTo(xBottom2, HIT_Y);
        ctx.lineTo(xBottom, HIT_Y);
        ctx.closePath();
        ctx.fill();
    }
}

function drawHitZone() {
    const accent = state.feverActive ? '#ffd23f' : '#00f0ff';

    // glow strip
    const grad = ctx.createLinearGradient(0, HIT_Y - 50, 0, HIT_Y + 50);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.5, state.feverActive ? 'rgba(255, 210, 63, 0.4)' : 'rgba(0, 240, 255, 0.35)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, HIT_Y - 50, W, 100);

    // main line
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.5;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 22;
    ctx.beginPath();
    ctx.moveTo(0, HIT_Y);
    ctx.lineTo(W, HIT_Y);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // hit circles with key letters
    const keys = ['A', 'S', 'D'];
    for (let i = 0; i < LANES; i++) {
        const cx = (i + 0.5) * LANE_W;
        const flash = state.laneFlash[i];
        const approach = state.laneApproach[i];
        const intensity = Math.max(approach * 0.7, flash);

        // outer ring (pulses on approach)
        ctx.beginPath();
        ctx.arc(cx, HIT_Y, HIT_R + 6, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.12 + intensity * 0.5})`;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // inner ring
        ctx.beginPath();
        ctx.arc(cx, HIT_Y, HIT_R, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.3 + intensity * 0.7})`;
        ctx.lineWidth = 2.5 + flash * 2;
        ctx.fillStyle = `rgba(0, 240, 255, ${flash * 0.18})`;
        ctx.fill();
        ctx.stroke();

        // expansion ring on hit
        if (flash > 0.1) {
            ctx.beginPath();
            ctx.arc(cx, HIT_Y, HIT_R + 22 * flash, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(255, 255, 255, ${flash * 0.55})`;
            ctx.lineWidth = 1.5;
            ctx.stroke();
        }

        // key letter
        ctx.fillStyle = `rgba(255, 255, 255, ${0.55 + intensity * 0.4})`;
        ctx.font = 'bold 16px Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(keys[i], cx, HIT_Y);
    }
}

function drawNotes() {
    // Draw doublet connectors first (so notes render on top)
    const seenPairs = new Set();
    for (const n of state.notes) {
        if (n.type !== 'doublet' || seenPairs.has(n.pairId)) continue;
        const pair = state.notes.find(o => o.pairId === n.pairId && o !== n);
        if (!pair) continue;
        seenPairs.add(n.pairId);

        const x1 = laneX(n.lane, n.y);
        const x2 = laneX(pair.lane, pair.y);
        const s = (noteScale(n.y) + noteScale(pair.y)) / 2;

        ctx.strokeStyle = '#ffd23f';
        ctx.lineWidth = 5 * s;
        ctx.shadowColor = '#ffd23f';
        ctx.shadowBlur = 16 * s;
        ctx.beginPath();
        ctx.moveTo(x1, n.y);
        ctx.lineTo(x2, pair.y);
        ctx.stroke();
        ctx.shadowBlur = 0;
    }

    for (const n of state.notes) drawNote(n);
}

function drawNote(n) {
    const cy = n.y;
    const cx = laneX(n.lane, cy);
    const s = noteScale(cy);
    const gold = state.feverActive && (n.type === 'normal' || n.type === 'doublet');

    if (n.type === 'normal') {
        const color = gold ? '#ffd23f' : '#4ea8ff';
        ctx.shadowColor = color;
        ctx.shadowBlur = 24 * s;
        ctx.fillStyle = color;
        const w = 84 * s, h = 50 * s;
        roundRect(cx - w / 2, cy - h / 2, w, h, 10 * s, true);
        ctx.shadowBlur = 0;
        // shine
        ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
        roundRect(cx - w / 2 + 8 * s, cy - h / 2 + 4 * s, w - 16 * s, 12 * s, 4 * s, true);
        // beat dot
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(cx, cy + 6 * s, 3.5 * s, 0, Math.PI * 2);
        ctx.fill();
        if (gold) {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
            for (let i = 0; i < 5; i++) {
                const a = Math.random() * Math.PI * 2;
                const r = 30 * s + Math.random() * 18 * s;
                ctx.fillRect(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 2, 2);
            }
        }
    } else if (n.type === 'bomb') {
        const pulse = 1 + Math.sin(state.elapsed / 90) * 0.14;
        const r = 32 * s * pulse;
        ctx.shadowColor = '#ff3860';
        ctx.shadowBlur = 26 * s;
        ctx.fillStyle = '#ff3860';
        drawSpike(cx, cy, r);
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255, 56, 96, 0.45)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, 42 * s * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = `bold ${Math.round(20 * s)}px Consolas, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('!', cx, cy);
    } else if (n.type === 'slow') {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(s, s);
        ctx.rotate(state.elapsed / 380);
        ctx.shadowColor = '#2bff88';
        ctx.shadowBlur = 24;
        // hexagon
        ctx.fillStyle = '#2bff88';
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2;
            const r = 28;
            const x = Math.cos(a) * r;
            const y = Math.sin(a) * r;
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fill();
        ctx.shadowBlur = 0;
        // snowflake
        ctx.strokeStyle = '#0a2618';
        ctx.lineWidth = 3;
        for (let i = 0; i < 6; i++) {
            ctx.save();
            ctx.rotate((i / 6) * Math.PI * 2);
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(0, -16);
            ctx.moveTo(-4, -10);
            ctx.lineTo(0, -14);
            ctx.lineTo(4, -10);
            ctx.stroke();
            ctx.restore();
        }
        ctx.restore();
    } else if (n.type === 'doublet') {
        ctx.shadowColor = '#ffd23f';
        ctx.shadowBlur = 22 * s;
        ctx.fillStyle = n.hit ? '#fff8c4' : '#ffd23f';
        const r = 26 * s;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        // diamond inside
        ctx.fillStyle = '#4a3300';
        ctx.beginPath();
        ctx.moveTo(cx, cy - r * 0.5);
        ctx.lineTo(cx + r * 0.45, cy);
        ctx.lineTo(cx, cy + r * 0.5);
        ctx.lineTo(cx - r * 0.45, cy);
        ctx.closePath();
        ctx.fill();
    }
}

function drawSpike(cx, cy, r) {
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
        const rr = i % 2 === 0 ? r : r * 0.55;
        const px = cx + Math.cos(a) * rr;
        const py = cy + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
}

function roundRect(x, y, w, h, r, fill) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    if (fill) ctx.fill(); else ctx.stroke();
}

function drawParticles() {
    for (const p of state.particles) {
        const a = Math.max(0, p.life / p.maxLife);
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 10;
        ctx.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
}

function drawFloats() {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of state.floats) {
        const a = Math.max(0, f.life / f.maxLife);
        ctx.globalAlpha = a;
        ctx.fillStyle = f.color;
        ctx.shadowColor = f.color;
        ctx.shadowBlur = 12;
        ctx.font = `bold ${f.size}px 'Segoe UI', sans-serif`;
        ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
}

function drawTutorial() {
    if (state.tutorialTimer <= 0) return;
    const a = Math.min(1, state.tutorialTimer / 1000);
    ctx.globalAlpha = a * 0.85;
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 18px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = '#00f0ff';
    ctx.shadowBlur = 16;
    ctx.fillText('TAP A · S · D WHEN NOTES REACH THE LINE', W / 2, HIT_Y - 80);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
}

function drawSideGlow() {
    const w = 60;
    let alpha = state.feverActive ? 0.55 : 0.28;
    const g1 = ctx.createLinearGradient(0, 0, w, 0);
    g1.addColorStop(0, `rgba(255, 0, 212, ${alpha})`);
    g1.addColorStop(1, 'rgba(255, 0, 212, 0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, w, H);
    const g2 = ctx.createLinearGradient(W - w, 0, W, 0);
    g2.addColorStop(0, 'rgba(0, 240, 255, 0)');
    g2.addColorStop(1, `rgba(0, 240, 255, ${alpha})`);
    ctx.fillStyle = g2;
    ctx.fillRect(W - w, 0, w, H);
}

// === Note interactions ===
function burst(cx, cy, color, count = 18) {
    for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const speed = 90 + Math.random() * 320;
        state.particles.push({
            x: cx, y: cy,
            vx: Math.cos(a) * speed,
            vy: Math.sin(a) * speed - 60,
            life: 400 + Math.random() * 500,
            maxLife: 700,
            s: 3 + Math.random() * 4,
            color
        });
    }
}

function popText(cx, cy, text, color, size = 26) {
    state.floats.push({
        x: cx, y: cy, text, color, size,
        vy: -80,
        life: 900, maxLife: 900,
    });
}

function hitLane(lane) {
    if (phase !== 'playing') return;
    state.laneFlash[lane] = 1;

    const candidates = state.notes.filter(n =>
        !n.hit && n.lane === lane && Math.abs(n.y - HIT_Y) < HIT_R + HIT_WIN
    );
    if (candidates.length === 0) return;
    candidates.sort((a, b) => Math.abs(a.y - HIT_Y) - Math.abs(b.y - HIT_Y));
    const n = candidates[0];
    const cx = (lane + 0.5) * LANE_W;
    const dist = Math.abs(n.y - HIT_Y);

    if (n.type === 'bomb') {
        if (state.shield > 0) {
            state.shield--;
            updateShieldUI();
            burst(cx, HIT_Y, '#4ea8ff', 28);
            popText(cx, HIT_Y - 30, 'SHIELD!', '#4ea8ff', 22);
            doFlash('#4ea8ff', 220);
        } else {
            burst(cx, HIT_Y, '#ff3860', 36);
            popText(cx, HIT_Y - 30, 'BOMB!', '#ff3860', 28);
            state.shake = 1;
            doFlash('#ff3860', 320);
            loseLife();
            sfx.bomb();
            breakCombo();
            state.stats.misses++;
        }
        n.hit = true;
        n.dead = true;
        return;
    }

    if (n.type === 'slow') {
        n.hit = true;
        n.dead = true;
        state.timeScale = 0.55;
        state.slowTimer = 3000;
        burst(cx, HIT_Y, '#2bff88', 28);
        popText(cx, HIT_Y - 30, 'SLOW!', '#2bff88', 24);
        addScore(15);
        state.combo++;
        bumpFever();
        sfx.slow();
        state.stats.hits++;
        return;
    }

    if (n.type === 'doublet') {
        n.hit = true;
        const pair = state.notes.find(o => o.pairId === n.pairId && o !== n);
        if (pair && pair.hit) {
            n.dead = true;
            pair.dead = true;
            const pcx = (pair.lane + 0.5) * LANE_W;
            burst(cx, HIT_Y, '#ffd23f', 28);
            burst(pcx, HIT_Y, '#ffd23f', 28);
            popText((cx + pcx) / 2, HIT_Y - 30, 'DOUBLE!', '#ffd23f', 28);
            addScore(50);
            state.combo += 2;
            bumpFever(2);
            state.shake = 0.7;
            sfx.doublet();
            state.stats.hits += 2;
        }
        return;
    }

    // normal — timing window
    n.hit = true;
    n.dead = true;
    let pts, txt, color, isPerfect = false;
    if (dist < PERFECT_WIN) {
        pts = 30; txt = 'PERFECT'; color = '#ffd23f'; isPerfect = true;
        sfx.perfect();
        state.stats.perfect++;
    } else if (dist < GOOD_WIN) {
        pts = 15; txt = 'GOOD'; color = state.feverActive ? '#ffd23f' : '#4ea8ff';
        sfx.good();
        state.stats.good++;
    } else {
        pts = 5; txt = 'OK'; color = '#8fb6ff';
        sfx.good();
    }
    state.stats.hits++;
    burst(cx, HIT_Y, color, isPerfect ? 24 : 16);
    popText(cx, HIT_Y - 32, txt, color, isPerfect ? 26 : 22);
    addScore(pts);
    state.combo++;
    bumpFever(isPerfect ? 1.5 : 1);
    if (state.feverActive) state.shake = 0.35;
}

function onMissNote(n) {
    breakCombo();
    loseLife();
    sfx.miss();
    state.stats.misses++;
    const cx = (n.lane + 0.5) * LANE_W;
    popText(cx, HIT_Y, 'MISS', '#ff3860', 22);
}

function addScore(v) {
    if (state.feverActive) v *= 2;
    if (state.boosterActive) v = Math.round(v * 1.5);
    state.score += v;
    if (v > 0) popText((Math.random() - 0.5) * 60 + W / 2, HIT_Y + 40, '+' + v, '#fff', 18);
}

function bumpFever(mult = 1) {
    let amount = 3 * mult;
    if (state.boosterActive) amount *= 1.8;
    if (!state.feverActive) {
        state.fever = Math.min(100, state.fever + amount);
        if (state.fever >= 100) {
            state.feverActive = true;
            state.feverTimer = 6000;
            setMode('FEVER', true);
            state.shake = 1;
            doFlash('#ffd23f', 400);
            popText(W / 2, H / 2 - 40, 'FEVER!', '#ffd23f', 48);
            sfx.fever();
        }
    }
    if (!state.boosterActive) {
        state.boosterCharge = Math.min(100, state.boosterCharge + 1.5);
        if (state.boosterCharge >= 100) {
            state.boosterActive = true;
            state.boosterTimer = 5000;
            popText(W / 2, H - 200, 'BOOSTER!', '#ffd23f', 26);
        }
        updateBoosterUI();
    }
}

function breakCombo() {
    if (state.combo > state.maxCombo) state.maxCombo = state.combo;
    state.combo = 0;
    state.fever = Math.max(0, state.fever - 18);
}

function loseLife() {
    if (state.lives <= 0) return;
    state.lives--;
    sfx.heart();
    document.querySelector('.game-wrap').classList.add('dmg');
    setTimeout(() => document.querySelector('.game-wrap').classList.remove('dmg'), 400);
    animateHeartLoss();
    if (state.lives <= 0) gameOver();
}

function animateHeartLoss() {
    const hearts = document.querySelectorAll('#hearts .heart');
    const idx = state.lives;
    if (hearts[idx]) {
        hearts[idx].classList.add('flash');
        setTimeout(() => {
            hearts[idx].classList.remove('flash');
            hearts[idx].classList.add('lost');
        }, 400);
    }
}

function doFlash(color, life) {
    state.flash.color = color;
    state.flash.life = life;
}

function setMode(text, isFever) {
    const el = document.getElementById('modeLabel');
    el.textContent = 'MODE: ' + text;
    el.classList.toggle('fever', isFever);
}

// === Phase transitions ===
function startGame() {
    ensureAudio();
    if (audio && audio.state === 'suspended') audio.resume();
    resetGame();
    resetHearts();
    setMode('NORMAL', false);
    updateAllHUD();
    document.getElementById('startOverlay').classList.add('hidden');
    document.getElementById('gameOverOverlay').classList.add('hidden');
    document.getElementById('pauseOverlay').classList.add('hidden');
    phase = 'playing';
}

function pauseGame() {
    if (phase !== 'playing') return;
    phase = 'paused';
    document.getElementById('pauseOverlay').classList.remove('hidden');
}

function resumeGame() {
    if (phase !== 'paused') return;
    phase = 'playing';
    document.getElementById('pauseOverlay').classList.add('hidden');
}

function quitToMenu() {
    phase = 'menu';
    document.getElementById('pauseOverlay').classList.add('hidden');
    document.getElementById('gameOverOverlay').classList.add('hidden');
    document.getElementById('startOverlay').classList.remove('hidden');
}

function gameOver() {
    phase = 'gameover';
    sfx.gameOver();
    if (state.combo > state.maxCombo) state.maxCombo = state.combo;
    const totalAttempts = state.stats.hits + state.stats.misses;
    const acc = totalAttempts > 0 ? Math.round((state.stats.hits / totalAttempts) * 100) : 0;
    const isNew = state.score > highScore;
    if (isNew) {
        highScore = state.score;
        localStorage.setItem(HS_KEY, String(highScore));
    }
    document.getElementById('finalScore').textContent = state.score.toLocaleString('en-US');
    document.getElementById('finalCombo').textContent = state.maxCombo + 'x';
    document.getElementById('finalAcc').textContent = acc + '%';
    document.getElementById('finalPerfect').textContent = state.stats.perfect;
    document.getElementById('newHighScore').classList.toggle('hidden', !isNew);
    document.getElementById('hsValue').textContent = highScore.toLocaleString('en-US');
    setTimeout(() => document.getElementById('gameOverOverlay').classList.remove('hidden'), 600);
}

function resetHearts() {
    const hearts = document.querySelectorAll('#hearts .heart');
    hearts.forEach(h => h.classList.remove('lost', 'flash'));
}

// === HUD ===
function updateHUD() {
    document.getElementById('score').textContent = state.score.toLocaleString('en-US');
    document.getElementById('combo').innerHTML = state.combo + '<span class="x">x</span>';
    document.getElementById('feverFill').style.width = state.fever + '%';
    document.querySelector('[data-perk="combo"]').classList.toggle('boost-active', state.boosterActive);
}
function updateAllHUD() {
    updateHUD();
    updateShieldUI();
    updateBoosterUI();
    const tag = document.getElementById('diffTag');
    tag.textContent = DIFFS[diff].name;
    tag.className = 'diff-tag ' + diff;
}
function updateShieldUI() {
    document.getElementById('perkShield').textContent = state.shield;
    document.querySelector('[data-perk="shield"]').classList.toggle('dim', state.shield === 0);
}
function updateBoosterUI() {
    document.getElementById('perkBoosterFill').style.width = state.boosterCharge + '%';
}

// === Matrix-rain background (toned down) ===
const bg = document.getElementById('bg');
const bgCtx = bg.getContext('2d');
let drops = [];
const CELL = 20;
function setupBG() {
    bg.width = window.innerWidth;
    bg.height = window.innerHeight;
    const cols = Math.floor(bg.width / CELL);
    drops = Array.from({ length: cols }, () => Math.random() * bg.height);
}
function drawBG() {
    bgCtx.fillStyle = 'rgba(4, 6, 15, 0.10)';
    bgCtx.fillRect(0, 0, bg.width, bg.height);
    bgCtx.fillStyle = state.feverActive ? 'rgba(255, 0, 212, 0.8)' : 'rgba(0, 240, 255, 0.65)';
    bgCtx.font = CELL + 'px monospace';
    for (let i = 0; i < drops.length; i++) {
        const ch = String.fromCharCode(0x30A0 + (Math.random() * 96) | 0);
        bgCtx.fillText(ch, i * CELL, drops[i]);
        if (drops[i] > bg.height && Math.random() > 0.978) drops[i] = 0;
        drops[i] += CELL * 0.6 + (state.feverActive ? 3 : 0);
    }
}

// === Controls ===
window.addEventListener('keydown', e => {
    if (e.repeat) return;
    const k = e.key.toLowerCase();
    if (k === 'p' || k === 'escape') {
        if (phase === 'playing') pauseGame();
        else if (phase === 'paused') resumeGame();
        return;
    }
    if (k === 'r' && (phase === 'gameover' || phase === 'paused')) {
        startGame();
        return;
    }
    if (phase !== 'playing') return;
    if (k === 'a' || k === 'arrowleft' || k === 'ф') hitLane(0);
    else if (k === 's' || k === 'arrowdown' || k === 'ы') hitLane(1);
    else if (k === 'd' || k === 'arrowright' || k === 'в') hitLane(2);
});

game.addEventListener('pointerdown', e => {
    if (phase !== 'playing') return;
    const rect = game.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (W / rect.width);
    const lane = Math.max(0, Math.min(LANES - 1, Math.floor(x / LANE_W)));
    hitLane(lane);
});

// Buttons
document.getElementById('startBtn').addEventListener('click', startGame);
document.getElementById('pauseBtn').addEventListener('click', () => {
    if (phase === 'playing') pauseGame(); else if (phase === 'paused') resumeGame();
});
document.getElementById('resumeBtn').addEventListener('click', resumeGame);
document.getElementById('quitBtn').addEventListener('click', quitToMenu);
document.getElementById('restartBtn').addEventListener('click', startGame);
document.getElementById('menuBtn').addEventListener('click', quitToMenu);

// Difficulty selector
document.querySelectorAll('.diff-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.diff-btn').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
        diff = btn.dataset.diff;
    });
});

window.addEventListener('resize', setupBG);
setupBG();

// init HUD display
document.getElementById('hsValue').textContent = highScore.toLocaleString('en-US');
updateAllHUD();

// === Main loop ===
let last = performance.now();
function loop(now) {
    const dt = Math.min(50, now - last);
    last = now;
    drawBG();
    update(dt);
    draw();
    requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
