// Register the animation engine in dependency order. The music player owns
// travel and rest, so the global pointer controller stays detached.
import '../vendor/cat-cursor/pose.js';
import '../vendor/cat-cursor/clips.js';
import '../vendor/cat-cursor/rig.js';

type Pose = {
  root: { yaw: number };
  head: { yaw: number; pitch: number; roll: number };
  eyes: { lookX: number; lookY: number; happy: number };
  fx: { hearts: number; phase: number; impactL: number; impactR: number };
};
type Reaction = 'pawLeft' | 'pawRight' | 'pawBoth' | 'purr360';
type Clip = { duration: number; pose: (phase: number, heading?: number) => Pose };
const { CatClips, CatPose, CatRig } = globalThis as typeof globalThis & {
  CatClips: {
    clips: Record<Reaction | 'idle' | 'sit' | 'lieDown', Clip> & {
      walk: Clip & { strideLength: number };
    };
  };
  CatPose: { lerp: (from: Pose, to: Pose, amount: number) => Pose };
  CatRig: {
    draw: (
      ctx: CanvasRenderingContext2D,
      pose: Pose,
      opts: { x: number; y: number; scale: number; coat: 'black' },
    ) => void;
  };
};

const { walk, idle, sit, lieDown } = CatClips.clips;
const SPEED = walk.strideLength / walk.duration;
const HERO = -Math.PI / 4;
const TURN = 0.44;
// The first key after standing in the original lieDown clip is the seated pose.
const SIT_KEY = 0.26;
const SEATED = TURN + SIT_KEY * lieDown.duration;
const smooth = (x: number) => x * x * (3 - 2 * x);

export function createCatMotion(playing: boolean) {
  let position = playing ? 0.5 : 0.85;
  let direction = -1;
  let stride = 0;
  let transition = playing ? SEATED : 0;
  let rest = 0;
  let sitTime = 0;

  // Keep the same pose when play/pause reverses partway through a transition.
  function sample() {
    if (transition === SEATED) {
      const pose = sit.pose(sitTime / sit.duration);
      pose.root.yaw = HERO;
      return pose;
    }
    if (transition >= TURN) {
      const phase = (transition - TURN) / lieDown.duration;
      const blend = smooth(phase / SIT_KEY);
      const pose = CatPose.lerp(
        lieDown.pose(phase),
        sit.pose(sitTime / sit.duration),
        blend ** 4,
      );
      pose.root.yaw = HERO;
      return pose;
    }
    const t = smooth(transition / TURN);
    const walking = walk.pose(stride);
    const pose = t === 0 ? walking : CatPose.lerp(walking, idle.pose(0), t);
    pose.root.yaw = ((direction * Math.PI) / 2) * (1 - t) + HERO * t;
    return pose;
  }

  // Travel is measured in rig units. One cycle advances exactly one original
  // stride, independent of the rail width, display scale and refresh rate.
  return (dt: number, travel: number, playing: boolean, reduced = false) => {
    const atEnd = position === (direction < 0 ? 0 : 1);
    if (reduced || travel <= 0) {
      transition = SEATED;
      sitTime = 0;
    } else if (playing || atEnd) {
      transition = Math.min(SEATED, transition + dt);
      if (transition === SEATED && atEnd && !playing) {
        rest += dt;
        if (rest >= 1.6) {
          direction *= -1;
          rest = 0;
        }
      }
    } else if (transition > 0) {
      transition = Math.max(0, transition - dt);
    } else {
      const end = direction < 0 ? 0 : 1;
      const remaining = Math.abs(end - position) * travel;
      const distance = Math.min(dt * SPEED, remaining);
      position = distance === remaining ? end : position + (direction * distance) / travel;
      stride = (stride + distance / walk.strideLength) % 1;
    }
    if (!reduced && transition === SEATED) sitTime = (sitTime + dt) % sit.duration;
    const pose = sample();
    return { pose, offset: position * Math.max(0, travel) };
  };
}

// Pointer gestures are local to the cat. Freeze the walk cycle during a
// reaction so the cat returns to the exact place where it was touched.
export function createInteractiveCat(playing: boolean) {
  const move = createCatMotion(playing);
  let target: { x: number; y: number } | null = null;
  let focus = 0,
    x = 0,
    y = 0;
  let reaction: { name: Reaction; time: number; from?: Pose } | null = null;
  let lastPose: Pose | undefined;
  let stroke = 0,
    turns = 0,
    lastStroke = 0;

  function react(name: Reaction) {
    if (reaction?.name === 'purr360') return;
    reaction = { name, time: 0, from: lastPose };
    turns = stroke = 0;
  }

  function look(px: number, py: number, now: number) {
    target = { x: px, y: py };
    // Count deliberate alternating passes over the head, ignoring jitter.
    if (py > 0.25 || now - lastStroke > 850) turns = stroke = 0;
    if (py > 0.25 || Math.abs(px) < 0.22 || Math.sign(px) === stroke) return false;
    stroke = Math.sign(px);
    lastStroke = now;
    if (++turns < 3) return false;
    react('purr360');
    return true;
  }

  function leave() {
    target = null;
    turns = stroke = 0;
  }

  function advance(dt: number, travel: number, playing: boolean, reduced: boolean) {
    if (reduced) {
      focus = 0;
      leave();
      reaction = null;
      return move(0, travel, playing, true);
    }
    const k = 1 - Math.exp(-dt * 14);
    focus += ((target ? 1 : 0) - focus) * k;
    if (!target && focus < 0.01) focus = 0;
    if (target) {
      x += (target.x - x) * k;
      y += (target.y - y) * k;
    }
    const paused = reaction || (!playing && focus > 0);
    const base = move(paused ? 0 : dt, travel, playing);
    let pose = base.pose;
    if (focus > 0) {
      if (!playing) {
        const attentive = idle.pose(0);
        attentive.root.yaw = HERO;
        pose = CatPose.lerp(pose, attentive, focus);
      }
      pose.head.yaw += (0.35 + 0.5 * x) * focus;
      pose.head.pitch += 0.24 * y * focus;
      pose.head.roll -= 0.12 * x * focus;
      pose.eyes.lookX = x * focus;
      pose.eyes.lookY = y * focus;
    }
    if (reaction) {
      const { name, from } = reaction;
      const clip = CatClips.clips[name];
      const heading = name === 'pawRight' ? -HERO : name === 'pawBoth' ? 0 : HERO;
      const lead = name === 'purr360' ? 0.2 : 0.09;
      const elapsed = (reaction.time += dt) - lead;
      const phase = Math.max(0, Math.min(1, elapsed / clip.duration));
      const action = clip.pose(phase, heading);
      action.root.yaw += heading;
      if (elapsed < 0) {
        pose = CatPose.lerp(from ?? pose, action, smooth(reaction.time / lead));
      } else if (elapsed < clip.duration) {
        pose = action;
      } else {
        const blend = Math.min(1, (elapsed - clip.duration) / 0.22);
        if (blend === 1) reaction = null;
        else pose = CatPose.lerp(action, pose, smooth(blend));
      }
    }
    lastPose = pose;
    return { pose, offset: base.offset };
  }
  return { advance, look, leave, react };
}

export const CAT_WIDTH = 144;
// Keep the extra space for floating hearts and paw impacts outside the hit area.
export const CAT_HEIGHT = 164;

export function drawCat(ctx: CanvasRenderingContext2D, pose: Pose) {
  ctx.clearRect(0, 0, CAT_WIDTH, CAT_HEIGHT);
  // The projected near paws sit farther below the origin in the three-quarter view.
  const floor = 135 - 6 * Math.abs(Math.cos(pose.root.yaw));
  CatRig.draw(ctx, pose, { x: CAT_WIDTH / 2, y: floor, scale: 1, coat: 'black' });
}
