import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Heart,
  X,
  Star,
  RotateCcw,
  ShieldCheck,
  MapPin,
  Clock,
  PawPrint,
  Flag,
  Ban,
  Search,
  CheckCircle2,
  Database,
  Calendar,
  PhoneOff,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { Match, Profile, SwipeAction } from '../types';
import { buildMatchId, CHAT_UNLOCK_KES, SEED_SAMPLE_PROFILES } from '../constants';
import { SafeImage } from './SafeImage';
import { ReportModal } from './ReportModal';
import { BookMeModal } from './BookMeModal';
import { maskPhoneNumbers } from '../lib/phoneGuard';
import { getPresenceInfo } from '../lib/presence';

interface SwipeDeckViewProps {
  currentUserProfile: Profile;
  isAdmin: boolean;
  onGoToVerify: () => void;
  onOpenMatchChat: (match: Match) => void;
  onViewProfile?: (userId: string) => void;
}

type FilterTab = 'all' | 'woman' | 'man' | 'dog' | 'cat' | 'verified';

export const SwipeDeckView: React.FC<SwipeDeckViewProps> = ({
  currentUserProfile,
  isAdmin,
  onGoToVerify,
  onOpenMatchChat,
  onViewProfile,
}) => {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [swipedIds, setSwipedIds] = useState<Set<string>>(new Set());
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterTab>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [exitingDirection, setExitingDirection] = useState<SwipeAction | null>(null);
  const [lastPassedProfile, setLastPassedProfile] = useState<Profile | null>(null);
  const [matchBanner, setMatchBanner] = useState<Match | null>(null);
  const [reportTarget, setReportTarget] = useState<Profile | null>(null);
  const [bookTarget, setBookTarget] = useState<Profile | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState('');

  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);

  const loadDiscoveryData = async () => {
    setLoading(true);
    try {
      const [profilesSnap, swipesSnap, blocksSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'profiles'),
            where('accountStatus', '==', 'active'),
            limit(60)
          )
        ),
        getDocs(
          query(
            collection(db, 'swipes'),
            where('fromUserId', '==', currentUserProfile.userId),
            limit(100)
          )
        ),
        getDocs(
          query(
            collection(db, 'blocks'),
            where('blockerId', '==', currentUserProfile.userId),
            limit(50)
          )
        ),
      ]);

      const fetchedProfiles: Profile[] = [];
      profilesSnap.forEach((d) => {
        const data = d.data() as Profile;
        if (data.userId !== currentUserProfile.userId) {
          fetchedProfiles.push(data);
        }
      });

      const swiped = new Set<string>();
      swipesSnap.forEach((d) => {
        const data = d.data();
        if (data.toUserId) swiped.add(data.toUserId);
      });

      const blocked = new Set<string>();
      blocksSnap.forEach((d) => {
        const data = d.data();
        if (data.blockedUserId) blocked.add(data.blockedUserId);
      });

      setProfiles(fetchedProfiles);
      setSwipedIds(swiped);
      setBlockedIds(blocked);
      setLoading(false);
    } catch (err) {
      setLoading(false);
      handleFirestoreError(err, OperationType.LIST, 'profiles');
    }
  };

  useEffect(() => {
    loadDiscoveryData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUserProfile.userId]);

  const deck = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return profiles.filter((p) => {
      if (swipedIds.has(p.userId) || blockedIds.has(p.userId)) return false;
      if (filter === 'woman' && p.gender !== 'woman') return false;
      if (filter === 'man' && p.gender !== 'man') return false;
      if (filter === 'dog' && p.petSpecies !== 'dog') return false;
      if (filter === 'cat' && p.petSpecies !== 'cat') return false;
      if (filter === 'verified' && p.verificationStatus !== 'approved') return false;
      if (q) {
        const haystack = `${p.displayName} ${p.city} ${p.neighborhood || ''} ${p.petBreed} ${p.petName} ${p.petPersonality.join(' ')}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [profiles, swipedIds, blockedIds, filter, searchTerm]);

  const topProfile = deck[0] || null;
  const nextProfile = deck[1] || null;

  const commitSwipe = async (target: Profile, action: SwipeAction) => {
    setExitingDirection(action);
    setFeedbackMsg('');
    if (action === 'pass') {
      setLastPassedProfile(target);
    }

    const swipeId = `${currentUserProfile.userId}_${target.userId}`;
    try {
      await setDoc(doc(db, 'swipes', swipeId), {
        fromUserId: currentUserProfile.userId,
        toUserId: target.userId,
        action,
        createdAt: serverTimestamp(),
      });

      let createdMatch: Match | null = null;
      if (action === 'like' || action === 'super') {
        let shouldMatch = target.isSampleProfile;
        if (!shouldMatch) {
          const reverseSwipe = await getDoc(
            doc(db, 'swipes', `${target.userId}_${currentUserProfile.userId}`)
          );
          if (reverseSwipe.exists()) {
            const revAction = reverseSwipe.data().action;
            if (revAction === 'like' || revAction === 'super') {
              shouldMatch = true;
            }
          }
        }

        if (shouldMatch) {
          const matchId = buildMatchId(currentUserProfile.userId, target.userId);
          const isCurrentA = currentUserProfile.userId < target.userId;
          const userA = isCurrentA ? currentUserProfile : target;
          const userB = isCurrentA ? target : currentUserProfile;
          const existingMatch = await getDoc(doc(db, 'matches', matchId));

          if (!existingMatch.exists()) {
            const matchPayload = {
              matchId,
              userAId: userA.userId,
              userBId: userB.userId,
              userAName: userA.displayName.slice(0, 60),
              userBName: userB.displayName.slice(0, 60),
              userAPhoto: userA.primaryPhotoUrl.slice(0, 500),
              userBPhoto: userB.primaryPhotoUrl.slice(0, 500),
              userAPet: `${userA.petName} · ${userA.petBreed}`.slice(0, 80),
              userBPet: `${userB.petName} · ${userB.petBreed}`.slice(0, 80),
              lastMessage: `Matched over ${userA.petName} & ${userB.petName}. Plan a playdate!`,
              lastMessageAt: serverTimestamp(),
              status: 'active',
              createdAt: serverTimestamp(),
            };
            await setDoc(doc(db, 'matches', matchId), matchPayload);
            createdMatch = {
              ...matchPayload,
              status: 'active',
            } as Match;
          } else {
            createdMatch = existingMatch.data() as Match;
          }
        }
      }

      setTimeout(() => {
        setSwipedIds((prev) => {
          const next = new Set(prev);
          next.add(target.userId);
          return next;
        });
        setDragOffset({ x: 0, y: 0 });
        setExitingDirection(null);
        if (createdMatch) {
          setMatchBanner(createdMatch);
        }
      }, 210);
    } catch (err) {
      setExitingDirection(null);
      setDragOffset({ x: 0, y: 0 });
      handleFirestoreError(err, OperationType.WRITE, `swipes/${swipeId}`);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!topProfile || reportTarget || matchBanner) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft') commitSwipe(topProfile, 'pass');
      if (e.key === 'ArrowRight') commitSwipe(topProfile, 'like');
      if (e.key === 'ArrowUp') commitSwipe(topProfile, 'super');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topProfile, reportTarget, matchBanner]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!topProfile || exitingDirection) return;
    pointerStartRef.current = { x: e.clientX, y: e.clientY };
    setDragging(true);
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !pointerStartRef.current) return;
    setDragOffset({
      x: e.clientX - pointerStartRef.current.x,
      y: (e.clientY - pointerStartRef.current.y) * 0.25,
    });
  };

  const handlePointerUp = () => {
    if (!dragging || !topProfile) return;
    setDragging(false);
    pointerStartRef.current = null;
    if (dragOffset.x > 110) {
      commitSwipe(topProfile, 'like');
    } else if (dragOffset.x < -110) {
      commitSwipe(topProfile, 'pass');
    } else {
      setDragOffset({ x: 0, y: 0 });
    }
  };

  const handleBlock = async (target: Profile) => {
    const blockId = `${currentUserProfile.userId}_${target.userId}`;
    try {
      await setDoc(doc(db, 'blocks', blockId), {
        blockerId: currentUserProfile.userId,
        blockedUserId: target.userId,
        createdAt: serverTimestamp(),
      });
      setBlockedIds((prev) => new Set(prev).add(target.userId));
      setFeedbackMsg(`${target.displayName} has been blocked from your discovery deck.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `blocks/${blockId}`);
    }
  };

  const handleUndoLocal = () => {
    if (!lastPassedProfile) return;
    setSwipedIds((prev) => {
      const next = new Set(prev);
      next.delete(lastPassedProfile.userId);
      return next;
    });
    setLastPassedProfile(null);
  };

  const handleSeedSamples = async () => {
    if (!isAdmin) return;
    setSeeding(true);
    try {
      const batch = writeBatch(db);
      for (const sample of SEED_SAMPLE_PROFILES) {
        batch.set(doc(db, 'profiles', sample.userId), {
          ...sample,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setSeeding(false);
      await loadDiscoveryData();
    } catch (err) {
      setSeeding(false);
      handleFirestoreError(err, OperationType.WRITE, 'profiles');
    }
  };

  const cardTransform = exitingDirection
    ? exitingDirection === 'like'
      ? 'translateX(460px) rotate(14deg)'
      : exitingDirection === 'pass'
        ? 'translateX(-460px) rotate(-14deg)'
        : 'translateY(-360px) scale(0.96)'
    : `translate(${dragOffset.x}px, ${dragOffset.y}px) rotate(${dragOffset.x * 0.04}deg)`;

  const showLikeStamp = exitingDirection === 'like' || dragOffset.x > 65;
  const showPassStamp = exitingDirection === 'pass' || dragOffset.x < -65;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      {/* Unverified notice banner */}
      {currentUserProfile.verificationStatus !== 'approved' && (
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-white border border-[#E4E6EB] shadow-xs">
          <div className="flex items-center gap-3 text-sm">
            <ShieldCheck
              className={`w-5 h-5 shrink-0 ${
                currentUserProfile.verificationStatus === 'pending'
                  ? 'text-[#B45309]'
                  : 'text-[#1877F2]'
              }`}
            />
            <span className="text-[#050505]">
              {currentUserProfile.verificationStatus === 'pending'
                ? 'Your profile verification is pending admin review.'
                : currentUserProfile.verificationStatus === 'rejected'
                  ? 'Verification needs updates. Resubmit to unlock your verified badge.'
                  : 'Verification is required for both women and men for community safety.'}
            </span>
          </div>
          <button
            onClick={onGoToVerify}
            className="text-sm font-semibold text-[#1877F2] hover:underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
          >
            {currentUserProfile.verificationStatus === 'pending' ? 'View status' : 'Verify profile'}
          </button>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-1 p-1 bg-white border border-[#E4E6EB] rounded-xl overflow-x-auto max-w-full">
          {(
            [
              ['all', 'All'],
              ['woman', 'Women'],
              ['man', 'Men'],
              ['dog', 'Dogs'],
              ['cat', 'Cats'],
              ['verified', 'Verified'],
            ] as [FilterTab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === key
                  ? 'bg-[#E7F3FF] text-[#1877F2]'
                  : 'text-[#65676B] hover:bg-[#F0F2F5] hover:text-[#050505]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-[#65676B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter by breed, city, or trait..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-[#E4E6EB] rounded-full text-[#050505] focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2]"
          />
        </div>
      </div>

      {feedbackMsg && (
        <div className="mb-4 text-xs font-medium text-[#1877F2] bg-[#E7F3FF] border border-[#1877F2]/20 px-4 py-2.5 rounded-xl flex items-center justify-between">
          <span>{feedbackMsg}</span>
          <button onClick={() => setFeedbackMsg('')} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-5 aspect-[3/4] rounded-2xl bg-[#E4E6EB] animate-pulse" />
          <div className="lg:col-span-7 h-96 rounded-2xl bg-white border border-[#E4E6EB] animate-pulse" />
        </div>
      ) : !topProfile ? (
        <div className="bg-white border border-[#E4E6EB] rounded-2xl p-12 text-center max-w-xl mx-auto my-8 shadow-xs">
          <div className="w-12 h-12 rounded-full bg-[#E7F3FF] text-[#1877F2] flex items-center justify-center mx-auto mb-4">
            <PawPrint className="w-6 h-6" />
          </div>
          <h2 className="font-display text-2xl font-bold text-[#050505] mb-2">
            You’re all caught up
          </h2>
          <p className="text-sm text-[#65676B] mb-6">
            No more profiles match your current filter right now. Check back soon or reset your filters to browse everyone again.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            {filter !== 'all' || searchTerm ? (
              <button
                onClick={() => {
                  setFilter('all');
                  setSearchTerm('');
                }}
                className="px-5 py-2.5 text-sm font-semibold rounded-lg border border-[#E4E6EB] text-[#050505] hover:bg-[#F0F2F5] cursor-pointer"
              >
                Reset filters
              </button>
            ) : null}
            <button
              onClick={() => {
                setSwipedIds(new Set());
                setLastPassedProfile(null);
              }}
              className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#1877F2] text-white hover:bg-[#166FE5] cursor-pointer"
            >
              Review deck again
            </button>
            {isAdmin && profiles.length < 3 && (
              <button
                onClick={handleSeedSamples}
                disabled={seeding}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg border border-[#1877F2] text-[#1877F2] hover:bg-[#E7F3FF] cursor-pointer"
              >
                <Database className="w-4 h-4" />
                {seeding ? 'Adding profiles...' : 'Load sample profiles'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Interactive Swipe Stack */}
          <div className="lg:col-span-5 flex flex-col items-center">
            <div className="relative w-full max-w-[440px] aspect-[3/4] select-none touch-none">
              {nextProfile && (
                <div className="absolute inset-0 rounded-2xl overflow-hidden border border-[#E4E6EB] bg-[#E4E6EB] scale-[0.96] translate-y-2 opacity-60">
                  <SafeImage
                    src={nextProfile.primaryPhotoUrl}
                    alt={`${nextProfile.displayName} with ${nextProfile.petName}`}
                    className="w-full h-full object-cover"
                    fallbackLabel={nextProfile.displayName}
                  />
                </div>
              )}

              <div
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                style={{
                  transform: cardTransform,
                  opacity: exitingDirection ? 0 : 1,
                  transition: dragging
                    ? 'none'
                    : 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1), opacity 200ms ease',
                }}
                className="absolute inset-0 rounded-2xl overflow-hidden border border-[#E4E6EB] bg-[#E4E6EB] shadow-md cursor-grab active:cursor-grabbing"
              >
                <SafeImage
                  src={topProfile.primaryPhotoUrl}
                  alt={`${topProfile.displayName} with ${topProfile.petName}, a ${topProfile.petBreed}`}
                  className="w-full h-full object-cover pointer-events-none"
                  fallbackLabel={topProfile.displayName}
                />

                {showLikeStamp && (
                  <div className="absolute top-6 left-6 border-2 border-white bg-[#1877F2]/95 text-white px-3.5 py-1 rounded-md text-sm font-bold tracking-wider -rotate-12">
                    LIKE
                  </div>
                )}
                {showPassStamp && (
                  <div className="absolute top-6 right-6 border-2 border-white bg-[#E41E3F]/95 text-white px-3.5 py-1 rounded-md text-sm font-bold tracking-wider rotate-12">
                    PASS
                  </div>
                )}

                <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-6 flex flex-col justify-end text-white pointer-events-none">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <h2 className="font-display text-2xl sm:text-3xl font-bold leading-tight">
                      {topProfile.displayName}, {topProfile.age}
                    </h2>
                    {topProfile.verificationStatus === 'approved' && (
                      <ShieldCheck
                        className="w-5 h-5 text-[#66B2FF] shrink-0"
                        aria-label="Admin Verified"
                      />
                    )}
                    {getPresenceInfo(topProfile.lastActiveAt).online && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#86EFAC]">
                        <span className="w-2 h-2 rounded-full bg-[#22C55E]" />
                        Online
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-white/95 font-medium">
                    {topProfile.petName} · {topProfile.petBreed}
                  </p>
                  <p className="text-xs text-white/80 mt-1">
                    {topProfile.city}
                    {topProfile.neighborhood ? ` · ${topProfile.neighborhood}` : ''}
                    {topProfile.isSampleProfile ? ' · Sample profile' : ''}
                  </p>
                </div>
              </div>
            </div>

            {/* Thumb-Zone Swipe Action Controls */}
            <div className="mt-5 flex items-center justify-center gap-4 w-full max-w-[440px]">
              <button
                onClick={handleUndoLocal}
                disabled={!lastPassedProfile}
                aria-label="Undo last pass"
                title="Undo last pass"
                className="w-11 h-11 rounded-full bg-white border border-[#E4E6EB] text-[#65676B] flex items-center justify-center hover:bg-[#F0F2F5] disabled:opacity-35 transition-colors cursor-pointer shadow-xs"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                onClick={() => commitSwipe(topProfile, 'pass')}
                aria-label="Pass"
                className="w-14 h-14 rounded-full bg-white border border-[#E4E6EB] text-[#E41E3F] flex items-center justify-center hover:bg-[#E41E3F]/8 transition-colors cursor-pointer shadow-xs"
              >
                <X className="w-6 h-6" />
              </button>
              <button
                onClick={() => commitSwipe(topProfile, 'super')}
                aria-label="Super like"
                title="Super like"
                className="w-12 h-12 rounded-full bg-white border border-[#E4E6EB] text-[#1877F2] flex items-center justify-center hover:bg-[#E7F3FF] transition-colors cursor-pointer shadow-xs"
              >
                <Star className="w-5 h-5" />
              </button>
              <button
                onClick={() => commitSwipe(topProfile, 'like')}
                aria-label="Like"
                className="w-14 h-14 rounded-full bg-[#1877F2] text-white flex items-center justify-center hover:bg-[#166FE5] transition-colors cursor-pointer shadow-sm"
              >
                <Heart className="w-6 h-6" />
              </button>
            </div>
            <p className="text-[11px] text-[#65676B] mt-3 hidden sm:block">
              Drag card or use arrow keys (← pass, ↑ super like, → like) · {deck.length} remaining
            </p>
          </div>

          {/* Right: Owner & Pet Dossier */}
          <div className="lg:col-span-7 bg-white border border-[#E4E6EB] rounded-2xl p-6 sm:p-8 space-y-7 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-6 border-b border-[#E4E6EB]">
              <div>
                <p className="text-xs font-semibold text-[#1877F2] mb-1">
                  {topProfile.verificationStatus === 'approved'
                    ? 'Admin-verified owner · Age 18+ confirmed'
                    : 'Age 18+ confirmed · Verification pending'}
                </p>
                <h3 className="font-display text-3xl font-bold text-[#050505]">
                  {topProfile.displayName} & {topProfile.petName}
                </h3>
                <p className="text-sm text-[#65676B] mt-1">
                  {topProfile.age} · {topProfile.gender === 'woman' ? 'Woman' : topProfile.gender === 'man' ? 'Man' : 'Non-binary'} · {topProfile.city}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onViewProfile && (
                  <button
                    type="button"
                    onClick={() => onViewProfile(topProfile.userId)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1877F2] bg-[#E7F3FF] rounded-lg hover:bg-[#DBEAFE] transition-colors cursor-pointer"
                  >
                    View profile
                  </button>
                )}
                <button
                  onClick={() => setBookTarget(topProfile)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1877F2] rounded-lg hover:bg-[#166FE5] transition-colors cursor-pointer"
                >
                  <Calendar className="w-3.5 h-3.5" />
                  Book Me
                </button>
                <button
                  onClick={() => setReportTarget(topProfile)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#65676B] hover:text-[#E41E3F] border border-[#E4E6EB] rounded-lg hover:border-[#E41E3F]/40 transition-colors cursor-pointer"
                >
                  <Flag className="w-3.5 h-3.5" />
                  Report
                </button>
                <button
                  onClick={() => handleBlock(topProfile)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#65676B] hover:text-[#050505] border border-[#E4E6EB] rounded-lg transition-colors cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" />
                  Block
                </button>
              </div>
            </div>

            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#FEF3C7]/70 border border-[#F59E0B]/25 text-xs font-semibold text-[#92400E]">
                <PhoneOff className="w-3.5 h-3.5 shrink-0" />
                Phone hidden until paid (KSh {CHAT_UNLOCK_KES} / 24h)
              </div>
              <div>
                <h4 className="text-sm font-bold text-[#050505] mb-2">About {topProfile.displayName}</h4>
                <p className="text-sm text-[#65676B] leading-relaxed">{maskPhoneNumbers(topProfile.bio)}</p>
              </div>
            </div>

            <div className="pt-6 border-t border-[#E4E6EB]">
              <h4 className="text-sm font-bold text-[#050505] mb-4">
                Pet Profile · {topProfile.petName}
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-4">
                <div>
                  <p className="text-xs text-[#65676B] mb-0.5">Species</p>
                  <p className="text-sm font-semibold text-[#050505] capitalize">{topProfile.petSpecies}</p>
                </div>
                <div>
                  <p className="text-xs text-[#65676B] mb-0.5">Breed</p>
                  <p className="text-sm font-semibold text-[#050505]">{topProfile.petBreed}</p>
                </div>
                <div>
                  <p className="text-xs text-[#65676B] mb-0.5">Age</p>
                  <p className="text-sm font-semibold text-[#050505]">{topProfile.petAge}</p>
                </div>
                <div>
                  <p className="text-xs text-[#65676B] mb-0.5">Health</p>
                  <p className="text-sm font-semibold text-[#050505]">
                    {topProfile.petVaccinated ? 'Vaccinated' : 'Not listed'}
                  </p>
                </div>
              </div>

              <div className="mb-4">
                <p className="text-xs text-[#65676B] mb-1">Personality</p>
                <p className="text-sm font-medium text-[#050505]">
                  {topProfile.petPersonality.join(' · ')}
                </p>
              </div>

              {topProfile.petBio && (
                <p className="text-sm text-[#65676B] leading-relaxed">{maskPhoneNumbers(topProfile.petBio)}</p>
              )}
            </div>

            <div className="pt-6 border-t border-[#E4E6EB] grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex items-start gap-2.5">
                <Clock className="w-4 h-4 text-[#1877F2] mt-0.5 shrink-0" />
                <div>
                  <p className="text-xs text-[#65676B]">Preferred playdate times</p>
                  <p className="text-sm font-medium text-[#050505]">{topProfile.preferredTimes}</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-[#1877F2] mt-0.5 shrink-0" />
                <div>
                  <p className="text-xs text-[#65676B]">Favorite meetup spot</p>
                  <p className="text-sm font-medium text-[#050505]">
                    {topProfile.favoriteSpot || topProfile.city}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Match confirmation overlay */}
      {matchBanner && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-[#E4E6EB] rounded-2xl max-w-md w-full p-8 text-center shadow-xl">
            <div className="w-12 h-12 rounded-full bg-[#E7F3FF] text-[#1877F2] flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h3 className="font-display text-3xl font-bold text-[#050505] mb-2">
              It’s a playdate match
            </h3>
            <p className="text-sm text-[#65676B] mb-6">
              You and{' '}
              <strong className="text-[#050505]">
                {matchBanner.userAId === currentUserProfile.userId
                  ? matchBanner.userBName
                  : matchBanner.userAName}
              </strong>{' '}
              can now chat and schedule a park meetup together.
            </p>
            <div className="flex items-center justify-center gap-4 mb-6">
              <div className="w-20 h-20 rounded-full overflow-hidden border-2 border-[#1877F2]">
                <SafeImage
                  src={matchBanner.userAPhoto}
                  alt={matchBanner.userAName}
                  className="w-full h-full object-cover"
                />
              </div>
              <Heart className="w-5 h-5 text-[#E41E3F]" />
              <div className="w-20 h-20 rounded-full overflow-hidden border-2 border-[#1877F2]">
                <SafeImage
                  src={matchBanner.userBPhoto}
                  alt={matchBanner.userBName}
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
              <button
                onClick={() => setMatchBanner(null)}
                className="w-full sm:w-auto px-5 py-2.5 text-sm font-semibold rounded-lg border border-[#E4E6EB] text-[#65676B] hover:text-[#050505] hover:bg-[#F0F2F5] cursor-pointer"
              >
                Keep swiping
              </button>
              <button
                onClick={() => {
                  const target = matchBanner;
                  setMatchBanner(null);
                  onOpenMatchChat(target);
                }}
                className="w-full sm:w-auto px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#1877F2] text-white hover:bg-[#166FE5] cursor-pointer"
              >
                Open chat & plan date
              </button>
            </div>
          </div>
        </div>
      )}

      {reportTarget && (
        <ReportModal
          isOpen={!!reportTarget}
          onClose={() => setReportTarget(null)}
          reporterId={currentUserProfile.userId}
          reporterName={currentUserProfile.displayName}
          reportedUserId={reportTarget.userId}
          reportedUserName={reportTarget.displayName}
          onSubmitted={() =>
            setFeedbackMsg('Safety report submitted to admin review.')
          }
        />
      )}

      {bookTarget && (
        <BookMeModal
          isOpen={!!bookTarget}
          onClose={() => setBookTarget(null)}
          requester={currentUserProfile}
          host={{
            userId: bookTarget.userId,
            displayName: bookTarget.displayName,
            photoUrl: bookTarget.primaryPhotoUrl,
            petLabel: `${bookTarget.petName} · ${bookTarget.petBreed}`,
            defaultLocation: bookTarget.favoriteSpot || bookTarget.city,
          }}
          onBooked={(summary) => setFeedbackMsg(summary)}
        />
      )}
    </div>
  );
};
