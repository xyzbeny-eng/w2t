import { useState } from 'react';
import { BookmarkPlus, Cloud, Image as ImageIcon, Link2, Loader2, LogOut, Users, X } from 'lucide-react';
import { normalizeRoomCode } from '../shared/sync';
import { isBilibiliVideoUrl, isFacebookVideoUrl } from '../shared/videoLinks';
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
  onSaveToCatalog: (
    payload: SaveCustomCatalogPayload,
  ) => Promise<{ ok: boolean; error?: string; item?: MediaItem }>;
}

const CATALOG_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'trending', label: 'Trending' },
  { id: 'aireels', label: 'AI Reels' },
  { id: 'movie', label: 'Movies' },
  { id: 'tv', label: 'TV & Series' },
  { id: 'kdrama', label: 'K-Drama' },
  { id: 'anime', label: 'Anime' },
  { id: 'action', label: 'Action' },
  { id: 'horror', label: 'Horror' },
  { id: 'comedy', label: 'Comedy' },
  { id: 'romance', label: 'Romance' },
  { id: 'top', label: 'Top 250' },
];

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
    try {
      const res = await onSignInCloud();
      if (!res.ok) {
        setError(res.error || 'Google sign-in failed.');
      } else if (res.pendingAppAuth) {
        setSyncNotice('Complete Google sign-in in your browser — you will return to SabayWatch automatically.');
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'room' ? 'Join or start watch room' : 'Play or save custom video link'}
    >
      <div
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-[#2A2A34] bg-[#16161A] p-5 pb-7 shadow-2xl sm:rounded-2xl sm:pb-5"
        onClick={(e) => e.stopPropagation()}
      >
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
                Direct .mp4 / .m3u8, Facebook, or Bilibili (bili.im) Link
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
                  placeholder="https://bili.im/... or facebook.com/share/v/... or .mp4"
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

            {/* Save to Catalog toggle + required category picker + shared cloud sync */}
            <div className="rounded-xl border border-[#2A2A34] bg-[#101014] p-3 space-y-2.5">
              {unsyncedLocalCount > 0 && (isSignedInToCloud || !isAndroidWebView || hasNativeAppAuth) && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[#22D3EE]/35 bg-[#06B6D4]/10 px-2.5 py-2">
                  <span className="text-[11px] text-[#67E8F9]">
                    {unsyncedLocalCount} server-saved link{unsyncedLocalCount === 1 ? '' : 's'} not yet synced to Cloud.
                  </span>
                  <button
                    type="button"
                    disabled={syncBusy || authBusy}
                    onClick={() =>
                      void (isSignedInToCloud ? handleSyncLocal() : handleCloudSignIn())
                    }
                    className="flex shrink-0 items-center gap-1 rounded-md bg-[#06B6D4] px-2.5 py-1 text-[11px] font-semibold text-[#082026] hover:bg-[#22D3EE] disabled:opacity-60"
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

              <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-[#F5F5F7]">
                <input
                  type="checkbox"
                  checked={saveToCatalog}
                  onChange={(e) => {
                    setSaveToCatalog(e.target.checked);
                    setError('');
                  }}
                  className="h-4 w-4 accent-[#8B5CF6]"
                />
                <BookmarkPlus className="h-3.5 w-3.5 text-[#A78BFA]" />
                Save this link to shared catalog &amp; carousel
              </label>

              {saveToCatalog && (
                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor="custom-link-catalog-select"
                      className="mb-1 block text-[11px] font-medium text-[#A1A1AA]"
                    >
                      Select target catalog (required)
                    </label>
                    <select
                      id="custom-link-catalog-select"
                      value={targetCategory}
                      onChange={(e) => {
                        setTargetCategory(e.target.value);
                        setError('');
                      }}
                      className="min-h-[42px] w-full rounded-lg border border-[#2A2A34] bg-[#16161D] px-3 text-sm text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
                    >
                      <option value="">Choose a catalog first…</option>
                      {CATALOG_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {isSignedInToCloud ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-[#2A2A34] bg-[#16161D] px-2.5 py-2 text-[11px]">
                      <span className="flex min-w-0 items-center gap-1.5 text-[#A7F3D0]">
                        <Cloud className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">Synced to ais-dev &amp; ais-pre ({firebaseUserEmail || 'Google'})</span>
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
                    <div className="rounded-lg border border-[#2A2A34] bg-[#16161D] px-2.5 py-2 text-[11px] text-[#A1A1AA]">
                      No sign-in needed in the app — saves straight to this server&apos;s catalog. Update SabayWatch APK to enable browser Google sign-in with automatic return for permanent Cloud sync.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        disabled={authBusy}
                        onClick={() => void handleCloudSignIn()}
                        className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border border-[#8B5CF6]/50 bg-[#8B5CF6]/15 px-3 text-xs font-semibold text-[#E9D5FF] hover:bg-[#8B5CF6]/25 disabled:opacity-60"
                      >
                        {authBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Cloud className="h-3.5 w-3.5 text-[#C4B5FD]" />
                        )}
                        {hasNativeAppAuth
                          ? 'Sign in with Google (opens browser)'
                          : 'Sign in with Google to sync to Cloud'}
                      </button>
                      <p className="text-[11px] text-[#71717A]">
                        {hasNativeAppAuth
                          ? 'Signs in via Chrome and returns right back to the app for permanent sync. Optional — saving works without sign-in too.'
                          : 'Optional — saving without sign-in adds it to this server right away.'}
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
          </form>
        )}
      </div>
    </div>
  );
}
