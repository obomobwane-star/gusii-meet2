import React, { useEffect, useState } from 'react';
import { auth, db } from '../firebase';
import { doc, onSnapshot } from 'firebase/firestore';
import { Ticket } from 'lucide-react';
import { Profile } from '../types';
import { MPESA_BUSINESS_NAME, MPESA_TILL_NUMBER, SHARED_UNLOCK_PACKAGES } from '../constants';

interface Props {
  currentUserProfile: Profile;
}

const packages = SHARED_UNLOCK_PACKAGES;

function normalizePhone(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = '254' + digits.slice(1);
  if (digits.startsWith('7') || digits.startsWith('1')) digits = '254' + digits;
  return digits;
}

interface AppliedVoucher {
  code: string;
  description?: string;
  originalAmountKes: number;
  discountKes: number;
  finalAmountKes: number;
  isFree: boolean;
}

export const ProfilePackages: React.FC<Props> = ({ currentUserProfile }) => {
  const [phone, setPhone] = useState('');
  const [selected, setSelected] = useState('');
  const [voucherInput, setVoucherInput] = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState<AppliedVoucher | null>(null);
  const [validatingVoucher, setValidatingVoucher] = useState(false);
  const [voucherError, setVoucherError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);
  const [paymentId, setPaymentId] = useState('');

  useEffect(() => {
    if (!paymentId) return;
    return onSnapshot(doc(db, 'payments', paymentId), (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      if (data.status === 'completed') {
        setIsError(false);
        setMessage('Payment confirmed. Your package is now active.');
        setBusy(false);
        setPaymentId('');
        setAppliedVoucher(null);
        setVoucherInput('');
      } else if (data.status === 'failed' || data.status === 'cancelled') {
        setIsError(true);
        setMessage(
          data.status === 'cancelled'
            ? 'Payment prompt was cancelled on your phone. Please try again.'
            : data.failureReason || 'Payment was not completed. Please try again.'
        );
        setBusy(false);
        setPaymentId('');
      }
    });
  }, [paymentId]);

  const selectedPkg = packages.find((item) => item.id === selected) || null;
  const finalAmountKes = appliedVoucher
    ? appliedVoucher.finalAmountKes
    : selectedPkg?.price ?? 0;
  const isFreeRedemption = Boolean(appliedVoucher?.isFree && finalAmountKes === 0);

  const handleApplyVoucher = async () => {
    if (!selected) return;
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
      const res = await fetch(`${baseUrl}/api/vouchers/validate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ code: cleanCode, packageId: selected }),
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

  const pay = async () => {
    if (!selected || busy) return;
    const cleanPhone = normalizePhone(phone);
    if (!isFreeRedemption && !/^254[17]\d{8}$/.test(cleanPhone)) {
      setIsError(true);
      setMessage('Enter a valid Kenyan M-Pesa number (e.g. 0712345678 or 254712345678).');
      return;
    }
    const user = auth.currentUser;
    if (!user) {
      setIsError(true);
      setMessage('Please sign in again before making payment.');
      return;
    }
    setBusy(true);
    setIsError(false);
    setMessage(
      isFreeRedemption
        ? `Redeeming voucher ${appliedVoucher?.code}...`
        : `Sending STK Push to Till ${MPESA_TILL_NUMBER}...`
    );
    try {
      const token = await user.getIdToken();
      const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
      const bodyPayload: Record<string, string | undefined> = {
        packageId: selected,
        voucherCode: appliedVoucher?.code,
      };
      if (!isFreeRedemption) bodyPayload.phone = cleanPhone;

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
      if (result?.redeemedFree) {
        setIsError(false);
        setMessage(result.message || `${selectedPkg?.name || 'Package'} activated with voucher!`);
        setAppliedVoucher(null);
        setVoucherInput('');
        setBusy(false);
        return;
      }
      if (result?.paymentId) setPaymentId(result.paymentId);
      setMessage(
        result?.message ||
          `STK Push sent for Till ${MPESA_TILL_NUMBER}. Enter your M-Pesa PIN on your phone.`
      );
      if (!result?.paymentId) setBusy(false);
    } catch (error) {
      setIsError(true);
      setMessage(error instanceof Error ? error.message : 'Payment request failed.');
      setBusy(false);
    }
  };

  return (
    <section className="mb-8 rounded-2xl border border-[#E4E6EB] bg-white p-5">
      <div className="mb-4">
        <h2 className="text-xl font-bold text-[#050505]">Profile unlock packages</h2>
        <p className="mt-1 text-sm text-[#65676B]">
          Pay via M-Pesa Buy Goods Till <strong className="font-mono text-[#050505]">{MPESA_TILL_NUMBER}</strong> ({MPESA_BUSINESS_NAME}) with instant STK Push, or redeem a voucher code.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {packages.filter((item) => !item.ladies || currentUserProfile.gender === 'woman').map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setSelected(item.id);
              setAppliedVoucher(null);
              setVoucherInput('');
              setVoucherError('');
              setMessage('');
              setIsError(false);
            }}
            className={`rounded-xl border p-4 text-left transition cursor-pointer ${selected === item.id ? 'border-[#15803D] bg-[#DCFCE7]/50' : 'border-[#E4E6EB] hover:border-[#15803D]/50'}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-[#050505]">{item.name}</span>
              {item.highlight && (
                <span className="text-[11px] font-semibold text-[#15803D]">{item.highlight}</span>
              )}
            </div>
            <span className="my-2 block text-2xl font-extrabold tabular-nums">KSh {item.price.toLocaleString('en-KE')}</span>
            <span className="text-sm text-[#65676B]">{item.detail}</span>
          </button>
        ))}
      </div>
      {selectedPkg && (
        <div className="mt-5 max-w-md space-y-4">
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-sm font-semibold text-[#050505]">
              <Ticket className="w-4 h-4 text-[#1877F2]" />
              Have a voucher code? (optional)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={voucherInput}
                onChange={(event) =>
                  setVoucherInput(event.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))
                }
                maxLength={32}
                disabled={busy || Boolean(appliedVoucher)}
                placeholder="e.g. GUSII-AB12CD"
                className="flex-1 rounded-xl border border-[#CED0D4] bg-[#F7F8FA] px-3.5 py-2.5 text-sm font-mono uppercase focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 disabled:opacity-60"
              />
              {appliedVoucher ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setAppliedVoucher(null);
                    setVoucherInput('');
                    setVoucherError('');
                  }}
                  className="rounded-xl border border-[#E4E6EB] px-4 py-2 text-xs font-semibold text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
                >
                  Remove
                </button>
              ) : (
                <button
                  type="button"
                  disabled={validatingVoucher || busy}
                  onClick={handleApplyVoucher}
                  className="rounded-xl bg-[#1877F2] hover:bg-[#166FE5] px-4 py-2 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                >
                  {validatingVoucher ? 'Checking...' : 'Apply'}
                </button>
              )}
            </div>
            {voucherError && <p className="text-xs text-[#E41E3F]">{voucherError}</p>}
            {appliedVoucher && (
              <div className="rounded-xl bg-[#DCFCE7]/50 border border-[#15803D]/25 px-3.5 py-2.5 text-xs space-y-1 tabular-nums">
                <div className="flex justify-between text-[#15803D] font-semibold">
                  <span>Voucher ({appliedVoucher.code})</span>
                  <span>− KSh {appliedVoucher.discountKes.toLocaleString('en-KE')}</span>
                </div>
                <div className="flex justify-between font-bold text-[#050505]">
                  <span>Total due</span>
                  <span>KSh {finalAmountKes.toLocaleString('en-KE')}</span>
                </div>
              </div>
            )}
          </div>

          {!isFreeRedemption && (
            <div>
              <label className="block text-sm font-semibold text-[#050505] mb-1">M-Pesa phone number</label>
              <input
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder="0712345678 or 254712345678"
                className="w-full rounded-xl border border-[#CED0D4] px-4 py-3 focus:outline-none focus:ring-2 focus:ring-[#15803D]/30"
                inputMode="tel"
                disabled={busy}
              />
            </div>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={pay}
            className="w-full rounded-xl bg-[#16A34A] hover:bg-[#15803D] px-5 py-3 font-bold text-white disabled:opacity-50 cursor-pointer tabular-nums"
          >
            {busy
              ? isFreeRedemption
                ? 'Redeeming voucher...'
                : 'Waiting for M-Pesa PIN...'
              : isFreeRedemption
                ? 'Redeem voucher & activate'
                : `Send STK Push · KSh ${finalAmountKes.toLocaleString('en-KE')}`}
          </button>
        </div>
      )}
      {message && (
        <p
          className={`mt-4 text-sm font-medium rounded-lg px-3 py-2 ${isError ? 'text-[#E41E3F] bg-[#FEE4E2]' : 'text-[#15803D] bg-[#DCFCE7]'}`}
          role={isError ? 'alert' : 'status'}
        >
          {message}
        </p>
      )}
    </section>
  );
};
