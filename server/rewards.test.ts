import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ADMIN_USERNAME,
  formatPhpFromCentavos,
  getManilaDayKey,
  isAdminUsername,
  normalizeGcashNumber,
} from '../src/shared/rewards';
import { RewardsStore } from './rewards';

function createTempStore(): { store: RewardsStore; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabaywatch-rewards-'));
  const file = path.join(dir, 'rewards-store.json');
  return { store: new RewardsStore(file), dir };
}

test('normalizeGcashNumber handles +63, 63, 9, and 09 formats and rejects invalid input', () => {
  assert.equal(normalizeGcashNumber('0917 123 4567'), '09171234567');
  assert.equal(normalizeGcashNumber('+639171234567'), '09171234567');
  assert.equal(normalizeGcashNumber('639171234567'), '09171234567');
  assert.equal(normalizeGcashNumber('917-123-4567'), '09171234567');
  assert.equal(normalizeGcashNumber('08171234567'), null);
  assert.equal(normalizeGcashNumber('12345'), null);
});

test('getManilaDayKey uses Asia/Manila UTC+8 boundary', () => {
  const utcLate = Date.parse('2026-12-23T16:30:00.000Z'); // 2026-12-24 00:30 PHT
  const utcBefore = Date.parse('2026-12-23T15:30:00.000Z'); // 2026-12-23 23:30 PHT
  assert.equal(getManilaDayKey(utcBefore), '2026-12-23');
  assert.equal(getManilaDayKey(utcLate), '2026-12-24');
  assert.equal(formatPhpFromCentavos(105), '₱1.05');
  assert.equal(formatPhpFromCentavos(10000), '₱100.00');
});

test('RewardsStore enforces server-timed heartbeats, anti-skip clamping, and once-per-day GCash withdrawal', async () => {
  const { store, dir } = createTempStore();
  try {
    const baseMs = Date.parse('2026-12-23T04:00:00.000Z');
    await store.updateConfig({ earnCentavosPerMinute: 100 }); // ₱1.00/min for concise test

    const reg = await store.registerUser('tester_one', 'secret123', baseMs);
    const userId = reg.user.id;
    assert.equal(store.getUserFromToken(reg.token, baseMs)?.id, userId);

    // First heartbeat primes session (0 credited)
    const hb0 = await store.recordWatchHeartbeat(
      userId,
      { mediaId: 'mov1', mediaTitle: 'Movie 1', isPlaying: true, positionSec: 0 },
      baseMs,
    );
    assert.equal(hb0.creditedCentavos, 0);
    assert.equal(hb0.reason, 'started');

    // Too soon (<10s) rejected
    const hbFast = await store.recordWatchHeartbeat(
      userId,
      { mediaId: 'mov1', mediaTitle: 'Movie 1', isPlaying: true, positionSec: 5 },
      baseMs + 5_000,
    );
    assert.equal(hbFast.creditedCentavos, 0);
    assert.equal(hbFast.reason, 'too_soon');

    // Client claiming huge position jump after 20s only gets clamped to 20s
    const hb1 = await store.recordWatchHeartbeat(
      userId,
      { mediaId: 'mov1', mediaTitle: 'Movie 1', isPlaying: true, positionSec: 9999 },
      baseMs + 20_000,
    );
    assert.equal(hb1.creditedSeconds, 20);

    // Accumulate 2 more 20s ticks => 60s total => ₱1.00 (100 centavos) exact with zero drift
    await store.recordWatchHeartbeat(
      userId,
      { mediaId: 'mov1', mediaTitle: 'Movie 1', isPlaying: true, positionSec: 10020 },
      baseMs + 40_000,
    );
    const hb3 = await store.recordWatchHeartbeat(
      userId,
      { mediaId: 'mov1', mediaTitle: 'Movie 1', isPlaying: true, positionSec: 10040 },
      baseMs + 60_000,
    );
    assert.equal(hb3.user.balanceCentavos, 100);

    // Invalid tier (₱3) rejected
    await assert.rejects(
      () =>
        store.requestWithdrawal(
          userId,
          { amountPhp: 3, gcashNumber: '09171234567', gcashName: 'Juan Dela Cruz' },
          baseMs + 61_000,
        ),
      /Allowed withdrawal amounts/,
    );

    // Valid ₱1 withdrawal succeeds and deducts balance atomically
    const wd1 = await store.requestWithdrawal(
      userId,
      { amountPhp: 1, gcashNumber: '+639171234567', gcashName: 'Juan Dela Cruz' },
      baseMs + 62_000,
    );
    assert.equal(wd1.withdrawal.amountCentavos, 100);
    assert.equal(wd1.withdrawal.gcashNumber, '09171234567');
    assert.equal(wd1.user.balanceCentavos, 0);
    assert.equal(wd1.user.withdrewToday, true);

    // Second withdrawal same Manila day blocked for same user
    await assert.rejects(
      () =>
        store.requestWithdrawal(
          userId,
          { amountPhp: 1, gcashNumber: '09181234567', gcashName: 'Juan Dela Cruz' },
          baseMs + 70_000,
        ),
      /Daily withdrawal limit reached/,
    );

    // Second account using same GCash number same day blocked
    const reg2 = await store.registerUser('tester_two', 'secret123', baseMs + 70_000);
    await store.recordWatchHeartbeat(
      reg2.user.id,
      { mediaId: 'mov2', mediaTitle: 'Movie 2', isPlaying: true, positionSec: 0 },
      baseMs + 70_000,
    );
    await store.recordWatchHeartbeat(
      reg2.user.id,
      { mediaId: 'mov2', mediaTitle: 'Movie 2', isPlaying: true, positionSec: 25 },
      baseMs + 95_000,
    );
    await store.recordWatchHeartbeat(
      reg2.user.id,
      { mediaId: 'mov2', mediaTitle: 'Movie 2', isPlaying: true, positionSec: 50 },
      baseMs + 120_000,
    );
    await store.recordWatchHeartbeat(
      reg2.user.id,
      { mediaId: 'mov2', mediaTitle: 'Movie 2', isPlaying: true, positionSec: 75 },
      baseMs + 145_000,
    );
    await assert.rejects(
      () =>
        store.requestWithdrawal(
          reg2.user.id,
          { amountPhp: 1, gcashNumber: '09171234567', gcashName: 'Other Name' },
          baseMs + 146_000,
        ),
      /This GCash number already has a withdrawal/,
    );

    // Rejecting first withdrawal refunds user 1 atomically
    await store.rejectAndRefundWithdrawal(wd1.withdrawal.id, 'Invalid name', baseMs + 150_000);
    assert.equal(store.getUserSummary(userId, baseMs + 150_000).balanceCentavos, 100);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Single reserved admin username kiro enforces RBAC, blocks case-insensitive duplicates, and survives logout/re-login', async () => {
  const { store, dir } = createTempStore();
  try {
    assert.equal(ADMIN_USERNAME, 'kiro');
    assert.equal(isAdminUsername('KIRO'), true);
    assert.equal(isAdminUsername('kiro_fake'), false);
    assert.equal(store.isAdminRegistered(), false);

    // Regular user cannot access admin routes
    const regular = await store.registerUser('Juan', 'secret123');
    assert.equal(regular.user.isAdmin, false);
    assert.equal(store.isAdminToken(regular.token), false);

    // Case-insensitive duplicate regular username blocked
    await assert.rejects(
      () => store.registerUser('juan', 'otherpass123'),
      /already taken/,
    );

    // Register kiro once
    const kiroReg = await store.registerUser('kiro', 'KiroPass!23');
    assert.equal(kiroReg.user.isAdmin, true);
    assert.equal(store.isAdminRegistered(), true);
    assert.equal(store.isAdminToken(kiroReg.token), true);

    // Duplicate KIRO blocked with helpful Sign In hint
    await assert.rejects(
      () => store.registerUser('KIRO', 'HijackPass!99'),
      /already registered.*Sign In/,
    );

    // Clearing client session / logout revokes token, then re-login restores admin access
    await store.logoutSession(kiroReg.token);
    assert.equal(store.isAdminToken(kiroReg.token), false);

    await assert.rejects(
      () => store.loginUser('kiro', 'wrongpass'),
      /Invalid username or password/,
    );
    const relogin = await store.loginUser('Kiro', 'KiroPass!23');
    assert.equal(relogin.user.isAdmin, true);
    assert.equal(store.isAdminToken(relogin.token), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GCash receiving config validates numbers, entrance fee, and rejects unsafe QR data URLs', async () => {
  const { store, dir } = createTempStore();
  try {
    const validPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const updated = await store.updateGcashReceive({
      gcashNumber: '+639171234567',
      gcashName: 'Kiro Test',
      entranceFeePhp: 25,
      supportNote: 'Send ₱25 entrance fee',
      qrImageDataUrl: validPng,
    });
    assert.equal(updated.gcashNumber, '09171234567');
    assert.equal(updated.entranceFeePhp, 25);
    assert.equal(updated.qrImageDataUrl, validPng);

    const clamped = await store.updateGcashReceive({ entranceFeePhp: -5 });
    assert.equal(clamped.entranceFeePhp, 0);

    const clampedHigh = await store.updateGcashReceive({ entranceFeePhp: 999_999 });
    assert.equal(clampedHigh.entranceFeePhp, 100_000);

    await assert.rejects(
      () => store.updateGcashReceive({ gcashNumber: 'invalid' }),
      /valid Philippine GCash number/,
    );
    await assert.rejects(
      () =>
        store.updateGcashReceive({
          qrImageDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
        }),
      /Only PNG, JPG, or WebP/,
    );
    await assert.rejects(
      () => store.updateGcashReceive({ qrImageDataUrl: 'javascript:alert(1)' }),
      /Only PNG, JPG, or WebP/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Manual GCash income log computes accurate In vs Out vs Net Cash', async () => {
  const { store, dir } = createTempStore();
  try {
    const baseMs = Date.parse('2026-12-23T06:00:00.000Z');
    await store.updateConfig({ earnCentavosPerMinute: 100 });
    const reg = await store.registerUser('cashflow_u', 'secret123', baseMs);
    await store.recordWatchHeartbeat(
      reg.user.id,
      { mediaId: 'm1', mediaTitle: 'M1', isPlaying: true, positionSec: 0 },
      baseMs,
    );
    await store.recordWatchHeartbeat(
      reg.user.id,
      { mediaId: 'm1', mediaTitle: 'M1', isPlaying: true, positionSec: 20 },
      baseMs + 20_000,
    );
    await store.recordWatchHeartbeat(
      reg.user.id,
      { mediaId: 'm1', mediaTitle: 'M1', isPlaying: true, positionSec: 40 },
      baseMs + 40_000,
    );
    await store.recordWatchHeartbeat(
      reg.user.id,
      { mediaId: 'm1', mediaTitle: 'M1', isPlaying: true, positionSec: 60 },
      baseMs + 60_000,
    );

    const inc1 = await store.addIncomeLog(
      { amountPhp: 50, source: 'Entrance Fee', referenceCode: 'REF-1' },
      baseMs + 65_000,
    );
    await store.addIncomeLog({ amountPhp: 20.5, source: 'Donation' }, baseMs + 66_000);
    const wd = await store.requestWithdrawal(
      reg.user.id,
      { amountPhp: 1, gcashNumber: '09171234567', gcashName: 'Cash User' },
      baseMs + 67_000,
    );

    const ovBefore = store.getAdminOverview();
    assert.equal(ovBefore.totalIncomeCentavos, 7050);
    assert.equal(ovBefore.pendingCentavos, 100);
    assert.equal(ovBefore.paidCentavos, 0);
    assert.equal(ovBefore.netCashCentavos, 7050);
    assert.equal(ovBefore.availableAfterPendingCentavos, 6950);

    await store.markWithdrawalManualPaid(wd.withdrawal.id, 'GCASH-999', undefined, baseMs + 70_000);
    const ovPaid = store.getAdminOverview();
    assert.equal(ovPaid.paidCentavos, 100);
    assert.equal(ovPaid.pendingCentavos, 0);
    assert.equal(ovPaid.netCashCentavos, 6950);
    assert.equal(ovPaid.availableAfterPendingCentavos, 6950);

    assert.equal(await store.deleteIncomeLog(inc1.id), true);
    const ovAfterDel = store.getAdminOverview();
    assert.equal(ovAfterDel.totalIncomeCentavos, 2050);
    assert.equal(ovAfterDel.netCashCentavos, 1950);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
