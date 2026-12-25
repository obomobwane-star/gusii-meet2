import React, { useEffect, useState } from 'react';
import {
  BadgeCheck,
  Calendar,
  MapPin,
  MessageSquare,
  PlaySquare,
  Send,
  ThumbsUp,
  Trash2,
  Video,
  X,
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
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { PhotoPost, PostComment, Profile } from '../types';
import { formatDuration, formatRelativeTime } from '../constants';
import { SafeImage } from './SafeImage';
import { GalleryMediaPicker, SelectedMediaValue } from './GalleryMediaPicker';
import { BookMeModal, BookableHost } from './BookMeModal';
import { containsPhoneNumber, findPhoneLeakError, maskPhoneNumbers, PHONE_BLOCK_ERROR } from '../lib/phoneGuard';

interface VideosFeedViewProps {
  currentUserProfile: Profile;
  isAdmin: boolean;
  onViewProfile?: (userId: string) => void;
}

export const VideosFeedView: React.FC<VideosFeedViewProps> = ({
  currentUserProfile,
  isAdmin,
  onViewProfile,
}) => {
  const [videos, setVideos] = useState<PhotoPost[]>([]);
  const [likedPostIds, setLikedPostIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [showComposer, setShowComposer] = useState(false);

  // Composer state
  const [selectedVideo, setSelectedVideo] = useState<SelectedMediaValue | null>(null);
  const [caption, setCaption] = useState('');
  const [location, setLocation] = useState(currentUserProfile.favoriteSpot || currentUserProfile.city);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [posting, setPosting] = useState(false);

  // Comments modal
  const [activeVideo, setActiveVideo] = useState<PhotoPost | null>(null);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [commentDraft, setCommentDraft] = useState('');
  const [commenting, setCommenting] = useState(false);

  const [bookHost, setBookHost] = useState<BookableHost | null>(null);
  const [toast, setToast] = useState('');

  const loadVideos = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'posts'), where('visibility', '==', 'public'), limit(60))
      );
      const list = snap.docs
        .map((d) => d.data() as PhotoPost)
        .filter((p) => p.mediaType === 'video' && p.videoUrl);
      list.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setVideos(list);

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
    loadVideos();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUserProfile.userId]);

  useEffect(() => {
    if (!activeVideo) {
      setComments([]);
      return;
    }
    const cPath = `posts/${activeVideo.postId}/comments`;
    const q = query(collection(db, cPath), orderBy('createdAt', 'asc'), limit(50));
    const unsub = onSnapshot(
      q,
      (snap) => setComments(snap.docs.map((d) => d.data() as PostComment)),
      (err) => handleFirestoreError(err, OperationType.LIST, cPath)
    );
    return unsub;
  }, [activeVideo?.postId]);

  const handlePublishVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedVideo?.url || selectedVideo.mediaType !== 'video' || !caption.trim() || uploadingMedia) {
      return;
    }
    const leak = findPhoneLeakError({ Caption: caption, Location: location });
    if (leak) {
      setToast(leak);
      return;
    }
    setPosting(true);
    const postId = `vid_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      await setDoc(doc(db, 'posts', postId), {
        postId,
        authorId: currentUserProfile.userId,
        authorName: currentUserProfile.displayName.slice(0, 60),
        authorPhoto: currentUserProfile.primaryPhotoUrl.slice(0, 1000),
        authorVerified: currentUserProfile.verificationStatus === 'approved',
        photoUrl: currentUserProfile.primaryPhotoUrl.slice(0, 1000),
        mediaType: 'video',
        videoUrl: selectedVideo.url.slice(0, 1000),
        thumbnailUrl: currentUserProfile.primaryPhotoUrl.slice(0, 1000),
        ...(selectedVideo.durationSec !== undefined ? { durationSec: selectedVideo.durationSec } : {}),
        caption: caption.trim().slice(0, 600),
        petTag: `${currentUserProfile.petName} · ${currentUserProfile.petBreed}`.slice(0, 80),
        ...(location.trim() ? { location: location.trim().slice(0, 100) } : {}),
        visibility: 'public',
        likesCount: 0,
        commentsCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSelectedVideo(null);
      setCaption('');
      setShowComposer(false);
      setPosting(false);
      setToast('Video shared to Gusii Meet Watch.');
      await loadVideos();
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
        await updateDoc(postRef, { likesCount: increment(-1), updatedAt: serverTimestamp() });
        setLikedPostIds((prev) => {
          const next = new Set(prev);
          next.delete(post.postId);
          return next;
        });
        setVideos((prev) =>
          prev.map((p) =>
            p.postId === post.postId ? { ...p, likesCount: Math.max(0, p.likesCount - 1) } : p
          )
        );
      } else {
        await setDoc(likeRef, { userId: currentUserProfile.userId, createdAt: serverTimestamp() });
        await updateDoc(postRef, { likesCount: increment(1), updatedAt: serverTimestamp() });
        setLikedPostIds((prev) => new Set(prev).add(post.postId));
        setVideos((prev) =>
          prev.map((p) => (p.postId === post.postId ? { ...p, likesCount: p.likesCount + 1 } : p))
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `posts/${post.postId}/likes`);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVideo || !commentDraft.trim() || commenting) return;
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
      batch.set(doc(db, 'posts', activeVideo.postId, 'comments', commentId), {
        commentId,
        postId: activeVideo.postId,
        authorId: currentUserProfile.userId,
        authorName: currentUserProfile.displayName.slice(0, 60),
        text,
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'posts', activeVideo.postId), {
        commentsCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setVideos((prev) =>
        prev.map((p) =>
          p.postId === activeVideo.postId ? { ...p, commentsCount: p.commentsCount + 1 } : p
        )
      );
      setCommenting(false);
    } catch (err) {
      setCommenting(false);
      setCommentDraft(text);
      handleFirestoreError(err, OperationType.CREATE, `posts/${activeVideo.postId}/comments/${commentId}`);
    }
  };

  const handleDeleteVideo = async (post: PhotoPost) => {
    try {
      await deleteDoc(doc(db, 'posts', post.postId));
      setVideos((prev) => prev.filter((p) => p.postId !== post.postId));
      if (activeVideo?.postId === post.postId) setActiveVideo(null);
      setToast('Video removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `posts/${post.postId}`);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-3 sm:px-5 py-5 space-y-4">
      {/* Header + Upload CTA */}
      <div className="bg-white rounded-xl border border-[#E4E6EB] shadow-[0_1px_2px_rgba(0,0,0,0.06)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-full bg-[#E7F3FF] text-[#1877F2] flex items-center justify-center shrink-0">
              <PlaySquare className="w-5 h-5" />
            </span>
            <div>
              <h1 className="text-lg font-bold text-[#050505] leading-tight">Videos & Watch</h1>
              <p className="text-xs text-[#65676B]">
                Share fresh clips from your gallery with your pet and book meetups.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowComposer((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold cursor-pointer"
          >
            <Video className="w-4 h-4" />
            {showComposer ? 'Close uploader' : 'Upload video'}
          </button>
        </div>

        {showComposer && (
          <form
            onSubmit={handlePublishVideo}
            className="mt-4 pt-4 border-t border-[#E4E6EB] space-y-3.5"
          >
            <GalleryMediaPicker
              uid={currentUserProfile.userId}
              folder="posts"
              mode="video"
              value={selectedVideo}
              onChange={setSelectedVideo}
              showPresets={false}
              uploadingStateChange={setUploadingMedia}
              label="Select a video from your device gallery (MP4, WebM, MOV · max 25 MB)"
            />
            <textarea
              rows={2}
              required
              maxLength={600}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Write a caption for your video..."
              className="w-full px-3.5 py-2.5 text-sm bg-[#F0F2F5] rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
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
                className="px-4 py-2 rounded-lg text-xs font-semibold text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={posting || uploadingMedia || !selectedVideo?.url || !caption.trim()}
                className="px-5 py-2 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {uploadingMedia ? 'Uploading...' : posting ? 'Posting...' : 'Publish video'}
              </button>
            </div>
          </form>
        )}
      </div>

      {toast && (
        <div className="text-xs font-medium text-[#1877F2] bg-[#E7F3FF] border border-[#1877F2]/20 px-4 py-2.5 rounded-xl flex items-center justify-between">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Feed */}
      {loading ? (
        <div className="h-[380px] rounded-xl bg-white border border-[#E4E6EB] animate-pulse" />
      ) : videos.length === 0 ? (
        <div className="bg-white rounded-xl border border-[#E4E6EB] p-10 text-center space-y-3">
          <div className="w-14 h-14 mx-auto rounded-full bg-[#F0F2F5] flex items-center justify-center text-[#1877F2]">
            <Video className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold text-[#050505]">No videos posted yet</h2>
          <p className="text-sm text-[#65676B] max-w-md mx-auto">
            Upload a fresh video straight from your phone or computer gallery to start the Gusii Meet Watch feed.
          </p>
          <button
            type="button"
            onClick={() => setShowComposer(true)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-bold cursor-pointer"
          >
            <Video className="w-4 h-4" />
            Upload first video
          </button>
        </div>
      ) : (
        videos.map((post) => {
          const isLiked = likedPostIds.has(post.postId);
          const isMine = post.authorId === currentUserProfile.userId;
          return (
            <article
              key={post.postId}
              className="bg-white rounded-xl border border-[#E4E6EB] shadow-[0_1px_2px_rgba(0,0,0,0.06)] overflow-hidden"
            >
              <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onViewProfile?.(post.authorId)}
                  className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                    <SafeImage
                      src={post.authorPhoto}
                      alt={post.authorName}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold text-[#050505] hover:underline truncate flex items-center gap-1">
                      <span className="truncate">{post.authorName}</span>
                      {post.authorVerified && <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" />}
                    </p>
                    <p className="text-xs text-[#65676B] truncate">
                      {formatRelativeTime(post.createdAt)}
                      {post.petTag ? ` · ${post.petTag}` : ''}
                      {post.location ? ` · ${post.location}` : ''}
                    </p>
                  </div>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!isMine && (
                    <button
                      type="button"
                      onClick={() =>
                        setBookHost({
                          userId: post.authorId,
                          displayName: post.authorName,
                          photoUrl: post.authorPhoto,
                          petLabel: post.petTag || 'Verified Gusii Meet member',
                          defaultLocation: post.location,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white cursor-pointer"
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      Book Me
                    </button>
                  )}
                  {(isMine || isAdmin) && (
                    <button
                      type="button"
                      onClick={() => handleDeleteVideo(post)}
                      aria-label="Delete video"
                      className="p-2 rounded-full text-[#65676B] hover:bg-[#F0F2F5] hover:text-[#D92D20] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <p className="px-4 pb-3 text-[15px] text-[#050505] leading-relaxed">{maskPhoneNumbers(post.caption)}</p>

              {/* Theater-style Video Player */}
              <div className="relative bg-black">
                <video
                  src={post.videoUrl}
                  poster={post.thumbnailUrl}
                  controls
                  playsInline
                  preload="metadata"
                  className="w-full max-h-[540px] object-contain mx-auto"
                />
                {post.durationSec !== undefined && post.durationSec > 0 && (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-md bg-black/65 text-white text-[11px] font-mono tabular-nums pointer-events-none">
                    {formatDuration(post.durationSec)}
                  </span>
                )}
              </div>

              <div className="px-4 py-2 flex items-center justify-between text-xs text-[#65676B] tabular-nums">
                <span>{post.likesCount} {post.likesCount === 1 ? 'like' : 'likes'}</span>
                <button
                  type="button"
                  onClick={() => setActiveVideo(post)}
                  className="hover:underline cursor-pointer"
                >
                  {post.commentsCount} {post.commentsCount === 1 ? 'comment' : 'comments'}
                </button>
              </div>

              <div className="mx-4 py-1 border-t border-[#E4E6EB] grid grid-cols-3 gap-1">
                <button
                  type="button"
                  onClick={() => handleToggleLike(post)}
                  className={`flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-semibold cursor-pointer ${
                    isLiked ? 'text-[#1877F2] bg-[#E7F3FF]/60' : 'text-[#65676B] hover:bg-[#F0F2F5]'
                  }`}
                >
                  <ThumbsUp className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
                  Like
                </button>
                <button
                  type="button"
                  onClick={() => setActiveVideo(post)}
                  className="flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-semibold text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4" />
                  Comment
                </button>
                {!isMine ? (
                  <button
                    type="button"
                    onClick={() =>
                      setBookHost({
                        userId: post.authorId,
                        displayName: post.authorName,
                        photoUrl: post.authorPhoto,
                        petLabel: post.petTag || 'Verified Gusii Meet member',
                        defaultLocation: post.location,
                      })
                    }
                    className="flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-semibold text-[#1877F2] hover:bg-[#E7F3FF] cursor-pointer"
                  >
                    <Calendar className="w-4 h-4" />
                    Book Me
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveVideo(post)}
                    className="flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-semibold text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
                  >
                    Details
                  </button>
                )}
              </div>
            </article>
          );
        })
      )}

      {/* Video Comments Drawer Modal */}
      {activeVideo && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Video comments"
        >
          <div className="bg-white rounded-2xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-[#E4E6EB] flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#050505] truncate">
                  {activeVideo.authorName}’s video
                </p>
                {activeVideo.location && (
                  <p className="text-[11px] text-[#65676B] inline-flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-[#1877F2]" />
                    {activeVideo.location}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveVideo(null)}
                aria-label="Close comments"
                className="w-8 h-8 rounded-full bg-[#F0F2F5] hover:bg-[#E4E6EB] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#F0F2F5]">
              {comments.length === 0 ? (
                <p className="text-xs text-[#65676B] text-center py-8">
                  No comments yet. Say hello!
                </p>
              ) : (
                comments.map((c) => (
                  <div key={c.commentId} className="bg-white rounded-2xl px-3.5 py-2 shadow-xs">
                    <p className="text-xs font-bold text-[#050505]">{c.authorName}</p>
                    <p className="text-xs text-[#050505] mt-0.5 break-words">{maskPhoneNumbers(c.text)}</p>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleAddComment} className="p-3 border-t border-[#E4E6EB] flex items-center gap-2">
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
          </div>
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
