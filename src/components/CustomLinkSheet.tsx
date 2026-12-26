import { useEffect, useState, type ComponentType } from 'react';
import {
  BookmarkPlus,
  Check,
  Clapperboard,
  Cloud,
  Film,
  Flame,
  Ghost,
  Heart,
  Image as ImageIcon,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Play,
  Smile,
  Sparkles,
  Trophy,
  Tv,
  Users,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { normalizeRoomCode } from '../shared/sync';
import { isBilibiliVideoUrl, isFacebookVideoUrl, isPornhubVideoUrl } from '../shared/videoLinks';
import type { MediaItem } from '../shared/types';

export interface SaveCustomCatalogPayload {
  videoUrl: string;
  title: string;
  subtitleUrl: string;
  bannerUrl: string;
  category: string;
  displayName: string;
  watchNow: boolean;
}

interface CustomLinkSheetProps {
  open: boolean;
  initialMode: 'room' | 'link';
  currentName: string;
  firebaseUserEmail?: string | null;
  isSignedInToCloud: boolean;
  unsyncedLocalCount: number;
  onClose: () => void;
  onJoinRoom: (code: string, displayName: string) => void;
  onCreateRoom: (displayName: string) => void;
  onLoadCustomLink: (
    videoUrl: string,
    title: string,
    subtitleUrl: string,
    displayName: string,
    poster?: string,
  ) => void;
  onSignInCloud: () => Promise<{ ok: boolean; pendingAppAuth?: boolean; error?: string }>;
  onSignOutCloud: () => Promise<void>;
  onSyncLocalToCloud: () => Promise<{ ok: boolean; syncedCount: number; error?: string }>;
  savedLinks?: MediaItem[];
  onSelectSavedLink?: (item: MediaItem) => void;
  onSaveToCatalog: (
    payload: SaveCustomCatalogPayload,
  ) => Promise<{ ok: boolean; error?: string; item?: MediaItem }>;
}

const CATALOG_OPTIONS: Array<{
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
}> = [
  { id: 'trending', label: 'Trending', icon: Flame },
  { id: 'aireels', label: 'AI Reels', icon: Sparkles },
  { id: 'porn', label: 'Porn', icon: Lock },
  { id: 'pornai', label: 'PornAi', icon: Wand2 },
  { id: 'movie', label: 'Movies', icon: Clapperboard },
  { id: 'tv', label: 'TV & Series', icon: Tv },
  { id: 'kdrama', label: 'K-Drama', icon: Heart },
  { id: 'anime', label: 'Anime', icon: Zap },
  { id: 'action', label: 'Action', icon: Film },
  { id: 'horror', label: 'Horror', icon: Ghost },
  { id: 'comedy', label: 'Comedy', icon: Smile },
  { id: 'romance', label: 'Romance', icon: Heart },
  { id: 'top', label: 'Top 250', icon: Trophy },
];

const CATEGORY_LABEL_MAP = new Map(CATALOG_OPTIONS.map((c) => [c.id, c.label]));

function isHttpUrl(raw: string): boolean {
  return /^https?:\/\//i.test(raw.trim());
}

export function CustomLinkSheet({
  open,
  initialMode,
  currentName,
  firebaseUserEmail,
  isSignedInToCloud,
  unsyncedLocalCount,
  onClose,
  onJoinRoom,
  onCreateRoom,
  onLoadCustomLink,
  onSignInCloud,
  onSignOutCloud,
  onSyncLocalToCloud,
  savedLinks = [],
  onSelectSavedLink,
  onSaveToCatalog,
}: CustomLinkSheetProps) {
  const [mode, setMode] = useState<'room' | 'link'>(initialMode);
  const [name, setName] = useState(currentName || '');
  const [code, setCode] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [title, setTitle] = useState('');
  const [subUrl, setSubUrl] = useState('');
  const [bannerUrl, setBannerUrl] = useState('');
  const [previewPoster, setPreviewPoster] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewNotice, setPreviewNotice] = useState('');
  const [saveToCatalog, setSaveToCatalog] = useState(false);
  const [targetCategory, setTargetCategory] = useState('');
  const [saving, setSaving] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authOverlayOpen, setAuthOverlayOpen] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState('');
  const [error, setError] = useState('');

  const nativeBridge =
    typeof window !== 'undefined'
      ? (
          window as Window & {
            SabayWatchNative?: { startGoogleSignIn?: () => void };
          }
        ).SabayWatchNative
      : undefined;
  const hasNativeAppAuth = typeof nativeBridge?.startGoogleSignIn === 'function';
  const isAndroidWebView =
    typeof window !== 'undefined' &&
    (Boolean(nativeBridge) || /;\s*wv\)/i.test(navigator.userAgent));

  useEffect(() => {
    if (isSignedInToCloud && authOverlayOpen) {
      setAuthOverlayOpen(false);
      setSyncNotice('Signed in with Google — Cloud sync is active.');
    }
  }, [isSignedInToCloud, authOverlayOpen]);

  if (!open) return null;

  const cleanName = name.trim() || 'Guest';

  const displayedBanner = (() => {
    const cleanBanner = bannerUrl.trim();
    if (cleanBanner && isHttpUrl(cleanBanner)) {
      return `/api/poster-proxy?u=${encodeURIComponent(cleanBanner)}`;
    }
    return previewPoster;
  })();

  const handleFetchPreview = async () => {
    const cleanUrl = videoUrl.trim();
    if (!isHttpUrl(cleanUrl)) {
      setError('Paste a valid http:// or https:// video link first.');
      return;
    }
    setError('');
    setPreviewNotice('');
    setPreviewLoading(true);
    try {
      const res = await fetch('/api/catalog/custom/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoUrl: cleanUrl }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setPreviewNotice(json.error || 'Could not fetch banner from this link.');
        return;
      }
      if (json.title && !title.trim()) {
        setTitle(String(json.title));
      }
      if (json.bannerUrl) {
        setBannerUrl(String(json.bannerUrl));
      }
      if (json.poster) {
        setPreviewPoster(String(json.poster));
        setPreviewNotice('Banner found — this exact image will appear in the catalog and carousel.');
      } else if (json.warning) {
        setPreviewNotice(String(json.warning));
      } else {
        setPreviewNotice('No banner image found on this link. You can paste a Banner URL below.');
      }
    } catch {
      setPreviewNotice('Could not reach preview service. You can still paste a Banner URL below.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleSaveSubmit = async (watchNow: boolean) => {
    const cleanUrl = videoUrl.trim();
    if (!isHttpUrl(cleanUrl)) {
      setError('Paste a valid http:// or https:// video link.');
      return;
    }
    if (subUrl.trim() && !isHttpUrl(subUrl.trim())) {
      setError('Subtitle URL must start with http:// or https://.');
      return;
    }
    if (bannerUrl.trim() && !isHttpUrl(bannerUrl.trim())) {
      setError('Banner URL must start with http:// or https://.');
      return;
    }
    if (!targetCategory) {
      setError('Please select which catalog to save this link to first.');
      return;
    }

    setError('');
    setSaving(true);
    try {
      const result = await onSaveToCatalog({
        videoUrl: cleanUrl,
        title: title.trim(),
        subtitleUrl: subUrl.trim(),
        bannerUrl: bannerUrl.trim(),
        category: targetCategory,
        displayName: cleanName,
        watchNow,
      });
      if (!result.ok) {
        setError(result.error || 'Could not save link to catalog.');
        return;
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleCloudSignIn = async () => {
    setError('');
    setSyncNotice('');
    setAuthBusy(true);
    setAuthOverlayOpen(true);
    try {
      const res = await onSignInCloud();
      if (!res.ok) {
        setAuthOverlayOpen(false);
        setError(res.error || 'Google sign-in failed.');
      } else if (!res.pendingAppAuth) {
        setAuthOverlayOpen(false);
        setSyncNotice('Signed in with Google — Cloud sync is active.');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSyncLocal = async () => {
    setError('');
    setSyncNotice('');
    setSyncBusy(true);
    try {
      const res = await onSyncLocalToCloud();
      if (!res.ok) {
        setError(res.error || 'Could not sync local saved links.');
      } else {
        setSyncNotice(`Synced ${res.syncedCount} link${res.syncedCount === 1 ? '' : 's'} — now visible on ais-pre too.`);
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const selectedCategoryLabel = targetCategory
    ? CATEGORY_LABEL_MAP.get(targetCategory) || targetCategory
    : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'room' ? 'Join or start watch room' : 'Play or save custom video link'}
    >
      <div
        className="relative max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-[#2A2A34] bg-[#16161A] p-5 pb-7 shadow-2xl sm:rounded-2xl sm:pb-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* In-app Google Sign-In overlay while account selection completes */}
        {authOverlayOpen && !isSignedInToCloud && (
          <div
            className="absolute inset-0 z-20 flex flex-col items-center justify-center rounded-t-3xl bg-[#0B0B13]/95 p-6 text-center backdrop-blur-md sm:rounded-2xl"
            role="status"
            aria-live="polite"
          >
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-[#161622] shadow-lg">
              <svg className="h-7 w-7" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
            </div>
            <h3 className="font-display text-base font-bold text-white">
              Choose Google Account
            </h3>
            <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-[#A1A1AA]">
              Pick the Google account you want to use for Cloud sync. You will return right back here automatically once finished.
            </p>
            <div className="mt-5 flex items-center gap-2 text-xs font-medium text-[#67E8F9]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Waiting for Google sign-in…</span>
            </div>
            <button
              type="button"
              onClick={() => setAuthOverlayOpen(false)}
              className="mt-6 min-h-[42px] rounded-xl border border-[#2A2A36] bg-[#161620] px-5 text-xs font-semibold text-[#D4D4D8] hover:bg-[#20202C] hover:text-white"
            >
              Cancel
            </button>
          </div>
        )}

        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[#3A3A46] sm:hidden" />

        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-[#F5F5F7]">
            {mode === 'room' ? 'Watch Together Room' : 'Play Custom Stream'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#A1A1AA] hover:bg-[#23232B] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode selector */}
        <div className="mb-4 flex gap-1 rounded-xl bg-[#101014] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('room');
              setError('');
            }}
            className={`flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold ${
              mode === 'room' ? 'bg-[#23232B] text-white' : 'text-[#8E8E98]'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Room Code
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('link');
              setError('');
            }}
            className={`flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold ${
              mode === 'link' ? 'bg-[#23232B] text-white' : 'text-[#8E8E98]'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            Video Link
          </button>
        </div>

        <div className="mb-4">
          <label className="mb-1.5 block text-xs font-medium text-[#A1A1AA]">
            Your nickname
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Marco, Bianca, Jay"
            maxLength={28}
            className="min-h-[46px] w-full rounded-xl border border-[#2A2A34] bg-[#101014] px-3.5 text-sm text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#8B5CF6] focus:outline-none"
          />
        </div>

        {mode === 'room' ? (
          <div className="space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cleaned = normalizeRoomCode(code);
                if (cleaned.length < 4) {
                  setError('Enter a room code with at least 4 characters.');
                  return;
                }
                setError('');
                onJoinRoom(cleaned, cleanName);
                onClose();
              }}
              className="space-y-2.5"
            >
              <label className="block text-xs font-medium text-[#A1A1AA]">
                Join friend&apos;s room code
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={code}
                  onChange={(e) => setCode(normalizeRoomCode(e.target.value))}
                  placeholder="ABC123"
                  maxLength={8}
                  className="min-h-[46px] flex-1 rounded-xl border border-[#2A2A34] bg-[#101014] px-3.5 font-mono text-base font-semibold tracking-widest text-[#F5F5F7] placeholder:text-[#52525B] focus:border-[#8B5CF6] focus:outline-none"
                />
                <button
                  type="submit"
                  className="min-h-[46px] shrink-0 rounded-xl bg-[#25252E] px-5 text-sm font-semibold text-white hover:bg-[#32323D]"
                >
                  Join
                </button>
              </div>
              {error && <p className="text-xs text-[#E5484D]">{error}</p>}
            </form>

            <div className="flex items-center gap-3 text-[11px] text-[#71717A]">
              <span className="h-px flex-1 bg-[#24242D]" />
              <span>or</span>
              <span className="h-px flex-1 bg-[#24242D]" />
            </div>

            <button
              type="button"
              onClick={() => {
                onCreateRoom(cleanName);
                onClose();
              }}
              className="min-h-[48px] w-full rounded-xl bg-[#8B5CF6] text-sm font-semibold text-white hover:bg-[#9F6BFF] active:scale-[0.99]"
            >
              Create New Room
            </button>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (saveToCatalog) {
                void handleSaveSubmit(true);
                return;
              }
              const cleanUrl = videoUrl.trim();
              if (!isHttpUrl(cleanUrl)) {
                setError('Paste a valid http:// or https:// video link.');
                return;
              }
              setError('');
              onLoadCustomLink(
                cleanUrl,
                title.trim() ||
                  (isFacebookVideoUrl(cleanUrl)
                    ? 'Facebook Video'
                    : isBilibiliVideoUrl(cleanUrl)
                      ? 'Bilibili Video'
                      : isPornhubVideoUrl(cleanUrl)
                        ? 'Direct Video'
                        : 'Watch Party Stream'),
                subUrl.trim(),
                cleanName,
                displayedBanner || undefined,
              );
              onClose();
            }}
            className="space-y-3"
          >
            <div>
              <label className="mb-1 block text-xs font-medium text-[#A1A1AA]">
                Direct .mp4 / .m3u8, Facebook, or Bilibili Link
              </label>
              <div className="flex gap-2">
                <input
                  type="url"
                  required
                  value={videoUrl}
                  onChange={(e) => {
                    setVideoUrl(e.target.value);
                    setPreviewNotice('');
                  }}
                  placeholder="https://bili.im/... or facebook.com/... or .mp4"
                  className="min-h-[46px] min-w-0 flex-1 rounded-xl border border-[#2A2A34] bg-[#101014] px-3.5 text-sm text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#8B5CF6] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleFetchPreview()}
                  disabled={previewLoading || !videoUrl.trim()}
                  title="Fetch banner & title from link"
                  className="flex min-h-[46px] shrink-0 items-center gap-1.5 rounded-xl border border-[#2A2A34] bg-[#202028] px-3 text-xs font-semibold text-[#E4E4E7] hover:bg-[#2A2A36] disabled:opacity-50"
                >
                  {previewLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ImageIcon className="h-3.5 w-3.5 text-[#22D3EE]" />
                  )}
                  Banner
                </button>
              </div>
              {isFacebookVideoUrl(videoUrl) && (
                <p className="mt-1.5 rounded-lg border border-[#22D3EE]/35 bg-[#06B6D4]/10 px-2.5 py-1.5 text-[11px] text-[#67E8F9]">
                  Facebook link detected — HD/SD MP4 stream and banner auto-resolve for room sync. (Public videos only)
                </p>
              )}
              {isBilibiliVideoUrl(videoUrl) && (
                <p className="mt-1.5 rounded-lg border border-[#22D3EE]/35 bg-[#06B6D4]/10 px-2.5 py-1.5 text-[11px] text-[#67E8F9]">
                  Bilibili link detected — DASH A/V stream auto-resolves via bili.im / bilibili.tv for room sync.
                </p>
              )}
              {previewNotice && (
                <p className="mt-1.5 text-[11px] text-[#A1A1B5]">{previewNotice}</p>
              )}
            </div>

            {displayedBanner && (
              <div className="overflow-hidden rounded-xl border border-[#2A2A34] bg-[#101014]">
                <img
                  src={displayedBanner}
                  alt="Link banner preview"
                  referrerPolicy="no-referrer"
                  className="aspect-video w-full object-cover"
                />
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-[#A1A1AA]">
                Title (optional — auto-filled if available)
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Movie night"
                maxLength={140}
                className="min-h-[44px] w-full rounded-xl border border-[#2A2A34] bg-[#101014] px-3.5 text-sm text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#8B5CF6] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#A1A1AA]">
                Banner / Poster image URL (optional override)
              </label>
              <input
                type="url"
                value={bannerUrl}
                onChange={(e) => setBannerUrl(e.target.value)}
                placeholder="Auto-extracted from link, or paste image URL"
                className="min-h-[44px] w-full rounded-xl border border-[#2A2A34] bg-[#101014] px-3.5 text-sm text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#8B5CF6] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#A1A1AA]">
                Subtitle .srt or .vtt URL (optional)
              </label>
              <input
                type="url"
                value={subUrl}
                onChange={(e) => setSubUrl(e.target.value)}
                placeholder="https://example.com/subtitles.srt"
                className="min-h-[44px] w-full rounded-xl border border-[#2A2A34] bg-[#101014] px-3.5 text-sm text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#8B5CF6] focus:outline-none"
              />
            </div>

            {/* Save to Catalog picker + Cloud sync (flattened hairline layout, zero native dropdowns) */}
            <div className="space-y-3 border-t border-[#24242D] pt-3.5">
              {unsyncedLocalCount > 0 && (isSignedInToCloud || !isAndroidWebView || hasNativeAppAuth) && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[#22D3EE]/30 bg-[#06B6D4]/10 px-3 py-2">
                  <span className="text-[11px] text-[#67E8F9]">
                    {unsyncedLocalCount} server-saved link{unsyncedLocalCount === 1 ? '' : 's'} not yet synced to Cloud.
                  </span>
                  <button
                    type="button"
                    disabled={syncBusy || authBusy}
                    onClick={() =>
                      void (isSignedInToCloud ? handleSyncLocal() : handleCloudSignIn())
                    }
                    className="flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg bg-[#06B6D4] px-2.5 text-[11px] font-semibold text-[#082026] hover:bg-[#22D3EE] disabled:opacity-60"
                  >
                    {syncBusy || authBusy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Cloud className="h-3 w-3" />
                    )}
                    {isSignedInToCloud ? 'Sync Now' : 'Sign in & Sync'}
                  </button>
                </div>
              )}

              {syncNotice && (
                <p className="text-[11px] text-[#6EE7B7]">{syncNotice}</p>
              )}

              <button
                type="button"
                role="switch"
                aria-checked={saveToCatalog}
                onClick={() => {
                  setSaveToCatalog((prev) => !prev);
                  setError('');
                }}
                className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2 text-left transition-colors ${
                  saveToCatalog
                    ? 'border-[#8B5CF6]/60 bg-[#8B5CF6]/12 text-white'
                    : 'border-[#262632] bg-[#111118] text-[#D4D4D8] hover:border-[#363646]'
                }`}
              >
                <span className="flex items-center gap-2.5 text-xs font-semibold">
                  <BookmarkPlus className="h-4 w-4 shrink-0 text-[#A78BFA]" />
                  Save this link to shared catalog
                </span>
                <span
                  className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                    saveToCatalog ? 'bg-[#8B5CF6]' : 'bg-[#2A2A36]'
                  }`}
                >
                  <span
                    className={`h-4 w-4 rounded-full bg-white transition-transform ${
                      saveToCatalog ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>

              {saveToCatalog && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-[#A1A1AA]">
                        Choose save category
                      </span>
                      <span className="text-[11px] font-semibold text-[#A78BFA]">
                        {selectedCategoryLabel || 'Required'}
                      </span>
                    </div>
                    <div
                      role="radiogroup"
                      aria-label="Select target catalog"
                      className="grid grid-cols-2 gap-2 sm:grid-cols-3"
                    >
                      {CATALOG_OPTIONS.map((opt) => {
                        const Icon = opt.icon;
                        const selected = targetCategory === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => {
                              setTargetCategory(opt.id);
                              setError('');
                            }}
                            className={`group flex min-h-[44px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-all active:scale-[0.98] ${
                              selected
                                ? 'border-[#8B5CF6] bg-[#8B5CF6]/18 text-white shadow-[0_0_16px_rgba(139,92,246,0.22)]'
                                : 'border-[#252532] bg-[#111118] text-[#D4D4D8] hover:border-[#3A3A4A] hover:bg-[#181822] hover:text-white'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Icon
                                className={`h-3.5 w-3.5 shrink-0 ${
                                  selected
                                    ? 'text-[#22D3EE]'
                                    : 'text-[#8E8E98] group-hover:text-[#C4B5FD]'
                                }`}
                              />
                              <span className="truncate whitespace-nowrap">{opt.label}</span>
                            </span>
                            {selected && (
                              <Check className="h-3.5 w-3.5 shrink-0 text-[#A78BFA]" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {isSignedInToCloud ? (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-[#10B981]/30 bg-[#10B981]/10 px-3 py-2.5 text-[11px]">
                      <span className="flex min-w-0 items-center gap-1.5 text-[#A7F3D0]">
                        <Cloud className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          Cloud sync active ({firebaseUserEmail || 'Google'})
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void onSignOutCloud()}
                        title="Sign out"
                        className="flex shrink-0 items-center gap-1 text-[#A1A1AA] hover:text-white"
                      >
                        <LogOut className="h-3 w-3" />
                        Out
                      </button>
                    </div>
                  ) : isAndroidWebView && !hasNativeAppAuth ? (
                    <p className="text-[11px] leading-relaxed text-[#8E8E98]">
                      Saves straight to this server&apos;s catalog without sign-in. Update the app for one-tap Google Cloud sync overlay.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        disabled={authBusy}
                        onClick={() => void handleCloudSignIn()}
                        className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#8B5CF6]/50 bg-[#8B5CF6]/15 px-3 text-xs font-semibold text-[#E9D5FF] hover:bg-[#8B5CF6]/25 disabled:opacity-60"
                      >
                        {authBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Cloud className="h-3.5 w-3.5 text-[#C4B5FD]" />
                        )}
                        Sign in with Google to sync Cloud
                      </button>
                      <p className="text-[11px] text-[#71717A]">
                        Pick any Google account in the sign-in overlay — returns right here automatically.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {error && <p className="text-xs text-[#E5484D]">{error}</p>}

            {saveToCatalog ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveSubmit(false)}
                  className="flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#343442] bg-[#202028] text-xs font-semibold text-white hover:bg-[#2A2A36] disabled:opacity-60"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Save to Catalog
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#8B5CF6] text-xs font-semibold text-white hover:bg-[#9F6BFF] disabled:opacity-60"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Save &amp; Watch
                </button>
              </div>
            ) : (
              <button
                type="submit"
                className="min-h-[48px] w-full rounded-xl bg-[#8B5CF6] text-sm font-semibold text-white hover:bg-[#9F6BFF]"
              >
                Start Synced Stream
              </button>
            )}

            {savedLinks.length > 0 && onSelectSavedLink && (
              <div className="space-y-2 border-t border-[#24242D] pt-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#8E8E98]">
                  Saved Direct Links ({savedLinks.length})
                </p>
                <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                  {savedLinks.slice(0, 12).map((item) => {
                    const catLabel = item.catalogCategory
                      ? CATEGORY_LABEL_MAP.get(item.catalogCategory) || item.catalogCategory
                      : '';
                    return (
                      <button
                        key={`sheet-saved-${item.id}`}
                        type="button"
                        onClick={() => onSelectSavedLink(item)}
                        className="flex min-h-[48px] w-full items-center justify-between gap-2.5 rounded-xl border border-[#262634] bg-[#101014] px-3 py-2 text-left transition-colors hover:border-[#8B5CF6]/50 hover:bg-[#191922]"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-[#F5F5F7]">
                            {item.title}
                          </p>
                          <p className="truncate text-[11px] text-[#8E8E98]">
                            {catLabel ? `${catLabel} · ` : ''}
                            {item.runtime || 'Direct Link'}
                          </p>
                        </div>
                        <Play className="h-3.5 w-3.5 shrink-0 text-[#22D3EE]" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
