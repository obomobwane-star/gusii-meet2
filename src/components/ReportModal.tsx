import React, { useState } from 'react';
import { X, ShieldAlert } from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { ReportCategory } from '../types';

interface ReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  reporterId: string;
  reporterName: string;
  reportedUserId: string;
  reportedUserName: string;
  onSubmitted?: () => void;
}

const CATEGORIES: { value: ReportCategory; label: string }[] = [
  { value: 'fake_profile', label: 'Fake profile or impersonation' },
  { value: 'inappropriate_photo', label: 'Inappropriate or non-pet primary photo' },
  { value: 'harassment', label: 'Harassment or disrespectful behavior' },
  { value: 'unsafe_playdate', label: 'Unsafe playdate conduct' },
  { value: 'payment_dispute', label: 'Payment or booking dispute' },
  { value: 'other', label: 'Other safety concern' },
];

export const ReportModal: React.FC<ReportModalProps> = ({
  isOpen,
  onClose,
  reporterId,
  reporterName,
  reportedUserId,
  reportedUserName,
  onSubmitted,
}) => {
  const [category, setCategory] = useState<ReportCategory>('fake_profile');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = details.trim();
    if (trimmed.length < 5) {
      setError('Please share at least a brief description (5+ characters).');
      return;
    }
    setSubmitting(true);
    setError('');
    const reportId = `rpt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      await setDoc(doc(db, 'reports', reportId), {
        reportId,
        reporterId,
        reporterName: reporterName.slice(0, 60),
        reportedUserId,
        reportedUserName: reportedUserName.slice(0, 60),
        category,
        details: trimmed.slice(0, 600),
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setDetails('');
      setSubmitting(false);
      onSubmitted?.();
      onClose();
    } catch (err) {
      setSubmitting(false);
      setError('Could not submit report. Please ensure your account is verified and signed in.');
      handleFirestoreError(err, OperationType.CREATE, `reports/${reportId}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-[#E4E6EB] rounded-2xl max-w-md w-full p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#E41E3F]/10 text-[#E41E3F] flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-xl font-bold text-[#050505]">
                Report {reportedUserName}
              </h3>
              <p className="text-xs text-[#65676B]">
                Reviewed confidentially by the Gusii Meet admin safety team.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close report dialog"
            className="p-2 rounded-full text-[#65676B] hover:text-[#050505] hover:bg-[#F0F2F5] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-semibold text-[#050505] mb-1.5">
              Reason
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ReportCategory)}
              className="w-full px-3 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg text-[#050505] focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2]"
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-semibold text-[#050505] mb-1.5">
              Details
            </label>
            <textarea
              rows={4}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              maxLength={600}
              placeholder="Describe what happened, including any playdate location or time details..."
              className="w-full px-3 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg text-[#050505] focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2] resize-none"
            />
            <div className="text-right text-xs text-[#65676B] mt-1 tabular-nums">
              {details.length}/600
            </div>
          </div>

          {error && (
            <p className="text-xs text-[#E41E3F] bg-[#E41E3F]/8 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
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
              className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#E41E3F] text-white hover:bg-[#C91A37] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Submit Report'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
