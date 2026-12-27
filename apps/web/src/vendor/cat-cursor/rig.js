
/* CatRig: a real 3D cat skeleton skinned with ellipsoids, drawn as a flat sticker in true isometric.
 *
 * How it works
 *   pose -> solve()  forward kinematics + two-bone IK give world-space joints
 *        -> build()  every joint carries ellipsoid "slices"; an ellipsoid stays exact under orthographic projection,
 *                    and the skin between two slices is the convex hull of their two projected ellipses
 *        -> skin()   all hulls melted into one distance field, so the outline is a single flowing curve without bumps
 *        -> draw()   floor shadow, sticker outline (same field, further out), black fill, decals lying on the skull,
 *                    then thin rim lines wherever a contour has another part of the cat BEHIND it
 *   The cat is one flat black, so nothing needs sorting. Decals and rim lines are depth-tested analytically.
 *
 * Axes: cat-local +Z forward, +X cat's LEFT, +Y up. Signs: root.roll/head.roll + lifts the cat's left side
 * (topples onto its RIGHT side); pitch + = nose down; yaw + turns towards the cat's left.
 */
(function (g) {
  'use strict';
  const VIEW = { elev: 22, head: 0.8, headPull: 0.85 }; // camera elevation in degrees; head size; how far the skull sits out from the chest
  const E = VIEW.elev * Math.PI / 180, SE = Math.sin(E), CE = Math.cos(E);
  const { sin, cos, sqrt, abs, min, max, PI, hypot, atan2 } = Math;
  const TAU = PI * 2;
  const COL = {
    ink: '#050505', sticker: '#F6F6F3', rim: '#414141', amber: '#EAB73C', grey: '#8d8d8d',
    shadow: '0,0,0',
  };
  // ---- proportions (units; standing cat about 100 tall with ears) ----
  const DIM = {
    skull: [26, 20, 21.5],
    thigh: 11.5, shin: 11, upper: 10.5, fore: 10.5,
    tailN: 12, tailLen: 52, tailR0: 4.5, tailR1: 1.7,
    outline: 3.1,
    eyeAz: 0.485, eyeEl: 0.12, eyeR: 5.6, eyeW: 1.5,
    spinEl: 0.99, spinR: 7.4, spokeL: 5.4, spokeW: 3.5,
  };
  // Coats: the same cat, painted differently. fur / rim (thin lines inside the figure) / eye / lid (closed eyes) / pupil (null = fur
  // shows through) / spin (spinner spokes, newest and oldest) / stripe (null = plain)
  const COATS = {
    black: { label: 'Black cat', fur: COL.ink, rim: COL.rim, eye: COL.amber, lid: COL.amber, pupil: null, spin: [[255, 255, 255], [62, 62, 62]], stripe: null, mouth: '#A32A38' },
    orange: { label: 'Orange striped cat', fur: '#EE8E35', rim: '#B4520F', eye: '#FFF3D6', lid: '#4A1F06', pupil: '#1D0D04', spin: [[255, 255, 255], [190, 92, 20]], stripe: '#C55F14', mouth: '#6B1420' },
  };
  let coatName = 'black', COAT = COATS.black;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const smooth = (v, a, b) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;
  const V = (x, y, z) => ({ x, y, z });
  const add = (a, b, k = 1) => V(a.x + b.x * k, a.y + b.y * k, a.z + b.z * k);
  const sub = (a, b) => V(a.x - b.x, a.y - b.y, a.z - b.z);
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const len = (a) => hypot(a.x, a.y, a.z);
  const nrm = (a, f) => { const l = len(a); return l > 1e-6 ? V(a.x / l, a.y / l, a.z / l) : (f || V(0, 0, 1)); };
  const lerpV = (a, b, t) => V(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.z, b.z, t));
  const cross = (a, b) => V(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
  const bez = (a, b, c, t) => { const u = 1 - t, p = u * u, q = 2 * u * t, r = t * t; return V(a.x * p + b.x * q + c.x * r, a.y * p + b.y * q + c.y * r, a.z * p + b.z * q + c.z * r); };
  const rot = (v, k, a) => { // rotate v about unit axis k
    const c = cos(a), s = sin(a), d = dot(v, k) * (1 - c), x = cross(k, v);
    return V(v.x * c + x.x * s + k.x * d, v.y * c + x.y * s + k.y * d, v.z * c + x.z * s + k.z * d);
  };
  const project = (p) => ({ x: p.x, y: p.z * SE - p.y * CE, depth: p.z * CE + p.y * SE });

  // ---------------------------------------------------------------- skeleton
  function rootFrame(r) {
    const sq = clamp(r.squash == null ? 1 : r.squash, 0.4, 2), kx = 1 / sqrt(sq), pv = r.pivotY || 0;
    const cy = cos(r.yaw), sy = sin(r.yaw), cp = cos(r.pitch), sp = sin(r.pitch), cr = cos(r.roll), sr = sin(r.roll);
    const turn = (x, y, z) => { // roll, pitch, yaw
      const x1 = x * cr - y * sr, y1 = x * sr + y * cr;
      const y2 = y1 * cp - z * sp, z2 = y1 * sp + z * cp;
      return V(x1 * cy + z2 * sy, y2, -x1 * sy + z2 * cy);
    };
    const f = {
      lift: 0, kx, sq,
      dir: (d) => turn(d.x, d.y, d.z),
      vec: (d) => turn(d.x * kx, d.y * sq, d.z * kx),
      pt: (p) => { const q = turn(p.x * kx, p.y * sq - pv, p.z * kx); return V(q.x + r.x, q.y + pv + r.y + f.lift, q.z + r.z); },
    };
    return f;
  }

  function ik(hip, target, l1, l2, pole) {
    let d = sub(target, hip), L = len(d);
    const reach = (l1 + l2) * 0.985;
    let paw = target;
    if (L > reach) { // cartoon stretch, then clamp
      const s = min(L / reach, 1.7); l1 *= s; l2 *= s;
      if (L > reach * 1.7) { paw = add(hip, d, reach * 1.7 / L); d = sub(paw, hip); L = reach * 1.7; }
    }
    const n = nrm(d, V(0, -1, 0)), Lc = max(L, abs(l1 - l2) + 0.5);
    let p = add(pole, n, -dot(pole, n));
    if (len(p) < 0.05) p = add(V(0, 1, 0), n, -n.y);
    p = nrm(p, V(0, 1, 0));
    const a = clamp((l1 * l1 - l2 * l2 + Lc * Lc) / (2 * Lc), -l1, l1);
    const h = sqrt(max(0, l1 * l1 - a * a));
    return { knee: add(add(hip, n, a), p, h), paw };
  }

  function solve(pose) {
    const P = pose, F = rootFrame(P.root);
    const pel = V(P.pelvis.x, P.pelvis.y, P.pelvis.z), che = V(P.chest.x, P.chest.y, P.chest.z);
    const sv = sub(che, pel), sd = nrm(sv), sl = len(sv);
    const up = smooth(sd.y, 0.05, 0.85);                              // 0 = level spine, 1 = upright (sitting)
    const head2 = nrm(V(sv.x, 0, max(sv.z, -6) + 9 + 6 * up));        // horizontal heading of the torso
    const lat = V(head2.z, 0, -head2.x);                              // towards the cat's left
    const place = (o, side, l, dn, fw, roll) => {
      const c = cos(roll), s = sin(roll), a = side * l, b = -dn;
      const x = a * c - b * s, y = a * s + b * c;
      return add(add(V(o.x, o.y + y, o.z), lat, x), head2, fw);
    };
    // arched spine
    let back = V(-head2.x * up, 1 - up, -head2.z * up);
    back = nrm(add(back, sd, -dot(back, sd)), V(0, 1, 0));
    const arch = clamp(1.5 + (28 - sl) * 0.35, -2, 7);
    const mid = add(lerpV(pel, che, 0.5), back, arch);
    // keep the torso out of the floor whatever the root does
    const sink = 8 - min(F.pt(pel).y - P.root.y, F.pt(che).y - P.root.y);
    F.lift = max(0, sink);

    // head frame (unit axes in world space)
    const H = P.head, cy = cos(H.yaw), sy = sin(H.yaw), cp = cos(H.pitch), sp = sin(H.pitch), cr = cos(H.roll), sr = sin(H.roll);
    const hturn = (x, y, z) => {
      const x1 = x * cr - y * sr, y1 = x * sr + y * cr, y2 = y1 * cp - z * sp, z2 = y1 * sp + z * cp;
      return V(x1 * cy + z2 * sy, y2, -x1 * sy + z2 * cy);
    };
    const hs = VIEW.head, HX = F.vec(hturn(hs, 0, 0)), HY = F.vec(hturn(0, hs, 0)), HZ = F.vec(hturn(0, 0, hs));
    const headC = F.pt(lerpV(che, V(H.x, H.y, H.z), VIEW.headPull)), S = DIM.skull;
    const hDrop = hypot(HX.y * S[0], HY.y * S[1], HZ.y * S[2]);
    headC.y += max(0, hDrop - (headC.y - P.root.y));                  // the skull rests on the floor, never in it
    const hp = (x, y, z) => V(headC.x + HX.x * x + HY.x * y + HZ.x * z, headC.y + HX.y * x + HY.y * y + HZ.y * z, headC.z + HX.z * x + HY.z * y + HZ.z * z);

    // legs
    const legs = {};
    const leg = (name, side, front, T) => {
      const hip = front ? place(che, side, 8.6, 5 + 1 * up, 1 + 9.5 * up, P.chest.roll || 0)
        : place(pel, side, 9.2 + 2 * up, 5 - 4 * up, 2.5 * up, P.pelvis.roll || 0);
      const lift = smooth(T.y, 4, 16), curl = clamp(T.curl || 0, 0, 1);
      const flat = nrm(add(V(0.1 * side, 0, 1), head2, 0.6));
      const ank0 = V(T.x, T.y + 4.6, T.z);
      // bend direction follows the limb round (limb x lateral axis): knees forward/up, elbows back/down, and no flip
      // when the paw passes behind or above the joint; the extra term covers a limb pointing sideways (elbow hangs down)
      const nd = nrm(sub(ank0, hip), V(0, -1, 0)), hinge = cross(nd, lat), g = front ? -1 : 1;
      const pole = add(add(V(hinge.x * g, hinge.y * g, hinge.z * g), front ? V(0, 1, 0) : head2, 0.7 * g * dot(nd, lat) ** 2), lat, 0.28 * side);
      const r = front ? ik(hip, ank0, DIM.upper, DIM.fore, pole) : ik(hip, ank0, DIM.thigh, DIM.shin, pole);
      const fd = nrm(add(nrm(sub(r.paw, r.knee), V(0, -1, 0)), head2, front ? 0.9 : 0)); // a raised front paw reaches forward
      let dir = nrm(lerpV(flat, fd, lift * 0.85), flat);
      dir = nrm(lerpV(dir, V(0, -1, -0.25), curl * 0.8), flat);
      const c = add(r.paw, dir, 1.8); c.y -= 0.2;
      legs[name] = { hip: F.pt(hip), knee: F.pt(r.knee), paw: F.pt(r.paw), foot: F.pt(c), toe: F.pt(add(c, dir, 6.5)), dir, _side: side, _front: front, floor: F.pt(V(T.x, T.y, T.z)) };
    };
    leg('legFL', 1, true, P.legFL); leg('legFR', -1, true, P.legFR);
    leg('legBL', 1, false, P.legBL); leg('legBR', -1, false, P.legBR);

    // tail: a chain carrying its own frame, so sideways bends still work when it points straight up
    const T = P.tail, n = DIM.tailN, seg = DIM.tailLen / n;
    let d = V(-head2.x * cos(T.lift), sin(T.lift), -head2.z * cos(T.lift));
    let u = V(head2.x * sin(T.lift), cos(T.lift), head2.z * sin(T.lift));
    d = rot(d, V(0, 1, 0), -T.side); u = rot(u, V(0, 1, 0), -T.side);
    let p = add(add(add(pel, sd, -9 - 1 * up), head2, -3 - 7 * up), back, 3 * (1 - up));
    d = F.dir(d); u = F.dir(u);
    const tail = [F.pt(p)], flr = P.root.y, gnd = clamp(T.ground == null ? 1 : T.ground, 0, 1);
    const tr = (i) => mix(DIM.tailR0, DIM.tailR1, Math.pow(i / n, 0.9));
    if (gnd) tail[0].y = max(tail[0].y, mix(tail[0].y, flr + tr(0), gnd));
    let wPrev = 0, ph = F.dir(V(-head2.x, 0, -head2.z)); { const f = F.dir(rot(V(-head2.x, 0, -head2.z), V(0, 1, 0), -T.side)), l = hypot(f.x, f.z); ph = l > 0.05 ? { x: f.x / l, z: f.z / l } : { x: 0, z: 1 }; }
    for (let i = 1; i <= n; i++) {
      const s = cross(u, d); // points to the cat's left when the tail trails straight back
      const k = i / n, w = (T.wave || 0) * sin((T.phase || 0) - 3.6 * k) * (0.15 + 0.85 * k);
      const bs = (T.curlSide || 0) / n + (w - wPrev), bu = (T.curlUp || 0) / n; wPrev = w;
      const d1 = nrm(add(add(d, s, -Math.tan(clamp(bs, -1.2, 1.2))), u, 0));
      const d2 = add(V(d1.x * cos(bu), d1.y * cos(bu), d1.z * cos(bu)), u, sin(bu));
      u = nrm(add(u, d1, -sin(bu) / max(0.2, cos(bu)))); d = nrm(d2);
      u = nrm(add(u, d, -dot(u, d)));
      const a = tail[i - 1]; let q = add(a, d, seg);
      const fy = flr + tr(i);
      if (gnd && q.y < fy) {
        const q0 = q, u0 = u;
        const push = min(1, (fy - q.y) / seg), ny = mix(q.y, fy, gnd), dy = clamp(ny - a.y, -seg, seg);
        const want = sqrt(max(0.05, seg * seg - dy * dy));
        // keep trailing the way it already goes, so a tail pressed straight down never flips over
        const k = max(0, 0.45 - (d.x * ph.x + d.z * ph.z)); let hx = d.x + ph.x * k, hz = d.z + ph.z * k; const hl = hypot(hx, hz); hx /= hl; hz /= hl;
        q = V(a.x + hx * want, ny, a.z + hz * want);
        d = nrm(sub(q, a)); u = add(u, V(0, 1, 0), 3 * push * gnd); u = nrm(add(u, d, -dot(u, d)), V(0, 1, 0)); // carry on along the floor, no folding back
        if (gnd < 1) { q = lerpV(q0, q, gnd); d = nrm(sub(q, a)); u = lerpV(u0, u, gnd); u = nrm(add(u, d, -dot(u, d)), u0); } // half on the floor: half as firm
      }
      { const l = hypot(d.x, d.z); const x = ph.x * (1 - l) + d.x, z = ph.z * (1 - l) + d.z, m = hypot(x, z) || 1; ph = { x: x / m, z: z / m }; }
      tail.push(q);
    }

    const W = { pelvis: F.pt(pel), chest: F.pt(che), spine: F.pt(lerpV(lerpV(pel, che, 0.5), mid, 0.5)) };
    const nl = add(che, sd, 6);
    const neckL = V(nl.x, nl.y, nl.z), neckW = lerpV(F.pt(neckL), headC, 0.45);
    // ears: joints
    const ear = (side, e) => {
      const pt = earPoint(side, e, 0), bp = earPoint(side, e, EAR.H);
      return { base: hp(bp.x, bp.y, bp.z), tip: hp(pt.x, pt.y, pt.z) };
    };
    const sk = {
      root: V(P.root.x, P.root.y, P.root.z),
      pelvis: W.pelvis, spine: W.spine, chest: W.chest, neck: neckW, head: headC,
      earL: ear(1, P.earL), earR: ear(-1, P.earR),
      legFL: legs.legFL, legFR: legs.legFR, legBL: legs.legBL, legBR: legs.legBR,
      tail, headAxes: { x: HX, y: HY, z: HZ },
    };
    sk.tail.forEach((q, i) => { sk['tail' + i] = q; });
    Object.defineProperty(sk, '_', { value: { F, mid: F.pt(mid), neckCtl: F.pt(neckL), back: F.dir(back), up, sl, tr, hp }, enumerable: false });
    return sk;
  }

  // Ear as a leaf in skull space. d = distance below the tip along the ear (0 tip .. 25 root; from there a hull tangent to the skull
  // carries it into the head, so there is never a notch at the join).
  const EAR = { tipX: 15.5, tipY: 41, tipZ: -2.5, H: 25 };
  const leaf = (d, a, p) => a * Math.pow(1 - Math.pow(1 - min(d / 34, 1), p), 0.86);
  const earShape = (d) => ({ o: 1.0 + leaf(d, 10.4, 1.9), i: 1.0 + leaf(d, 12.5, 1.6), th: 1.0 + leaf(d, 9.5, 1.5) });
  function earPoint(side, e, d) {
    const s = earShape(d), w = smooth(-d, -34, -10);
    let x = EAR.tipX + (s.o - s.i) / 2, y = EAR.tipY - d, z = EAR.tipZ + 0.06 * d;
    const px = 15, py = 13, pz = -2, a = -(e.pitch || 0) * w, b = -(e.splay || 0) * w;
    let dx = x - px, dy = y - py, dz = z - pz, t;
    t = dy * cos(a) - dz * sin(a); dz = dy * sin(a) + dz * cos(a); dy = t;
    t = dx * cos(b) - dy * sin(b); dy = dx * sin(b) + dy * cos(b); dx = t;
    return { x: side * (px + dx), y: py + dy, z: pz + dz, hw: (s.o + s.i) / 2, th: s.th, a, b: side * b };
  }

  // ---------------------------------------------------------------- volumes
  const MAX = 150, F64 = Float64Array;
  const cu = new F64(MAX), cv = new F64(MAX), cw = new F64(MAX), wy = new F64(MAX), R2 = new F64(MAX), rad = new F64(MAX);
  const quu = new F64(MAX), quv = new F64(MAX), qvv = new F64(MAX), quw = new F64(MAX), qvw = new F64(MAX);
  const ia = new F64(MAX), ib = new F64(MAX), ic = new F64(MAX), gu = new F64(MAX), gv = new F64(MAX), sg = new F64(MAX);
  // same ellipsoid flattened to the floor along the light (for the shadow)
  const fx = new F64(MAX), fz = new F64(MAX), fxx = new F64(MAX), fxz = new F64(MAX), fzz = new F64(MAX);
  const fmn = new F64(MAX); // smallest half-width of that floor ellipse
  const part = new Uint8Array(MAX);
  const NDIR = 48, CS = new F64(NDIR), SN = new F64(NDIR);
  for (let i = 0; i < NDIR; i++) { CS[i] = cos(i / NDIR * TAU); SN[i] = sin(i / NDIR * TAU); }
  const HU = new F64(MAX * NDIR), HV = new F64(MAX * NDIR), HH = new F64(MAX * NDIR), HX_ = new F64(MAX * NDIR);
  const LX = 0.34, LZ = 0.13, LH = 34; // shadow offset per unit of height (light from the upper left), easing off with height
  // so that the shadow stays a compact pool under the cat instead of a long cast copy
  let N = 0, chains = [];
  const BODY = 0, TAIL = 5, SKULL = 6, EARL = 7, EARR = 8;

  // add ellipsoid: centre c, covariance A*A^T given as 6 numbers, floor f
  function slice(pt, c, xx, xy, xz, yy, yz, zz, floor) {
    const i = N++;
    if (floor != null) { // soft body: flattens against the floor and spreads a little
      const ry = sqrt(yy), h = c.y - floor;
      if (h < ry) {
        const f = max(0.3, h / ry), s = Math.pow(f, -0.22);
        xy *= f * s; yz *= f * s; yy *= f * f; xx *= s * s; xz *= s * s; zz *= s * s;
      }
    }
    part[i] = pt; wy[i] = c.y;
    cu[i] = c.x; cv[i] = c.z * SE - c.y * CE; cw[i] = c.z * CE + c.y * SE;
    const a = xx, b = xz * SE - xy * CE, d = zz * SE * SE - 2 * yz * SE * CE + yy * CE * CE;
    const e = xz * CE + xy * SE, f = zz * SE * CE + yz * (SE * SE - CE * CE) - yy * SE * CE;
    const w = zz * CE * CE + 2 * yz * SE * CE + yy * SE * SE;
    quu[i] = a; quv[i] = b; qvv[i] = d; quw[i] = e; qvw[i] = f;
    const det = max(a * d - b * b, 1e-6);
    ia[i] = d / det; ib[i] = -b / det; ic[i] = a / det;
    gu[i] = ia[i] * e + ib[i] * f; gv[i] = ib[i] * e + ic[i] * f;
    sg[i] = max(0, w - (gu[i] * e + gv[i] * f));
    R2[i] = max(a, d) * 1.001 + 1e-3; R2[i] = a + d; rad[i] = sqrt((a + d) / 2);
    const hq = Math.exp(-max(0, c.y) / LH), kx = LX * hq, kz = LZ * hq, hs = LH * (1 - hq);
    fx[i] = c.x + LX * hs; fz[i] = c.z + LZ * hs;
    fxx[i] = xx + 2 * kx * xy + kx * kx * yy; fxz[i] = xz + kx * yz + kz * xy + kx * kz * yy; fzz[i] = zz + 2 * kz * yz + kz * kz * yy;
    { const p = (fxx[i] + fzz[i]) / 2, q = hypot((fxx[i] - fzz[i]) / 2, fxz[i]); fmn[i] = sqrt(max(0, pt >= EARL ? p + q : p - q)); }
    return i;
  }

  function build(sk, pose, hi) {
    N = 0; chains = [];
    const K = sk._, F = K.F, up = K.up, floor = pose.root.y;
    // covariance of a unit ball under the root transform (squash + rotation)
    const X = F.vec(V(1, 0, 0)), Y = F.vec(V(0, 1, 0)), Z = F.vec(V(0, 0, 1));
    const c = [X, Y, Z], cov = (a, b) => c[0][a] * c[0][b] + c[1][a] * c[1][b] + c[2][a] * c[2][b];
    const U = [cov('x', 'x'), cov('x', 'y'), cov('x', 'z'), cov('y', 'y'), cov('y', 'z'), cov('z', 'z')];
    const ball = (pt, p, r, fl) => { const q = r * r; return slice(pt, p, U[0] * q, U[1] * q, U[2] * q, U[3] * q, U[4] * q, U[5] * q, fl); };
    const chain = (pt, from, rim) => chains.push({ part: pt, a: from, b: N - 1, rim });

    // torso + neck, one continuous loft
    let s0 = N;
    const fat = clamp(Math.pow(28 / max(K.sl, 8), 0.25), 0.93, 1.13);
    const rp = mix(14.8, 19, up) * fat, rm = mix(14.4, 19, up) * fat, rc = mix(14.6, 16.4, up) * fat, rn = mix(10.6, 12.6, up);
    const nb = hi ? 10 : 5, nn = hi ? 8 : 3;
    for (let i = 0; i <= nb; i++) {
      const t = i / nb, r = (1 - t) * (1 - t) * rp + 2 * t * (1 - t) * rm + t * t * rc;
      ball(BODY, bez(sk.pelvis, K.mid, sk.chest, t), r, floor);
    }
    for (let i = 1; i <= nn; i++) {
      const t = i / nn;
      ball(BODY, bez(sk.chest, K.neckCtl, sk.head, t), mix(rc, rn, sqrt(t)), floor);
    }
    chain(BODY, s0, 0); K.chestAt = s0 + nb;

    // legs
    ['legFL', 'legFR', 'legBL', 'legBR'].forEach((nm, li) => {
      const L = sk[nm], top = lerpV(L.hip, L._front ? sk.chest : sk.pelvis, 0.22); s0 = N;
      const ctl = V(L.knee.x * 1.7 - (L.hip.x + L.paw.x) * 0.35, L.knee.y * 1.7 - (L.hip.y + L.paw.y) * 0.35, L.knee.z * 1.7 - (L.hip.z + L.paw.z) * 0.35);
      const r0 = L._front ? 7.4 : mix(8.6, 12, up), r1 = L._front ? 6.4 : mix(7.2, 9.5, up), r2 = 5.1, m = hi ? 8 : 4;
      for (let i = 0; i <= m; i++) {
        const t = i / m;
        ball(1 + li, bez(top, ctl, L.paw, t), (1 - t) * (1 - t) * r0 + 2 * t * (1 - t) * r1 + t * t * r2, floor);
      }
      // foot
      const d = F.vec(L.dir), a = 4.5 * 4.5, b = 7.0 * 7.0 - a, sd = nrm(cross(V(0, 1, 0), L.dir), V(1, 0, 0)), e = F.vec(sd), q = 5.2 * 5.2 - a;
      slice(1 + li, L.foot, U[0] * a + d.x * d.x * b + e.x * e.x * q, U[1] * a + d.x * d.y * b + e.x * e.y * q, U[2] * a + d.x * d.z * b + e.x * e.z * q,
        U[3] * a + d.y * d.y * b + e.y * e.y * q, U[4] * a + d.y * d.z * b + e.y * e.z * q, U[5] * a + d.z * d.z * b + e.z * e.z * q, floor);
      chain(1 + li, s0, 1);
    });

    // tail
    s0 = N;
    const tn = DIM.tailN;
    for (let i = 0; i <= tn; i++) {
      ball(TAIL, sk.tail[i], K.tr(i));
      if (hi && i < tn) { // Catmull-Rom midpoint keeps big drawings smooth
        const a = sk.tail[max(0, i - 1)], b = sk.tail[i], d = sk.tail[i + 1], e = sk.tail[min(tn, i + 2)];
        ball(TAIL, V((9 * (b.x + d.x) - a.x - e.x) / 16, (9 * (b.y + d.y) - a.y - e.y) / 16, (9 * (b.z + d.z) - a.z - e.z) / 16), K.tr(i + 0.5));
      }
    }
    chain(TAIL, s0, 1);

    // skull
    const A = sk.headAxes, S = DIM.skull, a0 = A.x, a1 = A.y, a2 = A.z;
    const ell = (pt, p, ax, ay, az, rx, ry, rz) => {
      const x = rx * rx, y = ry * ry, z = rz * rz;
      return slice(pt, p, ax.x * ax.x * x + ay.x * ay.x * y + az.x * az.x * z, ax.x * ax.y * x + ay.x * ay.y * y + az.x * az.y * z, ax.x * ax.z * x + ay.x * ay.z * y + az.x * az.z * z,
        ax.y * ax.y * x + ay.y * ay.y * y + az.y * az.y * z, ax.y * ax.z * x + ay.y * ay.z * y + az.y * az.z * z, ax.z * ax.z * x + ay.z * ay.z * y + az.z * az.z * z);
    };
    s0 = N; ell(SKULL, sk.head, a0, a1, a2, S[0], S[1], S[2]); chain(SKULL, s0, 2);

    // ears
    const nE = hi ? 12 : 6;
    [[EARL, 1, pose.earL], [EARR, -1, pose.earR]].forEach(([pt, side, e]) => {
      s0 = N;
      for (let i = 0; i < nE; i++) {
        const t = i / (nE - 1), d = EAR.H * (0.4 * t + 0.6 * t * t), q = earPoint(side, e, d);
        const ca = cos(q.a), sa = sin(q.a), cb = cos(q.b), sb = sin(q.b);
        const m = (x, y, z) => { // ear-local axis -> world
          const y1 = y * ca - z * sa, z1 = y * sa + z * ca, x2 = x * cb - y1 * sb, y2 = x * sb + y1 * cb;
          return V(a0.x * x2 + a1.x * y2 + a2.x * z1, a0.y * x2 + a1.y * y2 + a2.y * z1, a0.z * x2 + a1.z * y2 + a2.z * z1);
        };
        ell(pt, K.hp(q.x, q.y, q.z), m(1, 0, 0), m(0, 1, 0), m(0, 0, 1), q.hw, 1.0 + 0.03 * d, q.th);
      }
      chain(pt, s0, 3);
      s0 = N - 1; ell(SKULL, sk.head, a0, a1, a2, S[0] * 0.995, S[1] * 0.995, S[2] * 0.995); chain(pt, s0, 0);
    });
  }

  // support points of every projected ellipse in NDIR/step directions
  function supports(step) {
    for (let i = 0; i < N; i++) {
      const a = quu[i], b = quv[i], d = qvv[i], x = cu[i], y = cv[i], o = i * NDIR;
      for (let j = 0; j < NDIR; j += step) {
        const c = CS[j], s = SN[j], pu = a * c + b * s, pv = b * c + d * s, h = sqrt(pu * c + pv * s);
        HU[o + j] = x + pu / h; HV[o + j] = y + pv / h; HH[o + j] = x * c + y * s + h;
      }
    }
  }
  // front surface depth of other parts at a screen point; skip = bitmask of ignored parts
  function depthAt(u, v, skip) {
    let best = -1e9;
    for (let i = 0; i < N; i++) {
      if (skip >> part[i] & 1) continue;
      const x = u - cu[i], y = v - cv[i];
      if (x * x + y * y > R2[i]) continue;
      const m = 1 - (x * x * ia[i] + 2 * x * y * ib[i] + y * y * ic[i]);
      if (m <= 0) continue;
      const w = cw[i] + gu[i] * x + gv[i] * y + sqrt(m * sg[i]);
      if (w > best) best = w;
    }
    return best;
  }

  // ---------------------------------------------------------------- floor shadow
  function drawShadow(ctx, pose, hi) {
    const al = clamp(pose.shadow.alpha, 0, 1) * 0.16; if (al <= 0.002) return;
    const sc = pose.shadow.scale == null ? 1 : pose.shadow.scale;
    const L = hi ? 11 : 8, ox = pose.root.x, oz = pose.root.z, ST = 4;
    ctx.save(); ctx.transform(1, 0, 0, SE, 0, 0);
    // supports on the floor plane
    for (let i = 0; i < N; i++) {
      const o = i * NDIR, x = ox + (fx[i] - ox) * sc, y = oz + (fz[i] - oz) * sc, a = fxx[i] * sc * sc, b = fxz[i] * sc * sc, d = fzz[i] * sc * sc;
      for (let j = 0; j < NDIR; j += ST) {
        const c = CS[j], s = SN[j], pu = a * c + b * s, pv = b * c + d * s, h = sqrt(pu * c + pv * s);
        HU[o + j] = x + pu / h; HV[o + j] = y + pv / h; HH[o + j] = x * c + y * s + h; HX_[o + j] = h * 0.95;
      }
    }
    ctx.fillStyle = 'rgba(' + COL.shadow + ',' + (1 - Math.pow(1 - al, 1 / L)).toFixed(5) + ')';
    for (let l = 0; l < L; l++) {
      const g0 = mix(-4.5, 4.5, l / (L - 1));
      ctx.beginPath();
      for (const ch of chains) {
        const jump = ch.part >= EARL && ch.b > ch.a ? ch.b - ch.a : ch.a === ch.b ? 1 : ch.part === TAIL ? 2 : 1, e = max(ch.b, ch.a + 1);
        for (let k = ch.a; k < e; k += jump) {
          const k2 = min(k + jump, ch.b), o1 = k * NDIR, o2 = k2 * NDIR;
          const g1 = g0 * (0.55 + max(0, wy[k] ) / 38), g2 = g0 * (0.55 + max(0, wy[k2] ) / 38);
          if (g1 < -fmn[k] && g2 < -fmn[k2]) continue; // eroded away: thin or high parts only cast the soft outer layers
          for (let j = 0; j < NDIR; j += ST) {
            const c = CS[j], s = SN[j];
            const h1 = HH[o1 + j], h2 = HH[o2 + j], q1 = max(g1, -HX_[o1 + j]), q2 = max(g2, -HX_[o2 + j]);
            const f = h1 + q1 >= h2 + q2, o = (f ? o1 : o2) + j, q = f ? q1 : q2;
            if (j) ctx.lineTo(HU[o] + c * q, HV[o] + s * q); else ctx.moveTo(HU[o] + c * q, HV[o] + s * q);
          }
          ctx.closePath();
        }
      }
      ctx.fill();
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- one flowing outline
  // The skin is not drawn shape by shape: that leaves a notch wherever two shapes meet. Instead every part gives a distance
  // field on a grid, the fields are melted together, and the outline is traced around the result as one smooth curve.
  const PAD = 7, FAR = 30;
  let gw = 0, gh = 0, gx = 0, gy = 0, gs = 1, cap = 0, field = [], sum = null, sharp = null, tmp = null, link = null;
  function grid(px) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < N; i++) { const a = sqrt(quu[i]), b = sqrt(qvv[i]); x0 = min(x0, cu[i] - a); x1 = max(x1, cu[i] + a); y0 = min(y0, cv[i] - b); y1 = max(y1, cv[i] + b); }
    gs = px > 3 ? 0.55 : clamp(3.2 / px, 1, 1.25);
    gx = Math.floor((x0 - PAD) / gs) * gs; gy = Math.floor((y0 - PAD) / gs) * gs;  // locked to the cat, so nothing crawls while it stands
    gw = Math.ceil((x1 + PAD - gx) / gs) + 1; gh = Math.ceil((y1 + PAD - gy) / gs) + 1;
    const n = gw * gh;
    if (n > cap) { cap = Math.ceil(n * 1.3); field = Array.from({ length: 9 }, () => new Float32Array(cap)); sum = new Float32Array(cap); sharp = new Float32Array(cap); tmp = new Float32Array(cap); link = new Int32Array(cap * 2); }
  }
  // distance to the hull of slices a and b, melted into f: k = 0 plain union, else width of the melt
  function melt(f, a, b, step, k, inset = 0) { // inset shrinks the hull, to let it fade in and out
    const o1 = a * NDIR, o2 = b * NDIR, H = HX_, c8 = NDIR / 8;
    for (let j = 0; j < NDIR; j += step) H[j] = max(HH[o1 + j], HH[o2 + j]) - inset;
    const x0 = max(0, Math.floor((-H[NDIR / 2] - PAD - gx) / gs)), x1 = min(gw - 1, Math.ceil((H[0] + PAD - gx) / gs));
    const y0 = max(0, Math.floor((-H[NDIR * 3 / 4] - PAD - gy) / gs)), y1 = min(gh - 1, Math.ceil((H[NDIR / 4] + PAD - gy) / gs));
    const h0 = H[0], h1 = H[c8], h2 = H[2 * c8], h3 = H[3 * c8], h4 = H[4 * c8], h5 = H[5 * c8], h6 = H[6 * c8], h7 = H[7 * c8];
    // quick bounds: a circle around the hull, and a circle well inside either end
    const mx = (cu[a] + cu[b]) / 2, my = (cv[a] + cv[b]) / 2, far = max(sqrt(max(quu[a], qvv[a]) * 1.0 + abs(quv[a])), sqrt(max(quu[b], qvv[b]) + abs(quv[b]))) + hypot(cu[a] - cu[b], cv[a] - cv[b]) / 2 - inset;
    for (let y = y0; y <= y1; y++) {
      const v = gy + y * gs, vv = (v - my) * (v - my);
      for (let x = x0; x <= x1; x++) {
        const u = gx + x * gs, q = y * gw + x, old = f[q];
        if (old < -7) continue;                      // deep inside already: only the surface matters
        const lim = far + (old + k < PAD ? old + k : PAD); if (lim < 0 || (u - mx) * (u - mx) + vv > lim * lim) continue;
        // the eight main directions, then climb to the nearest edge
        const p = (u + v) * Math.SQRT1_2, m = (v - u) * Math.SQRT1_2;
        let best = u - h0, at = 0, d = p - h1; if (d > best) { best = d; at = c8; }
        d = v - h2; if (d > best) { best = d; at = 2 * c8; } d = m - h3; if (d > best) { best = d; at = 3 * c8; }
        d = -u - h4; if (d > best) { best = d; at = 4 * c8; } d = -p - h5; if (d > best) { best = d; at = 5 * c8; }
        d = -v - h6; if (d > best) { best = d; at = 6 * c8; } d = -m - h7; if (d > best) { best = d; at = 7 * c8; }
        if (best > old + k || best > PAD) continue;
        let j = at + step; if (j === NDIR) j = 0;
        let r = u * CS[j] + v * SN[j] - H[j], l;
        j = at ? at - step : NDIR - step; l = u * CS[j] + v * SN[j] - H[j];
        if (r > best) do { l = best; best = r; at = at + step === NDIR ? 0 : at + step; j = at + step === NDIR ? 0 : at + step; r = u * CS[j] + v * SN[j] - H[j]; } while (r > best);
        else while (l > best) { r = best; best = l; at = at ? at - step : NDIR - step; j = at ? at - step : NDIR - step; l = u * CS[j] + v * SN[j] - H[j]; }
        const bend = 2 * best - l - r; if (bend > 1e-6) best += (r - l) * (r - l) / (8 * bend); // between two sampled directions
        if (k) { const h = max(k - abs(best - old), 0) / k; f[q] = min(best, old) - h * h * k / 4; } else if (best < old) f[q] = best;
      }
    }
  }
  function soften(f, times, box) { // rounds off what is smaller than a joint; straight and gently curved edges stay where they are
    for (; times > 0; times--) {
      const [x0, y0, x1, y1] = box || [0, 0, gw - 1, gh - 1];
      for (let y = y0; y <= y1; y++) { const o = y * gw + x0, e = y * gw + x1; tmp[o] = f[o]; tmp[e] = f[e]; for (let q = o + 1; q < e; q++) tmp[q] = (f[q - 1] + 2 * f[q] + f[q + 1]) * 0.25; }
      for (let y = y0 + 1; y < y1; y++) for (let q = y * gw + x0, e = y * gw + x1; q <= e; q++) f[q] = (tmp[q - gw] + 2 * tmp[q] + tmp[q + gw]) * 0.25;
    }
  }
  function trace(f, iso, passes, box) { // closed curves around f < iso, as flat [x, y, x, y, ...]
    const n = gw * gh, out = [];
    link.fill(-1, 0, n * 2);
    const [x0, y0, x1, y1] = box || [0, 0, gw - 1, gh - 1];
    for (let y = y0; y < y1; y++) for (let q = y * gw + x0, e = y * gw + x1; q < e; q++) {
      const m = (f[q] < iso ? 1 : 0) | (f[q + 1] < iso ? 2 : 0) | (f[q + gw + 1] < iso ? 4 : 0) | (f[q + gw] < iso ? 8 : 0); if (m === 0 || m === 15) continue;
      const T = q * 2, R = (q + 1) * 2 + 1, B = (q + gw) * 2, L = q * 2 + 1; // even = edge to the right, odd = edge downwards
      switch (m) {
        case 1: link[L] = T; break; case 2: link[T] = R; break; case 3: link[L] = R; break; case 4: link[R] = B; break;
        case 6: link[T] = B; break; case 7: link[L] = B; break; case 8: link[B] = L; break; case 9: link[B] = T; break;
        case 11: link[B] = R; break; case 12: link[R] = L; break; case 13: link[R] = T; break; case 14: link[T] = L; break;
        case 5: link[L] = T; link[R] = B; break; case 10: link[T] = R; link[B] = L; break;
      }
    }
    for (let s = y0 * gw * 2, z = min(n, (y1 + 1) * gw) * 2; s < z; s++) {
      if (link[s] < 0) continue;
      let p = [];
      for (let e = s; e >= 0 && link[e] >= 0;) {
        const q = e >> 1, dn = e & 1, a = f[q], b = f[dn ? q + gw : q + 1], t = clamp((iso - a) / (b - a), 0, 1), x = q % gw, y = (q - x) / gw;
        p.push(gx + (x + (dn ? 0 : t)) * gs, gy + (y + (dn ? t : 0)) * gs);
        const nx = link[e]; link[e] = -1; e = nx;
      }
      if (p.length < 12) continue;
      for (let k = 0; k < passes; k++) {
        const m = p.length, r = new Array(m);
        for (let i = 0; i < m; i++) r[i] = (p[(i - 2 + m) % m] + 2 * p[i] + p[(i + 2) % m]) / 4;
        p = r;
      }
      out.push(p);
    }
    return out;
  }
  function curves(ctx, loops) {
    ctx.beginPath();
    for (const p of loops) {
      const m = p.length;
      ctx.moveTo((p[m - 2] + p[0]) / 2, (p[m - 1] + p[1]) / 2);
      for (let i = 0; i < m; i += 2) { const k = (i + 2) % m; ctx.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[k]) / 2, (p[i + 1] + p[k + 1]) / 2); }
      ctx.closePath();
    }
  }
  const boxOf = (p) => { // grid cells around one part
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < N; i++) if (part[i] === p || p >= EARL && part[i] === SKULL) { const r = rad[i] * 1.5 + 4; x0 = min(x0, cu[i] - r); x1 = max(x1, cu[i] + r); y0 = min(y0, cv[i] - r); y1 = max(y1, cv[i] + r); }
    return [max(0, Math.floor((x0 - gx) / gs)), max(0, Math.floor((y0 - gy) / gs)), min(gw - 1, Math.ceil((x1 - gx) / gs)), min(gh - 1, Math.ceil((y1 - gy) / gs))];
  };
  function skin(px, step, sk, pose) {
    grid(px);
    const n = gw * gh, used = [];
    for (const ch of chains) {
      const f = field[ch.part];
      if (!used[ch.part]) { used[ch.part] = true; f.fill(FAR, 0, n); }
      const e = max(ch.b, ch.a + 1), leg = ch.rim === 1 && ch.part !== TAIL;
      for (let k = ch.a; k < e; k++) melt(f, k, min(k + 1, ch.b), step, leg && k === e - 1 ? 2.5 : 0);
    }
    // sitting or lying: the paws share one smooth base line instead of making a row of little bumps
    const floor = pose.root.y, up = sk._.up, rest = (1 - smooth(sk.pelvis.y - floor, 17, 24)) * (1 - smooth(abs(pose.root.roll), 0.2, 0.6));
    if (rest > 0.02) {
      const feet = chains.filter((c) => c.rim === 1 && c.part !== TAIL).map((c) => ({ i: c.b, up: max(0, wy[c.b] - floor - 5) }));
      for (let a = 0; a < 4; a++) {
        for (let b = a + 1; b < 4; b++) melt(field[BODY], feet[a].i, feet[b].i, step, 0, 14 * (1 - rest) + 1.2 * max(feet[a].up, feet[b].up));
        if (a < 2 && up > 0.05) melt(field[BODY], sk._.chestAt, feet[a].i, step, 0, 14 * (1 - rest * up) + 1.2 * feet[a].up);
      }
    }
    const kl = 0.5 + 4.5 * (1 - rest);               // the shared base already carries the paws: nothing left to melt there
    const body = field[BODY], smin = (a, b, k) => { const h = k - abs(a - b); return (a < b ? a : b) - (h > 0 ? h * h / k / 4 : 0); };
    const times = (sigma) => Math.round(2 * sigma * sigma / (gs * gs));
    for (let p = 1; p <= 4; p++) if (used[p]) soften(field[p], times(1.1), boxOf(p));
    const skull = field[SKULL], eL = field[EARL], eR = field[EARR], tail = field[TAIL];
    for (let q = 0; q < n; q++) {
      const b = body[q]; let c = smin(b, skull[q], 4);
      for (let p = 1; p <= 4; p++) { const t = smin(b, field[p][q], kl); if (t < c) c = t; }
      sum[q] = min(c, smin(skull[q], min(eL[q], eR[q]), 2));
    }
    // round off every remaining corner, except the tips of the ears
    sharp.set(sum.subarray(0, n)); soften(sum, times(1.7));
    const tl = project(sk.earL.tip), tr = project(sk.earR.tip);
    for (let y = 0, q = 0; y < gh; y++) for (let x = 0; x < gw; x++, q++) {
      const u = gx + x * gs, v = gy + y * gs, a = (u - tl.x) * (u - tl.x) + (v - tl.y) * (v - tl.y), b = (u - tr.x) * (u - tr.x) + (v - tr.y) * (v - tr.y), d = a < b ? a : b;
      if (d < 144) sum[q] = mix(sharp[q], sum[q], smooth(sqrt(d), 4, 12));
      sum[q] = smin(sum[q], tail[q], 5);
    }
    soften(sum, 1);
  }

  // Rim lines: thin grey line along the edge of a limb that has another part of the cat some way behind it. Traced from the limb's own
  // smooth edge; its width follows the depth gap, evened out along the line, so it swells and tapers and never breaks into dashes.
  function drawRims(ctx, px, sk) {
    const base = max(0.85, 1.0 / px);
    ctx.fillStyle = COAT.rim; ctx.beginPath();
    for (const ch of chains) {
      if (!ch.rim) continue;
      const t = ch.rim, me = 1 << ch.part, skip = t === 1 ? me : t === 2 ? me | 1 << EARL | 1 << EARR : me | 1 << SKULL;
      const g0 = t === 3 ? 5 : t === 2 ? 0.8 : 0.6, g1 = t === 3 ? 14 : t === 2 ? 5 : 3.6;
      const tip = t === 3 ? project((ch.part === EARL ? sk.earL : sk.earR).tip) : null;
      for (const p of trace(field[ch.part], 0, 3, boxOf(ch.part))) {
        const m = p.length / 2; let r = new Float32Array(m), nx = new Float32Array(m), ny = new Float32Array(m), any = false;
        for (let i = 0; i < m; i++) {
          const a = (i - 2 + m) % m, b = (i + 2) % m, dx = p[b * 2] - p[a * 2], dy = p[b * 2 + 1] - p[a * 2 + 1], l = hypot(dx, dy) || 1;
          nx[i] = dy / l; ny[i] = -dx / l;           // outwards
          const u = p[i * 2], v = p[i * 2 + 1]; let w = 0, ws = 0;
          for (let k = ch.a; k <= ch.b; k++) { const x = u - cu[k], y = v - cv[k], z = sqrt(x * x + y * y) - rad[k]; if (z > 12) continue; const g = z > 0 ? Math.exp(-z / 1.5) : 1; w += g * (cw[k] + gu[k] * x + gv[k] * y); ws += g; }
          if (ws < 1e-9) continue; w /= ws;
          const d = depthAt(u + nx[i] * 0.6, v + ny[i] * 0.6, skip);
          const deep = -sum[clamp(Math.round((v - gy) / gs), 0, gh - 1) * gw + clamp(Math.round((u - gx) / gs), 0, gw - 1)]; // stays clear of the outline
          if (d > -1e8 && d < w + 0.4) { r[i] = smooth(w - d, g0, g1) * smooth(deep, 0.8, 2.6) * (tip ? 1 - smooth(hypot(u - tip.x, v - tip.y), 7, 15) : 1); if (r[i] > 0) any = true; }
        }
        if (!any) continue;
        const span = max(1, Math.round(2.6 / gs)), pass = (pick) => { const o = new Float32Array(m); for (let i = 0; i < m; i++) { let z = r[i]; for (let k = -span; k <= span; k++) z = pick(z, r[(i + k + m) % m]); o[i] = z; } r = o; };
        pass(max); pass(min); pass(min); pass(max);    // close small gaps, drop specks
        for (let z = 0; z < 2; z++) { const o = new Float32Array(m); for (let i = 0; i < m; i++) { let c = 0; for (let k = -span; k <= span; k++) c += r[(i + k + m) % m]; o[i] = c / (2 * span + 1); } r = o; }
        let s = 0; while (s < m && r[s] > 0.04) s++;
        if (s === m) s = 0;
        for (let i = 0; i < m;) {
          if (r[(s + i) % m] <= 0.04) { i++; continue; }
          let e = i, L = 0, top = 0; while (e < m && r[(s + e) % m] > 0.04) { const a = (s + e) % m, b = (a + 1) % m; L += hypot(p[b * 2] - p[a * 2], p[b * 2 + 1] - p[a * 2 + 1]); top = max(top, r[a]); e++; }
          if (L > 9 && top > 0.45) {
            for (let k = i; k < e; k++) { const a = (s + k) % m; if (k === i) ctx.moveTo(p[a * 2], p[a * 2 + 1]); else ctx.lineTo(p[a * 2], p[a * 2 + 1]); }
            for (let k = e - 1; k >= i; k--) { const a = (s + k) % m, q = r[a] * base; ctx.lineTo(p[a * 2] - nx[a] * q, p[a * 2 + 1] - ny[a] * q); }
            ctx.closePath();
          }
          i = e;
        }
      }
    }
    ctx.fill();
  }

  // ---------------------------------------------------------------- stripes
  // Bands laid round the body in space and seen from the camera: widest in the middle, tapering to a point at both ends.
  // at(k) -> { p: point on the fur, n: outward normal, t: direction the band is wide in }, k = -1 .. 1 along the band.
  // Where a leg or the head passes in front, the band narrows to a point as well instead of being cut off.
  function band(ctx, at, half, n, tol, taper = 1) {
    let run = [], cutA = false;
    const look = (k) => { // 0 = in sight, 1 = round the edge, 2 = something in front
      const s = at(k), q = project(s.p);
      return { k, s, q, no: s.n.y * SE + s.n.z * CE < -0.12 ? 1 : depthAt(q.x, q.y, 0) > q.depth + tol ? 2 : 0 };
    };
    const edge = (seen, hid) => { let a = seen, b = hid; for (let i = 0; i < 4; i++) { const c = look((a.k + b.k) / 2); if (c.no) b = c; else a = c; } return { p: a, cut: b.no === 2 }; };
    const flush = (cutB) => {
      const m = run.length; if (m < 2) { run = []; return; }
      const len = [0]; for (let i = 1; i < m; i++) len.push(len[i - 1] + hypot(run[i].q.x - run[i - 1].q.x, run[i].q.y - run[i - 1].q.y));
      const all = len[m - 1], small = smooth(all, half * 1.4, half * 4), fade = half * 4;
      if (small > 0.05) {
        const A = [], B = [];
        run.forEach((r, i) => {
          let h = half * small * (taper ? Math.pow(max(0, 1 - r.k * r.k), 0.6) : 1);
          if (taper && cutA) h *= sqrt(min(1, len[i] / fade)); if (taper && cutB) h *= sqrt(min(1, (all - len[i]) / fade));
          A.push(project(add(r.s.p, r.s.t, h))); B.push(project(add(r.s.p, r.s.t, -h)));
        });
        const side = (L) => { for (let i = 1; i < m; i++) ctx.quadraticCurveTo(L[i - 1].x, L[i - 1].y, (L[i - 1].x + L[i].x) / 2, (L[i - 1].y + L[i].y) / 2); ctx.lineTo(L[m - 1].x, L[m - 1].y); };
        ctx.moveTo(A[0].x, A[0].y); side(A); B.reverse(); ctx.lineTo(B[0].x, B[0].y); side(B); ctx.closePath();
      }
      run = [];
    };
    let last = null;
    for (let i = 0; i <= n; i++) {
      const c = look(i / n * 2 - 1);
      if (!c.no) { if (last && last.no) { const e = edge(c, last); cutA = e.cut; if (e.p !== c) run.push(e.p); } else if (!last) cutA = false; run.push(c); }
      else if (last && !last.no) { const e = edge(last, c); if (e.p !== last) run.push(e.p); flush(e.cut); }
      last = c;
    }
    flush(false);
  }
  function drawStripes(ctx, sk, pose, hi) {
    const K = sk._, F = K.F, n = hi ? 28 : 16;
    ctx.fillStyle = COAT.stripe; ctx.beginPath();
    // round a tube: centre c, axis t, radius r; from `mid` (a direction) `span` radians to either side
    const ring = (c, t, mid, r, span) => {
      const e1 = nrm(add(mid, t, -dot(mid, t)), V(0, 1, 0)), e2 = cross(t, e1);
      return (k) => { const a = k * span, d = add(V(e1.x * cos(a), e1.y * cos(a), e1.z * cos(a)), e2, sin(a)); return { p: add(c, d, r), n: d, t }; };
    };
    const along = (a, b, c, t) => nrm(sub(bez(a, b, c, min(1, t + 0.05)), bez(a, b, c, max(0, t - 0.05))), V(0, 0, 1));
    // back
    const up = K.up, fat = clamp(Math.pow(28 / max(K.sl, 8), 0.25), 0.93, 1.13);
    const r0 = mix(14.8, 19, up) * fat, r1 = mix(14.4, 19, up) * fat, r2 = mix(14.6, 16.4, up) * fat;
    [[-0.02, 1.5, 1.9], [0.24, 1.95, 2.1], [0.49, 1.5, 2.1], [0.74, 1.95, 2.1], [0.98, 1.45, 1.9]].forEach(([t, span, w]) => {
      const c = bez(sk.pelvis, K.mid, sk.chest, t), r = (1 - t) * (1 - t) * r0 + 2 * t * (1 - t) * r1 + t * t * r2;
      band(ctx, ring(c, along(sk.pelvis, K.mid, sk.chest, clamp(t, 0, 1)), K.back, r, span), w, n, 4);
    });
    // legs: across the outside
    for (const nm of ['legFL', 'legFR', 'legBL', 'legBR']) {
      const L = sk[nm], top = lerpV(L.hip, L._front ? sk.chest : sk.pelvis, 0.22), out = F.dir(V(L._side, 0, 0.35));
      const ctl = V(L.knee.x * 1.7 - (L.hip.x + L.paw.x) * 0.35, L.knee.y * 1.7 - (L.hip.y + L.paw.y) * 0.35, L.knee.z * 1.7 - (L.hip.z + L.paw.z) * 0.35);
      const a = L._front ? 7.4 : mix(8.6, 12, up), b = L._front ? 6.4 : mix(7.2, 9.5, up);
      for (const t of [0.56, 0.86]) band(ctx, ring(bez(top, ctl, L.paw, t), along(top, ctl, L.paw, t), out, (1 - t) * (1 - t) * a + 2 * t * (1 - t) * b + t * t * 5.1, 1.35), 1.35, 10, 2.5);
    }
    // tail: whole rings, and a dark tip
    const T = sk.tail, tn = DIM.tailN;
    for (const i of [2.5, 4.7, 6.9, 9.1]) {
      const j = Math.floor(i), c = lerpV(T[j], T[j + 1], i - j), t = nrm(sub(T[j + 1], T[j]), V(0, 1, 0)), view = V(0, SE, CE);
      band(ctx, ring(c, t, view, K.tr(i), 1.75), 1.25, 10, 2, 0);
    }
    ctx.fill();
    { // tip
      const vis = (q, w) => depthAt(q.x, q.y, 1 << TAIL) < w + 1, q = project(T[tn]);
      if (vis(q, q.depth)) {
        ctx.beginPath();
        for (const i of [10.9, 11.4, 12]) { const j = min(tn - 1, Math.floor(i)), p = project(lerpV(T[j], T[j + 1], i - j)); ctx.moveTo(p.x + 3.2, p.y); ctx.arc(p.x, p.y, K.tr(i) + 0.9, 0, TAU); }
        ctx.fill();
      }
    }
    // head: l = sideways angle, e = angle over the crown from the nose (0) to the nape (PI)
    const S = DIM.skull, hp = K.hp, A = sk.headAxes, ax = [nrm(A.x), nrm(A.y), nrm(A.z)];
    const skull = (l, e) => { const x = S[0] * sin(l), y = S[1] * cos(l) * sin(e), z = S[2] * cos(l) * cos(e), nx = x / S[0] ** 2, ny = y / S[1] ** 2, nz = z / S[2] ** 2;
      return { p: hp(x, y, z), n: nrm(add(add(V(ax[0].x * nx, ax[0].y * nx, ax[0].z * nx), ax[1], ny), ax[2], nz)) }; };
    const line = (l0, e0, l1, e1, w, m) => band(ctx, (k) => { // straight in (l, e)
      const u = (k + 1) / 2, a = skull(mix(l0, l1, u), mix(e0, e1, u)), b = skull(mix(l0, l1, u + 0.03), mix(e0, e1, u + 0.03));
      return { p: a.p, n: a.n, t: nrm(cross(sub(b.p, a.p), a.n)) };
    }, w, m, 1.2);
    const brow = 1 - clamp(pose.spinner.alpha || 0, 0, 1), base = ctx.globalAlpha;
    ctx.beginPath();
    for (const s of [1, -1]) { // cheeks
      line(s * 0.98, 0.02, s * 1.5, -0.25, 1.25, 8); line(s * 0.94, -0.42, s * 1.42, -0.95, 1.2, 8);
      line(s * 0.36, 1.85, s * 0.42, 2.75, 1.5, 10);      // behind the ears
    }
    line(0, 1.75, 0, 2.95, 1.7, 12);
    ctx.fill();
    if (brow > 0.01) { // forehead, making room for the spinner
      ctx.globalAlpha = base * brow; ctx.beginPath();
      line(0, 0.62, 0, 1.6, 1.7, 12); for (const s of [1, -1]) line(s * 0.27, 0.68, s * 0.3, 1.5, 1.5, 12);
      ctx.fill(); ctx.globalAlpha = base;
    }
  }

  // ---------------------------------------------------------------- face decals
  function decal(sk, az, el, tol = 0.3) { // returns f(a, b) -> screen point on the skull, offset a (cat's left) / b (up) units from the anchor
    const S = DIM.skull, hp = sk._.hp, A = sk.headAxes;
    const dx = sin(az) * cos(el), dy = sin(el), dz = cos(az) * cos(el);
    const k = 1 / sqrt((dx / S[0]) ** 2 + (dy / S[1]) ** 2 + (dz / S[2]) ** 2);
    const px = dx * k, py = dy * k, pz = dz * k;
    let n = nrm(V(px / S[0] ** 2, py / S[1] ** 2, pz / S[2] ** 2));
    const t = nrm(V(n.z, 0, -n.x), V(1, 0, 0)), b = cross(n, t);
    return (a, c) => {
      let x = px + t.x * a + b.x * c, y = py + t.y * a + b.y * c, z = pz + t.z * a + b.z * c;
      const m = 1 / sqrt((x / S[0]) ** 2 + (y / S[1]) ** 2 + (z / S[2]) ** 2); x *= m; y *= m; z *= m;
      const nx = x / S[0] ** 2, ny = y / S[1] ** 2, nz = z / S[2] ** 2, nl = hypot(nx, ny, nz);
      const wy2 = A.x.y * nx + A.y.y * ny + A.z.y * nz, wz = A.x.z * nx + A.y.z * ny + A.z.z * nz;
      const q = hp(x, y, z), f = (wy2 * SE + wz * CE) / nl / VIEW.head; // facing: 1 towards the viewer, < 0 hidden
      const u = q.x, v = q.z * SE - q.y * CE, w = q.z * CE + q.y * SE;
      return { u, v, f, ok: f > 0.06 && depthAt(u, v, 1 << SKULL) < w + tol };
    };
  }
  function strokeDecal(ctx, pts, closed, width, minW) {
    const n = pts.length; let f = 0, c = 0;
    for (const p of pts) if (p.ok) { f += p.f; c++; }
    if (c < 2) return;
    ctx.lineWidth = max(minW, width * (0.45 + 0.55 * clamp(f / c * 1.15, 0, 1)));
    ctx.beginPath();
    if (closed && c === n) { pts.forEach((p, i) => i ? ctx.lineTo(p.u, p.v) : ctx.moveTo(p.u, p.v)); ctx.closePath(); }
    else {
      let s = 0; if (closed) while (pts[s].ok) s++; // start at a gap so runs stay whole
      let pen = false;
      for (let i = 0; i < n; i++) { const p = pts[(s + i) % n]; if (p.ok) { if (pen) ctx.lineTo(p.u, p.v); else ctx.moveTo(p.u, p.v); pen = true; } else pen = false; }
    }
    ctx.stroke();
  }
  function drawFace(ctx, sk, pose, scale, hi) {
    const e = pose.eyes, az = DIM.eyeAz, minW = 0.95 / scale;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const al0 = ctx.globalAlpha;
    const open = clamp(e.open, 0, 1.25), hap = clamp(e.happy || 0, 0, 1), diz = clamp(e.dizzy || 0, 0, 1);
    for (const side of [1, -1]) {
      const D = decal(sk, side * az + clamp(e.lookX || 0, -1, 1) * 0.09, DIM.eyeEl + clamp(e.lookY || 0, -1, 1) * 0.09);
      const face = smooth(D(0, 0).f, 0.08, 0.26); if (face <= 0) continue; // gone before it becomes a sliver on the edge
      ctx.globalAlpha = al0 * face;
      const pts = [], shut = max(hap, 1 - smooth(open, 0.3, 0.55)); ctx.strokeStyle = diz > 0.5 || shut > 0.5 ? COAT.lid : COAT.eye;
      if (diz > 0.5) {
        const n = hi ? 44 : 30, ph = (e.phase || 0) * side, R = DIM.eyeR + 0.5;
        for (let i = 0; i <= n; i++) { const t = i / n, a = t * TAU * 2.15 + ph, r = R * (0.06 + 0.94 * t); pts.push(D(cos(a) * r * side, sin(a) * r)); }
        strokeDecal(ctx, pts, false, DIM.eyeW * 0.92, minW); continue;
      }
      // Ring whose two halves can fold: lids down -> soft U; happy -> arch
      const R = DIM.eyeR * mix(1, 0.75, diz * 2), n = hi ? 40 : 26, o = min(open, 1);
      // a half-shut lid stays a soft arch, lower at the outer corner: sleepy, never a flat scowl
      let top = o > 0.12 ? mix(0.3, 1, (o - 0.12) / 0.88) : mix(-0.5, 0.3, o / 0.12), bot = mix(-0.5, -1, min(1, o / 0.3));
      const droop = 0.16 * smooth(o, 0, 0.3) * (1 - smooth(o, 0.45, 0.95)) * (1 - hap) * side; if (open > 1) { top = open; bot = -open; }
      top = mix(top, 0.62, hap); bot = mix(bot, 0.62, hap);
      const shift = mix(mix(1.2, 0, o), -2, hap);
      for (let i = 0; i < n; i++) { const a = i / n * TAU, s = sin(a); pts.push(D(cos(a) * R * mix(1, 1.04, max(hap, 1 - o)), shift + R * ((s > 0 ? top * s : -bot * s) - (s > 0 ? droop * cos(a) * s : 0)))); }
      if (COAT.pupil && shut <= 0.5) {
        const seen = pts.filter((p) => p.ok);
        if (seen.length > 5) { ctx.fillStyle = COAT.pupil; ctx.beginPath(); seen.forEach((p, i) => i ? ctx.lineTo(p.u, p.v) : ctx.moveTo(p.u, p.v)); ctx.closePath(); ctx.fill(); }
      }
      strokeDecal(ctx, pts, true, DIM.eyeW * mix(1, 1.12, hap), minW);
    }
    ctx.globalAlpha = al0;
    const mo = clamp((pose.mouth && pose.mouth.open) || 0, 0, 1.15);
    if (mo > 0.03) { // mouth: wide open, tongue, two small fangs
      const D = decal(sk, 0, -0.3, 0.6), face = smooth(D(0, 0).f, 0.06, 0.24), w = mix(2.8, 8, Math.sqrt(min(1, mo))), h = 12.5 * mo;
      const shape = (list, col) => { const s = list.map((q) => D(q[0], q[1])).filter((q) => q.ok); if (s.length < 3) return; ctx.fillStyle = col; ctx.beginPath(); s.forEach((q, i) => i ? ctx.lineTo(q.u, q.v) : ctx.moveTo(q.u, q.v)); ctx.closePath(); ctx.fill(); };
      const top = 3.2, rim = (a, k) => { const s = sin(a); return [cos(a) * w * k * (s < 0 ? 1 - 0.1 * s * s : 1), top - 1.6 * mo + s * (s > 0 ? 2.2 * mo : h) * k]; };
      const n = hi ? 36 : 22, all = Array.from({ length: n }, (_, i) => i / n * TAU);
      if (face > 0) {
        ctx.globalAlpha = al0 * face;
        shape(all.map((a) => rim(a, 1)), COAT.mouth);
        shape(all.map((a) => { const s = sin(a), y = top - 1.6 * mo - h * 0.72 + s * h * (s > 0 ? 0.26 : 0.2); return [cos(a) * w * 0.62, y]; }), '#F2878C');
        if (mo > 0.35) for (const s of [1, -1]) shape([[s * w * 0.74, top - 0.5 * mo], [s * w * 0.34, top + 0.3 * mo], [s * w * 0.52, top - 4.2 * mo]], '#FFFFFF');
        ctx.globalAlpha = al0;
      }
    }
    // loading spinner on the forehead
    const sp = pose.spinner, al = clamp(sp.alpha || 0, 0, 1) * smooth(sk.headAxes.z.y * SE + sk.headAxes.z.z * CE, -0.5, -0.15); // gone from behind
    if (al > 0.01) {
      const D = decal(sk, 0, DIM.spinEl, 5), R = DIM.spinR, hl = (DIM.spokeL - DIM.spokeW) / 2, r = DIM.spokeW / 2;
      const lead = ((sp.phase || 0) % 1 + 1) % 1;
      for (let k = 0; k < 8; k++) {
        const a = k / 8 * TAU, ca = sin(a), sa = cos(a); // k = 0 up, going clockwise as the viewer sees it
        const at = (m, n) => D(-(ca * m) - sa * n, sa * m - ca * n);
        const c = at(R, 0), vis = c.ok ? smooth(c.f, 0.16, 0.42) : 0; if (vis < 0.02) continue; // spokes fade before they turn into slivers
        const age = (((lead - k / 8) % 1) + 1) % 1; // 0 = newest = white
        const g1 = smooth(age, 0.12, 0.98), rgb = [0, 1, 2].map((i) => Math.round(mix(COAT.spin[0][i], COAT.spin[1][i], g1)));
        ctx.fillStyle = 'rgba(' + rgb + ',' + al * vis + ')';
        ctx.beginPath();
        for (let j = 0; j < 14; j++) {
          const h = j < 7 ? 1 : -1, b = (j % 7) / 6 * PI - PI / 2 + (h < 0 ? PI : 0), p = at(R + h * hl + cos(b) * r, sin(b) * r);
          if (j) ctx.lineTo(p.u, p.v); else ctx.moveTo(p.u, p.v);
        }
        ctx.closePath(); ctx.fill();
      }
    }
  }

  // ---------------------------------------------------------------- effects
  function sticker(ctx, path, fill, stroke, w, scale) { // off-white halo, then the mark
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.strokeStyle = COL.sticker; ctx.lineWidth = (stroke ? w : 0) + 2.6; path(); ctx.stroke();
    if (fill) { ctx.fillStyle = fill; path(); ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = w; path(); ctx.stroke(); }
  }
  // Thought pill: a wobbly pen oval, two dots trailing down to the head, uneven capitals. All of it is drawn as pen strokes, so it needs no
  // font. fx.boil = 0, 1, 2 ... redraws the lines slightly differently, like a hand-drawn cartoon. opts.view = [left, top, right, bottom],
  // in cat units from the cat's floor point, keeps it on the page.
  const LETTERS = { // [width, stroke, stroke ...], in a box 10 high; strokes overshoot a little, as a quick pen does
    M: [10.6, [[0.2, 10.3], [0.9, 0.1], [4.7, 6.6], [8.5, -0.3], [9.5, 10]]], E: [6.6, [[6.3, 0.2], [0.5, 0], [0, 9.8], [6.6, 10.1]], [[-0.3, 5.1], [5.3, 4.6]]],
    O: [9.4, [[5.4, -0.2], [1.5, 0.9], [-0.1, 5.2], [1.8, 9.4], [5.2, 10.1], [8.8, 8], [9.3, 4], [7.3, 0.6], [4, 0.1]]],
    W: [12, [[0, -0.2], [2.8, 10.1], [6, 2.6], [8.9, 9.8], [12.1, -0.6]]], '!': [1.2, [[0.9, -0.9], [0.4, 6.3]], [[0.1, 9.7], [0.4, 10]]] };
  const TILT = [[-7, 0.7], [4, -0.8], [-3, 0.5], [6, -0.3], [9, -0.9]];                       // degrees and rise of each letter
  const pen = (n) => { const s = Math.sin(n * 127.1 + 3.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; };   // fixed noise, -1..1
  function inkLine(ctx, pts, wide) { // a pen line of uneven width, round at both ends. wide(0..1) = its width
    const n = pts.length, L = [], R = [];
    pts.forEach((q, i) => { const a = pts[max(0, i - 1)], b = pts[min(n - 1, i + 1)], l = hypot(b[0] - a[0], b[1] - a[1]) || 1, w = wide(i / (n - 1)) / 2, u = -(b[1] - a[1]) / l * w, v = (b[0] - a[0]) / l * w; L.push([q[0] + u, q[1] + v]); R.push([q[0] - u, q[1] - v]); });
    ctx.beginPath(); L.concat(R.reverse()).forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath(); ctx.fill();
    for (const [q, t] of [[pts[0], 0], [pts[n - 1], 1]]) { ctx.beginPath(); ctx.arc(q[0], q[1], wide(t) / 2, 0, TAU); ctx.fill(); }
  }
  function drawBubble(ctx, sk, f, o, base) {
    const loud = f.loud == null ? 1 : clamp(f.loud, 0, 1), e = clamp(f.meow, 0, 1), word = loud > 0.5 ? 'MEOW!' : 'MEOW', gap = 3.1, k = (f.boil || 0) * 31;
    const s = mix(0.72, 1, loud) * mix(0.35, 1, e), len = [...word].reduce((a, c) => a + LETTERS[c][0] + gap, -gap), w = (len / 2 + 10.5) * s, h = 13.6 * s;
    const hd = project(sk.head), fw = clamp(sk.headAxes.z.x / VIEW.head * 1.5, -1, 1);
    let x = hd.x + fw * 24, y = hd.y - 53.5 - 4 * loud;
    if (o.view) { x = clamp(x, o.view[0] + w + 5, o.view[2] - w - 5); y = clamp(y, o.view[1] + h + 4.5, o.view[3]); }
    // an oval with flattened sides, never quite even
    const oval = (cx, cy, rx, ry, a, n, wob) => { const c = cos(a), q = sin(a), r = 1 + wob * (sin(2 * a + n) * 0.5 + sin(3 * a + n * 1.7) * 0.35 + sin(5 * a + n * 2.3) * 0.18), p = rx > 9 * s ? 0.86 : 1;
      return [cx + Math.sign(c) * Math.pow(abs(c), p) * rx * r, cy + Math.sign(q) * Math.pow(abs(q), p) * ry * r]; };
    const ring = (cx, cy, rx, ry, n, wob, over, wd) => {
      const at = (a) => oval(cx, cy, rx, ry, a, n, wob), N = rx > 9 * s ? 64 : 24, a0 = -2.2;
      ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); for (let i = 0; i < N; i++) { const q = at(a0 + i / N * TAU); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); } ctx.closePath(); ctx.fill();
      const pts = []; for (let i = 0; i <= N; i++) { const t = i / N, a = a0 + t * (TAU + over), q = at(a), out = 1 + wob * 1.5 * (smooth(t, 0.8, 1) - smooth(1 - t, 0.86, 1) * 0.5); pts.push([cx + (q[0] - cx) * out, cy + (q[1] - cy) * out]); }
      if (rx < 9 * s) { ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = wd + 3 * s; ctx.stroke(); }   // the dots stay readable on the black cat
      ctx.fillStyle = COL.ink; inkLine(ctx, pts, (t) => wd * (0.8 + 0.3 * sin(t * 9 + n) * sin(t * 4 + 1)) * (0.45 + 0.55 * smooth(min(t, 1 - t), 0, 0.09)));   // the ends cross and thin out
    };
    ctx.globalAlpha = base * smooth(e, 0.05, 0.4); ctx.lineJoin = ctx.lineCap = 'round';
    const tx = hd.x + fw * 5, bx = x + clamp((tx - x) * 0.55, -w * 0.62, w * 0.62), under = h * Math.sqrt(1 - Math.pow((bx - x) / w, 2)) + 1.2 * s, sx = clamp(tx - bx, -8, 8) * s;
    ring(bx + sx * 0.35, y + under + 4.6 * s, 3.9 * s, 3 * s, 1.3 + k, 0.1, 0.4, 1.7 * s);
    ring(bx + sx, y + under + 11.2 * s, 2.2 * s, 1.8 * s, 4.1 + k, 0.1, 0.4, 1.4 * s);
    ring(x, y, w, h, 0.6 + k * 0.4, 0.045, 0.3, 3 * s);
    ctx.strokeStyle = COL.ink;
    let u = x - len / 2 * s;
    [...word].forEach((ch, i) => {
      const [wd, ...strokes] = LETTERS[ch], t = (TILT[i][0] + 1.6 * pen(i + k)) * PI / 180, c = cos(t), q = sin(t);
      strokes.forEach((l, m) => {
        const P = l.map(([a, b], z) => { const v = i * 40 + m * 9 + z + k, X = (a - wd / 2 + pen(v) * 0.32) * s, Y = (b - 5 + pen(v + 0.5) * 0.32) * s; return [u + wd / 2 * s + X * c - Y * q, y + TILT[i][1] * s + X * q + Y * c]; });
        ctx.lineWidth = (2.45 + 0.35 * pen(i * 3 + m)) * s; ctx.beginPath(); ctx.moveTo(P[0][0], P[0][1]);
        for (let z = 1; z < P.length; z++) { const a = P[z - 1], b = P[z];
          if (ch === 'O') { const nx = P[z + 1]; if (nx) ctx.quadraticCurveTo(b[0], b[1], (b[0] + nx[0]) / 2, (b[1] + nx[1]) / 2); else ctx.lineTo(b[0], b[1]); }
          else { const g = 0.045 * pen(i * 7 + m * 3 + z); ctx.quadraticCurveTo((a[0] + b[0]) / 2 - (b[1] - a[1]) * g, (a[1] + b[1]) / 2 + (b[0] - a[0]) * g, b[0], b[1]); } }   // no line is quite straight
        ctx.stroke();
      });
      u += (wd + gap) * s;
    });
  }
  function drawFx(ctx, pose, opts, _sk) {
    const o = opts || {}, f = pose.fx || {}, layer = o.layer;
    if (!((f.zzz || 0) > 0.01 || (f.hearts || 0) > 0.01 || (f.stars || 0) > 0.01 || (f.impactL || 0) > 0.01 || (f.impactR || 0) > 0.01 || (f.purr || 0) > 0.01 || (f.meow || 0) > 0.01)) return;
    const sk = _sk || solve(pose), ph = ((f.phase || 0) % 1 + 1) % 1;
    const front = layer !== 'back', backL = layer !== 'front';
    ctx.save();
    if (!_sk) { ctx.translate(o.x || 0, o.y || 0); ctx.scale(o.scale || 1, o.scale || 1); }
    const h = project(sk.head), base = ctx.globalAlpha;
    if (f.stars > 0.01) {
      const n = 5, R = 24 * (0.7 + 0.3 * f.stars), cy = sk.head.y + 40;
      const L = [];
      for (let i = 0; i < n; i++) { const a = (i / n + ph) * TAU; L.push(V(sk.head.x + cos(a) * R, cy + 1.5 * sin(a * 2), sk.head.z + sin(a) * R)); }
      L.sort((a, b) => a.z - b.z);
      for (const p of L) {
        const isB = p.z < sk.head.z; if (isB ? !backL : !front) continue;
        const q = project(p), r = 4.1 * (0.85 + 0.15 * (p.z - sk.head.z) / R) * mix(0.4, 1, f.stars);
        ctx.globalAlpha = base * clamp(f.stars * 1.5, 0, 1);
        sticker(ctx, () => {
          ctx.beginPath();
          for (let k = 0; k < 10; k++) { const a = -PI / 2 + k * PI / 5, m = k & 1 ? r * 0.52 : r; k ? ctx.lineTo(q.x + cos(a) * m, q.y + sin(a) * m) : ctx.moveTo(q.x + cos(a) * m, q.y + sin(a) * m); }
          ctx.closePath();
        }, COL.amber, null, 0);
      }
    }
    if (front && f.zzz > 0.01) {
      for (let i = 0; i < 3; i++) {
        const t = (ph + i / 3) % 1, a = smooth(t, 0, 0.18) * (1 - smooth(t, 0.72, 1)) * f.zzz; if (a < 0.02) continue;
        const s = mix(2.4, 5.4, t), x = h.x + 17 + t * 17 + sin(t * 7) * 2.2, y = h.y - 20 - t * 30, r = -0.14 + 0.1 * sin(t * 6);
        ctx.globalAlpha = base * a; ctx.save(); ctx.translate(x, y); ctx.rotate(r);
        sticker(ctx, () => { ctx.beginPath(); ctx.moveTo(-s * 0.8, -s); ctx.lineTo(s * 0.8, -s); ctx.lineTo(-s * 0.8, s); ctx.lineTo(s * 0.8, s); }, null, '#3a3a3a', mix(1.5, 2.2, t));
        ctx.restore();
      }
    }
    if (front && f.hearts > 0.01) {
      for (let i = 0; i < 3; i++) {
        const t = (ph + i / 3) % 1, a = smooth(t, 0, 0.15) * (1 - smooth(t, 0.7, 1)) * f.hearts; if (a < 0.02) continue;
        const sd = i === 1 ? -1 : 1, s = mix(2.6, 4.8, smooth(t, 0, 0.5)), x = h.x + sd * (22 + 9 * t + 2.5 * sin(t * 9 + i)) , y = h.y - 14 - t * 32;
        ctx.globalAlpha = base * a; ctx.save(); ctx.translate(x, y); ctx.rotate(0.16 * sin(t * 8 + i)); ctx.scale(s, s);
        const hp = () => { ctx.beginPath(); ctx.moveTo(0, 1); ctx.bezierCurveTo(-1.5, -0.05, -1.15, -1.15, -0.5, -1.05); ctx.bezierCurveTo(-0.2, -1, 0, -0.75, 0, -0.5); ctx.bezierCurveTo(0, -0.75, 0.2, -1, 0.5, -1.05); ctx.bezierCurveTo(1.15, -1.15, 1.5, -0.05, 0, 1); ctx.closePath(); };
        ctx.lineJoin = 'round'; ctx.strokeStyle = COL.sticker; ctx.lineWidth = 2.6 / s; hp(); ctx.stroke(); ctx.fillStyle = COL.amber; ctx.fill();
        ctx.restore();
      }
    }
    if (front && f.meow > 0.01) drawBubble(ctx, sk, f, o, base);
    if (backL && f.purr > 0.01) { // little vibration arcs either side of the body
      const c = project(lerpV(sk.chest, sk.head, 0.15)), pu = sk.pelvis.x, cu2 = sk.chest.x;
      const eL = min(pu - 17, cu2 - 18, h.x - 24), eR = max(pu + 17, cu2 + 18, h.x + 24);
      ctx.lineCap = 'round';
      for (const sd of [-1, 1]) for (let i = 0; i < 3; i++) {
        const t = (ph * 2 + i / 3) % 1, r = 29 + t * 11, a = smooth(t, 0, 0.25) * (1 - smooth(t, 0.55, 1)) * f.purr; if (a < 0.02) continue;
        ctx.globalAlpha = base * a; ctx.strokeStyle = COL.grey; ctx.lineWidth = 1.5;
        const w = 0.3; ctx.beginPath(); ctx.arc(sd > 0 ? eR - 24 : eL + 24, c.y, r, sd > 0 ? -w : PI - w, sd > 0 ? w : PI + w); ctx.stroke();
      }
    }
    // star-burst on the floor round the paw that struck; behind the cat when it strikes away from the viewer
    const fw = sk._.F.dir(V(0, 0, 1));
    const il = f.impactL || 0, ir = f.impactR || 0, two = il > 0.01 && ir > 0.01;       // both paws together: one wide burst
    if (fw.z > 0.1 ? front : backL) for (const [s, at] of two ? [[max(il, ir), lerpV(sk.legFL.foot, sk.legFR.foot, 0.5)]] : [[il, sk.legFL.foot], [ir, sk.legFR.foot]]) {
      if (s < 0.01) continue;
      const p = at, fy = pose.root.y, r0 = (two ? 17 : 11) + (1 - s) * 7, l = (3 + 5 * s) * (two ? 1.15 : 1), a0 = atan2(fw.x, fw.z);
      ctx.globalAlpha = base * clamp(s * 1.8, 0, 1); ctx.lineCap = 'round';
      for (const pass of [0, 1]) {
        ctx.beginPath();
        for (let i = -2; i <= 2; i++) {
          const a = a0 + i * 0.62, k = i & 1 ? 0.6 : 1, sx = sin(a), cz = cos(a);
          ctx.moveTo(p.x + sx * r0, (p.z + cz * r0) * SE - fy * CE); ctx.lineTo(p.x + sx * (r0 + l * k), (p.z + cz * (r0 + l * k)) * SE - fy * CE);
        }
        ctx.strokeStyle = pass ? '#2b2b2b' : COL.sticker; ctx.lineWidth = pass ? 2 : 4.4; ctx.stroke();
      }
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- debug
  function drawBones(ctx, sk, scale) {
    const px = 1 / scale, line = (list, col) => {
      ctx.strokeStyle = col; ctx.lineWidth = max(1.1, 1.4 * px); ctx.beginPath();
      list.forEach((p, i) => { const q = project(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.stroke();
      ctx.fillStyle = '#fff'; list.forEach((p) => { const q = project(p); ctx.beginPath(); ctx.arc(q.x, q.y, max(1.15, 1.5 * px), 0, TAU); ctx.fill(); ctx.lineWidth = max(0.5, 0.7 * px); ctx.stroke(); });
    };
    ctx.lineCap = ctx.lineJoin = 'round';
    line([sk.chest, sk.legFL.hip, sk.legFL.knee, sk.legFL.paw, sk.legFL.toe], '#33b5e5'); line([sk.pelvis, sk.legBL.hip, sk.legBL.knee, sk.legBL.paw, sk.legBL.toe], '#33b5e5');
    line([sk.chest, sk.legFR.hip, sk.legFR.knee, sk.legFR.paw, sk.legFR.toe], '#ff5d73'); line([sk.pelvis, sk.legBR.hip, sk.legBR.knee, sk.legBR.paw, sk.legBR.toe], '#ff5d73');
    line([sk.pelvis].concat(sk.tail), '#b07cff');
    line([sk.head, sk.earL.base, sk.earL.tip], '#5fd38d'); line([sk.head, sk.earR.base, sk.earR.tip], '#5fd38d');
    line([sk.pelvis, sk.spine, sk.chest, sk.neck, sk.head], '#EAB73C');
  }

  // ---------------------------------------------------------------- draw
  function draw(ctx, pose, opts) {
    const o = opts || {}, scale = o.scale || 1;
    COAT = COATS[o.coat] || COATS[coatName];
    let px = scale;
    if (ctx.getTransform) { const m = ctx.getTransform(); px *= hypot(m.a, m.b) || 1; }
    const hi = px > 3, step = hi ? 1 : 2;
    const sk = solve(pose);
    build(sk, pose, false);
    ctx.save();
    ctx.translate(o.x || 0, o.y || 0); ctx.scale(scale, scale);
    if (o.shadow !== false) drawShadow(ctx, pose, hi);
    if (o.fx !== false) drawFx(ctx, pose, { layer: 'back' }, sk);
    if (hi) build(sk, pose, true);         // more slices for the figure itself; the soft shadow does not need them
    supports(step);
    skin(px, step, sk, pose);
    if (o.outline !== false) { ctx.fillStyle = COL.sticker; curves(ctx, trace(sum, DIM.outline, 6)); ctx.fill(); }
    ctx.fillStyle = COAT.fur; curves(ctx, trace(sum, 0, 1)); ctx.fill();
    if (COAT.stripe) { ctx.save(); ctx.clip(); drawStripes(ctx, sk, pose, hi); ctx.restore(); }
    drawFace(ctx, sk, pose, px / 1, hi);
    if (o.rim !== false) { drawRims(ctx, px, sk); }
    if (o.fx !== false) drawFx(ctx, pose, { layer: 'front', view: o.view && [(o.view[0] - (o.x || 0)) / scale, (o.view[1] - (o.y || 0)) / scale, (o.view[2] - (o.x || 0)) / scale, (o.view[3] - (o.y || 0)) / scale] }, sk);
    if (o.debug) drawBones(ctx, sk, scale);
    ctx.restore();
    return sk;
  }

  const CatRig = { solve, draw, drawFx, project, DIM, COLORS: COL, COATS, ELEVATION: E,
    get coat() { return coatName; }, set coat(n) { if (COATS[n]) coatName = n; } };    // what draw() uses unless opts.coat says otherwise
  g.CatRig = CatRig;
  if (typeof module !== 'undefined') module.exports = CatRig;
})(typeof globalThis !== 'undefined' ? globalThis : window);
