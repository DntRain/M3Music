import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { SystemMediaState } from '@m3/shared';

const execFileAsync = promisify(execFile);

async function runPlayerctl(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('playerctl', args, {
    timeout: 1500,
  });
  return stdout.trim();
}

export async function getSystemMediaState(): Promise<SystemMediaState> {
  try {
    const listOut = await runPlayerctl(['-l']);
    const allPlayers = listOut
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const hasOwnM3Mpris = allPlayers.some((p) => p === 'm3' || p.startsWith('m3.'));
    const players = allPlayers.filter((p) => p !== 'm3' && !p.startsWith('m3.'));

    if (players.length === 0) {
      return {
        available: true,
        players: [],
        message: hasOwnM3Mpris
          ? 'Aoko Music 自身 MPRIS 服务已接入系统媒体键/状态栏；暂无其他外部播放器'
          : '未检测到正在运行的桌面音乐播放器 (MPRIS)',
      };
    }

    const activePlayer = players[0];
    const [status, rawMeta] = await Promise.all([
      runPlayerctl(['-p', activePlayer, 'status']).catch(() => 'Stopped'),
      runPlayerctl([
        '-p',
        activePlayer,
        'metadata',
        '--format',
        '{{title}}\t{{artist}}\t{{album}}\t{{mpris:artUrl}}\t{{mpris:length}}\t{{position}}',
      ]).catch(() => ''),
    ]);

    const [title, artist, album, artUrl, lengthUs, posUs] = rawMeta.split('\t');

    const lengthMs =
      lengthUs && Number.isFinite(Number(lengthUs))
        ? Math.round(Number(lengthUs) / 1000)
        : undefined;
    const positionMs =
      posUs && Number.isFinite(Number(posUs))
        ? Math.round(Number(posUs) / 1000)
        : undefined;

    return {
      available: true,
      players,
      activePlayer,
      status: status || 'Stopped',
      title: title || undefined,
      artist: artist || undefined,
      album: album || undefined,
      artUrl: artUrl || undefined,
      lengthMs,
      positionMs,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('No players found') || msg.includes('No player could handle')) {
      return {
        available: true,
        players: [],
        message: '当前无活跃的本机播放器实例',
      };
    }
    return {
      available: false,
      players: [],
      message: '未检测到 playerctl 或当前系统不支持 MPRIS',
    };
  }
}

export async function controlSystemMedia(
  action: 'play-pause' | 'next' | 'previous',
  player?: string,
): Promise<SystemMediaState> {
  const args = player ? ['-p', player, action] : [action];
  try {
    await runPlayerctl(args);
  } catch {
    // State query below will surface current status
  }
  return getSystemMediaState();
}
