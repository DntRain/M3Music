
/* Animation clips for the cat. Plain script: browser and node.
   Every clip maps t in 0..1 to a full CatPose pose: clip.pose(t, heading). `heading` is optional; only the paw swats use it. Clips are pure functions of t: no state, no randomness.
   Conventions: `lead in / lead out` clips start and end exactly on idle(0) or sleep(0), so they join without a pop. */
(function (g) {
  const CP = g.CatPose || (typeof require !== 'undefined' ? require('./pose.js') : null);
  const { make, DEG } = CP;
  const TAU = Math.PI * 2;

  // ---------------------------------------------------------------- small maths
  const sin = (x) => Math.sin(x * TAU);           // argument in cycles
  const cos = (x) => Math.cos(x * TAU);
  const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
  const mix = (a, b, t) => a + (b - a) * t;
  const ss = (a, b, x) => { x = clamp((x - a) / (b - a)); return x * x * (3 - 2 * x); };
  const frac = (x) => x - Math.floor(x);
  const bump = (t, c, w) => { const d = Math.abs(t - c) / w; return d >= 1 ? 0 : (1 + Math.cos(d * Math.PI)) / 2; };
  const win = (t, a, b, f) => ss(a, a + f, t) * (1 - ss(b - f, b, t)); // smooth on/off window
  const clone = (p) => { const o = {}; for (const k in p) o[k] = Object.assign({}, p[k]); return o; };
  const over = (base, o) => CP.merge(clone(base), o);
  // add offsets: add(p, {head:{y:1}})
  const add = (p, o) => { for (const k in o) for (const c in o[k]) p[k][c] += o[k][c]; return p; };

  /* Pose sequence: keys = [[t, pose, 'hit'?]]. Every channel runs through a monotone cubic, so motion passes
     smoothly through in-between keys, never overshoots a pose, and starts/ends at rest.
     'hit' = arrive accelerating and stop dead (impacts). lag = {group: time} makes tail / ears / head drag behind. */
  function seq(keys, lag = {}) {
    const n = keys.length, T = keys.map((k) => k[0]);
    const groups = Object.keys(keys[0][1]);
    const tracks = {};
    for (const gk of groups) {
      tracks[gk] = {};
      for (const c in keys[0][1][gk]) {
        const v = keys.map((k) => k[1][gk][c]);
        const d = [], mi = new Array(n).fill(0), mo = new Array(n).fill(0);
        for (let i = 0; i < n - 1; i++) d.push((v[i + 1] - v[i]) / (T[i + 1] - T[i]));
        for (let i = 1; i < n - 1; i++) {
          if (keys[i][2] === 'hit') { mi[i] = 2 * d[i - 1]; mo[i] = 0; continue; }
          if (d[i - 1] * d[i] > 0) {
            const h0 = T[i] - T[i - 1], h1 = T[i + 1] - T[i], w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
            mi[i] = mo[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
          }
        }
        tracks[gk][c] = { v, mi, mo };
      }
    }
    const at = (tr, t) => {
      let i = 0;
      while (i < n - 2 && t >= T[i + 1]) i++;
      const h = T[i + 1] - T[i], u = clamp((t - T[i]) / h), u2 = u * u, u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * tr.v[i] + (u3 - 2 * u2 + u) * h * tr.mo[i]
        + (3 * u2 - 2 * u3) * tr.v[i + 1] + (u3 - u2) * h * tr.mi[i + 1];
    };
    return (t) => {
      const o = {};
      for (const gk of groups) {
        const L = lag[gk] || 0;
        const tt = L ? clamp(t - L * ss(0, 3 * L, t) * (1 - ss(1 - 3 * L, 1, t))) : t;
        o[gk] = {};
        for (const c in tracks[gk]) o[gk][c] = at(tracks[gk][c], tt);
      }
      return o;
    };
  }

  // ---------------------------------------------------------------- idle
  // The clips' own stance: a touch taller and longer than CatPose.rest(), so the belly clears the floor and all four legs show.
  const stance = (o) => CP.merge(make({ pelvis: { y: 28, z: -16.5 }, chest: { y: 29.5, z: 14 }, head: { y: 53, z: 23 } }), o || {});
  const STAND = stance({
    tail: { lift: 50 * DEG, curlUp: 55 * DEG, side: 0, curlSide: 0 },
  });
  function idle(t) {
    const p = clone(STAND), br = 0.5 - 0.5 * cos(2 * t);       // two breaths per loop
    p.chest.y += 0.9 * br; p.pelvis.y += 0.5 * br;
    p.head.y += 1.4 * (0.5 - 0.5 * cos(2 * t - 0.08)) ; p.head.x += 0.9 * sin(t);
    p.head.yaw += 6 * DEG * bump(t, 0.62, 0.2); p.head.roll += 4 * DEG * bump(t, 0.62, 0.22);
    p.pelvis.x += 0.7 * sin(t); p.chest.x += 0.7 * sin(t);
    p.tail.side += 14 * DEG * sin(t); p.tail.curlSide += 30 * DEG * sin(t - 0.14);
    p.tail.curlUp += 8 * DEG * sin(2 * t - 0.2);
    p.eyes.open = 1 - bump(t, 0.3, 0.035) - 0.0;
    const fl = bump(t, 0.545, 0.022) + 0.7 * bump(t, 0.6, 0.022); // double ear flick
    p.earL.splay += 24 * DEG * fl; p.earL.pitch += 14 * DEG * fl;
    return p;
  }
  // lagged terms make idle(0) differ slightly from STAND, so every clip that joins idle uses idle(0) itself
  const IDLE0 = idle(0);

  // ---------------------------------------------------------------- walk
  // Lateral-sequence walk: back left, front left, back right, front right, a quarter cycle apart.
  const WALK = { stride: 40, duty: 0.62 };
  const PH = { legBL: 0, legFL: 0.25, legBR: 0.5, legFR: 0.75 };
  // Foot path relative to its neutral point. Stance: straight back at exactly `stride` units per loop.
  // Swing: Hermite that leaves and lands at the ground speed, so there is no scuff or snap.
  function foot(ph, stride, duty, lift) {
    ph = frac(ph);
    const half = stride * duty / 2;
    if (ph < duty) return { z: half - stride * ph, y: 0, curl: 0, swing: 0 };
    const u = (ph - duty) / (1 - duty), h = 1 - duty, m = -stride * h;
    const u2 = u * u, u3 = u2 * u;
    const z = (2 * u3 - 3 * u2 + 1) * -half + (u3 - 2 * u2 + u) * m + (3 * u2 - 2 * u3) * half + (u3 - u2) * m;
    const y = lift * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.85)), 1.25);
    return { z, y, curl: Math.pow(Math.sin(Math.PI * Math.pow(u, 0.7)), 2), swing: Math.sin(Math.PI * u) };
  }
  function walk(t) {
    const p = stance();
    for (const k in PH) {
      const f = foot(t - PH[k], WALK.stride, WALK.duty, k[3] === 'F' ? 10.5 : 9), s = k[4] === 'L' ? 1 : -1;
      const L = p[k];
      L.z += f.z; L.y = f.y; L.curl = 0.8 * f.curl;
      L.x = s * (8.6 - 1.4 * f.swing);
    }
    // each end of the body dips as its foot takes the weight and rides up over the planted leg
    p.pelvis.y = 27.4 + 1.3 * cos(2 * t - 0.62);
    p.chest.y = 29 + 1.3 * cos(2 * t - 0.62 - 0.5);
    p.pelvis.x = 1.6 * cos(t - 0.31); p.chest.x = 1.4 * cos(t - 0.56);  // weight over the planted side
    p.pelvis.roll = 6 * DEG * cos(t - 0.31); p.chest.roll = 5 * DEG * cos(t - 0.56);
    p.head.y = 52 + 1.2 * cos(2 * t - 1.28); p.head.z = 24.5 + 0.8 * cos(2 * t - 0.3);
    p.head.x = 1.0 * cos(t - 0.62); p.head.pitch = 3 * DEG + 2.2 * DEG * cos(2 * t - 0.2);
    p.head.roll = -2 * DEG * cos(t - 0.6);
    p.earL.pitch = p.earR.pitch = 5 * DEG + 3 * DEG * cos(2 * t - 0.45);
    Object.assign(p.tail, { lift: 48 * DEG + 4 * DEG * cos(2 * t - 0.8), curlUp: 62 * DEG + 9 * DEG * cos(2 * t - 1.05),
      side: 12 * DEG * cos(t - 0.45), curlSide: 30 * DEG * cos(t - 0.68) });
    return p;
  }

  // ---------------------------------------------------------------- run (bounding gallop)
  const RUN = { stride: 100, duty: 0.27 };
  const RPH = { legBL: 0, legBR: 0.07, legFR: 0.43, legFL: 0.51 };
  function run(t) {
    const p = stance();
    const ext = cos(t - 0.36);                        // +1 stretched flight, -1 gathered flight
    const air = 0.5 + 0.5 * cos(2 * t - 0.74);         // two hops per stride
    for (const k in RPH) {
      const front = k[3] === 'F', s = k[4] === 'L' ? 1 : -1;
      const f = foot(t - RPH[k], RUN.stride, RUN.duty, front ? 13 : 12), L = p[k];
      L.z = (front ? 22 : -16) + f.z; L.y = f.y; L.curl = 0.9 * f.curl;
      L.x = s * (front ? 7.5 : 9);
    }
    p.pelvis.y = 26 + 4 * air + 4.5 * cos(t - 0.86); p.chest.y = 27 + 4 * air + 4 * cos(t - 0.3);
    p.pelvis.z = -16 - 4.5 * ext; p.chest.z = 14 + 5 * ext;
    p.head.y = 47 + 4 * air + 2.6 * cos(t - 0.36); p.head.z = 27 + 5 * ext;
    p.head.pitch = 7 * DEG - 6 * DEG * cos(t - 0.42);
    p.earL.pitch = p.earR.pitch = 18 * DEG + 7 * DEG * cos(t - 0.62);
    p.earL.splay = p.earR.splay = 6 * DEG;
    Object.assign(p.tail, { lift: 20 * DEG + 13 * DEG * cos(t - 0.16), curlUp: 12 * DEG + 28 * DEG * cos(t - 0.42),
      side: 5 * DEG * sin(t), curlSide: 10 * DEG * sin(t - 0.15), wave: 0.1, phase: -TAU * t });
    p.shadow.scale = 1 - 0.1 * air; p.shadow.alpha = 1 - 0.15 * air;
    return p;
  }

  // ---------------------------------------------------------------- sit / loading
  // Matched to the reference picture when seen in the hero direction (yaw -45).
  const SIT = make({
    pelvis: { y: 14, z: -6 }, chest: { y: 33, z: 3.5 }, head: { y: 62.5, z: 12, yaw: 0.47, roll: 0.15, pitch: -0.04 },
    legFL: { x: 7.5, z: 18 }, legFR: { x: -7.5, z: 18 }, legBL: { x: 16, z: 8 }, legBR: { x: -16, z: 8 },
    tail: { lift: 0, side: 2.35, curlUp: 0, curlSide: -2.1 },
  });
  function sit(t) {
    const p = clone(SIT), br = 0.5 - 0.5 * cos(2 * t);
    p.chest.y += 0.9 * br; p.head.y += 1.3 * (0.5 - 0.5 * cos(2 * t - 0.08));
    p.head.x += 0.5 * sin(t); p.head.roll += 3 * DEG * sin(t);
    p.tail.curlSide += 16 * DEG * sin(t - 0.1); p.tail.side += 4 * DEG * sin(t);
    p.tail.curlUp += 14 * DEG * bump(t, 0.55, 0.13);              // tip taps
    p.eyes.open = 1 - bump(t, 0.4, 0.035);
    const fl = bump(t, 0.7, 0.025); p.earR.splay += 22 * DEG * fl; p.earR.pitch += 12 * DEG * fl;
    return p;
  }
  function loading(t) {
    const p = clone(SIT), br = 0.5 - 0.5 * cos(2 * t);
    p.chest.y += 0.8 * br; p.head.y += 1.3 * (0.5 - 0.5 * cos(2 * t - 0.08));
    const a = win(t, 0.12, 0.46, 0.09), b = win(t, 0.58, 0.92, 0.09);   // tilt, hold, tilt the other way
    p.head.roll += 9 * DEG * a - 8 * DEG * b; p.head.x += 1.6 * a - 1.4 * b;
    p.earL.splay += 5 * DEG * a; p.earR.splay += 5 * DEG * b;
    p.eyes.lookX = 0; p.eyes.open = 1 - bump(t, 0.53, 0.03);
    p.tail.curlSide += 16 * DEG * sin(t - 0.1); p.tail.side += 4 * DEG * sin(t);
    p.spinner.alpha = 1; p.spinner.phase = frac(0.75 + 4 * t);   // starts on the reference picture's shading
    return p;
  }

  // ---------------------------------------------------------------- sleep
  // Curled to the cat's left: that side faces the viewer in the hero direction, so the face shows.
  const SLEEP = make({
    pelvis: { x: 6, y: 12, z: -15 }, chest: { x: -2, y: 12, z: 5 },
    head: { x: 4, y: 14, z: 22, yaw: 52 * DEG, pitch: 10 * DEG, roll: 14 * DEG },
    earL: { pitch: 8 * DEG, splay: 6 * DEG }, earR: { pitch: 8 * DEG, splay: 4 * DEG },
    legFL: { x: 13, z: 9, curl: 1 }, legFR: { x: -4, z: 16, curl: 1 },   // left paws fill the crook of the tail
    legBL: { x: 17, z: 1, curl: 0.6 }, legBR: { x: -9, z: -10, curl: 0.6 },
    tail: { lift: -10 * DEG, side: 84 * DEG, curlUp: 0, curlSide: 140 * DEG },
    eyes: { open: 0 }, shadow: { scale: 1.05 },
  });
  function sleep(t) {
    const p = clone(SLEEP), br = 0.5 - 0.5 * cos(t);
    p.root.squash = 1 + 0.035 * br;
    p.chest.y += 1.3 * br; p.pelvis.y += 1.0 * br; p.head.y += 0.7 * (0.5 - 0.5 * cos(t - 0.08));
    p.tail.curlSide += 5 * DEG * br;
    const fl = bump(t, 0.72, 0.03) + 0.6 * bump(t, 0.79, 0.03); p.earL.splay += 14 * DEG * fl;
    p.fx.zzz = 1; p.fx.phase = t;
    return p;
  }
  const SLEEP0 = sleep(0);

  // ---------------------------------------------------------------- lieDown: idle -> sleep
  const lieSeq = (() => {
    const sitP = over(SIT, { eyes: { open: 1 }, head: { pitch: 3 * DEG } });
    const down = over(SIT, {       // sphinx crouch, paws slid forward
      pelvis: { y: 11, z: -12 }, chest: { y: 12, z: 6 }, head: { y: 32, z: 16, pitch: 6 * DEG, yaw: 8 * DEG },
      legFL: { x: 8, z: 24 }, legFR: { x: -8, z: 24 }, legBL: { x: 13, z: -5 }, legBR: { x: -12, z: -6 },
      tail: { side: 112 * DEG, curlSide: 0 }, eyes: { open: 0.78 } });
    const curl = over(SLEEP, { pelvis: { y: 13 }, head: { y: 22, x: 5, z: 21, yaw: 36 * DEG, roll: 5 * DEG, pitch: 2 * DEG }, chest: { y: 13 },
      legFL: { z: 19, curl: 0.6 }, legFR: { z: 19, curl: 0.6 }, tail: { curlSide: 100 * DEG }, eyes: { open: 0.08 } });
    const settle = over(SLEEP0, { root: { squash: 0.95 }, head: { y: 13.2 }, fx: { zzz: 0 } });
    return seq([[0, IDLE0], [0.26, sitP], [0.36, over(sitP, { head: { y: 61 } })], [0.58, down], [0.78, curl], [0.9, settle], [1, SLEEP0]],
      { tail: 0.05, earL: 0.03, earR: 0.03, head: 0.02 });
  })();
  function lieDown(t) {
    const p = lieSeq(t);
    p.eyes.open *= 1 - bump(t, 0.33, 0.045);                     // one heavy blink while sitting
    // hind feet step under the body while the rump sinks
    p.legBL.y += 3.5 * bump(t, 0.12, 0.07); p.legBR.y += 3.5 * bump(t, 0.19, 0.07);
    p.legFL.y += 3 * bump(t, 0.43, 0.05); p.legFR.y += 3 * bump(t, 0.5, 0.05);
    p.fx.zzz = ss(0.92, 1, t); p.fx.phase = 0;
    return p;
  }

  // ---------------------------------------------------------------- wake: sleep -> idle
  const wakeSeq = (() => {
    const peek = over(SLEEP, { head: { y: 24, x: 8, yaw: 26 * DEG, roll: 4 * DEG, pitch: 0 }, eyes: { open: 0.55 }, fx: { zzz: 0 } });
    const rise = over(IDLE0, { pelvis: { y: 21, z: -14 }, chest: { y: 19, z: 7 }, head: { y: 40, z: 18, pitch: 4 * DEG },
      legFL: { z: 20 }, legFR: { z: 20 }, tail: { lift: 30 * DEG, side: 20 * DEG, curlSide: 30 * DEG }, eyes: { open: 0.6 } });
    const bow = over(IDLE0, { pelvis: { y: 32, z: -18 }, chest: { y: 13, z: 7 }, head: { y: 27, z: 21, pitch: -8 * DEG },
      legFL: { x: 11, z: 38 }, legFR: { x: -11, z: 38 }, legBL: { x: 11, z: -18 }, legBR: { x: -11, z: -18 },
      earL: { pitch: 13 * DEG, splay: 10 * DEG }, earR: { pitch: 13 * DEG, splay: 10 * DEG },
      tail: { lift: 88 * DEG, curlUp: 55 * DEG }, eyes: { open: 0 } });
    const bow2 = over(bow, { pelvis: { y: 33.5, z: -19 }, chest: { y: 11.5 }, head: { y: 25, pitch: -14 * DEG }, legFL: { z: 40 }, legFR: { z: 40 },
      tail: { lift: 96 * DEG, curlUp: 40 * DEG } });
    const up = over(IDLE0, { pelvis: { y: 27 }, chest: { y: 31, z: 15 }, head: { y: 55, z: 24, pitch: -3 * DEG }, eyes: { open: 0.35 } });
    return seq([[0, SLEEP0], [0.13, peek], [0.2, over(peek, { head: { y: 24.6 } })], [0.34, rise], [0.46, bow], [0.6, bow2], [0.74, up],
      [0.9, over(IDLE0, {})], [1, IDLE0]], { tail: 0.035, earL: 0.025, earR: 0.025 });
  })();
  function wake(t) {
    const p = wakeSeq(t);
    p.fx.zzz = 1 - ss(0, 0.09, t); p.fx.phase = 0;
    p.legFL.y += 4 * bump(t, 0.27, 0.05) + 3 * bump(t, 0.4, 0.05) + 5 * bump(t, 0.66, 0.05);
    p.legFR.y += 4 * bump(t, 0.31, 0.05) + 3 * bump(t, 0.43, 0.05) + 5 * bump(t, 0.7, 0.05);
    const q = win(t, 0.44, 0.62, 0.05) * Math.sin(t * 230); p.tail.curlSide += 8 * DEG * q;   // stretch quiver
    shake(p, t, 0.76, 0.93, 3.5);
    p.eyes.open *= 1 - bump(t, 0.17, 0.03);
    return p;
  }
  // quick head-and-ears shake with ears trailing the skull
  function shake(p, t, a, b, n) {
    if (t <= a || t >= b) return;
    const u = (t - a) / (b - a), e = Math.pow(Math.sin(Math.PI * u), 1.2), w = sin(n * u), wl = sin(n * u - 0.16);
    p.head.roll += 15 * DEG * e * w; p.head.yaw += 13 * DEG * e * w;
    p.earL.splay += 20 * DEG * e * (0.6 - wl); p.earR.splay += 20 * DEG * e * (0.6 + wl);
    p.chest.roll += 4 * DEG * e * sin(n * u - 0.1); p.tail.curlSide -= 14 * DEG * e * sin(n * u - 0.3);
    p.eyes.open *= 1 - 0.95 * ss(0, 0.2, u) * (1 - ss(0.8, 1, u));
  }

  // ---------------------------------------------------------------- paw swats
  const HIT = 0.4;
  const REACH = { x: 5, z: 40 };                                // where the paw lands, for the left paw
  function mirror(p) {
    const o = clone(p);
    for (const a of ['ear', 'leg']) for (const k in p) if (k.startsWith(a) && k.endsWith('L')) {
      const r = k.slice(0, -1) + 'R'; o[k] = Object.assign({}, p[r]); o[r] = Object.assign({}, p[k]);
    }
    for (const k in o) for (const c of ['x', 'yaw', 'roll', 'side', 'curlSide', 'lookX']) if (c in o[k]) o[k][c] = -o[k][c] || 0;
    const f = o.fx.impactL; o.fx.impactL = o.fx.impactR; o.fx.impactR = f;
    return o;
  }
  // Two wind-ups, blended by which way the cat faces, so the cocked paw always clears the silhouette:
  // on the side nearer the viewer it goes out over the back (body twists open), on the far side out past the face.
  const pawKeys = (I0, near) => {
    const wind = near
      ? over(I0, { root: { yaw: 24 * DEG }, pelvis: { x: 0, y: 21, z: -13 }, chest: { x: -4, y: 36, z: 7, roll: 10 * DEG },
        head: { x: -9, y: 57, z: 14, yaw: 2 * DEG, pitch: 2 * DEG, roll: -16 * DEG }, legFL: { x: 38, y: 55, z: 10, curl: 0.1 } })
      : over(I0, { root: { yaw: 0 }, pelvis: { x: 0, y: 21, z: -15 }, chest: { x: -4, y: 36, z: 2, roll: 10 * DEG },
        head: { x: -9, y: 57, z: 6, yaw: 4 * DEG, pitch: 2 * DEG, roll: -14 * DEG }, legFL: { x: 27, y: 47, z: 26, curl: 0.15 } });
    CP.merge(wind, { legFR: { z: 16 }, earL: { pitch: 10 * DEG }, earR: { pitch: 10 * DEG }, tail: { side: -10 * DEG, curlSide: -24 * DEG } });
    const hit = over(I0, {      // whole front end drops behind the paw
      pelvis: { x: 0, y: 26.5, z: -12 }, chest: { x: 2, y: 20.5, z: 18, roll: 7 * DEG },
      head: { x: 0, y: 39, z: 25, yaw: 6 * DEG, pitch: 14 * DEG, roll: 5 * DEG },
      legFL: { x: REACH.x, y: 0, z: REACH.z, curl: 0 }, legFR: { z: 16 },
      earL: { pitch: 24 * DEG, splay: 6 * DEG }, earR: { pitch: 24 * DEG, splay: 6 * DEG },
      tail: { lift: 60 * DEG, side: 4 * DEG, curlSide: 4 * DEG } });
    const press = over(hit, { chest: { y: 19.8 }, head: { y: 38 }, legFL: { z: REACH.z + 0.6 } });
    const lift = over(I0, { chest: { y: 28, z: 14.5 }, head: { y: 50, z: 23.5, pitch: 4 * DEG }, legFL: { x: 9, y: 7, z: 25, curl: 0.5 } });
    return seq([[0, I0], [0.24, wind], [HIT, hit, 'hit'], [0.55, press], [0.76, lift], [1, I0]], { tail: 0.07, earL: 0.03, earR: 0.03 });
  };
  const swat = (I0) => { const n = pawKeys(I0, true), f = pawKeys(I0, false); return (t, w) => CP.lerp(f(t), n(t), w); };
  const pawL = swat(IDLE0), pawR = swat(mirror(IDLE0));
  const HERO = -45 * DEG;
  function pawPose(t, w, side) {
    let p = (side > 0 ? pawL : pawR)(t, w);
    const c = Math.cos(p.root.yaw), s = Math.sin(p.root.yaw);     // the three standing feet stay put under the twist
    for (const k of ['legFR', 'legBL', 'legBR']) { const L = p[k], x = L.x, z = L.z; L.x = x * c - z * s; L.z = z * c + x * s; }
    p.fx.impactL = t < HIT ? 0 : Math.pow(clamp(1 - (t - HIT) / 0.36), 1.4);
    if (t >= HIT) p.fx.phase = t < 1 ? clamp((t - HIT) / 0.36) : 0;
    return side > 0 ? p : mirror(p);
  }
  // `heading` (radians, optional) = the yaw the caller will add; only the wind-up silhouette depends on it
  const wide = (h, side) => Math.max(ss(-0.6, 0.6, -side * Math.sin(h)), ss(-0.1, 0.6, -Math.cos(h)));
  const pawLeft = (t, heading = HERO) => pawPose(t, wide(heading, 1), 1);
  const pawRight = (t, heading = HERO) => pawPose(t, wide(heading, -1), -1);

  // Both at once: rears up on its hind legs, front paws high and wide, then drops its whole weight onto them.
  const bothSeq = (() => {
    const both = (o, l) => over(IDLE0, Object.assign(o, { legFL: l, legFR: Object.assign({}, l, { x: -l.x }) }));
    const crouch = both({ pelvis: { y: 22, z: -15 }, chest: { y: 25, z: 9 }, head: { x: 0, y: 46, z: 19, pitch: 6 * DEG }, earL: { pitch: 8 * DEG }, earR: { pitch: 8 * DEG } }, { x: 11, y: 4, z: 19, curl: 0.5 });
    const rear = both({ pelvis: { x: 0, y: 21, z: -13 }, chest: { x: 0, y: 43, z: 0 }, head: { x: 0, y: 65, z: 6, yaw: 0, pitch: -4 * DEG, roll: 0 },
      earL: { pitch: 10 * DEG, splay: 8 * DEG }, earR: { pitch: 10 * DEG, splay: 8 * DEG }, tail: { lift: 25 * DEG, curlUp: 50 * DEG, side: 0, curlSide: 0 }, eyes: { open: 1.12 } }, { x: 39, y: 58, z: 9, curl: 0.1 });
    const hit = both({ pelvis: { x: 0, y: 28, z: -11 }, chest: { x: 0, y: 19.5, z: 18 }, head: { x: 0, y: 37, z: 26, yaw: 0, pitch: 16 * DEG, roll: 0 },
      earL: { pitch: 28 * DEG, splay: 10 * DEG }, earR: { pitch: 28 * DEG, splay: 10 * DEG }, tail: { lift: 72 * DEG, side: 0, curlSide: 0 } }, { x: 7.5, y: 0, z: REACH.z, curl: 0 });
    const press = over(hit, { chest: { y: 18.6 }, head: { y: 35.5 } });
    const lift = both({ chest: { y: 28, z: 14.5 }, head: { x: 0, y: 50, z: 23.5, pitch: 4 * DEG } }, { x: 9.5, y: 6, z: 25, curl: 0.5 });
    return seq([[0, IDLE0], [0.07, crouch], [0.27, rear], [HIT, hit, 'hit'], [0.56, press], [0.78, lift], [1, IDLE0]], { tail: 0.07, earL: 0.03, earR: 0.03 });
  })();
  function pawBoth(t, heading = HERO) {
    const p = bothSeq(t), a = -38 * DEG * Math.sin(heading) * ss(0.04, 0.24, t) * (1 - ss(0.28, HIT, t));   // opens towards the viewer, so both paws show
    p.root.yaw += a;
    for (const k of ['legBL', 'legBR']) { const L = p[k], x = L.x, z = L.z; L.x = x * Math.cos(a) - z * Math.sin(a); L.z = z * Math.cos(a) + x * Math.sin(a); }   // hind feet stay put
    p.fx.impactL = p.fx.impactR = t < HIT ? 0 : Math.pow(clamp(1 - (t - HIT) / 0.36), 1.4);
    if (t >= HIT) p.fx.phase = t < 1 ? clamp((t - HIT) / 0.36) : 0;
    return p;
  }

  // ---------------------------------------------------------------- turning on the spot
  // While the root yaws, a planted foot has to counter-rotate in cat space. Driving the step phase from the yaw
  // itself keeps every stance foot fixed to the floor. `per` = yaw per full step cycle.
  function turnFeet(p, yaw, per, duty, lift, amp, phases) {
    for (const k in phases) {
      const ph = frac(yaw / per - phases[k]), L = p[k];
      let a, y = 0, c = 0;
      if (ph < duty) a = per * (duty / 2 - ph);
      else { const u = (ph - duty) / (1 - duty); a = per * duty * (ss(0, 1, u) - 0.5); y = Math.sin(Math.PI * u); c = y * y; }
      a *= amp; const x = L.x, z = L.z;
      L.x = x * Math.cos(a) + z * Math.sin(a); L.z = z * Math.cos(a) - x * Math.sin(a);
      L.y += lift * amp * y; L.curl = Math.max(L.curl, 0.9 * amp * c);
    }
  }
  const TROT = { legFL: 0, legBR: 0.04, legFR: 0.5, legBL: 0.54 };

  // ---------------------------------------------------------------- purr360
  const purrSeq = (() => {
    const down = over(IDLE0, { chest: { y: 27 }, head: { y: 49, pitch: 6 * DEG }, pelvis: { y: 26 }, tail: { lift: 60 * DEG } });
    const proud = over(IDLE0, { chest: { y: 32, z: 14 }, pelvis: { y: 29.5 }, head: { y: 57, z: 22, pitch: -7 * DEG },
      tail: { lift: 90 * DEG, curlUp: 6 * DEG } });
    return seq([[0, IDLE0], [0.07, down], [0.17, proud], [0.84, proud], [0.93, over(IDLE0, { chest: { y: 28.5 }, head: { y: 51 } })], [1, IDLE0]],
      { tail: 0.03, earL: 0.02, earR: 0.02 });
  })();
  function purr360(t) {
    const p = purrSeq(t), e = win(t, 0.07, 0.95, 0.1);
    const u = clamp((t - 0.09) / 0.8);
    // near-constant turn with soft ends
    const s = 0.16, yaw = TAU * (u < s ? u * u / (2 * s) : u > 1 - s ? (1 - s) - (1 - u) * (1 - u) / (2 * s) : u - s / 2) / (1 - s);
    p.root.yaw = t >= 0.89 ? TAU : yaw;
    const steps = 6, ph = p.root.yaw / TAU * steps;
    turnFeet(p, p.root.yaw, TAU / steps, 0.56, 12, win(t, 0.08, 0.92, 0.07), TROT);
    const hop = 0.5 - 0.5 * cos(2 * ph - 0.05);
    p.chest.y += 1.9 * e * hop; p.pelvis.y += 1.6 * e * (0.5 - 0.5 * cos(2 * ph - 0.12)); p.head.y += 2.0 * e * (0.5 - 0.5 * cos(2 * ph - 0.16));
    p.head.roll += 7 * DEG * e * sin(ph - 0.1); p.head.yaw += 14 * DEG * e; p.chest.roll += 4 * DEG * e * sin(ph); p.pelvis.roll -= 4 * DEG * e * sin(ph);
    p.tail.wave += 0.1 * e; p.tail.phase = -TAU * 9 * t;                      // quiver
    p.tail.curlSide += 9 * DEG * e * Math.sin(TAU * 17 * t) - 10 * DEG * e * win(t, 0.1, 0.9, 0.15); // and drags behind the turn
    p.eyes.happy = ss(0.09, 0.14, t) * (1 - ss(0.9, 0.95, t));
    p.fx.purr = e; p.fx.hearts = win(t, 0.16, 0.97, 0.1); p.fx.phase = t < 1 ? frac(t * 2) : 0;
    return p;
  }

  // ---------------------------------------------------------------- spinFall
  // Three whole turns (so the heading is unchanged), a two-way teeter, then over onto its side with the paws in the air.
  const SPIN = { a: 0.05, b: 0.4, turns: 3 };
  const spinYaw = (() => {                                       // quick launch, long slowing whirl
    const N = 200, v = (u) => Math.min(1, u / 0.14) * Math.pow(1 - u, 0.75), acc = [0];
    for (let i = 0; i < N; i++) acc.push(acc[i] + v((i + 0.5) / N));
    return (t) => {
      const u = clamp((t - SPIN.a) / (SPIN.b - SPIN.a)) * N, i = Math.min(N - 1, Math.floor(u));
      return SPIN.turns * TAU * mix(acc[i], acc[i + 1], u - i) / acc[N];
    };
  })();
  const fallSeq = (() => {
    const wide = { legFL: { x: 14, z: 19 }, legFR: { x: -14, z: 19 }, legBL: { x: 14, z: -19 }, legBR: { x: -14, z: -19 } };
    const wind = over(IDLE0, { root: { yaw: -26 * DEG }, chest: { y: 22 }, pelvis: { y: 21 }, head: { y: 42, yaw: -14 * DEG }, tail: { side: 20 * DEG, curlSide: 40 * DEG },
      earL: { pitch: 8 * DEG }, earR: { pitch: 8 * DEG } });
    const spin = over(over(IDLE0, wide), { chest: { y: 26 }, pelvis: { y: 24 }, head: { y: 48, pitch: -2 * DEG },
      earL: { pitch: 8 * DEG, splay: 14 * DEG }, earR: { pitch: 8 * DEG, splay: 14 * DEG },
      tail: { lift: 30 * DEG, curlUp: 10 * DEG, side: -25 * DEG, curlSide: -95 * DEG }, eyes: { dizzy: 0.7 } });
    const teeterA = over(over(IDLE0, wide), { root: { roll: -10 * DEG }, chest: { x: 6, y: 24 }, pelvis: { x: 3, y: 22 }, head: { x: 12, y: 44, roll: -18 * DEG, pitch: 4 * DEG },
      tail: { lift: 45 * DEG, side: 25 * DEG, curlSide: 60 * DEG }, eyes: { dizzy: 1 }, legFR: { y: 9, x: -14, z: 21, curl: 0.3 }, legBR: { y: 4 } });
    const teeterB = over(over(IDLE0, wide), { root: { roll: 13 * DEG, yaw: -10 * DEG }, chest: { x: -6, y: 25 }, pelvis: { x: -4, y: 22 }, head: { x: -14, y: 45, roll: 20 * DEG, pitch: -6 * DEG },
      tail: { lift: 60 * DEG, side: -20 * DEG, curlSide: -50 * DEG }, eyes: { dizzy: 1 }, legFL: { y: 17, x: 18, z: 22, curl: 0.2 }, legBL: { y: 9, x: 17 } });
    const side = over(IDLE0, { root: { roll: 90 * DEG, yaw: -30 * DEG, x: 24, z: 6, y: 7 }, chest: { y: 25, z: 11 }, pelvis: { y: 25 },
      head: { x: -2, y: 38, z: 27, yaw: 8 * DEG, pitch: 40 * DEG }, legFL: { x: 12, y: -6, z: 18 }, legFR: { x: -6, y: -8, z: 23 }, legBL: { x: 12, y: -6, z: -18 }, legBR: { x: -6, y: -8, z: -23 },
      tail: { lift: 25 * DEG, side: -10 * DEG, curlUp: 25 * DEG, curlSide: 0 }, eyes: { dizzy: 1 } });
    const lie = over(side, { root: { roll: 150 * DEG, yaw: -35 * DEG, x: 12, z: 9, y: 9 }, head: { y: 34, yaw: -25 * DEG, pitch: 62 * DEG },
      legFL: { x: 24, y: -13, z: 13 }, legFR: { x: -24, y: -9, z: 12 }, legBL: { x: 26, y: -8, z: -22 }, legBR: { x: -18, y: -13, z: -22 },
      tail: { side: 0, curlUp: -20 * DEG, curlSide: -55 * DEG } });
    const flop = over(lie, { root: { roll: 162 * DEG, y: 13 }, head: { pitch: 50 * DEG }, legFL: { x: 28, y: -14, z: 18 }, legBL: { x: 30, y: -8, z: -28 }, legFR: { x: -23, y: -10 }, legBR: { x: -21, y: -14 }, tail: { curlUp: 20 * DEG } });
    const getup = over(IDLE0, { root: { roll: 34 * DEG, yaw: -14 * DEG, x: 8, y: 3 }, chest: { y: 18 }, pelvis: { y: 17 }, head: { x: 5, y: 37, z: 21, pitch: 14 * DEG, roll: -16 * DEG }, eyes: { dizzy: 0.5 },
      legFL: { x: 15, z: 20 }, legFR: { x: -6, z: 17 }, legBL: { x: 14 }, legBR: { x: -7 } });
    const stand = over(over(IDLE0, wide), { chest: { y: 25 }, pelvis: { y: 23.5 }, head: { y: 46, pitch: 5 * DEG } });
    return seq([[0, IDLE0], [0.05, wind], [0.13, spin], [0.34, spin], [0.43, teeterA], [0.51, teeterB], [0.57, side, 'hit'], [0.61, flop], [0.65, lie],
      [0.82, lie], [0.885, getup], [0.925, stand], [1, IDLE0]], { tail: 0.02, earL: 0.012, earR: 0.012 });
  })();
  // root.x / root.z are world offsets, so a slide that must follow the heading is baked into the joints instead
  function slide(p) {
    const dx = p.root.x, dz = p.root.z, c = Math.cos(p.root.roll), s = Math.sin(p.root.roll);
    p.root.x = p.root.z = 0;
    for (const k of ['pelvis', 'chest', 'head', 'legFL', 'legFR', 'legBL', 'legBR']) { p[k].x += dx * c; p[k].y -= dx * s; p[k].z += dz; }
    return p;
  }
  function spinFall(t) {
    const p = slide(fallSeq(t)), u = clamp((t - SPIN.a) / (SPIN.b - SPIN.a)), whirl = spinYaw(t);
    const e = win(t, 0.07, 0.43, 0.05);
    p.root.yaw += whirl;
    turnFeet(p, whirl, TAU * 0.42, 0.5, 12, e, TROT);              // scrambling to keep up
    p.root.x += 3.5 * e * sin(whirl / TAU); p.root.z += 3.5 * e * cos(whirl / TAU);
    p.root.roll += 6 * DEG * e * sin(u * 3); p.head.roll += 9 * DEG * e * sin(u * 3 - 0.12);
    // dazed: paws waver in the air, the head lolls, the tail tip flicks
    const d = win(t, 0.64, 0.85, 0.05), w = (t - 0.64) / 0.115;
    p.legFL.z += 3.5 * d * sin(w); p.legBL.z += 3 * d * sin(w - 0.3); p.legFR.z += 2 * d * sin(w - 0.5); p.legBR.y += 2 * d * sin(w - 0.2);
    p.head.roll += 7 * DEG * d * sin(w * 0.5); p.tail.curlUp += 40 * DEG * bump(t, 0.745, 0.05);
    p.eyes.dizzy = ss(0.12, 0.2, t) * (1 - ss(0.885, 0.9, t));
    shake(p, t, 0.885, 0.985, 3);
    p.eyes.phase = t < 0.92 ? 3 * t * TAU : 0;
    p.fx.stars = ss(0.52, 0.6, t) * (1 - ss(0.85, 0.9, t)); p.fx.phase = t < 0.95 ? frac(t * 3) : 0;
    return p;
  }

  // ---------------------------------------------------------------- stretch
  // The long stretch with something under its front paws: chest low, rump and tail high, arms out as far as they go.
  // h = height of the thing (0 = flat on the floor); the controller lays this over standing and walking while something is dragged.
  function stretchAt(t, h) {
    const u = clamp(h / 34), br = 0.5 - 0.5 * cos(2 * t), pull = 0.5 - 0.5 * cos(t);
    const p = over(IDLE0, { pelvis: { x: 0, y: 32 - 2 * u, z: -20 - 1.5 * pull }, chest: { x: 0, y: 15.5 + 8 * u + 0.6 * br, z: 11 - pull }, head: { x: 0, y: 32 + 27 * u + 0.8 * br, z: 21 - 9 * u - pull, yaw: 0, roll: 3 * DEG * sin(t), pitch: (4 - 2 * u) * DEG },
      earL: { pitch: 14 * DEG, splay: 8 * DEG }, earR: { pitch: 14 * DEG, splay: 8 * DEG }, tail: { lift: 74 * DEG, curlUp: 34 * DEG, side: 12 * DEG * sin(t), curlSide: 34 * DEG * sin(t - 0.14) } });
    for (const s of [1, -1]) {
      const f = p[s > 0 ? 'legFL' : 'legFR'], b = p[s > 0 ? 'legBL' : 'legBR'];
      f.x = s * (6.5 - u); f.y = h; f.z = REACH.z; f.curl = 0; b.z = -22;
    }
    p.eyes.open = 1 - bump(t, 0.5, 0.05);
    return p;
  }
  const stretch = (t) => stretchAt(t, 0);

  // ---------------------------------------------------------------- meow
  // One scream: everything follows a single envelope, so the controller can lay it over any other clip and hold it.
  const SCREAM = { pelvis: { y: -1.5 }, chest: { y: 3, z: 1.5 }, head: { y: 6, z: 3, pitch: -19 * DEG }, earL: { pitch: 20 * DEG, splay: 16 * DEG }, earR: { pitch: 20 * DEG, splay: 16 * DEG },
    tail: { lift: 16 * DEG, curlUp: -22 * DEG } };
  const MEOW = { up: 0.17, down: 0.72, end: 0.95 };
  const meowAt = (t) => ss(0.03, MEOW.up, t) * (1 - ss(MEOW.down, MEOW.end, t)) - 0.16 * bump(t, 0.03, 0.05);
  function scream(p, e, loud, clock) { // adds the scream, strength e, to pose p; clock in s drives the tremble
    const k = e * (0.6 + 0.4 * loud), o = clamp(e), q = Math.max(0, e) * loud;
    for (const j in SCREAM) for (const c in SCREAM[j]) p[j][c] += SCREAM[j][c] * k;
    p.mouth.open = Math.max(p.mouth.open, o * (0.62 + 0.38 * loud) * (1 + 0.07 * Math.sin(clock * 41)));
    p.head.x += 0.5 * q * Math.sin(clock * 67); p.head.roll += 1.6 * DEG * q * Math.sin(clock * 53);
    p.eyes.happy = Math.max(p.eyes.happy, ss(0.3, 0.7, e)); p.fx.meow = Math.max(p.fx.meow, o); p.fx.loud = loud; p.fx.boil = Math.floor(clock * 7) % 3;
    return p;
  }
  function meow(t) { return scream(clone(IDLE0), meowAt(t), 1, t * 1.1); }

  // ---------------------------------------------------------------- roll
  // Head over tail, tucked into a ball: one turn per loop, always forwards (played backwards it rolls the other way).
  const BALL = make({
    root: { pivotY: 22 }, pelvis: { y: 18, z: -10 }, chest: { y: 26, z: 0 }, head: { y: 21, z: 14, pitch: 32 * DEG },
    legFL: { x: 7, y: 3, z: 6, curl: 1 }, legFR: { x: -7, y: 3, z: 6, curl: 1 },
    legBL: { x: 9, y: 2, z: -2, curl: 1 }, legBR: { x: -9, y: 2, z: -2, curl: 1 },
    tail: { lift: -115 * DEG, curlUp: -120 * DEG, ground: 0 },    // held against the belly
  });
  function roll(t) {
    const p = clone(BALL), a = TAU * t;
    p.root.pitch = a;
    const under = Math.pow(0.5 + 0.5 * cos(a - 130 * DEG), 1.5);   // the head is passing underneath
    p.earL.pitch = p.earR.pitch = (10 + 85 * under) * DEG;       // so the ears lie flat along the back
    p.root.y = 2 * under; p.shadow.scale = 1 - 0.06 * under;
    return p;
  }

  // ---------------------------------------------------------------- table
  const clips = {
    idle:     { label: 'Idle',        duration: 4.0,  loop: true,  frames: 32, pose: idle },
    walk:     { label: 'Walk',        duration: 0.72, loop: true,  frames: 16, pose: walk, strideLength: WALK.stride },
    run:      { label: 'Run',         duration: 0.44, loop: true,  frames: 12, pose: run, strideLength: RUN.stride },
    sit:      { label: 'Sit',         duration: 4.0,  loop: true,  frames: 32, pose: sit },
    loading:  { label: 'Loading',     duration: 3.2,  loop: true,  frames: 32, pose: loading },
    lieDown:  { label: 'Lie down',    duration: 2.1,  loop: false, frames: 32, pose: lieDown, next: 'sleep' },
    sleep:    { label: 'Sleep',       duration: 3.6,  loop: true,  frames: 32, pose: sleep },
    wake:     { label: 'Wake up',     duration: 2.8,  loop: false, frames: 42, pose: wake, next: 'idle' },
    pawLeft:  { label: 'Left paw',    duration: 0.42, loop: false, frames: 16, pose: pawLeft, next: 'idle', hit: HIT, reach: { x: REACH.x, z: REACH.z } },
    pawRight: { label: 'Right paw',   duration: 0.42, loop: false, frames: 16, pose: pawRight, next: 'idle', hit: HIT, reach: { x: -REACH.x, z: REACH.z } },
    pawBoth:  { label: 'Both paws',   duration: 0.52, loop: false, frames: 20, pose: pawBoth, next: 'idle', hit: HIT, reach: { x: 0, z: REACH.z } },
    spinFall: { label: 'Spin and fall', duration: 3.6, loop: false, frames: 48, pose: spinFall, next: 'idle' },
    purr360:  { label: 'Purr and turn', duration: 2.6, loop: false, frames: 40, pose: purr360, next: 'idle' },
    stretch:  { label: 'Stretch',     duration: 2.8,  loop: true,  frames: 24, pose: stretch },
    meow:     { label: 'Meow',        duration: 1.1,  loop: false, frames: 28, pose: meow, next: 'idle' },
    roll:     { label: 'Roll',        duration: 0.64, loop: true,  frames: 24, pose: roll },
  };
  g.CatClips = { clips, scream, meowAt, MEOW, stretchAt, names: Object.keys(clips), strideLength: { walk: WALK.stride, run: RUN.stride } };
  if (typeof module !== 'undefined') module.exports = g.CatClips;
})(typeof globalThis !== 'undefined' ? globalThis : window);
