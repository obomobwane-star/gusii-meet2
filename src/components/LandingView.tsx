import React, { useMemo, useState } from 'react';
import {
  BadgeCheck,
  Calendar,
  Clock,
  Home,
  Images,
  Lock,
  MapPin,
  MessageCircle,
  MessageSquare,
  PawPrint,
  PhoneOff,
  PlayCircle,
  Search,
  ShieldCheck,
  ThumbsUp,
  Users,
  X,
} from 'lucide-react';
import {
  CHAT_UNLOCK_KES,
  HERO_IMAGE,
  SEED_SAMPLE_POSTS,
  SEED_SAMPLE_PROFILES,
  SEED_SAMPLE_STORIES,
} from '../constants';
import { Profile } from '../types';
import { SafeImage } from './SafeImage';
import { maskPhoneNumbers } from '../lib/phoneGuard';

interface LandingViewProps {
  onSignIn: () => void;
  onEmailAuth: (email: string, password: string, mode: 'register' | 'login') => Promise<void>;
  onPasswordReset: (email: string) => Promise<string | null>;
  onClearAuthError?: () => void;
  signingIn: boolean;
  authError: string;
}

type PublicTab = 'feed' | 'members' | 'stories';

export const LandingView: React.FC<LandingViewProps> = ({
  onSignIn,
  onEmailAuth,
  onPasswordReset,
  onClearAuthError,
  signingIn,
  authError,
}) => {
  const [activeTab, setActiveTab] = useState<PublicTab>('feed');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'reset'>('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [resetMessage, setResetMessage] = useState('');
  const [resetError, setResetError] = useState('');
  const [feedFilter, setFeedFilter] = useState<'all' | 'kisii' | 'nairobi' | 'dogs'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [zoomPhoto, setZoomPhoto] = useState<{ url: string; caption: string } | null>(null);
  const [storyIndex, setStoryIndex] = useState<number | null>(null);
  const [previewProfile, setPreviewProfile] = useState<Omit<Profile, 'createdAt' | 'updatedAt'> | null>(null);
  const [signInPrompt, setSignInPrompt] = useState<{ open: boolean; title: string; subtitle: string }>({
    open: false,
    title: 'Join Gusii Meet free',
    subtitle: 'Browsing feeds, photos, stories, and profiles is 100% free. Sign in to like, post, or unlock a 24-hour chat pass for KSh 100.',
  });

  const openAuthPrompt = (title: string, subtitle: string) => {
    setSignInPrompt({ open: true, title, subtitle });
  };

  const q = searchQuery.trim().toLowerCase();

  const filteredPosts = useMemo(() => {
    return SEED_SAMPLE_POSTS.filter((post) => {
      if (feedFilter === 'kisii' && !(post.location || '').toLowerCase().includes('kisii')) return false;
      if (feedFilter === 'nairobi' && !(post.location || '').toLowerCase().includes('nairobi')) return false;
      if (feedFilter === 'dogs' && (post.petTag || '').toLowerCase().includes('cat')) return false;
      if (!q) return true;
      return (
        post.authorName.toLowerCase().includes(q) ||
        post.caption.toLowerCase().includes(q) ||
        (post.petTag || '').toLowerCase().includes(q) ||
        (post.location || '').toLowerCase().includes(q)
      );
    });
  }, [feedFilter, q]);

  const filteredProfiles = useMemo(() => {
    return SEED_SAMPLE_PROFILES.filter((p) => {
      if (!q) return true;
      return (
        p.displayName.toLowerCase().includes(q) ||
        p.city.toLowerCase().includes(q) ||
        p.petName.toLowerCase().includes(q) ||
        p.petBreed.toLowerCase().includes(q)
      );
    });
  }, [q]);

  const findProfileById = (userId: string) =>
    SEED_SAMPLE_PROFILES.find((p) => p.userId === userId) || null;

  const activeLightboxPost = lightboxIndex !== null ? filteredPosts[lightboxIndex] || null : null;
  const activeStory = storyIndex !== null ? SEED_SAMPLE_STORIES[storyIndex] || null : null;

  return (
    <div className="min-h-screen bg-[#F0F2F5] text-[#050505] flex flex-col">
      {/* Sticky Public Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E4E6EB] shadow-[0_1px_0_rgba(15,23,42,0.06),0_4px_16px_rgba(15,23,42,0.04)]">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-4">
          {/* Left: Wordmark + Free Search */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setActiveTab('feed')}
              className="text-2xl font-bold tracking-tight text-[#1877F2] whitespace-nowrap shrink-0 cursor-pointer"
            >
              gusii meet
            </button>
            <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#F0F2F5] w-56 lg:w-64">
              <Search className="w-4 h-4 text-[#65676B] shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Kisii, breeds, names..."
                className="w-full bg-transparent text-xs text-[#050505] placeholder-[#65676B] focus:outline-none"
              />
            </div>
          </div>

          {/* Center Tabs */}
          <nav className="hidden md:flex items-center h-full gap-1">
            {(
              [
                ['feed', 'Free Feed', Home],
                ['members', 'Profiles', Users],
                ['stories', 'Stories', PlayCircle],
              ] as [PublicTab, string, React.ElementType][]
            ).map(([key, label, Icon]) => {
              const active = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={`relative px-5 flex items-center gap-2 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'h-full text-[#1877F2]'
                      : 'text-[#65676B] hover:bg-[#F0F2F5] rounded-lg my-1 h-[44px]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{label}</span>
                  {active && (
                    <span className="absolute bottom-0 inset-x-0 h-[3px] bg-[#1877F2] rounded-t-full" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right CTA */}
          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden xl:inline text-[12px] font-semibold text-[#15803D]">
              Free to browse
            </span>
            <button
              type="button"
              onClick={() => {
                setResetMessage('');
                setResetError('');
                onClearAuthError?.();
                setAuthMode('login');
                setAuthModalOpen(true);
              }}
              disabled={signingIn}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs sm:text-sm font-bold whitespace-nowrap shadow-xs cursor-pointer disabled:opacity-60"
            >
              {signingIn ? 'Connecting...' : 'Log in / Join free'}
            </button>
          </div>
        </div>
      </header>

      {/* Main 3-Column Facebook-Style Public Website */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-5 py-5">
        {authError && (
          <div className="mb-4 text-xs text-[#D92D20] bg-[#FEE4E2] border border-[#FECDCA] rounded-xl px-4 py-2.5">
            {authError}
          </div>
        )}

        {/* Mobile Search & Tabs */}
        <div className="md:hidden space-y-2.5 mb-4">
          <div className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-white border border-[#E4E6EB]">
            <Search className="w-4 h-4 text-[#65676B] shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Kisii, Nairobi, breeds..."
              className="w-full bg-transparent text-xs text-[#050505] placeholder-[#65676B] focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-3 gap-1 bg-white p-1 rounded-xl border border-[#E4E6EB]">
            {(
              [
                ['feed', 'Free Feed'],
                ['members', 'Profiles'],
                ['stories', 'Stories'],
              ] as [PublicTab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                  activeTab === key ? 'bg-[#E7F3FF] text-[#1877F2]' : 'text-[#65676B]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT RAIL: Free-to-browse highlights */}
          <aside className="hidden lg:block lg:col-span-3 sticky top-20 space-y-4">
            <div className="bg-white rounded-xl border border-[#E4E6EB] overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
              <div className="relative h-28 bg-[#E4E6EB]">
                <SafeImage
                  src={HERO_IMAGE}
                  alt="Gusii Meet pet lovers enjoying a sunny park walk in Kenya"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent p-3 flex flex-col justify-end text-white">
                  <p className="text-sm font-bold leading-tight">Kisii & Kenya’s pet dating page</p>
                  <p className="text-[11px] text-white/90">18+ verified men & women</p>
                </div>
              </div>
              <div className="p-4 space-y-3 text-xs text-[#050505]">
                <div className="flex items-start gap-2.5">
                  <Images className="w-4 h-4 text-[#1877F2] shrink-0 mt-0.5" />
                  <p>
                    <strong>100% Free to View.</strong> Browse feeds, stories, photos, and profiles with no charge.
                  </p>
                </div>
                <div className="flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                  <p>
                    <strong>KSh {CHAT_UNLOCK_KES} to Chat (1 Day).</strong> Only pay when you want to message someone — valid 24 hours per profile.
                  </p>
                </div>
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-[#1877F2] shrink-0 mt-0.5" />
                  <p>
                    <strong>Admin Verified.</strong> Both women & men verify identity and pet selfies for safety.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { setAuthMode('register'); onClearAuthError?.(); setAuthModalOpen(true); }}
                  disabled={signingIn}
                  className="w-full py-2.5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white font-bold cursor-pointer"
                >
                  {signingIn ? 'Connecting...' : 'Create free account'}
                </button>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-[#E4E6EB] p-3 space-y-1 text-sm font-medium">
              <button
                type="button"
                onClick={() => setActiveTab('feed')}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left cursor-pointer ${
                  activeTab === 'feed' ? 'bg-[#E7F3FF] text-[#1877F2]' : 'hover:bg-[#F0F2F5]'
                }`}
              >
                <Home className="w-4 h-4" />
                Public Photo Feed
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('stories')}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left cursor-pointer ${
                  activeTab === 'stories' ? 'bg-[#E7F3FF] text-[#1877F2]' : 'hover:bg-[#F0F2F5]'
                }`}
              >
                <PlayCircle className="w-4 h-4" />
                Member Stories
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('members')}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left cursor-pointer ${
                  activeTab === 'members' ? 'bg-[#E7F3FF] text-[#1877F2]' : 'hover:bg-[#F0F2F5]'
                }`}
              >
                <Users className="w-4 h-4" />
                Verified Profiles
              </button>
            </div>
          </aside>

          {/* CENTER COLUMN: Stories + Free Public Feed */}
          <div className="lg:col-span-6 space-y-4 max-w-[680px] w-full mx-auto">
            {/* Compact Hero Value Strip */}
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
              <div>
                <h1 className="text-base sm:text-lg font-bold text-[#050505]">
                  Browse feeds & profiles free. Pay 100 bob only to chat.
                </h1>
                <p className="text-xs text-[#65676B] mt-0.5">
                  KSh {CHAT_UNLOCK_KES} via M-Pesa unlocks messaging with one profile for 24 hours.
                </p>
              </div>
              <button
                type="button"
                onClick={() => { setAuthMode("login"); setAuthModalOpen(true); }}
                className="px-4 py-2 rounded-lg bg-[#E7F3FF] hover:bg-[#DBEAFE] text-[#1877F2] text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Join free
              </button>
            </div>

            {/* Free Stories Bar */}
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-3 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
              <div className="flex items-center justify-between mb-2 px-1">
                <p className="text-xs font-bold text-[#65676B]">Today’s Stories · Free to view</p>
                <button
                  type="button"
                  onClick={() => setActiveTab('stories')}
                  className="text-[11px] font-semibold text-[#1877F2] hover:underline cursor-pointer"
                >
                  See all
                </button>
              </div>
              <div className="flex gap-2.5 overflow-x-auto pb-1">
                {SEED_SAMPLE_STORIES.map((story, idx) => (
                  <button
                    key={story.storyId}
                    type="button"
                    onClick={() => setStoryIndex(idx)}
                    className="group relative w-[108px] h-[168px] rounded-xl overflow-hidden shrink-0 border border-[#E4E6EB] bg-[#1C1E21] text-left cursor-pointer"
                  >
                    <SafeImage
                      src={story.mediaUrl}
                      alt={story.caption || story.authorName}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/25" />
                    <div className="absolute top-2 left-2 w-8 h-8 rounded-full overflow-hidden border-2 border-[#1877F2]">
                      <SafeImage
                        src={story.authorPhoto}
                        alt={story.authorName}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <p className="absolute inset-x-2 bottom-2 text-[11px] font-semibold text-white leading-tight line-clamp-2">
                      {story.authorName}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            {activeTab === 'members' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {filteredProfiles.map((p) => (
                  <article
                    key={p.userId}
                    className="bg-white rounded-xl border border-[#E4E6EB] overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewProfile(p)}
                      className="aspect-[4/3] w-full overflow-hidden bg-[#E4E6EB] cursor-pointer"
                    >
                      <SafeImage
                        src={p.primaryPhotoUrl}
                        alt={`${p.displayName} with ${p.petName}`}
                        className="w-full h-full object-cover hover:scale-105 transition-transform duration-300"
                      />
                    </button>
                    <div className="p-4 space-y-2 flex-1 flex flex-col justify-between">
                      <div>
                        <p className="text-base font-bold text-[#050505] flex items-center gap-1.5">
                          <span>{p.displayName}, {p.age}</span>
                          <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" />
                        </p>
                        <p className="text-xs text-[#65676B] flex items-center gap-1 mt-0.5">
                          <MapPin className="w-3.5 h-3.5 text-[#1877F2]" />
                          {p.city}
                        </p>
                        <p className="text-xs font-medium text-[#050505] mt-1">
                          {p.petName} · {p.petBreed}
                        </p>
                        <p className="text-xs text-[#65676B] mt-1 line-clamp-2">{maskPhoneNumbers(p.bio)}</p>
                      </div>
                      <div className="pt-2 flex gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            openAuthPrompt(
                              `Unlock chat with ${p.displayName}`,
                              `Sign in free first, then pay KSh ${CHAT_UNLOCK_KES} via M-Pesa to chat with ${p.displayName} and unlock private contact for 24 hours.`
                            )
                          }
                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold cursor-pointer"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          Chat · 100 bob
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewProfile(p)}
                          className="px-3 py-2 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-xs font-semibold text-[#050505] cursor-pointer"
                        >
                          View details
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            ) : activeTab === 'stories' ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {SEED_SAMPLE_STORIES.map((story, idx) => (
                  <button
                    key={story.storyId}
                    type="button"
                    onClick={() => setStoryIndex(idx)}
                    className="relative aspect-[3/4] rounded-xl overflow-hidden border border-[#E4E6EB] bg-[#1C1E21] text-left cursor-pointer"
                  >
                    <SafeImage
                      src={story.mediaUrl}
                      alt={story.authorName}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/25 p-3 flex flex-col justify-end text-white">
                      <p className="text-xs font-bold flex items-center gap-1">
                        {story.authorName}
                        <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] fill-white shrink-0" />
                      </p>
                      <p className="text-[11px] text-white/85 line-clamp-2 mt-0.5">{story.caption}</p>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <>
                {/* Free Feed Filter Tabs */}
                <div className="flex items-center gap-1.5 bg-white rounded-xl border border-[#E4E6EB] p-2 overflow-x-auto shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
                  {(
                    [
                      ['all', 'All Kenya'],
                      ['kisii', 'Kisii'],
                      ['nairobi', 'Nairobi'],
                      ['dogs', 'Dog lovers'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFeedFilter(key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                        feedFilter === key
                          ? 'bg-[#E7F3FF] text-[#1877F2]'
                          : 'text-[#65676B] hover:bg-[#F0F2F5]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Rich Public Facebook-Style Posts */}
                {filteredPosts.length === 0 ? (
                  <div className="bg-white rounded-xl border border-[#E4E6EB] p-10 text-center">
                    <p className="text-sm font-bold text-[#050505]">No matching posts</p>
                    <p className="text-xs text-[#65676B] mt-1">Try clearing your search or choosing All Kenya.</p>
                  </div>
                ) : (
                  filteredPosts.map((post, idx) => {
                    const authorProfile = findProfileById(post.authorId);
                    return (
                      <article
                        key={post.postId}
                        className="bg-white rounded-xl border border-[#E4E6EB] shadow-[0_1px_2px_rgba(0,0,0,0.06)] overflow-hidden"
                      >
                        <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => authorProfile && setPreviewProfile(authorProfile)}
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
                              <p className="text-[15px] font-semibold text-[#050505] hover:underline flex items-center gap-1 truncate">
                                <span className="truncate">{post.authorName}</span>
                                {post.authorVerified && (
                                  <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" />
                                )}
                              </p>
                              <p className="text-xs text-[#65676B] truncate">
                                {post.petTag}
                                {post.location ? ` · ${post.location}` : ''}
                              </p>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openAuthPrompt(
                                `Chat with ${post.authorName} for 24h`,
                                `Viewing is free. Join free and unlock direct chat with ${post.authorName} for KSh ${CHAT_UNLOCK_KES} (valid 1 day for this profile only).`
                              )
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold shrink-0 cursor-pointer"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            100 bob
                          </button>
                        </div>

                        <p className="px-4 pb-3 text-[15px] text-[#050505] leading-relaxed">
                          {maskPhoneNumbers(post.caption)}
                        </p>

                        <button
                          type="button"
                          onClick={() => setLightboxIndex(idx)}
                          className="block w-full bg-[#1C1E21] aspect-[4/5] max-h-[560px] overflow-hidden cursor-zoom-in"
                          aria-label="View photo full screen"
                        >
                          <SafeImage
                            src={post.photoUrl}
                            alt={`${post.authorName}: ${post.caption}`}
                            className="w-full h-full object-cover hover:opacity-95 transition-opacity"
                          />
                        </button>

                        <div className="px-4 py-2 flex items-center justify-between text-xs text-[#65676B] tabular-nums">
                          <span>{post.likesCount} likes</span>
                          <span>Free preview · KSh {CHAT_UNLOCK_KES}/day to chat</span>
                        </div>

                        <div className="mx-4 py-1 border-t border-[#E4E6EB] grid grid-cols-3 gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              openAuthPrompt(
                                'Sign in to like & react',
                                'Create a free Gusii Meet account with Google to like photos, post from your gallery, and upload stories.'
                              )
                            }
                            className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs sm:text-sm font-semibold text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
                          >
                            <ThumbsUp className="w-4 h-4" />
                            Like
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openAuthPrompt(
                                `Book ${post.authorName}`,
                                'Sign in free to send a Book Me meetup request with date, time, and public venue.'
                              )
                            }
                            className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs sm:text-sm font-semibold text-[#1877F2] hover:bg-[#E7F3FF] cursor-pointer"
                          >
                            <Calendar className="w-4 h-4" />
                            Book Me
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openAuthPrompt(
                                `Unlock chat with ${post.authorName}`,
                                `Pay KSh ${CHAT_UNLOCK_KES} via M-Pesa once signed in to chat with ${post.authorName} for 24 hours.`
                              )
                            }
                            className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs sm:text-sm font-semibold text-[#15803D] hover:bg-[#DCFCE7]/70 cursor-pointer"
                          >
                            <MessageSquare className="w-4 h-4" />
                            Chat
                          </button>
                        </div>
                      </article>
                    );
                  })
                )}
              </>
            )}
          </div>

          {/* RIGHT RAIL: Available to Chat Today (100 bob / 24h) */}
          <aside className="hidden lg:block lg:col-span-3 sticky top-20 space-y-4">
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 space-y-3 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#050505]">Available to Chat</h2>
                <span className="text-[11px] font-bold text-[#15803D]">KSh {CHAT_UNLOCK_KES} / 24h</span>
              </div>
              <div className="space-y-3">
                {SEED_SAMPLE_PROFILES.map((p) => (
                  <div key={p.userId} className="flex items-center justify-between gap-2.5">
                    <button
                      type="button"
                      onClick={() => setPreviewProfile(p)}
                      className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                        <SafeImage
                          src={p.primaryPhotoUrl}
                          alt={p.displayName}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#050505] hover:underline truncate flex items-center gap-1">
                          <span className="truncate">{p.displayName}</span>
                          <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] shrink-0" />
                        </p>
                        <p className="text-[11px] text-[#65676B] truncate">{p.city.replace(', Kenya', '')}</p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openAuthPrompt(
                          `Chat with ${p.displayName}`,
                          `KSh ${CHAT_UNLOCK_KES} (100 bob) unlocks private chat with ${p.displayName} for 24 hours only.`
                        )
                      }
                      className="px-2.5 py-1 rounded-md bg-[#E7F3FF] text-[#1877F2] hover:bg-[#1877F2] hover:text-white text-[11px] font-bold shrink-0 cursor-pointer transition-colors"
                    >
                      Chat
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 space-y-2 text-xs text-[#65676B]">
              <p className="text-sm font-bold text-[#050505]">How Gusii Meet works</p>
              <p>1. View photos, stories, videos & profiles free.</p>
              <p>2. Sign in free with Google & confirm you are 18+.</p>
              <p>3. Interested in someone? Unlock their chat for <strong>KSh {CHAT_UNLOCK_KES} / 1 day</strong> via M-Pesa.</p>
              <p>4. Every pass applies strictly to that one profile.</p>
            </div>
          </aside>
        </div>
      </main>

      <footer className="bg-white border-t border-[#E4E6EB] py-5 mt-8">
        <div className="max-w-[1440px] mx-auto px-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#65676B]">
          <span className="font-bold text-[#1877F2] text-sm">gusii meet</span>
          <span>Free to browse · KSh {CHAT_UNLOCK_KES} per profile for 24h chat · 18+ verified Kenya community</span>
        </div>
      </footer>

      {/* Public Story Viewer */}
      {activeStory && storyIndex !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-4"
          onClick={() => setStoryIndex(null)}
        >
          <button
            type="button"
            onClick={() => setStoryIndex(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div
            className="relative w-full max-w-sm aspect-[9/16] max-h-[85vh] rounded-2xl overflow-hidden bg-black"
            onClick={(e) => e.stopPropagation()}
          >
            <SafeImage
              src={activeStory.mediaUrl}
              alt={activeStory.authorName}
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/40 p-4 flex flex-col justify-between text-white">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full overflow-hidden border-2 border-white">
                  <SafeImage src={activeStory.authorPhoto} alt={activeStory.authorName} className="w-full h-full object-cover" />
                </div>
                <div>
                  <p className="text-sm font-bold flex items-center gap-1">
                    {activeStory.authorName}
                    <BadgeCheck className="w-4 h-4 text-[#1877F2] fill-white" />
                  </p>
                  <p className="text-[11px] text-white/80">{activeStory.petTag}</p>
                </div>
              </div>
              <div className="space-y-3">
                <p className="text-sm font-medium">{activeStory.caption}</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const name = activeStory.authorName;
                      setStoryIndex(null);
                      openAuthPrompt(
                        `Chat with ${name}`,
                        `Unlock 24-hour chat with ${name} for KSh ${CHAT_UNLOCK_KES} via M-Pesa after signing in.`
                      );
                    }}
                    className="flex-1 py-2.5 rounded-lg bg-[#15803D] text-white text-xs font-bold cursor-pointer"
                  >
                    Unlock chat · KSh {CHAT_UNLOCK_KES} / 24h
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setStoryIndex((storyIndex + 1) % SEED_SAMPLE_STORIES.length)
                    }
                    className="px-4 py-2.5 rounded-lg bg-white/20 text-white text-xs font-bold cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Public Photo Lightbox */}
      {activeLightboxPost && lightboxIndex !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-4"
          onClick={() => setLightboxIndex(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxIndex(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div
            className="max-w-3xl w-full flex flex-col items-center gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            <SafeImage
              src={activeLightboxPost.photoUrl}
              alt={activeLightboxPost.caption}
              className="max-h-[70vh] rounded-xl object-contain"
              objectPosition="object-center"
            />
            <div className="bg-white rounded-xl p-4 w-full max-w-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#050505] flex items-center gap-1">
                  {activeLightboxPost.authorName}
                  <BadgeCheck className="w-4 h-4 text-[#1877F2]" />
                </p>
                <p className="text-xs text-[#65676B] line-clamp-2">{activeLightboxPost.caption}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const name = activeLightboxPost.authorName;
                  setLightboxIndex(null);
                  openAuthPrompt(
                    `Chat with ${name}`,
                    `Pay KSh ${CHAT_UNLOCK_KES} (100 bob) via M-Pesa after free Google sign-in to chat for 24 hours.`
                  );
                }}
                className="px-4 py-2 rounded-lg bg-[#15803D] text-white text-xs font-bold shrink-0 cursor-pointer"
              >
                Chat · 100 bob
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Public Profile Details & Photos Modal (Free to view; phone hidden until paid) */}
      {previewProfile && (() => {
        const memberPhotos = SEED_SAMPLE_POSTS.filter(
          (item) => item.authorId === previewProfile.userId
        );
        return (
          <div
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setPreviewProfile(null)}
          >
            <div
              className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="relative h-72 bg-[#E4E6EB]">
                <button
                  type="button"
                  onClick={() =>
                    setZoomPhoto({
                      url: previewProfile.primaryPhotoUrl,
                      caption: `${previewProfile.displayName}, ${previewProfile.age} · ${previewProfile.petName} (${previewProfile.petBreed})`,
                    })
                  }
                  className="w-full h-full block cursor-zoom-in"
                  aria-label="View profile photo full screen"
                >
                  <SafeImage
                    src={previewProfile.primaryPhotoUrl}
                    alt={previewProfile.displayName}
                    className="w-full h-full object-cover"
                  />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewProfile(null)}
                  className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
                <span className="absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-black/60 text-white text-[11px] font-semibold">
                  Tap photo to enlarge · Free view
                </span>
              </div>

              <div className="p-5 space-y-4">
                <div>
                  <h3 className="text-xl font-bold text-[#050505] flex items-center gap-1.5">
                    {previewProfile.displayName}, {previewProfile.age}
                    <BadgeCheck className="w-5 h-5 text-[#1877F2]" />
                  </h3>
                  <p className="text-xs text-[#65676B] flex items-center gap-1 mt-0.5">
                    <MapPin className="w-3.5 h-3.5 text-[#1877F2]" />
                    {previewProfile.city}
                    {previewProfile.neighborhood ? ` · ${previewProfile.neighborhood}` : ''}
                  </p>
                  {previewProfile.favoriteSpot && (
                    <p className="text-xs text-[#65676B] mt-1">
                      Favorite spot: <strong className="text-[#050505]">{previewProfile.favoriteSpot}</strong>
                    </p>
                  )}
                </div>

                {/* Locked Phone Row */}
                <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-[#FEF3C7]/70 border border-[#F59E0B]/25 text-xs">
                  <span className="flex items-center gap-2 font-semibold text-[#92400E]">
                    <PhoneOff className="w-4 h-4 shrink-0" />
                    Phone hidden until paid (KSh {CHAT_UNLOCK_KES} / 24h)
                  </span>
                  <Lock className="w-3.5 h-3.5 text-[#92400E] shrink-0" />
                </div>

                <p className="text-sm text-[#050505] leading-relaxed">
                  {maskPhoneNumbers(previewProfile.bio)}
                </p>

                <div className="rounded-xl bg-[#F0F2F5] p-3.5 text-xs space-y-2">
                  <p className="font-bold text-[#050505] flex items-center gap-1.5">
                    <PawPrint className="w-3.5 h-3.5 text-[#1877F2]" />
                    {previewProfile.petName} · {previewProfile.petBreed} ({previewProfile.petAge})
                  </p>
                  <div className="grid grid-cols-2 gap-2 text-[11px] text-[#65676B]">
                    <p>Species: <strong className="text-[#050505] capitalize">{previewProfile.petSpecies}</strong></p>
                    <p>Vaccinated: <strong className="text-[#050505]">{previewProfile.petVaccinated ? 'Yes' : 'Not listed'}</strong></p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {previewProfile.petPersonality.map((trait) => (
                      <span
                        key={trait}
                        className="px-2 py-0.5 rounded-full bg-white text-[#050505] text-[11px] font-medium border border-[#E4E6EB]"
                      >
                        {trait}
                      </span>
                    ))}
                  </div>
                  {previewProfile.petBio && (
                    <p className="text-[#65676B] leading-relaxed">
                      {maskPhoneNumbers(previewProfile.petBio)}
                    </p>
                  )}
                  <p className="text-[#65676B] flex items-center gap-1.5 pt-1 border-t border-[#E4E6EB]">
                    <Clock className="w-3.5 h-3.5" />
                    {previewProfile.preferredTimes}
                  </p>
                </div>

                {memberPhotos.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-[#050505]">
                      Photos ({memberPhotos.length})
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {memberPhotos.map((mp) => (
                        <button
                          key={mp.postId}
                          type="button"
                          onClick={() =>
                            setZoomPhoto({ url: mp.photoUrl, caption: maskPhoneNumbers(mp.caption) })
                          }
                          className="aspect-square rounded-lg overflow-hidden bg-[#E4E6EB] cursor-zoom-in"
                        >
                          <SafeImage
                            src={mp.photoUrl}
                            alt={mp.caption}
                            className="w-full h-full object-cover hover:scale-105 transition-transform"
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const name = previewProfile.displayName;
                    setPreviewProfile(null);
                    openAuthPrompt(
                      `Unlock chat & contact for ${name}`,
                      `Viewing profile details and photos is free. Sign in with Google, then pay KSh ${CHAT_UNLOCK_KES} via M-Pesa for a 24-hour chat pass.`
                    );
                  }}
                  className="w-full py-2.5 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-sm font-bold cursor-pointer"
                >
                  Pay KSh {CHAT_UNLOCK_KES} to Chat & Reveal Contact (24h)
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Full-Screen Single Photo Zoom */}
      {zoomPhoto && (
        <div
          className="fixed inset-0 z-[60] bg-black/95 flex items-center justify-center p-4"
          onClick={() => setZoomPhoto(null)}
        >
          <button
            type="button"
            onClick={() => setZoomPhoto(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="max-w-3xl max-h-[88vh] flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <SafeImage
              src={zoomPhoto.url}
              alt={zoomPhoto.caption}
              className="max-h-[78vh] max-w-full rounded-xl object-contain"
              objectPosition="object-center"
            />
            <p className="text-xs text-white/90 text-center max-w-lg">{zoomPhoto.caption}</p>
          </div>
        </div>
      )}

      {authModalOpen && (
        <div
          className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            setAuthModalOpen(false);
            setResetMessage('');
            setResetError('');
            onClearAuthError?.();
          }}
        >
          <div
            className="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl border border-[#E4E6EB]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-xl font-bold text-[#050505]">
                  {authMode === 'login'
                    ? 'Log in to Gusii Meet'
                    : authMode === 'register'
                      ? 'Create your free account'
                      : 'Reset your password'}
                </h2>
                <p className="text-xs text-[#65676B] mt-0.5">
                  {authMode === 'reset'
                    ? 'We will email you a secure link to choose a new password.'
                    : 'Free to browse · 18+ verified Kenya community'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAuthModalOpen(false);
                  setResetMessage('');
                  setResetError('');
                  onClearAuthError?.();
                }}
                className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-[#F0F2F5] cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {authMode === 'reset' ? (
              <div className="space-y-3">
                {resetError && (
                  <div role="alert" className="text-xs text-[#D92D20] bg-[#FEE4E2] border border-[#FECDCA] rounded-xl px-3.5 py-2.5">
                    {resetError}
                  </div>
                )}
                {resetMessage && (
                  <div role="status" className="text-xs text-[#15803D] bg-[#DCFCE7] border border-[#86EFAC] rounded-xl px-3.5 py-2.5 leading-relaxed">
                    {resetMessage}
                  </div>
                )}
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setResetError('');
                    setResetMessage('');
                    const errMsg = await onPasswordReset(authEmail);
                    if (errMsg) {
                      setResetError(errMsg);
                    } else {
                      setResetMessage(
                        `Password reset link sent to ${authEmail.trim()}. Check your inbox and spam folder, then log in.`
                      );
                    }
                  }}
                  className="space-y-3"
                >
                  <label className="block text-sm font-medium text-[#050505]">
                    Account email address
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      className="mt-1.5 w-full border border-[#CED0D4] bg-[#F7F8FA] focus:bg-white focus:border-[#1877F2] rounded-xl p-3 text-sm focus:outline-none"
                      placeholder="you@example.com"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={signingIn}
                    className="w-full py-3 min-h-[44px] rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-bold disabled:opacity-60 cursor-pointer shadow-xs"
                  >
                    {signingIn ? 'Sending link...' : 'Send password reset link'}
                  </button>
                </form>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setResetError('');
                    setResetMessage('');
                    onClearAuthError?.();
                  }}
                  className="w-full py-2 text-sm text-[#1877F2] font-semibold hover:underline cursor-pointer"
                >
                  Back to log in
                </button>
              </div>
            ) : (
              <>
                {authError && (
                  <div role="alert" className="text-xs text-[#D92D20] bg-[#FEE4E2] border border-[#FECDCA] rounded-xl px-3.5 py-2.5">
                    {authError}
                  </div>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void onEmailAuth(authEmail, authPassword, authMode);
                  }}
                  className="space-y-3"
                >
                  <label className="block text-sm font-medium text-[#050505]">
                    Email address
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      className="mt-1.5 w-full border border-[#CED0D4] bg-[#F7F8FA] focus:bg-white focus:border-[#1877F2] rounded-xl p-3 text-sm focus:outline-none"
                      placeholder="you@example.com"
                    />
                  </label>
                  <div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="auth-password-input" className="text-sm font-medium text-[#050505]">
                        Password
                      </label>
                      {authMode === 'login' && (
                        <button
                          type="button"
                          onClick={() => {
                            setAuthMode('reset');
                            setResetError('');
                            setResetMessage('');
                            onClearAuthError?.();
                          }}
                          className="text-xs font-semibold text-[#1877F2] hover:underline cursor-pointer"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <input
                      id="auth-password-input"
                      type="password"
                      required
                      minLength={6}
                      autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                      value={authPassword}
                      onChange={(e) => setAuthPassword(e.target.value)}
                      className="mt-1.5 w-full border border-[#CED0D4] bg-[#F7F8FA] focus:bg-white focus:border-[#1877F2] rounded-xl p-3 text-sm focus:outline-none"
                      placeholder="At least 6 characters"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={signingIn}
                    className="w-full py-3 min-h-[44px] rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-bold disabled:opacity-60 cursor-pointer shadow-xs"
                  >
                    {signingIn
                      ? 'Please wait...'
                      : authMode === 'login'
                        ? 'Log in with email'
                        : 'Create account'}
                  </button>
                </form>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode(authMode === 'login' ? 'register' : 'login');
                    onClearAuthError?.();
                  }}
                  className="w-full text-sm text-[#1877F2] font-semibold hover:underline cursor-pointer"
                >
                  {authMode === 'login' ? 'New here? Create an account' : 'Already registered? Log in'}
                </button>
                <div className="flex items-center gap-3 text-xs text-[#65676B]">
                  <span className="h-px flex-1 bg-[#E4E6EB]" />
                  <span>or</span>
                  <span className="h-px flex-1 bg-[#E4E6EB]" />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClearAuthError?.();
                    onSignIn();
                  }}
                  disabled={signingIn}
                  className="w-full py-3 min-h-[44px] rounded-xl border border-[#CED0D4] hover:bg-[#F0F2F5] text-sm font-bold text-[#050505] disabled:opacity-60 cursor-pointer"
                >
                  {signingIn ? 'Connecting...' : 'Continue with Google'}
                </button>
                <p className="text-[11px] text-[#65676B] text-center leading-relaxed">
                  No email confirmation required. Gusii Meet is strictly for adults aged 18 and over.
                </p>
              </>
            )}
          </div>
        </div>
      )}
      {/* Sign-In Prompt Modal (triggered only for gated actions) */}
      {signInPrompt.open && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSignInPrompt((s) => ({ ...s, open: false }))}
        >
          <div
            className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-[#050505]">{signInPrompt.title}</h3>
                <p className="text-xs text-[#65676B] mt-1 leading-relaxed">{signInPrompt.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setSignInPrompt((s) => ({ ...s, open: false }))}
                className="p-1.5 rounded-full hover:bg-[#F0F2F5] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-lg bg-[#E7F3FF] p-3 text-[11px] text-[#050505] flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-[#1877F2] shrink-0 mt-0.5" />
              <span>Free to join & view all feeds. KSh {CHAT_UNLOCK_KES} (100 bob) per profile only when you want to chat for 24 hours.</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSignInPrompt((s) => ({ ...s, open: false }));
                onClearAuthError?.();
                setAuthMode('register');
                setAuthModalOpen(true);
              }}
              disabled={signingIn}
              className="w-full h-11 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
            >
              {signingIn ? 'Connecting...' : 'Log in / Create free account'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};



