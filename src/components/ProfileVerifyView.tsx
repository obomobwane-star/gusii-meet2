import React, { useEffect, useState } from 'react';
import { BadgeCheck, ShieldCheck, Check, LogOut, AlertCircle, MapPin, PawPrint, Clock } from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { IdType, PetSpecies, PhotoPost, Profile, UserPrivate, Verification } from '../types';
import { generateShortCode, HERO_IMAGE, PET_TRAIT_OPTIONS } from '../constants';
import { SafeImage } from './SafeImage';
import { GalleryMediaPicker } from './GalleryMediaPicker';

interface ProfileVerifyViewProps {
  currentUserProfile: Profile;
  onProfileUpdated: (updated: Profile) => void;
  onSignOut: () => void;
}

type ProfileTab = 'about' | 'photos' | 'edit' | 'verify';

export const ProfileVerifyView: React.FC<ProfileVerifyViewProps> = ({
  currentUserProfile,
  onProfileUpdated,
  onSignOut,
}) => {
  const [tab, setTab] = useState<ProfileTab>(
    currentUserProfile.verificationStatus === 'approved' ? 'about' : 'verify'
  );
  const [verification, setVerification] = useState<Verification | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivate | null>(null);
  const [myPosts, setMyPosts] = useState<PhotoPost[]>([]);
  const [poseCode] = useState(() => generateShortCode('GM', 4));

  // Editable Profile fields
  const [displayName, setDisplayName] = useState(currentUserProfile.displayName);
  const [city, setCity] = useState(currentUserProfile.city);
  const [neighborhood, setNeighborhood] = useState(currentUserProfile.neighborhood || '');
  const [preferredTimes, setPreferredTimes] = useState(currentUserProfile.preferredTimes);
  const [favoriteSpot, setFavoriteSpot] = useState(currentUserProfile.favoriteSpot || '');
  const [bio, setBio] = useState(currentUserProfile.bio);
  const [primaryPhotoUrl, setPrimaryPhotoUrl] = useState(currentUserProfile.primaryPhotoUrl);
  const [petName, setPetName] = useState(currentUserProfile.petName);
  const [petSpecies, setPetSpecies] = useState<PetSpecies>(currentUserProfile.petSpecies);
  const [petBreed, setPetBreed] = useState(currentUserProfile.petBreed);
  const [petAge, setPetAge] = useState(currentUserProfile.petAge);
  const [petPersonality, setPetPersonality] = useState<string[]>(currentUserProfile.petPersonality);
  const [petBio, setPetBio] = useState(currentUserProfile.petBio || '');
  const [petVaccinated, setPetVaccinated] = useState(currentUserProfile.petVaccinated);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Verification submission fields
  const [idType, setIdType] = useState<IdType>('drivers_license');
  const [idLast4, setIdLast4] = useState('');
  const [verNotes, setVerNotes] = useState('');
  const [petPhotoConfirmed, setPetPhotoConfirmed] = useState(true);
  const [ageConfirmed, setAgeConfirmed] = useState(true);
  const [safetyPledge, setSafetyPledge] = useState(false);
  const [submittingVerify, setSubmittingVerify] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const loadData = async () => {
      try {
        const [vSnap, pSnap, postsSnap] = await Promise.all([
          getDoc(doc(db, 'verifications', currentUserProfile.userId)),
          getDoc(doc(db, 'userPrivate', currentUserProfile.userId)),
          getDocs(
            query(
              collection(db, 'posts'),
              where('authorId', '==', currentUserProfile.userId),
              limit(20)
            )
          ),
        ]);
        if (vSnap.exists()) setVerification(vSnap.data() as Verification);
        if (pSnap.exists()) setPrivateInfo(pSnap.data() as UserPrivate);
        setMyPosts(postsSnap.docs.map((d) => d.data() as PhotoPost));
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `verifications/${currentUserProfile.userId}`);
      }
    };
    loadData();
  }, [currentUserProfile.userId]);

  const toggleTrait = (trait: string) => {
    setPetPersonality((prev) => {
      if (prev.includes(trait)) return prev.filter((t) => t !== trait);
      if (prev.length >= 6) return prev;
      return [...prev, trait];
    });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    if (petPersonality.length < 1) {
      setError('Select at least one personality trait.');
      return;
    }
    if (!primaryPhotoUrl.startsWith('/src/assets/images/') && !primaryPhotoUrl.startsWith('https://')) {
      setError('Primary photo URL must be a preset or start with https://');
      return;
    }
    setSavingProfile(true);
    try {
      const updates = {
        displayName: displayName.trim().slice(0, 60),
        city: city.trim().slice(0, 80),
        neighborhood: neighborhood.trim().slice(0, 80),
        preferredTimes: preferredTimes.trim().slice(0, 100),
        favoriteSpot: favoriteSpot.trim().slice(0, 100),
        bio: bio.trim().slice(0, 500),
        primaryPhotoUrl: primaryPhotoUrl.trim().slice(0, 1000),
        petName: petName.trim().slice(0, 50),
        petSpecies,
        petBreed: petBreed.trim().slice(0, 80),
        petAge: petAge.trim().slice(0, 30),
        petPersonality: petPersonality.slice(0, 6),
        petBio: petBio.trim().slice(0, 400),
        petVaccinated,
        updatedAt: serverTimestamp(),
      };
      await updateDoc(doc(db, 'profiles', currentUserProfile.userId), updates);
      onProfileUpdated({
        ...currentUserProfile,
        ...updates,
        updatedAt: currentUserProfile.updatedAt,
      });
      setSavingProfile(false);
      setMessage('Profile updated.');
    } catch (err) {
      setSavingProfile(false);
      setError('Could not update profile.');
      handleFirestoreError(err, OperationType.UPDATE, `profiles/${currentUserProfile.userId}`);
    }
  };

  const handleSubmitVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    if (!/^[a-zA-Z0-9]{4}$/.test(idLast4.trim())) {
      setError('Enter the last 4 alphanumeric characters of your ID.');
      return;
    }
    if (!petPhotoConfirmed || !ageConfirmed || !safetyPledge) {
      setError('Please confirm all three verification safety attestations.');
      return;
    }

    setSubmittingVerify(true);
    const uid = currentUserProfile.userId;
    try {
      const batch = writeBatch(db);
      const vRef = doc(db, 'verifications', uid);
      if (verification) {
        batch.update(vRef, {
          displayName: currentUserProfile.displayName.slice(0, 60),
          gender: currentUserProfile.gender,
          idType,
          idLast4: idLast4.trim().toUpperCase(),
          poseCode: poseCode.slice(0, 12),
          petPhotoConfirmed: true,
          ageConfirmed: true,
          safetyPledgeAccepted: true,
          ...(verNotes.trim() ? { notes: verNotes.trim().slice(0, 400) } : {}),
          status: 'pending',
          submittedAt: serverTimestamp(),
        });
      } else {
        batch.set(vRef, {
          userId: uid,
          displayName: currentUserProfile.displayName.slice(0, 60),
          gender: currentUserProfile.gender,
          idType,
          idLast4: idLast4.trim().toUpperCase(),
          poseCode: poseCode.slice(0, 12),
          petPhotoConfirmed: true,
          ageConfirmed: true,
          safetyPledgeAccepted: true,
          ...(verNotes.trim() ? { notes: verNotes.trim().slice(0, 400) } : {}),
          status: 'pending',
          submittedAt: serverTimestamp(),
        });
      }
      if (
        currentUserProfile.verificationStatus === 'unverified' ||
        currentUserProfile.verificationStatus === 'rejected'
      ) {
        batch.update(doc(db, 'profiles', uid), {
          verificationStatus: 'pending',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      const refreshed: Verification = {
        userId: uid,
        displayName: currentUserProfile.displayName,
        gender: currentUserProfile.gender,
        idType,
        idLast4: idLast4.trim().toUpperCase(),
        poseCode,
        petPhotoConfirmed: true,
        ageConfirmed: true,
        safetyPledgeAccepted: true,
        notes: verNotes.trim(),
        status: 'pending',
      };
      setVerification(refreshed);
      onProfileUpdated({ ...currentUserProfile, verificationStatus: 'pending' });
      setSubmittingVerify(false);
      setMessage('Verification submitted for admin approval.');
    } catch (err) {
      setSubmittingVerify(false);
      setError('Could not submit verification request.');
      handleFirestoreError(err, OperationType.WRITE, `verifications/${uid}`);
    }
  };

  return (
    <div className="pb-10">
      {/* Classic Facebook-Style Cover Banner & Profile Header */}
      <div className="bg-white border-b border-[#E4E6EB] shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
        <div className="max-w-5xl mx-auto">
          {/* Cover Photo */}
          <div className="relative h-48 sm:h-72 lg:h-80 w-full sm:rounded-b-xl overflow-hidden bg-[#E4E6EB]">
            <SafeImage
              src={HERO_IMAGE}
              alt="Gusii Meet cover photo"
              className="w-full h-full object-cover object-center"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent" />
          </div>

          {/* Overlapping Profile Avatar + Name + Buttons */}
          <div className="px-5 sm:px-8 pb-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 -mt-14 sm:-mt-16 mb-4 relative z-10">
              <div className="flex flex-col sm:flex-row sm:items-end gap-4">
                <div className="w-28 h-28 sm:w-36 sm:h-36 rounded-full overflow-hidden border-4 border-white shadow-md bg-[#E4E6EB] shrink-0">
                  <SafeImage
                    src={currentUserProfile.primaryPhotoUrl}
                    alt={currentUserProfile.displayName}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="sm:pb-2">
                  <h1 className="text-2xl sm:text-3xl font-bold text-[#050505] flex items-center gap-2">
                    <span>{currentUserProfile.displayName}</span>
                    {currentUserProfile.verificationStatus === 'approved' && (
                      <BadgeCheck className="w-6 h-6 text-[#1877F2] shrink-0" />
                    )}
                  </h1>
                  <p className="text-sm text-[#65676B] font-medium">
                    {currentUserProfile.age} · {currentUserProfile.petName} ({currentUserProfile.petBreed}) · {currentUserProfile.city}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:pb-2">
                <button
                  onClick={() => setTab('verify')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-bold rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {currentUserProfile.verificationStatus === 'approved' ? 'Verified' : 'Verify profile'}
                </button>
                <button
                  onClick={() => setTab('edit')}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-[#E4E6EB] hover:bg-[#D8DADF] text-[#050505] cursor-pointer"
                >
                  Edit profile
                </button>
                <button
                  onClick={onSignOut}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#65676B] cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  Sign out
                </button>
              </div>
            </div>

            {/* Horizontal Facebook Profile Tabs */}
            <div className="flex items-center gap-1 border-t border-[#E4E6EB] pt-1 overflow-x-auto">
              {(
                [
                  ['about', 'About'],
                  ['photos', `Photos (${myPosts.length})`],
                  ['edit', 'Edit & Pet'],
                  ['verify', 'Verification'],
                ] as [ProfileTab, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setTab(key)}
                  className={`relative px-4 py-3 text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer rounded-lg ${
                    tab === key
                      ? 'text-[#1877F2]'
                      : 'text-[#65676B] hover:bg-[#F0F2F5]'
                  }`}
                >
                  {label}
                  {tab === key && (
                    <span className="absolute bottom-0 inset-x-2 h-[3px] bg-[#1877F2] rounded-t-full" />
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Main Profile Body */}
      <div className="max-w-5xl mx-auto px-4 sm:px-6 mt-5 space-y-4">
        {message && (
          <div className="text-xs font-medium text-[#1877F2] bg-[#E7F3FF] border border-[#1877F2]/20 px-4 py-3 rounded-xl">
            {message}
          </div>
        )}
        {error && (
          <div className="text-xs font-medium text-[#D92D20] bg-[#FEE4E2] px-4 py-3 rounded-xl">
            {error}
          </div>
        )}

        {tab === 'about' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 bg-white rounded-xl border border-[#E4E6EB] p-5 space-y-4">
              <h2 className="text-lg font-bold text-[#050505]">Intro</h2>
              <p className="text-sm text-[#050505] leading-relaxed">{currentUserProfile.bio}</p>
              <div className="space-y-2.5 pt-2 border-t border-[#E4E6EB] text-sm text-[#050505]">
                <p className="flex items-center gap-2.5">
                  <MapPin className="w-4 h-4 text-[#65676B]" />
                  <span>
                    Lives in <strong>{currentUserProfile.city}</strong>
                    {currentUserProfile.neighborhood ? ` (${currentUserProfile.neighborhood})` : ''}
                  </span>
                </p>
                <p className="flex items-center gap-2.5">
                  <PawPrint className="w-4 h-4 text-[#65676B]" />
                  <span>
                    {currentUserProfile.petName} · {currentUserProfile.petBreed} ({currentUserProfile.petAge})
                  </span>
                </p>
                <p className="flex items-center gap-2.5">
                  <Clock className="w-4 h-4 text-[#65676B]" />
                  <span>{currentUserProfile.preferredTimes}</span>
                </p>
                <p className="flex items-center gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-[#1877F2]" />
                  <span>
                    Status: <strong className="capitalize">{currentUserProfile.verificationStatus}</strong>
                  </span>
                </p>
              </div>
              {privateInfo && (
                <div className="pt-3 border-t border-[#E4E6EB] text-xs text-[#65676B] space-y-1">
                  <p className="font-semibold text-[#050505]">Private account details</p>
                  <p>Email: {privateInfo.email}</p>
                  <p className="font-mono tabular-nums">DOB: {privateInfo.dateOfBirth}</p>
                  <p className="text-[11px]">Hidden from public discovery.</p>
                </div>
              )}
            </div>

            <div className="lg:col-span-7 bg-white rounded-xl border border-[#E4E6EB] p-5 space-y-4">
              <h2 className="text-lg font-bold text-[#050505]">Pet personality & details</h2>
              <p className="text-sm text-[#050505]">
                Traits: <span className="text-[#65676B]">{currentUserProfile.petPersonality.join(' · ')}</span>
              </p>
              {currentUserProfile.petBio && (
                <p className="text-sm text-[#65676B] leading-relaxed">{currentUserProfile.petBio}</p>
              )}
              <div className="aspect-[4/3] rounded-xl overflow-hidden border border-[#E4E6EB] bg-[#F0F2F5]">
                <SafeImage
                  src={currentUserProfile.primaryPhotoUrl}
                  alt={`${currentUserProfile.displayName} with ${currentUserProfile.petName}`}
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        )}

        {tab === 'photos' && (
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
            <h2 className="text-lg font-bold text-[#050505] mb-4">Your posted photos & videos</h2>
            {myPosts.length === 0 ? (
              <p className="text-sm text-[#65676B] py-8 text-center">
                No feed posts yet. Head to the Feed tab to post your first photo or video!
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {myPosts.map((p) => (
                  <div
                    key={p.postId}
                    className="aspect-[3/4] rounded-xl overflow-hidden border border-[#E4E6EB] bg-[#1C1E21]"
                  >
                    {p.mediaType === 'video' && p.videoUrl ? (
                      <video
                        src={p.videoUrl}
                        poster={p.thumbnailUrl}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <SafeImage src={p.photoUrl} alt={p.caption} className="w-full h-full object-cover" />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'edit' && (
          <form onSubmit={handleSaveProfile} className="bg-white rounded-xl border border-[#E4E6EB] p-6 space-y-5">
            <h2 className="text-lg font-bold text-[#050505]">Edit owner & pet portrait</h2>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-5">
              <div className="sm:col-span-4 space-y-2.5">
                <div className="aspect-[3/4] rounded-xl overflow-hidden border border-[#E4E6EB] bg-[#F0F2F5]">
                  <SafeImage src={primaryPhotoUrl} alt={displayName} className="w-full h-full object-cover" />
                </div>
              </div>

              <div className="sm:col-span-8 space-y-3">
                <GalleryMediaPicker
                  uid={currentUserProfile.userId}
                  folder="profiles"
                  mode="photo"
                  value={{ url: primaryPhotoUrl, mediaType: 'photo' }}
                  onChange={(next) => {
                    if (next?.url) setPrimaryPhotoUrl(next.url);
                  }}
                  compact
                  showPresets
                  uploadingStateChange={setUploadingPhoto}
                  label="Upload a fresh photo from your gallery or camera"
                />
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={60}
                  placeholder="Display name"
                  className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] rounded-lg"
                />
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    maxLength={80}
                    placeholder="City"
                    className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] rounded-lg"
                  />
                  <input
                    type="text"
                    value={neighborhood}
                    onChange={(e) => setNeighborhood(e.target.value)}
                    maxLength={80}
                    placeholder="Neighborhood"
                    className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={preferredTimes}
                    onChange={(e) => setPreferredTimes(e.target.value)}
                    maxLength={100}
                    placeholder="Preferred meetup times"
                    className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] rounded-lg"
                  />
                  <input
                    type="text"
                    value={favoriteSpot}
                    onChange={(e) => setFavoriteSpot(e.target.value)}
                    maxLength={100}
                    placeholder="Favorite park/cafe"
                    className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] rounded-lg"
                  />
                </div>
                <textarea
                  rows={3}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  maxLength={500}
                  placeholder="About you..."
                  className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] rounded-lg resize-none"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-[#E4E6EB] grid grid-cols-2 sm:grid-cols-4 gap-3">
              <input
                type="text"
                value={petName}
                onChange={(e) => setPetName(e.target.value)}
                maxLength={50}
                placeholder="Pet name"
                className="w-full px-3 py-2 text-sm bg-[#F0F2F5] rounded-lg"
              />
              <select
                value={petSpecies}
                onChange={(e) => setPetSpecies(e.target.value as PetSpecies)}
                className="w-full px-3 py-2 text-sm bg-[#F0F2F5] rounded-lg"
              >
                <option value="dog">Dog</option>
                <option value="cat">Cat</option>
                <option value="rabbit">Rabbit</option>
                <option value="bird">Bird</option>
                <option value="other">Other</option>
              </select>
              <input
                type="text"
                value={petBreed}
                onChange={(e) => setPetBreed(e.target.value)}
                maxLength={80}
                placeholder="Breed"
                className="w-full px-3 py-2 text-sm bg-[#F0F2F5] rounded-lg"
              />
              <input
                type="text"
                value={petAge}
                onChange={(e) => setPetAge(e.target.value)}
                maxLength={30}
                placeholder="Pet age"
                className="w-full px-3 py-2 text-sm bg-[#F0F2F5] rounded-lg"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PET_TRAIT_OPTIONS.map((trait) => {
                const selected = petPersonality.includes(trait);
                return (
                  <button
                    type="button"
                    key={trait}
                    onClick={() => toggleTrait(trait)}
                    className={`px-3 py-1 text-xs font-medium rounded-full cursor-pointer ${
                      selected
                        ? 'bg-[#1877F2] text-white'
                        : 'bg-[#F0F2F5] text-[#65676B]'
                    }`}
                  >
                    {trait}
                  </button>
                );
              })}
            </div>

            <textarea
              rows={2}
              value={petBio}
              onChange={(e) => setPetBio(e.target.value)}
              maxLength={400}
              placeholder="Pet personality note..."
              className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] rounded-lg resize-none"
            />

            <div className="flex items-center justify-between pt-2">
              <label className="flex items-center gap-2 text-xs text-[#050505] cursor-pointer">
                <input
                  type="checkbox"
                  checked={petVaccinated}
                  onChange={(e) => setPetVaccinated(e.target.checked)}
                  className="w-4 h-4 accent-[#1877F2]"
                />
                Vaccinations up to date
              </label>
              <button
                type="submit"
                disabled={savingProfile || uploadingPhoto}
                className="px-5 py-2.5 text-sm font-bold rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white disabled:opacity-50 cursor-pointer"
              >
                {uploadingPhoto ? 'Uploading photo...' : savingProfile ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </form>
        )}

        {tab === 'verify' && (
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-6 max-w-2xl">
            <div className="flex items-center gap-2.5 mb-2">
              <ShieldCheck className="w-5 h-5 text-[#1877F2]" />
              <h2 className="text-lg font-bold text-[#050505]">
                Identity verification (men & women)
              </h2>
            </div>
            <p className="text-xs text-[#65676B] leading-relaxed mb-5">
              Both women and men verify their profile for community safety. Only administrators review submission details and approve the blue verified badge.
            </p>

            {currentUserProfile.verificationStatus === 'approved' ? (
              <div className="p-4 rounded-xl bg-[#E7F3FF] border border-[#1877F2]/20 text-sm">
                <div className="flex items-center gap-2 font-bold text-[#1877F2] mb-1">
                  <Check className="w-4 h-4" />
                  Verified & approved by admin
                </div>
                <p className="text-xs text-[#65676B]">
                  Your blue checkmark badge is live across Gusii Meet.
                </p>
                {verification?.adminNote && (
                  <p className="text-xs text-[#050505] mt-2">Reviewer note: {verification.adminNote}</p>
                )}
              </div>
            ) : (
              <form onSubmit={handleSubmitVerification} className="space-y-4">
                {verification?.status === 'pending' && (
                  <div className="p-3.5 rounded-lg bg-[#FEF3C7] text-xs text-[#92400E]">
                    Pending admin review (pose code <span className="font-mono font-semibold">{verification.poseCode}</span>).
                  </div>
                )}
                {verification?.status === 'rejected' && (
                  <div className="p-3.5 rounded-lg bg-[#FEE4E2] text-xs text-[#D92D20] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Declined: {verification.adminNote || 'Please resubmit with accurate details.'}
                    </span>
                  </div>
                )}

                <div className="p-3 rounded-lg bg-[#F0F2F5] flex items-center justify-between text-xs">
                  <span className="text-[#65676B]">Verification pose code</span>
                  <span className="font-mono font-bold text-[#050505]">{poseCode}</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#65676B] mb-1">ID type</label>
                    <select
                      value={idType}
                      onChange={(e) => setIdType(e.target.value as IdType)}
                      className="w-full px-3 py-2 text-sm bg-[#F0F2F5] rounded-lg"
                    >
                      <option value="drivers_license">Driver’s license</option>
                      <option value="passport">Passport</option>
                      <option value="national_id">National ID</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#65676B] mb-1">Last 4 digits</label>
                    <input
                      type="text"
                      value={idLast4}
                      onChange={(e) => setIdLast4(e.target.value.slice(0, 4))}
                      maxLength={4}
                      placeholder="A1B2"
                      required
                      className="w-full px-3 py-2 text-sm font-mono bg-[#F0F2F5] rounded-lg uppercase"
                    />
                  </div>
                </div>

                <textarea
                  rows={2}
                  value={verNotes}
                  onChange={(e) => setVerNotes(e.target.value)}
                  maxLength={400}
                  placeholder="Optional note for admin reviewer..."
                  className="w-full px-3 py-2 text-sm bg-[#F0F2F5] rounded-lg resize-none"
                />

                <div className="space-y-2 text-xs text-[#050505]">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input type="checkbox" checked={ageConfirmed} onChange={(e) => setAgeConfirmed(e.target.checked)} className="mt-0.5 accent-[#1877F2]" />
                    <span>I confirm I am 18+ ({currentUserProfile.age} yrs).</span>
                  </label>
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input type="checkbox" checked={petPhotoConfirmed} onChange={(e) => setPetPhotoConfirmed(e.target.checked)} className="mt-0.5 accent-[#1877F2]" />
                    <span>My primary photo features my pet prominently alongside me.</span>
                  </label>
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input type="checkbox" checked={safetyPledge} onChange={(e) => setSafetyPledge(e.target.checked)} className="mt-0.5 accent-[#1877F2]" />
                    <span>I agree to Gusii Meet safety and public meetup guidelines.</span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={submittingVerify}
                  className="w-full py-2.5 px-4 text-sm font-bold rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white disabled:opacity-50 cursor-pointer"
                >
                  {submittingVerify
                    ? 'Submitting...'
                    : verification
                      ? 'Resubmit for admin approval'
                      : 'Submit for admin approval'}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
