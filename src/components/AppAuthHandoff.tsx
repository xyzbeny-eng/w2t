import { useState } from 'react';
import { ArrowLeft, Cloud, ExternalLink, Loader2 } from 'lucide-react';
import { signInWithGoogleWithTokens } from '../lib/firebase';

interface AppAuthHandoffProps {
  nonce: string;
  onContinueInBrowser: () => void;
}

export function AppAuthHandoff({ nonce, onContinueInBrowser }: AppAuthHandoffProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [returnUrl, setReturnUrl] = useState('');
  const [signedInEmail, setSignedInEmail] = useState('');

  const handleGoogleSignIn = async () => {
    setError('');
    setBusy(true);
    try {
      const { user, idToken, accessToken } = await signInWithGoogleWithTokens();
      if (!idToken && !accessToken) {
        setError('Google did not return a transferable session token. Try again.');
        return;
      }
      const fragment = new URLSearchParams();
      if (idToken) fragment.set('id_token', idToken);
      if (accessToken) fragment.set('access_token', accessToken);
      if (nonce) fragment.set('nonce', nonce);

      const deepLink = `sabaywatch://auth#${fragment.toString()}`;
      setSignedInEmail(user.email || 'Google account');
      setReturnUrl(deepLink);

      // Automatically switch back into the SabayWatch app; fallback button remains below
      window.setTimeout(() => {
        window.location.href = deepLink;
      }, 150);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.';
      setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh w-full items-center justify-center bg-[#07070D] p-5 text-[#F5F5F7]">
      <div className="w-full max-w-sm rounded-2xl border border-[#2A2A34] bg-[#14141B] p-6 shadow-2xl">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#8B5CF6]/20 text-[#C4B5FD]">
            <Cloud className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-lg font-bold tracking-tight text-white">
              SabayWatch Cloud Sign-In
            </h1>
            <p className="text-xs text-[#A1A1AA]">
              Sign in once to sync links across Dev &amp; Shared
            </p>
          </div>
        </div>

        {returnUrl ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-[#10B981]/35 bg-[#10B981]/10 px-3 py-2.5 text-xs text-[#A7F3D0]">
              Signed in as <span className="font-semibold">{signedInEmail}</span>. Returning to SabayWatch…
            </div>
            <a
              href={returnUrl}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] px-4 text-sm font-semibold text-white hover:bg-[#9F6BFF]"
            >
              <ArrowLeft className="h-4 w-4" />
              Return to SabayWatch App
            </a>
            <button
              type="button"
              onClick={onContinueInBrowser}
              className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#2A2A34] bg-[#1B1B24] px-3 text-xs font-medium text-[#D4D4D8] hover:bg-[#23232F]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Stay in Browser Instead
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs leading-relaxed text-[#A1A1AA]">
              Google blocks OAuth popups inside Android apps, so sign in here in your browser and we&apos;ll send you right back into SabayWatch.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGoogleSignIn()}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] px-4 text-sm font-semibold text-white hover:bg-[#9F6BFF] disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Cloud className="h-4 w-4" />
              )}
              Continue with Google
            </button>
            {error && (
              <p className="rounded-lg border border-[#E5484D]/30 bg-[#E5484D]/10 px-3 py-2 text-xs text-[#FCA5A5]">
                {error}
              </p>
            )}
            <button
              type="button"
              onClick={onContinueInBrowser}
              className="flex min-h-[38px] w-full items-center justify-center rounded-xl text-xs font-medium text-[#A1A1AA] hover:text-white"
            >
              Continue in browser instead
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
