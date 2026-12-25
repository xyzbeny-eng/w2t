export const ADMIN_USERNAME = 'kiro';
export const DEFAULT_WITHDRAWAL_TIERS_PHP = [1, 5, 10, 100] as const;

export interface RewardsConfig {
  /** Centavos earned per 60 seconds of server-verified active playback (10 = ₱0.10/min). */
  earnCentavosPerMinute: number;
  /** Maximum centavos a single account can earn per Asia/Manila day (10000 = ₱100.00/day). */
  dailyEarnCapCentavos: number;
  /** Minimum withdrawal amount in whole PHP. */
  minWithdrawPhp: number;
  /** Maximum withdrawal amount in whole PHP. */
  maxWithdrawPhp: number;
  /** Allowed quick-select / enforced withdrawal amounts in whole PHP. */
  withdrawalTiersPhp: number[];
  /** Enforced daily withdrawal limit per account and per GCash number. */
  maxWithdrawalsPerDay: number;
  /** Optional display banner explaining how manual payouts work. */
  fundingNotice: string;
}

export const DEFAULT_REWARDS_CONFIG: RewardsConfig = {
  earnCentavosPerMinute: 10,
  dailyEarnCapCentavos: 10000,
  minWithdrawPhp: 1,
  maxWithdrawPhp: 100,
  withdrawalTiersPhp: [...DEFAULT_WITHDRAWAL_TIERS_PHP],
  maxWithdrawalsPerDay: 1,
  fundingNotice: 'Manual GCash payouts are released once daily (Asia/Manila) by the operator.',
};

export type WithdrawalStatus = 'pending' | 'paid' | 'rejected';

export interface WithdrawalRecord {
  id: string;
  userId: string;
  username: string;
  amountCentavos: number;
  amountPhp: number;
  gcashNumber: string;
  gcashName: string;
  dayKey: string;
  status: WithdrawalStatus;
  createdAtMs: number;
  updatedAtMs: number;
  processedAtMs?: number;
  referenceCode?: string;
  adminNote?: string;
  refunded?: boolean;
}

export interface WatchEarnLog {
  id: string;
  userId: string;
  mediaId: string;
  mediaTitle: string;
  secondsCredited: number;
  centavosEarned: number;
  dayKey: string;
  createdAtMs: number;
}

export interface RewardsUserSummary {
  id: string;
  username: string;
  isAdmin: boolean;
  balanceCentavos: number;
  totalEarnedCentavos: number;
  totalWithdrawnCentavos: number;
  todayEarnedCentavos: number;
  todayWatchSeconds: number;
  todayDayKey: string;
  withdrewToday: boolean;
  todayWithdrawal: WithdrawalRecord | null;
  createdAtMs: number;
}

export interface GcashReceiveConfig {
  gcashNumber: string;
  gcashName: string;
  entranceFeePhp: number;
  supportNote: string;
  qrImageDataUrl: string;
}

export const DEFAULT_GCASH_RECEIVE: GcashReceiveConfig = {
  gcashNumber: '',
  gcashName: '',
  entranceFeePhp: 10,
  supportNote: 'Send your entrance fee via GCash and include your username in the message.',
  qrImageDataUrl: '',
};

export interface IncomeLogEntry {
  id: string;
  amountCentavos: number;
  source: string;
  referenceCode?: string;
  note?: string;
  dayKey: string;
  createdAtMs: number;
}

export function getManilaDayKey(timestampMs: number = Date.now()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date(timestampMs));
}

export function formatPhpFromCentavos(centavos: number): string {
  const safe = Number.isFinite(centavos) ? Math.round(centavos) : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const pesos = Math.floor(abs / 100);
  const cents = abs % 100;
  return `${sign}₱${pesos.toLocaleString('en-PH')}.${String(cents).padStart(2, '0')}`;
}

export function normalizeGcashNumber(raw: string): string | null {
  const digits = String(raw || '').replace(/[\s\-()]/g, '');
  if (/^\+639\d{9}$/.test(digits)) {
    return `0${digits.slice(3)}`;
  }
  if (/^639\d{9}$/.test(digits)) {
    return `0${digits.slice(2)}`;
  }
  if (/^09\d{9}$/.test(digits)) {
    return digits;
  }
  if (/^9\d{9}$/.test(digits)) {
    return `0${digits}`;
  }
  return null;
}

export function maskGcashNumber(num: string): string {
  const clean = normalizeGcashNumber(num) || num;
  if (clean.length < 7) return clean;
  return `${clean.slice(0, 4)}••••${clean.slice(-3)}`;
}

export function isValidUsername(raw: string): boolean {
  return /^[a-zA-Z0-9_.-]{3,24}$/.test(String(raw || '').trim());
}

export function isAdminUsername(raw: string): boolean {
  return String(raw || '').trim().toLowerCase() === ADMIN_USERNAME;
}

export function formatDurationShort(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}
