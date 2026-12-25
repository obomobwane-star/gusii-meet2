import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Eye,
  Pause,
  Play,
  Plus,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { Profile, Story } from '../types';
import { formatRelativeTime, PRESET_PORTRAITS, SEED_SAMPLE_STORIES } from '../constants';
import { SafeImage } from './SafeImage';
import { GalleryMediaPicker, SelectedMediaValue } from './GalleryMediaPicker';
import { BookableHost } from './BookMeModal';
import { containsPhoneNumber, maskPhoneNumbers, PHONE_BLOCK_ERROR } from '../lib/phoneGuard';

interface StoriesBarAndViewerProps {
  currentUserProfile: Profile;
  isAdmin: boolean;
  onBookHost: (host: BookableHost) => void;
  onViewProfile?: (userId: string) => void;
  onNotify: (msg: string) => void;
}

const PHOTO_STORY_MS = 5000;

export const StoriesBarAndViewer: React.FC<StoriesBarAndViewerProps> = ({
  currentUserProfile,
  isAdmin,
  onBookHost,
  onViewProfile,
  onNotify,
}) => {
  const [stories, setStories] = useState<Story[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [seeding, setSeeding] = useState(false);

  // Create Story state
  const [storyMedia, setStoryMedia] = useState<SelectedMediaValue | null>({
    url: currentUserProfile.primaryPhotoUrl || PRESET_PORTRAITS[0].url,
    mediaType: 'photo',
  });
  const [storyCaption, setStoryCaption] = useState('');
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [publishing, setPublishing] = useState(false);

  // Viewer state
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const viewedIdsRef = useRef<Set<string>>(new Set());
  const videoRef = useRef<HTMLVideoElement>(null);

  const loadStories = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'stories'), where('visibility', '==', 'public'), limit(30))
      );
      const now = Date.now();
      const list = snap.docs
        .map((d) => d.data() as Story)
        .filter((s) => !s.expiresAt || typeof s.expiresAt.toMillis !== 'function' || s.expiresAt.toMillis() > now);
      list.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setStories(list);
      setLoading(false);
    } catch (err) {
      setLoading(false);
      handleFirestoreError(err, OperationType.LIST, 'stories');
    }
  };

  useEffect(() => {
    loadStories();
  }, [currentUserProfile.userId]);

  const activeStory = viewerIndex !== null ? stories[viewerIndex] || null : null;

  // Group count hint / active stories order
  const uniqueStories = useMemo(() => stories, [stories]);

  // Increment views once per session when opening a story
  useEffect(() => {
    if (!activeStory) return;
    setProgressPct(0);
    setPaused(false);
    if (
      activeStory.authorId !== currentUserProfile.userId &&
      !viewedIdsRef.current.has(activeStory.storyId)
    ) {
      viewedIdsRef.current.add(activeStory.storyId);
      updateDoc(doc(db, 'stories', activeStory.storyId), {
        viewsCount: increment(1),
      }).catch(() => {});
      setStories((prev) =>
        prev.map((s) =>
          s.storyId === activeStory.storyId ? { ...s, viewsCount: s.viewsCount + 1 } : s
        )
      );
    }
  }, [activeStory?.storyId, currentUserProfile.userId]);

  // Auto-advance timer for photo stories
  useEffect(() => {
    if (!activeStory || paused || activeStory.mediaType === 'video') return;
    const stepMs = 50;
    const incrementPct = (stepMs / PHOTO_STORY_MS) * 100;
    const timer = window.setInterval(() => {
      setProgressPct((prev) => {
        if (prev + incrementPct >= 100) {
          setViewerIndex((idx) => {
            if (idx === null) return null;
            return idx + 1 < stories.length ? idx + 1 : null;
          });
          return 0;
        }
        return prev + incrementPct;
      });
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [activeStory?.storyId, activeStory?.mediaType, paused, stories.length]);

  // Pause/play video synced with pause button
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || activeStory?.mediaType !== 'video') return;
    if (paused) {
      vid.pause();
    } else {
      vid.play().catch(() => {});
    }
  }, [paused, activeStory?.storyId, activeStory?.mediaType]);

  // Keyboard navigation inside viewer
  useEffect(() => {
    if (viewerIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewerIndex(null);
      if (e.key === 'ArrowRight') {
        setViewerIndex((i) => (i === null ? null : i + 1 < stories.length ? i + 1 : null));
      }
      if (e.key === 'ArrowLeft') {
        setViewerIndex((i) => (i === null ? null : Math.max(0, i - 1)));
      }
      if (e.key === ' ') {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewerIndex, stories.length]);

  const handlePublishStory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storyMedia?.url || uploadingMedia) return;
    if (storyCaption.trim() && containsPhoneNumber(storyCaption)) {
      onNotify(PHONE_BLOCK_ERROR);
      return;
    }
    setPublishing(true);
    const storyId = `story_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const expiresAt = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
    try {
      await setDoc(doc(db, 'stories', storyId), {
        storyId,
        authorId: currentUserProfile.userId,
        authorName: currentUserProfile.displayName.slice(0, 60),
        authorPhoto: currentUserProfile.primaryPhotoUrl.slice(0, 1000),
        authorVerified: currentUserProfile.verificationStatus === 'approved',
        mediaType: storyMedia.mediaType,
        mediaUrl: storyMedia.url.slice(0, 1000),
        ...(storyCaption.trim() ? { caption: storyCaption.trim().slice(0, 200) } : {}),
        petTag: `${currentUserProfile.petName} · ${currentUserProfile.petBreed}`.slice(0, 80),
        visibility: 'public',
        viewsCount: 0,
        createdAt: serverTimestamp(),
        expiresAt,
      });
      setStoryCaption('');
      setShowCreate(false);
      setPublishing(false);
      onNotify('Your story is live for 24 hours.');
      await loadStories();
    } catch (err) {
      setPublishing(false);
      handleFirestoreError(err, OperationType.CREATE, `stories/${storyId}`);
    }
  };

  const handleDeleteStory = async (story: Story) => {
    try {
      await deleteDoc(doc(db, 'stories', story.storyId));
      setStories((prev) => {
        const next = prev.filter((s) => s.storyId !== story.storyId);
        if (next.length === 0) setViewerIndex(null);
        else setViewerIndex((idx) => (idx === null ? null : Math.min(idx, next.length - 1)));
        return next;
      });
      onNotify('Story deleted.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `stories/${story.storyId}`);
    }
  };

  const handleSeedStories = async () => {
    if (!isAdmin) return;
    setSeeding(true);
    try {
      const batch = writeBatch(db);
      const expiresAt = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
      for (const s of SEED_SAMPLE_STORIES) {
        batch.set(doc(db, 'stories', s.storyId), {
          ...s,
          createdAt: serverTimestamp(),
          expiresAt,
        });
      }
      await batch.commit();
      setSeeding(false);
      onNotify('Sample stories loaded.');
      await loadStories();
    } catch (err) {
      setSeeding(false);
      handleFirestoreError(err, OperationType.WRITE, 'stories');
    }
  };

  return (
    <>
      {/* Horizontal Facebook-Style Stories Strip */}
      <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1">
        {/* Create Story Card */}
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="relative w-28 sm:w-[118px] h-[190px] shrink-0 rounded-xl overflow-hidden bg-white border border-[#E4E6EB] shadow-[0_1px_2px_rgba(0,0,0,0.06)] flex flex-col cursor-pointer group"
        >
          <div className="h-[132px] overflow-hidden bg-[#E4E6EB]">
            <SafeImage
              src={currentUserProfile.primaryPhotoUrl}
              alt="Create story"
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            />
          </div>
          <div className="relative flex-1 pt-5 pb-2 px-1.5 text-center bg-white flex items-end justify-center">
            <span className="absolute -top-4 left-1/2 -translate-x-1/2 w-8 h-8 rounded-full bg-[#1877F2] text-white border-4 border-white flex items-center justify-center shadow-xs">
              <Plus className="w-4 h-4" />
            </span>
            <span className="text-[11px] font-semibold text-[#050505] leading-tight">
              Create story
            </span>
          </div>
        </button>

        {loading &&
          [0, 1, 2].map((i) => (
            <div
              key={i}
              className="w-28 sm:w-[118px] h-[190px] shrink-0 rounded-xl bg-[#E4E6EB] animate-pulse"
            />
          ))}

        {!loading &&
          uniqueStories.map((story, idx) => (
            <button
              key={story.storyId}
              type="button"
              onClick={() => setViewerIndex(idx)}
              className="relative w-28 sm:w-[118px] h-[190px] shrink-0 rounded-xl overflow-hidden bg-[#050505] shadow-[0_1px_2px_rgba(0,0,0,0.1)] group cursor-pointer text-left"
            >
              {story.mediaType === 'video' ? (
                <video
                  src={story.mediaUrl}
                  muted
                  playsInline
                  preload="metadata"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              ) : (
                <SafeImage
                  src={story.mediaUrl}
                  alt={story.authorName}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/25" />
              <div className="absolute top-2.5 left-2.5 w-9 h-9 rounded-full overflow-hidden border-[3px] border-[#1877F2] bg-white">
                <SafeImage
                  src={story.authorPhoto}
                  alt={story.authorName}
                  className="w-full h-full object-cover"
                />
              </div>
              {story.mediaType === 'video' && (
                <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-black/55 text-white flex items-center justify-center">
                  <Play className="w-3 h-3 fill-current" />
                </span>
              )}
              <p className="absolute bottom-2.5 left-2.5 right-2.5 text-[11px] font-semibold text-white leading-tight line-clamp-2">
                {story.authorName}
              </p>
            </button>
          ))}

        {!loading && uniqueStories.length === 0 && isAdmin && (
          <button
            type="button"
            disabled={seeding}
            onClick={handleSeedStories}
            className="w-32 h-[190px] shrink-0 rounded-xl border border-dashed border-[#1877F2]/50 bg-[#E7F3FF]/60 hover:bg-[#E7F3FF] text-[#1877F2] text-xs font-semibold px-3 text-center flex flex-col items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-5 h-5" />
            <span>{seeding ? 'Loading...' : 'Load sample stories'}</span>
          </button>
        )}
      </div>

      {/* Create Story Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Create story"
        >
          <form
            onSubmit={handlePublishStory}
            className="bg-white rounded-2xl border border-[#E4E6EB] w-full max-w-2xl overflow-hidden shadow-2xl max-h-[92vh] flex flex-col"
          >
            <div className="px-5 py-3.5 border-b border-[#E4E6EB] flex items-center justify-between">
              <h2 className="text-base font-bold text-[#050505]">Create story</h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                aria-label="Close create story"
                className="w-8 h-8 rounded-full bg-[#F0F2F5] hover:bg-[#E4E6EB] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4 text-[#050505]" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-12 gap-5">
              {/* Vertical 9:16 Live Story Preview */}
              <div className="sm:col-span-5 flex justify-center">
                <div className="relative w-full max-w-[230px] aspect-[9/16] rounded-2xl overflow-hidden bg-[#1C1E21] shadow-md">
                  {storyMedia?.mediaType === 'video' ? (
                    <video
                      src={storyMedia.url}
                      controls
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  ) : storyMedia?.url ? (
                    <SafeImage
                      src={storyMedia.url}
                      alt="Story preview"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-xs text-white/60 px-4 text-center">
                      Pick a fresh photo or video from your gallery
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/30 pointer-events-none" />
                  <div className="absolute top-3 left-3 flex items-center gap-2 pointer-events-none">
                    <div className="w-7 h-7 rounded-full overflow-hidden border-2 border-[#1877F2]">
                      <SafeImage
                        src={currentUserProfile.primaryPhotoUrl}
                        alt={currentUserProfile.displayName}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <span className="text-[11px] font-semibold text-white">
                      {currentUserProfile.displayName}
                    </span>
                  </div>
                  {storyCaption.trim() && (
                    <p className="absolute bottom-4 left-3 right-3 text-xs font-semibold text-white text-center leading-snug drop-shadow pointer-events-none">
                      {storyCaption.trim()}
                    </p>
                  )}
                </div>
              </div>

              <div className="sm:col-span-7 space-y-4">
                <GalleryMediaPicker
                  uid={currentUserProfile.userId}
                  folder="stories"
                  mode="both"
                  value={storyMedia}
                  onChange={setStoryMedia}
                  compact
                  showPresets
                  uploadingStateChange={setUploadingMedia}
                  label="Choose fresh photo or video from your gallery"
                />

                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1.5">
                    Story text overlay (optional)
                  </label>
                  <textarea
                    rows={3}
                    maxLength={200}
                    value={storyCaption}
                    onChange={(e) => setStoryCaption(e.target.value)}
                    placeholder="Say something about your walk, pet, or coffee spot..."
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F0F2F5] rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
                  />
                  <p className="text-[11px] text-[#65676B] mt-1">
                    Visible in the top Stories bar for 24 hours.
                  </p>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[#E4E6EB] flex items-center justify-end gap-2 bg-[#F0F2F5]/60">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-[#65676B] hover:bg-[#E4E6EB] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={publishing || uploadingMedia || !storyMedia?.url}
                className="px-5 py-2 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {uploadingMedia ? 'Uploading...' : publishing ? 'Sharing...' : 'Share to story'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Full-Screen Facebook-Style Stories Viewer */}
      {activeStory && viewerIndex !== null && (
        <div
          className="fixed inset-0 z-50 bg-[#050505] flex items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Stories viewer"
        >
          {/* Close button */}
          <button
            type="button"
            onClick={() => setViewerIndex(null)}
            aria-label="Close stories"
            className="absolute top-4 right-4 z-30 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          {/* Prev / Next arrows on desktop */}
          {viewerIndex > 0 && (
            <button
              type="button"
              onClick={() => setViewerIndex(viewerIndex - 1)}
              aria-label="Previous story"
              className="hidden sm:flex absolute left-6 top-1/2 -translate-y-1/2 z-30 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
          )}
          {viewerIndex + 1 < stories.length && (
            <button
              type="button"
              onClick={() => setViewerIndex(viewerIndex + 1)}
              aria-label="Next story"
              className="hidden sm:flex absolute right-6 top-1/2 -translate-y-1/2 z-30 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          )}

          <div className="relative w-full h-full sm:w-[410px] sm:h-[90vh] sm:max-h-[760px] sm:rounded-2xl overflow-hidden bg-[#1C1E21] shadow-2xl">
            {/* Media */}
            {activeStory.mediaType === 'video' ? (
              <video
                ref={videoRef}
                key={activeStory.storyId}
                src={activeStory.mediaUrl}
                autoPlay
                playsInline
                muted={muted}
                onTimeUpdate={(e) => {
                  const vid = e.currentTarget;
                  if (vid.duration > 0) {
                    setProgressPct(Math.min(100, (vid.currentTime / vid.duration) * 100));
                  }
                }}
                onEnded={() => {
                  setViewerIndex((idx) =>
                    idx === null ? null : idx + 1 < stories.length ? idx + 1 : null
                  );
                }}
                className="w-full h-full object-cover"
              />
            ) : (
              <SafeImage
                src={activeStory.mediaUrl}
                alt={activeStory.caption || activeStory.authorName}
                className="w-full h-full object-cover"
              />
            )}

            <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-transparent to-black/75 pointer-events-none" />

            {/* Tap left/right navigation zones */}
            <button
              type="button"
              aria-label="Previous story zone"
              onClick={() => setViewerIndex(Math.max(0, viewerIndex - 1))}
              className="absolute inset-y-24 left-0 w-1/3 z-10 cursor-pointer"
            />
            <button
              type="button"
              aria-label="Next story zone"
              onClick={() =>
                setViewerIndex(viewerIndex + 1 < stories.length ? viewerIndex + 1 : null)
              }
              className="absolute inset-y-24 right-0 w-1/3 z-10 cursor-pointer"
            />

            {/* Segmented Progress Bars */}
            <div className="absolute top-3 inset-x-3 z-20 flex items-center gap-1">
              {stories.map((s, idx) => {
                const width =
                  idx < viewerIndex ? '100%' : idx === viewerIndex ? `${progressPct}%` : '0%';
                return (
                  <div key={s.storyId} className="flex-1 h-[3px] rounded-full bg-white/30 overflow-hidden">
                    <div className="h-full bg-white transition-all duration-75" style={{ width }} />
                  </div>
                );
              })}
            </div>

            {/* Header */}
            <div className="absolute top-6 inset-x-3 z-20 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const uid = activeStory.authorId;
                  setViewerIndex(null);
                  onViewProfile?.(uid);
                }}
                className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
              >
                <div className="w-9 h-9 rounded-full overflow-hidden border-2 border-white shrink-0">
                  <SafeImage
                    src={activeStory.authorPhoto}
                    alt={activeStory.authorName}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate flex items-center gap-1 hover:underline">
                    <span className="truncate">{activeStory.authorName}</span>
                    {activeStory.authorVerified && (
                      <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] fill-white shrink-0" />
                    )}
                    <span className="font-normal text-white/75 ml-1">
                      {formatRelativeTime(activeStory.createdAt)}
                    </span>
                  </p>
                  {activeStory.petTag && (
                    <p className="text-[11px] text-white/80 truncate">{activeStory.petTag}</p>
                  )}
                </div>
              </button>

              <div className="flex items-center gap-1.5 shrink-0">
                {activeStory.mediaType === 'video' && (
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    aria-label={muted ? 'Unmute video' : 'Mute video'}
                    className="w-8 h-8 rounded-full bg-black/40 text-white flex items-center justify-center cursor-pointer"
                  >
                    {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPaused((p) => !p)}
                  aria-label={paused ? 'Play story' : 'Pause story'}
                  className="w-8 h-8 rounded-full bg-black/40 text-white flex items-center justify-center cursor-pointer"
                >
                  {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                </button>
                {(activeStory.authorId === currentUserProfile.userId || isAdmin) && (
                  <button
                    type="button"
                    onClick={() => handleDeleteStory(activeStory)}
                    aria-label="Delete story"
                    className="w-8 h-8 rounded-full bg-black/40 hover:bg-[#D92D20] text-white flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Footer caption & Book Me */}
            <div className="absolute bottom-5 inset-x-4 z-20 space-y-3">
              {activeStory.caption && (
                <p className="text-sm font-medium text-white leading-snug text-center drop-shadow">
                  {maskPhoneNumbers(activeStory.caption)}
                </p>
              )}
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-white/80 tabular-nums">
                  <Eye className="w-3.5 h-3.5" />
                  {activeStory.viewsCount} views
                </span>
                {activeStory.authorId !== currentUserProfile.userId && (
                  <button
                    type="button"
                    onClick={() => {
                      setViewerIndex(null);
                      onBookHost({
                        userId: activeStory.authorId,
                        displayName: activeStory.authorName,
                        photoUrl: activeStory.authorPhoto,
                        petLabel: activeStory.petTag || 'Verified Gusii Meet member',
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold shadow-md cursor-pointer"
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    Book Me
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
