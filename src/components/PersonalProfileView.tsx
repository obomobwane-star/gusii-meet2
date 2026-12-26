import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  Calendar,
  Camera,
  Check,
  Clock,
  Flag,
  Heart,
  Headphones,
  ImagePlus,
  LogOut,
  MapPin,
  MessageCircle,
  MessageSquare,
  PawPrint,
  Phone,
  PhoneOff,
  Lock,
  ShieldCheck,
  ThumbsUp,
  Trash2,
  Users,
  Video,
  X,
  Upload,
  Loader2,
  ScanLine,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  IdType,
  Match,
  PetSpecies,
  PhotoPost,
  Profile,
  UserPrivate,
  Verification,
} from '../types';
import {
  buildMatchId,
  CHAT_UNLOCK_KES,
  formatRelativeTime,
  generateShortCode,
  HERO_IMAGE,
  isUnlockActive,
  PET_TRAIT_OPTIONS,
} from '../constants';
import { SafeImage } from './SafeImage';
import { GalleryMediaPicker, SelectedMediaValue } from './GalleryMediaPicker';
import { BookMeModal } from './BookMeModal';
import { ReportModal } from './ReportModal';
import { ChatUnlockModal } from './ChatUnlockModal';
import { findPhoneLeakError, maskPhoneNumbers } from '../lib/phoneGuard';
import { getPresenceInfo } from '../lib/presence';

interface IdScanResult {
  isValidIdDocument: boolean;
  detectedIdType: IdType | 'unknown';
  fullName: string;
  dateOfBirth: string;
  computedAge: number | null;
  isOver18: boolean | null;
  idLast4: string;
  nameMatches: boolean | null;
  confidence: 'high' | 'medium' | 'low';
  warnings: string[];
}

function readAndCompressIdImage(file: File): Promise<{ dataUrl: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const src = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Selected file is not a readable image.'));
      img.onload = () => {
        const maxDim = 1600;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: src, mimeType: file.type || 'image/jpeg' });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.86);
        resolve({ dataUrl: compressed, mimeType: 'image/jpeg' });
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

interface PersonalProfileViewProps {
  currentUserProfile: Profile;
  targetUserId: string;
  isAdmin: boolean;
  initialTab?: ProfileTab;
  onProfileUpdated: (updated: Profile) => void;
  onOpenMemberProfile: (userId: string) => void;
  onOpenMatchChat: (match: Match) => void;
  onBack?: () => void;
  onSignOut: () => void;
}

type ProfileTab = 'posts' | 'about' | 'photos' | 'videos' | 'members' | 'edit' | 'verify';

export const PersonalProfileView: React.FC<PersonalProfileViewProps> = ({
  currentUserProfile,
  targetUserId,
  isAdmin,
  initialTab,
  onProfileUpdated,
  onOpenMemberProfile,
  onOpenMatchChat,
  onBack,
  onSignOut,
}) => {
  const isOwnProfile = targetUserId === currentUserProfile.userId;

  const [profile, setProfile] = useState<Profile | null>(
    isOwnProfile ? currentUserProfile : null
  );
  const [loadingProfile, setLoadingProfile] = useState(!isOwnProfile);
  const [posts, setPosts] = useState<PhotoPost[]>([]);
  const [members, setMembers] = useState<Profile[]>([]);
  const [likedPostIds, setLikedPostIds] = useState<Set<string>>(new Set());
  const [existingMatch, setExistingMatch] = useState<Match | null>(null);
  const [alreadyLikedMember, setAlreadyLikedMember] = useState(false);

  const [tab, setTab] = useState<ProfileTab>(isOwnProfile && initialTab ? initialTab : 'posts');
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOwnProfile && initialTab) {
      setTab(initialTab);
    }
  }, [isOwnProfile, initialTab]);

  // Quick modals for own cover / avatar upload
  const [showCoverModal, setShowCoverModal] = useState(false);
  const [coverDraft, setCoverDraft] = useState<SelectedMediaValue | null>(null);
  const [uploadingCover, setUploadingCover] = useState(false);

  const [showAvatarModal, setShowAvatarModal] = useState(false);
  const [avatarDraft, setAvatarDraft] = useState<SelectedMediaValue | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  // Timeline quick composer (own profile)
  const [showComposer, setShowComposer] = useState(false);
  const [composerMode, setComposerMode] = useState<'both' | 'photo' | 'video'>('both');
  const [postMedia, setPostMedia] = useState<SelectedMediaValue | null>(null);
  const [postCaption, setPostCaption] = useState('');
  const [postLocation, setPostLocation] = useState(currentUserProfile.favoriteSpot || currentUserProfile.city);
  const [uploadingPostMedia, setUploadingPostMedia] = useState(false);
  const [publishingPost, setPublishingPost] = useState(false);

  // Lightbox for photos tab, profile avatar, and cover photo
  const [lightboxPost, setLightboxPost] = useState<PhotoPost | null>(null);
  const [zoomImage, setZoomImage] = useState<{ url: string; caption: string } | null>(null);

  // Book / Report / Chat Unlock modals (other members)
  const [bookOpen, setBookOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [chatUnlockOpen, setChatUnlockOpen] = useState(false);
  const [chatUnlocked, setChatUnlocked] = useState(false);
  const [unlockedPhone, setUnlockedPhone] = useState('');
  const [connecting, setConnecting] = useState(false);

  // Own profile private info + paywalled contact card + verification
  const [verification, setVerification] = useState<Verification | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivate | null>(null);
  const [contactPhoneDraft, setContactPhoneDraft] = useState('');
  const [poseCode] = useState(() => generateShortCode('GM', 4));

  // Edit profile state (own profile)
  const [displayName, setDisplayName] = useState(currentUserProfile.displayName);
  const [city, setCity] = useState(currentUserProfile.city);
  const [neighborhood, setNeighborhood] = useState(currentUserProfile.neighborhood || '');
  const [preferredTimes, setPreferredTimes] = useState(currentUserProfile.preferredTimes);
  const [favoriteSpot, setFavoriteSpot] = useState(currentUserProfile.favoriteSpot || '');
  const [bio, setBio] = useState(currentUserProfile.bio);
  const [primaryPhotoUrl, setPrimaryPhotoUrl] = useState(currentUserProfile.primaryPhotoUrl);
  const [coverPhotoUrl, setCoverPhotoUrl] = useState(currentUserProfile.coverPhotoUrl || HERO_IMAGE);
  const [petName, setPetName] = useState(currentUserProfile.petName);
  const [petSpecies, setPetSpecies] = useState<PetSpecies>(currentUserProfile.petSpecies);
  const [petBreed, setPetBreed] = useState(currentUserProfile.petBreed);
  const [petAge, setPetAge] = useState(currentUserProfile.petAge);
  const [petPersonality, setPetPersonality] = useState<string[]>(currentUserProfile.petPersonality);
  const [petBio, setPetBio] = useState(currentUserProfile.petBio || '');
  const [petVaccinated, setPetVaccinated] = useState(currentUserProfile.petVaccinated);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingEditPhoto, setUploadingEditPhoto] = useState(false);

  // Verification form state
  const [idType, setIdType] = useState<IdType>('national_id');
  const [idLast4, setIdLast4] = useState('');
  const [verNotes, setVerNotes] = useState('');
  const [selfieDraft, setSelfieDraft] = useState<SelectedMediaValue | null>(null);
  const [uploadingSelfie, setUploadingSelfie] = useState(false);
  const [petPhotoConfirmed, setPetPhotoConfirmed] = useState(true);
  const [ageConfirmed, setAgeConfirmed] = useState(true);
  const [safetyPledge, setSafetyPledge] = useState(false);
  const [submittingVerify, setSubmittingVerify] = useState(false);
  const [idPreviewUrl, setIdPreviewUrl] = useState('');
  const [scanningId, setScanningId] = useState(false);
  const [idScanError, setIdScanError] = useState('');
  const [idScanResult, setIdScanResult] = useState<IdScanResult | null>(null);

  // Sync own profile edits when parent updates
  useEffect(() => {
    if (isOwnProfile) {
      setProfile(currentUserProfile);
      setDisplayName(currentUserProfile.displayName);
      setCity(currentUserProfile.city);
      setNeighborhood(currentUserProfile.neighborhood || '');
      setPreferredTimes(currentUserProfile.preferredTimes);
      setFavoriteSpot(currentUserProfile.favoriteSpot || '');
      setBio(currentUserProfile.bio);
      setPrimaryPhotoUrl(currentUserProfile.primaryPhotoUrl);
      setCoverPhotoUrl(currentUserProfile.coverPhotoUrl || HERO_IMAGE);
      setPetName(currentUserProfile.petName);
      setPetSpecies(currentUserProfile.petSpecies);
      setPetBreed(currentUserProfile.petBreed);
      setPetAge(currentUserProfile.petAge);
      setPetPersonality(currentUserProfile.petPersonality);
      setPetBio(currentUserProfile.petBio || '');
      setPetVaccinated(currentUserProfile.petVaccinated);
    }
  }, [isOwnProfile, currentUserProfile]);

  const loadAll = async () => {
    setError('');
    setLoadingProfile(!isOwnProfile);
    setTab((prev) => (!isOwnProfile && (prev === 'edit' || prev === 'verify') ? 'posts' : prev));

    try {
      const targetPromise = isOwnProfile
        ? Promise.resolve(null)
        : getDoc(doc(db, 'profiles', targetUserId));

      const postsQuery = isOwnProfile
        ? query(collection(db, 'posts'), where('authorId', '==', targetUserId), limit(30))
        : query(
            collection(db, 'posts'),
            where('authorId', '==', targetUserId),
            where('visibility', '==', 'public'),
            limit(30)
          );

      const [targetSnap, postsSnap, membersSnap] = await Promise.all([
        targetPromise,
        getDocs(postsQuery),
        getDocs(query(collection(db, 'profiles'), where('accountStatus', '==', 'active'), limit(24))),
      ]);

      if (!isOwnProfile) {
        if (targetSnap && targetSnap.exists()) {
          setProfile(targetSnap.data() as Profile);
        } else {
          setProfile(null);
        }
      }

      const postList = postsSnap.docs.map((d) => d.data() as PhotoPost);
      postList.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setPosts(postList);

      const likedSet = new Set<string>();
      await Promise.all(
        postList.slice(0, 15).map(async (p) => {
          const likeSnap = await getDoc(
            doc(db, 'posts', p.postId, 'likes', currentUserProfile.userId)
          );
          if (likeSnap.exists()) likedSet.add(p.postId);
        })
      );
      setLikedPostIds(likedSet);

      const memberList = membersSnap.docs
        .map((d) => d.data() as Profile)
        .filter((m) => m.userId !== targetUserId);
      setMembers(memberList);

      if (isOwnProfile) {
        const [vSnap, pSnap, cSnap] = await Promise.all([
          getDoc(doc(db, 'verifications', targetUserId)),
          getDoc(doc(db, 'userPrivate', targetUserId)),
          getDoc(doc(db, 'contactCards', targetUserId)),
        ]);
        if (vSnap.exists()) {
          const vd = vSnap.data() as Verification;
          setVerification(vd);
          if (vd.selfiePhotoUrl) {
            setSelfieDraft({ url: vd.selfiePhotoUrl, mediaType: 'photo' });
          }
        }
        if (pSnap.exists()) {
          const pd = pSnap.data() as UserPrivate;
          setPrivateInfo(pd);
          setContactPhoneDraft(cSnap.exists() ? String(cSnap.data().phone || '') : pd.phone || '');
        } else if (cSnap.exists()) {
          setContactPhoneDraft(String(cSnap.data().phone || ''));
        }
      } else {
        const matchId = buildMatchId(currentUserProfile.userId, targetUserId);
        const [mSnap, sSnap, uSnap, reverseUSnap] = await Promise.all([
          getDoc(doc(db, 'matches', matchId)),
          getDoc(doc(db, 'swipes', `${currentUserProfile.userId}_${targetUserId}`)),
          getDoc(doc(db, 'chatUnlocks', `${currentUserProfile.userId}_${targetUserId}`)),
          getDoc(doc(db, 'chatUnlocks', `${targetUserId}_${currentUserProfile.userId}`)),
        ]);
        setExistingMatch(mSnap.exists() ? (mSnap.data() as Match) : null);
        setAlreadyLikedMember(
          sSnap.exists() && (sSnap.data().action === 'like' || sSnap.data().action === 'super')
        );
        const targetIsSupport = Boolean(
          targetSnap && targetSnap.exists() && (targetSnap.data() as Profile).isSupport
        );
        const unlocked =
          isAdmin ||
          Boolean(currentUserProfile.isSupport) ||
          targetIsSupport ||
                    (uSnap.exists() && isUnlockActive(uSnap.data() as { status: string; expiresAt?: Timestamp })) ||
          (reverseUSnap.exists() && isUnlockActive(reverseUSnap.data() as { status: string; expiresAt?: Timestamp }));
        setChatUnlocked(unlocked);
        if (unlocked) {
          try {
            const cSnap = await getDoc(doc(db, 'contactCards', targetUserId));
            setUnlockedPhone(cSnap.exists() ? String(cSnap.data().phone || '') : '');
          } catch {
            setUnlockedPhone('');
          }
        } else {
          setUnlockedPhone('');
        }
      }
      setLoadingProfile(false);
    } catch (err) {
      setLoadingProfile(false);
      handleFirestoreError(err, OperationType.GET, `profiles/${targetUserId}`);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetUserId, currentUserProfile.userId]);

  const photoPosts = useMemo(() => posts.filter((p) => p.mediaType !== 'video'), [posts]);
  const videoPosts = useMemo(() => posts.filter((p) => p.mediaType === 'video' && p.videoUrl), [posts]);

  const saveQuickPhoto = async (field: 'coverPhotoUrl' | 'primaryPhotoUrl', url: string) => {
    try {
      const safeUrl = url.trim().slice(0, 1000);
      await updateDoc(doc(db, 'profiles', currentUserProfile.userId), {
        [field]: safeUrl,
        updatedAt: serverTimestamp(),
      });
      const updated = { ...currentUserProfile, [field]: safeUrl };
      setProfile(updated);
      onProfileUpdated(updated);
      setToast(field === 'coverPhotoUrl' ? 'Cover photo updated.' : 'Profile photo updated.');
      setShowCoverModal(false);
      setShowAvatarModal(false);
      setCoverDraft(null);
      setAvatarDraft(null);
    } catch (err) {
      setError('Could not update photo.');
      handleFirestoreError(err, OperationType.UPDATE, `profiles/${currentUserProfile.userId}`);
    }
  };

  const handlePublishTimelinePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!postMedia?.url || !postCaption.trim() || uploadingPostMedia) return;
    const leak = findPhoneLeakError({ Caption: postCaption, Location: postLocation });
    if (leak) {
      setError(leak);
      return;
    }
    setError('');
    setPublishingPost(true);
    const postId = `post_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const isVideo = postMedia.mediaType === 'video';
    try {
      await setDoc(doc(db, 'posts', postId), {
        postId,
        authorId: currentUserProfile.userId,
        authorName: currentUserProfile.displayName.slice(0, 60),
        authorPhoto: currentUserProfile.primaryPhotoUrl.slice(0, 1000),
        authorVerified: currentUserProfile.verificationStatus === 'approved',
        photoUrl: isVideo ? currentUserProfile.primaryPhotoUrl.slice(0, 1000) : postMedia.url.slice(0, 1000),
        mediaType: postMedia.mediaType,
        ...(isVideo
          ? {
              videoUrl: postMedia.url.slice(0, 1000),
              thumbnailUrl: currentUserProfile.primaryPhotoUrl.slice(0, 1000),
              ...(postMedia.durationSec !== undefined ? { durationSec: postMedia.durationSec } : {}),
            }
          : {}),
        caption: postCaption.trim().slice(0, 600),
        petTag: `${currentUserProfile.petName} · ${currentUserProfile.petBreed}`.slice(0, 80),
        ...(postLocation.trim() ? { location: postLocation.trim().slice(0, 100) } : {}),
        visibility: 'public',
        likesCount: 0,
        commentsCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setPostCaption('');
      setPostMedia(null);
      setShowComposer(false);
      setPublishingPost(false);
      setToast('Shared to your timeline.');
      await loadAll();
    } catch (err) {
      setPublishingPost(false);
      handleFirestoreError(err, OperationType.CREATE, `posts/${postId}`);
    }
  };

  const handleToggleLike = async (post: PhotoPost) => {
    const liked = likedPostIds.has(post.postId);
    const likeRef = doc(db, 'posts', post.postId, 'likes', currentUserProfile.userId);
    const postRef = doc(db, 'posts', post.postId);
    try {
      if (liked) {
        await deleteDoc(likeRef);
        await updateDoc(postRef, { likesCount: increment(-1), updatedAt: serverTimestamp() });
        setLikedPostIds((prev) => {
          const next = new Set(prev);
          next.delete(post.postId);
          return next;
        });
        setPosts((prev) =>
          prev.map((p) =>
            p.postId === post.postId ? { ...p, likesCount: Math.max(0, p.likesCount - 1) } : p
          )
        );
      } else {
        await setDoc(likeRef, { userId: currentUserProfile.userId, createdAt: serverTimestamp() });
        await updateDoc(postRef, { likesCount: increment(1), updatedAt: serverTimestamp() });
        setLikedPostIds((prev) => new Set(prev).add(post.postId));
        setPosts((prev) =>
          prev.map((p) => (p.postId === post.postId ? { ...p, likesCount: p.likesCount + 1 } : p))
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `posts/${post.postId}/likes`);
    }
  };

  const handleDeletePost = async (post: PhotoPost) => {
    try {
      await deleteDoc(doc(db, 'posts', post.postId));
      setPosts((prev) => prev.filter((p) => p.postId !== post.postId));
      setToast('Post removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `posts/${post.postId}`);
    }
  };

  const handleConnectMember = async () => {
    if (!profile || isOwnProfile || connecting) return;
    setConnecting(true);
    try {
      const swipeId = `${currentUserProfile.userId}_${profile.userId}`;
      await setDoc(doc(db, 'swipes', swipeId), {
        fromUserId: currentUserProfile.userId,
        toUserId: profile.userId,
        action: 'like',
        createdAt: serverTimestamp(),
      });
      setAlreadyLikedMember(true);

      let shouldMatch = profile.isSampleProfile;
      if (!shouldMatch) {
        const rev = await getDoc(doc(db, 'swipes', `${profile.userId}_${currentUserProfile.userId}`));
        if (rev.exists() && (rev.data().action === 'like' || rev.data().action === 'super')) {
          shouldMatch = true;
        }
      }

      if (shouldMatch) {
        const matchId = buildMatchId(currentUserProfile.userId, profile.userId);
        const existing = await getDoc(doc(db, 'matches', matchId));
        if (existing.exists()) {
          setExistingMatch(existing.data() as Match);
        } else {
          const isA = currentUserProfile.userId < profile.userId;
          const userA = isA ? currentUserProfile : profile;
          const userB = isA ? profile : currentUserProfile;
          const payload = {
            matchId,
            userAId: userA.userId,
            userBId: userB.userId,
            userAName: userA.displayName.slice(0, 60),
            userBName: userB.displayName.slice(0, 60),
            userAPhoto: userA.primaryPhotoUrl.slice(0, 1000),
            userBPhoto: userB.primaryPhotoUrl.slice(0, 1000),
            userAPet: `${userA.petName} · ${userA.petBreed}`.slice(0, 80),
            userBPet: `${userB.petName} · ${userB.petBreed}`.slice(0, 80),
            lastMessage: `Connected on ${profile.displayName}’s profile!`,
            lastMessageAt: serverTimestamp(),
            status: 'active',
            createdAt: serverTimestamp(),
          };
          await setDoc(doc(db, 'matches', matchId), payload);
          setExistingMatch({ ...payload, status: 'active' } as Match);
        }
        setToast(`Matched with ${profile.displayName}! You can message now.`);
      } else {
        setToast(`Liked ${profile.displayName}!`);
      }
      setConnecting(false);
    } catch (err) {
      setConnecting(false);
      handleFirestoreError(err, OperationType.WRITE, 'swipes');
    }
  };

  const ensureMatchAndOpenChat = async () => {
    if (!profile || isOwnProfile) return;
    if (existingMatch) {
      onOpenMatchChat(existingMatch);
      return;
    }
    const matchId = buildMatchId(currentUserProfile.userId, profile.userId);
    const isA = currentUserProfile.userId < profile.userId;
    const userA = isA ? currentUserProfile : profile;
    const userB = isA ? profile : currentUserProfile;
    const payload = {
      matchId,
      userAId: userA.userId,
      userBId: userB.userId,
      userAName: userA.displayName.slice(0, 60),
      userBName: userB.displayName.slice(0, 60),
      userAPhoto: userA.primaryPhotoUrl.slice(0, 1000),
      userBPhoto: userB.primaryPhotoUrl.slice(0, 1000),
      userAPet: `${userA.petName} · ${userA.petBreed}`.slice(0, 80),
      userBPet: `${userB.petName} · ${userB.petBreed}`.slice(0, 80),
      lastMessage: `24-hour chat unlocked with ${profile.displayName}!`,
      lastMessageAt: serverTimestamp(),
      status: 'active',
      createdAt: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'matches', matchId), payload);
      const matchObj = { ...payload, status: 'active' } as Match;
      setExistingMatch(matchObj);
      onOpenMatchChat(matchObj);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `matches/${matchId}`);
    }
  };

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
    setToast('');
    if (petPersonality.length < 1) {
      setError('Select at least one personality trait.');
      return;
    }
    if (!primaryPhotoUrl.startsWith('/src/assets/images/') && !primaryPhotoUrl.startsWith('https://')) {
      setError('Primary photo URL must be a gallery upload, preset, or start with https://');
      return;
    }
    const leak = findPhoneLeakError({
      'Display name': displayName,
      City: city,
      Neighborhood: neighborhood,
      'Preferred times': preferredTimes,
      'Favorite spot': favoriteSpot,
      Bio: bio,
      'Pet name': petName,
      'Pet breed': petBreed,
      'Pet note': petBio,
    });
    if (leak) {
      setError(leak);
      return;
    }
    const cleanPhone = contactPhoneDraft.trim();
    if (cleanPhone && !/^[0-9+\s\-()]{7,30}$/.test(cleanPhone)) {
      setError('Enter a valid phone number (digits, +, spaces, or dashes only).');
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
        coverPhotoUrl: (coverPhotoUrl.trim() || HERO_IMAGE).slice(0, 1000),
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
      if (cleanPhone) {
        await setDoc(doc(db, 'contactCards', currentUserProfile.userId), {
          userId: currentUserProfile.userId,
          phone: cleanPhone.slice(0, 30),
          updatedAt: serverTimestamp(),
        });
      } else {
        await deleteDoc(doc(db, 'contactCards', currentUserProfile.userId)).catch(() => {});
      }
      const merged = { ...currentUserProfile, ...updates, updatedAt: currentUserProfile.updatedAt };
      setProfile(merged);
      onProfileUpdated(merged);
      setSavingProfile(false);
      setToast('Profile updated.');
    } catch (err) {
      setSavingProfile(false);
      setError('Could not update profile.');
      handleFirestoreError(err, OperationType.UPDATE, `profiles/${currentUserProfile.userId}`);
    }
  };

  const handleIdFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setIdScanError('Please upload a JPG, PNG, or WebP photo of your ID document.');
      return;
    }
    setIdScanError('');
    setIdScanResult(null);
    setError('');
    setScanningId(true);

    try {
      const { dataUrl, mimeType } = await readAndCompressIdImage(file);
      setIdPreviewUrl(dataUrl);

      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        throw new Error('Please sign in again before scanning your ID.');
      }

      const response = await fetch('/api/verify/scan-id', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType,
          profileName: currentUserProfile.displayName,
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'Could not scan your ID photo right now.');
      }

      const result = payload as IdScanResult;
      setIdScanResult(result);

      if (
        result.detectedIdType === 'national_id' ||
        result.detectedIdType === 'passport' ||
        result.detectedIdType === 'drivers_license'
      ) {
        setIdType(result.detectedIdType);
      }
      if (result.idLast4 && /^[A-Z0-9]{4}$/.test(result.idLast4)) {
        setIdLast4(result.idLast4);
      }
      if (!result.isValidIdDocument) {
        setIdScanError('This photo does not clearly look like a government ID card. Try a clearer photo.');
      }
    } catch (err) {
      setIdScanError(
        err instanceof Error ? err.message : 'ID scan failed. Please try a clearer photo.'
      );
    } finally {
      setScanningId(false);
    }
  };

  const handleSubmitVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setToast('');
    if (idScanResult?.isOver18 === false) {
      setError('Detected date of birth is under 18. Gusii Meet is strictly for adults aged 18+.');
      return;
    }
    if (!/^[a-zA-Z0-9]{4}$/.test(idLast4.trim())) {
      setError('Upload your ID photo or enter the last 4 alphanumeric characters of your ID.');
      return;
    }
    if (!petPhotoConfirmed || !ageConfirmed || !safetyPledge) {
      setError('Please confirm all three verification safety attestations.');
      return;
    }
    setSubmittingVerify(true);
    const uid = currentUserProfile.userId;
    try {
      const selfieUrl = selfieDraft?.url?.trim();
      const hasSafeSelfie =
        selfieUrl && (selfieUrl.startsWith('/src/assets/images/') || selfieUrl.startsWith('https://'));
      const scanFields =
        idScanResult && idScanResult.isValidIdDocument
          ? {
              ...(idScanResult.fullName
                ? { detectedFullName: idScanResult.fullName.slice(0, 100) }
                : {}),
              ...(idScanResult.dateOfBirth && /^\d{4}-\d{2}-\d{2}$/.test(idScanResult.dateOfBirth)
                ? { detectedDob: idScanResult.dateOfBirth }
                : {}),
              ...(typeof idScanResult.computedAge === 'number'
                ? { detectedAge: idScanResult.computedAge }
                : {}),
              idScanConfidence: idScanResult.confidence,
              ...(typeof idScanResult.nameMatches === 'boolean'
                ? { idNameMatches: idScanResult.nameMatches }
                : {}),
              ...(typeof idScanResult.isOver18 === 'boolean'
                ? { idAgeVerified: idScanResult.isOver18 }
                : {}),
            }
          : {};
      const payload = {
        userId: uid,
        displayName: currentUserProfile.displayName.slice(0, 60),
        gender: currentUserProfile.gender,
        idType,
        idLast4: idLast4.trim().toUpperCase(),
        poseCode: poseCode.slice(0, 12),
        petPhotoConfirmed: true,
        ageConfirmed: true,
        safetyPledgeAccepted: true,
        ...(hasSafeSelfie ? { selfiePhotoUrl: selfieUrl.slice(0, 1000) } : {}),
        ...(verNotes.trim() ? { notes: verNotes.trim().slice(0, 400) } : {}),
        ...scanFields,
        status: 'pending' as const,
        submittedAt: serverTimestamp(),
      };
      if (verification) {
        await updateDoc(doc(db, 'verifications', uid), payload);
      } else {
        await setDoc(doc(db, 'verifications', uid), payload);
      }
      if (
        currentUserProfile.verificationStatus === 'unverified' ||
        currentUserProfile.verificationStatus === 'rejected'
      ) {
        await updateDoc(doc(db, 'profiles', uid), {
          verificationStatus: 'pending',
          updatedAt: serverTimestamp(),
        });
      }
      setVerification({ ...payload, submittedAt: undefined });
      onProfileUpdated({ ...currentUserProfile, verificationStatus: 'pending' });
      setSubmittingVerify(false);
      setToast('ID verification submitted for admin approval.');
    } catch (err) {
      setSubmittingVerify(false);
      setError('Could not submit verification request.');
      handleFirestoreError(err, OperationType.WRITE, `verifications/${uid}`);
    }
  };

  if (loadingProfile) {
    return (
      <div className="max-w-5xl mx-auto p-4 sm:p-6 space-y-4">
        <div className="h-64 rounded-2xl bg-[#E4E6EB] animate-pulse" />
        <div className="h-40 rounded-2xl bg-white border border-[#E4E6EB] animate-pulse" />
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="max-w-xl mx-auto my-12 bg-white rounded-2xl border border-[#E4E6EB] p-10 text-center space-y-3">
        <h2 className="text-xl font-bold text-[#050505]">Profile not found</h2>
        <p className="text-sm text-[#65676B]">
          This member profile may be unavailable or suspended.
        </p>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1877F2] text-white text-sm font-bold cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Go back
          </button>
        )}
      </div>
    );
  }

  const profileTabs: [ProfileTab, string][] = isOwnProfile
    ? [
        ['posts', 'Posts'],
        ['about', 'About'],
        ['photos', `Photos (${photoPosts.length})`],
        ['videos', `Videos (${videoPosts.length})`],
        ['members', `Members (${members.length})`],
        ['edit', 'Edit & Pet'],
        ['verify', 'Verification'],
      ]
    : [
        ['posts', 'Posts'],
        ['about', 'About'],
        ['photos', `Photos (${photoPosts.length})`],
        ['videos', `Videos (${videoPosts.length})`],
        ['members', 'Members'],
      ];

  return (
    <div className="pb-12">
      {/* Classic Bold Facebook Cover Photo & Identity Header */}
      <div className="bg-white border-b border-[#E4E6EB] shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
        <div className="max-w-5xl mx-auto">
          {/* Cover Photo (clickable to view full-screen) */}
          <div className="relative h-52 sm:h-72 lg:h-[340px] w-full sm:rounded-b-xl overflow-hidden bg-[#E4E6EB]">
            <button
              type="button"
              onClick={() =>
                setZoomImage({
                  url: profile.coverPhotoUrl || HERO_IMAGE,
                  caption: `${profile.displayName} · Cover photo`,
                })
              }
              className="w-full h-full block cursor-zoom-in"
              aria-label="View cover photo full screen"
            >
              <SafeImage
                src={profile.coverPhotoUrl || HERO_IMAGE}
                alt={`${profile.displayName} cover`}
                className="w-full h-full object-cover object-center"
              />
            </button>
            <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-black/15 pointer-events-none" />

            {!isOwnProfile && onBack && (
              <button
                type="button"
                onClick={onBack}
                className="absolute top-3 left-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black/55 hover:bg-black/75 text-white text-xs font-semibold backdrop-blur-xs cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Back
              </button>
            )}

            {isOwnProfile && (
              <button
                type="button"
                onClick={() => {
                  setCoverDraft({ url: profile.coverPhotoUrl || HERO_IMAGE, mediaType: 'photo' });
                  setShowCoverModal(true);
                }}
                className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white hover:bg-[#F0F2F5] text-[#050505] text-xs font-bold shadow-md cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                Edit cover photo
              </button>
            )}
          </div>

          {/* Overlapping Avatar + Name + Action Buttons */}
          <div className="px-4 sm:px-8 pb-3">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 -mt-14 sm:-mt-16 mb-3 relative z-10">
              <div className="flex flex-col sm:flex-row sm:items-end gap-4">
                <div className="relative w-28 h-28 sm:w-40 sm:h-40 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setZoomImage({
                        url: profile.primaryPhotoUrl,
                        caption: `${profile.displayName}, ${profile.age} · ${profile.petName} (${profile.petBreed})`,
                      })
                    }
                    className="w-full h-full rounded-full overflow-hidden border-4 border-white shadow-md bg-[#E4E6EB] block cursor-zoom-in"
                    aria-label="View profile photo full screen"
                  >
                    <SafeImage
                      src={profile.primaryPhotoUrl}
                      alt={profile.displayName}
                      className="w-full h-full object-cover"
                    />
                  </button>
                  {isOwnProfile && (
                    <button
                      type="button"
                      onClick={() => {
                        setAvatarDraft({ url: profile.primaryPhotoUrl, mediaType: 'photo' });
                        setShowAvatarModal(true);
                      }}
                      aria-label="Change profile photo"
                      className="absolute bottom-1 right-1 w-9 h-9 rounded-full bg-[#E4E6EB] hover:bg-[#D8DADF] border-2 border-white flex items-center justify-center shadow-xs cursor-pointer"
                    >
                      <Camera className="w-4 h-4 text-[#050505]" />
                    </button>
                  )}
                  {(isOwnProfile || getPresenceInfo(profile.lastActiveAt).online) && (
                    <span
                      className={`absolute ${isOwnProfile ? 'bottom-2 left-2' : 'bottom-2 right-2'} w-4 h-4 sm:w-5 sm:h-5 rounded-full bg-[#22C55E] ring-[3px] sm:ring-4 ring-white`}
                      title="Online now"
                      aria-label="Online now"
                    />
                  )}
                </div>

                <div className="sm:pb-2">
                  <h1 className="text-2xl sm:text-3xl font-bold text-[#050505] flex flex-wrap items-center gap-2">
                    <span>{profile.displayName}</span>
                    {profile.verificationStatus === 'approved' && (
                      <BadgeCheck className="w-6 h-6 text-[#1877F2] shrink-0" />
                    )}
                    {profile.isSupport && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#E7F3FF] text-[#1877F2] text-xs font-bold">
                        <Headphones className="w-3.5 h-3.5" />
                        Support
                      </span>
                    )}
                  </h1>
                  <p className="text-sm font-semibold text-[#65676B]">
                    {members.length} members · {profile.petName} ({profile.petBreed})
                  </p>
                  <p className="text-xs text-[#65676B] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>
                      {profile.age} · {profile.city}
                      {profile.neighborhood ? ` · ${profile.neighborhood}` : ''}
                    </span>
                    {(() => {
                      const presence = isOwnProfile
                        ? { online: true, label: 'Online now' }
                        : getPresenceInfo(profile.lastActiveAt);
                      if (!presence.label) return null;
                      return (
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            presence.online ? 'text-[#15803D]' : 'text-[#65676B]'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              presence.online ? 'bg-[#22C55E]' : 'bg-[#94A3B8]'
                            }`}
                          />
                          {presence.label}
                        </span>
                      );
                    })()}
                  </p>
                </div>
              </div>

              {/* Right-Side Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 sm:pb-2">
                {isOwnProfile ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setTab('verify')}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-sm font-bold rounded-lg cursor-pointer shadow-xs ${
                        profile.verificationStatus === 'approved'
                          ? 'bg-[#E7F3FF] text-[#1877F2] hover:bg-[#DBEAFE]'
                          : profile.verificationStatus === 'pending'
                            ? 'bg-[#FEF3C7] text-[#92400E] hover:bg-[#FDE68A]'
                            : 'bg-[#15803D] hover:bg-[#166534] text-white'
                      }`}
                    >
                      {profile.verificationStatus === 'approved' ? (
                        <>
                          <BadgeCheck className="w-4 h-4" />
                          Verified
                        </>
                      ) : profile.verificationStatus === 'pending' ? (
                        <>
                          <Clock className="w-4 h-4" />
                          Pending ID
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-4 h-4" />
                          Verify ID
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTab('posts');
                        setShowComposer(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-sm font-bold rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white cursor-pointer"
                    >
                      <ImagePlus className="w-4 h-4" />
                      Add post
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('edit')}
                      className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#E4E6EB] hover:bg-[#D8DADF] text-[#050505] cursor-pointer"
                    >
                      Edit profile
                    </button>
                    <button
                      type="button"
                      onClick={onSignOut}
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#65676B] cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      Sign out
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setBookOpen(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-bold rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white cursor-pointer"
                    >
                      <Calendar className="w-4 h-4" />
                      Book Me
                    </button>
                    <button
                      type="button"
                      onClick={() => (chatUnlocked ? ensureMatchAndOpenChat() : setChatUnlockOpen(true))}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-bold rounded-lg bg-[#15803D] hover:bg-[#166534] text-white cursor-pointer"
                    >
                      <MessageCircle className="w-4 h-4" />
                      {chatUnlocked ? 'Message' : `Chat · ${CHAT_UNLOCK_KES} bob`}
                    </button>
                    {!existingMatch && (
                      <button
                        type="button"
                        disabled={connecting || alreadyLikedMember}
                        onClick={handleConnectMember}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-[#E4E6EB] hover:bg-[#D8DADF] text-[#050505] disabled:opacity-65 cursor-pointer"
                      >
                        <Heart className={`w-4 h-4 ${alreadyLikedMember ? 'fill-[#E41E3F] text-[#E41E3F]' : ''}`} />
                        {alreadyLikedMember ? 'Liked' : connecting ? 'Liking...' : 'Like'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setReportOpen(true)}
                      aria-label="Report member"
                      className="p-2 rounded-lg bg-[#F0F2F5] hover:bg-[#FEE4E2] text-[#65676B] hover:text-[#D92D20] cursor-pointer"
                    >
                      <Flag className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Facebook Horizontal Profile Navigation Tabs */}
            <div className="flex items-center gap-1 border-t border-[#E4E6EB] pt-1 overflow-x-auto">
              {profileTabs.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`relative px-4 py-3 text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer rounded-lg ${
                    tab === key ? 'text-[#1877F2]' : 'text-[#65676B] hover:bg-[#F0F2F5]'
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

      {/* Main Content Container */}
      <div className="max-w-5xl mx-auto px-3 sm:px-6 mt-5 space-y-4">
        {toast && (
          <div className="text-xs font-medium text-[#1877F2] bg-[#E7F3FF] border border-[#1877F2]/20 px-4 py-2.5 rounded-xl flex items-center justify-between">
            <span>{toast}</span>
            <button type="button" onClick={() => setToast('')} className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {error && (
          <div className="text-xs font-medium text-[#D92D20] bg-[#FEE4E2] px-4 py-2.5 rounded-xl">
            {error}
          </div>
        )}

        {/* TAB: POSTS (Classic 2-column Facebook Timeline) */}
        {tab === 'posts' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Sticky Intro + Mini Photos + Mini Members */}
            <aside className="lg:col-span-5 space-y-4 lg:sticky lg:top-20">
              <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 shadow-[0_1px_2px_rgba(0,0,0,0.05)] space-y-3">
                <h2 className="text-lg font-bold text-[#050505]">Intro</h2>
                <p className="text-sm text-[#050505] leading-relaxed text-center">
                  {isOwnProfile || isAdmin || chatUnlocked ? profile.bio : maskPhoneNumbers(profile.bio)}
                </p>
                {isOwnProfile && (
                  <button
                    type="button"
                    onClick={() => setTab('edit')}
                    className="w-full py-2 rounded-lg bg-[#E4E6EB] hover:bg-[#D8DADF] text-xs font-bold text-[#050505] cursor-pointer"
                  >
                    Edit bio & details
                  </button>
                )}
                <div className="space-y-2.5 pt-2 border-t border-[#E4E6EB] text-sm text-[#050505]">
                  <p className="flex items-center gap-2.5">
                    <MapPin className="w-4 h-4 text-[#65676B] shrink-0" />
                    <span>
                      Lives in <strong>{profile.city}</strong>
                      {profile.neighborhood ? `, ${profile.neighborhood}` : ''}
                    </span>
                  </p>
                  <p className="flex items-center gap-2.5">
                    <PawPrint className="w-4 h-4 text-[#65676B] shrink-0" />
                    <span>
                      Pet: <strong>{profile.petName}</strong> ({profile.petBreed})
                    </span>
                  </p>
                  <p className="flex items-center gap-2.5">
                    <Clock className="w-4 h-4 text-[#65676B] shrink-0" />
                    <span>{profile.preferredTimes}</span>
                  </p>
                  <p className="flex items-center gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-[#1877F2] shrink-0" />
                    <span>
                      {profile.verificationStatus === 'approved'
                        ? 'Identity & pet photo verified by admin'
                        : 'Verification status: ' + profile.verificationStatus}
                    </span>
                  </p>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E4E6EB]">
                    {isOwnProfile ? (
                      <span className="flex items-center gap-2 text-xs text-[#65676B]">
                        <Phone className="w-4 h-4 text-[#15803D] shrink-0" />
                        <span>
                          {contactPhoneDraft ? (
                            <>
                              <strong className="text-[#050505]">{contactPhoneDraft}</strong> · Hidden until paid
                            </>
                          ) : (
                            'Add phone in Edit (hidden until paid)'
                          )}
                        </span>
                      </span>
                    ) : chatUnlocked ? (
                      <span className="flex items-center gap-2 text-xs text-[#15803D] font-semibold">
                        <Phone className="w-4 h-4 shrink-0" />
                        {unlockedPhone ? (
                          <a href={`tel:${unlockedPhone.replace(/\s/g, '')}`} className="hover:underline">
                            {unlockedPhone}
                          </a>
                        ) : (
                          'Pass active — no phone listed yet'
                        )}
                      </span>
                    ) : (
                      <>
                        <span className="flex items-center gap-2 text-xs text-[#92400E] font-medium">
                          <PhoneOff className="w-4 h-4 shrink-0" />
                          Phone hidden until paid
                        </span>
                        <button
                          type="button"
                          onClick={() => setChatUnlockOpen(true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#DCFCE7] text-[#15803D] text-[11px] font-bold hover:bg-[#15803D] hover:text-white cursor-pointer"
                        >
                          <Lock className="w-3 h-3" />
                          {CHAT_UNLOCK_KES} bob
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Mini Photos Grid */}
              <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-lg font-bold text-[#050505]">Photos</h2>
                  <button
                    type="button"
                    onClick={() => setTab('photos')}
                    className="text-xs font-semibold text-[#1877F2] hover:underline cursor-pointer"
                  >
                    See all
                  </button>
                </div>
                {photoPosts.length === 0 ? (
                  <p className="text-xs text-[#65676B]">No photos shared yet.</p>
                ) : (
                  <div className="grid grid-cols-3 gap-1.5 rounded-lg overflow-hidden">
                    {photoPosts.slice(0, 6).map((p) => (
                      <button
                        key={p.postId}
                        type="button"
                        onClick={() => setLightboxPost(p)}
                        className="aspect-square bg-[#E4E6EB] overflow-hidden cursor-pointer"
                      >
                        <SafeImage src={p.photoUrl} alt={p.caption} className="w-full h-full object-cover" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Mini Members (Friends-style) Grid */}
              {members.length > 0 && (
                <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <h2 className="text-lg font-bold text-[#050505] leading-tight">Members</h2>
                      <p className="text-xs text-[#65676B]">{members.length} active profiles</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('members')}
                      className="text-xs font-semibold text-[#1877F2] hover:underline cursor-pointer"
                    >
                      See all
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    {members.slice(0, 6).map((m) => (
                      <button
                        key={m.userId}
                        type="button"
                        onClick={() => onOpenMemberProfile(m.userId)}
                        className="text-left group cursor-pointer"
                      >
                        <div className="aspect-square rounded-lg overflow-hidden bg-[#E4E6EB] mb-1">
                          <SafeImage
                            src={m.primaryPhotoUrl}
                            alt={m.displayName}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                        </div>
                        <p className="text-[11px] font-semibold text-[#050505] truncate">
                          {m.displayName}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </aside>

            {/* Right Column: Own Timeline Composer + Member Posts */}
            <div className="lg:col-span-7 space-y-4">
              {isOwnProfile && (
                <div className="bg-white rounded-xl border border-[#E4E6EB] shadow-[0_1px_2px_rgba(0,0,0,0.05)] p-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                      <SafeImage
                        src={profile.primaryPhotoUrl}
                        alt={profile.displayName}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setComposerMode('both');
                        setShowComposer((v) => !v);
                      }}
                      className="flex-1 text-left px-4 py-2.5 rounded-full bg-[#F0F2F5] hover:bg-[#E4E6EB] text-sm text-[#65676B] cursor-pointer truncate"
                    >
                      What’s new with you and {profile.petName}?
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1 mt-3 pt-2 border-t border-[#E4E6EB]">
                    <button
                      type="button"
                      onClick={() => {
                        setComposerMode('photo');
                        setShowComposer(true);
                      }}
                      className="flex items-center justify-center gap-2 py-2 rounded-lg hover:bg-[#F0F2F5] text-xs font-semibold text-[#65676B] cursor-pointer"
                    >
                      <ImagePlus className="w-4 h-4 text-[#45BD62]" />
                      Photo from gallery
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setComposerMode('video');
                        setPostMedia(null);
                        setShowComposer(true);
                      }}
                      className="flex items-center justify-center gap-2 py-2 rounded-lg hover:bg-[#F0F2F5] text-xs font-semibold text-[#65676B] cursor-pointer"
                    >
                      <Video className="w-4 h-4 text-[#F02849]" />
                      Video from gallery
                    </button>
                  </div>

                  {showComposer && (
                    <form
                      onSubmit={handlePublishTimelinePost}
                      className="mt-4 pt-4 border-t border-[#E4E6EB] space-y-3"
                    >
                      <GalleryMediaPicker
                        uid={currentUserProfile.userId}
                        folder="posts"
                        mode={composerMode}
                        value={postMedia}
                        onChange={setPostMedia}
                        showPresets={composerMode !== 'video'}
                        uploadingStateChange={setUploadingPostMedia}
                        label="Share fresh photo or video to your timeline"
                      />
                      <textarea
                        rows={2}
                        required
                        maxLength={600}
                        value={postCaption}
                        onChange={(e) => setPostCaption(e.target.value)}
                        placeholder="Write something..."
                        className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] rounded-lg resize-none"
                      />
                      <input
                        type="text"
                        maxLength={100}
                        value={postLocation}
                        onChange={(e) => setPostLocation(e.target.value)}
                        placeholder="Check-in location"
                        className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] rounded-lg"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowComposer(false)}
                          className="px-4 py-2 text-xs font-semibold text-[#65676B] rounded-lg hover:bg-[#F0F2F5] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={publishingPost || uploadingPostMedia || !postMedia?.url || !postCaption.trim()}
                          className="px-5 py-2 text-xs font-bold rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white disabled:opacity-50 cursor-pointer"
                        >
                          {uploadingPostMedia ? 'Uploading...' : publishingPost ? 'Posting...' : 'Post'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {posts.length === 0 ? (
                <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 text-center">
                  <p className="text-sm font-semibold text-[#050505]">No timeline posts yet</p>
                  <p className="text-xs text-[#65676B] mt-1">
                    {isOwnProfile
                      ? 'Share your first photo or video from your gallery to build your timeline.'
                      : `${profile.displayName} hasn’t posted on their timeline yet.`}
                  </p>
                </div>
              ) : (
                posts.map((post) => {
                  const isLiked = likedPostIds.has(post.postId);
                  const isVideo = post.mediaType === 'video' && !!post.videoUrl;
                  return (
                    <article
                      key={post.postId}
                      className="bg-white rounded-xl border border-[#E4E6EB] shadow-[0_1px_2px_rgba(0,0,0,0.05)] overflow-hidden"
                    >
                      <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-10 h-10 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                            <SafeImage
                              src={post.authorPhoto}
                              alt={post.authorName}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#050505] truncate flex items-center gap-1">
                              <span className="truncate">{post.authorName}</span>
                              {post.authorVerified && (
                                <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" />
                              )}
                            </p>
                            <p className="text-xs text-[#65676B] truncate">
                              {formatRelativeTime(post.createdAt)}
                              {post.location ? ` · ${post.location}` : ''}
                            </p>
                          </div>
                        </div>
                        {(isOwnProfile || isAdmin) && (
                          <button
                            type="button"
                            onClick={() => handleDeletePost(post)}
                            aria-label="Delete post"
                            className="p-2 rounded-full text-[#65676B] hover:bg-[#F0F2F5] hover:text-[#D92D20] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      <p className="px-4 pb-3 text-sm text-[#050505] leading-relaxed">
                        {isOwnProfile || isAdmin || chatUnlocked ? post.caption : maskPhoneNumbers(post.caption)}
                      </p>

                      {isVideo ? (
                        <div className="bg-black">
                          <video
                            src={post.videoUrl}
                            poster={post.thumbnailUrl}
                            controls
                            playsInline
                            preload="metadata"
                            className="w-full max-h-[500px] object-contain mx-auto"
                          />
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setLightboxPost(post)}
                          className="block w-full bg-[#1C1E21] aspect-[4/5] max-h-[520px] overflow-hidden cursor-zoom-in"
                        >
                          <SafeImage src={post.photoUrl} alt={post.caption} className="w-full h-full object-cover" />
                        </button>
                      )}

                      <div className="px-4 py-2 flex items-center justify-between text-xs text-[#65676B] tabular-nums">
                        <span>{post.likesCount} likes</span>
                        <span>{post.commentsCount} comments</span>
                      </div>

                      <div className="mx-4 py-1 border-t border-[#E4E6EB] grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() => handleToggleLike(post)}
                          className={`flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                            isLiked ? 'text-[#1877F2] bg-[#E7F3FF]/60' : 'text-[#65676B] hover:bg-[#F0F2F5]'
                          }`}
                        >
                          <ThumbsUp className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
                          Like
                        </button>
                        {!isOwnProfile ? (
                          <button
                            type="button"
                            onClick={() => setBookOpen(true)}
                            className="flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-semibold text-[#1877F2] hover:bg-[#E7F3FF] cursor-pointer"
                          >
                            <Calendar className="w-4 h-4" />
                            Book Me
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setLightboxPost(post)}
                            className="flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-semibold text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
                          >
                            <MessageSquare className="w-4 h-4" />
                            View
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB: ABOUT */}
        {tab === 'about' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 bg-white rounded-xl border border-[#E4E6EB] p-5 space-y-4">
              <h2 className="text-lg font-bold text-[#050505]">Overview</h2>
              <p className="text-sm text-[#050505] leading-relaxed">
                {isOwnProfile || isAdmin || chatUnlocked ? profile.bio : maskPhoneNumbers(profile.bio)}
              </p>
              <div className="space-y-2.5 pt-3 border-t border-[#E4E6EB] text-sm text-[#050505]">
                <p className="flex items-center gap-2.5">
                  <MapPin className="w-4 h-4 text-[#65676B]" />
                  <span>
                    Lives in <strong>{profile.city}</strong>
                    {profile.neighborhood ? ` (${profile.neighborhood})` : ''}
                  </span>
                </p>
                <p className="flex items-center gap-2.5">
                  <Clock className="w-4 h-4 text-[#65676B]" />
                  <span>{profile.preferredTimes}</span>
                </p>
                {profile.favoriteSpot && (
                  <p className="flex items-center gap-2.5">
                    <Calendar className="w-4 h-4 text-[#65676B]" />
                    <span>Favorite spot: {profile.favoriteSpot}</span>
                  </p>
                )}
                <p className="flex items-center gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-[#1877F2]" />
                  <span className="capitalize">Verification: {profile.verificationStatus}</span>
                </p>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E4E6EB]">
                  {isOwnProfile ? (
                    <span className="flex items-center gap-2 text-xs text-[#65676B]">
                      <Phone className="w-4 h-4 text-[#15803D]" />
                      {contactPhoneDraft || 'No private phone set'}
                    </span>
                  ) : chatUnlocked ? (
                    <span className="flex items-center gap-2 text-xs text-[#15803D] font-semibold">
                      <Phone className="w-4 h-4" />
                      {unlockedPhone ? (
                        <a href={`tel:${unlockedPhone.replace(/\s/g, '')}`} className="hover:underline">
                          {unlockedPhone}
                        </a>
                      ) : (
                        'Unlocked — no phone added yet'
                      )}
                    </span>
                  ) : (
                    <>
                      <span className="flex items-center gap-2 text-xs text-[#92400E] font-medium">
                        <PhoneOff className="w-4 h-4" />
                        Phone number hidden until paid
                      </span>
                      <button
                        type="button"
                        onClick={() => setChatUnlockOpen(true)}
                        className="px-2.5 py-1 rounded-md bg-[#15803D] text-white text-[11px] font-bold cursor-pointer"
                      >
                        Unlock · {CHAT_UNLOCK_KES} bob
                      </button>
                    </>
                  )}
                </div>
              </div>
              {isOwnProfile && privateInfo && (
                <div className="pt-3 border-t border-[#E4E6EB] text-xs text-[#65676B] space-y-1">
                  <p className="font-semibold text-[#050505]">Private account details</p>
                  <p>Email: {privateInfo.email}</p>
                  <p className="font-mono tabular-nums">DOB: {privateInfo.dateOfBirth}</p>
                  <p className="text-[11px]">Email & DOB are never shared, even on paid passes.</p>
                </div>
              )}
            </div>

            <div className="lg:col-span-7 bg-white rounded-xl border border-[#E4E6EB] p-5 space-y-4">
              <h2 className="text-lg font-bold text-[#050505]">
                About {profile.petName} ({profile.petBreed})
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                <div className="p-3 rounded-lg bg-[#F0F2F5]">
                  <p className="text-[11px] text-[#65676B]">Species</p>
                  <p className="font-bold capitalize">{profile.petSpecies}</p>
                </div>
                <div className="p-3 rounded-lg bg-[#F0F2F5]">
                  <p className="text-[11px] text-[#65676B]">Age</p>
                  <p className="font-bold">{profile.petAge}</p>
                </div>
                <div className="p-3 rounded-lg bg-[#F0F2F5]">
                  <p className="text-[11px] text-[#65676B]">Vaccinated</p>
                  <p className="font-bold">{profile.petVaccinated ? 'Yes' : 'Not listed'}</p>
                </div>
                <div className="p-3 rounded-lg bg-[#F0F2F5]">
                  <p className="text-[11px] text-[#65676B]">Owner Age</p>
                  <p className="font-bold">{profile.age} (18+)</p>
                </div>
              </div>
              <p className="text-sm text-[#050505]">
                Personality:{' '}
                <span className="text-[#65676B]">{profile.petPersonality.join(' · ')}</span>
              </p>
              {profile.petBio && (
                <p className="text-sm text-[#65676B] leading-relaxed">
                  {isOwnProfile || isAdmin || chatUnlocked ? profile.petBio : maskPhoneNumbers(profile.petBio)}
                </p>
              )}
            </div>
          </div>
        )}

        {/* TAB: PHOTOS */}
        {tab === 'photos' && (
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
            <h2 className="text-lg font-bold text-[#050505] mb-4">Photos</h2>
            {photoPosts.length === 0 ? (
              <p className="text-sm text-[#65676B] py-8 text-center">No photos posted yet.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                {photoPosts.map((p) => (
                  <button
                    key={p.postId}
                    type="button"
                    onClick={() => setLightboxPost(p)}
                    className="aspect-square rounded-xl overflow-hidden bg-[#E4E6EB] cursor-pointer"
                  >
                    <SafeImage src={p.photoUrl} alt={p.caption} className="w-full h-full object-cover hover:scale-105 transition-transform" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB: VIDEOS */}
        {tab === 'videos' && (
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
            <h2 className="text-lg font-bold text-[#050505] mb-4">Videos</h2>
            {videoPosts.length === 0 ? (
              <p className="text-sm text-[#65676B] py-8 text-center">No videos posted yet.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {videoPosts.map((v) => (
                  <div key={v.postId} className="rounded-xl overflow-hidden border border-[#E4E6EB] bg-black">
                    <video
                      src={v.videoUrl}
                      poster={v.thumbnailUrl}
                      controls
                      playsInline
                      preload="metadata"
                      className="w-full aspect-video object-contain"
                    />
                    <p className="bg-white px-3 py-2 text-xs text-[#050505] truncate">{v.caption}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB: MEMBERS (Facebook Friends-style directory) */}
        {tab === 'members' && (
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
            <h2 className="text-lg font-bold text-[#050505] mb-4 flex items-center gap-2">
              <Users className="w-5 h-5 text-[#1877F2]" />
              Gusii Meet Members
            </h2>
            {members.length === 0 ? (
              <p className="text-sm text-[#65676B] py-6 text-center">No other members found yet.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {members.map((m) => (
                  <div
                    key={m.userId}
                    className="flex items-center gap-3 p-3 rounded-xl border border-[#E4E6EB] hover:bg-[#F0F2F5]/60 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenMemberProfile(m.userId)}
                      className="w-16 h-16 rounded-xl overflow-hidden bg-[#E4E6EB] shrink-0 cursor-pointer"
                    >
                      <SafeImage src={m.primaryPhotoUrl} alt={m.displayName} className="w-full h-full object-cover" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onOpenMemberProfile(m.userId)}
                        className="text-sm font-bold text-[#050505] hover:underline truncate flex items-center gap-1 cursor-pointer"
                      >
                        <span className="truncate">{m.displayName}</span>
                        {m.verificationStatus === 'approved' && (
                          <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] shrink-0" />
                        )}
                      </button>
                      <p className="text-xs text-[#65676B] truncate">
                        {m.petName} · {m.petBreed}
                      </p>
                      <p className="text-[11px] text-[#65676B] truncate">{m.city}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB: EDIT & PET (Own Profile) */}
        {isOwnProfile && tab === 'edit' && (
          <form onSubmit={handleSaveProfile} className="bg-white rounded-xl border border-[#E4E6EB] p-6 space-y-5">
            <h2 className="text-lg font-bold text-[#050505]">Edit personal profile & pet</h2>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-5">
              <div className="sm:col-span-4 space-y-3">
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
                  uploadingStateChange={setUploadingEditPhoto}
                  label="Profile photo (fresh from gallery or camera)"
                />
                <GalleryMediaPicker
                  uid={currentUserProfile.userId}
                  folder="profiles"
                  mode="photo"
                  value={{ url: coverPhotoUrl, mediaType: 'photo' }}
                  onChange={(next) => {
                    if (next?.url) setCoverPhotoUrl(next.url);
                  }}
                  compact
                  showPresets={false}
                  label="Cover photo (fresh from gallery)"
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
                  placeholder="Bio (no phone numbers allowed — kept hidden until paid)..."
                  className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] rounded-lg resize-none"
                />
                <div className="p-3 rounded-lg bg-[#FEF3C7]/60 border border-[#F59E0B]/25 space-y-1.5">
                  <label className="text-xs font-bold text-[#92400E] flex items-center gap-1.5">
                    <PhoneOff className="w-3.5 h-3.5" />
                    Private phone number (only revealed after KSh {CHAT_UNLOCK_KES} payment)
                  </label>
                  <input
                    type="tel"
                    value={contactPhoneDraft}
                    onChange={(e) => setContactPhoneDraft(e.target.value)}
                    maxLength={30}
                    placeholder="e.g. +254 712 345 678"
                    className="w-full px-3 py-2 text-sm bg-white border border-[#E4E6EB] rounded-lg"
                  />
                  <p className="text-[11px] text-[#65676B]">
                    Do not put your phone number in your bio, captions, or comments — it is blocked publicly and unlocked only for members who pay KSh {CHAT_UNLOCK_KES} for 24h.
                  </p>
                </div>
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
                      selected ? 'bg-[#1877F2] text-white' : 'bg-[#F0F2F5] text-[#65676B]'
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
                disabled={savingProfile || uploadingEditPhoto}
                className="px-5 py-2.5 text-sm font-bold rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white disabled:opacity-50 cursor-pointer"
              >
                {uploadingEditPhoto ? 'Uploading...' : savingProfile ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </form>
        )}

        {/* TAB: VERIFICATION (Own Profile — ID Upload with Name & DOB Detection) */}
        {isOwnProfile && tab === 'verify' && (
          <div className="surface-card rounded-2xl p-6 max-w-2xl space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <ShieldCheck className="w-5 h-5 text-[#1877F2]" />
                  <h2 className="text-lg font-bold text-[#050505]">
                    ID verification (name & date of birth)
                  </h2>
                </div>
                <p className="text-xs text-[#65676B] leading-relaxed">
                  Upload a clear photo of your National ID, Passport, or Driver’s License. Our scanner reads your name, date of birth (18+ check), and last 4 characters automatically — we never store the full ID image or full ID number.
                </p>
              </div>
            </div>

            {profile.verificationStatus === 'approved' ? (
              <div className="p-4 rounded-xl bg-[#E7F3FF] border border-[#1877F2]/20 text-sm space-y-1">
                <div className="flex items-center gap-2 font-bold text-[#1877F2]">
                  <CheckCircle2 className="w-4 h-4" />
                  Verified & approved by admin
                </div>
                <p className="text-xs text-[#65676B]">
                  Your blue checkmark badge is live across Gusii Meet.
                </p>
                {verification?.detectedFullName && (
                  <p className="text-xs text-[#050505] pt-1">
                    Verified ID name: <strong>{verification.detectedFullName}</strong>
                    {verification.detectedAge ? ` · Age ${verification.detectedAge}` : ''}
                  </p>
                )}
              </div>
            ) : (
              <form onSubmit={handleSubmitVerification} className="space-y-4">
                {verification?.status === 'pending' && (
                  <div className="p-3.5 rounded-xl bg-[#FEF3C7] border border-[#F59E0B]/30 text-xs text-[#92400E] space-y-1">
                    <p className="font-bold">
                      Pending admin review (pose code <span className="font-mono">{verification.poseCode}</span>)
                    </p>
                    {(verification.detectedFullName || verification.detectedDob) && (
                      <p>
                        Last scanned:{' '}
                        {verification.detectedFullName && <strong>{verification.detectedFullName}</strong>}
                        {verification.detectedDob && ` · DOB ${verification.detectedDob}`}
                        {typeof verification.detectedAge === 'number' && ` (${verification.detectedAge} yrs)`}
                      </p>
                    )}
                  </div>
                )}
                {verification?.status === 'rejected' && (
                  <div className="p-3.5 rounded-xl bg-[#FEE4E2] border border-[#FECDCA] text-xs text-[#D92D20] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>Declined: {verification.adminNote || 'Please upload a clearer ID and resubmit.'}</span>
                  </div>
                )}

                {/* Step 1: ID Document Upload & Auto-Scan */}
                <div className="rounded-xl border-2 border-dashed border-[#CED0D4] bg-[#F7F8FA] p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <ScanLine className="w-5 h-5 text-[#1877F2] shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-bold text-[#050505]">1. Upload ID card photo</p>
                        <p className="text-xs text-[#65676B]">
                          National ID, Passport, or Driver’s License (JPG, PNG, WebP). Processed privately and never published.
                        </p>
                      </div>
                    </div>
                    <label className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold whitespace-nowrap cursor-pointer shrink-0 shadow-xs">
                      {scanningId ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Scanning ID...
                        </>
                      ) : (
                        <>
                          <Upload className="w-4 h-4" />
                          {idPreviewUrl ? 'Scan another ID' : 'Upload ID photo'}
                        </>
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        disabled={scanningId}
                        onChange={handleIdFileSelected}
                        className="sr-only"
                      />
                    </label>
                  </div>

                  {idPreviewUrl && (
                    <div className="flex flex-col sm:flex-row gap-3 items-start pt-2 border-t border-[#E4E6EB]">
                      <div className="w-full sm:w-44 h-28 rounded-lg overflow-hidden border border-[#CED0D4] bg-white shrink-0">
                        <img
                          src={idPreviewUrl}
                          alt="Uploaded ID preview (kept in your browser only)"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="flex-1 min-w-0 space-y-2 w-full">
                        {scanningId && (
                          <div className="flex items-center gap-2 text-xs font-semibold text-[#1877F2]">
                            <Loader2 className="w-4 h-4 animate-spin" />
                            Detecting full name, date of birth, and document number...
                          </div>
                        )}
                        {idScanError && (
                          <div className="p-2.5 rounded-lg bg-[#FEE4E2] border border-[#FECDCA] text-xs text-[#D92D20] flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>{idScanError}</span>
                          </div>
                        )}
                        {idScanResult && idScanResult.isValidIdDocument && (
                          <div className="rounded-lg bg-white border border-[#E4E6EB] p-3 space-y-2 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-[#050505] flex items-center gap-1.5">
                                <CheckCircle2 className="w-4 h-4 text-[#15803D]" />
                                ID details detected
                              </span>
                              <span className="text-[11px] font-semibold capitalize text-[#65676B]">
                                Confidence: {idScanResult.confidence}
                              </span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-[#E4E6EB]">
                              <div>
                                <p className="text-[11px] text-[#65676B]">Detected full name</p>
                                <p className="font-bold text-[#050505]">
                                  {idScanResult.fullName || 'Not clearly visible'}
                                </p>
                                {idScanResult.nameMatches === true && (
                                  <p className="text-[11px] font-semibold text-[#15803D]">
                                    Matches profile name ({profile.displayName})
                                  </p>
                                )}
                                {idScanResult.nameMatches === false && (
                                  <p className="text-[11px] font-semibold text-[#B45309]">
                                    Differs from profile name ({profile.displayName})
                                  </p>
                                )}
                              </div>
                              <div>
                                <p className="text-[11px] text-[#65676B]">Detected date of birth</p>
                                <p className="font-bold text-[#050505] tabular-nums">
                                  {idScanResult.dateOfBirth || 'Not clearly visible'}
                                </p>
                                {idScanResult.isOver18 === true && (
                                  <p className="text-[11px] font-semibold text-[#15803D]">
                                    18+ confirmed ({idScanResult.computedAge} yrs)
                                  </p>
                                )}
                                {idScanResult.isOver18 === false && (
                                  <p className="text-[11px] font-semibold text-[#D92D20]">
                                    Under 18 ({idScanResult.computedAge} yrs) — not eligible
                                  </p>
                                )}
                              </div>
                            </div>
                            {idScanResult.warnings.length > 0 && (
                              <div className="pt-1.5 border-t border-[#E4E6EB] text-[11px] text-[#B45309] space-y-0.5">
                                {idScanResult.warnings.map((w, i) => (
                                  <p key={i}>• {w}</p>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Step 2: Review detected fields & pose code */}
                <div className="p-3 rounded-xl bg-[#F0F2F5] flex items-center justify-between text-xs">
                  <span className="text-[#65676B]">Verification pose code</span>
                  <span className="font-mono font-bold text-[#050505]">{poseCode}</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#65676B] mb-1">
                      Document type
                    </label>
                    <select
                      value={idType}
                      onChange={(e) => setIdType(e.target.value as IdType)}
                      className="w-full px-3 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-xl"
                    >
                      <option value="national_id">National ID</option>
                      <option value="passport">Passport</option>
                      <option value="drivers_license">Driver’s license</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#65676B] mb-1">
                      Last 4 ID characters (auto-filled)
                    </label>
                    <input
                      type="text"
                      value={idLast4}
                      onChange={(e) => setIdLast4(e.target.value.slice(0, 4))}
                      maxLength={4}
                      placeholder="e.g. A1B2"
                      required
                      className="w-full px-3 py-2.5 text-sm font-mono bg-[#F0F2F5] border border-[#E4E6EB] rounded-xl uppercase"
                    />
                  </div>
                </div>

                <GalleryMediaPicker
                  uid={currentUserProfile.userId}
                  folder="profiles"
                  mode="photo"
                  value={selfieDraft}
                  onChange={setSelfieDraft}
                  showPresets={false}
                  compact
                  uploadingStateChange={setUploadingSelfie}
                  label="Live selfie with your pet (optional, speeds up approval)"
                />

                <textarea
                  rows={2}
                  value={verNotes}
                  onChange={(e) => setVerNotes(e.target.value)}
                  maxLength={400}
                  placeholder="Optional note for admin reviewer..."
                  className="w-full px-3 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-xl resize-none"
                />

                <div className="space-y-2 text-xs text-[#050505]">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input type="checkbox" checked={ageConfirmed} onChange={(e) => setAgeConfirmed(e.target.checked)} className="mt-0.5 accent-[#1877F2]" />
                    <span>I confirm I am 18+ ({profile.age} yrs).</span>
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
                  disabled={submittingVerify || uploadingSelfie || scanningId || idScanResult?.isOver18 === false}
                  className="w-full py-3 px-4 min-h-[44px] text-sm font-bold rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white disabled:opacity-50 cursor-pointer shadow-xs"
                >
                  {scanningId
                    ? 'Waiting for ID scan...'
                    : uploadingSelfie
                      ? 'Uploading selfie...'
                      : submittingVerify
                        ? 'Submitting...'
                        : verification
                          ? 'Resubmit for approval'
                          : 'Submit ID verification'}
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      {/* Quick Cover Photo Modal */}
      {showCoverModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-lg p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#050505]">Update cover photo</h3>
              <button type="button" onClick={() => setShowCoverModal(false)} className="p-1.5 rounded-full hover:bg-[#F0F2F5] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <GalleryMediaPicker
              uid={currentUserProfile.userId}
              folder="profiles"
              mode="photo"
              value={coverDraft}
              onChange={setCoverDraft}
              showPresets
              uploadingStateChange={setUploadingCover}
              label="Choose a fresh cover photo from your gallery"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCoverModal(false)} className="px-4 py-2 text-xs font-semibold rounded-lg hover:bg-[#F0F2F5] cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={uploadingCover || !coverDraft?.url}
                onClick={() => coverDraft?.url && saveQuickPhoto('coverPhotoUrl', coverDraft.url)}
                className="px-5 py-2 text-xs font-bold rounded-lg bg-[#1877F2] text-white disabled:opacity-50 cursor-pointer"
              >
                {uploadingCover ? 'Uploading...' : 'Save cover'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Profile Photo Modal */}
      {showAvatarModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-lg p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#050505]">Update profile photo</h3>
              <button type="button" onClick={() => setShowAvatarModal(false)} className="p-1.5 rounded-full hover:bg-[#F0F2F5] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <GalleryMediaPicker
              uid={currentUserProfile.userId}
              folder="profiles"
              mode="photo"
              value={avatarDraft}
              onChange={setAvatarDraft}
              showPresets
              uploadingStateChange={setUploadingAvatar}
              label="Choose a fresh profile photo from your gallery"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAvatarModal(false)} className="px-4 py-2 text-xs font-semibold rounded-lg hover:bg-[#F0F2F5] cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={uploadingAvatar || !avatarDraft?.url}
                onClick={() => avatarDraft?.url && saveQuickPhoto('primaryPhotoUrl', avatarDraft.url)}
                className="px-5 py-2 text-xs font-bold rounded-lg bg-[#1877F2] text-white disabled:opacity-50 cursor-pointer"
              >
                {uploadingAvatar ? 'Uploading...' : 'Save photo'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Photo Lightbox */}
      {lightboxPost && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-4"
          onClick={() => setLightboxPost(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxPost(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="max-w-3xl max-h-[88vh] flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <SafeImage
              src={lightboxPost.photoUrl}
              alt={lightboxPost.caption}
              className="max-h-[75vh] max-w-full rounded-lg object-contain"
              objectPosition="object-center"
            />
            <p className="text-sm text-white/90 text-center max-w-xl">
              {isOwnProfile || isAdmin || chatUnlocked ? lightboxPost.caption : maskPhoneNumbers(lightboxPost.caption)}
            </p>
          </div>
        </div>
      )}

      {/* Full-Screen Profile / Cover Photo Viewer */}
      {zoomImage && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-4"
          onClick={() => setZoomImage(null)}
        >
          <button
            type="button"
            onClick={() => setZoomImage(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="max-w-3xl max-h-[88vh] flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <SafeImage
              src={zoomImage.url}
              alt={zoomImage.caption}
              className="max-h-[78vh] max-w-full rounded-lg object-contain"
              objectPosition="object-center"
            />
            <p className="text-sm text-white/90 text-center max-w-xl">{zoomImage.caption}</p>
          </div>
        </div>
      )}

      {/* Book Me Modal */}
      {bookOpen && !isOwnProfile && (
        <BookMeModal
          isOpen={bookOpen}
          onClose={() => setBookOpen(false)}
          requester={currentUserProfile}
          host={{
            userId: profile.userId,
            displayName: profile.displayName,
            photoUrl: profile.primaryPhotoUrl,
            petLabel: `${profile.petName} · ${profile.petBreed}`,
            defaultLocation: profile.favoriteSpot || profile.city,
          }}
          onBooked={(summary) => setToast(summary)}
        />
      )}

      {/* Chat Unlock Modal (KSh 100 / 24h per profile) */}
      {chatUnlockOpen && !isOwnProfile && (
        <ChatUnlockModal
          isOpen={chatUnlockOpen}
          onClose={() => setChatUnlockOpen(false)}
          buyer={currentUserProfile}
          target={{
            userId: profile.userId,
            displayName: profile.displayName,
            photoUrl: profile.primaryPhotoUrl,
            petLabel: `${profile.petName} · ${profile.petBreed}`,
          }}
          onUnlocked={async () => {
            setChatUnlocked(true);
            try {
              const cSnap = await getDoc(doc(db, 'contactCards', profile.userId));
              setUnlockedPhone(cSnap.exists() ? String(cSnap.data().phone || '') : '');
            } catch {
              setUnlockedPhone('');
            }
            await ensureMatchAndOpenChat();
          }}
        />
      )}

      {/* Report Modal */}
      {reportOpen && !isOwnProfile && (
        <ReportModal
          isOpen={reportOpen}
          onClose={() => setReportOpen(false)}
          reporterId={currentUserProfile.userId}
          reporterName={currentUserProfile.displayName}
          reportedUserId={profile.userId}
          reportedUserName={profile.displayName}
          onSubmitted={() => setToast('Safety report submitted to admin review.')}
        />
      )}
    </div>
  );
};
