import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  Calendar,
  MapPin,
  Clock,
  Flag,
  ArrowLeft,
  Check,
  X,
  MessageCircle,
  ShieldCheck,
  Lock,
  Phone,
  PhoneOff,
  Smartphone,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { Booking, ChatUnlock, Match, Message, Playdate, Profile } from '../types';
import {
  CHAT_UNLOCK_KES,
  formatMoney,
  formatRemainingTime,
  isUnlockActive,
  SUGGESTED_PLAYDATE_SPOTS,
} from '../constants';
import { SafeImage } from './SafeImage';
import { ReportModal } from './ReportModal';
import { ChatUnlockModal } from './ChatUnlockModal';
import { getPresenceInfo } from '../lib/presence';

interface MatchesChatViewProps {
  currentUserProfile: Profile;
  isAdmin?: boolean;
  initialMatchId?: string | null;
}

export const MatchesChatView: React.FC<MatchesChatViewProps> = ({
  currentUserProfile,
  isAdmin = false,
  initialMatchId,
}) => {
  const [matchesA, setMatchesA] = useState<Match[]>([]);
  const [matchesB, setMatchesB] = useState<Match[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(initialMatchId || null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [playdates, setPlaydates] = useState<Playdate[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [subView, setSubView] = useState<'chats' | 'bookings'>('chats');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [myUnlocks, setMyUnlocks] = useState<Record<string, ChatUnlock>>({});
  const [partnerPhone, setPartnerPhone] = useState<string>('');
  const [partnerPresence, setPartnerPresence] = useState<Record<string, Profile['lastActiveAt']>>({});
  const [supportIds, setSupportIds] = useState<Record<string, boolean>>({});
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);

  const [showPlaydateForm, setShowPlaydateForm] = useState(false);
  const [pdLocation, setPdLocation] = useState(SUGGESTED_PLAYDATE_SPOTS[0]);
  const [pdDate, setPdDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 2);
    return d.toISOString().slice(0, 10);
  });
  const [pdTime, setPdTime] = useState('10:00 AM');
  const [pdNotes, setPdNotes] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const [toast, setToast] = useState('');

  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialMatchId) {
      setSelectedMatchId(initialMatchId);
    }
  }, [initialMatchId]);

  useEffect(() => {
    const uid = currentUserProfile.userId;
    const qA = query(collection(db, 'matches'), where('userAId', '==', uid), limit(50));
    const qB = query(collection(db, 'matches'), where('userBId', '==', uid), limit(50));

    const unsubA = onSnapshot(
      qA,
      (snap) => {
        setMatchesA(snap.docs.map((d) => d.data() as Match));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'matches')
    );

    const unsubB = onSnapshot(
      qB,
      (snap) => {
        setMatchesB(snap.docs.map((d) => d.data() as Match));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'matches')
    );

    return () => {
      unsubA();
      unsubB();
    };
  }, [currentUserProfile.userId]);

  const matches = React.useMemo(() => {
    const map = new Map<string, Match>();
    [...matchesA, ...matchesB].forEach((m) => {
      if (m.status === 'active') {
        map.set(m.matchId, m);
      }
    });
    return Array.from(map.values()).sort((a, b) => {
      const tA = a.lastMessageAt?.toMillis?.() || 0;
      const tB = b.lastMessageAt?.toMillis?.() || 0;
      return tB - tA;
    });
  }, [matchesA, matchesB]);

  const selectedMatch = matches.find((m) => m.matchId === selectedMatchId) || null;

  useEffect(() => {
    if (!selectedMatchId && matches.length > 0 && window.innerWidth >= 1024) {
      setSelectedMatchId(matches[0].matchId);
    }
  }, [matches, selectedMatchId]);

  // Load real lastActiveAt timestamps for chat partners
  useEffect(() => {
    if (matches.length === 0) return;
    let active = true;
    const partnerIds = Array.from(
      new Set(
        matches.map((m) =>
          m.userAId === currentUserProfile.userId ? m.userBId : m.userAId
        )
      )
    );
    Promise.all(
      partnerIds.map(async (pid) => {
        try {
          const snap = await getDoc(doc(db, 'profiles', pid));
          if (snap.exists()) {
            const pdata = snap.data() as Profile;
            return [pid, pdata.lastActiveAt, Boolean(pdata.isSupport)] as const;
          }
        } catch {
          // ignore transient fetch errors
        }
        return [pid, undefined, false] as const;
      })
    ).then((entries) => {
      if (!active) return;
      const next: Record<string, Profile['lastActiveAt']> = {};
      const nextSup: Record<string, boolean> = {};
      entries.forEach(([pid, ts, isSup]) => {
        next[pid] = ts;
        if (isSup) nextSup[pid] = true;
      });
      setPartnerPresence(next);
      setSupportIds(nextSup);
    });
    return () => {
      active = false;
    };
  }, [matches.length, currentUserProfile.userId]);

  // Listen to messages in the active match
  useEffect(() => {
    if (!selectedMatchId) {
      setMessages([]);
      return;
    }
    const msgPath = `matches/${selectedMatchId}/messages`;
    const q = query(collection(db, msgPath), orderBy('createdAt', 'asc'), limit(50));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: Message[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Message, 'id'>),
        }));
        setMessages(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, msgPath)
    );
    return unsub;
  }, [selectedMatchId]);

  // Listen to playdates for current user
  useEffect(() => {
    const uid = currentUserProfile.userId;
    const mapA = new Map<string, Playdate>();
    const mapB = new Map<string, Playdate>();
    const sync = () => {
      const merged = new Map<string, Playdate>([...mapA, ...mapB]);
      setPlaydates(Array.from(merged.values()));
    };

    const unsub1 = onSnapshot(
      query(collection(db, 'playdates'), where('proposerId', '==', uid), limit(30)),
      (snap) => {
        mapA.clear();
        snap.docs.forEach((d) => {
          const p = d.data() as Playdate;
          mapA.set(p.playdateId, p);
        });
        sync();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'playdates')
    );

    const unsub2 = onSnapshot(
      query(collection(db, 'playdates'), where('participantId', '==', uid), limit(30)),
      (snap) => {
        mapB.clear();
        snap.docs.forEach((d) => {
          const p = d.data() as Playdate;
          mapB.set(p.playdateId, p);
        });
        sync();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'playdates')
    );

    return () => {
      unsub1();
      unsub2();
    };
  }, [currentUserProfile.userId]);

  // Listen to direct "Book Me" requests
  useEffect(() => {
    const uid = currentUserProfile.userId;
    const mapReq = new Map<string, Booking>();
    const mapHost = new Map<string, Booking>();
    const sync = () => {
      const merged = new Map<string, Booking>([...mapReq, ...mapHost]);
      const list = Array.from(merged.values());
      list.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setBookings(list);
    };

    const unsubReq = onSnapshot(
      query(collection(db, 'bookings'), where('requesterId', '==', uid), limit(30)),
      (snap) => {
        mapReq.clear();
        snap.docs.forEach((d) => {
          const b = d.data() as Booking;
          mapReq.set(b.bookingId, b);
        });
        sync();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'bookings')
    );

    const unsubHost = onSnapshot(
      query(collection(db, 'bookings'), where('hostUserId', '==', uid), limit(30)),
      (snap) => {
        mapHost.clear();
        snap.docs.forEach((d) => {
          const b = d.data() as Booking;
          mapHost.set(b.bookingId, b);
        });
        sync();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'bookings')
    );

    return () => {
      unsubReq();
      unsubHost();
    };
  }, [currentUserProfile.userId]);

  const handleBookingStatus = async (
    bk: Booking,
    status: 'accepted' | 'declined' | 'cancelled' | 'completed'
  ) => {
    try {
      await updateDoc(doc(db, 'bookings', bk.bookingId), {
        status,
        updatedAt: serverTimestamp(),
      });
      setToast(`Booking marked as ${status}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `bookings/${bk.bookingId}`);
    }
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // Listen to active chat passes where this user is either participant.
  useEffect(() => {
    const uid = currentUserProfile.userId;
    let buyerUnlocks: ChatUnlock[] = [];
    let targetUnlocks: ChatUnlock[] = [];

    const publishUnlocks = () => {
      const next: Record<string, ChatUnlock> = {};

      [...buyerUnlocks, ...targetUnlocks].forEach((data) => {
        const otherUserId = data.buyerId === uid ? data.targetUserId : data.buyerId;
        next[otherUserId] = data;
      });

      setMyUnlocks(next);
    };

    const buyerQuery = query(
      collection(db, 'chatUnlocks'),
      where('buyerId', '==', uid),
      limit(50)
    );

    const targetQuery = query(
      collection(db, 'chatUnlocks'),
      where('targetUserId', '==', uid),
      limit(50)
    );

    const unsubBuyer = onSnapshot(
      buyerQuery,
      (snap) => {
        buyerUnlocks = snap.docs.map((d) => d.data() as ChatUnlock);
        publishUnlocks();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'chatUnlocks')
    );

    const unsubTarget = onSnapshot(
      targetQuery,
      (snap) => {
        targetUnlocks = snap.docs.map((d) => d.data() as ChatUnlock);
        publishUnlocks();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'chatUnlocks')
    );

    return () => {
      unsubBuyer();
      unsubTarget();
    };
  }, [currentUserProfile.userId]);

  const getPartner = (m: Match) => {
    const isA = m.userAId === currentUserProfile.userId;
    return {
      id: isA ? m.userBId : m.userAId,
      name: isA ? m.userBName : m.userAName,
      photo: isA ? m.userBPhoto : m.userAPhoto,
      pet: isA ? m.userBPet : m.userAPet,
    };
  };

  const canChatWithPartner = (partnerId: string): boolean => {
    if (isAdmin || currentUserProfile.isSupport || supportIds[partnerId]) return true;
    return isUnlockActive(myUnlocks[partnerId]);
  };

  // Load paywalled contact card phone ONLY when the viewer holds an active 24h pass (or is admin)
  const selectedPartnerId = selectedMatch
    ? selectedMatch.userAId === currentUserProfile.userId
      ? selectedMatch.userBId
      : selectedMatch.userAId
    : null;
  const selectedUnlocked = selectedPartnerId
    ? isAdmin || Boolean(currentUserProfile.isSupport) || Boolean(supportIds[selectedPartnerId]) || isUnlockActive(myUnlocks[selectedPartnerId])
    : false;

  useEffect(() => {
    if (!selectedPartnerId || !selectedUnlocked) {
      setPartnerPhone('');
      return;
    }
    let cancelled = false;
    getDoc(doc(db, 'contactCards', selectedPartnerId))
      .then((snap) => {
        if (!cancelled) {
          setPartnerPhone(snap.exists() ? String(snap.data().phone || '') : '');
        }
      })
      .catch(() => {
        if (!cancelled) setPartnerPhone('');
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPartnerId, selectedUnlocked]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMatch || !draft.trim() || sending) return;
    const partner = getPartner(selectedMatch);
    if (!canChatWithPartner(partner.id)) {
      setUnlockModalOpen(true);
      return;
    }
    const text = draft.trim().slice(0, 1000);
    setSending(true);
    setDraft('');

    const messageId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'matches', selectedMatch.matchId, 'messages', messageId), {
        matchId: selectedMatch.matchId,
        senderId: currentUserProfile.userId,
        senderName: currentUserProfile.displayName.slice(0, 60),
        text,
        messageType: 'text',
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'matches', selectedMatch.matchId), {
        lastMessage: text.slice(0, 300),
        lastMessageAt: serverTimestamp(),
      });
      await batch.commit();
      setSending(false);
    } catch (err) {
      setSending(false);
      setDraft(text);
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `matches/${selectedMatch.matchId}/messages/${messageId}`
      );
    }
  };

  const handleProposePlaydate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMatch) return;
    const partner = getPartner(selectedMatch);
    if (!canChatWithPartner(partner.id)) {
      setUnlockModalOpen(true);
      return;
    }
    const playdateId = `pd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const messageId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const summaryText = `Playdate proposal: ${pdLocation.trim()} on ${pdDate} at ${pdTime.trim()}`;

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'playdates', playdateId), {
        playdateId,
        matchId: selectedMatch.matchId,
        proposerId: currentUserProfile.userId,
        participantId: partner.id,
        location: pdLocation.trim().slice(0, 120),
        scheduledDate: pdDate,
        scheduledTime: pdTime.trim().slice(0, 20),
        ...(pdNotes.trim() ? { notes: pdNotes.trim().slice(0, 400) } : {}),
        status: 'proposed',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'matches', selectedMatch.matchId, 'messages', messageId), {
        matchId: selectedMatch.matchId,
        senderId: currentUserProfile.userId,
        senderName: currentUserProfile.displayName.slice(0, 60),
        text: summaryText.slice(0, 1000),
        messageType: 'playdate_invite',
        playdateId,
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'matches', selectedMatch.matchId), {
        lastMessage: summaryText.slice(0, 300),
        lastMessageAt: serverTimestamp(),
      });
      await batch.commit();
      setShowPlaydateForm(false);
      setPdNotes('');
      setToast('Playdate proposal sent in chat.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `playdates/${playdateId}`);
    }
  };

  const handlePlaydateStatus = async (pd: Playdate, status: 'accepted' | 'declined' | 'cancelled' | 'completed') => {
    try {
      await updateDoc(doc(db, 'playdates', pd.playdateId), {
        status,
        updatedAt: serverTimestamp(),
      });
      setToast(`Playdate marked as ${status}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `playdates/${pd.playdateId}`);
    }
  };

  const handleUnmatch = async () => {
    if (!selectedMatch) return;
    try {
      await updateDoc(doc(db, 'matches', selectedMatch.matchId), {
        status: 'unmatched',
        lastMessageAt: serverTimestamp(),
      });
      setSelectedMatchId(null);
      setToast('Match removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `matches/${selectedMatch.matchId}`);
    }
  };

  const activePlaydates = selectedMatch
    ? playdates.filter((p) => p.matchId === selectedMatch.matchId)
    : [];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
        <div className="flex items-center gap-1 p-1 bg-white border border-[#E4E6EB] rounded-xl">
          <button
            onClick={() => setSubView('chats')}
            className={`px-4 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
              subView === 'chats' ? 'bg-[#E7F3FF] text-[#1877F2]' : 'text-[#65676B] hover:bg-[#F0F2F5]'
            }`}
          >
            Chats ({matches.length})
          </button>
          <button
            onClick={() => setSubView('bookings')}
            className={`px-4 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
              subView === 'bookings' ? 'bg-[#E7F3FF] text-[#1877F2]' : 'text-[#65676B] hover:bg-[#F0F2F5]'
            }`}
          >
            Book Me Requests ({bookings.length})
          </button>
        </div>
      </div>

      {toast && (
        <div className="mb-4 text-xs font-medium text-[#1877F2] bg-[#E7F3FF] border border-[#1877F2]/20 px-4 py-2.5 rounded-xl flex items-center justify-between">
          <span>{toast}</span>
          <button onClick={() => setToast('')} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {subView === 'bookings' ? (
        <div className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden shadow-xs">
          <div className="px-6 py-4 border-b border-[#E4E6EB]">
            <h2 className="font-display text-xl font-bold text-[#050505]">
              Book Me requests
            </h2>
            <p className="text-xs text-[#65676B]">
              Track direct meetup bookings sent from Swipe or the Photo Feed.
            </p>
          </div>
          {bookings.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#65676B]">
              No booking requests yet. Tap Book Me on any profile or photo post to send one.
            </div>
          ) : (
            <div className="divide-y divide-[#E4E6EB]">
              {bookings.map((bk) => {
                const isHost = bk.hostUserId === currentUserProfile.userId;
                return (
                  <div
                    key={bk.bookingId}
                    className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#F0F2F5]/40"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-12 h-12 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                        <SafeImage src={bk.hostPhoto} alt={bk.hostName} className="w-full h-full object-cover" />
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-bold text-[#050505]">
                          {isHost ? `${bk.requesterName} booked you` : `You booked ${bk.hostName}`}
                          <span className="font-normal text-xs text-[#65676B]">
                            {' · '}
                            {bk.bookingType.replace(/_/g, ' ')}
                            {bk.feeCents > 0 ? ` · ${formatMoney(bk.feeCents)}` : ' · Free'}
                          </span>
                        </p>
                        <p className="text-xs text-[#65676B] truncate tabular-nums">
                          {bk.location} · {bk.scheduledDate} at {bk.scheduledTime}
                        </p>
                        {bk.notes && (
                          <p className="text-xs text-[#65676B] truncate">Note: {bk.notes}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-xs font-semibold capitalize mr-1 ${
                          bk.status === 'accepted' || bk.status === 'completed'
                            ? 'text-[#1877F2]'
                            : bk.status === 'declined' || bk.status === 'cancelled'
                              ? 'text-[#E41E3F]'
                              : 'text-[#B45309]'
                        }`}
                      >
                        {bk.status}
                      </span>
                      {bk.status === 'pending' && isHost && (
                        <>
                          <button
                            onClick={() => handleBookingStatus(bk, 'accepted')}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#1877F2] text-white hover:bg-[#166FE5] cursor-pointer"
                          >
                            Accept
                          </button>
                          <button
                            onClick={() => handleBookingStatus(bk, 'declined')}
                            className="px-3 py-1.5 text-xs font-semibold border border-[#E4E6EB] rounded-lg text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
                          >
                            Decline
                          </button>
                        </>
                      )}
                      {bk.status === 'accepted' && (
                        <button
                          onClick={() => handleBookingStatus(bk, 'completed')}
                          className="px-3 py-1.5 text-xs font-semibold border border-[#1877F2] rounded-lg text-[#1877F2] hover:bg-[#E7F3FF] cursor-pointer"
                        >
                          Complete
                        </button>
                      )}
                      {(bk.status === 'pending' || bk.status === 'accepted') && (
                        <button
                          onClick={() => handleBookingStatus(bk, 'cancelled')}
                          className="px-2 py-1 text-xs text-[#65676B] hover:text-[#E41E3F] cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
      <div className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[580px] shadow-xs">
        {/* Left: Match List */}
        <aside
          className={`lg:col-span-4 border-r border-[#E4E6EB] flex flex-col ${
            selectedMatch ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="px-5 py-4 border-b border-[#E4E6EB]">
            <h2 className="font-display text-xl font-bold text-[#050505]">
              Chats & Playdates
            </h2>
            <p className="text-xs text-[#65676B] tabular-nums">
              {matches.length} active {matches.length === 1 ? 'conversation' : 'conversations'}
            </p>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#E4E6EB]">
            {matches.length === 0 ? (
              <div className="p-8 text-center">
                <MessageCircle className="w-8 h-8 text-[#BCC0C4] mx-auto mb-3" />
                <p className="text-sm font-semibold text-[#050505] mb-1">No matches yet</p>
                <p className="text-xs text-[#65676B]">
                  Swipe right on Swipe to match with fellow pet lovers and plan a park meetup.
                </p>
              </div>
            ) : (
              matches.map((m) => {
                const partner = getPartner(m);
                const active = m.matchId === selectedMatchId;
                const presence = getPresenceInfo(partnerPresence[partner.id]);
                return (
                  <button
                    key={m.matchId}
                    onClick={() => setSelectedMatchId(m.matchId)}
                    className={`w-full px-5 py-3.5 flex items-center gap-3.5 text-left transition-colors cursor-pointer ${
                      active ? 'bg-[#E7F3FF]' : 'hover:bg-[#F0F2F5]'
                    }`}
                  >
                    <div className="relative w-12 h-12 shrink-0">
                      <div className="w-12 h-12 rounded-full overflow-hidden border border-[#E4E6EB]">
                        <SafeImage
                          src={partner.photo}
                          alt={partner.name}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      {presence.online && (
                        <span
                          className="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full bg-[#22C55E] ring-2 ring-white"
                          title="Online now"
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-bold text-[#050505] truncate flex items-center gap-1.5">
                          <span className="truncate">{partner.name}</span>
                          {supportIds[partner.id] && (
                            <span className="text-[10px] font-bold text-[#1877F2] shrink-0">Support</span>
                          )}
                        </p>
                        {!isAdmin && !supportIds[partner.id] && !currentUserProfile.isSupport && (
                          isUnlockActive(myUnlocks[partner.id]) ? (
                            <span className="text-[10px] font-bold text-[#15803D] bg-[#DCFCE7] px-1.5 py-0.5 rounded shrink-0">
                              Open
                            </span>
                          ) : (
                            <span className="text-[10px] font-semibold text-[#65676B] bg-[#F0F2F5] px-1.5 py-0.5 rounded shrink-0">
                              100 bob
                            </span>
                          )
                        )}
                      </div>
                      <p className="text-[11px] font-medium text-[#1877F2] truncate">{partner.pet}</p>
                      <p className="text-xs text-[#65676B] truncate mt-0.5">{m.lastMessage}</p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right: Active Chat & Playdate Coordinator */}
        <section
          className={`lg:col-span-8 flex flex-col ${
            selectedMatch ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {!selectedMatch ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center">
              <Calendar className="w-8 h-8 text-[#BCC0C4] mb-3" />
              <p className="text-sm font-semibold text-[#050505]">Select a conversation</p>
              <p className="text-xs text-[#65676B] mt-1">
                Coordinate a dog-park walk or patio coffee playdate in real time.
              </p>
            </div>
          ) : (
            (() => {
              const partner = getPartner(selectedMatch);
              const presence = getPresenceInfo(partnerPresence[partner.id]);
              return (
                <>
                  {/* Chat Header */}
                  <div className="px-4 sm:px-6 py-3.5 border-b border-[#E4E6EB] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        onClick={() => setSelectedMatchId(null)}
                        className="lg:hidden p-2 -ml-2 text-[#65676B] hover:text-[#050505] cursor-pointer"
                        aria-label="Back to matches"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                      <div className="relative w-10 h-10 shrink-0">
                        <div className="w-10 h-10 rounded-full overflow-hidden border border-[#E4E6EB]">
                          <SafeImage
                            src={partner.photo}
                            alt={partner.name}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        {presence.online && (
                          <span
                            className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#22C55E] ring-2 ring-white"
                            title="Online now"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#050505] truncate">
                          {partner.name}
                        </p>
                        <p className="text-xs text-[#65676B] truncate flex items-center gap-1.5">
                          <span className="truncate">{partner.pet}</span>
                          {presence.label && (
                            <span className={presence.online ? 'text-[#15803D] font-semibold shrink-0' : 'shrink-0'}>
                              · {presence.label}
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => {
                          if (!canChatWithPartner(partner.id)) {
                            setUnlockModalOpen(true);
                          } else {
                            setShowPlaydateForm((v) => !v);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#1877F2] text-white hover:bg-[#166FE5] whitespace-nowrap cursor-pointer"
                      >
                        <Calendar className="w-3.5 h-3.5" />
                        Plan playdate
                      </button>
                      <button
                        onClick={() => setReportOpen(true)}
                        title="Report safety issue"
                        aria-label="Report safety issue"
                        className="p-2 rounded-full text-[#65676B] hover:text-[#E41E3F] hover:bg-[#E41E3F]/8 cursor-pointer"
                      >
                        <Flag className="w-4 h-4" />
                      </button>
                      <button
                        onClick={handleUnmatch}
                        title="Unmatch"
                        className="hidden sm:inline-block px-2.5 py-1.5 text-xs font-medium text-[#65676B] hover:text-[#050505] cursor-pointer"
                      >
                        Unmatch
                      </button>
                    </div>
                  </div>

                  {/* Safety & 24h Chat Pass strip */}
                  <div className="px-6 py-2 bg-[#E7F3FF]/60 border-b border-[#E4E6EB] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#050505]">
                    <span className="inline-flex items-center gap-2">
                      <ShieldCheck className="w-3.5 h-3.5 text-[#1877F2] shrink-0" />
                      Meet first playdates in well-lit public parks or dog-friendly patios.
                    </span>
                    {isAdmin ? (
                      <span className="inline-flex items-center gap-2 font-bold text-[#1877F2]">
                        Admin access
                        {partnerPhone && (
                          <a href={`tel:${partnerPhone.replace(/\s/g, '')}`} className="inline-flex items-center gap-1 text-[#15803D] hover:underline">
                            <Phone className="w-3.5 h-3.5" />
                            {partnerPhone}
                          </a>
                        )}
                      </span>
                    ) : isUnlockActive(myUnlocks[partner.id]) ? (
                      <span className="inline-flex flex-wrap items-center gap-2 font-bold text-[#15803D] tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          24h pass active · {formatRemainingTime(myUnlocks[partner.id]?.expiresAt)}
                        </span>
                        {partnerPhone && (
                          <a href={`tel:${partnerPhone.replace(/\s/g, '')}`} className="inline-flex items-center gap-1 bg-[#DCFCE7] px-2 py-0.5 rounded hover:underline">
                            <Phone className="w-3 h-3" />
                            {partnerPhone}
                          </a>
                        )}
                      </span>
                    ) : (
                      <span className="font-bold text-[#B45309] inline-flex items-center gap-1">
                        <PhoneOff className="w-3.5 h-3.5" />
                        Phone & chat locked · KSh {CHAT_UNLOCK_KES} / 24h
                      </span>
                    )}
                  </div>

                  {/* Playdate Proposal Form */}
                  {showPlaydateForm && (
                    <form
                      onSubmit={handleProposePlaydate}
                      className="p-5 bg-[#F0F2F5] border-b border-[#E4E6EB] space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-bold text-[#050505]">
                          Propose a playdate
                        </h4>
                        <button
                          type="button"
                          onClick={() => setShowPlaydateForm(false)}
                          className="text-xs font-semibold text-[#65676B] hover:text-[#050505] cursor-pointer"
                        >
                          Close
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="sm:col-span-3">
                          <label className="block text-xs font-semibold text-[#65676B] mb-1">Location</label>
                          <input
                            type="text"
                            value={pdLocation}
                            onChange={(e) => setPdLocation(e.target.value)}
                            list="park-spots"
                            maxLength={120}
                            required
                            className="w-full px-3 py-2 text-sm bg-white border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
                          />
                          <datalist id="park-spots">
                            {SUGGESTED_PLAYDATE_SPOTS.map((s) => (
                              <option key={s} value={s} />
                            ))}
                          </datalist>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#65676B] mb-1">Date</label>
                          <input
                            type="date"
                            value={pdDate}
                            onChange={(e) => setPdDate(e.target.value)}
                            required
                            className="w-full px-3 py-2 text-sm bg-white border border-[#E4E6EB] rounded-lg tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#65676B] mb-1">Time</label>
                          <input
                            type="text"
                            value={pdTime}
                            onChange={(e) => setPdTime(e.target.value)}
                            maxLength={20}
                            required
                            placeholder="10:00 AM"
                            className="w-full px-3 py-2 text-sm bg-white border border-[#E4E6EB] rounded-lg tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#65676B] mb-1">Note (optional)</label>
                          <input
                            type="text"
                            value={pdNotes}
                            onChange={(e) => setPdNotes(e.target.value)}
                            maxLength={400}
                            placeholder="Bringing extra treats"
                            className="w-full px-3 py-2 text-sm bg-white border border-[#E4E6EB] rounded-lg"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#1877F2] text-white hover:bg-[#166FE5] cursor-pointer"
                        >
                          Send proposal
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Active Playdates Strip */}
                  {activePlaydates.length > 0 && (
                    <div className="px-5 py-3 bg-[#F0F2F5] border-b border-[#E4E6EB] space-y-2">
                      {activePlaydates.map((pd) => {
                        const isRecipient = pd.participantId === currentUserProfile.userId;
                        return (
                          <div
                            key={pd.playdateId}
                            className="flex flex-wrap items-center justify-between gap-3 text-xs bg-white border border-[#E4E6EB] rounded-lg px-3.5 py-2.5"
                          >
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#050505]">
                              <span className="inline-flex items-center gap-1 font-semibold">
                                <MapPin className="w-3.5 h-3.5 text-[#1877F2]" />
                                {pd.location}
                              </span>
                              <span className="inline-flex items-center gap-1 text-[#65676B] tabular-nums">
                                <Clock className="w-3.5 h-3.5" />
                                {pd.scheduledDate} · {pd.scheduledTime}
                              </span>
                              <span className="capitalize text-[#1877F2] font-semibold">
                                Status: {pd.status}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              {pd.status === 'proposed' && isRecipient && (
                                <>
                                  <button
                                    onClick={() => handlePlaydateStatus(pd, 'accepted')}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1877F2] text-white font-semibold cursor-pointer"
                                  >
                                    <Check className="w-3 h-3" /> Accept
                                  </button>
                                  <button
                                    onClick={() => handlePlaydateStatus(pd, 'declined')}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E4E6EB] text-[#65676B] cursor-pointer"
                                  >
                                    Decline
                                  </button>
                                </>
                              )}
                              {pd.status === 'accepted' && (
                                <button
                                  onClick={() => handlePlaydateStatus(pd, 'completed')}
                                  className="px-2.5 py-1 rounded-md border border-[#1877F2] text-[#1877F2] font-semibold cursor-pointer"
                                >
                                  Mark completed
                                </button>
                              )}
                              {(pd.status === 'proposed' || pd.status === 'accepted') && (
                                <button
                                  onClick={() => handlePlaydateStatus(pd, 'cancelled')}
                                  className="px-2 py-1 text-[#65676B] hover:text-[#E41E3F] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Messages Feed */}
                  <div className="flex-1 overflow-y-auto px-5 py-5 space-y-3 bg-white max-h-[380px] sm:max-h-[420px]">
                    {messages.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center py-10">
                        <p className="text-sm font-semibold text-[#050505] mb-1">
                          Say hello to {partner.name}
                        </p>
                        <p className="text-xs text-[#65676B] max-w-xs">
                          Ask about {partner.pet.split(' · ')[0]}’s favorite park or send a playdate time and location above.
                        </p>
                      </div>
                    ) : (
                      messages.map((msg) => {
                        const mine = msg.senderId === currentUserProfile.userId;
                        return (
                          <div
                            key={msg.id}
                            className={`flex ${mine ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`max-w-[78%] px-4 py-2.5 rounded-2xl text-sm leading-relaxed ${
                                msg.messageType === 'playdate_invite'
                                  ? 'bg-[#E7F3FF] border border-[#1877F2]/25 text-[#050505]'
                                  : mine
                                    ? 'bg-[#1877F2] text-white'
                                    : 'bg-[#F0F2F5] text-[#050505]'
                              }`}
                            >
                              {msg.messageType === 'playdate_invite' && (
                                <p className="text-[11px] font-bold text-[#1877F2] mb-1">
                                  Playdate invitation
                                </p>
                              )}
                              <p className="break-words">{msg.text}</p>
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={bottomRef} />
                  </div>

                  {/* Message Composer OR KSh 100 / 24h Unlock Gate */}
                  {canChatWithPartner(partner.id) ? (
                    <form
                      onSubmit={handleSendMessage}
                      className="p-4 border-t border-[#E4E6EB] flex items-center gap-3 bg-white"
                    >
                      <input
                        type="text"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        maxLength={1000}
                        placeholder={`Message ${partner.name} about a playdate...`}
                        className="flex-1 px-4 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-full text-[#050505] focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2]"
                      />
                      <button
                        type="submit"
                        disabled={!draft.trim() || sending}
                        aria-label="Send message"
                        className="h-10 w-10 rounded-full bg-[#1877F2] text-white flex items-center justify-center hover:bg-[#166FE5] disabled:opacity-40 transition-colors shrink-0 cursor-pointer"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    </form>
                  ) : (
                    <div className="p-4 border-t border-[#E4E6EB] bg-[#F0F2F5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <span className="w-9 h-9 rounded-full bg-[#DCFCE7] text-[#15803D] flex items-center justify-center shrink-0">
                          <Lock className="w-4 h-4" />
                        </span>
                        <div>
                          <p className="text-xs font-bold text-[#050505]">
                            Unlock chat with {partner.name} · KSh {CHAT_UNLOCK_KES} (100 bob)
                          </p>
                          <p className="text-[11px] text-[#65676B]">
                            Valid for 24 hours on this profile only. Viewing feeds & profiles stays free.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setUnlockModalOpen(true)}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        Pay 100 bob (M-Pesa)
                      </button>
                    </div>
                  )}

                  <ChatUnlockModal
                    isOpen={unlockModalOpen}
                    onClose={() => setUnlockModalOpen(false)}
                    buyer={currentUserProfile}
                    target={{
                      userId: partner.id,
                      displayName: partner.name,
                      photoUrl: partner.photo,
                      petLabel: partner.pet,
                    }}
                    onUnlocked={(unlock) => {
                      setMyUnlocks((prev) => ({ ...prev, [unlock.targetUserId]: unlock }));
                      setToast(`24-hour chat unlocked with ${partner.name}! Ref ${unlock.mpesaReceipt}`);
                    }}
                  />

                  <ReportModal
                    isOpen={reportOpen}
                    onClose={() => setReportOpen(false)}
                    reporterId={currentUserProfile.userId}
                    reporterName={currentUserProfile.displayName}
                    reportedUserId={partner.id}
                    reportedUserName={partner.name}
                    onSubmitted={() => setToast('Safety report submitted for admin review.')}
                  />
                </>
              );
            })()
          )}
        </section>
      </div>
      )}
    </div>
  );
};
