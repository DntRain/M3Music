import { useEffect, useRef, useState } from 'react';
import {
  getCurrentLocalHour,
  resolveSkyPalette,
  type SkyPalette,
  type SkyTimeMode,
  type SkyWeatherSnapshot,
} from '../lib/sky';

interface HarkSkyCanvasProps {
  enabled: boolean;
  theme: 'dark' | 'light';
  timeMode: SkyTimeMode;
  weather: SkyWeatherSnapshot | null;
  onActiveChange?: (active: boolean) => void;
}

const VERTEX_SHADER = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

// Hark-inspired atmospheric sky fragment shader:
// - 3-stop Rayleigh/Mie atmospheric gradient
// - Soft sun/moon halo + horizon glow
// - Dual-layer perspective-projected FBM clouds (cumulus deck + high cirrus wisps)
// - Subtle night stars occluded by clouds
// - Triangular film dithering to eliminate 8-bit banding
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

float fbm4(vec2 p) {
  float v = 0.0;
  float a = 0.54;
  for (int i = 0; i < 4; i++) {
    v += a * valueNoise(p);
    p = ROT * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

float fbm2(vec2 p) {
  float v = 0.58 * valueNoise(p);
  p = ROT * p * 2.12 + vec2(9.2, 13.4);
  v += 0.30 * valueNoise(p);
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

  // 1. Atmospheric 3-stop vertical sky gradient (smooth horizon -> mid -> zenith)
  float h = clamp(uv.y, 0.0, 1.0);
  vec3 skyLow = mix(uHorizon, uMid, smoothstep(0.0, 0.46, h));
  vec3 sky = mix(skyLow, uZenith, smoothstep(0.28, 0.96, h));

  // Subtle horizontal atmospheric breadth
  float sideShade = 1.0 - 0.045 * pow(abs(uv.x - 0.5) * 2.0, 2.0);
  sky *= sideShade;

  // 2. Soft sun / moon atmospheric scattering glow
  vec2 aspectUv = vec2((uv.x - uSunPos.x) * aspect, uv.y - uSunPos.y);
  float sunDist = length(aspectUv);
  float broadHalo = exp(-sunDist * 2.15) * uGlowStrength * 0.62;
  float coreHalo = exp(-sunDist * 6.8) * uGlowStrength * 0.36;
  float horizonBand = exp(-abs(uv.y - 0.14) * 5.2) * exp(-abs(uv.x - uSunPos.x) * 1.65) * uGlowStrength * 0.42;
  sky += uGlowColor * (broadHalo + coreHalo + horizonBand);

  // 3. Perspective-projected sky plane for tranquil drifting clouds
  float skyDepth = 0.36 + pow(h, 0.78) * 1.45;
  vec2 plane = vec2((uv.x - 0.5) * aspect / skyDepth, (h + 0.14) / skyDepth);

  float drift = uTime * 0.014 * uWindFactor;

  // Domain-warped soft cumulus layer
  vec2 warp = vec2(
    fbm2(plane * 0.85 + vec2(drift * 0.7, 2.3)),
    fbm2(plane * 0.85 + vec2(-drift * 0.45, 7.1))
  );
  vec2 cloudCoord = plane * 1.35 + (warp - 0.5) * 0.72 + vec2(drift, drift * 0.12);
  float baseNoise = fbm4(cloudCoord);

  // Cloud density controlled smoothly by weather cloudCover (0..1)
  float cover = clamp(uCloudCover, 0.12, 0.90);
  float threshold = mix(0.66, 0.34, cover);
  float cloudMask = smoothstep(threshold, threshold + 0.32, baseNoise);

  // Directional soft lighting on cloud ridge toward sun/moon
  vec2 lightDir = normalize(uSunPos - vec2(0.5, 0.35) + vec2(0.001));
  float litSample = fbm2(cloudCoord + lightDir * 0.18);
  float ridgeLight = clamp((baseNoise - litSample) * 1.85 + 0.58, 0.0, 1.0);

  // Secondary high wispy cirrus veil
  vec2 cirrusCoord = vec2(plane.x * 2.1 + drift * 1.35, plane.y * 0.95 - drift * 0.15);
  float cirrusNoise = fbm2(cirrusCoord + warp * 0.35);
  float cirrusMask = smoothstep(0.56, 0.86, cirrusNoise) * 0.34 * mix(0.65, 1.1, cover);

  // Fade clouds gracefully near horizon haze so edges never feel harsh
  float horizonFade = smoothstep(0.02, 0.28, h) * (1.0 - smoothstep(0.92, 1.04, h) * 0.3);
  cloudMask *= horizonFade;
  cirrusMask *= smoothstep(0.12, 0.48, h);

  // Paint clouds with soft watercolor lighting
  vec3 cloudColor = mix(uCloudShadow, uCloudLit, ridgeLight);
  // Subtle warm/cool sun silver-lining near halo
  cloudColor = mix(cloudColor, mix(uCloudLit, uGlowColor, 0.52), clamp(broadHalo * 1.4, 0.0, 0.55));

  // Blend cirrus then cumulus softly into sky
  vec3 cirrusColor = mix(uCloudLit, uGlowColor, 0.22);
  sky = mix(sky, cirrusColor, cirrusMask * 0.46);
  sky = mix(sky, cloudColor, cloudMask * mix(0.42, 0.66, cover));

  // 4. Subtle night stars in upper sky (occluded softly by clouds)
  if (uStarStrength > 0.01) {
    vec2 starUv = vec2(uv.x * aspect, uv.y);
    float s1 = starLayer(starUv, 34.0, uTime, 1.0);
    float s2 = starLayer(starUv + vec2(0.37, 0.19), 58.0, uTime, 41.0) * 0.72;
    float altitudeMask = smoothstep(0.24, 0.76, h);
    float cloudOcclusion = 1.0 - clamp(cloudMask * 0.92 + cirrusMask * 0.5, 0.0, 0.95);
    float stars = (s1 + s2) * altitudeMask * cloudOcclusion * uStarStrength;
    sky += vec3(0.86, 0.91, 1.0) * stars * 0.82;
  }

  // 5. Gentle horizon mist veil for Hark serenity
  float mist = exp(-h * 4.4) * 0.14;
  sky = mix(sky, mix(uHorizon, uGlowColor, 0.28), mist);

  // 6. Micro triangular dither to eliminate 8-bit color banding
  float dither = (hash21(gl_FragCoord.xy + fract(uTime * 0.01)) - 0.5) / 160.0;
  sky = clamp(sky + dither, 0.0, 1.0);

  gl_FragColor = vec4(sky, 1.0);
}
`;

const SOFTWARE_RENDERER_RE =
  /swiftshader|llvmpipe|softpipe|mesa offscreen|microsoft basic render/i;

function isSoftwareRenderer(gl: WebGLRenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const unmasked = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      if (SOFTWARE_RENDERER_RE.test(unmasked)) return true;
    }
    const renderer = String(gl.getParameter(gl.RENDERER) || '');
    return SOFTWARE_RENDERER_RE.test(renderer);
  } catch {
    return false;
  }
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl: WebGLRenderingContext): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

interface UniformState {
  zenith: [number, number, number];
  mid: [number, number, number];
  horizon: [number, number, number];
  glowColor: [number, number, number];
  cloudLit: [number, number, number];
  cloudShadow: [number, number, number];
  sunPos: [number, number];
  glowStrength: number;
  starStrength: number;
  cloudCover: number;
  windFactor: number;
}

function paletteToUniformState(
  palette: SkyPalette,
  weather: SkyWeatherSnapshot | null,
): UniformState {
  const cloudCover =
    weather && Number.isFinite(weather.cloudCover)
      ? Math.max(0.14, Math.min(0.88, weather.cloudCover))
      : 0.42;
  const windKmh =
    weather && Number.isFinite(weather.windSpeedKmh) ? weather.windSpeedKmh : 9;
  const windFactor = Math.max(0.45, Math.min(2.1, 0.55 + windKmh / 24));

  return {
    zenith: [...palette.zenith],
    mid: [...palette.mid],
    horizon: [...palette.horizon],
    glowColor: [...palette.glowColor],
    cloudLit: [...palette.cloudLit],
    cloudShadow: [...palette.cloudShadow],
    sunPos: [...palette.sunPos],
    glowStrength: palette.glowStrength,
    starStrength: palette.starStrength,
    cloudCover,
    windFactor,
  };
}

function approachState(cur: UniformState, target: UniformState, alpha: number): number {
  let maxDelta = 0;
  const step = (a: number, b: number) => {
    const next = a + (b - a) * alpha;
    const d = Math.abs(b - next);
    if (d > maxDelta) maxDelta = d;
    return next;
  };
  for (let i = 0; i < 3; i++) {
    cur.zenith[i] = step(cur.zenith[i], target.zenith[i]);
    cur.mid[i] = step(cur.mid[i], target.mid[i]);
    cur.horizon[i] = step(cur.horizon[i], target.horizon[i]);
    cur.glowColor[i] = step(cur.glowColor[i], target.glowColor[i]);
    cur.cloudLit[i] = step(cur.cloudLit[i], target.cloudLit[i]);
    cur.cloudShadow[i] = step(cur.cloudShadow[i], target.cloudShadow[i]);
  }
  cur.sunPos[0] = step(cur.sunPos[0], target.sunPos[0]);
  cur.sunPos[1] = step(cur.sunPos[1], target.sunPos[1]);
  cur.glowStrength = step(cur.glowStrength, target.glowStrength);
  cur.starStrength = step(cur.starStrength, target.starStrength);
  cur.cloudCover = step(cur.cloudCover, target.cloudCover);
  cur.windFactor = step(cur.windFactor, target.windFactor);
  return maxDelta;
}

export function HarkSkyCanvas({
  enabled,
  theme,
  timeMode,
  weather,
  onActiveChange,
}: HarkSkyCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);

  const targetRef = useRef<UniformState>(
    paletteToUniformState(
      resolveSkyPalette(getCurrentLocalHour(), theme, timeMode),
      weather,
    ),
  );
  const themeRef = useRef(theme);
  const timeModeRef = useRef(timeMode);
  const weatherRef = useRef(weather);
  const onActiveChangeRef = useRef(onActiveChange);
  onActiveChangeRef.current = onActiveChange;

  const wakeRenderRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    themeRef.current = theme;
    timeModeRef.current = timeMode;
    weatherRef.current = weather;
    const palette = resolveSkyPalette(getCurrentLocalHour(), theme, timeMode);
    targetRef.current = paletteToUniformState(palette, weather);
    wakeRenderRef.current?.();
  }, [theme, timeMode, weather]);

  useEffect(() => {
    if (!enabled) {
      setReady(false);
      onActiveChangeRef.current?.(false);
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
      preserveDrawingBuffer: false,
    });

    if (!gl || isSoftwareRenderer(gl)) {
      setReady(false);
      onActiveChangeRef.current?.(false);
      return;
    }

    const program = createProgram(gl);
    if (!program) {
      setReady(false);
      onActiveChangeRef.current?.(false);
      return;
    }

    const buffer = gl.createBuffer();
    if (!buffer) {
      gl.deleteProgram(program);
      setReady(false);
      onActiveChangeRef.current?.(false);
      return;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    // Single fullscreen triangle
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );

    const aPos = gl.getAttribLocation(program, 'aPosition');
    gl.useProgram(program);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const loc = {
      resolution: gl.getUniformLocation(program, 'uResolution'),
      time: gl.getUniformLocation(program, 'uTime'),
      zenith: gl.getUniformLocation(program, 'uZenith'),
      mid: gl.getUniformLocation(program, 'uMid'),
      horizon: gl.getUniformLocation(program, 'uHorizon'),
      glowColor: gl.getUniformLocation(program, 'uGlowColor'),
      cloudLit: gl.getUniformLocation(program, 'uCloudLit'),
      cloudShadow: gl.getUniformLocation(program, 'uCloudShadow'),
      sunPos: gl.getUniformLocation(program, 'uSunPos'),
      glowStrength: gl.getUniformLocation(program, 'uGlowStrength'),
      starStrength: gl.getUniformLocation(program, 'uStarStrength'),
      cloudCover: gl.getUniformLocation(program, 'uCloudCover'),
      windFactor: gl.getUniformLocation(program, 'uWindFactor'),
    };

    const currentState: UniformState = paletteToUniformState(
      resolveSkyPalette(
        getCurrentLocalHour(),
        themeRef.current,
        timeModeRef.current,
      ),
      weatherRef.current,
    );
    targetRef.current = paletteToUniformState(
      resolveSkyPalette(
        getCurrentLocalHour(),
        themeRef.current,
        timeModeRef.current,
      ),
      weatherRef.current,
    );

    let disposed = false;
    let rafId = 0;
    let driftTimer = 0;
    let resumeTimer = 0;
    let lastClockRefreshMs = performance.now();
    let lastFrameMs = performance.now();
    let simTime = (getCurrentLocalHour() * 31.7) % 1000;
    let inputHoldUntil = 0;
    let needsImmediatePaint = true;
    let firstFramePainted = false;

    const reducedMotionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = reducedMotionMq.matches;

    const clearTimers = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (driftTimer) {
        window.clearTimeout(driftTimer);
        driftTimer = 0;
      }
      if (resumeTimer) {
        window.clearTimeout(resumeTimer);
        resumeTimer = 0;
      }
    };

    const resize = () => {
      if (disposed) return;
      const rect = canvas.getBoundingClientRect();
      // Sky clouds are ultra-soft: compact backing buffer upscaled bilinearly by GPU cuts fragment work ~6-10x
      const scale = Math.min(window.devicePixelRatio || 1, 1) * 0.42;
      const w = Math.max(1, Math.min(640, Math.round(rect.width * scale)));
      const h = Math.max(1, Math.min(400, Math.round(rect.height * scale)));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
        needsImmediatePaint = true;
      }
    };

    const drawFrame = () => {
      gl.useProgram(program);
      gl.uniform2f(loc.resolution, canvas.width, canvas.height);
      gl.uniform1f(loc.time, simTime);
      gl.uniform3fv(loc.zenith, currentState.zenith);
      gl.uniform3fv(loc.mid, currentState.mid);
      gl.uniform3fv(loc.horizon, currentState.horizon);
      gl.uniform3fv(loc.glowColor, currentState.glowColor);
      gl.uniform3fv(loc.cloudLit, currentState.cloudLit);
      gl.uniform3fv(loc.cloudShadow, currentState.cloudShadow);
      gl.uniform2fv(loc.sunPos, currentState.sunPos);
      gl.uniform1f(loc.glowStrength, currentState.glowStrength);
      gl.uniform1f(loc.starStrength, currentState.starStrength);
      gl.uniform1f(loc.cloudCover, currentState.cloudCover);
      gl.uniform1f(loc.windFactor, currentState.windFactor);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (!firstFramePainted) {
        firstFramePainted = true;
        setReady(true);
        onActiveChangeRef.current?.(true);
      }
    };

    const scheduleFrame = () => {
      if (disposed || document.hidden || rafId !== 0) return;
      if (driftTimer) {
        window.clearTimeout(driftTimer);
        driftTimer = 0;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    // Pace calm sky drift via setTimeout (~4.5fps) instead of spinning 60-144Hz rAF callbacks
    const scheduleNextDrift = (delayMs = 220) => {
      if (disposed || document.hidden || reducedMotion || driftTimer !== 0) return;
      driftTimer = window.setTimeout(() => {
        driftTimer = 0;
        scheduleFrame();
      }, delayMs);
    };

    const tick = (nowMs: number) => {
      rafId = 0;
      if (disposed || document.hidden) return;

      // Refresh real-time clock palette every 30s
      if (nowMs - lastClockRefreshMs > 30_000) {
        lastClockRefreshMs = nowMs;
        const nextPalette = resolveSkyPalette(
          getCurrentLocalHour(),
          themeRef.current,
          timeModeRef.current,
        );
        targetRef.current = paletteToUniformState(nextPalette, weatherRef.current);
      }

      const elapsedMs = nowMs - lastFrameMs;
      const inInputHold = nowMs < inputHoldUntil;

      // Check if we are mid-transition (e.g. Dark <-> Light theme crossfade)
      const dtSec = Math.min(0.1, Math.max(0.001, elapsedMs / 1000));
      const interpAlpha = 1 - Math.exp(-dtSec * 3.2);
      const remainingDelta = approachState(
        currentState,
        targetRef.current,
        needsImmediatePaint && !firstFramePainted ? 1 : interpAlpha,
      );
      const isTransitioning = remainingDelta > 0.0012;

      if (needsImmediatePaint || isTransitioning) {
        if (!inInputHold && !reducedMotion && elapsedMs > 0) {
          simTime += Math.min(0.08, elapsedMs / 1000);
        }
        lastFrameMs = nowMs;
        needsImmediatePaint = false;
        drawFrame();
        if (isTransitioning) {
          scheduleFrame();
        } else if (!reducedMotion && !inInputHold) {
          scheduleNextDrift(220);
        }
        return;
      }

      if (reducedMotion) {
        return;
      }

      if (inInputHold) {
        // Hark 2.2s Input-Hold GPU Gate: sleep completely until hold expires
        if (!resumeTimer) {
          const waitMs = Math.max(100, inputHoldUntil - nowMs + 40);
          resumeTimer = window.setTimeout(() => {
            resumeTimer = 0;
            lastFrameMs = performance.now();
            scheduleFrame();
          }, waitMs);
        }
        return;
      }

      simTime += Math.min(0.25, Math.max(0.016, elapsedMs / 1000));
      lastFrameMs = nowMs;
      drawFrame();
      scheduleNextDrift(220);
    };

    // Hark 2.2-second Input-Hold GPU Gate: pause cloud animation completely during active typing/scrolling/clicking
    const handleUserInput = () => {
      if (disposed || reducedMotion) return;
      inputHoldUntil = performance.now() + 2200;
      if (driftTimer) {
        window.clearTimeout(driftTimer);
        driftTimer = 0;
      }
      if (!resumeTimer) {
        resumeTimer = window.setTimeout(() => {
          resumeTimer = 0;
          if (!disposed && !document.hidden && performance.now() >= inputHoldUntil) {
            lastFrameMs = performance.now();
            scheduleFrame();
          } else if (!disposed && !document.hidden) {
            handleUserInput();
          }
        }, 2250);
      }
    };

    const handleVisibilityChange = () => {
      if (disposed) return;
      if (document.hidden) {
        clearTimers();
      } else {
        lastFrameMs = performance.now();
        needsImmediatePaint = true;
        scheduleFrame();
      }
    };

    const handleReducedMotionChange = () => {
      reducedMotion = reducedMotionMq.matches;
      needsImmediatePaint = true;
      lastFrameMs = performance.now();
      scheduleFrame();
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      disposed = true;
      clearTimers();
      setReady(false);
      onActiveChangeRef.current?.(false);
    };

    wakeRenderRef.current = () => {
      if (disposed) return;
      needsImmediatePaint = true;
      lastFrameMs = performance.now();
      scheduleFrame();
    };

    const ro = new ResizeObserver(() => {
      resize();
      scheduleFrame();
    });
    ro.observe(canvas);

    resize();
    scheduleFrame();

    window.addEventListener('keydown', handleUserInput, { passive: true });
    window.addEventListener('wheel', handleUserInput, { passive: true });
    window.addEventListener('scroll', handleUserInput, {
      passive: true,
      capture: true,
    });
    window.addEventListener('pointerdown', handleUserInput, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    reducedMotionMq.addEventListener('change', handleReducedMotionChange);
    canvas.addEventListener('webglcontextlost', handleContextLost);

    return () => {
      disposed = true;
      wakeRenderRef.current = null;
      clearTimers();
      ro.disconnect();
      window.removeEventListener('keydown', handleUserInput);
      window.removeEventListener('wheel', handleUserInput);
      window.removeEventListener('scroll', handleUserInput, true);
      window.removeEventListener('pointerdown', handleUserInput);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      reducedMotionMq.removeEventListener('change', handleReducedMotionChange);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full z-0 transition-opacity duration-700 ease-out ${
        ready ? 'opacity-100' : 'opacity-0'
      }`}
    />
  );
}
