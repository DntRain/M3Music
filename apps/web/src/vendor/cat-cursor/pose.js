
/* Shared pose schema. Plain script: works in the browser and in node (require). */
(function (g) {
  const DEG = Math.PI / 180;
  // All positions are cat-local units (standing cat is ~100 units tall with ears). Angles are radians.
  // +Z = cat forward, +X = cat's LEFT, +Y = up, ground is y = 0.
  const rest = () => ({
    root:   { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, pivotY: 0, squash: 1 }, // squash: y scale, xz scaled by 1/sqrt
    pelvis: { x: 0, y: 25, z: -15, roll: 0 },
    chest:  { x: 0, y: 27, z: 13, roll: 0 },
    head:   { x: 0, y: 50, z: 22, yaw: 0, pitch: 0, roll: 0 },   // centre of the skull; pitch + = nose down
    earL:   { pitch: 0, splay: 0 },                              // pitch + = folds back, splay + = outward
    earR:   { pitch: 0, splay: 0 },
    // paw targets on/above the ground; two-bone IK solves elbow/knee. curl folds the paw (0..1)
    legFL:  { x: 10, y: 0, z: 17, curl: 0 },
    legFR:  { x: -10, y: 0, z: 17, curl: 0 },
    legBL:  { x: 10, y: 0, z: -17, curl: 0 },
    legBR:  { x: -10, y: 0, z: -17, curl: 0 },
    // tail root direction + distributed bend. lift: 0 = straight back horizontal, +90deg = straight up.
    // curlUp / curlSide: total extra bend spread along the chain. wave: travelling sine amplitude, phase in rad.
    tail:   { lift: 35 * DEG, side: 0, curlUp: 40 * DEG, curlSide: 0, wave: 0, phase: 0, ground: 1 }, // ground:1 = clamp to floor
    eyes:   { open: 1, lookX: 0, lookY: 0, happy: 0, dizzy: 0, phase: 0 }, // open 0 = closed arc; happy = ^ ^ ; dizzy = spirals
    mouth:  { open: 0 },                                         // 0 = shut (no line at all), 1 = screaming
    spinner:{ alpha: 0, phase: 0 },                              // forehead loading spinner, phase 0..1
    shadow: { alpha: 1, scale: 1 },
    fx:     { zzz: 0, hearts: 0, stars: 0, impactL: 0, impactR: 0, purr: 0, meow: 0, loud: 1, boil: 0, phase: 0 }, // strengths 0..1
  });
  const ANG = new Set(['root.yaw', 'root.roll', 'root.pitch', 'head.yaw', 'tail.phase']);
  const merge = (base, over) => {
    for (const k in over) if (base[k]) Object.assign(base[k], over[k]);
    return base;
  };
  const make = (over) => merge(rest(), over || {});
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const lerp = (a, b, t) => {
    const o = {};
    for (const k in a) {
      o[k] = {};
      for (const p in a[k]) {
        const u = a[k][p], v = b[k][p];
        o[k][p] = ANG.has(k + '.' + p) ? u + wrap(v - u) * t : u + (v - u) * t;
      }
    }
    return o;
  };
  g.CatPose = { rest, make, merge, lerp, wrap, DEG };
  if (typeof module !== 'undefined') module.exports = g.CatPose;
})(typeof globalThis !== 'undefined' ? globalThis : window);
