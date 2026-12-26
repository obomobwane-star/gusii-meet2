import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Loader2, MailCheck, RefreshCw, ShieldCheck } from 'lucide-react';

interface EmailOtpGateProps {
  user: User;
  onVerified: () => void;
  onSignOut: () => void;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

export const EmailOtpGate: React.FC<EmailOtpGateProps> = ({
  user,
  onVerified,
  onSignOut,
}) => {
  const [code, setCode] = useState('');
  const [maskedEmail, setMaskedEmail] = useState(user.email || '');
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [providerConfigured, setProviderConfigured] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const didInitRef = useRef(false);

  const sendOtp = useCallback(async () => {
    setSending(true);
    setError('');
    setStatusMessage('');
    try {
      const token = await user.getIdToken();
      const res = await fetch(`${API_BASE}/api/auth/otp/send`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });
      const data = await res.json().catch(() => ({}));
      if (data?.alreadyVerified) {
        onVerified();
        return;
      }
      if (!res.ok) {
        if (typeof data?.retryAfterSeconds === 'number') {
          setCooldown(data.retryAfterSeconds);
        }
        setError(data?.error || 'Could not send verification code. Please try again.');
        return;
      }
      if (data?.maskedEmail) setMaskedEmail(String(data.maskedEmail));
      setCooldown(typeof data?.cooldownSeconds === 'number' ? data.cooldownSeconds : 60);
      setStatusMessage(`We sent a 6-digit code to ${data?.maskedEmail || user.email || 'your email'}.`);
    } catch {
      setError('Network error while sending code. Please check your connection and try again.');
    } finally {
      setSending(false);
    }
  }, [user, onVerified]);

  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    let active = true;

    const init = async () => {
      setCheckingStatus(true);
      try {
        const token = await user.getIdToken();
        const res = await fetch(`${API_BASE}/api/auth/otp/status`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!active) return;

        if (res.ok && data?.verified) {
          onVerified();
          return;
        }
        if (data?.email) setMaskedEmail(String(data.email));
        const configured = Boolean(data?.providerConfigured);
        setProviderConfigured(configured);
        setCheckingStatus(false);

        if (configured) {
          await sendOtp();
        } else {
          setError(
            'Email verification service is not set up yet. Ask the site admin to add free BREVO_API_KEY + EMAIL_FROM (recommended), RESEND_API_KEY, or SMTP_USER + SMTP_PASS in server secrets.'
          );
        }
      } catch {
        if (!active) return;
        setCheckingStatus(false);
        setError('Could not check verification status. Please tap Resend code.');
      }
    };

    void init();
    return () => {
      active = false;
    };
  }, [user, onVerified, sendOtp]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldown]);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = code.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setError('Please enter all 6 digits from your email.');
      return;
    }

    setVerifying(true);
    setError('');
    setStatusMessage('');
    try {
      const token = await user.getIdToken();
      const res = await fetch(`${API_BASE}/api/auth/otp/verify`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: cleaned }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.verified) {
        setError(data?.error || 'Incorrect or expired code. Please try again.');
        return;
      }

      if (data?.firebaseEmailVerifiedUpdated) {
        try {
          await user.reload();
          await user.getIdToken(true);
        } catch {
          // Non-fatal: server already verified the email for this session
        }
      }
      onVerified();
    } catch {
      setError('Network error while verifying code. Please try again.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F0F2F5] text-[#050505] flex flex-col">
      <header className="border-b border-[#E4E6EB] bg-white shadow-xs">
        <div className="max-w-4xl mx-auto px-6 h-16 flex items-center justify-between">
          <span className="font-display text-2xl font-extrabold tracking-tight text-[#1877F2]">
            gusii meet
          </span>
          <button
            type="button"
            onClick={onSignOut}
            className="text-sm font-semibold text-[#65676B] hover:text-[#050505] cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#E4E6EB] rounded-2xl p-6 sm:p-8 shadow-xs space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#E7F3FF] text-[#1877F2] flex items-center justify-center shrink-0">
              <MailCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold text-[#050505] leading-tight">
                Verify your email
              </h1>
              <p className="text-sm text-[#65676B] mt-1">
                Enter the 6-digit code sent to{' '}
                <strong className="text-[#050505]">{maskedEmail || 'your inbox'}</strong>.
              </p>
            </div>
          </div>

          {checkingStatus ? (
            <div className="py-8 flex items-center justify-center gap-2 text-sm text-[#65676B]">
              <Loader2 className="w-4 h-4 animate-spin text-[#1877F2]" />
              <span>Preparing email verification...</span>
            </div>
          ) : (
            <>
              {error && (
                <div
                  role="alert"
                  className="text-xs text-[#D92D20] bg-[#FEE4E2] border border-[#FECDCA] rounded-xl px-3.5 py-2.5 leading-relaxed"
                >
                  {error}
                </div>
              )}

              {statusMessage && !error && (
                <div
                  role="status"
                  className="text-xs text-[#15803D] bg-[#DCFCE7] border border-[#86EFAC] rounded-xl px-3.5 py-2.5 leading-relaxed"
                >
                  {statusMessage}
                </div>
              )}

              <form onSubmit={handleVerify} className="space-y-4">
                <div>
                  <label htmlFor="email-otp-input" className="block text-sm font-semibold mb-1.5">
                    6-digit verification code
                  </label>
                  <input
                    id="email-otp-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                      setError('');
                    }}
                    placeholder="000000"
                    className="w-full px-4 py-3 text-center text-2xl font-mono font-bold tracking-[0.5em] bg-[#F7F8FA] focus:bg-white border border-[#CED0D4] focus:border-[#1877F2] rounded-xl focus:outline-none"
                  />
                  <p className="text-[11px] text-[#65676B] mt-1.5 text-center">
                    Code expires in 10 minutes. Check your spam/junk folder if you do not see it.
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={verifying || code.length !== 6 || providerConfigured === false}
                  className="w-full py-3 min-h-[44px] rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-bold disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
                >
                  {verifying ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Verifying...
                    </>
                  ) : (
                    'Verify email & continue'
                  )}
                </button>
              </form>

              <div className="pt-2 border-t border-[#E4E6EB] flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => void sendOtp()}
                  disabled={sending || cooldown > 0}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1877F2] hover:underline disabled:text-[#65676B] disabled:no-underline cursor-pointer disabled:cursor-not-allowed"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${sending ? 'animate-spin' : ''}`} />
                  {sending
                    ? 'Sending...'
                    : cooldown > 0
                      ? `Resend in ${cooldown}s`
                      : 'Resend code'}
                </button>
                <span className="inline-flex items-center gap-1 text-[11px] text-[#65676B]">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#15803D]" />
                  Free email check · No SMS cost
                </span>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
};
