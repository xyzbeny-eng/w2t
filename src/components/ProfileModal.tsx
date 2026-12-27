import { useEffect, useRef, useState } from 'react';
import { Check, Link2, Loader2, Trash2, Upload, X } from 'lucide-react';
import { AVATAR_PRESETS, compressImageToAvatarDataUrl } from '../lib/avatars';
import { sanitizeAvatar } from '../shared/avatars';
import { UserAvatar } from './UserAvatar';

interface ProfileModalProps {
  open: boolean;
  required: boolean;
  currentName: string;
  currentAvatar: string;
  accentColor?: string;
  googlePhotoUrl?: string | null;
  onSave: (name: string, avatar: string) => void;
  onClose?: () => void;
}

export function ProfileModal({
  open,
  required,
  currentName,
  currentAvatar,
  accentColor = '#8B5CF6',
  googlePhotoUrl,
  onSave,
  onClose,
}: ProfileModalProps) {
  const [nickname, setNickname] = useState(currentName);
  const [avatar, setAvatar] = useState(currentAvatar);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setNickname(currentName);
    setAvatar(currentAvatar);
    setShowUrlInput(false);
    setUrlDraft('');
    setUploading(false);
    setError('');
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, currentName, currentAvatar]);

  useEffect(() => {
    if (!open || required || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, required, onClose]);

  if (!open) return null;

  const trimmedName = nickname.trim().slice(0, 28);
  const previewName = trimmedName || 'Guest';

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    setError('');
    setUploading(true);
    try {
      const dataUrl = await compressImageToAvatarDataUrl(file);
      setAvatar(dataUrl);
      setShowUrlInput(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load that image.');
    } finally {
      setUploading(false);
    }
  };

  const handleApplyUrl = () => {
    const raw = urlDraft.trim();
    if (!raw) {
      setError('Paste a direct http or https image link.');
      return;
    }
    const clean = sanitizeAvatar(raw);
    if (!clean || (!clean.startsWith('https://') && !clean.startsWith('http://'))) {
      setError('Please enter a valid http:// or https:// image URL.');
      return;
    }
    setAvatar(clean);
    setError('');
    setShowUrlInput(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmedName) {
      setError('Please enter a nickname to continue.');
      inputRef.current?.focus();
      return;
    }
    setError('');
    onSave(trimmedName, sanitizeAvatar(avatar));
  };

  const isPresetSelected = (value: string) => avatar === value;
  const hasCustomImage =
    Boolean(avatar) && !avatar.startsWith('preset:');
  const cleanGooglePhoto = googlePhotoUrl ? sanitizeAvatar(googlePhotoUrl) : '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
      data-testid="profile-modal"
      onClick={() => {
        if (!required && onClose) onClose();
      }}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-gradient-to-br from-[#A855F7]/75 via-[#6366F1]/55 to-[#22D3EE]/70 p-[1px] shadow-[0_0_48px_rgba(139,92,246,0.34),0_0_24px_rgba(34,211,238,0.18)]"
      >
        <form
          onSubmit={handleSubmit}
          className="relative max-h-[90dvh] overflow-y-auto thin-scroll rounded-[15px] bg-[#0B0B14] p-5 sm:p-6"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2
                id="profile-modal-title"
                className="font-display text-lg font-bold tracking-tight text-white sm:text-xl"
              >
                {required ? 'Set up your profile' : 'Edit profile'}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#A1A1B5]">
                {required
                  ? 'Pick a nickname and profile image or avatar before you start watching.'
                  : 'Update how your name and photo appear in rooms and World Chat.'}
              </p>
            </div>
            {!required && onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close profile editor"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#A1A1B5] transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            )}
          </div>

          {/* Live Preview */}
          <div className="mt-5 flex items-center gap-4 border-y border-white/8 py-4">
            <div className="rounded-full bg-gradient-to-tr from-[#A855F7] via-[#6366F1] to-[#22D3EE] p-[2px]">
              <UserAvatar
                name={previewName}
                avatar={avatar}
                color={accentColor}
                size="xl"
                className="block rounded-full bg-[#0B0B14]"
              />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="truncate text-base font-bold text-white">{previewName}</p>
              <p className="text-xs text-[#8E8E98]">
                {avatar.startsWith('preset:')
                  ? AVATAR_PRESETS.find((p) => p.value === avatar)?.label || 'Preset avatar'
                  : hasCustomImage
                    ? 'Custom photo'
                    : 'Default initial'}
              </p>
              {avatar && (
                <button
                  type="button"
                  onClick={() => {
                    setAvatar('');
                    setError('');
                  }}
                  className="inline-flex items-center gap-1 pt-0.5 text-xs font-medium text-[#A1A1B5] transition-colors hover:text-[#FCA5A5]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Use initial instead
                </button>
              )}
            </div>
          </div>

          {/* Nickname Input */}
          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="profile-nickname-input"
                className="text-xs font-semibold text-[#E4E4E7]"
              >
                Nickname
              </label>
              <span className="font-mono text-[11px] text-[#71717A] tabular-nums">
                {nickname.length}/28
              </span>
            </div>
            <input
              ref={inputRef}
              id="profile-nickname-input"
              type="text"
              value={nickname}
              onChange={(e) => {
                setNickname(e.target.value);
                if (error) setError('');
              }}
              placeholder="Enter your nickname"
              maxLength={28}
              autoComplete="nickname"
              className="min-h-[44px] w-full rounded-xl border border-[#8B5CF6]/35 bg-[#12121F] px-3.5 text-sm font-medium text-white placeholder:text-[#71717A] transition-colors focus:border-[#22D3EE] focus:outline-none focus:ring-2 focus:ring-[#22D3EE]/25"
            />
          </div>

          {/* Preset Avatars */}
          <div className="mt-5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#E4E4E7]">Choose an avatar</span>
              <span className="text-[11px] text-[#71717A]">Or upload your own below</span>
            </div>

            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
              {AVATAR_PRESETS.map((preset) => {
                const selected = isPresetSelected(preset.value);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setAvatar(preset.value);
                      setShowUrlInput(false);
                      setError('');
                    }}
                    aria-label={`Select ${preset.label} avatar`}
                    aria-pressed={selected}
                    className={`group relative flex flex-col items-center gap-1 rounded-xl p-1.5 transition-transform active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#22D3EE] ${
                      selected
                        ? 'bg-[#8B5CF6]/20 ring-2 ring-[#22D3EE]'
                        : 'bg-[#141422] hover:bg-[#1C1C30]'
                    }`}
                  >
                    <img
                      src={preset.src}
                      alt={preset.label}
                      referrerPolicy="no-referrer"
                      className="aspect-square w-full rounded-full object-cover"
                    />
                    {selected && (
                      <span
                        className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#22D3EE] text-[#07070D]"
                        aria-hidden="true"
                      >
                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                      </span>
                    )}
                    <span className="max-w-full truncate text-[10px] font-medium text-[#D4D4D8]">
                      {preset.label.split(' ')[1] || preset.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Upload Photo / Image URL / Google Photo */}
          <div className="mt-4 space-y-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#161624] px-3.5 text-xs font-semibold text-[#F5F5F7] transition-colors hover:border-[#8B5CF6]/60 hover:bg-[#1E1E32] disabled:opacity-60 whitespace-nowrap"
              >
                {uploading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
                )}
                {uploading ? 'Processing…' : 'Upload photo'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowUrlInput((v) => !v);
                  setError('');
                }}
                className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#161624] px-3.5 text-xs font-semibold text-[#E4E4E7] transition-colors hover:border-[#8B5CF6]/60 hover:bg-[#1E1E32] whitespace-nowrap"
              >
                <Link2 className="h-3.5 w-3.5 text-[#C084FC]" aria-hidden="true" />
                Image URL
              </button>
              {cleanGooglePhoto && (
                <button
                  type="button"
                  onClick={() => {
                    setAvatar(cleanGooglePhoto);
                    setShowUrlInput(false);
                    setError('');
                  }}
                  className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#161624] px-3 text-xs font-semibold text-[#E4E4E7] transition-colors hover:border-[#22D3EE]/60 hover:bg-[#1E1E32] whitespace-nowrap"
                >
                  Use Google photo
                </button>
              )}
            </div>

            {showUrlInput && (
              <div className="flex gap-2">
                <input
                  type="url"
                  value={urlDraft}
                  onChange={(e) => {
                    setUrlDraft(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="https://example.com/photo.jpg"
                  aria-label="Profile image URL"
                  className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[#8B5CF6]/35 bg-[#12121F] px-3 text-xs text-white placeholder:text-[#71717A] focus:border-[#22D3EE] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleApplyUrl}
                  className="min-h-[40px] shrink-0 rounded-xl bg-[#252538] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#32324B]"
                >
                  Apply
                </button>
              </div>
            )}
          </div>

          {error && (
            <p
              role="alert"
              className="mt-3 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 px-3 py-2 text-xs font-medium text-[#FCA5A5]"
            >
              {error}
            </p>
          )}

          {/* Actions */}
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            {!required && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl border border-white/12 bg-white/5 px-5 text-xs font-semibold text-[#D4D4D8] transition-colors hover:bg-white/10 hover:text-white"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              data-testid="profile-save-btn"
              className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] px-5 text-sm font-semibold text-white shadow-[0_0_20px_rgba(139,92,246,0.42)] transition-all hover:from-[#A855F7] hover:to-[#22D3EE] active:scale-[0.98] sm:flex-none"
            >
              {required ? 'Save and continue' : 'Save changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
