
/* CatController: turns raw pointer input into a living cat cursor. Headless and deterministic; browser and node.
 *
 *   const c = CatController.create({ x, y, scale, reducedMotion })      x, y = hotspot in CSS px
 *   c.pointerMove(x, y, tMs)   c.press('left'|'right'|'both', x, y, tMs)   c.setLoading(on)   c.setBounds(w, h)   c.setScale(s)
 *   c.scroll(dx, dy, tMs)      wheel or swipe in px, down positive: the cat rolls until it stops
 *   c.meow(loud)               the volume changed: a scream with a speech bubble; loud 1 = turned up, 0 = turned down
 *   c.grab({ height, dy })     something is being dragged: long stretch, front paws on it. height = its top in cat units, dy = px from the
 *                              pointer down to its spot on the floor. update() returns grip {x, y, on}: where the paws hold it.   c.drop()
 *   c.trigger(clipName)        c.update(dtSec, tMs) -> { pose, x, y, scale, state }     CatRig.draw(ctx, pose, { x, y, scale })
 *   c.on('state', ({state, prev}))   c.on('hit', ({side, x, y}))   c.attach(target) -> detach()
 *   Extras: c.setReducedMotion(on); update() also returns hotspot {x, y} and away (px from the paw's spot to the hotspot).
 *   tMs must come from one clock (event.timeStamp / performance.now / rAF time all share one).
 *   For dragging to work on touch, the page must set `touch-action: none` on the area the cat plays in.
 *
 * How it works
 *   root     The cat is towed: its root trails the hotspot by the paw's reach, measured on the floor. Pulled -> it follows;
 *            pushed gently -> it steps back; pointer sweeps past it -> it turns round on the spot and is towed the other way.
 *   gait     Walk / run phase advances with distance, never with time. Past the run's top speed the cat hangs in the air
 *            between short ground contacts: long leaps, not blurred legs.
 *   feet     Every planted paw is pinned to its spot on the floor; when the body has moved too far from it the paw takes a
 *            real step. That covers turning, backing up, sidestepping, stopping mid-stride and sitting down.
 *   blends   A state change never cuts: the difference to the last pose shown decays to zero (position and speed match).
 *   shakes   The path is cut into straight strokes; their number, length, speed, straightness and drift decide.
 */
(function (g) {
  'use strict';
  const req = typeof require !== 'undefined' ? require : null;
  const CP = g.CatPose || req('./pose.js');
  const Lib = () => g.CatClips || req('./clips.js');
  const Clips = () => g.CatClips || req('./clips.js');
  const { sin, cos, sqrt, abs, min, max, exp, PI, hypot, atan2, sign, floor } = Math;
  const elevation = () => { // of the camera, in radians: the rig decides
    let R = g.CatRig; if (!R && req) { try { R = req('./rig.js'); } catch (e) { /* headless without the rig */ } }
    return (R && R.ELEVATION) || 22 * PI / 180;
  };
  const TAU = PI * 2, SE = sin(elevation());
  // Seen this flat, one pixel up or down the page is far more floor than one pixel sideways. Limits on speed and reach are
  // judged in between: DEPTH shrinks the depth axis so that up and down feel like left and right.
  const DEPTH = Math.pow(SE, 0.62);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ss = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
  const mix = (a, b, t) => a + (b - a) * t;
  const frac = (x) => x - floor(x);
  const wrap = CP.wrap;
  const soft = (v, m) => m * Math.tanh(v / m);
  const HERO = -PI / 4;
  const PAW = { left: 'pawLeft', right: 'pawRight', both: 'pawBoth' }, HITS = { left: ['legFL'], right: ['legFR'], both: ['legFL', 'legFR'] }; // clip, striking legs
  const LEGS = ['legFL', 'legFR', 'legBL', 'legBR'];

  // Speeds are in cat units per second (the standing cat is ~100 units tall) unless a name says px.
  const TUNE = {
    // following
    tow: 0.026,            // s: lag of the tow; the cat is this far behind the pointer in time
    towMax: 34,            // units: the tow never stretches further than this, however fast the pointer
    back: 200, backLag: 0.06, // stepping back when the pointer pushes into the cat
    lead: [0.045, 0.115],  // s: how far ahead of the pointer the cat aims its body, slow .. fast (an about-turn starts at once)
    look: 0.12,            // s: how far ahead it looks
    turn: 21, turnMax: 17, // heading spring (rad/s) and top turning speed (rad/s)
    dash: 0.3,             // s: time to cover any far jump (touch tap, pointer coming back in, after a fall)
    jumpPx: 150,           // px: a gap in the input larger than this is a jump, not a movement
    // gait
    walkOn: 20, walkOff: 9, runOn: 185, runOff: 130, // units/s
    walkRate: 3.5, runRate: 4.6,                     // loops per second before the gait saturates
    stretch: [1.32, 1.8],                            // longest stride, relative to the clip's: sideways, in depth
    ease: { walk: 2.4, run: 2.9 },                   // loops per second at which strides start to lengthen
    stepAt: 9, stepMax: 17, settleAt: 2.2,           // units a paw may be off before it steps
    // resting (s without movement)
    sitAfter: 1, sleepAfter: 2.2, faceAfter: 0.5,
    wakePx: 5, runWakePx: 26,                        // px moved: stirs / gets up at once
    fastWake: 0.26,
    // vigorous shake: the last 4 strokes
    hard: { strokes: 4, within: 1.0, len: 55, speed: 1100, each: 420, even: 0.25 },
    // gentle shake: at least 3 strokes
    soft: { strokes: 3, min: 0.45, within: 2.6, lenMin: 7, lenMax: 200, durMin: 0.06, dur: 0.36, speedMin: 40, speed: 1100, even: 0.3, grow: 1.5 },
    straight: 1.27, cooldown: 1.2, quiet: 0.35,
    // rolling while the page is scrolled: turns per second, slow .. fast scrolling (px/s); s without input that count as stopped
    roll: { rate: [1.15, 3], px: [250, 4500], quiet: 0.16, finish: 3.3, up: 0.9, demo: 1.6 },
    // touch
    touchLift: 44, tapMs: 260, longPressMs: 480, slop: 10,
  };

  // ---------------------------------------------------------------- shake recogniser (CSS px, ms)
  class Shake {
    constructor() { this.reset(); }
    reset() { this.S = []; this.L = null; this.k = null; }
    add(x, y, t) {
      const L = this.L;
      if (!L) { this.L = { x, y, t }; this.k = { px: x, py: y, pt: t, ex: x, ey: y, et: t, path: 0, pathE: 0 }; return false; }
      const d = hypot(x - L.x, y - L.y), k = this.k;
      if (d < 2.5) { if (hypot(k.ex - k.px, k.ey - k.py) < 4) k.pt = t; return false; }   // decimated: sensor noise adds no path
      this.L = { x, y, t };
      k.path += d;
      const cx = k.ex - k.px, cy = k.ey - k.py, len = hypot(cx, cy);
      if (len < 4) { k.ex = x; k.ey = y; k.et = t; k.pathE = k.path; return false; }
      const pr = ((x - k.ex) * cx + (y - k.ey) * cy) / len;
      if (pr >= 0) { k.ex = x; k.ey = y; k.et = t; k.pathE = k.path; return false; }
      if (-pr < max(5, 0.1 * len)) return false;
      this.S.push({ len, dur: max(0.004, (k.et - k.pt) / 1000), path: k.pathE, ux: cx / len, uy: cy / len, t0: k.pt, t: k.et, mx: (k.ex + k.px) / 2, my: (k.ey + k.py) / 2 });
      if (this.S.length > 24) this.S.shift();
      this.k = { px: k.ex, py: k.ey, pt: k.et, ex: x, ey: y, et: t, path: hypot(x - k.ex, y - k.ey), pathE: hypot(x - k.ex, y - k.ey) };
      return true;
    }
    // unbroken run of straight back-and-forth strokes, newest first
    chain(lenMin, durMax) {
      const out = [];
      for (let i = this.S.length - 1; i >= 0; i--) {
        const s = this.S[i], q = out[out.length - 1];
        if (s.len < lenMin || s.dur > durMax || s.path / s.len > TUNE.straight + (s.len < 32 ? 4.5 : 1.5) / s.len) break;
        if (q && (s.ux * q.ux + s.uy * q.uy > -0.78 || q.t0 - s.t > 60)) break;
        out.push(s);
      }
      return out;
    }
    // {kind: 'hard'|'soft'|null, n, x, y}; n = strokes of anything shake-like right now, x, y = its centre
    read(t) {
      const H = TUNE.hard, G = TUNE.soft, C = this.chain(G.lenMin, 0.6), k = this.k;
      const live = C.length && t - C[0].t < 420 ? C : [];
      const r = { kind: null, n: live.length, x: 0, y: 0, len: 0 };
      if (!live.length) return r;
      const two = live.slice(0, 2);
      for (const s of two) { r.x += s.mx / two.length; r.y += s.my / two.length; r.len = max(r.len, s.len); }
      const sum = (a, f) => a.reduce((n, s) => n + f(s), 0);
      const evenness = (a) => min(...a.map((s) => s.len)) / max(...a.map((s) => s.len));
      if (live.length >= H.strokes) {
        const a = live.slice(0, H.strokes), len = sum(a, (s) => s.len), dur = sum(a, (s) => s.dur);
        if (dur <= H.within && len / a.length >= H.len && len / dur >= H.speed && a.every((s) => s.len / s.dur >= H.each) && evenness(a) >= H.even) { r.kind = 'hard'; return r; }
      }
      const a = live.filter((s) => t - s.t0 < G.within * 1000 && s.len <= G.lenMax && s.dur >= G.durMin);
      if (a.length >= G.strokes && a.length === live.slice(0, a.length).length && a[a.length - 1] === live[a.length - 1]) {
        const len = sum(a, (s) => s.len), dur = sum(a, (s) => s.dur), n = a.length, sp = (b) => sum(b, (s) => s.len) / sum(b, (s) => s.dur);
        const last = a.slice(0, G.strokes), drift = hypot(last[0].mx - last[last.length - 1].mx, last[0].my - last[last.length - 1].my);
        const now = max(0.03, (k.et - k.pt) / 1000), cur = hypot(k.ex - k.px, k.ey - k.py);
        const growing = sp(a.slice(0, 2)) > G.grow * sp(a.slice(2)) || (cur > 0.6 * a[0].len && cur / now > G.grow * 1.25 * len / dur);
        if ((t - a[n - 1].t0) / 1000 >= G.min && dur / n <= G.dur && len / dur >= G.speedMin && len / dur < G.speed && sp(a.slice(0, 2)) < G.speed
          && evenness(last) >= G.even && drift < 1.1 * len / n && !growing) r.kind = 'soft';
      }
      return r;
    }
  }

  // ---------------------------------------------------------------- pose helpers
  const ANG = { 'root.yaw': 1, 'root.roll': 1, 'root.pitch': 1, 'head.yaw': 1, 'tail.phase': 1 };
  const RAW = { 'eyes.phase': 1, 'fx.phase': 1, 'spinner.phase': 1, 'spinner.alpha': 1 }; // never blended
  const CH = [];
  { const r = CP.rest(); for (const k in r) for (const p in r[k]) if (!RAW[k + '.' + p]) CH.push([k, p, !!ANG[k + '.' + p]]); }
  const N = CH.length;
  const read = (p, out) => { for (let i = 0; i < N; i++) out[i] = p[CH[i][0]][CH[i][1]]; return out; };
  const quintic = (T, t) => { // weights of the starting offset and speed
    const u = min(1, t / T), u3 = u * u * u, u4 = u3 * u, u5 = u4 * u;
    return [1 - 10 * u3 + 15 * u4 - 6 * u5, (u - 6 * u3 + 8 * u4 - 3 * u5) * T];
  };
  const inUnit = (o, ks) => { for (const k of ks) o[k] = clamp(o[k], 0, 1); };

  // Facts about the clips, measured from the clips themselves
  function study() {
    const C = Clips().clips, S = { C };
    const near = (name, a, b, target) => { // time in [a, b] at which a clip is closest to a pose
      let best = a, bd = 1e9;
      for (let i = 0; i <= 80; i++) {
        const t = mix(a, b, i / 80), p = C[name].pose(t); let d = 0;
        for (const j of ['pelvis', 'chest', 'head']) for (const c of ['x', 'y', 'z']) d += (p[j][c] - target[j][c]) ** 2;
        if (d < bd) { bd = d; best = t; }
      }
      return best;
    };
    S.sitAt = near('lieDown', 0, 0.6, C.sit.pose(0));
    const idle = C.idle.pose(0);
    S.riseAt = 0.35;
    for (let i = 0; i <= 100; i++) if (C.wake.pose(i / 100).pelvis.y > 0.8 * idle.pelvis.y) { S.riseAt = i / 100; break; }
    S.gait = {};
    for (const n of ['walk', 'run']) {
      const M = 72, q = { stride: C[n].strideLength || (Clips().strideLength || {})[n] || 60, mid: {}, air: [], down: {} };
      for (const l of LEGS) q.mid[l] = [1e9, -1e9];
      const up = [];
      for (let i = 0; i < M; i++) {
        const p = C[n].pose(i / M); let low = 1e9;
        for (const l of LEGS) { low = min(low, p[l].y); q.mid[l][0] = min(q.mid[l][0], p[l].z); q.mid[l][1] = max(q.mid[l][1], p[l].z); }
        up.push(low > 0.4);
      }
      for (const l of LEGS) q.mid[l] = (q.mid[l][0] + q.mid[l][1]) / 2;
      // air[i] = progress 0..1 through a flight phase, or -1 on the ground
      for (let i = 0; i < M; i++) {
        if (!up[i]) { q.air.push(-1); continue; }
        let a = 0, b = 0; while (a < M && up[(i - a - 1 + M) % M]) a++; while (b < M && up[(i + b + 1) % M]) b++;
        q.air.push((a + 0.5) / (a + b + 1));
      }
      q.airAt = (ph) => q.air[floor(frac(ph) * M) % M];
      S.gait[n] = q;
    }
    const pw = C.pawLeft;
    S.hit = pw.hit || 0.4;
    S.reach = ((pw.reach && pw.reach.z) || C.pawLeft.pose(S.hit).legFL.z) + 1.8;   // + the pad's offset from the wrist
    S.spin = (C.loading.pose(0.02).spinner.phase - C.loading.pose(0).spinner.phase + 1) % 1 / 0.02 / C.loading.duration;
    S.spin0 = C.loading.pose(0).spinner.phase;
    return S;
  }

  // ---------------------------------------------------------------- controller
  function create(opts) {
    const o = Object.assign({ x: 0, y: 0, scale: 1, reducedMotion: false, heading: HERO }, opts);
    const F = study(), C = F.C, D = F.reach;
    let scale = o.scale, calm = !!o.reducedMotion, W = Infinity, Hh = Infinity;
    const listeners = { state: new Set(), hit: new Set(), meow: new Set() };
    const emit = (n, e) => { for (const f of [...listeners[n]]) f(e); };
    // floor <-> screen
    const fx = (px) => px / scale, fz = (py) => py / (scale * SE), sx = (x) => x * scale, sy = (z) => z * scale * SE;

    // pointer, in px
    const ptr = { x: o.x, y: o.y, t: null, hist: [], seen: false };
    const shake = new Shake();
    let now = 0, clock = null;
    let hold = 0, holdX = 0, holdZ = 0, shakeInfo = { n: 0, kind: null }, armed = true, lastShakeT = -1e9, coolUntil = -1e9, coolSoft = -1e9, fired = null, blockSoft = false;

    // body
    let R = { x: 0, z: 0 }, V = { x: 0, z: 0 }, yaw = o.heading, yawV = 0, turnSign = 0, want = o.heading;
    R.x = fx(ptr.x) - D * sin(yaw); R.z = fz(ptr.y) - D * cos(yaw);
    let Hp = { x: fx(ptr.x), z: fz(ptr.y) }, dash = null, pushed = 0, about = false, pushSide = 0, stroll = null, auto = null, restNext = null;
    let speed = 0, gait = 'idle', phase = 0, idleT = 0, slowT = 0, fastT = 0, satur = 0, hop = 0, leap = 0;
    // rest
    let still = 0, anchor = { x: ptr.x, y: ptr.y }, grace = 0;
    // main clip
    let main = { name: 'idle', t: 0 }, loading = false, loadUntil = 0, spinT = 0, spinA = 0;
    let paw = null, pawQ = [], waiting = null, state = 'idle', cry = null, grip = null; // grip: what the front paws hold; cry: the scream laid over the rest
    const wheel = { d: 0, dir: 1, rate: 0, until: -1e9, demo: -1e9 };         // px since the last frame, way, px/s, when scrolling counts as over
    // blending
    const cur = new Float64Array(N), prv = new Float64Array(N), raw = new Float64Array(N), off = new Float64Array(N), vel = new Float64Array(N);
    let bl = null, lastDt = 1 / 60, fxPhase = 0, eyesPhase = 0;
    // secondary motion
    const lag = { vx: 0, vz: 0, tx: 0, tz: 0, ax: 0, az: 0 }, tail = { x: 0, v: 0 }, look = { yaw: 0, ex: 0, ey: 0, w: 1 };
    const feet = {};
    let out = null;

    const stationary = (n) => n === 'spinFall' || n === 'purr360';
    const isRest = (n) => n === 'sit' || n === 'lieDown' || n === 'sleep';

    // ---- blending: x(t) = new(t) + d(t), d is a quintic from (offset, relative speed) to (0, 0)
    function blend(dur) { bl = { dur, t: 0, fresh: true }; }
    function go(name, dur, t0) {
      if (stationary(main.name)) { // hand the clip's own turn over to the heading
        const y = cur[YAW]; yaw = wrap(yaw + y); want = wrap(want + y); prv[YAW] -= y; cur[YAW] = 0; yawV = 0;
      }
      main = { name, t: t0 || 0 }; blend(dur);
    }
    const YAW = CH.findIndex((c) => c[0] === 'root' && c[1] === 'yaw');

    // ---- input
    function pointerMove(x, y, t) {
      if (!isFinite(x) || !isFinite(y)) return;
      if (t == null || !isFinite(t)) t = now;
      x = clamp(x, 0, W); y = clamp(y, 0, Hh);
      const d = hypot(x - ptr.x, y - ptr.y), gap = ptr.t == null ? 1e9 : t - ptr.t;
      if (gap < 0) t = ptr.t;
      const jump = d > TUNE.jumpPx && (gap > 70 || !ptr.seen);
      ptr.x = x; ptr.y = y; ptr.t = t; ptr.seen = true;
      if (jump) { startDash(); shake.reset(); ptr.hist.length = 0; }
      ptr.hist.push({ x, y, t });
      if (ptr.hist.length > 400) ptr.hist.splice(0, 200);
      if (auto && hypot(x - auto.px, y - auto.py) > 18) auto = null;
      if (jump || auto) return;
      if (shake.add(x, y, t)) judge(t);
    }
    function judge(t) {
      const r = shakeInfo = shake.read(t);
      if (r.n >= 2) lastShakeT = t;
      if (!r.kind) return;
      if (main.name === 'spinFall' || grip || !armed || t < coolUntil) return;
      if (r.kind === 'soft' && (blockSoft || t < coolSoft || main.name === 'purr360')) return;
      fired = r.kind === 'hard' ? 'spinFall' : 'purr360';
      armed = false;
    }
    function startDash() {
      const d = hypot(fx(ptr.x) - R.x, fz(ptr.y) - R.z) - D;
      dash = { v: 0, max: clamp(d / TUNE.dash, 500, 9000) };
    }
    function scroll(dx, dy, t) {
      const d = abs(dy) >= abs(dx) ? +dy : +dx; if (!d || !isFinite(d)) return;
      wheel.d += clamp(d, -600, 600); wheel.dir = sign(d);
      wheel.until = max(wheel.until, (t != null && isFinite(t) ? min(t, now + 100) : now) + TUNE.roll.quiet * 1000);
    }
    function pointerLeave() { shake.reset(); shakeInfo = { n: 0, kind: null }; ptr.seen = false; }
    function press(side, x, y, t) {
      if (!PAW[side]) side = 'left';
      if (isFinite(x) && isFinite(y) && x != null && y != null) pointerMove(x, y, t);
      auto = null; restNext = null; still = 0; anchor.x = ptr.x; anchor.y = ptr.y; grace = 0;
      if (main.name === 'spinFall' || grip && grip.on) return;
      if (waiting) { waiting.push(side); if (waiting.length > 3) waiting.shift(); return; }
      if (dash) { rouse(true); waiting = [side]; return; }     // far tap: get up, run there, then strike
      strike(side);
    }
    // on its feet from whatever it was doing: straight up from sitting, a quick scramble from lying down
    function rouse(quick) {
      const n = main.name, up = (d) => { go('idle', d); gait = 'idle'; idleT = 0; };
      if (n === 'sit' || n === 'loading' || n === 'roll' || (n === 'lieDown' && main.t < F.sitAt + 0.12)) up(0.17);
      else if (n === 'purr360') up(0.14);
      else if (n === 'lieDown' || n === 'sleep') { go('wake', n === 'sleep' ? 0.05 : 0.12); main.full = !quick; if (quick && !calm) hop = 1; }
      else if (n === 'wake' && quick && main.full) { if (main.t > F.riseAt) up(0.16); else main.full = false; }
    }
    function strike(side) {
      if (main.name === 'purr360') go('idle', 0.12);
      if (isRest(main.name) || main.name === 'wake' || main.name === 'loading' || main.name === 'roll') { go('idle', 0.13); idleT = 0; gait = 'idle'; }
      if (!paw) { paw = { side, t: 0, hit: false }; pawQ = []; return; }
      if (pawQ.length < 3) pawQ.push(side); else pawQ[2] = side;
    }
    function meow(loud) {
      if (main.name === 'spinFall') return;
      loud = loud == null || !isFinite(loud) ? 1 : clamp(+loud, 0, 1); still = 0; grace = 0; anchor.x = ptr.x; anchor.y = ptr.y; emit('meow', { loud });
      if (main.name === 'lieDown' || main.name === 'sleep' || main.name === 'wake') { go('idle', 0.16); idleT = 0; gait = 'idle'; }
      if (!cry) { cry = { t: 0, clock: 0, loud, to: loud }; return; }
      const M = Lib().MEOW, at = Lib().meowAt; cry.to = loud;       // again: hold it, or open up again from where the mouth is now
      if (cry.t > M.down) { const v = at(cry.t); let a = 0.05, b = M.up; for (let i = 0; i < 12; i++) { const m = (a + b) / 2; if (at(m) < v) a = m; else b = m; } cry.t = a; }
      else if (cry.t > M.up) cry.t = M.up;
    }
    function grab(o) {
      if (main.name === 'spinFall') return false;
      o = o || {}; auto = null; stroll = null; restNext = null; waiting = null; paw = null; pawQ = []; grace = 0;
      if (main.name !== 'idle') { go('idle', 0.16); idleT = 0; gait = 'idle'; }
      const old = grip; grip = { on: true, g: old ? old.g : 0, h: o.height || 0, dy: o.dy || 0, off: old ? old.off : 0, t: old ? old.t : 0, until: o.until || Infinity, x: 0, z: 0, c: 0, s: 0 };
      return true;
    }
    function drop() { if (grip) grip.on = false; }
    function trigger(name) {
      if (grip && grip.until < Infinity) drop();                 // a stretch it was only showing
      if (!C[name]) return;
      auto = null; dash = null; stroll = null; restNext = null;
      const rest = () => { still = 0; anchor.x = ptr.x; anchor.y = ptr.y; grace = 24; };
      const side = Object.keys(PAW).find((k) => PAW[k] === name);
      if (side) { if (main.name !== 'spinFall') { strike(side); still = 0; } return; }
      paw = null; pawQ = []; waiting = null;
      if (stationary(name)) { fired = name; armed = false; rest(); return; }
      if (name === 'meow') { meow(1); return; }
      if (name === 'stretch') { rest(); grab({ until: now + 2400 }); return; }
      if (name === 'roll') { wheel.dir = 1; wheel.rate = 1800; wheel.demo = now + TUNE.roll.demo * 1000; wheel.until = wheel.demo; rest(); return; }
      if (name === 'loading') { loadUntil = now + 4000; rest(); return; }
      if (name === 'walk' || name === 'run') { // a lap that ends where it began
        const run = name === 'run' && !calm, r = run ? 135 : 46, v = run ? 340 : 105;
        const cxs = isFinite(W) ? fx(W / 2) - R.x : 1, czs = isFinite(Hh) ? fz(Hh / 2) - R.z : 0;
        const s = cxs * cos(yaw) - czs * sin(yaw) >= 0 ? 1 : -1;
        rouse(true); if (main.name === 'spinFall') return;
        auto = { t: 0, dur: TAU * r / v, r, s, yaw, x: fx(ptr.x), z: fz(ptr.y), px: ptr.x, py: ptr.y }; rest(); return;
      }
      rest();
      if (isRest(name)) { // turn to show the face first (see update)
        if (abs(wrap(restYaw() - yaw)) > 0.05 || main.name === 'spinFall') { if (main.name !== 'idle') { go('idle', 0.16); idleT = 0; } gait = 'idle'; restNext = name; return; }
        settleInto(name);
      } else if (name === 'idle') { go('idle', 0.16); idleT = 0; gait = 'idle'; }
      else { go(name, 0.32); main.full = true; }     // wake
    }
    function settleInto(name) { restNext = null; still = name === 'sleep' ? TUNE.sleepAfter : TUNE.sitAfter; go(name, name === 'lieDown' ? 0.16 : 0.32); }

    // ---- pointer speed over the last 50 ms (px/s); falls to zero by itself when events stop
    function pointerVel() {
      const h = ptr.hist; if (h.length < 2) return { x: 0, y: 0 };
      const t1 = max(now, h[h.length - 1].t), t0 = t1 - 50;
      let i = h.length - 1; while (i > 0 && h[i].t > t0) i--;
      let a = h[i];
      if (a.t < t0 && i + 1 < h.length) { const b = h[i + 1], u = clamp((t0 - a.t) / max(1, b.t - a.t), 0, 1); a = b.t - a.t > 120 ? b : { x: mix(a.x, b.x, u), y: mix(a.y, b.y, u) }; }
      const l = h[h.length - 1];
      return { x: (l.x - a.x) / 0.05, y: (l.y - a.y) / 0.05 };
    }

    // ---- choose a resting direction that shows the face and keeps the cat on the page
    function restYaw() {
      const y0 = wrap(yaw), lo = -1.35, hi = -0.5;         // the curled and sitting poses only read round the hero view
      const off = (a) => { // being cut by the side of the page is better than turning into a faceless ball
        const x = sx(fx(ptr.x) - D * sin(a)), y = sy(fz(ptr.y) - D * cos(a));
        return 0.06 * max(0, 20 - x / scale, x / scale - (W / scale - 20)) + (y > 60 * scale && y < Hh ? 0 : 50);
      };
      if (y0 > lo && y0 < hi && !off(y0)) return y0;
      let best = null, bd = 1e9;
      for (let i = -20; i <= 20; i++) { const a = i * PI / 20; const d = abs(wrap(a - y0)) + 3 * abs(wrap(a - clamp(a, lo + 0.25, hi - 0.25))) + off(a); if (d < bd) { bd = d; best = a; } }
      return best;
    }

    // ---- root motion, one substep
    function moveRoot(h, H, vp) {
      let dx = H.x - R.x, dz = H.z - R.z, d = hypot(dx, dz) || 1e-6;
      const ps = hypot(vp.x, vp.z * DEPTH);
      // the pointer has clearly turned back: face that way at once and let it come past, instead of trotting backwards
      if (!about && pushed > 7 && ps > 110 && !hold && !stroll) about = true;
      if (about && (ps < 70 || hold || (dx * vp.x + dz * vp.z) > 0.3 * D * hypot(vp.x, vp.z))) about = false;
      // heading
      const lead = mix(TUNE.lead[0], TUNE.lead[1], ss(150, 420, ps)) * (1 - hold);
      let lx = vp.x * lead, lz = vp.z * lead; const ll = hypot(lx, lz), lm = 1.6 * D; if (ll > lm) { lx *= lm / ll; lz *= lm / ll; }
      const ax = dx + lx, az = dz + lz;
      if (stroll) { want = wrap(want + clamp(wrap(stroll.to - want), -stroll.w * h, stroll.w * h)); }
      else if (about) want = atan2(vp.x, vp.z);
      else if (hold < 0.3 && hypot(ax, az) > mix(0.45, 0.2, ss(150, 420, ps)) * D) want = atan2(ax, az);
      let e = wrap(want - yaw);
      if (abs(e) > 2.6 && !turnSign) turnSign = sin(yaw) > 0 ? -1 : 1;             // about-turn: past the viewer, so the face shows
      if (abs(e) > 2.4 && turnSign && sign(e) !== turnSign) e += TAU * turnSign;    // and keep to the way it began
      else turnSign = abs(e) > 0.6 ? sign(e) : 0;
      const wn = TUNE.turn, a = wn * wn * e - 2 * wn * yawV;
      yawV = clamp(yawV + a * h, -TUNE.turnMax, TUNE.turnMax);
      yaw = wrap(yaw + yawV * h);
      // translation
      const ox = R.x, oz = R.z;
      if (stroll) { // round the paw's spot; the cap only matters if something else moved the cat in the meantime
        const gx = H.x - D * sin(yaw) - R.x, gz = H.z - D * cos(yaw) - R.z, k = min(1, 700 * h / (hypot(gx, gz) || 1)); R.x += gx * k; R.z += gz * k;
      }
      else if (d > D) {
        let ex = d - D, nx;
        if (dash) {
          dash.max = max(dash.max, ex / 0.35);
          dash.v = min(dash.v + dash.max / 0.07 * h, dash.max, ex / 0.055 + 40);
          nx = max(0, ex - dash.v * h);
          if (nx < 5) dash = null;
        } else nx = min(ex * exp(-h / TUNE.tow), TUNE.towMax);
        R.x += dx / d * (ex - nx); R.z += dz / d * (ex - nx);
      } else dash = null;
      if (!stroll && !dash) {
        dx = H.x - R.x; dz = H.z - R.z; d = hypot(dx, dz) || 1e-6;
        // settle: bring the paw's spot exactly under the pointer, stepping back if need be
        const sY = sin(yaw), cY = cos(yaw), al = d < 0.45 * D ? 1 : ss(-0.1, 0.7, (dx * sY + dz * cY) / d);
        const gx = dx - D * sY, gz = dz - D * cY, gl = hypot(gx, gz);
        const cap = TUNE.back * (gl / (hypot(gx, gz * DEPTH) || 1)) * al * (1 - 0.92 * ss(260, 700, ps)) * (d < D + 0.5 ? 1 : 0.4) * (about ? 0.15 : 1);
        const skip = ss(4, 13, pushed) * (1 - ss(95, 125, ps)), f = vp.x * sY + vp.z * cY, st = (1 - 0.85 * skip * ss(4, 25, -f)) * min(gl * (1 - exp(-h / TUNE.backLag)), cap * h);
        if (gl > 1e-6) { R.x += gx / gl * st; R.z += gz / gl * st; }
        // pushed backwards for more than a step: skip round the paw the short way (pointer slides to its left: it turns left)
        if (f < -4) {
          pushed = min(60, pushed - f * h * hypot(sY, cY * DEPTH));
          const sd = vp.x * cY - vp.z * sY; if (abs(sd) > 0.3 * ps ? pushed < 10 : !pushSide) pushSide = abs(sd) > 0.3 * ps ? (sd > 0 ? -1 : 1) : sY > 0 ? 1 : -1;  // if in doubt, round the front
          const k = min(5.5 * skip * -f, 430) * h; R.x += cY * k * pushSide; R.z -= sY * k * pushSide;
        } else { pushed = max(0, pushed - 40 * h - max(0, f) * h); if (!pushed) pushSide = 0; }
      }
      V.x = (R.x - ox) / h; V.z = (R.z - oz) / h;
    }

    // phase of a gait whose paws are nearest to where the paws are now
    function matchPhase(n) {
      let best = 0, bd = 1e9; const c = cos(yaw), s = sin(yaw);
      for (let i = 0; i < 24; i++) {
        const p = C[n].pose(i / 24); let d = 0;
        for (const l of LEGS) { const f = feet[l]; if (!f) return 0; const x = f.x - R.x, z = f.z - R.z, lz = x * s + z * c; d += (lz - p[l].z) ** 2 + 2 * (f.y - p[l].y) ** 2; }
        if (d < bd) { bd = d; best = i / 24; }
      }
      return best;
    }

    // ---- one frame
    function update(dt, t) {
      dt = clamp(+dt || 0, 0, 0.05);
      now = t != null && isFinite(t) ? t : now + dt * 1000;
      if (dt < 1e-4) { if (out) return out; dt = 1e-4; }
      const pv = pointerVel(), ps = hypot(pv.x, pv.y);

      // movement and rest bookkeeping
      const moved = hypot(ptr.x - anchor.x, ptr.y - anchor.y);
      still += dt;
      const need = max(grace, main.name === 'sleep' || main.name === 'lieDown' ? TUNE.wakePx : isRest(main.name) ? 3.5 : 2.5);
      const stirred = moved > need;
      if (shakeInfo.n && now - lastShakeT > TUNE.quiet * 1000) shakeInfo = { n: 0, kind: null };
      if (now - lastShakeT > TUNE.quiet * 1000 && now > coolUntil && !stationary(main.name)) { armed = true; blockSoft = false; }   // shaking has to stop before it counts again

      if (grip) { still = 0; if (now > grip.until) drop(); }

      // gestures
      if (fired) {
        const n = fired; fired = null;
        if (!(n === 'purr360' && main.name === 'spinFall')) {
          paw = null; pawQ = []; waiting = null; stroll = null; auto = null; dash = null;
          go(n, 0.1); main.hx = hold > 0 ? holdX : Hp.x; main.hz = hold > 0 ? holdZ : Hp.z;   // centre of the shake, if there was one
          main.len = fx(shakeInfo.len || 40);
          if (n === 'purr360') { armed = true; main.far = 0; }         // a harder shake may still knock it over
          blockSoft = true;
        }
      }
      // scrolling: curl up and roll
      if (dt > 0) wheel.rate += ((now < wheel.demo ? 1800 : abs(wheel.d) / dt) - wheel.rate) * (1 - exp(-dt / 0.14));
      wheel.d = 0;
      const rolling = now < wheel.until;
      if (rolling && main.name !== 'roll' && main.name !== 'spinFall' && !paw && !waiting && !grip) {
        auto = null; stroll = null; restNext = null; go('roll', 0.15); main.v = 0; main.sum = 0;
        const side = 65 * PI / 180 * (sin(yaw) > 0 ? 1 : -1);      // side on, a little towards the viewer: the wheel shows, and so does the face
        if (!dash && speed < TUNE.walkOn) { stroll = { to: side, w: 260 / D }; }
      }
      // main clip
      const m = main, c = C[m.name];
      const alt = calm && stationary(m.name) ? 1.5 : c.duration;
      if (m.name === 'spinFall') {
        m.t += dt / alt; still = 0; anchor.x = ptr.x; anchor.y = ptr.y;
        if (m.t >= 1) { go('idle', 0.12); gait = 'idle'; idleT = 0; coolUntil = now + TUNE.cooldown * 1000; armed = false; if (hypot(fx(ptr.x) - R.x, fz(ptr.y) - R.z) > D + 30) startDash(); }
      } else if (m.name === 'purr360') {
        m.t += dt / alt; still = 0; anchor.x = ptr.x; anchor.y = ptr.y;
        m.far = hypot(fx(ptr.x) - m.hx, fz(ptr.y) - m.hz) > max(80, m.len * 1.2) ? m.far + dt : 0;
        const gone = m.far > 0.14;       // the pointer has really left; a swing out and back has not
        if (m.t >= 1 || gone) { go('idle', gone ? 0.14 : 0.1); gait = 'idle'; idleT = 0; coolSoft = now + TUNE.cooldown * 1000; }
      } else if (m.name === 'wake') {
        const fast = !m.full;
        m.t += dt / (fast ? TUNE.fastWake / F.riseAt : c.duration);
        if (m.full && (moved > max(TUNE.runWakePx, grace) || (ps > 260 && moved > grace + 8))) rouse(true);
        if (fast ? m.t >= F.riseAt : m.t >= 1) { go('idle', fast ? 0.18 : 0.05); gait = 'idle'; idleT = 0; still = 0; anchor.x = ptr.x; anchor.y = ptr.y; grace = 0; }
      } else if (isRest(m.name)) {
        m.t += dt / c.duration;
        if (stirred || loading && !paw) {
          rouse(moved > TUNE.runWakePx || ps > 260 || loading);
        } else if (m.name === 'lieDown' && m.t >= 1) go('sleep', 0.05);
        else if (m.name === 'sit' && still > TUNE.sleepAfter) go('lieDown', 0.12, F.sitAt);
      } else if (m.name === 'loading') m.t += dt / c.duration;
      else if (m.name === 'roll') {
        const Q = TUNE.roll; still = 0;
        const v = rolling ? wheel.dir * mix(Q.rate[0], Q.rate[1], ss(Q.px[0], Q.px[1], wheel.rate)) : (sign(m.v) || 1) * max(abs(m.v), Q.finish);
        m.v += (v - m.v) * (1 - exp(-dt / 0.07));
        const p0 = m.t - Q.up; m.t += m.v * dt; m.sum += abs(m.v) * dt;
        // over: finish the turn, then roll up onto the feet
        const p1 = m.t - Q.up, landed = floor(p0) !== floor(p1) || calm;
        if (!rolling && landed && (m.sum > 0.6 || calm)) { m.t = calm ? m.t : Q.up; go('idle', 0.26); gait = 'idle'; idleT = 0; anchor.x = ptr.x; anchor.y = ptr.y; grace = 0; }
      }
      const wasStill = still;
      if (stirred && main.name !== 'wake') { still = 0; anchor.x = ptr.x; anchor.y = ptr.y; grace = 0; if (stroll && moved > 0) stroll = null; }
      if (paw || dash || auto) still = min(still, 0.05);

      // the point the cat is after
      const isLoad = loading || now < loadUntil;
      const shaking = !grip && shakeInfo.n >= 2 && !stationary(main.name) && !auto;
      if (grip) grip.off += ((grip.on ? grip.dy : 0) - grip.off) * (1 - exp(-dt / 0.06));
      const px = fx(ptr.x), pz = fz(ptr.y + (grip ? grip.off : 0));
      let vp = { x: pv.x / scale, z: pv.y / (scale * SE) }, T = { x: px, z: pz };
      if (shaking) {
        const hx = fx(shakeInfo.x), hz = fz(shakeInfo.y);
        if (hold < 0.02) { holdX = hx; holdZ = hz; }
        holdX += (hx - holdX) * (1 - exp(-dt / 0.1)); holdZ += (hz - holdZ) * (1 - exp(-dt / 0.1));
        if (hypot(px - holdX, pz - holdZ) > fx(shakeInfo.len) * 1.25 + 40) { shakeInfo = { n: 0, kind: null }; }   // walked away
      }
      hold += ((shaking ? 1 : 0) - hold) * (1 - exp(-dt / 0.05)); if (hold < 0.003) hold = 0;
      if (hold) { T.x = mix(T.x, holdX, hold); T.z = mix(T.z, holdZ, hold); vp.x *= 1 - hold; vp.z *= 1 - hold; }
      if (main.name === 'purr360') { T.x = main.hx; T.z = main.hz; vp.x = vp.z = 0; }
      if (auto) {
        auto.t += dt; const u = min(1, auto.t / auto.dur), k = (u - sin(TAU * u) / TAU * 0.35) * TAU, A = auto;
        const cx = A.x + A.s * A.r * cos(A.yaw), cz = A.z - A.s * A.r * sin(A.yaw), a0 = A.yaw - A.s * PI / 2, a = a0 + A.s * k;
        const q = { x: cx + A.r * sin(a), z: cz + A.r * cos(a) }; vp = { x: (q.x - Hp.x) / dt, z: (q.z - Hp.z) / dt }; T = q;
        if (u >= 1) auto = null;
      }

      // turn to show the face before settling down
      if (restNext && (stirred || main.name !== 'idle')) restNext = null;
      if (restNext && !stroll && hypot(px - R.x - D * sin(yaw), pz - R.z - D * cos(yaw)) < 6) {
        const y = restYaw(); if (abs(wrap(y - yaw)) > 0.05) stroll = { to: y, w: 150 / D }; else settleInto(restNext);
      }
      const resting = main.name === 'idle' && !grip && !paw && !dash && !hold && gait === 'idle' && !restNext;
      if (resting && !stroll && !stationary(main.name) && still > (isLoad ? 0.2 : TUNE.faceAfter)) {
        const y = restYaw(); if (abs(wrap(y - yaw)) > 0.25) stroll = { to: y, w: 95 / D };
      }
      if (resting && !stroll && cry && cry.t < 0.5 && cos(yaw) < 0.45) stroll = { to: restYaw(), w: 330 / D };   // turn round: the open mouth is the point
      if (stroll && (abs(wrap(stroll.to - yaw)) < 0.03 || paw)) stroll = null;

      // root
      if (main.name === 'spinFall' && main.t > 0.05 && main.t < 0.4) { // unseen inside the whirl: come out of it facing the viewer
        yaw = wrap(yaw + wrap(HERO - yaw) * min(1, dt / (0.4 - main.t) / C.spinFall.duration)); want = yaw;
      }
      if (main.name !== 'spinFall' && !isRest(main.name) && !(main.name === 'wake' && main.full)) {
        const n = max(1, Math.ceil(dt / 0.006)), h = dt / n;
        let vx = 0, vz = 0;
        for (let i = 1; i <= n; i++) { moveRoot(h, { x: mix(Hp.x, T.x, i / n), z: mix(Hp.z, T.z, i / n) }, vp); vx += V.x / n; vz += V.z / n; }
        V.x = vx; V.z = vz;
      } else { V.x = V.z = 0; yawV *= exp(-dt / 0.05); }
      Hp = T;
      const cy = cos(yaw), syw = sin(yaw), deep = hypot(syw, cy * 0.72), fwd = V.x * syw + V.z * cy, vNow = hypot(V.x, V.z);
      speed += (hypot(fwd, 0.45 * (V.x * cy - V.z * syw)) - speed) * (1 - exp(-dt / 0.045));    // sidesteps never turn into a gallop

      // a far tap strikes just as the cat gets there
      if (waiting) {
        const ex = hypot(px - R.x, pz - R.z) - D, eta = dash ? ex / max(dash.v, 1) : 0;
        if (!dash || eta < 0.07) { const q = waiting; waiting = null; for (const s of q) strike(s); }
      }

      // gait
      const pace = speed * deep;      // up and down the page the stride is longer, so the walk holds on for longer
      if (main.name === 'idle') {
        const was = gait; if (grip && gait === 'run') gait = 'walk';      // it does not gallop while it holds something
        slowT = pace < TUNE.walkOff ? slowT + dt : 0;
        if (calm) gait = pace > TUNE.walkOn ? 'walk' : slowT > 0.05 ? 'idle' : gait;
        else if (gait === 'run') { if (pace < TUNE.runOff) gait = pace < TUNE.walkOn ? 'idle' : 'walk'; }
        else if (pace > TUNE.runOn && !grip && (fastT += dt) > 0.07 * (1 - ss(190, 290, pace))) gait = 'run';
        else if (gait === 'walk') { if (slowT > 0.05) gait = 'idle'; }
        else if (pace > TUNE.walkOn && !stroll) gait = 'walk';
        if (pace <= TUNE.runOn) fastT = 0;
        if (gait !== was) {
          if (gait === 'idle') { idleT = 0; blend(0.17); } else { phase = matchPhase(gait); blend(was === 'idle' ? 0.13 : 0.11); }
        }
        if (gait === 'idle') idleT += dt / C.idle.duration;
      }
      let stretchK = 1; satur = 0; let lp = 0;
      if (main.name === 'idle' && gait !== 'idle') {
        const G = F.gait[gait], capR = gait === 'walk' ? TUNE.walkRate : TUNE.runRate, longest = mix(TUNE.stretch[0], TUNE.stretch[1], cy ** 4);
        stretchK = clamp(speed / (G.stride * TUNE.ease[gait]), 1, longest);
        let rate = (abs(fwd) > 0.4 * vNow ? fwd : 0) / (G.stride * stretchK);     // sidesteps are left to the paws
        const top = capR * 1.02; satur = gait === 'run' || calm ? ss(1, 1.25, abs(rate) / top) : 0;   // a walk that cannot keep up takes extra steps
        if (gait === 'run' && satur > 0) { // long leaps: hurry through the ground contacts, hang in the air
          const over = clamp(abs(rate) / top, 1, 4), air = G.airAt(phase);
          rate = sign(rate) * (air >= 0 ? mix(top, 2.7, ss(1, 2, over)) : top * mix(1, 1.45, ss(1, 2, over)));
          lp = air >= 0 ? sin(PI * air) * 9 * ss(1, 2.4, over) : 0;
        } else rate = clamp(rate, -top, top);
        if (gait === 'run' && abs(rate) < 1.6) rate = rate < -0.3 ? rate : 1.6;    // braking: finish the bound
        phase = frac(phase + rate * dt);
      }
      leap += (lp - leap) * (1 - exp(-dt / 0.03));

      // rest progression and loading
      if (main.name === 'idle' && !paw && !waiting && !dash && !auto && !stroll && !hold && gait === 'idle' && !restNext && (resting || calm)) {   // resting: it has had its chance to turn round first
        if (isLoad) { if (still > 0.22) { go('loading', 0.3); } }
        else if (still > TUNE.sitAfter) go('sit', 0.34);
      }
      if (main.name === 'loading') {
        if (stirred) { go('idle', 0.16); gait = 'idle'; idleT = 0; }
        else if (!isLoad) { const t0 = main.t; go('sit', 0.2, t0 % 1); still = max(still, TUNE.sitAfter); }
      }

      // ---- pose
      let P;
      const n = main.name;
      if (n === 'idle') {
        if (gait === 'idle') P = C.idle.pose(calm ? 0 : frac(idleT));
        else if (calm && satur > 0) P = C.idle.pose(0);
        else {
          P = C[gait].pose(phase);
          if (stretchK > 1) for (const l of LEGS) P[l].z = F.gait[gait].mid[l] + (P[l].z - F.gait[gait].mid[l]) * stretchK;
        }
      } else if (calm && n === 'roll') P = C.roll.pose(0.86);
      else if (calm && stationary(n)) { P = C[n].pose(n === 'spinFall' ? 0.74 : 0.5); if (n === 'purr360') P.root.yaw = 0; }
      else P = C[n].pose(C[n].loop ? frac(main.t) : min(1, main.t), yaw);

      if (paw) pawLayer(P, dt);
      if (grip) {
        const near = !dash && hypot(px - R.x, pz - R.z) < D + 34;           // far away: get there first
        grip.t += dt; grip.g += ((grip.on && near && n === 'idle' ? 1 : 0) - grip.g) * (1 - exp(-dt / 0.075));
        if (n === 'spinFall' || !grip.on && grip.g < 0.01) grip = null;
        else {
          const S = Lib().stretchAt(calm ? 0 : frac(grip.t / C.stretch.duration), grip.h), g = grip.g;
          for (const [j, w] of [['pelvis', 0.85], ['chest', 0.9], ['head', 0.9], ['earL', 1], ['earR', 1], ['tail', 0.9]]) for (const c in P[j]) P[j][c] = mix(P[j][c], S[j][c], g * w);
          for (const l of ['legBL', 'legBR']) P[l].z += -5 * g;
          for (const l of ['legFL', 'legFR']) for (const c in P[l]) P[l][c] = mix(P[l][c], S[l][c], g);
        }
      }
      if (cry) {
        cry.t += dt / C.meow.duration; cry.clock += dt; cry.loud += (cry.to - cry.loud) * (1 - exp(-dt / 0.05)); still = min(still, 0.1);
        if (cry.t >= 1 || n === 'spinFall') cry = null; else Lib().scream(P, Lib().meowAt(cry.t), cry.loud, calm ? 0 : cry.clock);
      }
      const legHit = paw ? HITS[paw.side] : grip && grip.g > 0.02 ? HITS.both : [];

      // blend from whatever was on screen
      read(P, raw);
      if (bl) {
        if (bl.fresh) {
          bl.fresh = false;
          for (let i = 0; i < N; i++) {
            let x = cur[i] - raw[i], v = cur[i] - prv[i]; if (CH[i][2]) { x = wrap(x); v = wrap(v); }
            v /= lastDt; const lim = 3 * abs(x) / bl.dur; off[i] = x;
            vel[i] = v * x > 0 ? sign(v) * min(abs(v), lim * 0.5) : sign(v) * min(abs(v), lim);
          }
        }
        bl.t += dt; const a = quintic(bl.dur, bl.t), b = quintic(bl.dur * 1.6, bl.t);      // the tail takes longer
        for (let i = 0; i < N; i++) { const q = CH[i][0] === 'tail' ? b : a; raw[i] += off[i] * q[0] + vel[i] * q[1]; }
        for (let i = 0; i < N; i++) P[CH[i][0]][CH[i][1]] = raw[i];
        inUnit(P.fx, ['zzz', 'hearts', 'stars', 'impactL', 'impactR', 'purr', 'meow', 'loud']); inUnit(P.eyes, ['open', 'happy', 'dizzy']);
        for (const l of LEGS) { P[l].curl = clamp(P[l].curl, 0, 1); if (!P.root.roll) P[l].y = max(P[l].y, 0); }
        if (bl.t >= bl.dur * 1.6) bl = null;
      }
      prv.set(cur); cur.set(raw); lastDt = dt;

      // phases that must run on through a blend
      const clipFx = { sleep: 1, spinFall: 1, purr360: 1 }[n];
      fxPhase = clipFx ? P.fx.phase : frac(fxPhase + dt * 0.35); P.fx.phase = fxPhase;
      if (n === 'spinFall') eyesPhase = P.eyes.phase; else P.eyes.phase = eyesPhase;
      // spinner rides on whatever the cat is doing
      spinA += ((isLoad ? 1 : 0) - spinA) * (1 - exp(-dt / 0.06)); if (spinA < 0.004) { spinA = 0; spinT = 0; } else spinT += dt * F.spin;
      P.spinner.alpha = min(1, spinA * 1.02); P.spinner.phase = frac(F.spin0 + spinT);

      secondary(P, dt, vp, px, pz, ps);
      // airborne moments
      hop = max(0, hop - dt / 0.3);
      const turnHop = calm ? 0 : 4.5 * ss(9, 15, abs(yawV)) * (n === 'idle' ? 1 : 0);
      const lift = calm ? 0 : leap + 11 * sin(PI * hop) + turnHop;
      if (lift > 0) { P.root.y += lift; P.shadow.scale *= 1 - 0.012 * lift; P.shadow.alpha *= 1 - 0.015 * lift; }

      placeFeet(P, dt, n, legHit, lift);
      P.root.yaw += yaw;

      const s = n === 'spinFall' ? n : paw ? PAW[paw.side] : grip && grip.on ? 'stretch' : cry ? 'meow' : n === 'purr360' || n === 'roll' ? n : isLoad ? 'loading' : n === 'idle' ? (stroll ? 'walk' : gait) : n;
      out = { pose: P, x: sx(R.x), y: sy(R.z), scale, state: s, hotspot: { x: ptr.x, y: ptr.y }, grip: grip && grip.g > 0.02 ? { x: sx(grip.x), y: sy(grip.z), g: grip.g, on: grip.on } : null, away: hypot(sx(R.x + D * sin(yaw)) - ptr.x, sy(R.z + D * cos(yaw)) - ptr.y) };
      if (s !== state) { const prev = state; state = s; emit('state', { state: s, prev }); }
      if (paw && paw.now) { paw.now = false; emit('hit', { side: paw.side, x: ptr.x, y: ptr.y }); }
      return out;
    }

    // ---- a swat laid over whatever the body is doing
    function pawLayer(P, dt) {
      const name = () => PAW[paw.side], hurry = pawQ.length ? 1.7 : 1;
      paw.t += dt / C[name()].duration * (paw.t < F.hit ? hurry : hurry * 1.25);
      if (paw.t >= F.hit && !paw.hit) { paw.hit = true; paw.now = true; paw.hx = Hp.x; paw.hz = Hp.z; }
      if (pawQ.length && paw.hit && !paw.now && paw.t > F.hit + 0.08) { paw = { side: pawQ.shift(), t: 0.1, hit: false, chained: true }; blend(0.07); }
      if (paw.t >= 1) { paw = null; still = 0; return; }
      const k = C[name()], A = k.pose(paw.t, yaw), Z = k.pose(0, yaw), legs = HITS[paw.side];
      const mv = gait === 'idle' ? 0 : 1; paw.mv = paw.mv == null ? mv : paw.mv + (mv - paw.mv) * (1 - exp(-dt / 0.05));
      const e = (paw.chained ? 1 : ss(0, 0.1, paw.t)) * (1 - ss(0.76, 1, paw.t)), q = paw.mv;
      for (const j in A) {
        if (j === 'spinner' || j === 'shadow') continue;
        if (legs.includes(j)) { for (const p in A[j]) P[j][p] = mix(P[j][p], A[j][p], e); continue; }
        const w = j === 'fx' ? 1 : LEGS.includes(j) ? 1 - q : j === 'pelvis' ? 1 - 0.55 * q : j === 'root' ? 1 - 0.6 * q : j === 'chest' ? 1 - 0.3 * q : 1 - 0.15 * q;
        for (const p in A[j]) if (!(j === 'fx' && p === 'phase')) P[j][p] += (A[j][p] - Z[j][p]) * w;
      }
    }

    // ---- weight, tail and gaze: everything that arrives a little late
    function secondary(P, dt, vp, px, pz, ps) {
      const n = main.name, free = n === 'idle' && !calm, L = lag;
      look.w += ((free ? 1 : n === 'sit' || n === 'loading' ? 0.25 : 0) - look.w) * (1 - exp(-dt / 0.09));
      const h = dt / 4;
      for (let i = 0; i < 4; i++) {
        L.vx += (V.x - L.vx) * (1 - exp(-h / 0.03)); L.vz += (V.z - L.vz) * (1 - exp(-h / 0.03));
        L.ax += ((L.vx - L.tx) * 300 - L.ax * 17) * h; L.az += ((L.vz - L.tz) * 300 - L.az * 17) * h;
        L.tx += L.ax * h; L.tz += L.az * h;
        tail.v += ((clamp(yawV, -9, 9) * 0.075 - tail.x) * 210 - tail.v * 13) * h; tail.x += tail.v * h;
      }
      if (calm) return;
      const c = cos(yaw), s = sin(yaw), ex = L.tx - L.vx, ez = L.tz - L.vz, w = look.w;   // + = body carried onward after a stop
      const f = soft((ex * s + ez * c) * 0.02, 6) * w, sd = soft((ex * c - ez * s) * 0.016, 4) * w;
      P.pelvis.z += f * 0.4; P.chest.z += f * 0.8; P.head.z += f * 1.35; P.head.y -= abs(f) * 0.3; P.chest.y -= abs(f) * 0.15; P.head.pitch += f * 0.022;
      P.pelvis.x += sd * 0.3; P.chest.x += sd * 0.6; P.head.x += sd * 1.1; P.head.roll -= sd * 0.02;
      P.earL.pitch += max(0, -f) * 0.02; P.earR.pitch += max(0, -f) * 0.02;
      const q = soft(tail.x, 0.75) * w;
      P.tail.side -= q * 0.6; P.tail.curlSide -= q * 1.5; P.tail.curlUp += soft(f * 0.05, 0.3);
      // gaze: where the pointer is going
      const gx = px + vp.x * TUNE.look - R.x, gz = pz + vp.z * TUNE.look - R.z, gd = hypot(gx, gz);
      let ty = 0, tx = 0, tv = 0;
      if (free && gd > 0.5 * D) { const a = wrap(atan2(gx, gz) - yaw); ty = clamp(a, -0.85, 0.85) * (abs(a) > 2.6 ? 0.3 : 1); tx = clamp(a * 1.4, -1, 1); tv = -clamp((D - gd) / D, 0, 0.6) + 0.35 * (paw ? 1 : 0) * -1; }
      const kq = 1 - exp(-dt / 0.055); look.yaw += (ty * 0.8 - look.yaw) * kq; look.ex += (tx - look.ex) * kq; look.ey += (tv - look.ey) * kq;
      P.head.yaw += look.yaw * w; P.head.roll -= look.yaw * 0.12 * w; P.eyes.lookX = clamp(P.eyes.lookX + look.ex * w, -1, 1); P.eyes.lookY = clamp(P.eyes.lookY + look.ey * w, -1, 1);
    }

    // ---- paws on the floor
    function placeFeet(P, dt, n, legHit, lift) {
      const y = yaw + P.root.yaw, c = cos(y), s = sin(y), ox = R.x + P.root.x, oz = R.z + P.root.z;
      const pinned = n === 'idle' || n === 'sit' || n === 'loading';
      const airborne = lift > 1.2 || !pinned, busy = LEGS.filter((l) => feet[l] && feet[l].step);
      const calmFeet = speed < 14 && abs(yawV) < 0.6;
      const vFoot = hypot(V.x, V.z * DEPTH) + abs(yawV) * 20, dur = clamp(0.17 - vFoot * 0.0002, 0.09, 0.17);
      const list = [];
      for (const l of LEGS) {
        const b = P[l], bx = ox + b.x * c + b.z * s, bz = oz - b.x * s + b.z * c;
        const f = feet[l] || (feet[l] = { x: bx, z: bz, y: b.y, rx: 0, rz: 0, h: 0, step: null, down: true });
        f.bx = bx; f.bz = bz; f.curl = b.curl; f.by = b.y;
        const flying = airborne || b.y > 0.9 || legHit.includes(l);
        if (flying) {
          f.step = null; f.down = false;
          const k = exp(-dt / (legHit.includes(l) ? 0.03 : airborne ? 0.05 : 0.04)); f.rx *= k; f.rz *= k; f.h *= k;
        } else if (f.step) {
          const q = f.step; q.u = min(1, q.u + dt / q.dur); const e = ss(0, 1, q.u);
          const k = q.tx == null ? 1 : 1 - ss(0.35, 0.7, q.u);      // late in the step the landing spot no longer moves
          const gx = bx + clamp(V.x * q.dur * 0.6, -14, 14), gz = bz + clamp(V.z * q.dur * 0.6, -14, 14);
          q.tx = k === 1 ? gx : mix(q.tx, gx, k); q.tz = k === 1 ? gz : mix(q.tz, gz, k);
          f.rx = mix(q.x, q.tx, e) - bx; f.rz = mix(q.z, q.tz, e) - bz; f.h = q.h * sin(PI * q.u); f.curl = max(f.curl, 0.5 * sin(PI * q.u));
          if (q.u >= 1) { f.step = null; f.down = true; f.h = 0; }
        } else {
          if (!f.down) { f.down = true; }
          else { f.rx = f.x - bx; f.rz = f.z - bz; }
          f.h *= exp(-dt / 0.03);
          if (satur > 0 && gait !== 'idle') { const k = exp(-dt / 0.05 * satur); f.rx *= k; f.rz *= k; }  // faster than the legs can go
          list.push([hypot(f.rx, f.rz * DEPTH), l, f]);
        }
      }
      // who steps next: the paw that is furthest off, never both of a pair unless it cannot wait
      list.sort((a, b) => b[0] - a[0]);
      const other = { legFL: 'legFR', legFR: 'legFL', legBL: 'legBR', legBR: 'legBL' };
      const thr = calmFeet && gait === 'idle' ? TUNE.settleAt : TUNE.stepAt, mx = TUNE.stepMax * (gait === 'run' ? 1.4 : 1);
      let count = busy.length;
      for (const [d, l, f] of list) {
        if (!(d > mx || (d > thr && count < 2 && !feet[other[l]].step))) continue;
        f.step = { u: 0, dur: d > mx ? dur * 0.75 : dur, x: f.x, z: f.z, h: clamp(3 + d * 0.35, 3, 9) }; count++;
      }
      for (const l of LEGS) {
        const f = feet[l], b = P[l]; let x = f.bx + f.rx, z = f.bz + f.rz, h = 0;
        if (grip && !paw && legHit.includes(l)) { // both paws stay on what they hold
          const cc = cos(yaw), si = sin(yaw), w = grip.g; let ex = Hp.x - (R.x + D * si), ez = Hp.z - (R.z + D * cc); const el = hypot(ex, ez), lim = 26; if (el > lim) { ex *= lim / el; ez *= lim / el; }
          grip.x = R.x + D * si + ex; grip.z = R.z + D * cc + ez; x += ex * w; z += ez * w;
          P.chest.x += (ex * cc - ez * si) * 0.15 * w; P.chest.z += (ex * si + ez * cc) * 0.15 * w;
        } else if (legHit.includes(l)) { // steer the striking paw onto the hotspot
          const k = C[PAW[paw.side]], hp = k.pose(F.hit, yaw)[l], r = { x: legHit.length > 1 ? 0 : hp.x, z: hp.z }, part = 0.25 / legHit.length,   // two paws land either side of it
             w = ss(0.12, F.hit, paw.t) * (1 - ss(0.56, 0.86, paw.t));
          const cc = cos(yaw), si = sin(yaw), rz = r.z + 1.8, hx = paw.hit ? paw.hx : Hp.x, hz = paw.hit ? paw.hz : Hp.z;
          let ex = hx - (R.x + r.x * cc + rz * si), ez = hz - (R.z - r.x * si + rz * cc); const el = hypot(ex, ez), lim = 26; if (el > lim) { ex *= lim / el; ez *= lim / el; }
          paw.cx = ex * w; paw.cz = ez * w; x += paw.cx; z += paw.cz; h = 0;
          P.chest.x += (paw.cx * cc - paw.cz * si) * part; P.chest.z += (paw.cx * si + paw.cz * cc) * part;
          f.lx = x; f.lz = z; f.wasHit = true;
        } else if (f.wasHit) { f.wasHit = false; }
        f.x = x; f.z = z; f.y = b.y + f.h + h;
        const dx = x - ox, dz = z - oz; b.x = dx * c - dz * s; b.z = dx * s + dz * c; b.y = f.y; b.curl = f.curl;
      }
    }

    // ---- settings
    const api = {
      pointerMove, press, scroll, meow, grab, drop, trigger, update, pointerLeave,
      setLoading(v) { loading = !!v; if (!v) loadUntil = 0; },
      setBounds(w, h) { W = w > 0 ? w : Infinity; Hh = h > 0 ? h : Infinity; const x = clamp(ptr.x, 0, W), y = clamp(ptr.y, 0, Hh); if (x !== ptr.x || y !== ptr.y) { ptr.x = x; ptr.y = y; ptr.hist.length = 0; shake.reset(); startDash(); } },
      setScale(v) { // about the hotspot
        if (!(v > 0) || v === scale) return;
        const ax = fx(ptr.x), az = fz(ptr.y); scale = v; const kx = fx(ptr.x) - ax, kz = fz(ptr.y) - az;
        R.x += kx; R.z += kz; Hp.x += kx; Hp.z += kz; holdX += kx; holdZ += kz;
        if (main.hx != null) { main.hx += kx; main.hz += kz; } if (grip) { grip.x += kx; grip.z += kz; }
        if (auto) { auto.x += kx; auto.z += kz; } if (paw && paw.hx != null) { paw.hx += kx; paw.hz += kz; }
        for (const l in feet) { const f = feet[l]; f.x += kx; f.z += kz; if (f.step) { f.step.x += kx; f.step.z += kz; if (f.step.tx != null) { f.step.tx += kx; f.step.tz += kz; } } }
      },
      setReducedMotion(v) { if (calm !== !!v) { calm = !!v; blend(0.15); } },
      on(name, f) { if (!listeners[name]) return () => {}; listeners[name].add(f); return () => listeners[name].delete(f); },
      attach,
      get state() { return state; },
      _: { TUNE, facts: F, get feet() { return feet; }, get root() { return R; }, get yaw() { return yaw; }, get gait() { return gait; }, get hold() { return hold; }, get speed() { return speed; } },
    };
    read(C.idle.pose(0), cur); prv.set(cur);
    return api;

    // ---------------------------------------------------------------- DOM glue
    function attach(target, options) {
      const el = target || window, doc = el.document || el.ownerDocument || el, off = [];
      const op = Object.assign({ touchLift: TUNE.touchLift }, options);
      const on = (t, n, f, q) => { t.addEventListener(n, f, q); off.push(() => t.removeEventListener(n, f, q)); };
      const time = (e) => (e.timeStamp > 0 ? e.timeStamp : performance.now());
      const T = new Map(); let tap = null, pair = null, timer = 0, rightAt = -1e9;
      const right = (x, y, t) => { if (t - rightAt < 60) return; rightAt = t; press('right', x, y, t); };
      const each = (e, f) => { const l = e.getCoalescedEvents ? e.getCoalescedEvents() : null; if (l && l.length) for (const q of l) f(q); else f(e); };
      on(el, 'pointermove', (e) => {
        if (e.pointerType !== 'touch') { each(e, (q) => pointerMove(q.clientX, q.clientY, time(q))); return; }
        const p = T.get(e.pointerId); if (!p) return;
        if (pair) { // two fingers scroll
          const dx = p.x - e.clientX, dy = p.y - e.clientY; p.x = e.clientX; p.y = e.clientY;
          if (!pair.moved && hypot(p.x - p.x0, p.y - p.y0) > TUNE.slop) pair.moved = true;
          if (pair.moved) scroll(dx, dy, time(e)); return;
        }
        if (p !== tap) return;
        p.x = e.clientX; p.y = e.clientY;
        if (!p.drag && hypot(p.x - p.x0, p.y - p.y0) > TUNE.slop) { p.drag = true; clearTimeout(timer); }
        if (p.drag) each(e, (q) => pointerMove(q.clientX, q.clientY - op.touchLift, time(q)));
      }, { passive: true });
      on(el, 'pointerdown', (e) => {
        if (e.pointerType !== 'touch') {
          if (e.button === 2 || (e.button === 0 && e.ctrlKey)) right(e.clientX, e.clientY, time(e));
          else if (e.button === 1) press('both', e.clientX, e.clientY, time(e));
          else if (e.button === 0) press('left', e.clientX, e.clientY, time(e));
          return;
        }
        const p = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t: time(e), drag: false, done: false };
        T.set(e.pointerId, p); clearTimeout(timer);
        if (T.size === 1) { // a still finger: the cat comes over, then a long press gives the right paw
          tap = p;
          timer = setTimeout(() => {
            if (tap !== p || p.drag) return; pointerMove(p.x, p.y - op.touchLift, performance.now());
            timer = setTimeout(() => { if (tap === p && !p.drag && !p.done) { p.done = true; right(p.x, p.y - op.touchLift, performance.now()); } }, TUNE.longPressMs - 160);
          }, 160);
        } else if (T.size === 2 && tap && !tap.drag && !tap.done && p.t - tap.t < 300) { tap.done = p.done = true; pair = { x: tap.x, y: tap.y, moved: false }; }   // a tap of two: right paw; a swipe of two: scrolling
        else if (T.size === 3 && pair && !pair.moved) pair.three = true;                 // a tap of three: both paws
      });
      // the volume keys, where the browser passes them on (a page cannot read the volume itself)
      on(doc, 'keydown', (e) => { const k = /Volume(Up|Down|Mute)$/.exec(e.key || '') || /Volume(Up|Down|Mute)$/.exec(e.code || ''); if (k) meow(k[1] === 'Up' ? 1 : 0); });
      on(el, 'mousedown', (e) => { if (e.button === 1) e.preventDefault(); });      // no browser auto-scroll on the middle button
      on(el, 'pointerup', (e) => {
        const p = T.get(e.pointerId); if (!p) return; T.delete(e.pointerId);
        if (pair) { if (!pair.moved) { pair.moved = true; if (pair.three) press('both', pair.x, pair.y, time(e)); else right(pair.x, pair.y, time(e)); } if (!T.size) pair = tap = null; return; }
        if (p !== tap) return; clearTimeout(timer); tap = null;
        if (!p.drag && !p.done && time(e) - p.t < TUNE.longPressMs) press('left', p.x, p.y, time(e));    // finger is gone: strike the very spot
      });
      on(el, 'pointercancel', (e) => { if (T.delete(e.pointerId)) { clearTimeout(timer); tap = pair = null; } pointerLeave(); });
      on(el, 'wheel', (e) => { if (e.ctrlKey) return; const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 800 : 1; scroll(e.deltaX * k, e.deltaY * k, time(e)); }, { passive: true });
      // the page itself moving (keys, scroll bar, the glide after the wheel); a single jump is not scrolling
      const top = () => (doc.defaultView || window).scrollY || 0; let y0 = top(), y0t = -1e9;
      on(doc, 'scroll', (e) => { const y = top(), t = time(e), d = y - y0, near = t - y0t < 150; y0 = y; y0t = t; if (near) scroll(0, d, t); }, { passive: true });
      on(el, 'contextmenu', (e) => { e.preventDefault(); });
      on(doc.documentElement || doc, 'pointerleave', (e) => { if (e.pointerType !== 'touch') pointerLeave(); });
      const w = doc.defaultView || window;
      on(w, 'blur', () => { T.clear(); tap = pair = null; clearTimeout(timer); pointerLeave(); });
      on(doc, 'visibilitychange', () => { if (doc.hidden) { T.clear(); tap = pair = null; clearTimeout(timer); pointerLeave(); } });
      return () => { clearTimeout(timer); off.forEach((f) => f()); };
    }
  }

  const api = { create, Shake, TUNE };
  g.CatController = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
