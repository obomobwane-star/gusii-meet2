import React, { useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  CheckCircle2,
  Clock,
  Crosshair,
  MapPin,
  MessageCircle,
  Navigation,
  Radio,
  Send,
  Users,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  AvailabilityResponse,
  Profile,
  ServiceRequest,
  ServiceRequestTarget,
} from '../types';
import {
  calculateDistanceKm,
  estimateEtaText,
  formatDistance,
  formatTimeAgo,
  getBrowserLocation,
  KENYA_LOCATION_PRESETS,
  RADIUS_OPTIONS_KM,
  SERVICE_REQUEST_OPTIONS,
} from '../lib/geo';
import { findPhoneLeakError } from '../lib/phoneGuard';
import { CHAT_UNLOCK_KES } from '../constants';
import { SafeImage } from './SafeImage';
import { ChatUnlockModal, UnlockableTarget } from './ChatUnlockModal';

interface NearbyRequestViewProps {
  currentUserProfile: Profile;
  isAdmin?: boolean;
  onViewProfile: (userId: string) => void;
  onOpenChat: () => void;
}

function defaultTargetForGender(gender: Profile['gender']): ServiceRequestTarget {
  if (gender === 'man') return 'women';
  if (gender === 'woman') return 'men';
  return 'everyone';
}

function matchesAudience(
  req: ServiceRequest,
  myProfile: Profile
): boolean {
  if (req.requesterId === myProfile.userId) return false;
  if (req.targetGender === 'everyone') return true;
  if (req.targetGender === 'women') return myProfile.gender === 'woman';
  if (req.targetGender === 'men') return myProfile.gender === 'man';
  return true;
}

export const NearbyRequestView: React.FC<NearbyRequestViewProps> = ({
  currentUserProfile,
  isAdmin = false,
  onViewProfile,
  onOpenChat,
}) => {
  // User's active location (GPS or preset)
  const initialPreset = useMemo(() => {
    const cityLower = (currentUserProfile.city || '').toLowerCase();
    const match = KENYA_LOCATION_PRESETS.find((p) =>
      cityLower.includes(p.label.toLowerCase().split(',')[0].split(' ')[0])
    );
    return match || KENYA_LOCATION_PRESETS[0];
  }, [currentUserProfile.city]);

  const [myLocation, setMyLocation] = useState({
    label: initialPreset.label,
    latitude: initialPreset.latitude,
    longitude: initialPreset.longitude,
    isGps: false,
  });
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');

  // Request composer state
  const [serviceLabel, setServiceLabel] = useState(SERVICE_REQUEST_OPTIONS[0]);
  const [customService, setCustomService] = useState('');
  const [targetGender, setTargetGender] = useState<ServiceRequestTarget>(() =>
    defaultTargetForGender(currentUserProfile.gender)
  );
  const [radiusKm, setRadiusKm] = useState<number>(10);
  const [requestNote, setRequestNote] = useState('');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState('');
  const [toast, setToast] = useState('');

  // Live Firestore state
  const [myActiveRequest, setMyActiveRequest] = useState<ServiceRequest | null>(null);
  const [responses, setResponses] = useState<AvailabilityResponse[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<ServiceRequest[]>([]);
  const [myResponsesMap, setMyResponsesMap] = useState<Record<string, AvailabilityResponse>>({});
  const [responseNotes, setResponseNotes] = useState<Record<string, string>>({});
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [unlockTarget, setUnlockTarget] = useState<UnlockableTarget | null>(null);

  const handleUseGps = async () => {
    setLocating(true);
    setLocationError('');
    try {
      const gps = await getBrowserLocation();
      setMyLocation({ ...gps, isGps: true });
      setToast(`Location updated to ${gps.label}.`);
    } catch (err) {
      setLocationError(err instanceof Error ? err.message : 'Could not get GPS location.');
    } finally {
      setLocating(false);
    }
  };

  // Subscribe to current user's active request (open or recently selected)
  useEffect(() => {
    const q = query(
      collection(db, 'serviceRequests'),
      where('requesterId', '==', currentUserProfile.userId),
      limit(15)
    );
    return onSnapshot(q, (snap) => {
      const nowMs = Date.now();
      const mine = snap.docs
        .map((d) => d.data() as ServiceRequest)
        .filter((r) => {
          if (r.status === 'cancelled' || r.status === 'expired') return false;
          if (r.expiresAt && typeof r.expiresAt.toMillis === 'function' && r.expiresAt.toMillis() < nowMs && r.status === 'open') {
            return false;
          }
          return true;
        })
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setMyActiveRequest(mine[0] || null);
    });
  }, [currentUserProfile.userId]);

  // Subscribe to live availability responses on user's active request
  useEffect(() => {
    if (!myActiveRequest?.requestId) {
      setResponses([]);
      return;
    }
    const q = query(
      collection(db, 'serviceRequests', myActiveRequest.requestId, 'responses'),
      limit(50)
    );
    return onSnapshot(q, (snap) => {
      const list = snap.docs
        .map((d) => d.data() as AvailabilityResponse)
        .sort((a, b) => {
          if (a.status === 'selected' && b.status !== 'selected') return -1;
          if (b.status === 'selected' && a.status !== 'selected') return 1;
          return a.distanceKm - b.distanceKm;
        });
      setResponses(list);
    });
  }, [myActiveRequest?.requestId]);

  // Subscribe to open service requests targeting this user's gender
  useEffect(() => {
    const q = query(
      collection(db, 'serviceRequests'),
      where('status', '==', 'open'),
      limit(40)
    );
    return onSnapshot(q, (snap) => {
      const nowMs = Date.now();
      const list = snap.docs
        .map((d) => d.data() as ServiceRequest)
        .filter((req) => {
          if (!matchesAudience(req, currentUserProfile)) return false;
          if (req.expiresAt && typeof req.expiresAt.toMillis === 'function' && req.expiresAt.toMillis() < nowMs) {
            return false;
          }
          return true;
        })
        .sort((a, b) => {
          const dA = calculateDistanceKm(
            myLocation.latitude,
            myLocation.longitude,
            a.latitude,
            a.longitude
          );
          const dB = calculateDistanceKm(
            myLocation.latitude,
            myLocation.longitude,
            b.latitude,
            b.longitude
          );
          return dA - dB;
        });
      setIncomingRequests(list);
    });
  }, [currentUserProfile, myLocation.latitude, myLocation.longitude]);

  // Check if current user has already responded to any visible incoming requests
  useEffect(() => {
    if (incomingRequests.length === 0) return;
    let active = true;
    const unsubs = incomingRequests.map((req) =>
      onSnapshot(
        doc(db, 'serviceRequests', req.requestId, 'responses', currentUserProfile.userId),
        (snap) => {
          if (!active) return;
          setMyResponsesMap((prev) => {
            if (!snap.exists()) {
              if (!(req.requestId in prev)) return prev;
              const copy = { ...prev };
              delete copy[req.requestId];
              return copy;
            }
            return { ...prev, [req.requestId]: snap.data() as AvailabilityResponse };
          });
        },
        () => {}
      )
    );
    return () => {
      active = false;
      unsubs.forEach((u) => u());
    };
  }, [incomingRequests, currentUserProfile.userId]);

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const chosenService = (customService.trim() || serviceLabel).trim().slice(0, 60);
    if (chosenService.length < 2) {
      setFormError('Choose or enter the service or meetup you are requesting.');
      return;
    }
    const leak = findPhoneLeakError({
      Service: chosenService,
      Note: requestNote,
      Location: myLocation.label,
    });
    if (leak) {
      setFormError(leak);
      return;
    }

    setCreating(true);
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const expiresAt = Timestamp.fromMillis(Date.now() + 2 * 60 * 60 * 1000);
    const safePhoto =
      currentUserProfile.primaryPhotoUrl.startsWith('/src/assets/images/') ||
      currentUserProfile.primaryPhotoUrl.startsWith('https://')
        ? currentUserProfile.primaryPhotoUrl
        : '/src/assets/images/profile_man_frenchie_1798095111732.jpg';

    try {
      await setDoc(doc(db, 'serviceRequests', requestId), {
        requestId,
        requesterId: currentUserProfile.userId,
        requesterName: currentUserProfile.displayName.slice(0, 60),
        requesterPhoto: safePhoto.slice(0, 1000),
        requesterGender: currentUserProfile.gender,
        targetGender,
        serviceLabel: chosenService,
        locationName: myLocation.label.slice(0, 100),
        latitude: myLocation.latitude,
        longitude: myLocation.longitude,
        radiusKm,
        ...(requestNote.trim() ? { notes: requestNote.trim().slice(0, 240) } : {}),
        status: 'open',
        createdAt: serverTimestamp(),
        expiresAt,
        updatedAt: serverTimestamp(),
      });
      setRequestNote('');
      setCustomService('');
      setToast(
        `Request sent! ${
          targetGender === 'women'
            ? 'Women'
            : targetGender === 'men'
              ? 'Men'
              : 'Members'
        } within ${radiusKm} km are being notified.`
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not send request. Please try again.');
    } finally {
      setCreating(false);
    }
  };

  const handleCancelRequest = async () => {
    if (!myActiveRequest) return;
    try {
      await updateDoc(doc(db, 'serviceRequests', myActiveRequest.requestId), {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });
      setToast('Your request was closed.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not cancel request.');
    }
  };

  const handleMarkAvailable = async (req: ServiceRequest) => {
    setRespondingId(req.requestId);
    const noteText = (responseNotes[req.requestId] || '').trim().slice(0, 160);
    const leak = findPhoneLeakError({ Note: noteText, Location: myLocation.label });
    if (leak) {
      setToast(leak);
      setRespondingId(null);
      return;
    }

    const distanceKm = calculateDistanceKm(
      myLocation.latitude,
      myLocation.longitude,
      req.latitude,
      req.longitude
    );
    const safePhoto =
      currentUserProfile.primaryPhotoUrl.startsWith('/src/assets/images/') ||
      currentUserProfile.primaryPhotoUrl.startsWith('https://')
        ? currentUserProfile.primaryPhotoUrl
        : '/src/assets/images/profile_woman_golden_1798095111823.jpg';

    try {
      await setDoc(
        doc(db, 'serviceRequests', req.requestId, 'responses', currentUserProfile.userId),
        {
          responderId: currentUserProfile.userId,
          requestId: req.requestId,
          responderName: currentUserProfile.displayName.slice(0, 60),
          responderPhoto: safePhoto.slice(0, 1000),
          responderGender: currentUserProfile.gender,
          responderVerified: currentUserProfile.verificationStatus === 'approved',
          locationName: myLocation.label.slice(0, 100),
          latitude: myLocation.latitude,
          longitude: myLocation.longitude,
          distanceKm,
          ...(noteText ? { note: noteText } : {}),
          status: 'available',
          createdAt: serverTimestamp(),
        }
      );
      setToast(`Sent! ${req.requesterName} can now see you are ${formatDistance(distanceKm)} and select you.`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Could not mark yourself available.');
    } finally {
      setRespondingId(null);
    }
  };

  const handleSelectResponder = async (resp: AvailabilityResponse) => {
    if (!myActiveRequest) return;
    setSelectingId(resp.responderId);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'serviceRequests', myActiveRequest.requestId), {
        status: 'selected',
        selectedResponderId: resp.responderId,
        selectedResponderName: resp.responderName.slice(0, 60),
        updatedAt: serverTimestamp(),
      });
      batch.update(
        doc(db, 'serviceRequests', myActiveRequest.requestId, 'responses', resp.responderId),
        { status: 'selected' }
      );
      for (const other of responses) {
        if (other.responderId !== resp.responderId && other.status === 'available') {
          batch.update(
            doc(db, 'serviceRequests', myActiveRequest.requestId, 'responses', other.responderId),
            { status: 'declined' }
          );
        }
      }
      await batch.commit();
      setToast(`You selected ${resp.responderName}! Unlock chat with M-Pesa Till STK Push to connect.`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Could not select this person.');
    } finally {
      setSelectingId(null);
    }
  };

  const handleOpenChatOrUnlock = async (resp: AvailabilityResponse) => {
    if (isAdmin) {
      onOpenChat();
      return;
    }
    try {
      const [unlockSnap, reverseUnlockSnap] = await Promise.all([
        getDoc(doc(db, 'chatUnlocks', `${currentUserProfile.userId}_${resp.responderId}`)),
        getDoc(doc(db, 'chatUnlocks', `${resp.responderId}_${currentUserProfile.userId}`)),
      ]);

      const hasActivePass = [unlockSnap, reverseUnlockSnap].some(
        (snap) =>
          snap.exists() &&
          snap.data().status === 'active' &&
          snap.data().expiresAt?.toMillis?.() > Date.now()
      );

      if (hasActivePass) {
        onOpenChat();
        return;
      }
    } catch {
      // Fallback to unlock modal
    }
    setUnlockTarget({
      userId: resp.responderId,
      displayName: resp.responderName,
      photoUrl: resp.responderPhoto,
      petLabel: `${formatDistance(resp.distanceKm)} · ${resp.locationName}`,
    });
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Header + Location Bar */}
      <div className="bg-white border border-[#E4E6EB] rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#050505] tracking-tight flex items-center gap-2">
              <Navigation className="w-6 h-6 text-[#1877F2]" />
              Nearby Requests
            </h1>
            <p className="text-sm text-[#65676B] mt-0.5">
              Request who is available around you, compare live distances, and pick who to meet.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={
                KENYA_LOCATION_PRESETS.find((p) => p.label === myLocation.label)?.id || 'custom'
              }
              onChange={(e) => {
                const preset = KENYA_LOCATION_PRESETS.find((p) => p.id === e.target.value);
                if (preset) {
                  setLocationError('');
                  setMyLocation({
                    label: preset.label,
                    latitude: preset.latitude,
                    longitude: preset.longitude,
                    isGps: false,
                  });
                }
              }}
              className="px-3 py-2 text-xs font-semibold bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg text-[#050505]"
            >
              {myLocation.isGps && (
                <option value="custom">{myLocation.label} (GPS)</option>
              )}
              {KENYA_LOCATION_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleUseGps}
              disabled={locating}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg bg-[#E7F3FF] text-[#1877F2] hover:bg-[#DBEAFE] cursor-pointer disabled:opacity-60"
            >
              <Crosshair className="w-3.5 h-3.5" />
              {locating ? 'Locating...' : 'Use GPS'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-[#65676B] pt-2 border-t border-[#E4E6EB]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#050505]">
            <MapPin className="w-3.5 h-3.5 text-[#15803D]" />
            Active area: {myLocation.label}
          </span>
          <span className="font-mono text-[11px] tabular-nums">
            ({myLocation.latitude.toFixed(4)}, {myLocation.longitude.toFixed(4)})
          </span>
          {myLocation.isGps && (
            <span className="px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D] font-semibold">
              Live GPS
            </span>
          )}
        </div>

        {locationError && (
          <p className="text-xs text-[#E41E3F] bg-[#FEE4E2] px-3 py-2 rounded-lg">
            {locationError}
          </p>
        )}
      </div>

      {toast && (
        <div
          role="status"
          className="text-xs font-semibold text-[#15803D] bg-[#DCFCE7] border border-[#15803D]/25 px-4 py-3 rounded-xl flex items-center justify-between gap-3"
        >
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: Request Someone Nearby / Live Tracker */}
        <section className="lg:col-span-6 space-y-4">
          {!myActiveRequest ? (
            <form
              onSubmit={handleCreateRequest}
              className="bg-white border border-[#E4E6EB] rounded-2xl p-6 shadow-xs space-y-5"
            >
              <div>
                <h2 className="text-lg font-bold text-[#050505]">Request someone available</h2>
                <p className="text-xs text-[#65676B] mt-0.5">
                  Send a live alert to people around {myLocation.label}. Those available will tap to respond with their distance.
                </p>
              </div>

              {/* Service options */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-[#050505]">
                  What service / meetup are you requesting?
                </label>
                <div className="flex flex-wrap gap-2">
                  {SERVICE_REQUEST_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        setServiceLabel(opt);
                        setCustomService('');
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                        !customService && serviceLabel === opt
                          ? 'bg-[#1877F2] text-white border-[#1877F2]'
                          : 'bg-[#F0F2F5] text-[#050505] border-[#E4E6EB] hover:border-[#1877F2]/50'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={customService}
                  onChange={(e) => setCustomService(e.target.value)}
                  maxLength={60}
                  placeholder="Or type a custom request (e.g. Evening tea in Milimani)"
                  className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
                />
              </div>

              {/* Who to notify */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-[#050505]">Notify who?</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['women', 'Women nearby'],
                      ['men', 'Men nearby'],
                      ['everyone', 'Everyone'],
                    ] as [ServiceRequestTarget, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTargetGender(val)}
                      className={`py-2 px-3 rounded-lg text-xs font-bold border cursor-pointer ${
                        targetGender === val
                          ? 'bg-[#E7F3FF] text-[#1877F2] border-[#1877F2]'
                          : 'bg-[#F0F2F5] text-[#65676B] border-[#E4E6EB]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Search Radius */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[#050505]">Distance radius</label>
                  <span className="text-xs font-bold text-[#1877F2] tabular-nums">
                    Within {radiusKm} km
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {RADIUS_OPTIONS_KM.map((km) => (
                    <button
                      key={km}
                      type="button"
                      onClick={() => setRadiusKm(km)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border cursor-pointer tabular-nums ${
                        radiusKm === km
                          ? 'bg-[#15803D] text-white border-[#15803D]'
                          : 'bg-[#F0F2F5] text-[#050505] border-[#E4E6EB]'
                      }`}
                    >
                      {km} km
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional Note */}
              <div>
                <label className="block text-xs font-bold text-[#050505] mb-1">
                  Short note (optional, no phone numbers)
                </label>
                <textarea
                  rows={2}
                  value={requestNote}
                  onChange={(e) => setRequestNote(e.target.value)}
                  maxLength={240}
                  placeholder="e.g., Looking for someone free around 5pm near Kisii CBD."
                  className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
                />
              </div>

              {formError && (
                <p role="alert" className="text-xs text-[#E41E3F] bg-[#FEE4E2] px-3 py-2 rounded-lg">
                  {formError}
                </p>
              )}

              <button
                type="submit"
                disabled={creating}
                className="w-full py-3 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                <Send className="w-4 h-4" />
                {creating ? 'Broadcasting request...' : 'Request Available People Nearby'}
              </button>
            </form>
          ) : (
            <div className="bg-white border border-[#E4E6EB] rounded-2xl p-6 shadow-xs space-y-5">
              {/* Active Broadcast Status */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span
                    className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                      myActiveRequest.status === 'selected'
                        ? 'bg-[#DCFCE7] text-[#15803D]'
                        : 'bg-[#E7F3FF] text-[#1877F2]'
                    }`}
                  >
                    {myActiveRequest.status === 'selected' ? (
                      <CheckCircle2 className="w-5 h-5" />
                    ) : (
                      <Radio className="w-5 h-5 animate-pulse" />
                    )}
                  </span>
                  <div>
                    <h2 className="text-lg font-bold text-[#050505]">
                      {myActiveRequest.status === 'selected'
                        ? `Selected: ${myActiveRequest.selectedResponderName}`
                        : `Looking for ${
                            myActiveRequest.targetGender === 'women'
                              ? 'women'
                              : myActiveRequest.targetGender === 'men'
                                ? 'men'
                                : 'members'
                          } nearby...`}
                    </h2>
                    <p className="text-xs text-[#65676B] mt-0.5">
                      <strong>{myActiveRequest.serviceLabel}</strong> · {myActiveRequest.locationName} · {myActiveRequest.radiusKm} km radius
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCancelRequest}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#F0F2F5] hover:bg-[#FEE4E2] hover:text-[#E41E3F] text-[#65676B] cursor-pointer shrink-0"
                >
                  {myActiveRequest.status === 'selected' ? 'New request' : 'Cancel'}
                </button>
              </div>

              {/* Responder List sorted nearest-first */}
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs font-bold text-[#65676B]">
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-[#1877F2]" />
                    Available responses ({responses.length})
                  </span>
                  <span>Sorted nearest first</span>
                </div>

                {responses.length === 0 ? (
                  <div className="rounded-xl bg-[#F0F2F5] p-6 text-center space-y-1">
                    <p className="text-sm font-bold text-[#050505]">
                      Waiting for someone to tap “I’m Available”...
                    </p>
                    <p className="text-xs text-[#65676B]">
                      Matching members receive a live notification with your distance and can respond right away.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {responses.map((resp) => {
                      const isSelected = resp.status === 'selected';
                      return (
                        <div
                          key={resp.responderId}
                          className={`rounded-xl border p-4 space-y-3 ${
                            isSelected
                              ? 'border-[#15803D] bg-[#DCFCE7]/40'
                              : 'border-[#E4E6EB] bg-white'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <button
                              type="button"
                              onClick={() => onViewProfile(resp.responderId)}
                              className="flex items-center gap-3 text-left min-w-0 cursor-pointer"
                            >
                              <div className="w-12 h-12 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                                <SafeImage
                                  src={resp.responderPhoto}
                                  alt={resp.responderName}
                                  className="w-full h-full object-cover"
                                />
                              </div>
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-[#050505] flex items-center gap-1 truncate">
                                  <span className="truncate">{resp.responderName}</span>
                                  {resp.responderVerified && (
                                    <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" />
                                  )}
                                </p>
                                <p className="text-xs font-semibold text-[#15803D] flex items-center gap-1 mt-0.5 tabular-nums">
                                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                                  {formatDistance(resp.distanceKm)} · {estimateEtaText(resp.distanceKm)}
                                </p>
                                <p className="text-[11px] text-[#65676B] truncate">
                                  {resp.locationName}
                                </p>
                              </div>
                            </button>

                            {isSelected && (
                              <span className="px-2.5 py-1 rounded-full bg-[#15803D] text-white text-[10px] font-bold shrink-0">
                                Selected
                              </span>
                            )}
                          </div>

                          {resp.note && (
                            <p className="text-xs text-[#050505] bg-[#F0F2F5] px-3 py-2 rounded-lg">
                              “{resp.note}”
                            </p>
                          )}

                          <div className="flex flex-wrap gap-2">
                            {myActiveRequest.status === 'open' && resp.status === 'available' && (
                              <button
                                type="button"
                                onClick={() => handleSelectResponder(resp)}
                                disabled={selectingId === resp.responderId}
                                className="flex-1 py-2 px-4 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                              >
                                {selectingId === resp.responderId
                                  ? 'Selecting...'
                                  : `Select ${resp.responderName}`}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenChatOrUnlock(resp)}
                              className="flex-1 py-2 px-4 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              Chat · {CHAT_UNLOCK_KES} bob
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* RIGHT COLUMN: Live Incoming Requests Near You */}
        <section className="lg:col-span-6 space-y-4">
          <div className="bg-white border border-[#E4E6EB] rounded-2xl p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-[#050505]">Live requests around you</h2>
                <p className="text-xs text-[#65676B] mt-0.5">
                  Tap <strong>I’m Available</strong> to appear in the requester’s selection list with your distance.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-[#E7F3FF] text-[#1877F2] text-xs font-bold tabular-nums shrink-0">
                {incomingRequests.length} open
              </span>
            </div>

            {incomingRequests.length === 0 ? (
              <div className="rounded-xl bg-[#F0F2F5] p-8 text-center space-y-1">
                <p className="text-sm font-bold text-[#050505]">No open requests right now</p>
                <p className="text-xs text-[#65676B]">
                  When someone nearby sends a request matching your profile, it will pop up here instantly and in your bell notifications.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {incomingRequests.map((req) => {
                  const distanceKm = calculateDistanceKm(
                    myLocation.latitude,
                    myLocation.longitude,
                    req.latitude,
                    req.longitude
                  );
                  const withinRadius = distanceKm <= req.radiusKm;
                  const myResp = myResponsesMap[req.requestId];

                  return (
                    <article
                      key={req.requestId}
                      className={`rounded-xl border p-4 space-y-3 ${
                        myResp?.status === 'selected'
                          ? 'border-[#15803D] bg-[#DCFCE7]/40'
                          : 'border-[#E4E6EB] bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => onViewProfile(req.requesterId)}
                          className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
                        >
                          <div className="w-11 h-11 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                            <SafeImage
                              src={req.requesterPhoto}
                              alt={req.requesterName}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#050505] truncate">
                              {req.requesterName} wants: {req.serviceLabel}
                            </p>
                            <p className="text-xs text-[#65676B] flex items-center gap-1.5 mt-0.5 flex-wrap">
                              <span className="inline-flex items-center gap-1 font-semibold text-[#1877F2] tabular-nums">
                                <MapPin className="w-3.5 h-3.5" />
                                {formatDistance(distanceKm)} ({estimateEtaText(distanceKm)})
                              </span>
                              <span>· {req.locationName}</span>
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                {formatTimeAgo(req.createdAt)}
                              </span>
                            </p>
                          </div>
                        </button>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                            withinRadius
                              ? 'bg-[#DCFCE7] text-[#15803D]'
                              : 'bg-[#F0F2F5] text-[#65676B]'
                          }`}
                        >
                          {withinRadius ? `In ${req.radiusKm}km` : `${req.radiusKm}km req`}
                        </span>
                      </div>

                      {req.notes && (
                        <p className="text-xs text-[#050505] bg-[#F0F2F5] px-3 py-2 rounded-lg">
                          {req.notes}
                        </p>
                      )}

                      {myResp ? (
                        <div
                          className={`rounded-lg px-3.5 py-2.5 text-xs font-bold flex items-center gap-2 ${
                            myResp.status === 'selected'
                              ? 'bg-[#15803D] text-white'
                              : myResp.status === 'declined'
                                ? 'bg-[#F0F2F5] text-[#65676B]'
                                : 'bg-[#E7F3FF] text-[#1877F2]'
                          }`}
                        >
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>
                            {myResp.status === 'selected'
                              ? `${req.requesterName} selected you! Watch your chats for their message.`
                              : myResp.status === 'declined'
                                ? `${req.requesterName} selected someone else for this request.`
                                : `You responded “I’m Available” (${formatDistance(myResp.distanceKm)}) — waiting for ${req.requesterName} to pick.`}
                          </span>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            maxLength={160}
                            value={responseNotes[req.requestId] || ''}
                            onChange={(e) =>
                              setResponseNotes((prev) => ({
                                ...prev,
                                [req.requestId]: e.target.value,
                              }))
                            }
                            placeholder="Optional ETA note (e.g. 10 mins away, ready now)"
                            className="flex-1 px-3 py-2 text-xs bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg"
                          />
                          <button
                            type="button"
                            onClick={() => handleMarkAvailable(req)}
                            disabled={respondingId === req.requestId}
                            className="px-4 py-2 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                          >
                            {respondingId === req.requestId ? 'Sending...' : "I'm Available"}
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {unlockTarget && (
        <ChatUnlockModal
          isOpen={Boolean(unlockTarget)}
          onClose={() => setUnlockTarget(null)}
          buyer={currentUserProfile}
          target={unlockTarget}
          onUnlocked={() => {
            setUnlockTarget(null);
            setToast(`24-hour chat unlocked with ${unlockTarget.displayName}!`);
            onOpenChat();
          }}
        />
      )}
    </div>
  );
};
