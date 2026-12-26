import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Headphones,
  Lock,
  MapPin,
  Menu,
  MessageCircle,
  MessageSquare,
  PawPrint,
  PhoneOff,
  Play,
  Search,
  ShieldCheck,
  Smartphone,
  ThumbsUp,
  Ticket,
  X,
} from 'lucide-react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import {
  CHAT_UNLOCK_KES,
  HERO_IMAGE,
  MPESA_BUSINESS_NAME,
  MPESA_TILL_NUMBER,
  SHARED_UNLOCK_PACKAGES,
  SUPPORT_EMAIL,
  formatRelativeTime,
} from '../constants';
import { PhotoPost, Profile, ServiceCategory, ServiceOffering, Story } from '../types';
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

type PublicView = 'home' | 'services';
type CommunityTab = 'posts' | 'profiles' | 'stories';
type ServiceFilter = 'all' | 'chat' | ServiceCategory | 'packages';

const CATEGORY_LABELS: Record<ServiceCategory, string> = {
  membership: 'Membership',
  verification: 'Verification',
  playdate_pass: 'Playdate Pass',
  safety: 'Safety',
};

const FAQ_ITEMS = [
  {
    q: 'Is browsing Gusii Meet really free?',
    a: 'Yes. Viewing live member posts, stories, videos, profiles, and our full services catalog is completely free with no account required.',
  },
  {
    q: 'What happens when I click Chat on a profile?',
    a: 'Once signed in, clicking Chat opens a service picker showing the KSh 100 24-hour chat pass, all active platform services, and unlock packages. You choose what fits you and complete checkout via M-Pesa Till STK Push or a voucher code.',
  },
  {
    q: 'How do voucher codes work?',
    a: 'Admins can issue promotional percentage, fixed KSh, or free-unlock vouchers. Enter your code at checkout and the server verifies eligibility, expiry, and remaining uses before discounting or activating immediately.',
  },
  {
    q: 'Are member phone numbers kept private?',
    a: 'Yes. Phone numbers typed into bios or captions are automatically masked on public views. Direct contact details stay locked until you complete an active chat unlock.',
  },
];

function getTimestampMillis(ts?: { toMillis?: () => number } | null): number {
  return ts && typeof ts.toMillis === 'function' ? ts.toMillis() : 0;
}

function getSafeMediaUrl(url?: string): string {
  if (!url) return '';
  if (url.startsWith('/') || url.startsWith('https://') || url.startsWith('http://')) {
    return url;
  }
  return '';
}

export const LandingView: React.FC<LandingViewProps> = ({
  onSignIn,
  onEmailAuth,
  onPasswordReset,
  onClearAuthError,
  signingIn,
  authError,
}) => {
  const [view, setView] = useState<PublicView>(() =>
    typeof window !== 'undefined' && window.location.hash === '#services' ? 'services' : 'home'
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Live Firestore public data
  const [posts, setPosts] = useState<PhotoPost[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [services, setServices] = useState<ServiceOffering[]>([]);
  const [loadingLive, setLoadingLive] = useState(true);
  const [liveError, setLiveError] = useState('');

  // Community filters
  const [communityTab, setCommunityTab] = useState<CommunityTab>('posts');
  const [feedFilter, setFeedFilter] = useState<'all' | 'kisii' | 'nairobi' | 'dogs' | 'cats'>('all');
  const [searchQuery, setSearchQuery] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('q') || '';
    } catch {
      return '';
    }
  });

  // Services page filter & FAQ
  const [serviceFilter, setServiceFilter] = useState<ServiceFilter>('all');
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  // Modals & viewers
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'reset'>('login');
  const [authMethod, setAuthMethod] = useState<'phone' | 'email'>('phone');
  const [authEmail, setAuthEmail] = useState('');
  const [authConfirmIdentifier, setAuthConfirmIdentifier] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authLocalError, setAuthLocalError] = useState('');
  const [resetMessage, setResetMessage] = useState('');
  const [resetError, setResetError] = useState('');

  const [lightboxPost, setLightboxPost] = useState<PhotoPost | null>(null);
  const [zoomPhoto, setZoomPhoto] = useState<{ url: string; caption: string } | null>(null);
  const [storyIndex, setStoryIndex] = useState<number | null>(null);
  const [previewProfile, setPreviewProfile] = useState<Profile | null>(null);
  const [signInPrompt, setSignInPrompt] = useState<{ open: boolean; title: string; subtitle: string }>({
    open: false,
    title: 'Join Gusii Meet free',
    subtitle:
      'Browsing posts, stories, profiles, and services is free. Sign in to choose a service or unlock a 24-hour chat pass.',
  });

  useEffect(() => {
    const syncHash = () => {
      if (window.location.hash === '#services') {
        setView('services');
      }
    };
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, []);

  // Dynamic SEO title & canonical link per view
  useEffect(() => {
    document.title =
      view === 'services'
        ? 'Services & Pricing | Gusii Meet – Kenya Dating & Meetups'
        : 'Gusii Meet – Verified Dating, Stories & Meetups in Kenya';
    let canonical = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    const absoluteUrl = `${window.location.origin}${window.location.pathname}`;
    canonical.href = absoluteUrl;

    let ogUrl = document.querySelector('meta[property="og:url"]') as HTMLMetaElement | null;
    if (!ogUrl) {
      ogUrl = document.createElement('meta');
      ogUrl.setAttribute('property', 'og:url');
      document.head.appendChild(ogUrl);
    }
    ogUrl.content = absoluteUrl;
  }, [view]);

  useEffect(() => {
    let mounted = true;
    const loadPublicData = async () => {
      setLoadingLive(true);
      setLiveError('');
      const results = await Promise.allSettled([
        getDocs(query(collection(db, 'posts'), where('visibility', '==', 'public'), limit(24))),
        getDocs(query(collection(db, 'stories'), where('visibility', '==', 'public'), limit(20))),
        getDocs(query(collection(db, 'profiles'), where('accountStatus', '==', 'active'), limit(16))),
        getDocs(query(collection(db, 'services'), where('active', '==', true), limit(20))),
      ]);

      if (!mounted) return;

      const [postsRes, storiesRes, profilesRes, servicesRes] = results;
      let anyPermissionError = false;

      if (postsRes.status === 'fulfilled') {
        const list = postsRes.value.docs
          .map((d) => ({ ...(d.data() as PhotoPost), postId: d.data().postId || d.id }))
          .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
        setPosts(list);
      } else {
        console.warn('Public posts load failed:', postsRes.reason);
        if (String(postsRes.reason?.code || postsRes.reason).includes('permission')) {
          anyPermissionError = true;
        }
      }

      if (storiesRes.status === 'fulfilled') {
        const now = Date.now();
        const list = storiesRes.value.docs
          .map((d) => ({ ...(d.data() as Story), storyId: d.data().storyId || d.id }))
          .filter((s) => !s.expiresAt || getTimestampMillis(s.expiresAt) > now)
          .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
        setStories(list);
      } else {
        console.warn('Public stories load failed:', storiesRes.reason);
      }

      if (profilesRes.status === 'fulfilled') {
        const list = profilesRes.value.docs
          .map((d) => ({ ...(d.data() as Profile), userId: d.data().userId || d.id }))
          .sort((a, b) => getTimestampMillis(b.updatedAt) - getTimestampMillis(a.updatedAt));
        setProfiles(list);
      } else {
        console.warn('Public profiles load failed:', profilesRes.reason);
        if (String(profilesRes.reason?.code || profilesRes.reason).includes('permission')) {
          anyPermissionError = true;
        }
      }

      if (servicesRes.status === 'fulfilled') {
        const list = servicesRes.value.docs
          .map((d) => ({ ...(d.data() as ServiceOffering), serviceId: d.data().serviceId || d.id }))
          .sort((a, b) => (a.priceCents || 0) - (b.priceCents || 0));
        setServices(list);
      } else {
        console.warn('Public services load failed:', servicesRes.reason);
      }

      if (anyPermissionError) {
        setLiveError(
          'Live member posts are temporarily restricted until updated Firestore public-read rules are published. Sign in free to view everything inside the app.'
        );
      }

      setLoadingLive(false);
    };

    void loadPublicData();
    return () => {
      mounted = false;
    };
  }, []);

  const openAuthModal = (mode: 'login' | 'register' | 'reset' = 'login') => {
    setResetMessage('');
    setResetError('');
    setAuthLocalError('');
    onClearAuthError?.();
    if (mode === 'register') {
      setAuthMethod('email');
      setAuthConfirmIdentifier('');
    }
    setAuthMode(mode);
    setAuthModalOpen(true);
  };

  const openAuthPrompt = (title: string, subtitle: string) => {
    setSignInPrompt({ open: true, title, subtitle });
  };

  const navigateTo = (target: 'discover' | 'community' | 'services' | 'safety') => {
    setMobileMenuOpen(false);
    if (target === 'services') {
      setView('services');
      window.history.replaceState(null, '', '#services');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const needsSwitch = view !== 'home';
    setView('home');
    window.history.replaceState(null, '', target === 'discover' ? '#discover' : `#${target}`);
    const scrollFn = () => {
      const el = document.getElementById(target);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      else window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    if (needsSwitch) {
      window.setTimeout(scrollFn, 60);
    } else {
      scrollFn();
    }
  };

  const q = searchQuery.trim().toLowerCase();

  const filteredPosts = useMemo(() => {
    return posts.filter((post) => {
      const loc = (post.location || '').toLowerCase();
      const pet = (post.petTag || '').toLowerCase();
      if (feedFilter === 'kisii' && !loc.includes('kisii')) return false;
      if (feedFilter === 'nairobi' && !loc.includes('nairobi')) return false;
      if (feedFilter === 'dogs' && pet.includes('cat')) return false;
      if (feedFilter === 'cats' && !pet.includes('cat')) return false;
      if (!q) return true;
      return (
        (post.authorName || '').toLowerCase().includes(q) ||
        (post.caption || '').toLowerCase().includes(q) ||
        pet.includes(q) ||
        loc.includes(q)
      );
    });
  }, [posts, feedFilter, q]);

  const supportProfile = useMemo(
    () => profiles.find((p) => p.isSupport) || null,
    [profiles]
  );

  const filteredProfiles = useMemo(() => {
    return profiles.filter((p) => {
      if (!q) return true;
      const sup = p.isSupport ? 'support help emily' : '';
      return (
        (p.displayName || '').toLowerCase().includes(q) ||
        (p.city || '').toLowerCase().includes(q) ||
        (p.petName || '').toLowerCase().includes(q) ||
        (p.petBreed || '').toLowerCase().includes(q) ||
        sup.includes(q)
      );
    });
  }, [profiles, q]);

  const filteredServices = useMemo(() => {
    if (serviceFilter === 'all') return services;
    if (serviceFilter === 'chat' || serviceFilter === 'packages') return [];
    return services.filter((s) => s.category === serviceFilter);
  }, [services, serviceFilter]);

  const findProfileById = (userId: string) =>
    profiles.find((p) => p.userId === userId) || null;

  const activeStory = storyIndex !== null ? stories[storyIndex] || null : null;

  const showChatPrompt = (name: string) =>
    openAuthPrompt(
      `Chat with ${name}`,
      `Sign in free first. When you tap Chat on ${name}'s profile, you can choose the KSh ${CHAT_UNLOCK_KES} 24-hour chat pass, any active service, or an unlock package — and pay via M-Pesa Till ${MPESA_TILL_NUMBER} or a voucher code.`
    );

  return (
    <div className="min-h-screen bg-[#F0F2F5] text-[#050505] flex flex-col">
      {/* 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E4E6EB]">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => navigateTo('discover')}
            className="font-editorial text-2xl font-bold tracking-tight text-[#1877F2] whitespace-nowrap shrink-0 cursor-pointer"
          >
            gusii meet
          </button>

          <nav className="hidden md:flex items-center gap-7" aria-label="Primary navigation">
            <button
              type="button"
              onClick={() => navigateTo('discover')}
              className={`text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                view === 'home' ? 'text-[#050505]' : 'text-[#65676B] hover:text-[#050505]'
              }`}
            >
              Discover
            </button>
            <button
              type="button"
              onClick={() => navigateTo('community')}
              className="text-sm font-medium text-[#65676B] hover:text-[#050505] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              Community
            </button>
            <button
              type="button"
              onClick={() => navigateTo('services')}
              className={`text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                view === 'services'
                  ? 'text-[#1877F2]'
                  : 'text-[#65676B] hover:text-[#050505]'
              }`}
            >
              Services
            </button>
            <button
              type="button"
              onClick={() => navigateTo('safety')}
              className="text-sm font-medium text-[#65676B] hover:text-[#050505] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              Safety
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              disabled={signingIn}
              className="px-4 py-2 min-h-[40px] rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs sm:text-sm font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              {signingIn ? 'Connecting...' : 'Log in / Join free'}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="md:hidden p-2 rounded-lg text-[#050505] hover:bg-[#F0F2F5] cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden bg-white border-t border-[#E4E6EB] px-4 py-3 flex flex-col gap-1">
            {(
              [
                ['discover', 'Discover'],
                ['community', 'Community'],
                ['services', 'Services'],
                ['safety', 'Safety'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => navigateTo(key)}
                className={`text-left px-3 py-2.5 rounded-lg text-sm font-semibold cursor-pointer ${
                  key === 'services' && view === 'services'
                    ? 'bg-[#E7F3FF] text-[#1877F2]'
                    : 'text-[#050505] hover:bg-[#F0F2F5]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </header>

      {authError && (
        <div className="max-w-[1280px] w-full mx-auto px-4 sm:px-6 pt-4">
          <div className="text-xs text-[#D92D20] bg-[#FEE4E2] border border-[#FECDCA] rounded-xl px-4 py-2.5">
            {authError}
          </div>
        </div>
      )}

      {view === 'services' ? (
        /* ==================== DEDICATED PUBLIC SERVICES PAGE ==================== */
        <main className="flex-1">
          <section className="bg-white border-b border-[#E4E6EB]">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 sm:py-16">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#1877F2]">
                Services & Pricing
              </p>
              <h1 className="font-editorial mt-3 text-[clamp(2rem,4vw,3.25rem)] font-semibold leading-[1.08] tracking-[-0.02em] text-[#050505] max-w-3xl">
                Transparent options for chat, verification, and real meetups.
              </h1>
              <p className="mt-4 text-base text-[#65676B] max-w-2xl leading-relaxed">
                Browsing posts, stories, and profiles is always free. Whenever you tap Chat on a profile inside Gusii Meet, you pick directly from every service below and pay via M-Pesa Till{' '}
                <span className="font-mono font-semibold text-[#050505]">{MPESA_TILL_NUMBER}</span>{' '}
                or redeem a voucher code.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#65676B]">
                <span>Instant M-Pesa STK Push</span>
                <span aria-hidden="true">·</span>
                <span>{MPESA_BUSINESS_NAME}</span>
                <span aria-hidden="true">·</span>
                <span>Voucher codes supported</span>
                <span aria-hidden="true">·</span>
                <span>Server-verified pricing</span>
              </div>
            </div>
          </section>

          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-10 space-y-12">
            {/* Filter bar */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {(
                [
                  ['all', 'All offerings'],
                  ['chat', 'Direct chat'],
                  ['membership', 'Memberships'],
                  ['verification', 'Verification'],
                  ['playdate_pass', 'Playdate passes'],
                  ['safety', 'Safety'],
                  ['packages', 'Unlock packages'],
                ] as [ServiceFilter, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setServiceFilter(key)}
                  className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                    serviceFilter === key
                      ? 'bg-[#050505] text-white border-[#050505]'
                      : 'bg-white text-[#65676B] border-[#E4E6EB] hover:text-[#050505]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Direct 24h Chat Pass */}
            {(serviceFilter === 'all' || serviceFilter === 'chat') && (
              <section className="bg-white rounded-2xl border border-[#E4E6EB] p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                <div className="space-y-2 max-w-2xl">
                  <p className="text-xs font-semibold text-[#15803D]">
                    Most popular · Direct per-profile access
                  </p>
                  <h2 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#050505]">
                    24-Hour Direct Chat Pass
                  </h2>
                  <p className="text-sm text-[#65676B] leading-relaxed">
                    Unlocks private messaging and contact details for one selected profile for a full 24 hours. No subscription lock-in — pay only when you want to start a conversation.
                  </p>
                  <ul className="pt-2 grid sm:grid-cols-2 gap-2 text-xs text-[#050505]">
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#15803D] shrink-0" />
                      Instant private chat thread unlocked
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#15803D] shrink-0" />
                      Private contact card revealed for 24h
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#15803D] shrink-0" />
                      Applies strictly to that one profile
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#15803D] shrink-0" />
                      Eligible for free or discount voucher codes
                    </li>
                  </ul>
                </div>
                <div className="lg:text-right shrink-0 space-y-3">
                  <div>
                    <p className="text-4xl font-extrabold text-[#050505] tabular-nums">
                      KSh {CHAT_UNLOCK_KES.toLocaleString('en-KE')}
                    </p>
                    <p className="text-xs text-[#65676B] mt-0.5">per profile · 24 hours</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      openAuthPrompt(
                        'Unlock a 24-hour chat pass',
                        'Sign in free, pick any profile, and click Chat to select the 24-Hour Chat Pass or another service.'
                      )
                    }
                    className="w-full lg:w-auto px-6 py-3 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-bold cursor-pointer"
                  >
                    Sign in to choose
                  </button>
                </div>
              </section>
            )}

            {/* Published Firestore Services */}
            {serviceFilter !== 'chat' && serviceFilter !== 'packages' && (
              <section className="space-y-4">
                <div className="flex items-baseline justify-between gap-4">
                  <h2 className="font-editorial text-2xl font-semibold text-[#050505]">
                    Published platform services
                  </h2>
                  <span className="text-xs text-[#65676B] tabular-nums">
                    {loadingLive ? 'Loading...' : `${filteredServices.length} live`}
                  </span>
                </div>

                {loadingLive ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {[1, 2, 3, 4].map((i) => (
                      <div key={i} className="h-52 rounded-2xl bg-white border border-[#E4E6EB] animate-pulse" />
                    ))}
                  </div>
                ) : filteredServices.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-[#E4E6EB] p-8 text-center">
                    <p className="text-sm font-semibold text-[#050505]">
                      No live services in this category right now.
                    </p>
                    <p className="text-xs text-[#65676B] mt-1">
                      You can still use the 24-Hour Chat Pass or any Unlock Package below.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {filteredServices.map((srv) => {
                      const priceKes = Math.max(0, Math.round((srv.priceCents || 0) / 100));
                      return (
                        <article
                          key={srv.serviceId}
                          className="bg-white rounded-2xl border border-[#E4E6EB] p-6 flex flex-col justify-between gap-5"
                        >
                          <div className="space-y-3">
                            <div className="flex items-start justify-between gap-4">
                              <div>
                                <p className="text-xs font-semibold text-[#1877F2]">
                                  {CATEGORY_LABELS[srv.category] || 'Service'}
                                  <span className="mx-1.5 text-[#CED0D4]">·</span>
                                  <span className="text-[#65676B] capitalize">
                                    {srv.billingCycle === 'once' ? 'one-time' : srv.billingCycle}
                                  </span>
                                </p>
                                <h3 className="text-xl font-bold text-[#050505] mt-1">
                                  {srv.name}
                                </h3>
                              </div>
                              <p className="text-2xl font-extrabold text-[#050505] tabular-nums shrink-0">
                                KSh {priceKes.toLocaleString('en-KE')}
                              </p>
                            </div>
                            <p className="text-sm text-[#65676B] leading-relaxed">
                              {srv.description}
                            </p>
                            {srv.features?.length > 0 && (
                              <ul className="space-y-1.5 pt-2 border-t border-[#E4E6EB]">
                                {srv.features.map((feat, idx) => (
                                  <li key={idx} className="flex items-start gap-2 text-xs text-[#050505]">
                                    <Check className="w-3.5 h-3.5 text-[#15803D] shrink-0 mt-0.5" />
                                    <span>{feat}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              openAuthPrompt(
                                `Book ${srv.name}`,
                                `Sign in free to request ${srv.name} (KSh ${priceKes.toLocaleString('en-KE')}) via M-Pesa Till ${MPESA_TILL_NUMBER} or a voucher code.`
                              )
                            }
                            className="w-full py-2.5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-bold cursor-pointer"
                          >
                            Continue to checkout
                          </button>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* Unlock Packages */}
            {(serviceFilter === 'all' || serviceFilter === 'packages') && (
              <section className="space-y-4">
                <div>
                  <h2 className="font-editorial text-2xl font-semibold text-[#050505]">
                    Profile unlock packages
                  </h2>
                  <p className="text-sm text-[#65676B] mt-1">
                    Save when connecting with multiple verified profiles. Ladies-only plans appear automatically for registered women.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {SHARED_UNLOCK_PACKAGES.map((pkg) => (
                    <article
                      key={pkg.id}
                      className="bg-white rounded-2xl border border-[#E4E6EB] p-5 flex flex-col justify-between gap-4"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-base font-bold text-[#050505]">{pkg.name}</h3>
                          {pkg.highlight ? (
                            <span className="text-xs font-semibold text-[#15803D]">
                              {pkg.highlight}
                            </span>
                          ) : pkg.ladies ? (
                            <span className="text-xs font-semibold text-[#1877F2]">
                              Ladies only
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-2 text-3xl font-extrabold text-[#050505] tabular-nums">
                          KSh {pkg.price.toLocaleString('en-KE')}
                        </p>
                        <p className="mt-1.5 text-sm text-[#65676B]">{pkg.detail}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          openAuthPrompt(
                            `Choose ${pkg.name}`,
                            `Sign in free to activate ${pkg.name} (KSh ${pkg.price.toLocaleString('en-KE')}) via M-Pesa STK Push or voucher code.`
                          )
                        }
                        className="w-full py-2.5 rounded-xl border border-[#E4E6EB] hover:bg-[#F0F2F5] text-sm font-bold text-[#050505] cursor-pointer"
                      >
                        Select package
                      </button>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {/* Payment & Voucher Details */}
            <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="bg-white rounded-2xl border border-[#E4E6EB] p-6 space-y-3">
                <Smartphone className="w-6 h-6 text-[#15803D]" />
                <h3 className="text-lg font-bold text-[#050505]">M-Pesa Buy Goods Till STK Push</h3>
                <p className="text-sm text-[#65676B] leading-relaxed">
                  All paid services process through our official Buy Goods Till. Enter your Kenyan phone number and approve the prompt directly on your handset.
                </p>
                <div className="pt-2 border-t border-[#E4E6EB] flex flex-wrap gap-x-6 gap-y-2 text-xs">
                  <div>
                    <span className="text-[#65676B] block">Till Number</span>
                    <span className="font-mono font-bold text-[#050505] text-sm">{MPESA_TILL_NUMBER}</span>
                  </div>
                  <div>
                    <span className="text-[#65676B] block">Business Name</span>
                    <span className="font-semibold text-[#050505] text-sm">{MPESA_BUSINESS_NAME}</span>
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-[#E4E6EB] p-6 space-y-3">
                <Ticket className="w-6 h-6 text-[#1877F2]" />
                <h3 className="text-lg font-bold text-[#050505]">Promotional & Free Voucher Codes</h3>
                <p className="text-sm text-[#65676B] leading-relaxed">
                  Have a voucher from the Gusii Meet admin team? Apply it inside any service checkout or chat unlock screen. 100% free-unlock vouchers activate instantly without an M-Pesa charge.
                </p>
                <p className="pt-2 border-t border-[#E4E6EB] text-xs text-[#65676B]">
                  Single redemption per user · Expiry & usage limits verified on the server.
                </p>
              </div>
            </section>

            {/* FAQ */}
            <section className="max-w-3xl space-y-4">
              <h2 className="font-editorial text-2xl font-semibold text-[#050505]">
                Common questions
              </h2>
              <div className="bg-white rounded-2xl border border-[#E4E6EB] divide-y divide-[#E4E6EB]">
                {FAQ_ITEMS.map((item, idx) => {
                  const open = openFaq === idx;
                  return (
                    <div key={item.q}>
                      <button
                        type="button"
                        onClick={() => setOpenFaq(open ? null : idx)}
                        className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left cursor-pointer"
                      >
                        <span className="text-sm font-semibold text-[#050505]">{item.q}</span>
                        <ChevronDown
                          className={`w-4 h-4 text-[#65676B] shrink-0 transition-transform ${
                            open ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {open && (
                        <p className="px-5 pb-4 text-sm text-[#65676B] leading-relaxed">{item.a}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </main>
      ) : (
        /* ==================== MAIN LANDING PAGE (LIVE FIRESTORE DATA) ==================== */
        <main className="flex-1">
          {/* Split Hero */}
          <section id="discover" className="bg-white border-b border-[#E4E6EB]">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-10 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
                <p className="text-xs font-semibold text-[#65676B] tracking-wide">
                  Kisii & Kenya<span className="mx-2 text-[#CED0D4]">·</span>18+ verified community<span className="mx-2 text-[#CED0D4]">·</span>Free to browse
                </p>
                <h1 className="font-editorial text-[clamp(2.25rem,4.4vw,3.75rem)] font-semibold leading-[1.06] tracking-[-0.025em] text-[#050505]">
                  Meet real people through shared walks, stories, and verified profiles.
                </h1>
                <p className="text-base sm:text-lg text-[#65676B] leading-relaxed max-w-xl">
                  Browse real photos, videos, and stories members are sharing today at no cost. When you are ready to talk, tap Chat on any profile to choose a 24-hour chat pass, package, or service.
                </p>
                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <button
                    type="button"
                    onClick={() => openAuthModal('register')}
                    disabled={signingIn}
                    className="px-6 py-3.5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
                  >
                    {signingIn ? 'Connecting...' : 'Join free & explore'}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateTo('services')}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#050505] hover:text-[#1877F2] cursor-pointer"
                  >
                    Explore services
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-xs text-[#65676B] pt-1">
                  M-Pesa Till <span className="font-mono font-semibold text-[#050505]">{MPESA_TILL_NUMBER}</span>
                  <span className="mx-2 text-[#CED0D4]">·</span>
                  Voucher codes supported
                  <span className="mx-2 text-[#CED0D4]">·</span>
                  Phone numbers stay private until unlocked
                </p>
              </div>

              <div className="lg:col-span-6 relative min-h-[300px] lg:min-h-[440px] rounded-2xl overflow-hidden bg-[#E4E6EB]">
                <SafeImage
                  src={HERO_IMAGE}
                  alt="Gusii Meet members enjoying a sunny walk outdoors in Kenya"
                  className="w-full h-full object-cover lg:absolute lg:inset-0"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent flex flex-col justify-end p-6 text-white">
                  <p className="text-xs uppercase tracking-widest text-white/80 font-semibold">
                    Live community feed
                  </p>
                  <p className="text-lg sm:text-xl font-semibold mt-1 leading-snug max-w-md">
                    Every post, story, and profile below loads directly from the Gusii Meet community.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Full-Width Live Metrics Row */}
          <section className="bg-white border-b border-[#E4E6EB]">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-5 grid grid-cols-2 lg:grid-cols-4 gap-6 tabular-nums">
              <div>
                <p className="text-2xl sm:text-3xl font-bold text-[#050505]">
                  {loadingLive ? '—' : posts.length}
                </p>
                <p className="text-xs text-[#65676B] mt-0.5">Public community posts</p>
              </div>
              <div>
                <p className="text-2xl sm:text-3xl font-bold text-[#050505]">
                  {loadingLive ? '—' : profiles.length}
                </p>
                <p className="text-xs text-[#65676B] mt-0.5">Active member profiles</p>
              </div>
              <div>
                <p className="text-2xl sm:text-3xl font-bold text-[#050505]">
                  {loadingLive ? '—' : services.length}
                </p>
                <p className="text-xs text-[#65676B] mt-0.5">Published services</p>
              </div>
              <div>
                <p className="text-2xl sm:text-3xl font-bold text-[#050505]">
                  {loadingLive ? '—' : stories.length}
                </p>
                <p className="text-xs text-[#65676B] mt-0.5">Live stories right now</p>
              </div>
            </div>
          </section>

          {/* Live Community Section */}
          <section id="community" className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 lg:py-16 space-y-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-[#1877F2]">
                  Live from members
                </p>
                <h2 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#050505] mt-1">
                  What people are posting today
                </h2>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-[#E4E6EB] w-full sm:w-64">
                  <Search className="w-4 h-4 text-[#65676B] shrink-0" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search people, Kisii, breeds..."
                    className="w-full bg-transparent text-xs text-[#050505] placeholder-[#65676B] focus:outline-none"
                  />
                </div>
                <div className="flex items-center bg-white rounded-xl border border-[#E4E6EB] p-1">
                  {(
                    [
                      ['posts', 'Posts'],
                      ['profiles', 'Profiles'],
                      ['stories', 'Stories'],
                    ] as [CommunityTab, string][]
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setCommunityTab(key)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                        communityTab === key
                          ? 'bg-[#E7F3FF] text-[#1877F2]'
                          : 'text-[#65676B] hover:text-[#050505]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {liveError && (
              <div className="bg-white rounded-xl border border-[#F59E0B]/40 p-4 text-xs text-[#92400E] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span>{liveError}</span>
                <button
                  type="button"
                  onClick={() => openAuthModal('login')}
                  className="px-3.5 py-1.5 rounded-lg bg-[#050505] text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Log in free
                </button>
              </div>
            )}

            {/* Live Stories Strip */}
            {!loadingLive && stories.length > 0 && (
              <div className="bg-white rounded-2xl border border-[#E4E6EB] p-4">
                <div className="flex items-center justify-between mb-3 px-0.5">
                  <p className="text-xs font-semibold text-[#65676B]">
                    Live stories<span className="mx-1.5 text-[#CED0D4]">·</span>Free to view
                  </p>
                  <button
                    type="button"
                    onClick={() => setCommunityTab('stories')}
                    className="text-xs font-semibold text-[#1877F2] hover:underline cursor-pointer"
                  >
                    View all ({stories.length})
                  </button>
                </div>
                <div className="flex gap-3 overflow-x-auto pb-1">
                  {stories.map((story, idx) => {
                    const mediaSrc = getSafeMediaUrl(story.mediaUrl);
                    return (
                      <button
                        key={story.storyId}
                        type="button"
                        onClick={() => setStoryIndex(idx)}
                        className="group relative w-[112px] h-[170px] rounded-xl overflow-hidden shrink-0 border border-[#E4E6EB] bg-[#1C1E21] text-left cursor-pointer"
                      >
                        {story.mediaType === 'video' ? (
                          <div className="relative w-full h-full bg-black">
                            <video
                              src={mediaSrc}
                              muted
                              playsInline
                              preload="metadata"
                              className="w-full h-full object-cover"
                            />
                            <div className="absolute inset-0 flex items-center justify-center">
                              <Play className="w-7 h-7 text-white fill-white/80 drop-shadow" />
                            </div>
                          </div>
                        ) : (
                          <SafeImage
                            src={mediaSrc}
                            alt={story.caption || story.authorName}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        )}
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
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Primary Content Column */}
              <div className="lg:col-span-8 space-y-5">
                {loadingLive ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {[1, 2, 3, 4].map((i) => (
                      <div key={i} className="h-80 rounded-2xl bg-white border border-[#E4E6EB] animate-pulse" />
                    ))}
                  </div>
                ) : communityTab === 'profiles' ? (
                  filteredProfiles.length === 0 ? (
                    <div className="bg-white rounded-2xl border border-[#E4E6EB] p-12 text-center">
                      <p className="text-sm font-bold text-[#050505]">No matching active profiles</p>
                      <p className="text-xs text-[#65676B] mt-1">
                        {profiles.length === 0
                          ? 'New verified member profiles will appear here automatically as members join.'
                          : 'Try clearing your search term.'}
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {filteredProfiles.map((p) => (
                        <article
                          key={p.userId}
                          className="bg-white rounded-2xl border border-[#E4E6EB] overflow-hidden flex flex-col"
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
                          <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                            <div>
                              <p className="text-base font-bold text-[#050505] flex items-center gap-1.5">
                                <span>{p.displayName}, {p.age}</span>
                                {p.verificationStatus === 'approved' && (
                                  <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" />
                                )}
                              </p>
                              <p className="text-xs text-[#65676B] mt-0.5 flex items-center gap-1">
                                <MapPin className="w-3.5 h-3.5 text-[#1877F2]" />
                                {p.city}
                              </p>
                              <p className="text-xs font-medium text-[#050505] mt-1.5">
                                {p.petName} · {p.petBreed}
                              </p>
                              <p className="text-xs text-[#65676B] mt-1 line-clamp-2">
                                {maskPhoneNumbers(p.bio)}
                              </p>
                            </div>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => showChatPrompt(p.displayName)}
                                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold cursor-pointer"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                Chat & Services
                              </button>
                              <button
                                type="button"
                                onClick={() => setPreviewProfile(p)}
                                className="px-3 py-2 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-xs font-semibold text-[#050505] cursor-pointer"
                              >
                                Profile
                              </button>
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  )
                ) : communityTab === 'stories' ? (
                  stories.length === 0 ? (
                    <div className="bg-white rounded-2xl border border-[#E4E6EB] p-12 text-center">
                      <p className="text-sm font-bold text-[#050505]">No active stories right now</p>
                      <p className="text-xs text-[#65676B] mt-1">
                        Stories posted by verified members appear here for 24 hours.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                      {stories.map((story, idx) => {
                        const mediaSrc = getSafeMediaUrl(story.mediaUrl);
                        return (
                          <button
                            key={story.storyId}
                            type="button"
                            onClick={() => setStoryIndex(idx)}
                            className="relative aspect-[3/4] rounded-2xl overflow-hidden border border-[#E4E6EB] bg-[#1C1E21] text-left cursor-pointer"
                          >
                            {story.mediaType === 'video' ? (
                              <video
                                src={mediaSrc}
                                muted
                                playsInline
                                preload="metadata"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <SafeImage
                                src={mediaSrc}
                                alt={story.authorName}
                                className="w-full h-full object-cover"
                              />
                            )}
                            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/25 p-3 flex flex-col justify-end text-white">
                              <p className="text-xs font-bold flex items-center gap-1">
                                {story.authorName}
                                {story.authorVerified && (
                                  <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] fill-white shrink-0" />
                                )}
                              </p>
                              {story.caption && (
                                <p className="text-[11px] text-white/85 line-clamp-2 mt-0.5">
                                  {maskPhoneNumbers(story.caption)}
                                </p>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <>
                    {/* Matching People when searching */}
                    {q && (
                      <div className="bg-white rounded-2xl border border-[#E4E6EB] p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className="text-sm font-bold text-[#050505]">
                            People matching “{searchQuery.trim()}”
                          </h3>
                          <span className="text-xs text-[#65676B] tabular-nums">{filteredProfiles.length}</span>
                        </div>
                        {filteredProfiles.length === 0 ? (
                          <p className="text-xs text-[#65676B]">No member profiles match that name or location.</p>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            {filteredProfiles.slice(0, 6).map((p) => (
                              <button
                                key={p.userId}
                                type="button"
                                onClick={() => setPreviewProfile(p)}
                                className="flex items-center gap-3 p-2.5 rounded-xl border border-[#E4E6EB] hover:bg-[#F0F2F5] text-left cursor-pointer"
                              >
                                <div className="w-10 h-10 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                                  <SafeImage src={p.primaryPhotoUrl} alt={p.displayName} className="w-full h-full object-cover" />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-[#050505] flex items-center gap-1 truncate">
                                    <span className="truncate">{p.displayName}</span>
                                    {p.verificationStatus === 'approved' && (
                                      <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] shrink-0" />
                                    )}
                                    {p.isSupport && (
                                      <span className="text-[10px] font-bold text-[#1877F2]">Support</span>
                                    )}
                                  </p>
                                  <p className="text-[11px] text-[#65676B] truncate">
                                    {p.city.replace(', Kenya', '')} · {p.petName}
                                  </p>
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Feed Filters */}
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                      {(
                        [
                          ['all', 'All Kenya'],
                          ['kisii', 'Kisii'],
                          ['nairobi', 'Nairobi'],
                          ['dogs', 'Dogs'],
                          ['cats', 'Cats'],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setFeedFilter(key)}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer border ${
                            feedFilter === key
                              ? 'bg-[#050505] text-white border-[#050505]'
                              : 'bg-white text-[#65676B] border-[#E4E6EB] hover:text-[#050505]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {filteredPosts.length === 0 ? (
                      <div className="bg-white rounded-2xl border border-[#E4E6EB] p-12 text-center space-y-2">
                        <p className="text-sm font-bold text-[#050505]">
                          {posts.length === 0
                            ? 'No public community posts yet'
                            : 'No posts match your current filter'}
                        </p>
                        <p className="text-xs text-[#65676B] max-w-md mx-auto">
                          {posts.length === 0
                            ? 'Join Gusii Meet free to share the first live photo or video update with the community.'
                            : 'Clear your search or choose All Kenya to see every public post.'}
                        </p>
                        {posts.length === 0 && (
                          <button
                            type="button"
                            onClick={() => openAuthModal('register')}
                            className="mt-2 px-5 py-2 rounded-lg bg-[#1877F2] text-white text-xs font-bold cursor-pointer"
                          >
                            Create free account
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-5">
                        {filteredPosts.map((post) => {
                          const authorProfile = findProfileById(post.authorId);
                          const isVideo = post.mediaType === 'video' && Boolean(post.videoUrl);
                          const videoSrc = getSafeMediaUrl(post.videoUrl);
                          const photoSrc = getSafeMediaUrl(post.photoUrl || post.thumbnailUrl);

                          return (
                            <article
                              key={post.postId}
                              className="bg-white rounded-2xl border border-[#E4E6EB] overflow-hidden"
                            >
                              <div className="px-4 sm:px-5 pt-4 pb-3 flex items-center justify-between gap-3">
                                <button
                                  type="button"
                                  onClick={() => authorProfile && setPreviewProfile(authorProfile)}
                                  className={`flex items-center gap-3 min-w-0 text-left ${
                                    authorProfile ? 'cursor-pointer' : 'cursor-default'
                                  }`}
                                >
                                  <div className="w-10 h-10 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                                    <SafeImage
                                      src={post.authorPhoto}
                                      alt={post.authorName}
                                      className="w-full h-full object-cover"
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-sm font-bold text-[#050505] flex items-center gap-1 truncate">
                                      <span className="truncate">{post.authorName}</span>
                                      {post.authorVerified && (
                                        <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" />
                                      )}
                                    </p>
                                    <p className="text-xs text-[#65676B] truncate">
                                      {[post.petTag, post.location, formatRelativeTime(post.createdAt)]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </p>
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => showChatPrompt(post.authorName)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold shrink-0 cursor-pointer"
                                >
                                  <MessageCircle className="w-3.5 h-3.5" />
                                  Chat
                                </button>
                              </div>

                              {post.caption && (
                                <p className="px-4 sm:px-5 pb-3 text-[15px] text-[#050505] leading-relaxed">
                                  {maskPhoneNumbers(post.caption)}
                                </p>
                              )}

                              {isVideo ? (
                                <div className="w-full bg-black aspect-video max-h-[520px]">
                                  <video
                                    src={videoSrc}
                                    poster={photoSrc || undefined}
                                    controls
                                    playsInline
                                    preload="metadata"
                                    className="w-full h-full object-contain"
                                  />
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setLightboxPost(post)}
                                  className="block w-full bg-[#1C1E21] aspect-[4/3] max-h-[520px] overflow-hidden cursor-zoom-in"
                                  aria-label="View photo full screen"
                                >
                                  <SafeImage
                                    src={photoSrc}
                                    alt={`${post.authorName}: ${post.caption}`}
                                    className="w-full h-full object-cover hover:opacity-95 transition-opacity"
                                  />
                                </button>
                              )}

                              <div className="px-4 sm:px-5 py-2.5 flex items-center justify-between text-xs text-[#65676B] tabular-nums">
                                <span>
                                  {post.likesCount || 0} likes
                                  {typeof post.commentsCount === 'number' && post.commentsCount > 0
                                    ? ` · ${post.commentsCount} comments`
                                    : ''}
                                </span>
                                <span>From KSh {CHAT_UNLOCK_KES} to chat</span>
                              </div>

                              <div className="mx-4 sm:mx-5 py-1.5 border-t border-[#E4E6EB] grid grid-cols-3 gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    openAuthPrompt(
                                      'Sign in to like & comment',
                                      'Create a free Gusii Meet account to react to live posts, comment, and publish your own photos or videos.'
                                    )
                                  }
                                  className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold text-[#65676B] hover:bg-[#F0F2F5] cursor-pointer"
                                >
                                  <ThumbsUp className="w-4 h-4" />
                                  Like
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openAuthPrompt(
                                      `Book ${post.authorName}`,
                                      'Sign in free to propose a public meetup with date, time, and vetted location.'
                                    )
                                  }
                                  className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold text-[#1877F2] hover:bg-[#E7F3FF] cursor-pointer"
                                >
                                  <Calendar className="w-4 h-4" />
                                  Book Me
                                </button>
                                <button
                                  type="button"
                                  onClick={() => showChatPrompt(post.authorName)}
                                  className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold text-[#15803D] hover:bg-[#DCFCE7]/70 cursor-pointer"
                                >
                                  <MessageSquare className="w-4 h-4" />
                                  Chat
                                </button>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Right Sidebar: Live Active Profiles & Quick Services */}
              <aside className="lg:col-span-4 space-y-5 lg:sticky lg:top-24">
                <div className="bg-white rounded-2xl border border-[#E4E6EB] p-5 space-y-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#050505]">Active profiles</h3>
                    <button
                      type="button"
                      onClick={() => setCommunityTab('profiles')}
                      className="text-xs font-semibold text-[#1877F2] hover:underline cursor-pointer"
                    >
                      See all
                    </button>
                  </div>
                  {loadingLive ? (
                    <div className="space-y-3">
                      {[1, 2, 3].map((i) => (
                        <div key={i} className="h-10 rounded-lg bg-[#F0F2F5] animate-pulse" />
                      ))}
                    </div>
                  ) : profiles.length === 0 ? (
                    <p className="text-xs text-[#65676B]">
                      Active member profiles will appear here once published.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {profiles.slice(0, 6).map((p) => (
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
                              <p className="text-xs font-bold text-[#050505] truncate flex items-center gap-1">
                                <span className="truncate">{p.displayName}</span>
                                {p.verificationStatus === 'approved' && (
                                  <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] shrink-0" />
                                )}
                              </p>
                              <p className="text-[11px] text-[#65676B] truncate">
                                {p.city.replace(', Kenya', '')} · {p.petName}
                              </p>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => showChatPrompt(p.displayName)}
                            className="px-2.5 py-1 rounded-lg bg-[#E7F3FF] text-[#1877F2] hover:bg-[#1877F2] hover:text-white text-[11px] font-bold shrink-0 cursor-pointer"
                          >
                            Chat
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-2xl border border-[#E4E6EB] p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <Headphones className="w-4 h-4 text-[#1877F2]" />
                    <h3 className="text-sm font-bold text-[#050505]">Official Support</h3>
                  </div>
                  {supportProfile ? (
                    <button
                      type="button"
                      onClick={() => setPreviewProfile(supportProfile)}
                      className="w-full flex items-center gap-3 p-2.5 rounded-xl bg-[#F0F2F5]/70 hover:bg-[#E7F3FF]/70 text-left cursor-pointer"
                    >
                      <div className="w-10 h-10 rounded-full overflow-hidden border-2 border-[#1877F2] shrink-0">
                        <SafeImage src={supportProfile.primaryPhotoUrl} alt={supportProfile.displayName} className="w-full h-full object-cover" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#050505] flex items-center gap-1 truncate">
                          <span className="truncate">{supportProfile.displayName}</span>
                          <span className="text-[10px] font-bold text-[#1877F2]">Support</span>
                        </p>
                        <p className="text-[11px] text-[#65676B] truncate">{SUPPORT_EMAIL}</p>
                      </div>
                    </button>
                  ) : (
                    <a
                      href={`mailto:${SUPPORT_EMAIL}`}
                      className="block rounded-xl bg-[#F0F2F5]/70 hover:bg-[#E7F3FF]/70 p-3 text-xs"
                    >
                      <p className="font-bold text-[#050505]">Gusii Meet Support Desk</p>
                      <p className="text-[#1877F2] font-medium mt-0.5 truncate">{SUPPORT_EMAIL}</p>
                    </a>
                  )}
                  <p className="text-[11px] text-[#65676B] leading-relaxed">
                    Need help with verification, vouchers, or M-Pesa? Reach Support free anytime.
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-[#E4E6EB] p-5 space-y-3">
                  <p className="text-sm font-bold text-[#050505]">Choose a service when you chat</p>
                  <p className="text-xs text-[#65676B] leading-relaxed">
                    Every Chat button opens a picker with the 24-hour chat pass, published services, and unlock packages. Pay via M-Pesa Till{' '}
                    <span className="font-mono font-semibold text-[#050505]">{MPESA_TILL_NUMBER}</span>{' '}
                    or a voucher code.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigateTo('services')}
                    className="w-full py-2.5 rounded-xl bg-[#050505] hover:bg-[#1C1E21] text-white text-xs font-bold cursor-pointer"
                  >
                    Open full Services page
                  </button>
                </div>
              </aside>
            </div>
          </section>

          {/* Services Preview Section */}
          <section className="bg-white border-y border-[#E4E6EB] py-14 lg:py-20">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 space-y-8">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-[#1877F2]">
                    Services & Packages
                  </p>
                  <h2 className="font-editorial text-2xl sm:text-4xl font-semibold text-[#050505] mt-1">
                    Everything available before you pay.
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => navigateTo('services')}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1877F2] hover:underline whitespace-nowrap cursor-pointer"
                >
                  View all services & pricing
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {/* Direct Chat Card */}
                <div className="rounded-2xl border border-[#15803D]/30 bg-[#DCFCE7]/25 p-6 flex flex-col justify-between gap-5">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[#15803D]">Direct chat</p>
                    <h3 className="text-xl font-bold text-[#050505]">24-Hour Chat Pass</h3>
                    <p className="text-3xl font-extrabold text-[#050505] tabular-nums">
                      KSh {CHAT_UNLOCK_KES.toLocaleString('en-KE')}
                    </p>
                    <p className="text-sm text-[#65676B] leading-relaxed">
                      Message one profile and reveal their private contact number for 24 hours.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateTo('services')}
                    className="w-full py-2.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold cursor-pointer"
                  >
                    See details
                  </button>
                </div>

                {/* Up to 2 live Firestore services */}
                {services.slice(0, 2).map((srv) => {
                  const priceKes = Math.max(0, Math.round((srv.priceCents || 0) / 100));
                  return (
                    <div
                      key={srv.serviceId}
                      className="rounded-2xl border border-[#E4E6EB] bg-white p-6 flex flex-col justify-between gap-5"
                    >
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-[#1877F2]">
                          {CATEGORY_LABELS[srv.category] || 'Service'} · {srv.billingCycle === 'once' ? 'one-time' : srv.billingCycle}
                        </p>
                        <h3 className="text-xl font-bold text-[#050505]">{srv.name}</h3>
                        <p className="text-3xl font-extrabold text-[#050505] tabular-nums">
                          KSh {priceKes.toLocaleString('en-KE')}
                        </p>
                        <p className="text-sm text-[#65676B] leading-relaxed line-clamp-3">
                          {srv.description}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateTo('services')}
                        className="w-full py-2.5 rounded-xl border border-[#E4E6EB] hover:bg-[#F0F2F5] text-xs font-bold text-[#050505] cursor-pointer"
                      >
                        Explore service
                      </button>
                    </div>
                  );
                })}

                {/* Fill remaining slots with packages if fewer than 2 live services */}
                {services.length < 2 &&
                  SHARED_UNLOCK_PACKAGES.slice(0, 2 - services.length).map((pkg) => (
                    <div
                      key={pkg.id}
                      className="rounded-2xl border border-[#E4E6EB] bg-white p-6 flex flex-col justify-between gap-5"
                    >
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-[#1877F2]">Unlock package</p>
                        <h3 className="text-xl font-bold text-[#050505]">{pkg.name}</h3>
                        <p className="text-3xl font-extrabold text-[#050505] tabular-nums">
                          KSh {pkg.price.toLocaleString('en-KE')}
                        </p>
                        <p className="text-sm text-[#65676B] leading-relaxed">{pkg.detail}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateTo('services')}
                        className="w-full py-2.5 rounded-xl border border-[#E4E6EB] hover:bg-[#F0F2F5] text-xs font-bold text-[#050505] cursor-pointer"
                      >
                        View packages
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          </section>

          {/* How It Works (01.–04.) & Safety */}
          <section id="safety" className="max-w-[1280px] mx-auto px-4 sm:px-6 py-14 lg:py-20 space-y-12">
            <div className="space-y-6">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-[#1877F2]">
                  How it works
                </p>
                <h2 className="font-editorial text-2xl sm:text-4xl font-semibold text-[#050505] mt-1">
                  Four straightforward steps.
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 border-t border-[#E4E6EB] pt-8">
                {[
                  ['01.', 'Browse free', 'Explore real community posts, stories, videos, and active profiles without paying a cent.'],
                  ['02.', 'Join as 18+', 'Sign in free with email or Google and set up your verified profile and pet details.'],
                  ['03.', 'Pick your service', 'Click Chat on any profile to choose a 24-hour chat pass, package, or platform service.'],
                  ['04.', 'Pay or redeem', 'Complete checkout via M-Pesa Till STK Push or apply an admin-issued voucher code.'],
                ].map(([num, title, body]) => (
                  <div key={num} className="space-y-2">
                    <p className="font-mono text-sm font-medium text-[#1877F2] tabular-nums">{num}</p>
                    <h3 className="text-base font-bold text-[#050505]">{title}</h3>
                    <p className="text-sm text-[#65676B] leading-relaxed">{body}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-[#E4E6EB] p-6 sm:p-10 grid grid-cols-1 md:grid-cols-3 gap-8">
              <div className="space-y-2">
                <ShieldCheck className="w-6 h-6 text-[#1877F2]" />
                <h3 className="text-base font-bold text-[#050505]">Admin identity review</h3>
                <p className="text-sm text-[#65676B] leading-relaxed">
                  Verified badges are granted after reviewing member identity and pet photos for a safer community.
                </p>
              </div>
              <div className="space-y-2">
                <PhoneOff className="w-6 h-6 text-[#15803D]" />
                <h3 className="text-base font-bold text-[#050505]">Private contact protection</h3>
                <p className="text-sm text-[#65676B] leading-relaxed">
                  Phone numbers are hidden from public feeds and profiles until you unlock direct chat access.
                </p>
              </div>
              <div className="space-y-2">
                <Lock className="w-6 h-6 text-[#050505]" />
                <h3 className="text-base font-bold text-[#050505]">Server-verified payments</h3>
                <p className="text-sm text-[#65676B] leading-relaxed">
                  Every service price, M-Pesa confirmation, and voucher code discount is checked server-side before activation.
                </p>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* Quiet Editorial Footer */}
      <footer className="bg-white border-t border-[#E4E6EB] py-8 mt-auto">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#65676B]">
          <div className="space-y-1">
            <span className="font-editorial font-bold text-[#1877F2] text-lg block">gusii meet</span>
            <p>18+ verified Kenya community · M-Pesa Buy Goods Till {MPESA_TILL_NUMBER} ({MPESA_BUSINESS_NAME})</p>
          </div>
          <div className="flex flex-wrap items-center gap-5 font-medium">
            <button type="button" onClick={() => navigateTo('discover')} className="hover:text-[#050505] cursor-pointer">
              Discover
            </button>
            <button type="button" onClick={() => navigateTo('community')} className="hover:text-[#050505] cursor-pointer">
              Community
            </button>
            <button type="button" onClick={() => navigateTo('services')} className="hover:text-[#050505] cursor-pointer">
              Services
            </button>
            <button type="button" onClick={() => navigateTo('safety')} className="hover:text-[#050505] cursor-pointer">
              Safety
            </button>
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="inline-flex items-center gap-1.5 text-[#15803D] hover:text-[#166534] font-semibold"
            >
              <Headphones className="w-3.5 h-3.5" />
              Support ({SUPPORT_EMAIL})
            </a>
          </div>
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
            aria-label="Close story"
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div
            className="relative w-full max-w-sm aspect-[9/16] max-h-[85vh] rounded-2xl overflow-hidden bg-black"
            onClick={(e) => e.stopPropagation()}
          >
            {activeStory.mediaType === 'video' ? (
              <video
                src={getSafeMediaUrl(activeStory.mediaUrl)}
                controls
                autoPlay
                playsInline
                className="w-full h-full object-cover"
              />
            ) : (
              <SafeImage
                src={getSafeMediaUrl(activeStory.mediaUrl)}
                alt={activeStory.authorName}
                className="w-full h-full object-cover"
              />
            )}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/40 p-4 flex flex-col justify-between text-white">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full overflow-hidden border-2 border-white">
                  <SafeImage src={activeStory.authorPhoto} alt={activeStory.authorName} className="w-full h-full object-cover" />
                </div>
                <div>
                  <p className="text-sm font-bold flex items-center gap-1">
                    {activeStory.authorName}
                    {activeStory.authorVerified && (
                      <BadgeCheck className="w-4 h-4 text-[#1877F2] fill-white" />
                    )}
                  </p>
                  <p className="text-[11px] text-white/80">{activeStory.petTag || 'Live story'}</p>
                </div>
              </div>
              <div className="space-y-3 pointer-events-auto">
                {activeStory.caption && (
                  <p className="text-sm font-medium">{maskPhoneNumbers(activeStory.caption)}</p>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const name = activeStory.authorName;
                      setStoryIndex(null);
                      showChatPrompt(name);
                    }}
                    className="flex-1 py-2.5 rounded-lg bg-[#15803D] text-white text-xs font-bold cursor-pointer"
                  >
                    Chat & Services
                  </button>
                  {stories.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setStoryIndex((storyIndex + 1) % stories.length)}
                      className="px-4 py-2.5 rounded-lg bg-white/20 text-white text-xs font-bold cursor-pointer"
                    >
                      Next
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Public Photo Lightbox */}
      {lightboxPost && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-4"
          onClick={() => setLightboxPost(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxPost(null)}
            aria-label="Close photo"
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div
            className="max-w-3xl w-full flex flex-col items-center gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            <SafeImage
              src={getSafeMediaUrl(lightboxPost.photoUrl)}
              alt={lightboxPost.caption}
              className="max-h-[70vh] rounded-xl object-contain"
              objectPosition="object-center"
            />
            <div className="bg-white rounded-xl p-4 w-full max-w-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#050505] flex items-center gap-1">
                  {lightboxPost.authorName}
                  {lightboxPost.authorVerified && (
                    <BadgeCheck className="w-4 h-4 text-[#1877F2]" />
                  )}
                </p>
                <p className="text-xs text-[#65676B] line-clamp-2">
                  {maskPhoneNumbers(lightboxPost.caption)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const name = lightboxPost.authorName;
                  setLightboxPost(null);
                  showChatPrompt(name);
                }}
                className="px-4 py-2 rounded-lg bg-[#15803D] text-white text-xs font-bold shrink-0 cursor-pointer"
              >
                Chat & Services
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Public Profile Details Modal (phone strictly hidden) */}
      {previewProfile && (() => {
        const memberPhotos = posts.filter(
          (item) => item.authorId === previewProfile.userId && item.mediaType !== 'video'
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
                  aria-label="Close profile preview"
                  className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <div>
                  <h3 className="text-xl font-bold text-[#050505] flex items-center gap-1.5">
                    {previewProfile.displayName}, {previewProfile.age}
                    {previewProfile.verificationStatus === 'approved' && (
                      <BadgeCheck className="w-5 h-5 text-[#1877F2]" />
                    )}
                  </h3>
                  <p className="text-xs text-[#65676B] flex items-center gap-1 mt-0.5">
                    <MapPin className="w-3.5 h-3.5 text-[#1877F2]" />
                    {previewProfile.city}
                    {previewProfile.neighborhood ? ` · ${previewProfile.neighborhood}` : ''}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-[#FEF3C7]/70 border border-[#F59E0B]/25 text-xs">
                  <span className="flex items-center gap-2 font-semibold text-[#92400E]">
                    <PhoneOff className="w-4 h-4 shrink-0" />
                    Phone hidden until unlocked (from KSh {CHAT_UNLOCK_KES})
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
                  {previewProfile.petPersonality?.length > 0 && (
                    <p className="text-[11px] text-[#050505]">
                      {previewProfile.petPersonality.join(' · ')}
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
                      Member posts ({memberPhotos.length})
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {memberPhotos.slice(0, 6).map((mp) => (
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
                    showChatPrompt(name);
                  }}
                  className="w-full py-2.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-bold cursor-pointer"
                >
                  Choose service & chat with {previewProfile.displayName}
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
            aria-label="Close zoom"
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

      {/* Email / Password / Reset / Google Auth Modal */}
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
                {authMode === 'login' ? (
                  <div className="grid grid-cols-2 gap-1 p-1 bg-[#F0F2F5] rounded-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMethod('phone');
                        setAuthEmail('');
                        setAuthConfirmIdentifier('');
                        setAuthLocalError('');
                        onClearAuthError?.();
                      }}
                      className={`py-2 rounded-lg text-xs font-bold cursor-pointer ${
                        authMethod === 'phone' ? 'bg-white text-[#050505] shadow-xs' : 'text-[#65676B]'
                      }`}
                    >
                      Phone number
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMethod('email');
                        setAuthEmail('');
                        setAuthConfirmIdentifier('');
                        setAuthLocalError('');
                        onClearAuthError?.();
                      }}
                      className={`py-2 rounded-lg text-xs font-bold cursor-pointer ${
                        authMethod === 'email' ? 'bg-white text-[#050505] shadow-xs' : 'text-[#65676B]'
                      }`}
                    >
                      Email address
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl bg-[#E7F3FF] px-3.5 py-2.5 text-xs text-[#050505] leading-relaxed">
                    New accounts verify with a free <strong>6-digit email code</strong>. You can add an optional Kenyan <strong className="font-mono">+254</strong> phone number on the next step.
                  </div>
                )}

                {(authLocalError || authError) && (
                  <div role="alert" className="text-xs text-[#D92D20] bg-[#FEE4E2] border border-[#FECDCA] rounded-xl px-3.5 py-2.5">
                    {authLocalError || authError}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setAuthLocalError('');
                    const first = authEmail.trim();
                    const second = authConfirmIdentifier.trim();
                    if (!first) {
                      setAuthLocalError(
                        authMethod === 'phone' ? 'Please enter your phone number.' : 'Please enter your email address.'
                      );
                      return;
                    }
                    if (authMode === 'register') {
                      if (first.toLowerCase() !== second.toLowerCase()) {
                        setAuthLocalError(
                          authMethod === 'phone'
                            ? 'Both phone number entries must match.'
                            : 'Both email address entries must match.'
                        );
                        return;
                      }
                    }
                    void onEmailAuth(first, authPassword, authMode);
                  }}
                  className="space-y-3"
                >
                  <label className="block text-sm font-medium text-[#050505]">
                    {authMethod === 'phone' ? 'Phone number' : 'Email address'}
                    <input
                      type={authMethod === 'phone' ? 'text' : 'email'}
                      required
                      autoComplete={authMethod === 'phone' ? 'tel' : 'email'}
                      value={authEmail}
                      onChange={(e) => {
                        setAuthEmail(e.target.value);
                        setAuthLocalError('');
                      }}
                      className="mt-1.5 w-full border border-[#CED0D4] bg-[#F7F8FA] focus:bg-white focus:border-[#1877F2] rounded-xl p-3 text-sm focus:outline-none"
                      placeholder={authMethod === 'phone' ? 'e.g. 0712345678' : 'you@example.com'}
                    />
                  </label>

                  {authMode === 'register' && (
                    <label className="block text-sm font-medium text-[#050505]">
                      {authMethod === 'phone' ? 'Repeat phone number' : 'Repeat email address'}
                      <input
                        type={authMethod === 'phone' ? 'text' : 'email'}
                        required
                        autoComplete="off"
                        value={authConfirmIdentifier}
                        onChange={(e) => {
                          setAuthConfirmIdentifier(e.target.value);
                          setAuthLocalError('');
                        }}
                        className="mt-1.5 w-full border border-[#CED0D4] bg-[#F7F8FA] focus:bg-white focus:border-[#1877F2] rounded-xl p-3 text-sm focus:outline-none"
                        placeholder={authMethod === 'phone' ? 'Type the same phone number again' : 'Type the same email again'}
                      />
                    </label>
                  )}

                  <div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="auth-password-input" className="text-sm font-medium text-[#050505]">
                        Password
                      </label>
                      {authMode === 'login' && authMethod === 'email' && (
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
                        ? authMethod === 'phone'
                          ? 'Log in with phone'
                          : 'Log in with email'
                        : 'Create account'}
                  </button>
                </form>
                <button
                  type="button"
                  onClick={() => {
                    const nextMode = authMode === 'login' ? 'register' : 'login';
                    setAuthMode(nextMode);
                    if (nextMode === 'register') {
                      setAuthMethod('email');
                      if (!authEmail.includes('@')) setAuthEmail('');
                    }
                    setAuthConfirmIdentifier('');
                    setAuthLocalError('');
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
                  {authMode === 'register'
                    ? 'We send a 6-digit code to your email to verify your account (no SMS needed). Gusii Meet is strictly 18+.'
                    : 'Existing phone & email accounts stay supported. Gusii Meet is strictly for adults aged 18 and over.'}
                </p>
              </>
            )}
          </div>
        </div>
      )}

      {/* Sign-In Prompt Modal */}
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
                aria-label="Close prompt"
                className="p-1.5 rounded-full hover:bg-[#F0F2F5] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-[#E7F3FF] p-3 text-[11px] text-[#050505] flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-[#1877F2] shrink-0 mt-0.5" />
              <span>
                Free to join & browse all live posts. Choose any service, unlock package, or KSh {CHAT_UNLOCK_KES} 24-hour chat pass whenever you tap Chat.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSignInPrompt((s) => ({ ...s, open: false }));
                openAuthModal('register');
              }}
              disabled={signingIn}
              className="w-full h-11 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
            >
              {signingIn ? 'Connecting...' : 'Log in / Create free account'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
