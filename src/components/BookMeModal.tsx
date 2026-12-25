import React, { useState } from 'react';
import { Calendar, X, MapPin, Clock, ShieldCheck } from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { BookingType, Profile } from '../types';
import { formatMoney, SUGGESTED_PLAYDATE_SPOTS } from '../constants';
import { SafeImage } from './SafeImage';

export interface BookableHost {
  userId: string;
  displayName: string;
  photoUrl: string;
  petLabel: string;
  defaultLocation?: string;
}

interface BookMeModalProps {
  isOpen: boolean;
  onClose: () => void;
  requester: Profile;
  host: BookableHost;
  onBooked?: (summary: string) => void;
}

const FEE_OPTIONS = [
  { label: 'Free meetup', cents: 0 },
  { label: 'Coffee split (KSh 500)', cents: 50000 },
  { label: 'Hosted pass (KSh 1,000)', cents: 100000 },
  { label: 'Priority booking (KSh 2,000)', cents: 200000 },
];

export const BookMeModal: React.FC<BookMeModalProps> = ({
  isOpen,
  onClose,
  requester,
  host,
  onBooked,
}) => {
  const [bookingType, setBookingType] = useState<BookingType>('playdate');
  const [location, setLocation] = useState(host.defaultLocation || SUGGESTED_PLAYDATE_SPOTS[0]);
  const [scheduledDate, setScheduledDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 2);
    return d.toISOString().slice(0, 10);
  });
  const [scheduledTime, setScheduledTime] = useState('11:00 AM');
  const [feeCents, setFeeCents] = useState(0);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (requester.userId === host.userId) {
      setError('You cannot book your own profile.');
      return;
    }
    if (location.trim().length < 2) {
      setError('Please enter a public meetup location.');
      return;
    }
    setSubmitting(true);
    setError('');
    const bookingId = `bk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      await setDoc(doc(db, 'bookings', bookingId), {
        bookingId,
        requesterId: requester.userId,
        requesterName: requester.displayName.slice(0, 60),
        hostUserId: host.userId,
        hostName: host.displayName.slice(0, 60),
        hostPhoto: host.photoUrl.slice(0, 1000),
        hostPet: host.petLabel.slice(0, 80),
        location: location.trim().slice(0, 120),
        scheduledDate,
        scheduledTime: scheduledTime.trim().slice(0, 20),
        bookingType,
        feeCents,
        ...(notes.trim() ? { notes: notes.trim().slice(0, 400) } : {}),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSubmitting(false);
      setNotes('');
      onBooked?.(
        `Booking request sent to ${host.displayName} for ${scheduledDate} at ${scheduledTime.trim()}.`
      );
      onClose();
    } catch (err) {
      setSubmitting(false);
      setError('Could not send booking request. Please try again.');
      handleFirestoreError(err, OperationType.CREATE, `bookings/${bookingId}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-[#E4E6EB] rounded-2xl max-w-md w-full p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
              <SafeImage
                src={host.photoUrl}
                alt={host.displayName}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-xl font-bold text-[#050505] truncate">
                Book {host.displayName}
              </h3>
              <p className="text-xs text-[#65676B] truncate">{host.petLabel}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close booking dialog"
            className="p-2 rounded-full text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#F0F2F5] rounded-lg">
            {(
              [
                ['playdate', 'Playdate'],
                ['coffee_walk', 'Coffee walk'],
                ['hosted_meetup', 'Hosted'],
              ] as [BookingType, string][]
            ).map(([val, label]) => (
              <button
                type="button"
                key={val}
                onClick={() => setBookingType(val)}
                className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  bookingType === val
                    ? 'bg-white text-[#1877F2] shadow-xs'
                    : 'text-[#65676B] hover:text-[#050505]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold text-[#65676B] mb-1">
              <MapPin className="w-3.5 h-3.5 text-[#1877F2]" />
              Location
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              list="gusii-spots"
              className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg text-[#050505] focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2]"
            />
            <datalist id="gusii-spots">
              {SUGGESTED_PLAYDATE_SPOTS.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-[#65676B] mb-1">
                <Calendar className="w-3.5 h-3.5 text-[#1877F2]" />
                Date
              </label>
              <input
                type="date"
                required
                value={scheduledDate}
                onChange={(e) => setScheduledDate(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg text-[#050505] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
              />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-[#65676B] mb-1">
                <Clock className="w-3.5 h-3.5 text-[#1877F2]" />
                Time
              </label>
              <input
                type="text"
                required
                maxLength={20}
                value={scheduledTime}
                onChange={(e) => setScheduledTime(e.target.value)}
                placeholder="11:00 AM"
                className="w-full px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg text-[#050505] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#65676B] mb-1">
              Booking contribution
            </label>
            <select
              value={feeCents}
              onChange={(e) => setFeeCents(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg text-[#050505] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
            >
              {FEE_OPTIONS.map((opt) => (
                <option key={opt.cents} value={opt.cents}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#65676B] mb-1">
              Note (optional)
            </label>
            <textarea
              rows={2}
              maxLength={400}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Say hello and mention your pet or preferred spot..."
              className="w-full px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg text-[#050505] resize-none focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
            />
          </div>

          <div className="flex items-start gap-2 p-3 rounded-lg bg-[#E7F3FF] border border-[#1877F2]/20 text-[11px] text-[#050505]">
            <ShieldCheck className="w-4 h-4 text-[#1877F2] shrink-0 mt-0.5" />
            <span>
              Meet first bookings in public venues. Booking requests are logged under Gusii Meet safety & admin oversight.
            </span>
          </div>

          {error && (
            <p className="text-xs text-[#E41E3F] bg-[#E41E3F]/8 px-3 py-2 rounded-lg">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-1">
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
              className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#1877F2] text-white hover:bg-[#166FE5] disabled:opacity-50 cursor-pointer tabular-nums"
            >
              {submitting
                ? 'Sending...'
                : feeCents > 0
                  ? `Book Me · ${formatMoney(feeCents)}`
                  : 'Send Book Me request'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
