import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDriftCorrection,
  computeExpectedTime,
  formatOffset,
  formatTime,
  generateRoomCode,
  normalizeRoomCode,
} from './sync';

test('normalizeRoomCode strips punctuation and uppercases', () => {
  assert.equal(normalizeRoomCode('ab-12 c!'), 'AB12C');
  assert.equal(normalizeRoomCode('abcdefghijk'), 'ABCDEFGH');
});

test('generateRoomCode returns unambiguous uppercase code', () => {
  const code = generateRoomCode(6);
  assert.equal(code.length, 6);
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
});

test('computeExpectedTime advances when playing and freezes when paused', () => {
  const base = { isPlaying: true, positionSec: 120, updatedAtMs: 1000, playbackRate: 1, version: 1 };
  assert.equal(computeExpectedTime(base, 4500), 123.5);
  assert.equal(computeExpectedTime({ ...base, isPlaying: false }, 9000), 120);
  assert.equal(computeExpectedTime(base, 50000, 130), 130);
});

test('computeDriftCorrection chooses none, rate nudge, or hard seek appropriately', () => {
  assert.equal(computeDriftCorrection(100, 100.1, true).action, 'none');

  const gentleAhead = computeDriftCorrection(100, 100.8, true);
  assert.equal(gentleAhead.action, 'rate');
  assert.equal(gentleAhead.recommendedRate, 1.05);

  const gentleBehind = computeDriftCorrection(100, 99.2, true);
  assert.equal(gentleBehind.action, 'rate');
  assert.equal(gentleBehind.recommendedRate, 0.95);

  const big = computeDriftCorrection(100, 104.5, true);
  assert.equal(big.action, 'seek');
  assert.equal(big.targetTimeSec, 104.5);

  const pausedDrift = computeDriftCorrection(100, 100.8, false);
  assert.equal(pausedDrift.action, 'seek');
});

test('formatTime and formatOffset format cleanly', () => {
  assert.equal(formatTime(65), '1:05');
  assert.equal(formatTime(3661), '1:01:01');
  assert.equal(formatTime(-5), '0:00');
  assert.equal(formatOffset(0), '0.0s');
  assert.equal(formatOffset(1.5), '+1.5s');
  assert.equal(formatOffset(-0.5), '-0.5s');
});
