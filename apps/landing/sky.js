(() => {
  'use strict';

  const VERTEX_SHADER = `
    attribute vec2 aPosition;
    varying vec2 vUv;
    void main() {
      vUv = aPosition * 0.5 + 0.5;
      gl_Position = vec4(aPosition, 0.0, 1.0);
    }
  `;

  const FRAGMENT_SHADER = `
    precision highp float;
    varying vec2 vUv;

    uniform vec2 uResolution;
    uniform float uTime;
    uniform vec3 uZenith;
    uniform vec3 uMid;
    uniform vec3 uHorizon;
    uniform vec3 uGlowColor;
    uniform vec3 uCloudLit;
    uniform vec3 uCloudShadow;
    uniform vec2 uSunPos;
    uniform float uGlowStrength;
    uniform float uStarStrength;
    uniform float uCloudCover;
    uniform float uWindFactor;

    float hash21(vec2 p) {
      p = fract(p * vec2(234.34, 435.345));
      p += dot(p, p + 34.23);
      return fract(p.x * p.y);
    }

    float valueNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }

    const mat2 ROT = mat2(0.80, -0.60, 0.60, 0.80);

    float fbm5(vec2 p) {
      float v = 0.0;
      float a = 0.52;
      for (int i = 0; i < 5; i++) {
        v += a * valueNoise(p);
        p = ROT * p * 2.03 + vec2(17.1, 31.7);
        a *= 0.5;
      }
      return v;
    }

    float fbm3(vec2 p) {
      float v = 0.0;
      float a = 0.55;
      for (int i = 0; i < 3; i++) {
        v += a * valueNoise(p);
        p = ROT * p * 2.12 + vec2(9.2, 13.4);
        a *= 0.48;
      }
      return v;
    }

    float starLayer(vec2 uv, float scale, float time, float seed) {
      vec2 gv = uv * scale;
      vec2 id = floor(gv);
      vec2 f = fract(gv) - 0.5;
      float rnd = hash21(id + seed);
      if (rnd < 0.962) return 0.0;
      vec2 offset = vec2(hash21(id + 13.7 + seed), hash21(id + 29.3 + seed)) - 0.5;
      float d = length(f - offset * 0.65);
      float size = mix(0.025, 0.065, fract(rnd * 73.1));
      float core = smoothstep(size, 0.0, d);
      float twinkle = 0.72 + 0.28 * sin(time * (0.8 + fract(rnd * 19.7) * 1.4) + rnd * 62.8);
      return core * twinkle * smoothstep(0.962, 0.999, rnd);
    }

    void main() {
      vec2 uv = vUv;
      float aspect = max(0.5, uResolution.x / max(1.0, uResolution.y));

      float h = clamp(uv.y, 0.0, 1.0);
      vec3 skyLow = mix(uHorizon, uMid, smoothstep(0.0, 0.46, h));
      vec3 sky = mix(skyLow, uZenith, smoothstep(0.28, 0.96, h));

      float sideShade = 1.0 - 0.045 * pow(abs(uv.x - 0.5) * 2.0, 2.0);
      sky *= sideShade;

      vec2 aspectUv = vec2((uv.x - uSunPos.x) * aspect, uv.y - uSunPos.y);
      float sunDist = length(aspectUv);
      float broadHalo = exp(-sunDist * 2.15) * uGlowStrength * 0.62;
      float coreHalo = exp(-sunDist * 6.8) * uGlowStrength * 0.36;
      float horizonBand = exp(-abs(uv.y - 0.14) * 5.2) * exp(-abs(uv.x - uSunPos.x) * 1.65) * uGlowStrength * 0.42;
      sky += uGlowColor * (broadHalo + coreHalo + horizonBand);

      float skyDepth = 0.36 + pow(h, 0.78) * 1.45;
      vec2 plane = vec2((uv.x - 0.5) * aspect / skyDepth, (h + 0.14) / skyDepth);
      float drift = uTime * 0.014 * uWindFactor;

      vec2 warp = vec2(
        fbm3(plane * 0.85 + vec2(drift * 0.7, 2.3)),
        fbm3(plane * 0.85 + vec2(-drift * 0.45, 7.1))
      );
      vec2 cloudCoord = plane * 1.35 + (warp - 0.5) * 0.72 + vec2(drift, drift * 0.12);
      float baseNoise = fbm5(cloudCoord);

      float cover = clamp(uCloudCover, 0.12, 0.90);
      float threshold = mix(0.66, 0.34, cover);
      float cloudMask = smoothstep(threshold, threshold + 0.32, baseNoise);

      vec2 lightDir = normalize(uSunPos - vec2(0.5, 0.35) + vec2(0.001));
      float litSample = fbm3(cloudCoord + lightDir * 0.18);
      float ridgeLight = clamp((baseNoise - litSample) * 1.85 + 0.58, 0.0, 1.0);

      vec2 cirrusCoord = vec2(plane.x * 2.1 + drift * 1.35, plane.y * 0.95 - drift * 0.15);
      float cirrusNoise = fbm3(cirrusCoord + warp * 0.35);
      float cirrusMask = smoothstep(0.56, 0.86, cirrusNoise) * 0.34 * mix(0.65, 1.1, cover);

      float horizonFade = smoothstep(0.02, 0.28, h) * (1.0 - smoothstep(0.92, 1.04, h) * 0.3);
      cloudMask *= horizonFade;
      cirrusMask *= smoothstep(0.12, 0.48, h);

      vec3 cloudColor = mix(uCloudShadow, uCloudLit, ridgeLight);
      cloudColor = mix(cloudColor, mix(uCloudLit, uGlowColor, 0.52), clamp(broadHalo * 1.4, 0.0, 0.55));

      vec3 cirrusColor = mix(uCloudLit, uGlowColor, 0.22);
      sky = mix(sky, cirrusColor, cirrusMask * 0.46);
      sky = mix(sky, cloudColor, cloudMask * mix(0.42, 0.66, cover));

      if (uStarStrength > 0.01) {
        vec2 starUv = vec2(uv.x * aspect, uv.y);
        float s1 = starLayer(starUv, 34.0, uTime, 1.0);
        float s2 = starLayer(starUv + vec2(0.37, 0.19), 58.0, uTime, 41.0) * 0.72;
        float altitudeMask = smoothstep(0.24, 0.76, h);
        float cloudOcclusion = 1.0 - clamp(cloudMask * 0.92 + cirrusMask * 0.5, 0.0, 0.95);
        float stars = (s1 + s2) * altitudeMask * cloudOcclusion * uStarStrength;
        sky += vec3(0.86, 0.91, 1.0) * stars * 0.82;
      }

      float mist = exp(-h * 4.4) * 0.14;
      sky = mix(sky, mix(uHorizon, uGlowColor, 0.28), mist);

      float dither = (hash21(gl_FragCoord.xy + fract(uTime * 0.01)) - 0.5) / 160.0;
      sky = clamp(sky + dither, 0.0, 1.0);

      gl_FragColor = vec4(sky, 1.0);
    }
  `;

  const PALETTES = {
    dawn: {
      theme: 'light',
      label: '拂晓微光',
      hour: 6.2,
      zenith: [0.49, 0.56, 0.67],
      mid: [0.64, 0.69, 0.76],
      horizon: [0.85, 0.79, 0.77],
      glowColor: [0.96, 0.85, 0.76],
      cloudLit: [0.96, 0.93, 0.91],
      cloudShadow: [0.64, 0.68, 0.76],
      sunPos: [0.24, 0.24],
      glowStrength: 0.42,
      starStrength: 0.0,
      cloudCover: 0.48,
    },
    midday: {
      theme: 'light',
      label: '晴岚午空',
      hour: 12.5,
      zenith: [0.45, 0.57, 0.69],
      mid: [0.58, 0.67, 0.75],
      horizon: [0.74, 0.79, 0.83],
      glowColor: [0.94, 0.95, 0.94],
      cloudLit: [0.97, 0.98, 0.99],
      cloudShadow: [0.63, 0.71, 0.78],
      sunPos: [0.52, 0.66],
      glowStrength: 0.26,
      starStrength: 0.0,
      cloudCover: 0.44,
    },
    golden: {
      theme: 'light',
      label: '暖金暮光',
      hour: 17.5,
      zenith: [0.45, 0.54, 0.65],
      mid: [0.61, 0.66, 0.72],
      horizon: [0.84, 0.78, 0.71],
      glowColor: [0.97, 0.84, 0.69],
      cloudLit: [0.97, 0.92, 0.87],
      cloudShadow: [0.61, 0.65, 0.72],
      sunPos: [0.76, 0.28],
      glowStrength: 0.44,
      starStrength: 0.0,
      cloudCover: 0.52,
    },
    dusk: {
      theme: 'dark',
      label: '黄昏晚霞',
      hour: 19.2,
      zenith: [0.085, 0.11, 0.17],
      mid: [0.145, 0.185, 0.265],
      horizon: [0.31, 0.27, 0.33],
      glowColor: [0.68, 0.46, 0.42],
      cloudLit: [0.48, 0.42, 0.47],
      cloudShadow: [0.11, 0.14, 0.21],
      sunPos: [0.76, 0.18],
      glowStrength: 0.38,
      starStrength: 0.28,
      cloudCover: 0.5,
    },
    twilight: {
      theme: 'dark',
      label: '深蓝暮色',
      hour: 21.0,
      zenith: [0.075, 0.1, 0.148],
      mid: [0.12, 0.16, 0.23],
      horizon: [0.23, 0.275, 0.345],
      glowColor: [0.42, 0.48, 0.62],
      cloudLit: [0.32, 0.38, 0.48],
      cloudShadow: [0.095, 0.125, 0.185],
      sunPos: [0.72, 0.44],
      glowStrength: 0.24,
      starStrength: 0.58,
      cloudCover: 0.42,
    },
    midnight: {
      theme: 'dark',
      label: '静谧星空',
      hour: 23.5,
      zenith: [0.055, 0.078, 0.122],
      mid: [0.095, 0.135, 0.205],
      horizon: [0.175, 0.225, 0.305],
      glowColor: [0.46, 0.56, 0.72],
      cloudLit: [0.26, 0.33, 0.43],
      cloudShadow: [0.075, 0.105, 0.16],
      sunPos: [0.64, 0.62],
      glowStrength: 0.22,
      starStrength: 0.88,
      cloudCover: 0.34,
    },
  };

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function lerpVec(a, b, t) {
    return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  }

  function blend(a, b, t, label, theme) {
    const k = Math.max(0, Math.min(1, t));
    return {
      theme,
      label,
      zenith: lerpVec(a.zenith, b.zenith, k),
      mid: lerpVec(a.mid, b.mid, k),
      horizon: lerpVec(a.horizon, b.horizon, k),
      glowColor: lerpVec(a.glowColor, b.glowColor, k),
      cloudLit: lerpVec(a.cloudLit, b.cloudLit, k),
      cloudShadow: lerpVec(a.cloudShadow, b.cloudShadow, k),
      sunPos: [lerp(a.sunPos[0], b.sunPos[0], k), lerp(a.sunPos[1], b.sunPos[1], k)],
      glowStrength: lerp(a.glowStrength, b.glowStrength, k),
      starStrength: lerp(a.starStrength, b.starStrength, k),
      cloudCover: lerp(a.cloudCover, b.cloudCover, k),
    };
  }

  function resolvePaletteByHour(hour) {
    const h = ((hour % 24) + 24) % 24;
    if (h >= 5.5 && h < 8.5) {
      return blend(PALETTES.dawn, PALETTES.midday, (h - 5.5) / 3, '拂晓微光', 'light');
    }
    if (h >= 8.5 && h < 15.5) {
      return blend(PALETTES.midday, PALETTES.golden, Math.max(0, (h - 12) / 7), '晴岚午空', 'light');
    }
    if (h >= 15.5 && h < 18.5) {
      return blend(PALETTES.midday, PALETTES.golden, (h - 15.5) / 3, '暖金暮光', 'light');
    }
    if (h >= 18.5 && h < 20.5) {
      return blend(PALETTES.dusk, PALETTES.twilight, (h - 18.5) / 2, '黄昏晚霞', 'dark');
    }
    if (h >= 20.5 && h < 22.5) {
      return blend(PALETTES.twilight, PALETTES.midnight, (h - 20.5) / 2, '深蓝暮色', 'dark');
    }
    if (h >= 22.5 || h < 4.5) {
      return { ...PALETTES.midnight, label: '静谧星空', theme: 'dark' };
    }
    return blend(PALETTES.midnight, PALETTES.dusk, (h - 4.5) / 1.0, '破晓星幕', 'dark');
  }

  function createSkyEngine(canvas) {
    let target = { ...PALETTES.dusk };
    let current = {
      zenith: [...target.zenith],
      mid: [...target.mid],
      horizon: [...target.horizon],
      glowColor: [...target.glowColor],
      cloudLit: [...target.cloudLit],
      cloudShadow: [...target.cloudShadow],
      sunPos: [...target.sunPos],
      glowStrength: target.glowStrength,
      starStrength: target.starStrength,
      cloudCover: target.cloudCover,
    };

    const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let gl = null;
    let program = null;
    let uniforms = null;
    let webglActive = false;

    try {
      gl = canvas.getContext('webgl', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'low-power',
      });
    } catch {
      gl = null;
    }

    if (gl) {
      const compile = (type, src) => {
        const sh = gl.createShader(type);
        if (!sh) return null;
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          gl.deleteShader(sh);
          return null;
        }
        return sh;
      };
      const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
      const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
      if (vs && fs) {
        program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
          const buf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.bufferData(
            gl.ARRAY_BUFFER,
            new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
            gl.STATIC_DRAW
          );
          const posLoc = gl.getAttribLocation(program, 'aPosition');
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
          gl.useProgram(program);
          uniforms = {
            uResolution: gl.getUniformLocation(program, 'uResolution'),
            uTime: gl.getUniformLocation(program, 'uTime'),
            uZenith: gl.getUniformLocation(program, 'uZenith'),
            uMid: gl.getUniformLocation(program, 'uMid'),
            uHorizon: gl.getUniformLocation(program, 'uHorizon'),
            uGlowColor: gl.getUniformLocation(program, 'uGlowColor'),
            uCloudLit: gl.getUniformLocation(program, 'uCloudLit'),
            uCloudShadow: gl.getUniformLocation(program, 'uCloudShadow'),
            uSunPos: gl.getUniformLocation(program, 'uSunPos'),
            uGlowStrength: gl.getUniformLocation(program, 'uGlowStrength'),
            uStarStrength: gl.getUniformLocation(program, 'uStarStrength'),
            uCloudCover: gl.getUniformLocation(program, 'uCloudCover'),
            uWindFactor: gl.getUniformLocation(program, 'uWindFactor'),
          };
          webglActive = true;
          document.documentElement.classList.add('webgl-sky-active');
        }
      }
    }

    function resize() {
      if (!webglActive || !gl) return;
      const scale = Math.min(window.devicePixelRatio || 1, 1.25) * 0.65;
      const w = Math.max(2, Math.floor(window.innerWidth * scale));
      const h = Math.max(2, Math.floor(window.innerHeight * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    }

    resize();
    window.addEventListener('resize', resize, { passive: true });

    let startTs = performance.now();
    let lastTs = startTs;

    function step(now) {
      if (!webglActive || !gl || !uniforms) return;
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      const k = 1 - Math.exp(-dt * 4.5);

      current.zenith = lerpVec(current.zenith, target.zenith, k);
      current.mid = lerpVec(current.mid, target.mid, k);
      current.horizon = lerpVec(current.horizon, target.horizon, k);
      current.glowColor = lerpVec(current.glowColor, target.glowColor, k);
      current.cloudLit = lerpVec(current.cloudLit, target.cloudLit, k);
      current.cloudShadow = lerpVec(current.cloudShadow, target.cloudShadow, k);
      current.sunPos = [
        lerp(current.sunPos[0], target.sunPos[0], k),
        lerp(current.sunPos[1], target.sunPos[1], k),
      ];
      current.glowStrength = lerp(current.glowStrength, target.glowStrength, k);
      current.starStrength = lerp(current.starStrength, target.starStrength, k);
      current.cloudCover = lerp(current.cloudCover, target.cloudCover, k);

      const elapsed = reducedMotion ? 18.0 : (now - startTs) / 1000;

      gl.uniform2f(uniforms.uResolution, canvas.width, canvas.height);
      gl.uniform1f(uniforms.uTime, elapsed);
      gl.uniform3fv(uniforms.uZenith, current.zenith);
      gl.uniform3fv(uniforms.uMid, current.mid);
      gl.uniform3fv(uniforms.uHorizon, current.horizon);
      gl.uniform3fv(uniforms.uGlowColor, current.glowColor);
      gl.uniform3fv(uniforms.uCloudLit, current.cloudLit);
      gl.uniform3fv(uniforms.uCloudShadow, current.cloudShadow);
      gl.uniform2fv(uniforms.uSunPos, current.sunPos);
      gl.uniform1f(uniforms.uGlowStrength, current.glowStrength);
      gl.uniform1f(uniforms.uStarStrength, current.starStrength);
      gl.uniform1f(uniforms.uCloudCover, current.cloudCover);
      gl.uniform1f(uniforms.uWindFactor, 1.0);

      gl.drawArrays(gl.TRIANGLES, 0, 6);

      if (!reducedMotion) {
        requestAnimationFrame(step);
      }
    }

    if (webglActive) {
      requestAnimationFrame(step);
    }

    function applyTheme(theme) {
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }

    return {
      presets: PALETTES,
      setPreset(name) {
        const p = PALETTES[name];
        if (!p) return null;
        target = { ...p };
        applyTheme(p.theme);
        if (reducedMotion && webglActive) {
          current = { ...target };
          step(performance.now());
        }
        return p;
      },
      setHour(hour) {
        const p = resolvePaletteByHour(hour);
        target = p;
        applyTheme(p.theme);
        if (reducedMotion && webglActive) {
          current = { ...target };
          step(performance.now());
        }
        return p;
      },
    };
  }

  window.M3SkyEngine = {
    create: createSkyEngine,
    resolvePaletteByHour,
    PALETTES,
  };
})();
