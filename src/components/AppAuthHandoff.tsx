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

      // Immediately return to the app task so the overlay sheet dismisses automatically
      window.location.replace(deepLink);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.';
      setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh w-full items-center justify-center bg-[#090912] p-5 text-[#F5F5F7]">
      <div className="w-full max-w-sm rounded-2xl border border-[#2A2A36] bg-[#14141E] p-6 shadow-2xl">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-[#1B1B28]">
            <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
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
          <div>
            <h1 className="font-display text-base font-bold tracking-tight text-white">
              Cloud Sign-In
            </h1>
            <p className="text-xs text-[#A1A1AA]">
              Choose a Google account to sync saved links
            </p>
          </div>
        </div>

        {returnUrl ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-[#10B981]/35 bg-[#10B981]/10 px-3 py-2.5 text-xs text-[#A7F3D0]">
              Signed in as <span className="font-semibold">{signedInEmail}</span>. Returning automatically…
            </div>
            <a
              href={returnUrl}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] px-4 text-sm font-semibold text-white hover:bg-[#9F6BFF]"
            >
              <ArrowLeft className="h-4 w-4" />
              Return to SabayWatch
            </a>
            <button
              type="button"
              onClick={onContinueInBrowser}
              className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#2A2A34] bg-[#1B1B24] px-3 text-xs font-medium text-[#D4D4D8] hover:bg-[#23232F]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Stay on Web Instead
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs leading-relaxed text-[#A1A1AA]">
              Pick the Google account you want to sync across Web &amp; App. You&apos;ll return automatically right after selecting it.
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
              Choose Google Account
            </button>
            {error && (
              <p className="rounded-lg border border-[#E5484D]/30 bg-[#E5484D]/10 px-3 py-2 text-xs text-[#FCA5A5]">
                {error}
              </p>
            )}
            <button
              type="button"
              onClick={onContinueInBrowser}
              className="flex min-h-[40px] w-full items-center justify-center rounded-xl text-xs font-medium text-[#A1A1AA] hover:text-white"
            >
              Stay on Web instead
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
