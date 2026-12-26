import React, { useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  type User,
} from "firebase/auth";
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  Home,
  Flame,
  MessageCircle,
  CreditCard,
  Shield,
  UserCheck,
  BadgeCheck,
  PlaySquare,
  Search,
  MapPin,
} from 'lucide-react';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testConnection,
} from './firebase';
import { AppView, Match, Profile } from './types';
import { buildMatchId, identifierToAuthEmail, isPhoneAliasEmail, isPhoneIdentifier } from './constants';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingView } from './components/LandingView';
import { EmailOtpGate } from './components/EmailOtpGate';
import { OnboardingView } from './components/OnboardingView';
import { SwipeDeckView } from './components/SwipeDeckView';
import { PhotoFeedView } from './components/PhotoFeedView';
import { VideosFeedView } from './components/VideosFeedView';
import { MatchesChatView } from './components/MatchesChatView';
import { ServicesView } from './components/ServicesView';
import { PersonalProfileView } from './components/PersonalProfileView';
import { AdminPanelView } from './components/AdminPanelView';
import { SafeImage } from './components/SafeImage';
import { NotificationsMenu } from './components/NotificationsMenu';
import { NearbyRequestView } from './components/NearbyRequestView';

export function AppContent() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');
  const [activeView, setActiveView] = useState<AppView>('photos');
  const [profileInitialTab, setProfileInitialTab] = useState<'posts' | 'verify'>('posts');
  const [viewingUserId, setViewingUserId] = useState<string | null>(null);
  const [prevView, setPrevView] = useState<AppView>('photos');
  const [focusMatchId, setFocusMatchId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    testConnection();
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setOtpVerified(Boolean(nextUser?.emailVerified));
      if (!nextUser) {
        setProfile(null);
        setIsAdmin(false);
        setAuthReady(true);
        return;
      }

      setProfileLoading(true);
      try {
        const emailMatch =
          nextUser.emailVerified && nextUser.email === BOOTSTRAPPED_ADMIN_EMAIL;
        let adminFlag = emailMatch;

        if (!adminFlag) {
          const adminDoc = await getDoc(doc(db, 'admins', nextUser.uid));
          adminFlag = adminDoc.exists();
        }
        setIsAdmin(adminFlag);

        const profileSnap = await getDoc(doc(db, 'profiles', nextUser.uid));
        if (profileSnap.exists()) {
          setProfile(profileSnap.data() as Profile);
        } else {
          setProfile(null);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `profiles/${nextUser.uid}`);
      } finally {
        setProfileLoading(false);
        setAuthReady(true);
      }
    });
    return unsub;
  }, []);

  // Online presence heartbeat: updates profiles/{uid}.lastActiveAt while tab is visible
  useEffect(() => {
    if (!user || !profile) return;
    const uid = user.uid;
    let cancelled = false;

    const pingPresence = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        await updateDoc(doc(db, 'profiles', uid), {
          lastActiveAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Non-fatal: do not interrupt user session on transient presence ping errors
      }
    };

    void pingPresence();
    const intervalId = window.setInterval(() => {
      void pingPresence();
    }, 120_000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void pingPresence();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [user?.uid, Boolean(profile)]);

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError('Google sign-in was cancelled. You can also register with email and password.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Popup blocked by browser. Please allow popups or use email registration.');
      } else {
        const msg = err instanceof Error ? err.message : 'Sign-in cancelled or failed.';
        setAuthError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleEmailAuth = async (identifier: string, password: string, mode: 'register' | 'login') => {
    setSigningIn(true);
    setAuthError('');
    const usingPhone = isPhoneIdentifier(identifier);
    const resolvedEmail = identifierToAuthEmail(identifier);
    try {
      if (mode === 'register') {
        await createUserWithEmailAndPassword(auth, resolvedEmail, password);
      } else {
        await signInWithEmailAndPassword(auth, resolvedEmail, password);
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const messages: Record<string, string> = {
        'auth/email-already-in-use': usingPhone
          ? 'This phone number already has an account. Please log in.'
          : 'This email already has an account. Please log in.',
        'auth/invalid-email': usingPhone
          ? 'Please enter a valid phone number (letters or digits).'
          : 'Please enter a valid email address.',
        'auth/weak-password': 'Use a password with at least 6 characters.',
        'auth/invalid-credential': usingPhone
          ? 'Incorrect phone number or password.'
          : 'Incorrect email or password.',
        'auth/user-not-found': 'No account found. Please create an account.',
        'auth/wrong-password': usingPhone
          ? 'Incorrect phone number or password.'
          : 'Incorrect email or password.',
        'auth/too-many-requests': 'Too many attempts. Please try again later.',
        'auth/operation-not-allowed': 'Email/password sign-in is not enabled in Firebase yet.',
      };
      setAuthError(messages[code] || (err instanceof Error ? err.message : 'Sign-in failed.'));
    } finally {
      setSigningIn(false);
    }
  };

  const handlePasswordReset = async (email: string): Promise<string | null> => {
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      return 'Please enter the email address linked to your account.';
    }
    setSigningIn(true);
    setAuthError('');
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      return null;
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const messages: Record<string, string> = {
        'auth/invalid-email': 'Please enter a valid email address.',
        'auth/user-not-found': 'No account found with that email address.',
        'auth/too-many-requests': 'Too many reset requests. Please wait a few minutes and try again.',
        'auth/missing-email': 'Please enter your email address first.',
      };
      return messages[code] || (err instanceof Error ? err.message : 'Could not send reset email right now.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setOtpVerified(false);
    setActiveView('photos');
    setFocusMatchId(null);
  };

  const handleOpenMatchChat = (match: Match) => {
    setFocusMatchId(match.matchId);
    setActiveView('matches');
  };

  const handleOpenMemberProfile = (userId: string) => {
    if (window.location.pathname === '/admin') {
      window.history.replaceState(null, '', '/');
    }
    if (userId === profile?.userId) {
      setViewingUserId(null);
      setActiveView('profile');
      return;
    }
    if (activeView !== 'member_profile') {
      setPrevView(activeView);
    }
    setViewingUserId(userId);
    setActiveView('member_profile');
  };

  const handleAdminChatMember = async (target: Profile) => {
    if (!profile || !isAdmin || target.userId === profile.userId) return;
    if (window.location.pathname === '/admin') {
      window.history.replaceState(null, '', '/');
    }
    const matchId = buildMatchId(profile.userId, target.userId);
    try {
      const existing = await getDoc(doc(db, 'matches', matchId));
      if (!existing.exists()) {
        const isA = profile.userId < target.userId;
        const userA = isA ? profile : target;
        const userB = isA ? target : profile;
        await setDoc(doc(db, 'matches', matchId), {
          matchId,
          userAId: userA.userId,
          userBId: userB.userId,
          userAName: userA.displayName.slice(0, 60),
          userBName: userB.displayName.slice(0, 60),
          userAPhoto: userA.primaryPhotoUrl.slice(0, 1000),
          userBPhoto: userB.primaryPhotoUrl.slice(0, 1000),
          userAPet: `${userA.petName} · ${userA.petBreed}`.slice(0, 80),
          userBPet: `${userB.petName} · ${userB.petBreed}`.slice(0, 80),
          lastMessage: `Admin opened chat with ${target.displayName}`,
          lastMessageAt: serverTimestamp(),
          status: 'active',
          createdAt: serverTimestamp(),
        });
      }
      setFocusMatchId(matchId);
      setActiveView('matches');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `matches/${matchId}`);
    }
  };

  if (!authReady || profileLoading) {
    return (
      <div className="min-h-screen bg-[#F0F2F5] flex items-center justify-center">
        <div className="text-center">
          <p className="text-3xl font-bold text-[#1877F2] mb-1">gusii meet</p>
          <p className="text-xs text-[#65676B]">Loading your page...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LandingView
        onSignIn={handleSignIn}
        onEmailAuth={handleEmailAuth}
        onPasswordReset={handlePasswordReset}
        onClearAuthError={() => setAuthError('')}
        signingIn={signingIn}
        authError={authError}
      />
    );
  }

  if (window.location.pathname === '/admin') {
    if (!isAdmin) {
      return (
        <div className="min-h-screen bg-[#F0F2F5] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white rounded-xl p-8 text-center">
            <h2 className="text-2xl font-bold mb-3">Admin access required</h2>
            <p className="text-sm text-[#65676B] mb-5">
              You must sign in with an authorized administrator account.
            </p>
            <a href="/" className="text-[#1877F2] font-semibold">
              Return to Gusii Meet
            </a>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-[#F0F2F5]">
        <AdminPanelView
          adminUid={user.uid}
          onOpenMemberProfile={handleOpenMemberProfile}
          onChatMember={handleAdminChatMember}
        />
      </div>
    );
  }
  if (!profile) {
    const needsEmailOtp =
      Boolean(user.email) &&
      !isPhoneAliasEmail(user.email) &&
      !user.emailVerified &&
      !otpVerified;

    if (needsEmailOtp) {
      return (
        <EmailOtpGate
          user={user}
          onVerified={() => setOtpVerified(true)}
          onSignOut={handleSignOut}
        />
      );
    }

    return (
      <OnboardingView
        user={user}
        onComplete={(newProfile) => setProfile(newProfile)}
        onSignOut={handleSignOut}
      />
    );
  }

  if (profile.accountStatus === 'suspended' && !isAdmin) {
    return (
      <div className="min-h-screen bg-[#F0F2F5] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#E4E6EB] rounded-xl p-8 text-center">
          <h2 className="text-2xl font-bold text-[#050505] mb-2">Account suspended</h2>
          <p className="text-sm text-[#65676B] mb-6">
            Your account is currently suspended pending administrator safety review.
          </p>
          <button
            onClick={handleSignOut}
            className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#E4E6EB] hover:bg-[#D8DADF] cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  const navItems: { id: AppView; label: string; icon: React.ElementType }[] = isAdmin
    ? [
        { id: 'photos', label: 'Feed', icon: Home },
        { id: 'nearby', label: 'Nearby', icon: MapPin },
        { id: 'discover', label: 'Swipe', icon: Flame },
        { id: 'matches', label: 'Chats', icon: MessageCircle },
        { id: 'services', label: 'Services', icon: CreditCard },
        { id: 'admin', label: 'Admin', icon: Shield },
      ]
    : [
        { id: 'photos', label: 'Feed', icon: Home },
        { id: 'nearby', label: 'Nearby', icon: MapPin },
        { id: 'videos', label: 'Videos', icon: PlaySquare },
        { id: 'discover', label: 'Swipe', icon: Flame },
        { id: 'matches', label: 'Chats', icon: MessageCircle },
        { id: 'services', label: 'Services', icon: CreditCard },
        { id: 'profile', label: 'Profile', icon: UserCheck },
      ];

  const mobileNavItems = isAdmin
    ? [
        { id: 'photos' as AppView, label: 'Feed', icon: Home },
        { id: 'nearby' as AppView, label: 'Nearby', icon: MapPin },
        { id: 'discover' as AppView, label: 'Swipe', icon: Flame },
        { id: 'matches' as AppView, label: 'Chats', icon: MessageCircle },
        { id: 'admin' as AppView, label: 'Admin', icon: Shield },
      ]
    : [
        { id: 'photos' as AppView, label: 'Feed', icon: Home },
        { id: 'nearby' as AppView, label: 'Nearby', icon: MapPin },
        { id: 'discover' as AppView, label: 'Swipe', icon: Flame },
        { id: 'matches' as AppView, label: 'Chats', icon: MessageCircle },
        { id: 'profile' as AppView, label: 'Profile', icon: UserCheck },
      ];

  return (
    <div className="min-h-screen bg-[#F0F2F5] text-[#050505] pb-16 md:pb-8">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E4E6EB] shadow-[0_1px_0_rgba(15,23,42,0.06),0_4px_16px_rgba(15,23,42,0.04)]">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-4">
          {/* Zone 1: Brand Wordmark + Search */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setActiveView('photos')}
              className="text-2xl font-bold tracking-tight text-[#1877F2] whitespace-nowrap shrink-0 cursor-pointer"
            >
              gusii meet
            </button>
            <div className="hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#F0F2F5] w-48 xl:w-60">
              <Search className="w-4 h-4 text-[#65676B] shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (activeView !== 'photos') setActiveView('photos');
                }}
                placeholder="Search people, Kisii, breeds..."
                className="w-full bg-transparent text-xs text-[#050505] placeholder-[#65676B] focus:outline-none"
              />
            </div>
          </div>

          {/* Zone 2: Classic Facebook Center Tabs */}
          <nav className="hidden md:flex items-center h-full gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    if (item.id === 'profile') setProfileInitialTab('posts');
                    setActiveView(item.id);
                  }}
                  className={`relative px-4 xl:px-5 flex items-center gap-2 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'h-full text-[#1877F2]'
                      : 'text-[#65676B] hover:bg-[#F0F2F5] rounded-lg my-1 h-[48px]'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span>{item.label}</span>
                  {active && (
                    <span className="absolute bottom-0 inset-x-0 h-[3px] bg-[#1877F2] rounded-t-full" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Services (mobile), Notifications Bell + Profile / Verify CTA */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveView('services')}
              aria-label="Open Services"
              className={`md:hidden p-2 min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                activeView === 'services'
                  ? 'bg-[#E7F3FF] text-[#1877F2]'
                  : 'bg-[#F0F2F5] text-[#050505] hover:bg-[#E4E6EB]'
              }`}
            >
              <CreditCard className="w-4 h-4" />
            </button>
            <NotificationsMenu
              currentUserProfile={profile}
              onNavigate={(view) => setActiveView(view)}
            />
            <button
              onClick={() => {
                setProfileInitialTab(profile.verificationStatus === 'approved' ? 'posts' : 'verify');
                setActiveView('profile');
              }}
              className={`inline-flex items-center gap-2 pl-1.5 pr-3.5 py-1 min-h-[40px] rounded-full text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                profile.verificationStatus === 'approved'
                  ? 'bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505]'
                  : 'bg-[#E7F3FF] hover:bg-[#DBEAFE] text-[#1877F2]'
              }`}
            >
              <div className="relative w-7 h-7 shrink-0">
                <div className="w-7 h-7 rounded-full overflow-hidden border border-[#CED0D4]">
                  <SafeImage
                    src={profile.primaryPhotoUrl}
                    alt={profile.displayName}
                    className="w-full h-full object-cover"
                  />
                </div>
                <span
                  className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#22C55E] ring-2 ring-white"
                  title="Online now"
                  aria-label="Online now"
                />
              </div>
              <span className="hidden sm:inline">
                {profile.verificationStatus === 'approved' ? 'Verified' : 'Verify ID'}
              </span>
              {profile.verificationStatus === 'approved' && (
                <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2]" />
              )}
            </button>
          </div>
        </div>
      </header>

      <main>
        {activeView === 'photos' && (
          <PhotoFeedView
            currentUserProfile={profile}
            isAdmin={isAdmin}
            searchQuery={searchQuery}
            onNavigate={(view) => setActiveView(view)}
            onViewProfile={handleOpenMemberProfile}
          />
        )}
        {activeView === 'nearby' && (
          <NearbyRequestView
            currentUserProfile={profile}
            isAdmin={isAdmin}
            onViewProfile={handleOpenMemberProfile}
            onOpenChat={() => setActiveView('matches')}
          />
        )}
        {activeView === 'videos' && (
          <VideosFeedView
            currentUserProfile={profile}
            isAdmin={isAdmin}
            onViewProfile={handleOpenMemberProfile}
          />
        )}
        {activeView === 'discover' && (
          <SwipeDeckView
            currentUserProfile={profile}
            isAdmin={isAdmin}
            onGoToVerify={() => {
              setProfileInitialTab('verify');
              setActiveView('profile');
            }}
            onOpenMatchChat={handleOpenMatchChat}
            onViewProfile={handleOpenMemberProfile}
          />
        )}
        {activeView === 'matches' && (
          <MatchesChatView
            currentUserProfile={profile}
            isAdmin={isAdmin}
            initialMatchId={focusMatchId}
          />
        )}
        {activeView === 'services' && (
          <ServicesView currentUserProfile={profile} />
        )}
        {activeView === 'profile' && (
          <PersonalProfileView
            currentUserProfile={profile}
            targetUserId={profile.userId}
            isAdmin={isAdmin}
            initialTab={profileInitialTab}
            onProfileUpdated={(updated) => setProfile(updated)}
            onOpenMemberProfile={handleOpenMemberProfile}
            onOpenMatchChat={handleOpenMatchChat}
            onSignOut={handleSignOut}
          />
        )}
        {activeView === 'member_profile' && viewingUserId && (
          <PersonalProfileView
            currentUserProfile={profile}
            targetUserId={viewingUserId}
            isAdmin={isAdmin}
            onProfileUpdated={(updated) => setProfile(updated)}
            onOpenMemberProfile={handleOpenMemberProfile}
            onOpenMatchChat={handleOpenMatchChat}
            onBack={() => setActiveView(prevView)}
            onSignOut={handleSignOut}
          />
        )}
        {activeView === 'admin' && isAdmin && (
          <AdminPanelView
            adminUid={user.uid}
            onOpenMemberProfile={handleOpenMemberProfile}
            onChatMember={handleAdminChatMember}
          />
        )}
      </main>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-[#E4E6EB]"
        aria-label="Primary mobile navigation"
      >
        <div className="grid grid-cols-5 items-center h-14">
          {mobileNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveView(item.id)}
                className={`flex flex-col items-center justify-center h-full min-h-[44px] text-[10px] font-semibold cursor-pointer ${
                  active ? 'text-[#1877F2]' : 'text-[#65676B]'
                }`}
              >
                <Icon className="w-5 h-5 mb-0.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}






