import React, { useEffect, useState } from 'react';
import { ProfilePackages } from './ProfilePackages';
import { Check, Smartphone, ShieldCheck, Ticket, X, Receipt, Send } from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { Payment, Profile, ServiceCategory, ServiceOffering } from '../types';
import { CHAT_UNLOCK_KES, formatMoney, MPESA_BUSINESS_NAME, MPESA_TILL_NUMBER } from '../constants';

interface ServicesViewProps {
  currentUserProfile: Profile;
}

const CATEGORY_LABELS: Record<ServiceCategory | 'all', string> = {
  all: 'All services',
  membership: 'Memberships',
  verification: 'Verification',
  playdate_pass: 'Playdate passes',
  safety: 'Safety plans',
};

export const ServicesView: React.FC<ServicesViewProps> = ({ currentUserProfile }) => {
  const [services, setServices] = useState<ServiceOffering[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState<ServiceCategory | 'all'>('all');
  const [selectedService, setSelectedService] = useState<ServiceOffering | null>(null);
  const [mpesaPhone, setMpesaPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [paymentId, setPaymentId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checkoutMessage, setCheckoutMessage] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const [voucherInput, setVoucherInput] = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState<{
    code: string;
    originalAmountKes: number;
    discountKes: number;
    finalAmountKes: number;
    isFree: boolean;
  } | null>(null);
  const [validatingVoucher, setValidatingVoucher] = useState(false);
  const [voucherError, setVoucherError] = useState('');
  const [toast, setToast] = useState('');

  const loadData = async () => {
    setLoading(true);
    try {
      const [srvSnap, paySnap] = await Promise.all([
        getDocs(query(collection(db, 'services'), where('active', '==', true), limit(30))),
        getDocs(
          query(
            collection(db, 'payments'),
            where('userId', '==', currentUserProfile.userId),
            limit(50)
          )
        ),
      ]);
      setServices(srvSnap.docs.map((d) => d.data() as ServiceOffering));
      const pList = paySnap.docs.map((d) => d.data() as Payment);
      pList.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setPayments(pList);
      setLoading(false);
    } catch (err) {
      setLoading(false);
      handleFirestoreError(err, OperationType.LIST, 'services');
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUserProfile.userId]);

  useEffect(() => {
    if (!paymentId) return;
    const unsub = onSnapshot(doc(db, 'payments', paymentId), async (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      if (data.status === 'completed') {
        setSubmitting(false);
        setPaymentId('');
        setSelectedService(null);
        setMpesaPhone('');
        setNotes('');
        setCheckoutMessage('');
        setCheckoutError('');
        setToast(`M-Pesa payment confirmed! Ref ${data.mpesaReceipt || data.referenceCode}`);
        await loadData();
      } else if (data.status === 'failed' || data.status === 'cancelled') {
        setSubmitting(false);
        setPaymentId('');
        setCheckoutMessage('');
        setCheckoutError(
          data.status === 'cancelled'
            ? 'STK Push was cancelled on your phone. Please try again.'
            : data.failureReason || 'M-Pesa payment was not completed.'
        );
      }
    });
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentId]);

  const normalizePhone = (raw: string): string => {
    let digits = raw.replace(/\D/g, '');
    if (digits.startsWith('0')) digits = '254' + digits.slice(1);
    if (digits.startsWith('7') || digits.startsWith('1')) digits = '254' + digits;
    return digits;
  };

  const filtered = services.filter((s) =>
    categoryFilter === 'all' ? true : s.category === categoryFilter
  );

  const handleApplyVoucher = async () => {
    if (!selectedService) return;
    const cleanCode = voucherInput.trim().toUpperCase().replace(/\s+/g, '');
    setVoucherError('');
    if (!cleanCode) {
      setVoucherError('Enter a voucher code first.');
      return;
    }
    const user = auth.currentUser;
    if (!user) {
      setVoucherError('Please sign in again before applying a voucher.');
      return;
    }
    setValidatingVoucher(true);
    try {
      const token = await user.getIdToken();
      const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
      const res = await fetch(`${baseUrl}/api/vouchers/validate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ code: cleanCode, serviceId: selectedService.serviceId }),
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json') ? await res.json() : null;
      if (!res.ok) {
        setAppliedVoucher(null);
        setVoucherError(data?.error || 'Voucher code could not be applied.');
        return;
      }
      setAppliedVoucher({
        code: data.code,
        originalAmountKes: data.originalAmountKes,
        discountKes: data.discountKes,
        finalAmountKes: data.finalAmountKes,
        isFree: Boolean(data.isFree),
      });
    } catch (err) {
      setAppliedVoucher(null);
      setVoucherError(err instanceof Error ? err.message : 'Voucher validation failed.');
    } finally {
      setValidatingVoucher(false);
    }
  };

  const resetCheckoutModal = () => {
    setSelectedService(null);
    setCheckoutError('');
    setCheckoutMessage('');
    setVoucherInput('');
    setAppliedVoucher(null);
    setVoucherError('');
  };

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedService || submitting) return;
    setCheckoutError('');
    setCheckoutMessage('');

    const isFreeVoucher = Boolean(appliedVoucher?.isFree && appliedVoucher.finalAmountKes === 0);
    const cleanPhone = normalizePhone(mpesaPhone);
    if (!isFreeVoucher && !/^254[17]\d{8}$/.test(cleanPhone)) {
      setCheckoutError('Enter a valid Kenyan M-Pesa number (e.g. 0712345678 or 254712345678).');
      return;
    }

    const user = auth.currentUser;
    if (!user) {
      setCheckoutError('Please sign in again before making payment.');
      return;
    }

    setSubmitting(true);
    setCheckoutMessage(
      isFreeVoucher
        ? `Redeeming voucher ${appliedVoucher?.code}...`
        : `Sending STK Push to Till ${MPESA_TILL_NUMBER}...`
    );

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
          serviceId: selectedService.serviceId,
          ...(isFreeVoucher ? {} : { phone: cleanPhone }),
          voucherCode: appliedVoucher?.code,
          notes: notes.trim() || undefined,
        }),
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

      if (result?.redeemedFree) {
        setSubmitting(false);
        resetCheckoutModal();
        setMpesaPhone('');
        setNotes('');
        setToast(result.message || `Voucher ${appliedVoucher?.code} redeemed!`);
        await loadData();
        return;
      }

      if (result?.paymentId) {
        setPaymentId(result.paymentId);
      } else {
        setSubmitting(false);
      }
      setCheckoutMessage(
        result?.message ||
          `STK Push sent! Enter your M-Pesa PIN to complete payment to Till ${MPESA_TILL_NUMBER}.`
      );
    } catch (err) {
      setSubmitting(false);
      setCheckoutMessage('');
      setCheckoutError(err instanceof Error ? err.message : 'Could not complete payment.');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#050505] tracking-tight mb-1">
            Memberships & Services
          </h1>
          <p className="text-sm text-[#65676B]">
            Current plan:{' '}
            <strong className="text-[#050505] capitalize">{currentUserProfile.membershipTier}</strong>
            {' · '}
            All payments via M-Pesa Till <strong className="font-mono text-[#050505]">{MPESA_TILL_NUMBER}</strong> STK Push only (chat unlocks KSh {CHAT_UNLOCK_KES}/24h).
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white border border-[#E4E6EB] rounded-xl overflow-x-auto max-w-full">
          {(Object.keys(CATEGORY_LABELS) as (ServiceCategory | 'all')[]).map((cat) => (
            <button
              key={cat}
              onClick={() => setCategoryFilter(cat)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                categoryFilter === cat
                  ? 'bg-[#E7F3FF] text-[#1877F2]'
                  : 'text-[#65676B] hover:bg-[#F0F2F5] hover:text-[#050505]'
              }`}
            >
              {CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>
      </div>

      {toast && (
        <div className="text-xs font-medium text-[#15803D] bg-[#DCFCE7] border border-[#15803D]/20 px-4 py-3 rounded-xl flex items-center justify-between">
          <span>{toast}</span>
          <button onClick={() => setToast('')} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-72 rounded-2xl bg-white border border-[#E4E6EB] animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-[#E4E6EB] rounded-2xl p-10 text-center">
          <p className="text-sm font-semibold text-[#050505] mb-1">No active services available yet</p>
          <p className="text-xs text-[#65676B]">
            Admins can publish membership tiers, express verification, and park playdate passes from the Admin console.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {filtered.map((srv) => (
            <article
              key={srv.serviceId}
              className="bg-white border border-[#E4E6EB] rounded-2xl p-6 flex flex-col justify-between shadow-xs"
            >
              <div>
                <p className="text-xs font-semibold text-[#1877F2] mb-1 capitalize">
                  {CATEGORY_LABELS[srv.category]}
                </p>
                <h3 className="font-display text-xl font-bold text-[#050505] mb-2">
                  {srv.name}
                </h3>
                <div className="flex items-baseline gap-1 mb-3 tabular-nums">
                  <span className="text-2xl font-bold text-[#050505]">
                    {formatMoney(srv.priceCents)}
                  </span>
                  <span className="text-xs text-[#65676B]">
                    {srv.billingCycle === 'once' ? 'one-time' : `/ ${srv.billingCycle === 'monthly' ? 'mo' : 'yr'}`}
                  </span>
                </div>
                <p className="text-sm text-[#65676B] leading-relaxed mb-5">
                  {srv.description}
                </p>
                {srv.features.length > 0 && (
                  <ul className="space-y-2 mb-6">
                    {srv.features.map((feat, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-xs text-[#050505]">
                        <Check className="w-3.5 h-3.5 text-[#1877F2] shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <button
                onClick={() => {
                  setSelectedService(srv);
                  setCheckoutError('');
                  setCheckoutMessage('');
                  setVoucherInput('');
                  setAppliedVoucher(null);
                  setVoucherError('');
                }}
                className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-[#15803D] text-white hover:bg-[#166534] transition-colors cursor-pointer"
              >
                Choose & pay
              </button>
            </article>
          ))}
        </div>
      )}

      <ProfilePackages currentUserProfile={currentUserProfile} />

      {/* Payment History Table */}
      <section className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden shadow-xs">
        <div className="px-6 py-4 border-b border-[#E4E6EB] flex items-center gap-2.5">
          <Receipt className="w-4 h-4 text-[#1877F2]" />
          <h2 className="font-display text-xl font-bold text-[#050505]">Payment history</h2>
        </div>

        {payments.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#65676B]">
            No payment records yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E4E6EB] text-left text-xs text-[#65676B] font-semibold bg-[#F0F2F5]/60">
                  <th className="px-6 py-3">Reference</th>
                  <th className="px-6 py-3">Service</th>
                  <th className="px-6 py-3">Method</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E6EB]">
                {payments.map((pay) => (
                  <tr key={pay.paymentId} className="hover:bg-[#F0F2F5]/60">
                    <td className="px-6 py-3 font-mono text-xs text-[#65676B] tabular-nums">
                      {pay.mpesaReceipt || pay.referenceCode}
                    </td>
                    <td className="px-6 py-3 font-semibold text-[#050505]">{pay.serviceName}</td>
                    <td className="px-6 py-3 text-xs text-[#65676B]">
                      {pay.paymentMethod === 'voucher'
                        ? `Voucher${pay.voucherCode ? ` (${pay.voucherCode})` : ''}`
                        : `M-Pesa Till STK${pay.voucherCode ? ` + ${pay.voucherCode}` : ''}`}
                    </td>
                    <td className="px-6 py-3 text-xs font-semibold capitalize">
                      <span
                        className={
                          pay.status === 'completed'
                            ? 'text-[#15803D]'
                            : pay.status === 'refunded' || pay.status === 'disputed' || pay.status === 'failed' || pay.status === 'cancelled'
                              ? 'text-[#E41E3F]'
                              : 'text-[#B45309]'
                        }
                      >
                        {pay.status}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-right font-mono text-xs font-semibold text-[#050505] tabular-nums">
                      {formatMoney(pay.amountCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* M-Pesa Till STK Push / Voucher Checkout Modal */}
      {selectedService && (() => {
        const baseKes = Math.max(0, Math.round(selectedService.priceCents / 100));
        const finalKes = appliedVoucher ? appliedVoucher.finalAmountKes : baseKes;
        const isFreeVoucher = Boolean(appliedVoucher?.isFree && finalKes === 0);
        return (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white border border-[#E4E6EB] rounded-2xl max-w-md w-full p-6 shadow-xl">
              <div className="flex items-start justify-between gap-4 mb-5">
                <div>
                  <h3 className="font-display text-2xl font-bold text-[#050505]">
                    {selectedService.name}
                  </h3>
                  <p className="text-sm text-[#65676B] tabular-nums">
                    Total due:{' '}
                    <strong className="text-[#050505]">KSh {finalKes.toLocaleString('en-KE')}</strong>
                    {appliedVoucher && (
                      <span className="ml-2 text-xs text-[#15803D] font-semibold">
                        (saved KSh {appliedVoucher.discountKes.toLocaleString('en-KE')})
                      </span>
                    )}
                  </p>
                </div>
                <button
                  onClick={resetCheckoutModal}
                  className="p-2 rounded-full text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
                  aria-label="Close checkout"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleCheckout} className="space-y-4">
                {/* Voucher Code Input */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[#050505] flex items-center gap-1.5">
                    <Ticket className="w-3.5 h-3.5 text-[#1877F2]" />
                    Voucher code (optional)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={voucherInput}
                      onChange={(e) => setVoucherInput(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                      maxLength={32}
                      disabled={submitting || Boolean(appliedVoucher)}
                      placeholder="e.g. GUSII-AB12CD"
                      className="flex-1 px-3 py-2 text-sm font-mono uppercase bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg disabled:opacity-60"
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
                        className="px-3 py-2 text-xs font-semibold border border-[#E4E6EB] rounded-lg text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
                      >
                        Remove
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={validatingVoucher || submitting}
                        onClick={handleApplyVoucher}
                        className="px-4 py-2 text-xs font-bold rounded-lg bg-[#1877F2] text-white hover:bg-[#166FE5] disabled:opacity-50 cursor-pointer"
                      >
                        {validatingVoucher ? 'Checking...' : 'Apply'}
                      </button>
                    )}
                  </div>
                  {voucherError && <p className="text-xs text-[#E41E3F]">{voucherError}</p>}
                  {appliedVoucher && (
                    <p className="text-xs text-[#15803D] font-medium">
                      Voucher {appliedVoucher.code} applied! {isFreeVoucher ? 'No payment required.' : `KSh ${appliedVoucher.discountKes.toLocaleString('en-KE')} discount applied.`}
                    </p>
                  )}
                </div>

                {!isFreeVoucher && (
                  <>
                    <div className="flex items-start gap-2.5 p-3 rounded-lg bg-[#DCFCE7]/70 border border-[#15803D]/25 text-xs text-[#050505]">
                      <Smartphone className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                      <span>
                        <strong>M-Pesa Buy Goods Till STK Push.</strong> Till <strong className="font-mono">{MPESA_TILL_NUMBER}</strong> ({MPESA_BUSINESS_NAME}). Enter your phone number to receive the instant M-Pesa PIN prompt.
                      </span>
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-[#050505] mb-1.5">
                        M-Pesa phone number
                      </label>
                      <input
                        type="tel"
                        required
                        inputMode="tel"
                        value={mpesaPhone}
                        onChange={(e) => setMpesaPhone(e.target.value)}
                        maxLength={16}
                        placeholder="0712345678 or 254712345678"
                        disabled={submitting}
                        className="w-full px-3.5 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#15803D]/30 disabled:opacity-60"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-sm font-semibold text-[#050505] mb-1.5">
                    Booking note / preferred date & location (optional)
                  </label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    maxLength={300}
                    disabled={submitting}
                    placeholder="e.g., Requesting Saturday morning Milimani Garden Cafe session in Kisii"
                    className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg text-[#050505] resize-none focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 disabled:opacity-60"
                  />
                </div>

                <div className="flex items-start gap-2 text-[11px] text-[#65676B]">
                  <ShieldCheck className="w-4 h-4 text-[#1877F2] shrink-0 mt-0.5" />
                  <span>All voucher discounts and M-Pesa payments are verified securely on the server.</span>
                </div>

                {checkoutMessage && (
                  <p role="status" className="text-xs font-medium text-[#15803D] bg-[#DCFCE7] px-3 py-2 rounded-lg">
                    {checkoutMessage}
                  </p>
                )}

                {checkoutError && (
                  <p role="alert" className="text-xs text-[#E41E3F] bg-[#FEE4E2] px-3 py-2 rounded-lg">
                    {checkoutError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={resetCheckoutModal}
                    className="px-4 py-2 text-sm font-semibold text-[#65676B] hover:text-[#050505] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#15803D] text-white hover:bg-[#166534] disabled:opacity-50 cursor-pointer"
                  >
                    {isFreeVoucher ? <Ticket className="w-4 h-4" /> : <Send className="w-4 h-4" />}
                    {submitting
                      ? isFreeVoucher ? 'Redeeming...' : 'Waiting for PIN...'
                      : isFreeVoucher
                        ? 'Redeem voucher'
                        : `Send STK Push · KSh ${finalKes.toLocaleString('en-KE')}`}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
