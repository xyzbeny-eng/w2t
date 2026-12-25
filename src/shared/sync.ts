import type { RoomPlaybackState } from './types';

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const HARD_SEEK_THRESHOLD_SEC = 1.75;
export const SOFT_DRIFT_THRESHOLD_SEC = 0.35;

export function normalizeRoomCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

export function generateRoomCode(length = 6): string {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return code;
}

/**
 * Computes the expected authoritative playback timestamp on a client given
 * the server's clock offset (`serverNowMs - localNowMs`).
 */
export function computeExpectedTime(
  playback: RoomPlaybackState,
  serverNowMs: number,
  durationSec?: number,
): number {
  const safeBase = Math.max(0, Number.isFinite(playback.positionSec) ? playback.positionSec : 0);
  if (!playback.isPlaying) {
    return durationSec && durationSec > 0 ? Math.min(safeBase, durationSec) : safeBase;
  }
  const elapsedSec = Math.max(0, (serverNowMs - playback.updatedAtMs) / 1000);
  const projected = safeBase + elapsedSec * (playback.playbackRate || 1);
  if (durationSec && durationSec > 0 && Number.isFinite(durationSec)) {
    return Math.min(projected, durationSec);
  }
  return projected;
}

export interface DriftCorrection {
  action: 'none' | 'rate' | 'seek';
  driftSec: number;
  targetTimeSec: number;
  recommendedRate: number;
}

/**
 * Decides whether to leave playback alone, gently nudge playbackRate to
 * absorb small jitter without audio pops, or hard-seek on larger drift.
 */
export function computeDriftCorrection(
  localTimeSec: number,
  expectedTimeSec: number,
  isPlaying: boolean,
  baseRate = 1,
): DriftCorrection {
  const driftSec = expectedTimeSec - localTimeSec;
  const absDrift = Math.abs(driftSec);

  if (absDrift >= HARD_SEEK_THRESHOLD_SEC || (!isPlaying && absDrift >= 0.4)) {
    return {
      action: 'seek',
      driftSec,
      targetTimeSec: Math.max(0, expectedTimeSec),
      recommendedRate: baseRate,
    };
  }

  if (isPlaying && absDrift >= SOFT_DRIFT_THRESHOLD_SEC) {
    const nudge = driftSec > 0 ? 1.05 : 0.95;
    return {
      action: 'rate',
      driftSec,
      targetTimeSec: Math.max(0, expectedTimeSec),
      recommendedRate: Number((baseRate * nudge).toFixed(3)),
    };
  }

  return {
    action: 'none',
    driftSec,
    targetTimeSec: Math.max(0, expectedTimeSec),
    recommendedRate: baseRate,
  };
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = s.toString().padStart(2, '0');
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${ss}`;
  }
  return `${m}:${ss}`;
}

export function formatOffset(offsetSec: number): string {
  const rounded = Math.round(offsetSec * 10) / 10;
  if (rounded === 0) return '0.0s';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}s`;
}
