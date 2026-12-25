import React, { useEffect, useState } from 'react';
import { X, Lock, Smartphone, ShieldCheck, Clock, Send } from 'lucide-react';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { ChatUnlock, Profile } from '../types';
import { CHAT_UNLOCK_KES, MPESA_BUSINESS_NAME, MPESA_TILL_NUMBER } from '../constants';
import { SafeImage } from './SafeImage';

export interface UnlockableTarget {
  userId: string;
  displayName: string;
  photoUrl: string;
  petLabel?: string;
}

interface ChatUnlockModalProps {
  isOpen: boolean;
  onClose: () => void;
  buyer: Profile;
  target: UnlockableTarget;
  onUnlocked: (unlock: ChatUnlock) => void;
}

export const ChatUnlockModal: React.FC<ChatUnlockModalProps> = ({
  isOpen,
  onClose,
  buyer,
  target,
  onUnlocked,
}) => {
  const [mpesaPhone, setMpesaPhone] = useState('');
  const [paymentId, setPaymentId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!paymentId || !isOpen) return;
    const unsub = onSnapshot(doc(db, 'payments', paymentId), async (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      if (data.status === 'completed') {
        try {
          const unlockSnap = await getDoc(doc(db, 'chatUnlocks', `${buyer.userId}_${target.userId}`));
          if (unlockSnap.exists()) {
            onUnlocked(unlockSnap.data() as ChatUnlock);
          }
        } catch (err) {
          console.error('Failed to read confirmed chat unlock:', err);
        }
        setSubmitting(false);
        setPaymentId('');
        setMpesaPhone('');
        setStatusMessage('');
        onClose();
      } else if (data.status === 'failed' || data.status === 'cancelled') {
        setSubmitting(false);
        setPaymentId('');
        setStatusMessage('');
        setError(
          data.status === 'cancelled'
            ? 'M-Pesa STK Push was cancelled on your phone. Please try again.'
            : data.failureReason || 'M-Pesa payment was not completed. Please try again.'
        );
      }
    });
    return unsub;
  }, [paymentId, isOpen, buyer.userId, target.userId, onUnlocked, onClose]);

  if (!isOpen) return null;

  const normalizePhone = (raw: string): string => {
    let digits = raw.replace(/\D/g, '');
    if (digits.startsWith('0')) digits = '254' + digits.slice(1);
    if (digits.startsWith('7') || digits.startsWith('1')) digits = '254' + digits;
    return digits;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    if (buyer.userId === target.userId) {
      setError('You cannot buy a chat pass for your own profile.');
      return;
    }

    const cleanPhone = normalizePhone(mpesaPhone);
    if (!/^254[17]\d{8}$/.test(cleanPhone)) {
      setError('Enter a valid Kenyan M-Pesa number (e.g. 0712345678 or 254712345678).');
      return;
    }

    const user = auth.currentUser;
    if (!user) {
      setError('Please sign in again before making payment.');
      return;
    }

    setSubmitting(true);
    setStatusMessage(`Sending STK Push to Till ${MPESA_TILL_NUMBER}...`);

    try {
      const token = await user.getIdToken();
      const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
      const response = await fetch(`${baseUrl}/api/payments/stk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          packageId: 'chat_unlock',
          targetUserId: target.userId,
          phone: cleanPhone,
        }),
      });

      const contentType = response.headers.get('content-type') || '';
      const result = contentType.includes('application/json') ? await response.json() : null;

      if (!response.ok) {
        throw new Error(
          result?.error ||
            result?.message ||
            'M-Pesa STK Push service is not reachable right now.'
        );
      }

      if (result?.alreadyActive) {
        const unlockSnap = await getDoc(doc(db, 'chatUnlocks', `${buyer.userId}_${target.userId}`));
        if (unlockSnap.exists()) onUnlocked(unlockSnap.data() as ChatUnlock);
        setSubmitting(false);
        onClose();
        return;
      }

      if (result?.paymentId) {
        setPaymentId(result.paymentId);
      } else {
        setSubmitting(false);
      }
      setStatusMessage(
        result?.message ||
          `STK Push sent! Enter your M-Pesa PIN on your phone to pay KSh ${CHAT_UNLOCK_KES} to Till ${MPESA_TILL_NUMBER}.`
      );
    } catch (err) {
      setSubmitting(false);
      setStatusMessage('');
      setError(err instanceof Error ? err.message : 'Could not send M-Pesa STK Push request.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Unlock 24-hour chat pass via M-Pesa Till STK Push"
    >
      <div className="bg-white border border-[#E4E6EB] rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-full overflow-hidden border-2 border-[#1877F2] shrink-0">
              <SafeImage
                src={target.photoUrl}
                alt={target.displayName}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-[#050505] truncate">
                Chat with {target.displayName}
              </h3>
              <p className="text-xs text-[#65676B] truncate">
                {target.petLabel || 'Verified Gusii Meet member'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat unlock"
            className="p-2 rounded-full text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-xl bg-[#E7F3FF] border border-[#1877F2]/25 p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-[#1877F2] flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              24-hour chat pass · this profile only
            </p>
            <p className="text-[11px] text-[#050505]/80 mt-0.5">
              Browsing feeds, photos & profiles is always free.
            </p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-xl font-extrabold text-[#1877F2] leading-none tabular-nums">
              KSh {CHAT_UNLOCK_KES}
            </p>
            <p className="text-[10px] font-semibold text-[#65676B] mt-0.5">100 bob / 1 day</p>
          </div>
        </div>

        <div className="rounded-xl bg-[#F0F2F5] border border-[#E4E6EB] p-3.5 space-y-1 text-xs text-[#050505]">
          <p className="font-bold flex items-center gap-1.5 text-[#15803D]">
            <Smartphone className="w-4 h-4" />
            M-Pesa Buy Goods Till STK Push Only
          </p>
          <p className="text-[#65676B]">
            Till Number: <strong className="font-mono text-[#050505]">{MPESA_TILL_NUMBER}</strong> ({MPESA_BUSINESS_NAME}). Enter your Safaricom number below and confirm the PIN prompt sent straight to your phone.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-[#050505] mb-1">
              M-Pesa phone number
            </label>
            <input
              type="tel"
              required
              maxLength={16}
              inputMode="tel"
              value={mpesaPhone}
              onChange={(e) => setMpesaPhone(e.target.value)}
              placeholder="0712345678 or 254712345678"
              disabled={submitting}
              className="w-full px-3.5 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#15803D]/30 disabled:opacity-60"
            />
          </div>

          <div className="flex items-start gap-2 text-[11px] text-[#65676B] leading-snug">
            <ShieldCheck className="w-4 h-4 text-[#1877F2] shrink-0 mt-0.5" />
            <span>
              Payments are accepted only via M-Pesa Till <strong>{MPESA_TILL_NUMBER}</strong> STK Push. Chat unlocks automatically once Safaricom confirms your PIN entry.
            </span>
          </div>

          {statusMessage && (
            <p role="status" className="text-xs font-medium text-[#15803D] bg-[#DCFCE7] px-3 py-2 rounded-lg">
              {statusMessage}
            </p>
          )}

          {error && (
            <p role="alert" className="text-xs text-[#E41E3F] bg-[#FEE4E2] px-3 py-2 rounded-lg">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-semibold text-[#65676B] hover:text-[#050505] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-bold rounded-lg bg-[#15803D] hover:bg-[#166534] text-white disabled:opacity-50 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Lock className="w-4 h-4" />
                  Waiting for PIN...
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  Send STK Push · KSh {CHAT_UNLOCK_KES}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
