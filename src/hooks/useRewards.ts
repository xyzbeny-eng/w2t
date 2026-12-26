import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_GCASH_RECEIVE,
  DEFAULT_REWARDS_CONFIG,
  type GcashReceiveConfig,
  type IncomeLogEntry,
  type RewardsConfig,
  type RewardsUserSummary,
  type WatchEarnLog,
  type WithdrawalRecord,
} from '../shared/rewards';

export interface AdminOverviewData {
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
}

export function useRewards() {
  // Single session token kept strictly in React memory (never persisted in localStorage/sessionStorage)
  const tokenRef = useRef<string | null>(null);

  const [config, setConfig] = useState<RewardsConfig>(DEFAULT_REWARDS_CONFIG);
  const [gcashReceive, setGcashReceive] = useState<GcashReceiveConfig>(DEFAULT_GCASH_RECEIVE);
  const [adminRegistered, setAdminRegistered] = useState(false);

  const [user, setUser] = useState<RewardsUserSummary | null>(null);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRecord[]>([]);
  const [earnLogs, setEarnLogs] = useState<WatchEarnLog[]>([]);
  const [lastEarnFlash, setLastEarnFlash] = useState<{ centavos: number; ts: number } | null>(null);

  const [adminOverview, setAdminOverview] = useState<AdminOverviewData | null>(null);
  const [adminWithdrawals, setAdminWithdrawals] = useState<WithdrawalRecord[]>([]);
  const [adminIncomeLogs, setAdminIncomeLogs] = useState<IncomeLogEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const refreshPublicConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/rewards/config');
      const json = await res.json();
      if (json?.ok) {
        if (json.config) setConfig(json.config);
        if (json.gcashReceive) setGcashReceive(json.gcashReceive);
        if (typeof json.adminRegistered === 'boolean') setAdminRegistered(json.adminRegistered);
      }
    } catch {
      // keep existing config on transient error
    }
  }, []);

  useEffect(() => {
    void refreshPublicConfig();
  }, [refreshPublicConfig]);

  const clearAdminData = useCallback(() => {
    setAdminOverview(null);
    setAdminWithdrawals([]);
    setAdminIncomeLogs([]);
  }, []);

  const refreshAdminOverview = useCallback(async () => {
    const token = tokenRef.current;
    if (!token) return;
    try {
      const res = await fetch('/api/rewards/admin/overview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        clearAdminData();
        return;
      }
      const json = await res.json();
      if (json?.ok) {
        setAdminOverview(json.overview);
        setAdminWithdrawals(Array.isArray(json.withdrawals) ? json.withdrawals : []);
        setAdminIncomeLogs(Array.isArray(json.incomeLogs) ? json.incomeLogs : []);
        if (json.gcashReceive) setGcashReceive(json.gcashReceive);
        if (json.overview?.config) setConfig(json.overview.config);
      }
    } catch {
      // ignore transient error
    }
  }, [clearAdminData]);

  const refreshMe = useCallback(async () => {
    const token = tokenRef.current;
    if (!token) return;
    setLoading(true);
    try {
      const res = await fetch('/api/rewards/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        tokenRef.current = null;
        setUser(null);
        setWithdrawals([]);
        setEarnLogs([]);
        clearAdminData();
        return;
      }
      const json = await res.json();
      if (json?.ok) {
        setUser(json.user);
        setWithdrawals(Array.isArray(json.withdrawals) ? json.withdrawals : []);
        setEarnLogs(Array.isArray(json.earnLogs) ? json.earnLogs : []);
        if (json.config) setConfig(json.config);
        if (json.gcashReceive) setGcashReceive(json.gcashReceive);
        if (json.user?.isAdmin) {
          await refreshAdminOverview();
        } else {
          clearAdminData();
        }
      }
    } finally {
      setLoading(false);
    }
  }, [clearAdminData, refreshAdminOverview]);

  const register = useCallback(
    async (
      username: string,
      password: string,
      firebaseIdToken?: string,
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch('/api/rewards/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username,
            password,
            ...(firebaseIdToken ? { firebaseIdToken } : {}),
          }),
        });
        const json = await res.json();
        if (!res.ok || !json?.ok) {
          return { ok: false, error: json?.error || 'Registration failed.' };
        }
        tokenRef.current = json.token;
        setUser(json.user);
        if (json.user?.isAdmin) setAdminRegistered(true);
        await refreshMe();
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error while registering.' };
      }
    },
    [refreshMe],
  );

  const login = useCallback(
    async (username: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch('/api/rewards/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password }),
        });
        const json = await res.json();
        if (!res.ok || !json?.ok) {
          return { ok: false, error: json?.error || 'Sign-in failed.' };
        }
        tokenRef.current = json.token;
        setUser(json.user);
        await refreshMe();
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error while signing in.' };
      }
    },
    [refreshMe],
  );

  const logout = useCallback(async () => {
    const token = tokenRef.current;
    tokenRef.current = null;
    setUser(null);
    setWithdrawals([]);
    setEarnLogs([]);
    clearAdminData();
    if (token) {
      await fetch('/api/rewards/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
  }, [clearAdminData]);

  const reportWatchHeartbeat = useCallback(
    async (payload: {
      mediaId: string;
      mediaTitle: string;
      isPlaying: boolean;
      positionSec: number;
    }) => {
      const token = tokenRef.current;
      if (!token) return;
      try {
        const res = await fetch('/api/rewards/heartbeat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) return;
        const json = await res.json();
        if (json?.ok && json.user) {
          setUser(json.user);
          if (Number(json.creditedCentavos) > 0) {
            setLastEarnFlash({ centavos: Number(json.creditedCentavos), ts: Date.now() });
          }
        }
      } catch {
        // ignore transient heartbeat failure
      }
    },
    [],
  );

  const requestWithdrawal = useCallback(
    async (input: {
      amountPhp: number;
      gcashNumber: string;
      gcashName: string;
    }): Promise<{ ok: boolean; error?: string; withdrawal?: WithdrawalRecord }> => {
      const token = tokenRef.current;
      if (!token) return { ok: false, error: 'Sign in first to withdraw.' };
      try {
        const res = await fetch('/api/rewards/withdraw', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(input),
        });
        const json = await res.json();
        if (!res.ok || !json?.ok) {
          return { ok: false, error: json?.error || 'Withdrawal request failed.' };
        }
        setUser(json.user);
        setWithdrawals((prev) => [json.withdrawal, ...prev]);
        if (json.user?.isAdmin) void refreshAdminOverview();
        return { ok: true, withdrawal: json.withdrawal };
      } catch {
        return { ok: false, error: 'Network error submitting withdrawal.' };
      }
    },
    [refreshAdminOverview],
  );

  const updateGcashReceive = useCallback(
    async (patch: Partial<GcashReceiveConfig>): Promise<{ ok: boolean; error?: string }> => {
      const token = tokenRef.current;
      if (!token) return { ok: false, error: 'Sign in as kiro first.' };
      const res = await fetch('/api/rewards/admin/gcash-receive', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) {
        return { ok: false, error: json?.error || 'Could not save GCash details.' };
      }
      setGcashReceive(json.gcashReceive);
      await refreshAdminOverview();
      return { ok: true };
    },
    [refreshAdminOverview],
  );

  const addIncomeLog = useCallback(
    async (input: {
      amountPhp: number;
      source: string;
      referenceCode?: string;
      note?: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      const token = tokenRef.current;
      if (!token) return { ok: false, error: 'Sign in as kiro first.' };
      const res = await fetch('/api/rewards/admin/income', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(input),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) {
        return { ok: false, error: json?.error || 'Could not log GCash income.' };
      }
      if (json.overview) setAdminOverview(json.overview);
      if (Array.isArray(json.incomeLogs)) setAdminIncomeLogs(json.incomeLogs);
      return { ok: true };
    },
    [],
  );

  const deleteIncomeLog = useCallback(
    async (id: string): Promise<{ ok: boolean; error?: string }> => {
      const token = tokenRef.current;
      if (!token) return { ok: false, error: 'Sign in as kiro first.' };
      const res = await fetch(`/api/rewards/admin/income/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) {
        return { ok: false, error: json?.error || 'Could not delete income entry.' };
      }
      if (json.overview) setAdminOverview(json.overview);
      if (Array.isArray(json.incomeLogs)) setAdminIncomeLogs(json.incomeLogs);
      return { ok: true };
    },
    [],
  );

  const updateAdminConfig = useCallback(
    async (patch: Partial<RewardsConfig>): Promise<{ ok: boolean; error?: string }> => {
      const token = tokenRef.current;
      if (!token) return { ok: false, error: 'Sign in as kiro first.' };
      const res = await fetch('/api/rewards/admin/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) return { ok: false, error: json?.error || 'Update failed.' };
      setConfig(json.config);
      await refreshAdminOverview();
      return { ok: true };
    },
    [refreshAdminOverview],
  );

  const markManualPaid = useCallback(
    async (id: string, referenceCode: string): Promise<{ ok: boolean; error?: string }> => {
      const token = tokenRef.current;
      if (!token) return { ok: false, error: 'Sign in as kiro first.' };
      const res = await fetch(
        `/api/rewards/admin/withdrawals/${encodeURIComponent(id)}/pay-manual`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ referenceCode }),
        },
      );
      const json = await res.json();
      if (!res.ok || !json?.ok) return { ok: false, error: json?.error || 'Failed to mark paid.' };
      await Promise.all([refreshAdminOverview(), refreshMe()]);
      return { ok: true };
    },
    [refreshAdminOverview, refreshMe],
  );

  const rejectWithdrawal = useCallback(
    async (id: string, reason: string): Promise<{ ok: boolean; error?: string }> => {
      const token = tokenRef.current;
      if (!token) return { ok: false, error: 'Sign in as kiro first.' };
      const res = await fetch(`/api/rewards/admin/withdrawals/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reason }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) return { ok: false, error: json?.error || 'Reject failed.' };
      await Promise.all([refreshAdminOverview(), refreshMe()]);
      return { ok: true };
    },
    [refreshAdminOverview, refreshMe],
  );

  const broadcastForceRefresh = useCallback(
    async (input: {
      reloadId: string;
      message: string;
      delaySec: number;
      senderMemberId?: string;
    }): Promise<{ ok: boolean; notifiedClients?: number; error?: string }> => {
      const token = tokenRef.current;
      if (!token) return { ok: false, error: 'Sign in as kiro first.' };
      try {
        const res = await fetch('/api/rewards/admin/force-refresh', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(input),
        });
        const json = await res.json();
        if (!res.ok || !json?.ok) {
          return { ok: false, error: json?.error || 'Could not send force refresh.' };
        }
        return {
          ok: true,
          notifiedClients: Number(json.notifiedClients) || 0,
        };
      } catch {
        return { ok: false, error: 'Network error sending force refresh.' };
      }
    },
    [],
  );

  return {
    config,
    gcashReceive,
    adminRegistered,
    user,
    withdrawals,
    earnLogs,
    lastEarnFlash,
    adminOverview,
    adminWithdrawals,
    adminIncomeLogs,
    loading,
    refreshPublicConfig,
    refreshMe,
    register,
    login,
    logout,
    reportWatchHeartbeat,
    requestWithdrawal,
    refreshAdminOverview,
    updateGcashReceive,
    addIncomeLog,
    deleteIncomeLog,
    updateAdminConfig,
    markManualPaid,
    rejectWithdrawal,
    broadcastForceRefresh,
  };
}
