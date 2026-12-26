import React, { useEffect, useState } from 'react';
import {
  ThumbsUp,
  MessageSquare,
  Calendar,
  MapPin,
  BadgeCheck,
  X,
  ChevronLeft,
  ChevronRight,
  Send,
  ImagePlus,
  Flame,
  CreditCard,
  ShieldCheck,
  Trash2,
  Database,
  LayoutGrid,
  Rows3,
  Video,
  PlaySquare,
  Headphones,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { AppView, PhotoPost, PostComment, Profile } from '../types';
import {
  formatDuration,
  formatRelativeTime,
  PRESET_PORTRAITS,
  SEED_SAMPLE_POSTS,
  SEED_SAMPLE_STORIES,
  SUPPORT_EMAIL,
} from '../constants';
import { SafeImage } from './SafeImage';
import { BookMeModal, BookableHost } from './BookMeModal';
import { GalleryMediaPicker, SelectedMediaValue } from './GalleryMediaPicker';
import { StoriesBarAndViewer } from './StoriesBarAndViewer';
import { containsPhoneNumber, findPhoneLeakError, maskPhoneNumbers, PHONE_BLOCK_ERROR } from '../lib/phoneGuard';
import { getPresenceInfo } from '../lib/presence';

interface PhotoFeedViewProps {
  currentUserProfile: Profile;
  isAdmin: boolean;
  searchQuery?: string;
  onNavigate?: (view: AppView) => void;
  onViewProfile?: (userId: string) => void;
}

export const PhotoFeedView: React.FC<PhotoFeedViewProps> = ({
  currentUserProfile,
  isAdmin,
  searchQuery = '',
  onNavigate,
  onViewProfile,
}) => {
  const [posts, setPosts] = useState<PhotoPost[]>([]);
  const [activeProfiles, setActiveProfiles] = useState<Profile[]>([]);
  const [authorPresence, setAuthorPresence] = useState<Record<string, Profile['lastActiveAt']>>({});
  const [likedPostIds, setLikedPostIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [layoutMode, setLayoutMode] = useState<'feed' | 'grid'>('feed');
  const [feedFilter, setFeedFilter] = useState<'all' | 'photo' | 'video'>('all');
  const [showComposer, setShowComposer] = useState(false);

  // Composer state (supports fresh photo OR video from device gallery)
  const [composerMode, setComposerMode] = useState<'both' | 'photo' | 'video'>('both');
  const [selectedMedia, setSelectedMedia] = useState<SelectedMediaValue | null>({
    url: currentUserProfile.primaryPhotoUrl || PRESET_PORTRAITS[0].url,
    mediaType: 'photo',
  });
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [caption, setCaption] = useState('');
  const [location, setLocation] = useState(currentUserProfile.favoriteSpot || currentUserProfile.city);
  const [posting, setPosting] = useState(false);

  // Lightbox viewer state (Facebook-style full-screen photo/video viewer)
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [commentDraft, setCommentDraft] = useState('');
  const [commenting, setCommenting] = useState(false);

  // Book Me state
  const [bookHost, setBookHost] = useState<BookableHost | null>(null);
  const [toast, setToast] = useState('');
  const [seeding, setSeeding] = useState(false);

  const loadPosts = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'posts'), where('visibility', '==', 'public'), limit(40))
      );
      const list = snap.docs.map((d) => d.data() as PhotoPost);
      list.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setPosts(list);

      // Load real presence timestamps & active member directory for people search + Support
      getDocs(query(collection(db, 'profiles'), where('accountStatus', '==', 'active'), limit(60)))
        .then((profSnap) => {
          const map: Record<string, Profile['lastActiveAt']> = {};
          const list: Profile[] = [];
          profSnap.docs.forEach((d) => {
            const p = d.data() as Profile;
            list.push(p);
            map[p.userId] = p.lastActiveAt;
          });
          setActiveProfiles(list);
          setAuthorPresence(map);
        })
        .catch(() => {});

      const liked = new Set<string>();
      await Promise.all(
        list.slice(0, 20).map(async (p) => {
          const likeSnap = await getDoc(
            doc(db, 'posts', p.postId, 'likes', currentUserProfile.userId)
          );
          if (likeSnap.exists()) liked.add(p.postId);
        })
      );
      setLikedPostIds(liked);
      setLoading(false);
    } catch (err) {
      setLoading(false);
      handleFirestoreError(err, OperationType.LIST, 'posts');
    }
  };

  useEffect(() => {
    loadPosts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUserProfile.userId]);

  const q = searchQuery.trim().toLowerCase();
  const supportProfile = activeProfiles.find((p) => p.isSupport) || null;
  const matchingPeople = q
    ? activeProfiles.filter((p) => {
        const supportTag = p.isSupport ? 'support help emily' : '';
        return (
          p.displayName.toLowerCase().includes(q) ||
          p.city.toLowerCase().includes(q) ||
          (p.neighborhood || '').toLowerCase().includes(q) ||
          p.petName.toLowerCase().includes(q) ||
          p.petBreed.toLowerCase().includes(q) ||
          supportTag.includes(q)
        );
      })
    : [];
  const visiblePosts = posts.filter((p) => {
    const type = p.mediaType === 'video' ? 'video' : 'photo';
    if (feedFilter === 'photo' && type !== 'photo') return false;
    if (feedFilter === 'video' && type !== 'video') return false;
    if (!q) return true;
    return (
      p.authorName.toLowerCase().includes(q) ||
      p.caption.toLowerCase().includes(q) ||
      (p.petTag || '').toLowerCase().includes(q) ||
      (p.location || '').toLowerCase().includes(q)
    );
  });

  const activePost = activeIndex !== null ? visiblePosts[activeIndex] || null : null;

  useEffect(() => {
    if (!activePost) {
      setComments([]);
      return;
    }
    const cPath = `posts/${activePost.postId}/comments`;
    const q = query(collection(db, cPath), orderBy('createdAt', 'asc'), limit(50));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setComments(snap.docs.map((d) => d.data() as PostComment));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, cPath)
    );
    return unsub;
  }, [activePost?.postId]);

  useEffect(() => {
    if (activeIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') setActiveIndex(null);
      if (e.key === 'ArrowRight') {
        setActiveIndex((i) => (i === null || visiblePosts.length === 0 ? null : (i + 1) % visiblePosts.length));
      }
      if (e.key === 'ArrowLeft') {
        setActiveIndex((i) =>
          i === null || visiblePosts.length === 0 ? null : (i - 1 + visiblePosts.length) % visiblePosts.length
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, visiblePosts.length]);

  const handlePublishPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploadingMedia) return;
    const media = selectedMedia;
    if (!media?.url) {
      setToast('Pick a fresh photo or video from your gallery first.');
      return;
    }
    const finalUrl = media.url.slice(0, 1000);
    if (!finalUrl.startsWith('/src/assets/images/') && !finalUrl.startsWith('https://')) {
      setToast('Media link must be a gallery upload, preset portrait, or start with https://');
      return;
    }
    if (!caption.trim()) return;
    const leak = findPhoneLeakError({ Caption: caption, Location: location });
    if (leak) {
      setToast(leak);
      return;
    }
    setPosting(true);
    const postId = `post_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const isVideo = media.mediaType === 'video';
    try {
      await setDoc(doc(db, 'posts', postId), {
        postId,
        authorId: currentUserProfile.userId,
        authorName: currentUserProfile.displayName.slice(0, 60),
        authorPhoto: currentUserProfile.primaryPhotoUrl.slice(0, 1000),
        authorVerified: currentUserProfile.verificationStatus === 'approved',
        photoUrl: isVideo ? currentUserProfile.primaryPhotoUrl.slice(0, 1000) : finalUrl,
        mediaType: media.mediaType,
        ...(isVideo
          ? {
              videoUrl: finalUrl,
              thumbnailUrl: currentUserProfile.primaryPhotoUrl.slice(0, 1000),
              ...(media.durationSec !== undefined ? { durationSec: media.durationSec } : {}),
            }
          : {}),
        caption: caption.trim().slice(0, 600),
        petTag: `${currentUserProfile.petName} · ${currentUserProfile.petBreed}`.slice(0, 80),
        ...(location.trim() ? { location: location.trim().slice(0, 100) } : {}),
        visibility: 'public',
        likesCount: 0,
        commentsCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setCaption('');
      setSelectedMedia({
        url: currentUserProfile.primaryPhotoUrl || PRESET_PORTRAITS[0].url,
        mediaType: 'photo',
      });
      setShowComposer(false);
      setPosting(false);
      setToast(isVideo ? 'Video published to your feed and Watch tab.' : 'Photo published to your feed.');
      await loadPosts();
    } catch (err) {
      setPosting(false);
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
        await updateDoc(postRef, {
          likesCount: increment(-1),
          updatedAt: serverTimestamp(),
        });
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
        await setDoc(likeRef, {
          userId: currentUserProfile.userId,
          createdAt: serverTimestamp(),
        });
        await updateDoc(postRef, {
          likesCount: increment(1),
          updatedAt: serverTimestamp(),
        });
        setLikedPostIds((prev) => new Set(prev).add(post.postId));
        setPosts((prev) =>
          prev.map((p) =>
            p.postId === post.postId ? { ...p, likesCount: p.likesCount + 1 } : p
          )
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `posts/${post.postId}/likes`);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePost || !commentDraft.trim() || commenting) return;
    if (containsPhoneNumber(commentDraft)) {
      setToast(PHONE_BLOCK_ERROR);
      return;
    }
    setCommenting(true);
    const commentId = `cmt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const text = commentDraft.trim().slice(0, 400);
    setCommentDraft('');
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'posts', activePost.postId, 'comments', commentId), {
        commentId,
        postId: activePost.postId,
        authorId: currentUserProfile.userId,
        authorName: currentUserProfile.displayName.slice(0, 60),
        text,
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'posts', activePost.postId), {
        commentsCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setPosts((prev) =>
        prev.map((p) =>
          p.postId === activePost.postId ? { ...p, commentsCount: p.commentsCount + 1 } : p
        )
      );
      setCommenting(false);
    } catch (err) {
      setCommenting(false);
      setCommentDraft(text);
      handleFirestoreError(err, OperationType.CREATE, `posts/${activePost.postId}/comments/${commentId}`);
    }
  };

  const handleDeletePost = async (post: PhotoPost) => {
    try {
      await deleteDoc(doc(db, 'posts', post.postId));
      setPosts((prev) => prev.filter((p) => p.postId !== post.postId));
      if (activePost?.postId === post.postId) setActiveIndex(null);
      setToast('Photo deleted.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `posts/${post.postId}`);
    }
  };

  const handleSeedPosts = async () => {
    if (!isAdmin) return;
    setSeeding(true);
    try {
      const batch = writeBatch(db);
      for (const item of SEED_SAMPLE_POSTS) {
        batch.set(doc(db, 'posts', item.postId), {
          ...item,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      const expiresAt = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
      for (const story of SEED_SAMPLE_STORIES) {
        batch.set(doc(db, 'stories', story.storyId), {
          ...story,
          createdAt: serverTimestamp(),
          expiresAt,
        });
      }
      await batch.commit();
      setSeeding(false);
      setToast('Sample photo feed and stories loaded.');
      await loadPosts();
    } catch (err) {
      setSeeding(false);
      handleFirestoreError(err, OperationType.WRITE, 'posts');
    }
  };

  const openBookForPost = (post: PhotoPost) => {
    setBookHost({
      userId: post.authorId,
      displayName: post.authorName,
      photoUrl: post.authorPhoto,
      petLabel: post.petTag || 'Verified Gusii Meet member',
      defaultLocation: post.location,
    });
  };

  // Deduplicated quick-book list from feed authors
  const quickBookMembers = Array.from(
    new Map(
      posts
        .filter((p) => p.authorId !== currentUserProfile.userId)
        .map((p) => [p.authorId, p])
    ).values()
  ).slice(0, 5);

  return (
    <div className="max-w-[1440px] mx-auto px-3 sm:px-5 py-5">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT SIDEBAR: Classic Facebook-style Shortcut Rail */}
        <aside className="hidden lg:block lg:col-span-3 sticky top-20 space-y-1">
          <button
            onClick={() => onNavigate?.('profile')}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-[#E4E6EB]/70 transition-colors text-left cursor-pointer"
          >
            <div className="w-9 h-9 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
              <SafeImage
                src={currentUserProfile.primaryPhotoUrl}
                alt={currentUserProfile.displayName}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#050505] truncate flex items-center gap-1">
                <span className="truncate">{currentUserProfile.displayName}</span>
                {currentUserProfile.verificationStatus === 'approved' && (
                  <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" />
                )}
              </p>
              <p className="text-xs text-[#65676B] truncate">{currentUserProfile.petName}</p>
            </div>
          </button>

          <button
            onClick={() => onNavigate?.('discover')}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-[#E4E6EB]/70 transition-colors text-sm font-medium text-[#050505] cursor-pointer"
          >
            <span className="w-9 h-9 rounded-full bg-[#E7F3FF] text-[#1877F2] flex items-center justify-center shrink-0">
              <Flame className="w-4 h-4" />
            </span>
            Swipe & Match
          </button>

          <button
            onClick={() => onNavigate?.('videos')}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-[#E4E6EB]/70 transition-colors text-sm font-medium text-[#050505] cursor-pointer"
          >
            <span className="w-9 h-9 rounded-full bg-[#FEE4E2] text-[#E41E3F] flex items-center justify-center shrink-0">
              <PlaySquare className="w-4 h-4" />
            </span>
            Videos & Watch
          </button>

          <button
            onClick={() => setLayoutMode(layoutMode === 'feed' ? 'grid' : 'feed')}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-[#E4E6EB]/70 transition-colors text-sm font-medium text-[#050505] cursor-pointer"
          >
            <span className="w-9 h-9 rounded-full bg-[#E7F3FF] text-[#1877F2] flex items-center justify-center shrink-0">
              {layoutMode === 'feed' ? <LayoutGrid className="w-4 h-4" /> : <Rows3 className="w-4 h-4" />}
            </span>
            {layoutMode === 'feed' ? 'Photo Grid View' : 'Classic Feed View'}
          </button>

          <button
            onClick={() => onNavigate?.('matches')}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-[#E4E6EB]/70 transition-colors text-sm font-medium text-[#050505] cursor-pointer"
          >
            <span className="w-9 h-9 rounded-full bg-[#E7F3FF] text-[#1877F2] flex items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4" />
            </span>
            Chats & Book Me Requests
          </button>

          <button
            onClick={() => onNavigate?.('services')}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-[#E4E6EB]/70 transition-colors text-sm font-medium text-[#050505] cursor-pointer"
          >
            <span className="w-9 h-9 rounded-full bg-[#E7F3FF] text-[#1877F2] flex items-center justify-center shrink-0">
              <CreditCard className="w-4 h-4" />
            </span>
            Services & Payments
          </button>

          <button
            onClick={() => onNavigate?.('profile')}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-[#E4E6EB]/70 transition-colors text-sm font-medium text-[#050505] cursor-pointer"
          >
            <span className="w-9 h-9 rounded-full bg-[#E7F3FF] text-[#1877F2] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </span>
            Verify Profile
          </button>

          <div className="pt-4 mt-4 border-t border-[#CED0D4] space-y-2">
            {supportProfile ? (
              <button
                type="button"
                onClick={() => onViewProfile?.(supportProfile.userId)}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-white border border-[#E4E6EB] hover:bg-[#E7F3FF]/60 transition-colors text-left cursor-pointer"
              >
                <div className="w-9 h-9 rounded-full overflow-hidden border border-[#1877F2] shrink-0">
                  <SafeImage
                    src={supportProfile.primaryPhotoUrl}
                    alt={supportProfile.displayName}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#050505] flex items-center gap-1 truncate">
                    <span className="truncate">{supportProfile.displayName}</span>
                    <span className="text-[10px] font-bold text-[#1877F2]">Support</span>
                  </p>
                  <p className="text-[10px] text-[#65676B] truncate">{SUPPORT_EMAIL}</p>
                </div>
              </button>
            ) : (
              <a
                href={`mailto:${SUPPORT_EMAIL}`}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-white border border-[#E4E6EB] hover:bg-[#E7F3FF]/60 transition-colors text-left"
              >
                <span className="w-9 h-9 rounded-full bg-[#E7F3FF] text-[#1877F2] flex items-center justify-center shrink-0">
                  <Headphones className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#050505]">Gusii Meet Support</p>
                  <p className="text-[10px] text-[#65676B] truncate">{SUPPORT_EMAIL}</p>
                </div>
              </a>
            )}
            <p className="px-3 text-[11px] text-[#65676B] leading-relaxed">
              Gusii Meet · Age 18+ confirmed · Both men and women verified by admin for safety.
            </p>
          </div>
        </aside>

        {/* CENTER COLUMN: Iconic Facebook Feed (Stories + Composer + Photo Posts) */}
        <div className="lg:col-span-6 space-y-4 max-w-[680px] w-full mx-auto">
          {toast && (
            <div className="text-xs font-medium text-[#1877F2] bg-[#E7F3FF] border border-[#1877F2]/20 px-4 py-2.5 rounded-xl flex items-center justify-between">
              <span>{toast}</span>
              <button onClick={() => setToast('')} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {q && (
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 space-y-3 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#050505]">
                  People matching “{searchQuery.trim()}”
                </h2>
                <span className="text-xs text-[#65676B] tabular-nums">{matchingPeople.length}</span>
              </div>
              {matchingPeople.length === 0 ? (
                <p className="text-xs text-[#65676B]">No member profiles match that name or location.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {matchingPeople.slice(0, 6).map((person) => (
                    <button
                      key={person.userId}
                      type="button"
                      onClick={() => onViewProfile?.(person.userId)}
                      className="flex items-center gap-3 p-2.5 rounded-xl border border-[#E4E6EB] hover:bg-[#F0F2F5] text-left cursor-pointer"
                    >
                      <div className="w-10 h-10 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                        <SafeImage src={person.primaryPhotoUrl} alt={person.displayName} className="w-full h-full object-cover" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#050505] flex items-center gap-1 truncate">
                          <span className="truncate">{person.displayName}</span>
                          {person.verificationStatus === 'approved' && (
                            <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] shrink-0" />
                          )}
                          {person.isSupport && (
                            <span className="text-[10px] font-bold text-[#1877F2]">Support</span>
                          )}
                        </p>
                        <p className="text-[11px] text-[#65676B] truncate">
                          {person.city} · {person.petName}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Real Facebook-Style Stories Strip, Creator & Auto-Advancing Viewer */}
          <StoriesBarAndViewer
            currentUserProfile={currentUserProfile}
            isAdmin={isAdmin}
            onBookHost={(host) => setBookHost(host)}
            onViewProfile={onViewProfile}
            onNotify={(msg) => setToast(msg)}
          />

          {/* Classic Facebook-Style Post Composer Card */}
          <div className="bg-white rounded-xl border border-[#E4E6EB] shadow-[0_1px_2px_rgba(0,0,0,0.06)] p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                <SafeImage
                  src={currentUserProfile.primaryPhotoUrl}
                  alt={currentUserProfile.displayName}
                  className="w-full h-full object-cover"
                />
              </div>
              <button
                onClick={() => {
                  setComposerMode('both');
                  setShowComposer((v) => !v);
                }}
                className="flex-1 text-left px-4 py-2.5 rounded-full bg-[#F0F2F5] hover:bg-[#E4E6EB] text-sm text-[#65676B] transition-colors cursor-pointer truncate"
              >
                Share a photo, video, or meetup plan, {currentUserProfile.displayName.split(' ')[0]}...
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1 mt-3 pt-2.5 border-t border-[#E4E6EB]">
              <button
                onClick={() => {
                  setComposerMode('photo');
                  setShowComposer(true);
                }}
                className="flex items-center justify-center gap-2 py-2 rounded-lg hover:bg-[#F0F2F5] text-xs font-semibold text-[#65676B] cursor-pointer"
              >
                <ImagePlus className="w-4 h-4 text-[#45BD62]" />
                <span>Photo</span>
              </button>
              <button
                onClick={() => {
                  setComposerMode('video');
                  setSelectedMedia(null);
                  setShowComposer(true);
                }}
                className="flex items-center justify-center gap-2 py-2 rounded-lg hover:bg-[#F0F2F5] text-xs font-semibold text-[#65676B] cursor-pointer"
              >
                <Video className="w-4 h-4 text-[#F02849]" />
                <span>Video</span>
              </button>
              <button
                onClick={() => onNavigate?.('discover')}
                className="flex items-center justify-center gap-2 py-2 rounded-lg hover:bg-[#F0F2F5] text-xs font-semibold text-[#65676B] cursor-pointer"
              >
                <Flame className="w-4 h-4 text-[#1877F2]" />
                <span>Swipe mode</span>
              </button>
            </div>

            {showComposer && (
              <form
                onSubmit={handlePublishPost}
                className="mt-4 pt-4 border-t border-[#E4E6EB] space-y-3.5"
              >
                <GalleryMediaPicker
                  uid={currentUserProfile.userId}
                  folder="posts"
                  mode={composerMode}
                  value={selectedMedia}
                  onChange={setSelectedMedia}
                  showPresets={composerMode !== 'video'}
                  uploadingStateChange={setUploadingMedia}
                  label={
                    composerMode === 'video'
                      ? 'Upload a fresh video from your gallery'
                      : 'Add a fresh photo or video from your gallery'
                  }
                />
                <textarea
                  rows={3}
                  required
                  maxLength={600}
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="Write a caption..."
                  className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
                />
                <input
                  type="text"
                  maxLength={100}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Check-in location"
                  className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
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
                    disabled={posting || uploadingMedia || !selectedMedia?.url || !caption.trim()}
                    className="px-5 py-2 text-xs font-bold rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white disabled:opacity-50 cursor-pointer"
                  >
                    {uploadingMedia ? 'Uploading...' : posting ? 'Posting...' : 'Post'}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Feed Filter Tabs (All / Photos / Videos) + Grid Switch */}
          <div className="flex items-center justify-between gap-2 bg-white rounded-xl border border-[#E4E6EB] px-3 py-2 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            <div className="flex items-center gap-1">
              {(
                [
                  ['all', 'All feed'],
                  ['photo', 'Photos'],
                  ['video', 'Videos'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setFeedFilter(key);
                    setActiveIndex(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    feedFilter === key
                      ? 'bg-[#E7F3FF] text-[#1877F2]'
                      : 'text-[#65676B] hover:bg-[#F0F2F5]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setLayoutMode(layoutMode === 'feed' ? 'grid' : 'feed')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
              aria-label="Toggle layout"
            >
              {layoutMode === 'feed' ? <LayoutGrid className="w-4 h-4" /> : <Rows3 className="w-4 h-4" />}
              <span className="hidden sm:inline">{layoutMode === 'feed' ? 'Grid' : 'Feed'}</span>
            </button>
          </div>

          {/* Posts Feed or Album Grid */}
          {loading ? (
            <div className="space-y-4">
              <div className="h-[460px] rounded-xl bg-white border border-[#E4E6EB] animate-pulse" />
            </div>
          ) : visiblePosts.length === 0 ? (
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-10 text-center">
              <h2 className="text-lg font-bold text-[#050505] mb-1">
                {feedFilter === 'video' ? 'No videos yet' : 'Welcome to Gusii Meet'}
              </h2>
              <p className="text-sm text-[#65676B] mb-5">
                {feedFilter === 'video'
                  ? 'Upload a fresh video from your phone gallery to kick off the Watch feed.'
                  : 'Post your first photo or video from your gallery, or load the sample member feed.'}
              </p>
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  onClick={() => {
                    setComposerMode(feedFilter === 'video' ? 'video' : 'both');
                    if (feedFilter === 'video') setSelectedMedia(null);
                    setShowComposer(true);
                  }}
                  className="px-5 py-2.5 text-sm font-bold rounded-lg bg-[#1877F2] text-white cursor-pointer"
                >
                  {feedFilter === 'video' ? 'Upload video' : 'Create post'}
                </button>
                {isAdmin && feedFilter !== 'video' && (
                  <button
                    onClick={handleSeedPosts}
                    disabled={seeding}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#E7F3FF] text-[#1877F2] cursor-pointer"
                  >
                    <Database className="w-4 h-4" />
                    {seeding ? 'Loading...' : 'Load sample feed'}
                  </button>
                )}
              </div>
            </div>
          ) : layoutMode === 'grid' ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {visiblePosts.map((post, idx) => (
                <button
                  key={post.postId}
                  onClick={() => setActiveIndex(idx)}
                  className="group relative aspect-[3/4] rounded-xl overflow-hidden bg-[#1C1E21] border border-[#E4E6EB] cursor-pointer text-left"
                >
                  {post.mediaType === 'video' && post.videoUrl ? (
                    <>
                      <video
                        src={post.videoUrl}
                        poster={post.thumbnailUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-black/65 text-white text-[10px] font-semibold inline-flex items-center gap-1">
                        <Video className="w-3 h-3" />
                        {post.durationSec ? formatDuration(post.durationSec) : 'Video'}
                      </span>
                    </>
                  ) : (
                    <SafeImage
                      src={post.photoUrl}
                      alt={post.caption}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  )}
                  <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/80 to-transparent p-3 flex flex-col justify-end text-white">
                    <p className="text-xs font-semibold truncate">{post.authorName}</p>
                    <p className="text-[11px] text-white/85 tabular-nums">
                      {post.likesCount} likes · {post.commentsCount} comments
                    </p>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            visiblePosts.map((post, idx) => {
              const isLiked = likedPostIds.has(post.postId);
              const isMine = post.authorId === currentUserProfile.userId;
              const isVideo = post.mediaType === 'video' && !!post.videoUrl;
              return (
                <article
                  key={post.postId}
                  className="surface-card rounded-2xl overflow-hidden"
                >
                  {/* Post Header */}
                  <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onViewProfile?.(post.authorId)}
                      className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                    >
                      <div className="relative w-10 h-10 shrink-0">
                        <div className="w-10 h-10 rounded-full overflow-hidden border border-[#E4E6EB]">
                          <SafeImage
                            src={post.authorPhoto}
                            alt={post.authorName}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        {(isMine || getPresenceInfo(authorPresence[post.authorId]).online) && (
                          <span
                            className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#22C55E] ring-2 ring-white"
                            title="Online now"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1 text-[15px] font-semibold text-[#050505] hover:underline leading-snug">
                          <span className="truncate">{post.authorName}</span>
                          {post.authorVerified && (
                            <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" />
                          )}
                        </div>
                        <p className="text-xs text-[#65676B] truncate">
                          {formatRelativeTime(post.createdAt)}
                          {post.petTag ? ` · ${post.petTag}` : ''}
                          {post.location ? ` · ${post.location}` : ''}
                          {(isMine || getPresenceInfo(authorPresence[post.authorId]).online) && (
                            <span className="text-[#15803D] font-semibold"> · Online</span>
                          )}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isMine && (
                        <button
                          onClick={() => openBookForPost(post)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white cursor-pointer whitespace-nowrap"
                        >
                          <Calendar className="w-3.5 h-3.5" />
                          Book Me
                        </button>
                      )}
                      {(isMine || isAdmin) && (
                        <button
                          onClick={() => handleDeletePost(post)}
                          aria-label="Delete post"
                          className="p-2 rounded-full text-[#65676B] hover:bg-[#F0F2F5] hover:text-[#D92D20] cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Caption */}
                  <p className="px-4 pb-3 text-[15px] text-[#050505] leading-relaxed">
                    {maskPhoneNumbers(post.caption)}
                  </p>

                  {/* Media: Video Player OR Full-Bleed Clickable Photo */}
                  {isVideo ? (
                    <div className="relative bg-black">
                      <video
                        src={post.videoUrl}
                        poster={post.thumbnailUrl}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full max-h-[560px] object-contain mx-auto"
                      />
                    </div>
                  ) : (
                    <button
                      onClick={() => setActiveIndex(idx)}
                      className="block w-full bg-[#1C1E21] aspect-[4/5] max-h-[600px] overflow-hidden cursor-zoom-in"
                      aria-label="Open full-screen photo viewer"
                    >
                      <SafeImage
                        src={post.photoUrl}
                        alt={`${post.authorName}: ${post.caption}`}
                        className="w-full h-full object-cover hover:opacity-95 transition-opacity"
                      />
                    </button>
                  )}

                  {/* Reactions Count Row */}
                  <div className="px-4 py-2 flex items-center justify-between text-xs text-[#65676B] tabular-nums">
                    <span>{post.likesCount} {post.likesCount === 1 ? 'like' : 'likes'}</span>
                    <button
                      onClick={() => setActiveIndex(idx)}
                      className="hover:underline cursor-pointer"
                    >
                      {post.commentsCount} {post.commentsCount === 1 ? 'comment' : 'comments'}
                    </button>
                  </div>

                  {/* Classic 3-Button Action Bar */}
                  <div className="mx-4 py-1 border-t border-[#E4E6EB] grid grid-cols-3 gap-1">
                    <button
                      onClick={() => handleToggleLike(post)}
                      className={`flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                        isLiked
                          ? 'text-[#1877F2] bg-[#E7F3FF]/60'
                          : 'text-[#65676B] hover:bg-[#F0F2F5]'
                      }`}
                    >
                      <ThumbsUp className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
                      Like
                    </button>
                    <button
                      onClick={() => setActiveIndex(idx)}
                      className="flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-semibold text-[#65676B] hover:bg-[#F0F2F5] transition-colors cursor-pointer"
                    >
                      <MessageSquare className="w-4 h-4" />
                      Comment
                    </button>
                    {!isMine ? (
                      <button
                        onClick={() => openBookForPost(post)}
                        className="flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-semibold text-[#1877F2] hover:bg-[#E7F3FF] transition-colors cursor-pointer"
                      >
                        <Calendar className="w-4 h-4" />
                        Book Me
                      </button>
                    ) : (
                      <button
                        onClick={() => setActiveIndex(idx)}
                        className="flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-semibold text-[#65676B] hover:bg-[#F0F2F5] transition-colors cursor-pointer"
                      >
                        {isVideo ? 'Watch' : 'View photo'}
                      </button>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>

        {/* RIGHT SIDEBAR: Quick Book Me & Featured Services */}
        <aside className="hidden lg:block lg:col-span-3 sticky top-20 space-y-5">
          {currentUserProfile.verificationStatus !== 'approved' && (
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-bold text-[#050505]">
                <ShieldCheck className="w-4 h-4 text-[#1877F2]" />
                Verify your account
              </div>
              <p className="text-xs text-[#65676B] leading-relaxed">
                Both men and women verify identity for admin approval and the blue verified badge.
              </p>
              <button
                onClick={() => onNavigate?.('profile')}
                className="w-full py-2 text-xs font-bold rounded-lg bg-[#E7F3FF] text-[#1877F2] hover:bg-[#DBEAFE] cursor-pointer"
              >
                {currentUserProfile.verificationStatus === 'pending' ? 'Pending review' : 'Get verified'}
              </button>
            </div>
          )}

          <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#65676B]">Available to Book</h3>
              <button
                onClick={() => onNavigate?.('discover')}
                className="text-xs font-medium text-[#1877F2] hover:underline cursor-pointer"
              >
                Swipe all
              </button>
            </div>

            {quickBookMembers.length === 0 ? (
              <p className="text-xs text-[#65676B]">Post or load feed photos to see members here.</p>
            ) : (
              <div className="space-y-2.5">
                {quickBookMembers.map((p) => (
                  <div key={p.authorId} className="flex items-center justify-between gap-2.5">
                    <button
                      type="button"
                      onClick={() => onViewProfile?.(p.authorId)}
                      className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                        <SafeImage src={p.authorPhoto} alt={p.authorName} className="w-full h-full object-cover" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#050505] hover:underline truncate flex items-center gap-1">
                          <span className="truncate">{p.authorName}</span>
                          {p.authorVerified && <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] shrink-0" />}
                        </p>
                        <p className="text-[11px] text-[#65676B] truncate">{p.petTag || 'Verified'}</p>
                      </div>
                    </button>
                    <button
                      onClick={() => openBookForPost(p)}
                      className="px-2.5 py-1 text-[11px] font-bold rounded-md bg-[#E7F3FF] text-[#1877F2] hover:bg-[#1877F2] hover:text-white transition-colors shrink-0 cursor-pointer"
                    >
                      Book
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 space-y-2">
            <h3 className="text-sm font-bold text-[#65676B]">Sponsored Services</h3>
            <button
              onClick={() => onNavigate?.('services')}
              className="w-full text-left p-2.5 rounded-lg hover:bg-[#F0F2F5] transition-colors cursor-pointer"
            >
              <p className="text-xs font-bold text-[#050505]">Gusii Plus Membership</p>
              <p className="text-[11px] text-[#65676B]">Unlimited swipes, priority Book Me & filters</p>
            </button>
            <button
              onClick={() => onNavigate?.('services')}
              className="w-full text-left p-2.5 rounded-lg hover:bg-[#F0F2F5] transition-colors cursor-pointer"
            >
              <p className="text-xs font-bold text-[#050505]">Express Verification Review</p>
              <p className="text-[11px] text-[#65676B]">Same-day admin approval for your badge</p>
            </button>
          </div>
        </aside>
      </div>

      {/* Facebook-Style Full-Screen Photo Lightbox Viewer */}
      {activePost && activeIndex !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex flex-col lg:flex-row"
          role="dialog"
          aria-modal="true"
          aria-label="Photo viewer"
        >
          <div className="relative flex-1 flex items-center justify-center p-4 sm:p-8 min-h-[45vh]">
            <button
              onClick={() => setActiveIndex(null)}
              aria-label="Close photo viewer"
              className="absolute top-4 left-4 z-10 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            {visiblePosts.length > 1 && (
              <>
                <button
                  onClick={() => setActiveIndex((activeIndex - 1 + visiblePosts.length) % visiblePosts.length)}
                  aria-label="Previous media"
                  className="absolute left-4 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-6 h-6" />
                </button>
                <button
                  onClick={() => setActiveIndex((activeIndex + 1) % visiblePosts.length)}
                  aria-label="Next media"
                  className="absolute right-4 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-6 h-6" />
                </button>
              </>
            )}

            {activePost.mediaType === 'video' && activePost.videoUrl ? (
              <video
                src={activePost.videoUrl}
                poster={activePost.thumbnailUrl}
                controls
                autoPlay
                playsInline
                className="max-h-[82vh] max-w-full rounded-lg"
              />
            ) : (
              <SafeImage
                src={activePost.photoUrl}
                alt={activePost.caption}
                className="max-h-[82vh] max-w-full rounded-lg object-contain"
                objectPosition="object-center"
              />
            )}
            <span className="absolute bottom-4 left-1/2 -translate-x-1/2 text-xs text-white/75 font-mono tabular-nums">
              {activeIndex + 1} / {visiblePosts.length}
            </span>
          </div>

          <aside className="w-full lg:w-[390px] bg-white flex flex-col max-h-[55vh] lg:max-h-screen border-t lg:border-t-0 lg:border-l border-[#E4E6EB]">
            <div className="p-4 border-b border-[#E4E6EB] space-y-3">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const uid = activePost.authorId;
                    setActiveIndex(null);
                    onViewProfile?.(uid);
                  }}
                  className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                    <SafeImage src={activePost.authorPhoto} alt={activePost.authorName} className="w-full h-full object-cover" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#050505] hover:underline truncate flex items-center gap-1">
                      <span className="truncate">{activePost.authorName}</span>
                      {activePost.authorVerified && <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" />}
                    </p>
                    <p className="text-xs text-[#65676B] truncate">{activePost.petTag}</p>
                  </div>
                </button>
                {activePost.authorId !== currentUserProfile.userId && (
                  <button
                    onClick={() => openBookForPost(activePost)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white shrink-0 cursor-pointer"
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    Book Me
                  </button>
                )}
              </div>

              <p className="text-sm text-[#050505] leading-relaxed">{maskPhoneNumbers(activePost.caption)}</p>
              {activePost.location && (
                <p className="inline-flex items-center gap-1 text-xs text-[#65676B]">
                  <MapPin className="w-3.5 h-3.5 text-[#1877F2]" />
                  {activePost.location}
                </p>
              )}

              <div className="flex items-center gap-5 pt-2 border-t border-[#E4E6EB]">
                <button
                  onClick={() => handleToggleLike(activePost)}
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer tabular-nums ${
                    likedPostIds.has(activePost.postId) ? 'text-[#1877F2]' : 'text-[#65676B]'
                  }`}
                >
                  <ThumbsUp
                    className={`w-4 h-4 ${likedPostIds.has(activePost.postId) ? 'fill-current' : ''}`}
                  />
                  {activePost.likesCount} Likes
                </button>
                <span className="inline-flex items-center gap-1.5 text-xs text-[#65676B] tabular-nums">
                  <MessageSquare className="w-4 h-4" />
                  {comments.length} Comments
                </span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#F0F2F5]">
              {comments.length === 0 ? (
                <p className="text-xs text-[#65676B] text-center py-6">
                  No comments yet. Be the first to comment.
                </p>
              ) : (
                comments.map((c) => (
                  <div key={c.commentId} className="bg-white rounded-2xl px-3.5 py-2 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
                    <p className="text-xs font-bold text-[#050505]">{c.authorName}</p>
                    <p className="text-xs text-[#050505] mt-0.5 break-words">{maskPhoneNumbers(c.text)}</p>
                  </div>
                ))
              )}
            </div>

            <form
              onSubmit={handleAddComment}
              className="p-3 border-t border-[#E4E6EB] flex items-center gap-2 bg-white"
            >
              <input
                type="text"
                value={commentDraft}
                onChange={(e) => setCommentDraft(e.target.value)}
                maxLength={400}
                placeholder="Write a comment..."
                className="flex-1 px-4 py-2 text-xs bg-[#F0F2F5] rounded-full focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
              />
              <button
                type="submit"
                disabled={!commentDraft.trim() || commenting}
                aria-label="Send comment"
                className="h-9 w-9 rounded-full bg-[#1877F2] text-white flex items-center justify-center disabled:opacity-40 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </aside>
        </div>
      )}

      {bookHost && (
        <BookMeModal
          isOpen={!!bookHost}
          onClose={() => setBookHost(null)}
          requester={currentUserProfile}
          host={bookHost}
          onBooked={(summary) => setToast(summary)}
        />
      )}
    </div>
  );
};
