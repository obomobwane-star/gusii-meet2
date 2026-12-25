import React, { useEffect, useState } from 'react';
import { auth, db } from '../firebase';
import { doc, onSnapshot } from 'firebase/firestore';
import { Profile } from '../types';
import { MPESA_BUSINESS_NAME, MPESA_TILL_NUMBER } from '../constants';

interface Props {
  currentUserProfile: Profile;
}

const packages = [
  { id: 'premium', name: 'Premium', price: 100, detail: '1 profile unlock' },
  { id: 'gold', name: 'Gold', price: 400, detail: '5 profile unlocks' },
  { id: 'weekly_ladies', name: 'Weekly Ladies', price: 1000, detail: '7 days unlimited unlocks + VVIP matching', ladies: true },
  { id: 'monthly_ladies', name: 'Monthly Ladies', price: 2000, detail: '30 days unlimited unlocks + VVIP matching', ladies: true },
  { id: 'vvip', name: 'VVIP', price: 3000, detail: '30 days unlimited profile unlocks' },
];

function normalizePhone(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = '254' + digits.slice(1);
  if (digits.startsWith('7') || digits.startsWith('1')) digits = '254' + digits;
  return digits;
}

export const ProfilePackages: React.FC<Props> = ({ currentUserProfile }) => {
  const [phone, setPhone] = useState('');
  const [selected, setSelected] = useState('');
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

  const pay = async () => {
    if (!selected || busy) return;
    const cleanPhone = normalizePhone(phone);
    if (!/^254[17]\d{8}$/.test(cleanPhone)) {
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
    setMessage(`Sending STK Push to Till ${MPESA_TILL_NUMBER}...`);
    try {
      const token = await user.getIdToken();
      const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
      const response = await fetch(`${baseUrl}/api/payments/stk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ packageId: selected, phone: cleanPhone }),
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
        <p className="mt-1 text-sm text-gray-600">
          Pay only via M-Pesa Buy Goods Till <strong className="font-mono text-[#050505]">{MPESA_TILL_NUMBER}</strong> ({MPESA_BUSINESS_NAME}) with instant STK Push.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {packages.filter((item) => !item.ladies || currentUserProfile.gender === 'woman').map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => { setSelected(item.id); setMessage(''); setIsError(false); }}
            className={`rounded-xl border p-4 text-left transition cursor-pointer ${selected === item.id ? 'border-[#15803D] bg-[#DCFCE7]/50' : 'border-gray-200 hover:border-[#15803D]/50'}`}
          >
            <span className="block font-bold text-gray-900">{item.name}</span>
            <span className="my-2 block text-2xl font-extrabold">KSh {item.price.toLocaleString('en-KE')}</span>
            <span className="text-sm text-gray-600">{item.detail}</span>
          </button>
        ))}
      </div>
      {selected && (
        <div className="mt-5 max-w-md space-y-3">
          <label className="block text-sm font-semibold">M-Pesa phone number</label>
          <input
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="0712345678 or 254712345678"
            className="w-full rounded-xl border border-gray-300 px-4 py-3"
            inputMode="tel"
            disabled={busy}
          />
          <button
            type="button"
            disabled={busy}
            onClick={pay}
            className="w-full rounded-xl bg-[#16A34A] hover:bg-[#15803D] px-5 py-3 font-bold text-white disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Waiting for M-Pesa PIN...' : `Send STK Push · KSh ${packages.find((item) => item.id === selected)?.price.toLocaleString('en-KE')}`}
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
