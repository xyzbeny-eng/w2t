import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  Coins,
  Copy,
  Loader2,
  LogOut,
  Megaphone,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wallet,
  XCircle,
} from 'lucide-react';
import { DEFAULT_RELOAD_ANNOUNCEMENT } from '../lib/appControlDb';
import {
  ADMIN_USERNAME,
  formatDurationShort,
  formatPhpFromCentavos,
  maskGcashNumber,
  type GcashReceiveConfig,
  type IncomeLogEntry,
  type RewardsConfig,
  type RewardsUserSummary,
  type WatchEarnLog,
  type WithdrawalRecord,
  type WithdrawalStatus,
} from '../shared/rewards';
import type { AdminOverviewData } from '../hooks/useRewards';

const INCOME_SOURCES = ['Entrance Fee', 'VIP Room', 'Donation', 'Sponsor'];

function compressQrImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      reject(new Error('Upload a PNG, JPG, or WebP QR image.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read QR image file.'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxDim = 640;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not process QR image.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const out = canvas.toDataURL('image/webp', 0.86);
        if (out.length > 480_000) {
          resolve(canvas.toDataURL('image/jpeg', 0.78));
          return;
        }
        resolve(out);
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

interface RewardsViewProps {
  config: RewardsConfig;
  gcashReceive: GcashReceiveConfig;
  adminRegistered: boolean;
  user: RewardsUserSummary | null;
  withdrawals: WithdrawalRecord[];
  earnLogs: WatchEarnLog[];
  adminOverview: AdminOverviewData | null;
  adminWithdrawals: WithdrawalRecord[];
  adminIncomeLogs: IncomeLogEntry[];
  loading: boolean;
  onRegister: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  onLogin: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  onLogout: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onWithdraw: (input: {
    amountPhp: number;
    gcashNumber: string;
    gcashName: string;
  }) => Promise<{ ok: boolean; error?: string; withdrawal?: WithdrawalRecord }>;
  onGoWatch: () => void;
  onRefreshAdmin: () => Promise<void>;
  onUpdateGcashReceive: (patch: Partial<GcashReceiveConfig>) => Promise<{ ok: boolean; error?: string }>;
  onAddIncomeLog: (input: {
    amountPhp: number;
    source: string;
    referenceCode?: string;
    note?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onDeleteIncomeLog: (id: string) => Promise<{ ok: boolean; error?: string }>;
  onUpdateConfig: (patch: Partial<RewardsConfig>) => Promise<{ ok: boolean; error?: string }>;
  onMarkManualPaid: (id: string, refCode: string) => Promise<{ ok: boolean; error?: string }>;
  onRejectWithdrawal: (id: string, reason: string) => Promise<{ ok: boolean; error?: string }>;
  isGoogleAdmin: boolean;
  googleEmail?: string | null;
  onConnectGoogleAdmin: () => Promise<void>;
  onBroadcastForceRefresh: (input: {
    message: string;
    delaySec: number;
  }) => Promise<{
    ok: boolean;
    notifiedWs?: number;
    syncedFirestore?: boolean;
    error?: string;
  }>;
}

function StatusBadge({ status }: { status: WithdrawalStatus }) {
  const styles: Record<WithdrawalStatus, string> = {
    pending: 'border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#FCD34D]',
    paid: 'border-[#10B981]/45 bg-[#10B981]/15 text-[#6EE7B7]',
    rejected: 'border-[#F43F5E]/40 bg-[#F43F5E]/15 text-[#FDA4AF]',
  };
  const labels: Record<WithdrawalStatus, string> = {
    pending: 'Pending',
    paid: 'Paid',
    rejected: 'Rejected',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${styles[status]}`}
    >
      {status === 'paid' && <CheckCircle2 className="h-3 w-3" />}
      {status === 'pending' && <Clock className="h-3 w-3" />}
      {status === 'rejected' && <XCircle className="h-3 w-3" />}
      {labels[status]}
    </span>
  );
}

export function RewardsView({
  config,
  gcashReceive,
  adminRegistered,
  user,
  withdrawals,
  earnLogs,
  adminOverview,
  adminWithdrawals,
  adminIncomeLogs,
  loading,
  onRegister,
  onLogin,
  onLogout,
  onRefresh,
  onWithdraw,
  onGoWatch,
  onRefreshAdmin,
  onUpdateGcashReceive,
  onAddIncomeLog,
  onDeleteIncomeLog,
  onUpdateConfig,
  onMarkManualPaid,
  onRejectWithdrawal,
  isGoogleAdmin,
  googleEmail,
  onConnectGoogleAdmin,
  onBroadcastForceRefresh,
}: RewardsViewProps) {
  const [authMode, setAuthMode] = useState<'register' | 'login'>('register');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const [selectedTier, setSelectedTier] = useState<number>(config.withdrawalTiersPhp[0] || 1);
  const [gcashNumber, setGcashNumber] = useState('');
  const [gcashName, setGcashName] = useState('');
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [withdrawError, setWithdrawError] = useState('');
  const [withdrawSuccess, setWithdrawSuccess] = useState('');

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [adminNotice, setAdminNotice] = useState('');
  const [adminActionId, setAdminActionId] = useState<string | null>(null);
  const [refInputs, setRefInputs] = useState<Record<string, string>>({});

  const [recvNumberDraft, setRecvNumberDraft] = useState(gcashReceive.gcashNumber);
  const [recvNameDraft, setRecvNameDraft] = useState(gcashReceive.gcashName);
  const [recvFeeDraft, setRecvFeeDraft] = useState(String(gcashReceive.entranceFeePhp));
  const [recvNoteDraft, setRecvNoteDraft] = useState(gcashReceive.supportNote);
  const [recvQrDraft, setRecvQrDraft] = useState(gcashReceive.qrImageDataUrl);
  const [recvSaving, setRecvSaving] = useState(false);

  const [incAmountDraft, setIncAmountDraft] = useState('');
  const [incSourceDraft, setIncSourceDraft] = useState('Entrance Fee');
  const [incRefDraft, setIncRefDraft] = useState('');
  const [incNoteDraft, setIncNoteDraft] = useState('');
  const [incSaving, setIncSaving] = useState(false);
  const [deletingIncId, setDeletingIncId] = useState<string | null>(null);

  const [rateDraft, setRateDraft] = useState(String(config.earnCentavosPerMinute));
  const [capPhpDraft, setCapPhpDraft] = useState(String(Math.round(config.dailyEarnCapCentavos / 100)));
  const [noticeDraft, setNoticeDraft] = useState(config.fundingNotice);
  const [configSaving, setConfigSaving] = useState(false);

  const [reloadMsgDraft, setReloadMsgDraft] = useState(DEFAULT_RELOAD_ANNOUNCEMENT);
  const [reloadDelaySec, setReloadDelaySec] = useState<0 | 5>(5);
  const [reloadSending, setReloadSending] = useState(false);
  const [reloadStatusMsg, setReloadStatusMsg] = useState('');
  const [googleConnecting, setGoogleConnecting] = useState(false);

  useEffect(() => {
    setRecvNumberDraft(gcashReceive.gcashNumber);
    setRecvNameDraft(gcashReceive.gcashName);
    setRecvFeeDraft(String(gcashReceive.entranceFeePhp));
    setRecvNoteDraft(gcashReceive.supportNote);
    setRecvQrDraft(gcashReceive.qrImageDataUrl);
  }, [gcashReceive]);

  useEffect(() => {
    if (!config.withdrawalTiersPhp.includes(selectedTier)) {
      setSelectedTier(config.withdrawalTiersPhp[0] || 1);
    }
    setRateDraft(String(config.earnCentavosPerMinute));
    setCapPhpDraft(String(Math.round(config.dailyEarnCapCentavos / 100)));
    setNoticeDraft(config.fundingNotice);
  }, [config, selectedTier]);

  const handleCopy = async (key: string, value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // clipboard blocked in iframe fallback ignored
    }
  };

  const handleSaveGcashReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecvSaving(true);
    setAdminNotice('');
    try {
      const parsedFee = Number(recvFeeDraft);
      const res = await onUpdateGcashReceive({
        gcashNumber: recvNumberDraft,
        gcashName: recvNameDraft,
        entranceFeePhp: Number.isFinite(parsedFee) ? Math.max(0, Math.round(parsedFee)) : 0,
        supportNote: recvNoteDraft,
        qrImageDataUrl: recvQrDraft,
      });
      setAdminNotice(
        res.ok
          ? 'GCash info & entrance fee saved. Everyone can see it now.'
          : res.error || 'Could not save GCash details.',
      );
    } finally {
      setRecvSaving(false);
    }
  };

  const handleQrFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAdminNotice('');
    try {
      const dataUrl = await compressQrImageFile(file);
      setRecvQrDraft(dataUrl);
      setAdminNotice('QR image loaded. Click Save GCash Info to publish it.');
    } catch (err) {
      setAdminNotice(err instanceof Error ? err.message : 'Failed to load QR image.');
    }
  };

  const handleAddIncomeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIncSaving(true);
    setAdminNotice('');
    try {
      const res = await onAddIncomeLog({
        amountPhp: Number(incAmountDraft),
        source: incSourceDraft,
        referenceCode: incRefDraft.trim() || undefined,
        note: incNoteDraft.trim() || undefined,
      });
      if (res.ok) {
        setIncAmountDraft('');
        setIncRefDraft('');
        setIncNoteDraft('');
        setAdminNotice('GCash payment logged.');
      } else {
        setAdminNotice(res.error || 'Could not log income.');
      }
    } finally {
      setIncSaving(false);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    try {
      const res =
        authMode === 'register'
          ? await onRegister(username.trim(), password)
          : await onLogin(username.trim(), password);
      if (!res.ok) {
        setAuthError(res.error || 'Authentication failed.');
      } else {
        setPassword('');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setWithdrawError('');
    setWithdrawSuccess('');
    setWithdrawBusy(true);
    try {
      const res = await onWithdraw({
        amountPhp: selectedTier,
        gcashNumber: gcashNumber.trim(),
        gcashName: gcashName.trim(),
      });
      if (!res.ok) {
        setWithdrawError(res.error || 'Could not submit withdrawal.');
      } else if (res.withdrawal) {
        setWithdrawSuccess(
          `Withdrawal ${res.withdrawal.id} for ₱${res.withdrawal.amountPhp} queued for manual GCash payout.`,
        );
      }
    } finally {
      setWithdrawBusy(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setConfigSaving(true);
    setAdminNotice('');
    try {
      const res = await onUpdateConfig({
        earnCentavosPerMinute: Number(rateDraft),
        dailyEarnCapCentavos: Math.max(100, Math.round(Number(capPhpDraft) * 100)),
        fundingNotice: noticeDraft,
      });
      setAdminNotice(res.ok ? 'Rewards settings updated.' : res.error || 'Update failed.');
    } finally {
      setConfigSaving(false);
    }
  };

  const capPct = user
    ? Math.min(100, Math.round((user.todayEarnedCentavos / Math.max(1, config.dailyEarnCapCentavos)) * 100))
    : 0;

  const hasPublicGcash = Boolean(gcashReceive.gcashNumber || gcashReceive.qrImageDataUrl);

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Coins className="h-5 w-5 text-[#22D3EE]" aria-hidden="true" />
            <h1 className="font-display text-xl font-bold tracking-tight text-white sm:text-2xl">
              Watch to Earn &amp; GCash Payouts
            </h1>
          </div>
          <p className="text-xs text-[#A1A1AA]">
            Earn {formatPhpFromCentavos(config.earnCentavosPerMinute)} per active minute · Withdraw{' '}
            {config.withdrawalTiersPhp.map((t) => `₱${t}`).join(' / ')} once daily (Asia/Manila).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {user?.isAdmin && (
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#A855F7]/50 bg-[#8B5CF6]/20 px-3 py-1.5 text-[11px] font-semibold text-[#DDD6FE]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#C4B5FD]" />
              Admin: {ADMIN_USERNAME}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#22D3EE]/35 bg-[#06B6D4]/12 px-3 py-1.5 text-[11px] font-semibold text-[#67E8F9]">
            <Wallet className="h-3.5 w-3.5" />
            Manual GCash Payouts
          </span>

          {user && (
            <>
              <button
                type="button"
                onClick={() => void onRefresh()}
                disabled={loading}
                aria-label="Refresh rewards balance"
                className="flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#8B5CF6]/30 bg-[#141422] px-3 text-xs font-medium text-[#E4E4E7] hover:border-[#22D3EE]/50 hover:text-white disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              <button
                type="button"
                onClick={() => void onLogout()}
                className="flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#2E2E3E] bg-[#141422] px-3 text-xs font-medium text-[#A1A1B5] hover:border-[#F43F5E]/50 hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </>
          )}
        </div>
      </div>

      {/* Payout notice */}
      {config.fundingNotice && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-[#8B5CF6]/30 bg-[#121222]/85 px-4 py-3 text-xs text-[#CBD5E1]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#A78BFA]" />
          <p className="leading-relaxed">{config.fundingNotice}</p>
        </div>
      )}

      {/* Public Entrance Fee — Send to GCash card (visible to everyone once kiro saves GCash info) */}
      {hasPublicGcash && (
        <div
          data-testid="public-gcash-entrance-card"
          className="flex flex-col gap-4 rounded-2xl border border-[#22D3EE]/40 bg-gradient-to-r from-[#06B6D4]/15 via-[#10101E] to-[#8B5CF6]/15 p-4 shadow-[0_0_24px_rgba(34,211,238,0.12)] sm:flex-row sm:items-center sm:justify-between sm:p-5"
        >
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <QrCode className="h-4 w-4 text-[#22D3EE]" />
              <span className="text-sm font-bold text-white">Entrance Fee · Send to GCash</span>
              {gcashReceive.entranceFeePhp > 0 && (
                <span className="rounded-lg border border-[#10B981]/50 bg-[#10B981]/15 px-2.5 py-0.5 text-xs font-bold text-[#6EE7B7] tabular-nums">
                  ₱{gcashReceive.entranceFeePhp.toLocaleString('en-PH')} Entrance Fee
                </span>
              )}
            </div>
            {gcashReceive.supportNote && (
              <p className="max-w-xl text-xs leading-relaxed text-[#CBD5E1]">
                {gcashReceive.supportNote}
              </p>
            )}
            {gcashReceive.gcashNumber && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <span className="rounded-lg border border-[#22D3EE]/45 bg-[#090D18] px-3 py-1.5 font-mono text-sm font-bold text-[#67E8F9] tabular-nums">
                  {gcashReceive.gcashNumber}
                </span>
                {gcashReceive.gcashName && (
                  <span className="text-xs font-semibold text-[#E4E4E7]">
                    {gcashReceive.gcashName}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void handleCopy('operator', gcashReceive.gcashNumber)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2A2A3E] bg-[#141422] px-2.5 text-[11px] font-semibold text-[#E4E4E7] hover:border-[#22D3EE]/50 hover:text-white"
                >
                  {copiedKey === 'operator' ? (
                    <>
                      <Check className="h-3 w-3 text-[#6EE7B7]" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
          {gcashReceive.qrImageDataUrl && (
            <img
              src={gcashReceive.qrImageDataUrl}
              alt="GCash QR code"
              className="h-28 w-28 shrink-0 rounded-xl border border-[#22D3EE]/40 bg-white object-contain p-1 shadow-[0_0_20px_rgba(34,211,238,0.2)]"
            />
          )}
        </div>
      )}

      {!user ? (
        <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
          <form
            onSubmit={(e) => void handleAuthSubmit(e)}
            className="space-y-4 rounded-2xl border border-[#8B5CF6]/35 bg-[#10101D]/90 p-5 shadow-[0_0_28px_rgba(139,92,246,0.12)] sm:p-6"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-white">
                {authMode === 'register' ? 'Create Rewards Account' : 'Sign In to Rewards'}
              </h2>
              <div className="flex rounded-xl border border-[#26263A] bg-[#0B0B14] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('register');
                    setAuthError('');
                  }}
                  className={`rounded-lg px-3 py-1 font-semibold transition-colors ${
                    authMode === 'register' ? 'bg-[#8B5CF6] text-white' : 'text-[#8E8E98]'
                  }`}
                >
                  Register
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setAuthError('');
                  }}
                  className={`rounded-lg px-3 py-1 font-semibold transition-colors ${
                    authMode === 'login' ? 'bg-[#8B5CF6] text-white' : 'text-[#8E8E98]'
                  }`}
                >
                  Sign In
                </button>
              </div>
            </div>

            <div className="space-y-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[#A1A1B5]">Username</span>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={24}
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. juan_delacruz"
                  className="min-h-[44px] w-full rounded-xl border border-[#2A2A3E] bg-[#090912] px-3.5 text-sm text-white placeholder-[#5B5B72] focus:border-[#22D3EE] focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[#A1A1B5]">Password</span>
                <input
                  type="password"
                  required
                  minLength={6}
                  maxLength={128}
                  autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="min-h-[44px] w-full rounded-xl border border-[#2A2A3E] bg-[#090912] px-3.5 text-sm text-white placeholder-[#5B5B72] focus:border-[#22D3EE] focus:outline-none"
                />
              </label>
            </div>

            {authError && (
              <p className="rounded-xl border border-[#F43F5E]/35 bg-[#F43F5E]/10 px-3 py-2 text-xs text-[#FDA4AF]">
                {authError}
              </p>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] px-5 text-sm font-semibold text-white shadow-[0_0_20px_rgba(34,211,238,0.28)] hover:from-[#A855F7] hover:to-[#22D3EE] disabled:opacity-60"
            >
              {authBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              {authMode === 'register' ? 'Create Account & Start Earning' : 'Sign In'}
            </button>

            <div className="space-y-2 rounded-xl border border-[#22D3EE]/20 bg-[#090C18] px-3 py-2.5 text-[11px] leading-relaxed text-[#94A3B8]">
              {isGoogleAdmin && !adminRegistered ? (
                <p>
                  Owner verified ({googleEmail}): switch to{' '}
                  <strong className="text-[#E4E4E7]">Register</strong>, enter username{' '}
                  <strong className="font-mono text-[#67E8F9]">{ADMIN_USERNAME}</strong> and your
                  password to activate the Admin Panel.
                </p>
              ) : !adminRegistered && username.trim().toLowerCase() === ADMIN_USERNAME ? (
                <>
                  <p>This reserved username requires owner verification before registering.</p>
                  <button
                    type="button"
                    disabled={googleConnecting}
                    onClick={async () => {
                      setGoogleConnecting(true);
                      try {
                        await onConnectGoogleAdmin();
                      } finally {
                        setGoogleConnecting(false);
                      }
                    }}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-3 text-[11px] font-semibold text-[#FCD34D] hover:bg-[#F59E0B]/25 disabled:opacity-60"
                  >
                    {googleConnecting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Cloud className="h-3.5 w-3.5" />
                    )}
                    Verify Owner with Google
                  </button>
                </>
              ) : (
                <p>
                  Cleared browser data? Your account stays saved on the server—just tap{' '}
                  <strong className="text-[#E4E4E7]">Sign In</strong> with your username and
                  password.
                </p>
              )}
            </div>
          </form>

          <div className="space-y-4 rounded-2xl border border-[#22D3EE]/25 bg-[#0D1020]/85 p-5 sm:p-6">
            <h2 className="font-display text-base font-bold text-white">How Watch-to-Earn Works</h2>
            <ol className="space-y-3 text-xs leading-relaxed text-[#CBD5E1]">
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#8B5CF6]/20 font-bold text-[#C4B5FD]">
                  1
                </span>
                <span>
                  Create a unique account (duplicate names are blocked), then open any movie or
                  series room and hit Play.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#22D3EE]/20 font-bold text-[#67E8F9]">
                  2
                </span>
                <span>
                  The server verifies active playback heartbeats every ~15 seconds and credits{' '}
                  <strong className="text-white">
                    {formatPhpFromCentavos(config.earnCentavosPerMinute)}/min
                  </strong>{' '}
                  up to{' '}
                  <strong className="text-white">
                    {formatPhpFromCentavos(config.dailyEarnCapCentavos)}/day
                  </strong>
                  .
                </span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#10B981]/20 font-bold text-[#6EE7B7]">
                  3
                </span>
                <span>
                  Request a manual GCash payout for{' '}
                  <strong className="text-white">
                    {config.withdrawalTiersPhp.map((t) => `₱${t}`).join(', ')}
                  </strong>{' '}
                  once per calendar day (Asia/Manila).
                </span>
              </li>
            </ol>
          </div>
        </div>
      ) : (
        <>
          {/* Balance KPI Grid */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-[#22D3EE]/40 bg-gradient-to-br from-[#06B6D4]/15 to-[#0E101E] p-4 shadow-[0_0_24px_rgba(34,211,238,0.12)]">
              <p className="text-[11px] font-medium text-[#A5F3FC]">Available Balance</p>
              <p
                data-testid="rewards-balance"
                className="mt-1 font-display text-2xl font-bold text-white tabular-nums"
              >
                {formatPhpFromCentavos(user.balanceCentavos)}
              </p>
              <p className="mt-1 text-[11px] text-[#8E8EA8]">@{user.username}</p>
            </div>

            <div className="rounded-2xl border border-[#8B5CF6]/35 bg-[#10101E] p-4">
              <p className="text-[11px] font-medium text-[#C4B5FD]">Earned Today</p>
              <p className="mt-1 font-display text-2xl font-bold text-white tabular-nums">
                {formatPhpFromCentavos(user.todayEarnedCentavos)}
              </p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#1E1E32]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#8B5CF6] to-[#22D3EE]"
                  style={{ width: `${capPct}%` }}
                />
              </div>
              <p className="mt-1 text-[10px] text-[#8E8EA8] tabular-nums">
                {capPct}% of {formatPhpFromCentavos(config.dailyEarnCapCentavos)} cap
              </p>
            </div>

            <div className="rounded-2xl border border-[#26263A] bg-[#10101E] p-4">
              <p className="text-[11px] font-medium text-[#A1A1B5]">Watched Today</p>
              <p className="mt-1 font-display text-2xl font-bold text-white tabular-nums">
                {formatDurationShort(user.todayWatchSeconds)}
              </p>
              <button
                type="button"
                onClick={onGoWatch}
                className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[#67E8F9] hover:text-white"
              >
                <Play className="h-3 w-3" />
                Watch to earn more
              </button>
            </div>

            <div className="rounded-2xl border border-[#26263A] bg-[#10101E] p-4">
              <p className="text-[11px] font-medium text-[#A1A1B5]">Daily Payout Slot</p>
              <p className="mt-1 font-display text-lg font-bold text-white">
                {user.withdrewToday ? 'Used today' : 'Available'}
              </p>
              <p className="mt-1 text-[11px] text-[#8E8EA8]">
                {user.withdrewToday && user.todayWithdrawal
                  ? `${formatPhpFromCentavos(user.todayWithdrawal.amountCentavos)} · ${user.todayWithdrawal.status}`
                  : `Total paid: ${formatPhpFromCentavos(user.totalWithdrawnCentavos)}`}
              </p>
            </div>
          </div>

          {/* Withdraw + Activity */}
          <div className="grid gap-5 lg:grid-cols-[0.95fr_1.05fr]">
            <form
              onSubmit={(e) => void handleWithdrawSubmit(e)}
              className="space-y-4 rounded-2xl border border-[#8B5CF6]/35 bg-[#10101D]/90 p-5"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-white">Withdraw to GCash</h2>
                <span className="text-[11px] text-[#8E8EA8] tabular-nums">
                  {user.todayDayKey} · PHT
                </span>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-[#A1A1B5]">Choose Amount (1x per day)</p>
                <div className="grid grid-cols-4 gap-2">
                  {config.withdrawalTiersPhp.map((tier) => {
                    const active = selectedTier === tier;
                    const affordable = user.balanceCentavos >= tier * 100;
                    return (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => setSelectedTier(tier)}
                        className={`min-h-[46px] rounded-xl border text-sm font-bold tabular-nums transition-all ${
                          active
                            ? 'border-[#22D3EE] bg-[#06B6D4]/20 text-white shadow-[0_0_16px_rgba(34,211,238,0.28)]'
                            : 'border-[#2A2A3E] bg-[#0A0A14] text-[#CBD5E1] hover:border-[#8B5CF6]/60'
                        } ${!affordable ? 'opacity-55' : ''}`}
                      >
                        ₱{tier}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[#A1A1B5]">GCash Mobile Number</span>
                <input
                  type="tel"
                  required
                  value={gcashNumber}
                  onChange={(e) => setGcashNumber(e.target.value)}
                  placeholder="09171234567"
                  className="min-h-[44px] w-full rounded-xl border border-[#2A2A3E] bg-[#090912] px-3.5 text-sm text-white placeholder-[#5B5B72] focus:border-[#22D3EE] focus:outline-none tabular-nums"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[#A1A1B5]">GCash Account Name</span>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={gcashName}
                  onChange={(e) => setGcashName(e.target.value)}
                  placeholder="Registered full name"
                  className="min-h-[44px] w-full rounded-xl border border-[#2A2A3E] bg-[#090912] px-3.5 text-sm text-white placeholder-[#5B5B72] focus:border-[#22D3EE] focus:outline-none"
                />
              </label>

              {withdrawError && (
                <p className="rounded-xl border border-[#F43F5E]/35 bg-[#F43F5E]/10 px-3 py-2 text-xs text-[#FDA4AF]">
                  {withdrawError}
                </p>
              )}
              {withdrawSuccess && (
                <p className="rounded-xl border border-[#10B981]/35 bg-[#10B981]/10 px-3 py-2 text-xs text-[#6EE7B7]">
                  {withdrawSuccess}
                </p>
              )}

              <button
                type="submit"
                disabled={
                  withdrawBusy ||
                  user.withdrewToday ||
                  user.balanceCentavos < selectedTier * 100
                }
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#06B6D4] to-[#8B5CF6] px-5 text-sm font-semibold text-white shadow-[0_0_20px_rgba(34,211,238,0.22)] hover:from-[#22D3EE] hover:to-[#A855F7] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {withdrawBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                {user.withdrewToday
                  ? 'Daily Withdrawal Used (Try Tomorrow)'
                  : user.balanceCentavos < selectedTier * 100
                    ? `Need ${formatPhpFromCentavos(selectedTier * 100)} to Withdraw ₱${selectedTier}`
                    : `Request ₱${selectedTier} GCash Payout`}
              </button>
            </form>

            <div className="space-y-4">
              {/* Withdrawal history */}
              <div className="space-y-3 rounded-2xl border border-[#26263A] bg-[#10101D]/90 p-5">
                <h2 className="font-display text-sm font-bold text-white">Your Withdrawals</h2>
                {withdrawals.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[#71718A]">
                    No withdrawal requests yet.
                  </p>
                ) : (
                  <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                    {withdrawals.map((w) => (
                      <div
                        key={w.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#222236] bg-[#0B0B15] px-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-white tabular-nums">
                              {formatPhpFromCentavos(w.amountCentavos)}
                            </span>
                            <StatusBadge status={w.status} />
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-[#8E8EA8]">
                            {maskGcashNumber(w.gcashNumber)} · {w.dayKey}
                            {w.referenceCode ? ` · Ref ${w.referenceCode}` : ''}
                          </p>
                        </div>
                        <span className="font-mono text-[10px] text-[#6B6B85]">{w.id}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Watch Earnings */}
              <div className="space-y-3 rounded-2xl border border-[#26263A] bg-[#10101D]/90 p-5">
                <h2 className="font-display text-sm font-bold text-white">Recent Watch Earnings</h2>
                {earnLogs.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[#71718A]">
                    Play any title while signed in to start earning.
                  </p>
                ) : (
                  <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                    {earnLogs.map((log) => (
                      <div
                        key={log.id}
                        className="flex items-center justify-between gap-3 rounded-xl bg-[#0B0B15] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-[#E4E4E7]">{log.mediaTitle}</p>
                          <p className="text-[10px] text-[#71718A] tabular-nums">
                            +{log.secondsCredited}s active · {log.dayKey}
                          </p>
                        </div>
                        <span className="shrink-0 font-bold text-[#6EE7B7] tabular-nums">
                          +{formatPhpFromCentavos(log.centavosEarned)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Admin Panel — rendered ONLY for username "kiro" */}
      {user?.isAdmin && (
        <section
          data-testid="kiro-admin-panel"
          className="space-y-5 rounded-2xl border border-[#8B5CF6]/45 bg-[#0C0C18]/95 p-5 shadow-[0_0_32px_rgba(139,92,246,0.14)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222238] pb-3.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#C4B5FD]" />
              <div>
                <h2 className="font-display text-sm font-bold text-white">
                  Admin Panel ({ADMIN_USERNAME}) · GCash &amp; Manual Payouts
                </h2>
                <p className="text-[11px] text-[#8E8EA8]">
                  Only your <span className="font-mono text-[#CBD5E1]">{ADMIN_USERNAME}</span>{' '}
                  account can see and edit this panel.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void onRefreshAdmin()}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#2A2A3E] bg-[#141422] px-3 text-xs text-[#E4E4E7] hover:border-[#22D3EE]/40 hover:bg-[#1E1E32]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh Data
            </button>
          </div>

          {/* Broadcast Update Popup + Force Refresh All (ais-pre & Rooms) */}
          <div className="rounded-xl bg-gradient-to-br from-[#22D3EE]/45 via-[#A855F7]/45 to-[#EC4899]/45 p-[1px]">
            <div className="space-y-3 rounded-[11px] bg-[#0B0D18]/95 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#22D3EE]/40 bg-[#06B6D4]/15 text-[#67E8F9]">
                    <Megaphone className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-white">
                      Force Refresh Viewers (ais-pre &amp; Live Rooms)
                    </h3>
                    <p className="text-[11px] text-[#94A3B8]">
                      Magpapa-popup muna ng announcement sa lahat ng nag-join bago mag-auto reload (your admin session stays signed in).
                    </p>
                  </div>
                </div>
                {isGoogleAdmin ? (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#10B981]/40 bg-[#10B981]/15 px-2.5 py-1 text-[11px] font-semibold text-[#6EE7B7]">
                    <Cloud className="h-3.5 w-3.5" />
                    ais-pre Sync Ready ({googleEmail})
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={googleConnecting}
                    onClick={async () => {
                      setGoogleConnecting(true);
                      try {
                        await onConnectGoogleAdmin();
                      } finally {
                        setGoogleConnecting(false);
                      }
                    }}
                    className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-2.5 text-[11px] font-semibold text-[#FCD34D] hover:bg-[#F59E0B]/25 disabled:opacity-60"
                  >
                    {googleConnecting ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Cloud className="h-3 w-3" />
                    )}
                    Connect Google (kiroshiko70) for ais-pre
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  {
                    label: 'Fixes & Better Experience',
                    text: 'May bagong update at fixes para mas smooth at better experience ang panonood. Magre-reload ang app saglit.',
                  },
                  {
                    label: 'New Movies & Links',
                    text: 'May bagong dagdag na movies at live links! Magre-reload ang app para ma-load ang latest catalog.',
                  },
                  {
                    label: 'Live TV / Room Fix',
                    text: 'Na-update at na-fix ang Live TV at room sync. Magre-reload ang app para makuha ang latest version.',
                  },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setReloadMsgDraft(preset.text)}
                    className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] transition-colors hover:border-[#22D3EE]/40 hover:bg-white/10 hover:text-white"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <textarea
                rows={2}
                maxLength={280}
                value={reloadMsgDraft}
                onChange={(e) => setReloadMsgDraft(e.target.value)}
                placeholder="Type update announcement for joined viewers..."
                className="w-full rounded-lg border border-[#2A2A3E] bg-[#090912] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-[#22D3EE] focus:outline-none"
              />

              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setReloadDelaySec(5)}
                    className={`min-h-[34px] rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${
                      reloadDelaySec === 5
                        ? 'border-[#22D3EE]/60 bg-[#06B6D4]/20 text-[#67E8F9]'
                        : 'border-[#2A2A3E] bg-[#141422] text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    Popup Announce (5s) + Reload
                  </button>
                  <button
                    type="button"
                    onClick={() => setReloadDelaySec(0)}
                    className={`min-h-[34px] rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${
                      reloadDelaySec === 0
                        ? 'border-[#EC4899]/60 bg-[#EC4899]/20 text-[#F9A8D4]'
                        : 'border-[#2A2A3E] bg-[#141422] text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    Instant Force Reload
                  </button>
                </div>

                <button
                  type="button"
                  disabled={reloadSending}
                  onClick={async () => {
                    setReloadSending(true);
                    setReloadStatusMsg('');
                    try {
                      const res = await onBroadcastForceRefresh({
                        message: reloadMsgDraft,
                        delaySec: reloadDelaySec,
                      });
                      if (!res.ok) {
                        setReloadStatusMsg(res.error || 'Could not trigger force refresh.');
                      } else {
                        const parts: string[] = [
                          `Live rooms notified: ${res.notifiedWs ?? 0}`,
                          res.syncedFirestore
                            ? 'ais-pre cloud sync pushed!'
                            : 'connect Google (kiroshiko70) if pushing from ais-dev to ais-pre',
                        ];
                        setReloadStatusMsg(`Update broadcast sent (${parts.join(' · ')}).`);
                      }
                    } finally {
                      setReloadSending(false);
                    }
                  }}
                  className="inline-flex min-h-[38px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#06B6D4] via-[#A855F7] to-[#EC4899] px-4 text-xs font-bold text-white shadow-[0_0_20px_rgba(34,211,238,0.35),0_0_14px_rgba(236,72,153,0.3)] transition-all hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
                >
                  {reloadSending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Announce &amp; Force Refresh All
                </button>
              </div>

              {reloadStatusMsg && (
                <p className="rounded-lg border border-[#22D3EE]/35 bg-[#06B6D4]/10 px-3 py-2 text-[11px] text-[#A5F3FC]">
                  {reloadStatusMsg}
                </p>
              )}
            </div>
          </div>

          {!hasPublicGcash && (
            <div className="flex items-start gap-2 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3.5 py-2.5 text-xs text-[#FCD34D]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                Add your GCash number and entrance fee below, then click{' '}
                <strong>Save GCash Info</strong> so everyone sees where to send payment immediately.
              </p>
            </div>
          )}

          {/* Real Cash Flow Summary: GCash In vs Payouts Out */}
          {adminOverview && (
            <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              <div className="rounded-xl border border-[#10B981]/35 bg-[#10B981]/10 p-3">
                <p className="flex items-center gap-1 text-[11px] font-medium text-[#6EE7B7]">
                  <ArrowDownLeft className="h-3.5 w-3.5" />
                  GCash In (Logged)
                </p>
                <p
                  data-testid="operator-gcash-in"
                  className="mt-1 font-display text-lg font-bold text-white tabular-nums"
                >
                  {formatPhpFromCentavos(adminOverview.totalIncomeCentavos)}
                </p>
                <p className="text-[10px] text-[#A7F3D0]/80 tabular-nums">
                  {adminOverview.incomeCount} entries
                </p>
              </div>
              <div className="rounded-xl border border-[#F43F5E]/35 bg-[#F43F5E]/10 p-3">
                <p className="flex items-center gap-1 text-[11px] font-medium text-[#FDA4AF]">
                  <ArrowUpRight className="h-3.5 w-3.5" />
                  Payouts Out (Paid)
                </p>
                <p
                  data-testid="operator-payouts-out"
                  className="mt-1 font-display text-lg font-bold text-white tabular-nums"
                >
                  {formatPhpFromCentavos(adminOverview.paidCentavos)}
                </p>
                <p className="text-[10px] text-[#FECDD3]/80 tabular-nums">
                  {adminOverview.paidCount} paid · Pending{' '}
                  {formatPhpFromCentavos(adminOverview.pendingCentavos)}
                </p>
              </div>
              <div className="rounded-xl border border-[#22D3EE]/35 bg-[#06B6D4]/10 p-3">
                <p className="text-[11px] font-medium text-[#67E8F9]">Net Cash (In − Out)</p>
                <p
                  data-testid="operator-net-cash"
                  className={`mt-1 font-display text-lg font-bold tabular-nums ${
                    adminOverview.netCashCentavos < 0 ? 'text-[#FDA4AF]' : 'text-white'
                  }`}
                >
                  {formatPhpFromCentavos(adminOverview.netCashCentavos)}
                </p>
                <p className="text-[10px] text-[#A5F3FC]/80 tabular-nums">
                  After pending:{' '}
                  {formatPhpFromCentavos(adminOverview.availableAfterPendingCentavos)}
                </p>
              </div>
              <div className="rounded-xl border border-[#8B5CF6]/35 bg-[#8B5CF6]/10 p-3">
                <p className="text-[11px] font-medium text-[#C4B5FD]">Watch Credits Owed</p>
                <p className="mt-1 font-display text-lg font-bold text-white tabular-nums">
                  {formatPhpFromCentavos(adminOverview.totalBalanceOwedCentavos)}
                </p>
                <p className="text-[10px] text-[#DDD6FE]/80 tabular-nums">
                  {adminOverview.userCount} users · {adminOverview.pendingCount} pending
                </p>
              </div>
            </div>
          )}

          {adminNotice && (
            <p className="rounded-xl border border-[#8B5CF6]/35 bg-[#8B5CF6]/12 px-3 py-2 text-xs text-[#DDD6FE]">
              {adminNotice}
            </p>
          )}

          {/* Set GCash & Entrance Fee + Manual Income Log */}
          <div className="grid gap-4 lg:grid-cols-2">
            <form
              onSubmit={(e) => void handleSaveGcashReceive(e)}
              className="space-y-3 rounded-xl border border-[#22D3EE]/30 bg-[#0B0D18] p-4"
            >
              <div className="flex items-center gap-2 text-xs font-bold text-white">
                <QrCode className="h-4 w-4 text-[#22D3EE]" />
                Set GCash &amp; Entrance Fee
              </div>

              <div className="grid gap-2.5 sm:grid-cols-3">
                <label className="space-y-1 text-[11px] text-[#94A3B8]">
                  <span>Entrance Fee (₱)</span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    step={1}
                    value={recvFeeDraft}
                    onChange={(e) => setRecvFeeDraft(e.target.value)}
                    placeholder="10"
                    className="min-h-[38px] w-full rounded-lg border border-[#2A2A3E] bg-[#090912] px-2.5 text-xs text-white tabular-nums focus:border-[#22D3EE] focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-[#94A3B8]">
                  <span>Your GCash Number</span>
                  <input
                    type="tel"
                    value={recvNumberDraft}
                    onChange={(e) => setRecvNumberDraft(e.target.value)}
                    placeholder="09171234567"
                    className="min-h-[38px] w-full rounded-lg border border-[#2A2A3E] bg-[#090912] px-2.5 text-xs text-white tabular-nums focus:border-[#22D3EE] focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-[#94A3B8]">
                  <span>Account Name</span>
                  <input
                    type="text"
                    maxLength={80}
                    value={recvNameDraft}
                    onChange={(e) => setRecvNameDraft(e.target.value)}
                    placeholder="Your full name"
                    className="min-h-[38px] w-full rounded-lg border border-[#2A2A3E] bg-[#090912] px-2.5 text-xs text-white focus:border-[#22D3EE] focus:outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-[11px] text-[#94A3B8]">
                <span>Payment Note (shown to users)</span>
                <input
                  type="text"
                  maxLength={200}
                  value={recvNoteDraft}
                  onChange={(e) => setRecvNoteDraft(e.target.value)}
                  placeholder="Send entrance fee via GCash and put your username in the message."
                  className="min-h-[38px] w-full rounded-lg border border-[#2A2A3E] bg-[#090912] px-2.5 text-xs text-white focus:border-[#22D3EE] focus:outline-none"
                />
              </label>

              <div className="flex flex-wrap items-center gap-3 pt-0.5">
                {recvQrDraft ? (
                  <img
                    src={recvQrDraft}
                    alt="GCash QR preview"
                    className="h-16 w-16 rounded-lg border border-[#22D3EE]/40 bg-white object-contain p-0.5"
                  />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-lg border border-dashed border-[#2A2A3E] bg-[#090912] text-[#64748B]">
                    <QrCode className="h-6 w-6" />
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#22D3EE]/40 bg-[#06B6D4]/15 px-3 text-xs font-semibold text-[#67E8F9] hover:bg-[#06B6D4]/25">
                    <Upload className="h-3.5 w-3.5" />
                    Upload QR
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleQrFileSelect(e)}
                      className="sr-only"
                    />
                  </label>
                  {recvQrDraft && (
                    <button
                      type="button"
                      onClick={() => setRecvQrDraft('')}
                      className="min-h-[36px] rounded-lg border border-[#2A2A3E] bg-[#141422] px-2.5 text-[11px] text-[#FDA4AF] hover:border-[#F43F5E]/40"
                    >
                      Remove QR
                    </button>
                  )}
                </div>
              </div>

              <button
                type="submit"
                disabled={recvSaving}
                className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#06B6D4] to-[#8B5CF6] px-4 text-xs font-semibold text-white hover:from-[#22D3EE] hover:to-[#A855F7] disabled:opacity-60"
              >
                {recvSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save GCash Info
              </button>
            </form>

            {/* Manual Income Log */}
            <div className="space-y-3 rounded-xl border border-[#10B981]/30 bg-[#0B0D18] p-4">
              <div className="flex items-center gap-2 text-xs font-bold text-white">
                <ArrowDownLeft className="h-4 w-4 text-[#6EE7B7]" />
                Manual GCash Income Log
              </div>

              <form onSubmit={(e) => void handleAddIncomeSubmit(e)} className="space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {INCOME_SOURCES.map((src) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setIncSourceDraft(src)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        incSourceDraft === src
                          ? 'border-[#10B981]/60 bg-[#10B981]/20 text-[#6EE7B7]'
                          : 'border-[#26263A] bg-[#090912] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {src}
                    </button>
                  ))}
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={incAmountDraft}
                    onChange={(e) => setIncAmountDraft(e.target.value)}
                    placeholder="Amount (PHP)"
                    className="min-h-[38px] rounded-lg border border-[#2A2A3E] bg-[#090912] px-2.5 text-xs text-white tabular-nums focus:border-[#10B981] focus:outline-none"
                  />
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={incSourceDraft}
                    onChange={(e) => setIncSourceDraft(e.target.value)}
                    placeholder="Source"
                    className="min-h-[38px] rounded-lg border border-[#2A2A3E] bg-[#090912] px-2.5 text-xs text-white focus:border-[#10B981] focus:outline-none"
                  />
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    maxLength={64}
                    value={incRefDraft}
                    onChange={(e) => setIncRefDraft(e.target.value)}
                    placeholder="GCash Ref # (optional)"
                    className="min-h-[38px] rounded-lg border border-[#2A2A3E] bg-[#090912] px-2.5 text-xs text-white focus:border-[#10B981] focus:outline-none"
                  />
                  <input
                    type="text"
                    maxLength={160}
                    value={incNoteDraft}
                    onChange={(e) => setIncNoteDraft(e.target.value)}
                    placeholder="From @username (optional)"
                    className="min-h-[38px] rounded-lg border border-[#2A2A3E] bg-[#090912] px-2.5 text-xs text-white focus:border-[#10B981] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={incSaving}
                  className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#10B981]/90 px-4 text-xs font-semibold text-[#042F2E] hover:bg-[#34D399] disabled:opacity-60"
                >
                  {incSaving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  Log GCash In
                </button>
              </form>

              {adminIncomeLogs.length > 0 && (
                <div className="max-h-40 space-y-1.5 overflow-y-auto border-t border-[#1E2235] pt-2.5 pr-1">
                  {adminIncomeLogs.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[#090912] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-[#6EE7B7] tabular-nums">
                          +{formatPhpFromCentavos(entry.amountCentavos)}
                        </span>{' '}
                        <span className="text-[#E4E4E7]">{entry.source}</span>
                        <p className="truncate text-[10px] text-[#64748B]">
                          {entry.dayKey}
                          {entry.referenceCode ? ` · Ref ${entry.referenceCode}` : ''}
                          {entry.note ? ` · ${entry.note}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label={`Delete income log ${entry.id}`}
                        disabled={deletingIncId === entry.id}
                        onClick={async () => {
                          setDeletingIncId(entry.id);
                          try {
                            await onDeleteIncomeLog(entry.id);
                          } finally {
                            setDeletingIncId(null);
                          }
                        }}
                        className="rounded-md p-1 text-[#64748B] hover:bg-[#F43F5E]/15 hover:text-[#FDA4AF]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Withdrawal Queue */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-bold text-white">Withdrawal Requests Queue</h3>
            {adminWithdrawals.length === 0 ? (
              <p className="rounded-xl border border-[#1E1E32] bg-[#090912] py-6 text-center text-xs text-[#6B6B85]">
                No withdrawal requests yet.
              </p>
            ) : (
              <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                {adminWithdrawals.map((w) => {
                  const busy = adminActionId === w.id;
                  return (
                    <div
                      key={w.id}
                      className="flex flex-col gap-2.5 rounded-xl border border-[#24243B] bg-[#0A0A14] p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-white tabular-nums">
                            {formatPhpFromCentavos(w.amountCentavos)}
                          </span>
                          <StatusBadge status={w.status} />
                          <span className="font-medium text-[#C4B5FD]">@{w.username}</span>
                          <span className="text-[11px] text-[#71718A]">{w.dayKey}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#CBD5E1]">
                          <span className="font-mono tabular-nums">{w.gcashNumber}</span>
                          <button
                            type="button"
                            onClick={() => void handleCopy(w.id, w.gcashNumber)}
                            className="inline-flex items-center gap-1 rounded border border-[#2A2A3E] bg-[#141422] px-1.5 py-0.5 text-[10px] text-[#94A3B8] hover:text-white"
                          >
                            {copiedKey === w.id ? (
                              <>
                                <Check className="h-2.5 w-2.5 text-[#6EE7B7]" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-2.5 w-2.5" />
                                Copy
                              </>
                            )}
                          </button>
                          <span>· {w.gcashName}</span>
                          {w.referenceCode && <span>· Ref: {w.referenceCode}</span>}
                        </div>
                      </div>

                      {w.status === 'pending' && (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={refInputs[w.id] || ''}
                            onChange={(e) =>
                              setRefInputs((prev) => ({ ...prev, [w.id]: e.target.value }))
                            }
                            placeholder="GCash Ref #"
                            className="min-h-[34px] w-28 rounded-lg border border-[#2A2A3E] bg-[#090912] px-2 text-[11px] text-white focus:border-[#10B981] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setAdminActionId(w.id);
                              try {
                                const res = await onMarkManualPaid(w.id, refInputs[w.id] || '');
                                setAdminNotice(
                                  res.ok
                                    ? `Marked ${w.id} as paid.`
                                    : res.error || 'Failed to mark paid.',
                                );
                              } finally {
                                setAdminActionId(null);
                              }
                            }}
                            className="min-h-[34px] rounded-lg border border-[#10B981]/50 bg-[#10B981]/20 px-2.5 text-[11px] font-semibold text-[#6EE7B7] hover:bg-[#10B981]/30 disabled:opacity-45"
                          >
                            Mark Paid
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setAdminActionId(w.id);
                              try {
                                const res = await onRejectWithdrawal(w.id, 'Refunded by kiro');
                                setAdminNotice(
                                  res.ok
                                    ? `Rejected and refunded ${w.id}.`
                                    : res.error || 'Reject failed.',
                                );
                              } finally {
                                setAdminActionId(null);
                              }
                            }}
                            className="min-h-[34px] rounded-lg border border-[#F43F5E]/40 bg-[#F43F5E]/15 px-2.5 text-[11px] font-semibold text-[#FDA4AF] hover:bg-[#F43F5E]/25 disabled:opacity-45"
                          >
                            Reject &amp; Refund
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Rewards rate config */}
          <form
            onSubmit={(e) => void handleSaveConfig(e)}
            className="grid gap-3 rounded-xl border border-[#222236] bg-[#090912] p-4 sm:grid-cols-[1fr_1fr_2fr_auto]"
          >
            <label className="space-y-1 text-[11px] text-[#8E8EA8]">
              <span>Centavos / min</span>
              <input
                type="number"
                min={1}
                max={5000}
                value={rateDraft}
                onChange={(e) => setRateDraft(e.target.value)}
                className="min-h-[38px] w-full rounded-lg border border-[#2A2A3E] bg-[#0F0F1C] px-2.5 text-xs text-white"
              />
            </label>
            <label className="space-y-1 text-[11px] text-[#8E8EA8]">
              <span>Daily cap (PHP)</span>
              <input
                type="number"
                min={1}
                max={10000}
                value={capPhpDraft}
                onChange={(e) => setCapPhpDraft(e.target.value)}
                className="min-h-[38px] w-full rounded-lg border border-[#2A2A3E] bg-[#0F0F1C] px-2.5 text-xs text-white"
              />
            </label>
            <label className="space-y-1 text-[11px] text-[#8E8EA8]">
              <span>Payout notice banner</span>
              <input
                type="text"
                maxLength={240}
                value={noticeDraft}
                onChange={(e) => setNoticeDraft(e.target.value)}
                className="min-h-[38px] w-full rounded-lg border border-[#2A2A3E] bg-[#0F0F1C] px-2.5 text-xs text-white"
              />
            </label>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={configSaving}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#8B5CF6] px-4 text-xs font-semibold text-white hover:bg-[#A855F7] disabled:opacity-60"
              >
                <Settings2 className="h-3.5 w-3.5" />
                Save
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
