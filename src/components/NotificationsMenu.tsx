import React, { useEffect, useRef, useState } from 'react';
import { Bell, Calendar, Clock, Heart, MapPin, ShieldCheck } from 'lucide-react';
import { collection, getDocs, limit, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { AppView, Booking, ChatUnlock, Match, Profile, ServiceRequest } from '../types';
import { formatRemainingTime, isUnlockActive } from '../constants';

interface NotificationsMenuProps {
  currentUserProfile: Profile;
  onNavigate: (view: AppView) => void;
}

interface NotificationItem {
  id: string;
  icon: 'booking' | 'match' | 'pass' | 'verify' | 'nearby';
  title: string;
  detail: string;
  targetView: AppView;
}

export const NotificationsMenu: React.FC<NotificationsMenuProps> = ({
  currentUserProfile,
  onNavigate,
}) => {
  const [open, setOpen] = useState(false);
  const [baseItems, setBaseItems] = useState<NotificationItem[]>([]);
  const [nearbyItems, setNearbyItems] = useState<NotificationItem[]>([]);
  const [seenCount, setSeenCount] = useState(0);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    const loadNotifications = async () => {
      const uid = currentUserProfile.userId;
      try {
        const [hostBookingsSnap, matchesASnap, matchesBSnap, unlocksSnap] = await Promise.all([
          getDocs(query(collection(db, 'bookings'), where('hostUserId', '==', uid), limit(10))),
          getDocs(query(collection(db, 'matches'), where('userAId', '==', uid), limit(10))),
          getDocs(query(collection(db, 'matches'), where('userBId', '==', uid), limit(10))),
          getDocs(query(collection(db, 'chatUnlocks'), where('buyerId', '==', uid), limit(10))),
        ]);
        if (!active) return;

        const next: NotificationItem[] = [];

        hostBookingsSnap.docs.forEach((d) => {
          const bk = d.data() as Booking;
          if (bk.status === 'pending') {
            next.push({
              id: `bk_${bk.bookingId}`,
              icon: 'booking',
              title: `${bk.requesterName} sent a Book Me request`,
              detail: `${bk.location} · ${bk.scheduledDate} at ${bk.scheduledTime}`,
              targetView: 'matches',
            });
          }
        });

        unlocksSnap.docs.forEach((d) => {
          const u = d.data() as ChatUnlock;
          if (isUnlockActive(u)) {
            next.push({
              id: `pass_${u.unlockId}`,
              icon: 'pass',
              title: `24h chat pass active for ${u.targetName}`,
              detail: `${formatRemainingTime(u.expiresAt)} · Ref ${u.mpesaReceipt}`,
              targetView: 'matches',
            });
          }
        });

        const matchMap = new Map<string, Match>();
        [...matchesASnap.docs, ...matchesBSnap.docs].forEach((d) => {
          const m = d.data() as Match;
          if (m.status === 'active') matchMap.set(m.matchId, m);
        });
        Array.from(matchMap.values())
          .sort((a, b) => (b.lastMessageAt?.toMillis?.() || 0) - (a.lastMessageAt?.toMillis?.() || 0))
          .slice(0, 3)
          .forEach((m) => {
            const partnerName = m.userAId === uid ? m.userBName : m.userAName;
            next.push({
              id: `match_${m.matchId}`,
              icon: 'match',
              title: `Matched with ${partnerName}`,
              detail: m.lastMessage || 'Open chats to connect',
              targetView: 'matches',
            });
          });

        if (currentUserProfile.verificationStatus === 'approved') {
          next.push({
            id: 'verify_ok',
            icon: 'verify',
            title: 'Blue badge verified',
            detail: 'Your profile is approved by admin for safety.',
            targetView: 'profile',
          });
        } else if (currentUserProfile.verificationStatus === 'pending') {
          next.push({
            id: 'verify_wait',
            icon: 'verify',
            title: 'Verification pending review',
            detail: 'Admin is reviewing your identity and pet selfie.',
            targetView: 'profile',
          });
        }

        setBaseItems(next.slice(0, 6));
      } catch {
        // Keep header bell non-blocking
      }
    };
    loadNotifications();
    return () => {
      active = false;
    };
  }, [currentUserProfile.userId, currentUserProfile.verificationStatus]);

  // Live listener for Uber-style nearby service requests targeting this user
  useEffect(() => {
    const q = query(
      collection(db, 'serviceRequests'),
      where('status', '==', 'open'),
      limit(15)
    );
    return onSnapshot(
      q,
      (snap) => {
        const nowMs = Date.now();
        const alerts: NotificationItem[] = [];
        snap.docs.forEach((d) => {
          const req = d.data() as ServiceRequest;
          if (req.requesterId === currentUserProfile.userId) return;
          if (req.expiresAt && typeof req.expiresAt.toMillis === 'function' && req.expiresAt.toMillis() < nowMs) {
            return;
          }
          const matchesGender =
            req.targetGender === 'everyone' ||
            (req.targetGender === 'women' && currentUserProfile.gender === 'woman') ||
            (req.targetGender === 'men' && currentUserProfile.gender === 'man');
          if (!matchesGender) return;
          alerts.push({
            id: `req_${req.requestId}`,
            icon: 'nearby',
            title: `${req.requesterName} is requesting: ${req.serviceLabel}`,
            detail: `Near ${req.locationName} (${req.radiusKm} km) — Tap I'm Available`,
            targetView: 'nearby',
          });
        });
        setNearbyItems(alerts.slice(0, 5));
      },
      () => {}
    );
  }, [currentUserProfile.userId, currentUserProfile.gender]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const items = [...nearbyItems, ...baseItems].slice(0, 10);
  const unread = Math.max(0, items.length - seenCount);

  const renderIcon = (kind: NotificationItem['icon']) => {
    if (kind === 'nearby') return <MapPin className="w-4 h-4 text-[#15803D]" />;
    if (kind === 'booking') return <Calendar className="w-4 h-4 text-[#1877F2]" />;
    if (kind === 'pass') return <Clock className="w-4 h-4 text-[#15803D]" />;
    if (kind === 'match') return <Heart className="w-4 h-4 text-[#E41E3F]" />;
    return <ShieldCheck className="w-4 h-4 text-[#1877F2]" />;
  };

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setSeenCount(items.length);
        }}
        aria-label="Notifications"
        className="relative w-9 h-9 rounded-full bg-[#F0F2F5] hover:bg-[#E4E6EB] flex items-center justify-center text-[#050505] cursor-pointer transition-colors"
      >
        <Bell className="w-4 h-4" />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#E41E3F] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 bg-white border border-[#E4E6EB] rounded-2xl shadow-xl z-50 overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E4E6EB] flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#050505]">Notifications</h3>
            <span className="text-[11px] font-medium text-[#65676B]">{items.length} recent</span>
          </div>
          {items.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#65676B]">
              You are all caught up.
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto divide-y divide-[#E4E6EB]">
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onNavigate(item.targetView);
                  }}
                  className={`w-full px-4 py-3 flex items-start gap-3 text-left hover:bg-[#F0F2F5] cursor-pointer ${
                    item.icon === 'nearby' ? 'bg-[#DCFCE7]/30' : ''
                  }`}
                >
                  <span
                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                      item.icon === 'nearby' ? 'bg-[#DCFCE7]' : 'bg-[#E7F3FF]'
                    }`}
                  >
                    {renderIcon(item.icon)}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#050505] leading-snug">{item.title}</p>
                    <p className="text-[11px] text-[#65676B] truncate mt-0.5">{item.detail}</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
