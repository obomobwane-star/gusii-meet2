import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Lock,
  Send,
  ShieldCheck,
  Smartphone,
  Ticket,
  X,
} from 'lucide-react';
import { collection, doc, getDoc, getDocs, limit, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { ChatUnlock, Profile, ServiceOffering } from '../types';
import {
  CHAT_UNLOCK_KES,
  MPESA_BUSINESS_NAME,
  MPESA_TILL_NUMBER,
  SHARED_UNLOCK_PACKAGES,
} from '../constants';
import { SafeImage } from './SafeImage';

export interface UnlockableTarget {
  userId: string;
  displayName: string;
  photoUrl: string;
  petLabel?: string;
}

interface SelectableOption {
  key: string;
  kind: 'chat_unlock' | 'package' | 'service';
  id: string;
  name: string;
  subtitle: string;
  priceKes: number;
  billingLabel: string;
  features?: string[];
  highlight?: string;
}

interface AppliedVoucher {
  code: string;
  description?: string;
  originalAmountKes: number;
  discountKes: number;
  finalAmountKes: number;
  isFree: boolean;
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
  const [step, setStep] = useState<'select' | 'pay' | 'done'>('select');
  const [services, setServices] = useState<ServiceOffering[]>([]);
  const [loadingServices, setLoadingServices] = useState(false);
  const [selectedKey, setSelectedKey] = useState('chat_unlock');

  const [voucherInput, setVoucherInput] = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState<AppliedVoucher | null>(null);
  const [validatingVoucher, setValidatingVoucher] = useState(false);
  const [voucherError, setVoucherError] = useState('');

  const [mpesaPhone, setMpesaPhone] = useState('');
  const [paymentId, setPaymentId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');
  const [doneMessage, setDoneMessage] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setStep('select');
    setSelectedKey('chat_unlock');
    setAppliedVoucher(null);
    setVoucherInput('');
    setVoucherError('');
    setError('');
    setStatusMessage('');
    setDoneMessage('');

    let active = true;
    const loadServices = async () => {
      setLoadingServices(true);
      try {
        const snap = await getDocs(
          query(collection(db, 'services'), where('active', '==', true), limit(30))
        );
        if (active) {
          setServices(snap.docs.map((d) => d.data() as ServiceOffering));
        }
      } catch (err) {
        console.error('Failed to load services for chat checkout:', err);
      } finally {
        if (active) setLoadingServices(false);
      }
    };
    void loadServices();
    return () => {
      active = false;
    };
  }, [isOpen, target.userId]);

  const options = useMemo<SelectableOption[]>(() => {
    const list: SelectableOption[] = [
      {
        key: 'chat_unlock',
        kind: 'chat_unlock',
        id: 'chat_unlock',
        name: `24-Hour Chat Pass (${target.displayName})`,
        subtitle: 'Unlocks direct messaging & private contact number for this profile for 24 hours.',
        priceKes: CHAT_UNLOCK_KES,
        billingLabel: '24 hours',
        highlight: 'Direct chat',
      },
    ];

    for (const srv of services) {
      const priceKes = Math.max(0, Math.round((srv.priceCents || 0) / 100));
      list.push({
        key: `service:${srv.serviceId}`,
        kind: 'service',
        id: srv.serviceId,
        name: srv.name,
        subtitle: srv.description,
        priceKes,
        billingLabel: srv.billingCycle === 'once' ? 'one-time' : srv.billingCycle,
        features: srv.features,
      });
    }

    for (const pack of SHARED_UNLOCK_PACKAGES) {
      if (pack.ladies && buyer.gender !== 'woman') continue;
      list.push({
        key: `package:${pack.id}`,
        kind: 'package',
        id: pack.id,
        name: `${pack.name} Package`,
        subtitle: pack.detail,
        priceKes: pack.price,
        billingLabel: pack.id.includes('weekly') ? '7 days' : pack.id.includes('monthly') || pack.id === 'vvip' ? '30 days' : 'pack',
        highlight: pack.highlight,
      });
    }

    return list;
  }, [services, target.displayName, buyer.gender]);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.key === selectedKey) || options[0],
    [options, selectedKey]
  );

  useEffect(() => {
    if (!paymentId || !isOpen) return;
    const unsub = onSnapshot(doc(db, 'payments', paymentId), async (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      if (data.status === 'completed') {
        setSubmitting(false);
        setPaymentId('');
        setMpesaPhone('');
        setStatusMessage('');

        if (data.paymentType === 'chat_unlock' || selectedOption.kind === 'chat_unlock') {
          try {
            const unlockSnap = await getDoc(doc(db, 'chatUnlocks', `${buyer.userId}_${target.userId}`));
            if (unlockSnap.exists()) {
              onUnlocked(unlockSnap.data() as ChatUnlock);
            }
          } catch (err) {
            console.error('Failed to read confirmed chat unlock:', err);
          }
          onClose();
        } else {
          setDoneMessage(
            `${selectedOption.name} is confirmed! Ref ${data.mpesaReceipt || data.referenceCode}.`
          );
          setStep('done');
        }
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
  }, [paymentId, isOpen, buyer.userId, target.userId, onUnlocked, onClose, selectedOption.kind, selectedOption.name]);

  if (!isOpen) return null;

  const normalizePhone = (raw: string): string => {
    let digits = raw.replace(/\D/g, '');
    if (digits.startsWith('0')) digits = '254' + digits.slice(1);
    if (digits.startsWith('7') || digits.startsWith('1')) digits = '254' + digits;
    return digits;
  };

  const finalAmountKes = appliedVoucher ? appliedVoucher.finalAmountKes : selectedOption.priceKes;

  const handleApplyVoucher = async () => {
    const cleanCode = voucherInput.trim().toUpperCase().replace(/\s+/g, '');
    setVoucherError('');
    if (!cleanCode) {
      setVoucherError('Enter a voucher code first.');
      return;
    }
    const user = auth.currentUser;
    if (!user) {
      setVoucherError('Please sign in again to apply a voucher.');
      return;
    }
    setValidatingVoucher(true);
    try {
      const token = await user.getIdToken();
      const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
      const payload =
        selectedOption.kind === 'service'
          ? { code: cleanCode, serviceId: selectedOption.id }
          : { code: cleanCode, packageId: selectedOption.id };

      const res = await fetch(`${baseUrl}/api/vouchers/validate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json') ? await res.json() : null;
      if (!res.ok) {
        setAppliedVoucher(null);
        setVoucherError(data?.error || 'Could not validate this voucher code.');
        return;
      }
      setAppliedVoucher({
        code: data.code,
        description: data.description,
        originalAmountKes: data.originalAmountKes,
        discountKes: data.discountKes,
        finalAmountKes: data.finalAmountKes,
        isFree: Boolean(data.isFree),
      });
    } catch (err) {
      setAppliedVoucher(null);
      setVoucherError(err instanceof Error ? err.message : 'Voucher check failed.');
    } finally {
      setValidatingVoucher(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    if (selectedOption.kind === 'chat_unlock' && buyer.userId === target.userId) {
      setError('You cannot buy a chat pass for your own profile.');
      return;
    }

    const isFreeRedemption = Boolean(appliedVoucher?.isFree && finalAmountKes === 0);
    const cleanPhone = normalizePhone(mpesaPhone);
    if (!isFreeRedemption && !/^254[17]\d{8}$/.test(cleanPhone)) {
      setError('Enter a valid Kenyan M-Pesa number (e.g. 0712345678 or 254712345678).');
      return;
    }

    const user = auth.currentUser;
    if (!user) {
      setError('Please sign in again before making payment.');
      return;
    }

    setSubmitting(true);
    setStatusMessage(
      isFreeRedemption
        ? `Redeeming voucher ${appliedVoucher?.code}...`
        : `Sending STK Push to Till ${MPESA_TILL_NUMBER}...`
    );

    try {
      const token = await user.getIdToken();
      const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
      const bodyPayload: Record<string, string | undefined> = {
        targetUserId: target.userId,
        voucherCode: appliedVoucher?.code,
      };
      if (selectedOption.kind === 'service') {
        bodyPayload.serviceId = selectedOption.id;
      } else {
        bodyPayload.packageId = selectedOption.id;
      }
      if (!isFreeRedemption) {
        bodyPayload.phone = cleanPhone;
      }

      const response = await fetch(`${baseUrl}/api/payments/stk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(bodyPayload),
      });

      const contentType = response.headers.get('content-type') || '';
      const result = contentType.includes('application/json') ? await response.json() : null;

      if (!response.ok) {
        throw new Error(
          result?.error ||
            result?.message ||
            'Payment service is not reachable right now.'
        );
      }

      if (result?.alreadyActive) {
        if (result.unlock) {
          onUnlocked(result.unlock as ChatUnlock);
        } else {
          const [unlockSnap, reverseUnlockSnap] = await Promise.all([
            getDoc(doc(db, 'chatUnlocks', `${buyer.userId}_${target.userId}`)),
            getDoc(doc(db, 'chatUnlocks', `${target.userId}_${buyer.userId}`)),
          ]);
          const existingUnlock = unlockSnap.exists()
            ? unlockSnap
            : reverseUnlockSnap;
          if (existingUnlock.exists()) {
            onUnlocked(existingUnlock.data() as ChatUnlock);
          }
        }
        setSubmitting(false);
        onClose();
        return;
      }

      if (result?.redeemedFree) {
        setSubmitting(false);
        setStatusMessage('');
        if (selectedOption.kind === 'chat_unlock') {
          try {
            const unlockSnap = await getDoc(doc(db, 'chatUnlocks', `${buyer.userId}_${target.userId}`));
            if (unlockSnap.exists()) onUnlocked(unlockSnap.data() as ChatUnlock);
          } catch (err) {
            console.error('Failed to read voucher chat unlock:', err);
          }
          onClose();
        } else {
          setDoneMessage(result.message || `${selectedOption.name} activated with voucher!`);
          setStep('done');
        }
        return;
      }

      if (result?.paymentId) {
        setPaymentId(result.paymentId);
      } else {
        setSubmitting(false);
      }
      setStatusMessage(
        result?.message ||
          `STK Push sent! Enter your M-Pesa PIN to pay KSh ${finalAmountKes} to Till ${MPESA_TILL_NUMBER}.`
      );
    } catch (err) {
      setSubmitting(false);
      setStatusMessage('');
      setError(err instanceof Error ? err.message : 'Could not complete payment request.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Choose a service to connect with ${target.displayName}`}
    >
      <div className="bg-white border border-[#E4E6EB] rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-5">
        {/* Header */}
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
              <h3 className="font-display text-xl font-bold text-[#050505] truncate">
                {step === 'select'
                  ? `Connect with ${target.displayName}`
                  : step === 'pay'
                    ? 'Complete payment'
                    : 'Payment confirmed'}
              </h3>
              <p className="text-xs text-[#65676B] truncate">
                {target.petLabel || 'Verified Gusii Meet member'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close service picker"
            className="p-2 rounded-full text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {step === 'select' ? (
          <div className="space-y-4">
            <p className="text-xs text-[#65676B]">
              Choose any available service, membership, or direct 24-hour chat pass below, then continue to M-Pesa Till STK Push (or redeem a voucher).
            </p>

            {loadingServices ? (
              <div className="space-y-2.5">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-20 rounded-xl bg-[#F0F2F5] animate-pulse" />
                ))}
              </div>
            ) : (
              <div className="space-y-4">
                {/* Direct Chat Pass */}
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-[#65676B]">Direct chat</p>
                  {options
                    .filter((o) => o.kind === 'chat_unlock')
                    .map((opt) => {
                      const active = selectedKey === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => {
                            setSelectedKey(opt.key);
                            setAppliedVoucher(null);
                            setVoucherError('');
                          }}
                          className={`w-full text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                            active
                              ? 'border-[#15803D] bg-[#DCFCE7]/50'
                              : 'border-[#E4E6EB] bg-white hover:border-[#15803D]/50'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-[#050505] flex items-center gap-1.5">
                                <Clock className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
                                <span>{opt.name}</span>
                              </p>
                              <p className="text-xs text-[#65676B] mt-1">{opt.subtitle}</p>
                            </div>
                            <div className="text-right shrink-0 tabular-nums">
                              <p className="text-base font-extrabold text-[#15803D]">
                                KSh {opt.priceKes.toLocaleString('en-KE')}
                              </p>
                              <p className="text-[11px] text-[#65676B]">{opt.billingLabel}</p>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                </div>

                {/* Published Services */}
                {options.some((o) => o.kind === 'service') && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[#65676B]">Available services</p>
                    <div className="space-y-2">
                      {options
                        .filter((o) => o.kind === 'service')
                        .map((opt) => {
                          const active = selectedKey === opt.key;
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              onClick={() => {
                                setSelectedKey(opt.key);
                                setAppliedVoucher(null);
                                setVoucherError('');
                              }}
                              className={`w-full text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                                active
                                  ? 'border-[#1877F2] bg-[#E7F3FF]/60'
                                  : 'border-[#E4E6EB] bg-white hover:border-[#1877F2]/50'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-sm font-bold text-[#050505]">{opt.name}</p>
                                  <p className="text-xs text-[#65676B] mt-0.5 line-clamp-2">{opt.subtitle}</p>
                                  {opt.features && opt.features.length > 0 && (
                                    <p className="text-[11px] text-[#65676B] mt-1.5">
                                      {opt.features.slice(0, 2).join(' · ')}
                                    </p>
                                  )}
                                </div>
                                <div className="text-right shrink-0 tabular-nums">
                                  <p className="text-base font-bold text-[#050505]">
                                    KSh {opt.priceKes.toLocaleString('en-KE')}
                                  </p>
                                  <p className="text-[11px] text-[#65676B]">{opt.billingLabel}</p>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}

                {/* Unlock Packages */}
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-[#65676B]">Unlock packages</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {options
                      .filter((o) => o.kind === 'package')
                      .map((opt) => {
                        const active = selectedKey === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => {
                              setSelectedKey(opt.key);
                              setAppliedVoucher(null);
                              setVoucherError('');
                            }}
                            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                              active
                                ? 'border-[#1877F2] bg-[#E7F3FF]/60'
                                : 'border-[#E4E6EB] bg-white hover:border-[#1877F2]/50'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-sm font-bold text-[#050505]">{opt.name.replace(' Package', '')}</span>
                              {active && <Check className="w-4 h-4 text-[#1877F2] shrink-0" />}
                            </div>
                            <p className="text-base font-extrabold text-[#050505] mt-1 tabular-nums">
                              KSh {opt.priceKes.toLocaleString('en-KE')}
                            </p>
                            <p className="text-[11px] text-[#65676B] mt-0.5">{opt.subtitle}</p>
                          </button>
                        );
                      })}
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#E4E6EB]">
              <div className="min-w-0">
                <p className="text-[11px] text-[#65676B]">Selected</p>
                <p className="text-sm font-bold text-[#050505] truncate tabular-nums">
                  {selectedOption.name} · KSh {selectedOption.priceKes.toLocaleString('en-KE')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setStep('pay');
                }}
                className="px-5 py-2.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-bold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Continue to payment
              </button>
            </div>
          </div>
        ) : step === 'pay' ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <button
              type="button"
              onClick={() => {
                if (submitting) return;
                setError('');
                setStatusMessage('');
                setStep('select');
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1877F2] hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Change selected service
            </button>

            <div className="rounded-xl bg-[#F0F2F5] border border-[#E4E6EB] p-4 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-bold text-sm text-[#050505]">{selectedOption.name}</p>
                  <p className="text-[#65676B] mt-0.5">{selectedOption.subtitle}</p>
                </div>
                <span className="font-mono font-bold text-sm text-[#050505] tabular-nums shrink-0">
                  KSh {selectedOption.priceKes.toLocaleString('en-KE')}
                </span>
              </div>
              {appliedVoucher && (
                <div className="pt-2 border-t border-[#E4E6EB] space-y-1">
                  <div className="flex justify-between text-[#15803D] font-semibold tabular-nums">
                    <span>Voucher ({appliedVoucher.code})</span>
                    <span>− KSh {appliedVoucher.discountKes.toLocaleString('en-KE')}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-[#050505] tabular-nums">
                    <span>Total due</span>
                    <span>KSh {finalAmountKes.toLocaleString('en-KE')}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Optional Voucher Input */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[#050505] flex items-center gap-1.5">
                <Ticket className="w-3.5 h-3.5 text-[#1877F2]" />
                Have a voucher code? (optional)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={voucherInput}
                  onChange={(e) => setVoucherInput(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                  maxLength={32}
                  disabled={submitting || Boolean(appliedVoucher)}
                  placeholder="Enter code e.g. GUSII-AB12CD"
                  className="flex-1 px-3.5 py-2 text-sm font-mono uppercase bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 disabled:opacity-60"
                />
                {appliedVoucher ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setAppliedVoucher(null);
                      setVoucherInput('');
                      setVoucherError('');
                    }}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E4E6EB] text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
                  >
                    Remove
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={validatingVoucher || submitting}
                    onClick={handleApplyVoucher}
                    className="px-4 py-2 text-xs font-bold rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white disabled:opacity-50 cursor-pointer"
                  >
                    {validatingVoucher ? 'Checking...' : 'Apply'}
                  </button>
                )}
              </div>
              {voucherError && <p className="text-xs text-[#E41E3F]">{voucherError}</p>}
              {appliedVoucher && (
                <p className="text-xs text-[#15803D] font-medium">
                  {appliedVoucher.isFree
                    ? `Voucher applied! This service is completely free.`
                    : `Voucher applied! You save KSh ${appliedVoucher.discountKes.toLocaleString('en-KE')}.`}
                </p>
              )}
            </div>

            {!(appliedVoucher?.isFree && finalAmountKes === 0) && (
              <>
                <div className="rounded-xl bg-[#DCFCE7]/50 border border-[#15803D]/25 p-3.5 space-y-1 text-xs text-[#050505]">
                  <p className="font-bold flex items-center gap-1.5 text-[#15803D]">
                    <Smartphone className="w-4 h-4" />
                    M-Pesa Buy Goods Till STK Push
                  </p>
                  <p className="text-[#65676B]">
                    Till Number: <strong className="font-mono text-[#050505]">{MPESA_TILL_NUMBER}</strong> ({MPESA_BUSINESS_NAME}). Confirm the PIN prompt sent straight to your phone.
                  </p>
                </div>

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
              </>
            )}

            <div className="flex items-start gap-2 text-[11px] text-[#65676B] leading-snug">
              <ShieldCheck className="w-4 h-4 text-[#1877F2] shrink-0 mt-0.5" />
              <span>
                Amounts and voucher codes are verified on the server before activating your access.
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
                    {appliedVoucher?.isFree ? 'Redeeming...' : 'Waiting for PIN...'}
                  </>
                ) : appliedVoucher?.isFree && finalAmountKes === 0 ? (
                  <>
                    <Ticket className="w-4 h-4" />
                    Redeem voucher & activate
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    Send STK Push · KSh {finalAmountKes.toLocaleString('en-KE')}
                  </>
                )}
              </button>
            </div>
          </form>
        ) : (
          <div className="text-center py-4 space-y-4">
            <CheckCircle2 className="w-12 h-12 text-[#15803D] mx-auto" />
            <div>
              <h4 className="font-display text-xl font-bold text-[#050505]">All set!</h4>
              <p className="text-sm text-[#65676B] mt-1">{doneMessage}</p>
            </div>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setSelectedKey('chat_unlock');
                  setAppliedVoucher(null);
                  setVoucherInput('');
                  setStep('select');
                }}
                className="px-4 py-2 rounded-lg border border-[#E4E6EB] text-xs font-semibold text-[#050505] hover:bg-[#F0F2F5] cursor-pointer"
              >
                Choose another service
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 rounded-lg bg-[#1877F2] text-white text-xs font-bold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
