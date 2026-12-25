import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ADMIN_USERNAME,
  DEFAULT_GCASH_RECEIVE,
  DEFAULT_REWARDS_CONFIG,
  getManilaDayKey,
  isAdminUsername,
  isValidUsername,
  normalizeGcashNumber,
  type GcashReceiveConfig,
  type IncomeLogEntry,
  type RewardsConfig,
  type RewardsUserSummary,
  type WatchEarnLog,
  type WithdrawalRecord,
} from '../src/shared/rewards';

interface StoredUser {
  id: string;
  username: string;
  usernameLower: string;
  passwordHash: string;
  balanceCentavos: number;
  totalEarnedCentavos: number;
  totalWithdrawnCentavos: number;
  dailyEarned: Record<string, number>;
  dailyWatchSeconds: Record<string, number>;
  dailyResidualUnits: Record<string, number>;
  lastHeartbeatAtMs: number;
  lastHeartbeatMediaId: string;
  lastHeartbeatPosSec: number;
  createdAtMs: number;
}

interface StoredSession {
  tokenHash: string;
  userId: string;
  createdAtMs: number;
  expiresAtMs: number;
}

interface RewardsDatabase {
  version: 2;
  config: RewardsConfig;
  gcashReceive: GcashReceiveConfig;
  users: Record<string, StoredUser>;
  withdrawals: WithdrawalRecord[];
  incomeLogs: IncomeLogEntry[];
  earnLogs: WatchEarnLog[];
  sessions: Record<string, StoredSession>;
}

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_HEARTBEAT_INTERVAL_MS = 10_000;
const MAX_HEARTBEAT_CREDIT_SEC = 25;
const MAX_EARN_LOGS = 400;
const MAX_WITHDRAWALS = 2000;
const MAX_INCOME_LOGS = 1000;
const MAX_QR_DATA_URL_LEN = 500_000;
const SAFE_QR_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !/^[0-9a-fA-F]{128}$/.test(expectedHex)) return false;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

function createEmptyDb(): RewardsDatabase {
  return {
    version: 2,
    config: { ...DEFAULT_REWARDS_CONFIG },
    gcashReceive: { ...DEFAULT_GCASH_RECEIVE },
    users: {},
    withdrawals: [],
    incomeLogs: [],
    earnLogs: [],
    sessions: {},
  };
}

function sanitizeQrDataUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length > MAX_QR_DATA_URL_LEN) {
    throw new Error('QR image is too large. Upload a smaller PNG, JPG, or WebP image (under ~350 KB).');
  }
  if (!SAFE_QR_DATA_URL_RE.test(trimmed)) {
    throw new Error('Invalid QR image format. Only PNG, JPG, or WebP images are allowed.');
  }
  return trimmed;
}

function clampConfig(patch: Partial<RewardsConfig>, current: RewardsConfig): RewardsConfig {
  const earnCentavosPerMinute = Number.isFinite(patch.earnCentavosPerMinute)
    ? Math.max(1, Math.min(5000, Math.round(Number(patch.earnCentavosPerMinute))))
    : current.earnCentavosPerMinute;

  const dailyEarnCapCentavos = Number.isFinite(patch.dailyEarnCapCentavos)
    ? Math.max(100, Math.min(1_000_000, Math.round(Number(patch.dailyEarnCapCentavos))))
    : current.dailyEarnCapCentavos;

  const minWithdrawPhp = Number.isFinite(patch.minWithdrawPhp)
    ? Math.max(1, Math.min(1000, Math.round(Number(patch.minWithdrawPhp))))
    : current.minWithdrawPhp;

  const maxWithdrawPhp = Number.isFinite(patch.maxWithdrawPhp)
    ? Math.max(minWithdrawPhp, Math.min(10_000, Math.round(Number(patch.maxWithdrawPhp))))
    : Math.max(minWithdrawPhp, current.maxWithdrawPhp);

  let withdrawalTiersPhp = current.withdrawalTiersPhp;
  if (Array.isArray(patch.withdrawalTiersPhp)) {
    const cleaned = Array.from(
      new Set(
        patch.withdrawalTiersPhp
          .map((n) => Math.round(Number(n)))
          .filter((n) => Number.isFinite(n) && n >= minWithdrawPhp && n <= maxWithdrawPhp),
      ),
    ).sort((a, b) => a - b);
    if (cleaned.length > 0 && cleaned.length <= 12) {
      withdrawalTiersPhp = cleaned;
    }
  }

  const fundingNotice =
    typeof patch.fundingNotice === 'string'
      ? patch.fundingNotice.trim().slice(0, 240)
      : current.fundingNotice;

  return {
    earnCentavosPerMinute,
    dailyEarnCapCentavos,
    minWithdrawPhp,
    maxWithdrawPhp,
    withdrawalTiersPhp,
    maxWithdrawalsPerDay: 1,
    fundingNotice,
  };
}

export class RewardsStore {
  private readonly filePath: string;
  private db: RewardsDatabase;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(storagePath?: string) {
    this.filePath =
      storagePath || path.resolve(process.cwd(), 'data', 'rewards-store.json');
    this.db = this.loadFromDisk();
  }

  private loadFromDisk(): RewardsDatabase {
    try {
      if (!fs.existsSync(this.filePath)) {
        return createEmptyDb();
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, any>;
      if (!parsed || typeof parsed !== 'object') {
        return createEmptyDb();
      }

      const rawUsers = parsed.users && typeof parsed.users === 'object' ? parsed.users : {};
      const users: Record<string, StoredUser> = {};
      for (const [id, u] of Object.entries(rawUsers)) {
        if (!u || typeof u !== 'object') continue;
        const userObj = u as Record<string, any>;
        users[id] = {
          id: String(userObj.id || id),
          username: String(userObj.username || ''),
          usernameLower: String(userObj.usernameLower || userObj.username || '').toLowerCase(),
          passwordHash: String(userObj.passwordHash || ''),
          balanceCentavos: Number(userObj.balanceCentavos) || 0,
          totalEarnedCentavos: Number(userObj.totalEarnedCentavos) || 0,
          totalWithdrawnCentavos: Number(userObj.totalWithdrawnCentavos) || 0,
          dailyEarned: userObj.dailyEarned && typeof userObj.dailyEarned === 'object' ? userObj.dailyEarned : {},
          dailyWatchSeconds:
            userObj.dailyWatchSeconds && typeof userObj.dailyWatchSeconds === 'object'
              ? userObj.dailyWatchSeconds
              : {},
          dailyResidualUnits:
            userObj.dailyResidualUnits && typeof userObj.dailyResidualUnits === 'object'
              ? userObj.dailyResidualUnits
              : userObj.dailyResidualSeconds && typeof userObj.dailyResidualSeconds === 'object'
                ? userObj.dailyResidualSeconds
                : {},
          lastHeartbeatAtMs: Number(userObj.lastHeartbeatAtMs) || 0,
          lastHeartbeatMediaId: String(userObj.lastHeartbeatMediaId || ''),
          lastHeartbeatPosSec: Number(userObj.lastHeartbeatPosSec) || 0,
          createdAtMs: Number(userObj.createdAtMs) || Date.now(),
        };
      }

      const rawSessions = parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {};
      const sessions: Record<string, StoredSession> = {};
      for (const [k, s] of Object.entries(rawSessions)) {
        if (!s || typeof s !== 'object') continue;
        const sess = s as Record<string, any>;
        if (!sess.userId || !users[sess.userId]) continue;
        sessions[k] = {
          tokenHash: String(sess.tokenHash || k),
          userId: String(sess.userId),
          createdAtMs: Number(sess.createdAtMs) || 0,
          expiresAtMs: Number(sess.expiresAtMs) || 0,
        };
      }

      const rawGcash = parsed.gcashReceive && typeof parsed.gcashReceive === 'object' ? parsed.gcashReceive : {};
      const entranceFeePhp = Number.isFinite(Number(rawGcash.entranceFeePhp))
        ? Math.max(0, Math.min(100_000, Math.round(Number(rawGcash.entranceFeePhp))))
        : DEFAULT_GCASH_RECEIVE.entranceFeePhp;

      const rawWithdrawals = Array.isArray(parsed.withdrawals) ? parsed.withdrawals : [];
      const withdrawals: WithdrawalRecord[] = rawWithdrawals.map((w: any) => ({
        id: String(w.id || ''),
        userId: String(w.userId || ''),
        username: String(w.username || ''),
        amountCentavos: Number(w.amountCentavos) || 0,
        amountPhp: Number(w.amountPhp) || 0,
        gcashNumber: String(w.gcashNumber || ''),
        gcashName: String(w.gcashName || ''),
        dayKey: String(w.dayKey || ''),
        status: w.status === 'paid' ? 'paid' : w.status === 'rejected' || w.status === 'failed' ? 'rejected' : 'pending',
        createdAtMs: Number(w.createdAtMs) || 0,
        updatedAtMs: Number(w.updatedAtMs) || 0,
        processedAtMs: w.processedAtMs ? Number(w.processedAtMs) : undefined,
        referenceCode: typeof w.referenceCode === 'string' ? w.referenceCode : undefined,
        adminNote: typeof w.adminNote === 'string' ? w.adminNote : undefined,
        refunded: Boolean(w.refunded),
      }));

      return {
        version: 2,
        config: clampConfig(parsed.config || {}, DEFAULT_REWARDS_CONFIG),
        gcashReceive: {
          gcashNumber: typeof rawGcash.gcashNumber === 'string' ? rawGcash.gcashNumber : '',
          gcashName: typeof rawGcash.gcashName === 'string' ? rawGcash.gcashName.slice(0, 80) : '',
          entranceFeePhp,
          supportNote:
            typeof rawGcash.supportNote === 'string'
              ? rawGcash.supportNote.slice(0, 200)
              : DEFAULT_GCASH_RECEIVE.supportNote,
          qrImageDataUrl:
            typeof rawGcash.qrImageDataUrl === 'string' &&
            rawGcash.qrImageDataUrl.length <= MAX_QR_DATA_URL_LEN &&
            SAFE_QR_DATA_URL_RE.test(rawGcash.qrImageDataUrl)
              ? rawGcash.qrImageDataUrl
              : '',
        },
        users,
        withdrawals,
        incomeLogs: Array.isArray(parsed.incomeLogs) ? parsed.incomeLogs : [],
        earnLogs: Array.isArray(parsed.earnLogs) ? parsed.earnLogs : [],
        sessions,
      };
    } catch {
      return createEmptyDb();
    }
  }

  private persist(): Promise<void> {
    this.writeQueue = this.writeQueue.then(async () => {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      const payload = JSON.stringify(this.db, null, 2);
      await fs.promises.writeFile(tmp, payload, 'utf8');
      await fs.promises.rename(tmp, this.filePath);
    });
    return this.writeQueue;
  }

  private pruneSessions(nowMs: number): void {
    for (const [k, s] of Object.entries(this.db.sessions)) {
      if (!s || s.expiresAtMs <= nowMs) {
        delete this.db.sessions[k];
      }
    }
  }

  private issueSession(userId: string, nowMs: number): string {
    this.pruneSessions(nowMs);
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    this.db.sessions[tokenHash] = {
      tokenHash,
      userId,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + SESSION_TTL_MS,
    };
    return rawToken;
  }

  public isAdminRegistered(): boolean {
    return Object.values(this.db.users).some((u) => u.usernameLower === ADMIN_USERNAME);
  }

  public getConfig(): RewardsConfig {
    return {
      ...this.db.config,
      withdrawalTiersPhp: [...this.db.config.withdrawalTiersPhp],
    };
  }

  public async registerUser(
    usernameRaw: string,
    passwordRaw: string,
    nowMs = Date.now(),
  ): Promise<{ token: string; user: RewardsUserSummary }> {
    const username = String(usernameRaw || '').trim();
    const password = String(passwordRaw || '');

    if (!isValidUsername(username)) {
      throw new Error('Username must be 3–24 characters (letters, numbers, _, ., -).');
    }
    if (password.length < 6 || password.length > 128) {
      throw new Error('Password must be 6–128 characters.');
    }

    const usernameLower = username.toLowerCase();
    const exists = Object.values(this.db.users).some(
      (u) => u.usernameLower === usernameLower,
    );
    if (exists) {
      throw new Error(
        usernameLower === ADMIN_USERNAME
          ? 'The username "kiro" is already registered. Tap Sign In instead with your password.'
          : 'That username is already taken. Choose another name or Sign In.',
      );
    }

    const id = `usr_${crypto.randomBytes(8).toString('hex')}`;
    const user: StoredUser = {
      id,
      username,
      usernameLower,
      passwordHash: hashPassword(password),
      balanceCentavos: 0,
      totalEarnedCentavos: 0,
      totalWithdrawnCentavos: 0,
      dailyEarned: {},
      dailyWatchSeconds: {},
      dailyResidualUnits: {},
      lastHeartbeatAtMs: 0,
      lastHeartbeatMediaId: '',
      lastHeartbeatPosSec: 0,
      createdAtMs: nowMs,
    };

    this.db.users[id] = user;
    const token = this.issueSession(id, nowMs);
    await this.persist();
    return { token, user: this.toUserSummary(user, nowMs) };
  }

  public async loginUser(
    usernameRaw: string,
    passwordRaw: string,
    nowMs = Date.now(),
  ): Promise<{ token: string; user: RewardsUserSummary }> {
    const usernameLower = String(usernameRaw || '').trim().toLowerCase();
    const password = String(passwordRaw || '');

    const user = Object.values(this.db.users).find(
      (u) => u.usernameLower === usernameLower,
    );
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new Error('Invalid username or password.');
    }

    const token = this.issueSession(user.id, nowMs);
    await this.persist();
    return { token, user: this.toUserSummary(user, nowMs) };
  }

  public async logoutSession(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    delete this.db.sessions[hashToken(rawToken)];
    await this.persist();
  }

  public getUserFromToken(rawToken: string | undefined, nowMs = Date.now()): StoredUser | null {
    if (!rawToken) return null;
    const session = this.db.sessions[hashToken(rawToken)];
    if (!session || session.expiresAtMs <= nowMs) {
      return null;
    }
    return this.db.users[session.userId] || null;
  }

  public isAdminToken(rawToken: string | undefined, nowMs = Date.now()): boolean {
    const user = this.getUserFromToken(rawToken, nowMs);
    return Boolean(user && isAdminUsername(user.usernameLower));
  }

  public getUserSummary(userId: string, nowMs = Date.now()): RewardsUserSummary {
    const user = this.db.users[userId];
    if (!user) throw new Error('User not found.');
    return this.toUserSummary(user, nowMs);
  }

  private toUserSummary(user: StoredUser, nowMs: number): RewardsUserSummary {
    const todayDayKey = getManilaDayKey(nowMs);
    const todayWithdrawal =
      this.db.withdrawals.find(
        (w) =>
          w.userId === user.id &&
          w.dayKey === todayDayKey &&
          w.status !== 'rejected',
      ) || null;

    return {
      id: user.id,
      username: user.username,
      isAdmin: isAdminUsername(user.usernameLower),
      balanceCentavos: user.balanceCentavos,
      totalEarnedCentavos: user.totalEarnedCentavos,
      totalWithdrawnCentavos: user.totalWithdrawnCentavos,
      todayEarnedCentavos: user.dailyEarned[todayDayKey] || 0,
      todayWatchSeconds: user.dailyWatchSeconds[todayDayKey] || 0,
      todayDayKey,
      withdrewToday: Boolean(todayWithdrawal),
      todayWithdrawal,
      createdAtMs: user.createdAtMs,
    };
  }

  public getUserWithdrawals(userId: string): WithdrawalRecord[] {
    return this.db.withdrawals
      .filter((w) => w.userId === userId)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, 50);
  }

  public getUserEarnLogs(userId: string): WatchEarnLog[] {
    return this.db.earnLogs
      .filter((l) => l.userId === userId)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, 40);
  }

  public async recordWatchHeartbeat(
    userId: string,
    payload: {
      mediaId: string;
      mediaTitle: string;
      isPlaying: boolean;
      positionSec: number;
    },
    nowMs = Date.now(),
  ): Promise<{
    creditedCentavos: number;
    creditedSeconds: number;
    cappedToday: boolean;
    reason?: string;
    user: RewardsUserSummary;
  }> {
    const user = this.db.users[userId];
    if (!user) throw new Error('User not found.');

    const mediaId = String(payload.mediaId || '').trim().slice(0, 80);
    const mediaTitle = String(payload.mediaTitle || 'Watch Session').trim().slice(0, 120);
    const positionSec = Number(payload.positionSec);

    if (!payload.isPlaying || !mediaId || !Number.isFinite(positionSec) || positionSec < 0) {
      return {
        creditedCentavos: 0,
        creditedSeconds: 0,
        cappedToday: false,
        reason: 'paused',
        user: this.toUserSummary(user, nowMs),
      };
    }

    const dayKey = getManilaDayKey(nowMs);
    const prevEarnedToday = user.dailyEarned[dayKey] || 0;
    const cap = this.db.config.dailyEarnCapCentavos;

    if (prevEarnedToday >= cap) {
      user.lastHeartbeatAtMs = nowMs;
      user.lastHeartbeatMediaId = mediaId;
      user.lastHeartbeatPosSec = positionSec;
      return {
        creditedCentavos: 0,
        creditedSeconds: 0,
        cappedToday: true,
        reason: 'daily_cap',
        user: this.toUserSummary(user, nowMs),
      };
    }

    if (
      user.lastHeartbeatAtMs <= 0 ||
      user.lastHeartbeatMediaId !== mediaId ||
      nowMs - user.lastHeartbeatAtMs > 60_000
    ) {
      user.lastHeartbeatAtMs = nowMs;
      user.lastHeartbeatMediaId = mediaId;
      user.lastHeartbeatPosSec = positionSec;
      await this.persist();
      return {
        creditedCentavos: 0,
        creditedSeconds: 0,
        cappedToday: false,
        reason: 'started',
        user: this.toUserSummary(user, nowMs),
      };
    }

    const elapsedMs = nowMs - user.lastHeartbeatAtMs;
    if (elapsedMs < MIN_HEARTBEAT_INTERVAL_MS) {
      return {
        creditedCentavos: 0,
        creditedSeconds: 0,
        cappedToday: false,
        reason: 'too_soon',
        user: this.toUserSummary(user, nowMs),
      };
    }

    const posDelta = positionSec - user.lastHeartbeatPosSec;
    if (posDelta < 1) {
      user.lastHeartbeatAtMs = nowMs;
      user.lastHeartbeatPosSec = positionSec;
      await this.persist();
      return {
        creditedCentavos: 0,
        creditedSeconds: 0,
        cappedToday: false,
        reason: 'stalled',
        user: this.toUserSummary(user, nowMs),
      };
    }

    const wallSec = Math.floor(elapsedMs / 1000);
    const boundedSec = Math.min(wallSec, Math.ceil(posDelta), MAX_HEARTBEAT_CREDIT_SEC);

    user.lastHeartbeatAtMs = nowMs;
    user.lastHeartbeatMediaId = mediaId;
    user.lastHeartbeatPosSec = positionSec;

    if (boundedSec <= 0) {
      return {
        creditedCentavos: 0,
        creditedSeconds: 0,
        cappedToday: false,
        reason: 'zero_delta',
        user: this.toUserSummary(user, nowMs),
      };
    }

    user.dailyWatchSeconds[dayKey] = (user.dailyWatchSeconds[dayKey] || 0) + boundedSec;

    // Exact integer accumulator in (centavos * 60) units eliminates rounding drift completely
    const totalUnits =
      (user.dailyResidualUnits[dayKey] || 0) +
      boundedSec * this.db.config.earnCentavosPerMinute;
    const rawCentavos = Math.floor(totalUnits / 60);
    user.dailyResidualUnits[dayKey] = totalUnits % 60;

    const remainingCap = Math.max(0, cap - prevEarnedToday);
    const creditedCentavos = Math.min(rawCentavos, remainingCap);

    if (creditedCentavos > 0) {
      user.balanceCentavos += creditedCentavos;
      user.totalEarnedCentavos += creditedCentavos;
      user.dailyEarned[dayKey] = prevEarnedToday + creditedCentavos;

      this.db.earnLogs.unshift({
        id: `earn_${crypto.randomBytes(6).toString('hex')}`,
        userId: user.id,
        mediaId,
        mediaTitle,
        secondsCredited: boundedSec,
        centavosEarned: creditedCentavos,
        dayKey,
        createdAtMs: nowMs,
      });
      if (this.db.earnLogs.length > MAX_EARN_LOGS) {
        this.db.earnLogs.length = MAX_EARN_LOGS;
      }
    }

    await this.persist();
    return {
      creditedCentavos,
      creditedSeconds: boundedSec,
      cappedToday: (user.dailyEarned[dayKey] || 0) >= cap,
      user: this.toUserSummary(user, nowMs),
    };
  }

  public async requestWithdrawal(
    userId: string,
    input: {
      amountPhp: number;
      gcashNumber: string;
      gcashName: string;
    },
    nowMs = Date.now(),
  ): Promise<{ withdrawal: WithdrawalRecord; user: RewardsUserSummary }> {
    const user = this.db.users[userId];
    if (!user) throw new Error('User not found.');

    const amountPhp = Math.round(Number(input.amountPhp));
    const { minWithdrawPhp, maxWithdrawPhp, withdrawalTiersPhp } = this.db.config;

    if (!Number.isFinite(amountPhp) || !Number.isInteger(amountPhp)) {
      throw new Error('Withdrawal amount must be a whole PHP amount.');
    }
    if (amountPhp < minWithdrawPhp || amountPhp > maxWithdrawPhp) {
      throw new Error(`Withdrawal must be between ₱${minWithdrawPhp} and ₱${maxWithdrawPhp} per day.`);
    }
    if (withdrawalTiersPhp.length > 0 && !withdrawalTiersPhp.includes(amountPhp)) {
      throw new Error(
        `Allowed withdrawal amounts are: ${withdrawalTiersPhp.map((t) => `₱${t}`).join(', ')}.`,
      );
    }

    const gcashNumber = normalizeGcashNumber(input.gcashNumber);
    if (!gcashNumber) {
      throw new Error('Enter a valid Philippine GCash mobile number (e.g. 09171234567).');
    }

    const gcashName = String(input.gcashName || '').trim().slice(0, 80);
    if (gcashName.length < 2) {
      throw new Error('Enter the registered GCash account name.');
    }

    const dayKey = getManilaDayKey(nowMs);

    const userAlreadyWithdrew = this.db.withdrawals.some(
      (w) =>
        w.userId === user.id &&
        w.dayKey === dayKey &&
        w.status !== 'rejected',
    );
    if (userAlreadyWithdrew) {
      throw new Error(
        `Daily withdrawal limit reached (${dayKey}, Asia/Manila). Only 1 withdrawal per day is allowed.`,
      );
    }

    const gcashAlreadyUsedToday = this.db.withdrawals.some(
      (w) =>
        w.gcashNumber === gcashNumber &&
        w.dayKey === dayKey &&
        w.status !== 'rejected',
    );
    if (gcashAlreadyUsedToday) {
      throw new Error(
        `This GCash number already has a withdrawal for ${dayKey}. Only 1 withdrawal per day is allowed.`,
      );
    }

    const amountCentavos = amountPhp * 100;
    if (user.balanceCentavos < amountCentavos) {
      throw new Error('Insufficient balance for this withdrawal amount.');
    }

    user.balanceCentavos -= amountCentavos;
    const withdrawal: WithdrawalRecord = {
      id: `wd_${crypto.randomBytes(6).toString('hex')}`,
      userId: user.id,
      username: user.username,
      amountCentavos,
      amountPhp,
      gcashNumber,
      gcashName,
      dayKey,
      status: 'pending',
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    this.db.withdrawals.unshift(withdrawal);
    if (this.db.withdrawals.length > MAX_WITHDRAWALS) {
      this.db.withdrawals.length = MAX_WITHDRAWALS;
    }

    await this.persist();
    return { withdrawal, user: this.toUserSummary(user, nowMs) };
  }

  public getAllWithdrawals(): WithdrawalRecord[] {
    return [...this.db.withdrawals].sort((a, b) => b.createdAtMs - a.createdAtMs);
  }

  public getGcashReceive(): GcashReceiveConfig {
    return { ...this.db.gcashReceive };
  }

  public async updateGcashReceive(
    patch: Partial<GcashReceiveConfig>,
  ): Promise<GcashReceiveConfig> {
    let gcashNumber = this.db.gcashReceive.gcashNumber;
    if (typeof patch.gcashNumber === 'string') {
      const trimmed = patch.gcashNumber.trim();
      if (!trimmed) {
        gcashNumber = '';
      } else {
        const normalized = normalizeGcashNumber(trimmed);
        if (!normalized) {
          throw new Error('Enter a valid Philippine GCash number (e.g. 09171234567) or leave it blank.');
        }
        gcashNumber = normalized;
      }
    }

    const gcashName =
      typeof patch.gcashName === 'string'
        ? patch.gcashName.trim().slice(0, 80)
        : this.db.gcashReceive.gcashName;

    const entranceFeePhp =
      patch.entranceFeePhp !== undefined && Number.isFinite(Number(patch.entranceFeePhp))
        ? Math.max(0, Math.min(100_000, Math.round(Number(patch.entranceFeePhp))))
        : this.db.gcashReceive.entranceFeePhp;

    const supportNote =
      typeof patch.supportNote === 'string'
        ? patch.supportNote.trim().slice(0, 200)
        : this.db.gcashReceive.supportNote;

    const qrImageDataUrl =
      patch.qrImageDataUrl !== undefined
        ? sanitizeQrDataUrl(patch.qrImageDataUrl)
        : this.db.gcashReceive.qrImageDataUrl;

    this.db.gcashReceive = {
      gcashNumber,
      gcashName,
      entranceFeePhp,
      supportNote,
      qrImageDataUrl,
    };

    await this.persist();
    return this.getGcashReceive();
  }

  public getIncomeLogs(): IncomeLogEntry[] {
    return [...this.db.incomeLogs].sort((a, b) => b.createdAtMs - a.createdAtMs);
  }

  public async addIncomeLog(
    input: {
      amountPhp: number;
      source: string;
      referenceCode?: string;
      note?: string;
    },
    nowMs = Date.now(),
  ): Promise<IncomeLogEntry> {
    const rawAmountPhp = Number(input.amountPhp);
    if (!Number.isFinite(rawAmountPhp) || rawAmountPhp <= 0 || rawAmountPhp > 10_000_000) {
      throw new Error('Enter a valid positive PHP amount.');
    }
    const amountCentavos = Math.round(rawAmountPhp * 100);
    if (amountCentavos < 1) {
      throw new Error('Income amount must be at least ₱0.01.');
    }

    const source = String(input.source || '').trim().slice(0, 60);
    if (!source) {
      throw new Error('Specify the income source (e.g. Entrance Fee, VIP, Donation).');
    }

    const entry: IncomeLogEntry = {
      id: `inc_${crypto.randomBytes(6).toString('hex')}`,
      amountCentavos,
      source,
      referenceCode: input.referenceCode
        ? String(input.referenceCode).trim().slice(0, 64)
        : undefined,
      note: input.note ? String(input.note).trim().slice(0, 160) : undefined,
      dayKey: getManilaDayKey(nowMs),
      createdAtMs: nowMs,
    };

    this.db.incomeLogs.unshift(entry);
    if (this.db.incomeLogs.length > MAX_INCOME_LOGS) {
      this.db.incomeLogs.length = MAX_INCOME_LOGS;
    }

    await this.persist();
    return entry;
  }

  public async deleteIncomeLog(id: string): Promise<boolean> {
    const idx = this.db.incomeLogs.findIndex((row) => row.id === id);
    if (idx === -1) return false;
    this.db.incomeLogs.splice(idx, 1);
    await this.persist();
    return true;
  }

  public getAdminOverview(): {
    userCount: number;
    pendingCount: number;
    pendingCentavos: number;
    paidCount: number;
    paidCentavos: number;
    totalBalanceOwedCentavos: number;
    totalIncomeCentavos: number;
    incomeCount: number;
    netCashCentavos: number;
    availableAfterPendingCentavos: number;
    config: RewardsConfig;
    gcashReceive: GcashReceiveConfig;
  } {
    let pendingCount = 0;
    let pendingCentavos = 0;
    let paidCount = 0;
    let paidCentavos = 0;

    for (const w of this.db.withdrawals) {
      if (w.status === 'pending') {
        pendingCount += 1;
        pendingCentavos += w.amountCentavos;
      } else if (w.status === 'paid') {
        paidCount += 1;
        paidCentavos += w.amountCentavos;
      }
    }

    const totalIncomeCentavos = this.db.incomeLogs.reduce(
      (sum, entry) => sum + entry.amountCentavos,
      0,
    );
    const totalBalanceOwedCentavos = Object.values(this.db.users).reduce(
      (sum, u) => sum + u.balanceCentavos,
      0,
    );
    const netCashCentavos = totalIncomeCentavos - paidCentavos;
    const availableAfterPendingCentavos = totalIncomeCentavos - paidCentavos - pendingCentavos;

    return {
      userCount: Object.keys(this.db.users).length,
      pendingCount,
      pendingCentavos,
      paidCount,
      paidCentavos,
      totalBalanceOwedCentavos,
      totalIncomeCentavos,
      incomeCount: this.db.incomeLogs.length,
      netCashCentavos,
      availableAfterPendingCentavos,
      config: this.getConfig(),
      gcashReceive: this.getGcashReceive(),
    };
  }

  public async updateConfig(patch: Partial<RewardsConfig>): Promise<RewardsConfig> {
    this.db.config = clampConfig(patch, this.db.config);
    await this.persist();
    return this.getConfig();
  }

  public async markWithdrawalManualPaid(
    id: string,
    referenceCode?: string,
    adminNote?: string,
    nowMs = Date.now(),
  ): Promise<WithdrawalRecord> {
    const w = this.db.withdrawals.find((row) => row.id === id);
    if (!w) throw new Error('Withdrawal request not found.');
    if (w.status === 'paid') return w;
    if (w.status === 'rejected') {
      throw new Error('Cannot mark a refunded withdrawal as paid.');
    }

    w.status = 'paid';
    w.referenceCode = String(referenceCode || `GCASH-${nowMs}`).trim().slice(0, 64);
    w.adminNote = adminNote ? String(adminNote).trim().slice(0, 200) : w.adminNote;
    w.processedAtMs = nowMs;
    w.updatedAtMs = nowMs;

    const user = this.db.users[w.userId];
    if (user) {
      user.totalWithdrawnCentavos += w.amountCentavos;
    }

    await this.persist();
    return w;
  }

  public async rejectAndRefundWithdrawal(
    id: string,
    reason?: string,
    nowMs = Date.now(),
  ): Promise<WithdrawalRecord> {
    const w = this.db.withdrawals.find((row) => row.id === id);
    if (!w) throw new Error('Withdrawal request not found.');
    if (w.status === 'paid') {
      throw new Error('Cannot reject a withdrawal that is already marked paid.');
    }
    if (w.refunded) return w;

    w.status = 'rejected';
    w.refunded = true;
    w.adminNote = String(reason || 'Rejected and refunded by kiro').trim().slice(0, 200);
    w.processedAtMs = nowMs;
    w.updatedAtMs = nowMs;

    const user = this.db.users[w.userId];
    if (user) {
      user.balanceCentavos += w.amountCentavos;
    }

    await this.persist();
    return w;
  }
}
