import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BadgeCheck,
  Check,
  Clock,
  Copy,
  CreditCard,
  Database,
  Eye,
  EyeOff,
  Headphones,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  MapPin,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Ticket,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  BillingCycle,
  ChatUnlock,
  MembershipTier,
  Payment,
  PhotoPost,
  Profile,
  SafetyReport,
  ServiceCategory,
  ServiceOffering,
  ServiceRequest,
  Story,
  Verification,
  Voucher,
  VoucherDiscountType,
  VoucherScope,
} from '../types';
import {
  formatMoney,
  formatRemainingTime,
  generateShortCode,
  isUnlockActive,
  MPESA_BUSINESS_NAME,
  MPESA_TILL_NUMBER,
  SEED_SAMPLE_POSTS,
  SEED_SAMPLE_PROFILES,
  SEED_SAMPLE_STORIES,
  SEED_SERVICES,
} from '../constants';
import { formatTimeAgo } from '../lib/geo';
import { SafeImage } from './SafeImage';
import { getPresenceInfo } from '../lib/presence';

interface AdminPanelViewProps {
  adminUid: string;
  onOpenMemberProfile?: (userId: string) => void;
  onChatMember?: (profile: Profile) => void;
}

type AdminTab =
  | 'overview'
  | 'members'
  | 'verifications'
  | 'nearby'
  | 'content'
  | 'payments'
  | 'passes'
  | 'safety'
  | 'services'
  | 'vouchers'
  | 'settings';

interface HealthStatus {
  environment?: string;
  shortCode?: string;
  tillNumber?: string;
  configured?: boolean;
  readiness?: {
    hasFirebaseAdmin?: boolean;
    hasConsumerKey?: boolean;
    hasConsumerSecret?: boolean;
    hasPasskey?: boolean;
    hasCallbackUrl?: boolean;
  };
}

interface AdminRecord {
  uid: string;
  note?: string;
  createdAt?: Timestamp;
}

const PRODUCTION_SHORT_CODE = '6229510';

const DARAJA_PRODUCTION_ENDPOINTS = [
  { label: 'OAuth2 Token', url: 'https://api.safaricom.co.ke/oauth/v1/generate' },
  { label: 'STK Push (Lipa na M-Pesa)', url: 'https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest' },
  { label: 'STK Push Query', url: 'https://api.safaricom.co.ke/mpesa/stkpushquery/v1/query' },
  { label: 'Transaction Status', url: 'https://api.safaricom.co.ke/mpesa/transactionstatus/v1/query' },
  { label: 'Account Balance', url: 'https://api.safaricom.co.ke/mpesa/accountbalance/v1/query' },
  { label: 'Reversal', url: 'https://api.safaricom.co.ke/mpesa/reversal/v1/request' },
  { label: 'C2B v2 Register URL', url: 'https://api.safaricom.co.ke/mpesa/c2b/v2/registerurl' },
  { label: 'Dynamic QR Code', url: 'https://api.safaricom.co.ke/mpesa/qrcode/v1/generate' },
];

export const AdminPanelView: React.FC<AdminPanelViewProps> = ({
  adminUid,
  onOpenMemberProfile,
  onChatMember,
}) => {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [search, setSearch] = useState('');
  const [memberFilter, setMemberFilter] = useState<'all' | 'active' | 'suspended' | 'verified' | 'women' | 'men'>('all');
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'pending' | 'completed' | 'failed' | 'cancelled' | 'refunded' | 'disputed'>('all');

  const [verifications, setVerifications] = useState<Verification[]>([]);
  const [chatUnlocks, setChatUnlocks] = useState<ChatUnlock[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [reports, setReports] = useState<SafetyReport[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [services, setServices] = useState<ServiceOffering[]>([]);
  const [posts, setPosts] = useState<PhotoPost[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [serviceRequests, setServiceRequests] = useState<ServiceRequest[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [admins, setAdmins] = useState<AdminRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState('');
  const [toastTone, setToastTone] = useState<'info' | 'success' | 'error'>('info');
  const [seeding, setSeeding] = useState(false);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [testingOauth, setTestingOauth] = useState(false);
  const [testStkPhone, setTestStkPhone] = useState('');
  const [sendingTestStk, setSendingTestStk] = useState(false);
  const [testStkResult, setTestStkResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [queryingPaymentId, setQueryingPaymentId] = useState<string | null>(null);

  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminNote, setNewAdminNote] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // New / Edit service form
  const [showServiceForm, setShowServiceForm] = useState(false);
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [srvName, setSrvName] = useState('');
  const [srvCategory, setSrvCategory] = useState<ServiceCategory>('membership');
  const [srvPriceKes, setSrvPriceKes] = useState('500');
  const [srvCycle, setSrvCycle] = useState<BillingCycle>('monthly');
  const [srvDesc, setSrvDesc] = useState('');
  const [srvFeatures, setSrvFeatures] = useState('');

  // Edit payment description / label
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);
  const [editPayServiceName, setEditPayServiceName] = useState('');
  const [editPayNotes, setEditPayNotes] = useState('');
  const [savingPayEdit, setSavingPayEdit] = useState(false);

  // New voucher form
  const [showVoucherForm, setShowVoucherForm] = useState(false);
  const [vchCode, setVchCode] = useState(() => generateShortCode('GUSII', 6));
  const [vchType, setVchType] = useState<VoucherDiscountType>('free_unlock');
  const [vchValue, setVchValue] = useState('100');
  const [vchMaxUses, setVchMaxUses] = useState('10');
  const [vchScope, setVchScope] = useState<VoucherScope>('all');
  const [vchExpiresDate, setVchExpiresDate] = useState(() => {
    const d = new Date(Date.now() + 30 * 86400000);
    return d.toISOString().slice(0, 10);
  });
  const [vchDescription, setVchDescription] = useState('');
  const [savingVoucher, setSavingVoucher] = useState(false);
  const [copiedCode, setCopiedCode] = useState('');

  const notify = (msg: string, tone: 'info' | 'success' | 'error' = 'success') => {
    setToast(msg);
    setToastTone(tone);
  };

  const profilesMap = useMemo(() => {
    const map: Record<string, Profile> = {};
    profiles.forEach((p) => {
      map[p.userId] = p;
    });
    return map;
  }, [profiles]);

  const loadAll = async (isManual = false) => {
    if (isManual) setRefreshing(true);
    else setLoading(true);
    try {
      const [
        vSnap,
        pSnap,
        rSnap,
        paySnap,
        srvSnap,
        uSnap,
        postSnap,
        storySnap,
        reqSnap,
        vchSnap,
        admSnap,
      ] = await Promise.all([
        getDocs(query(collection(db, 'verifications'), limit(100))),
        getDocs(query(collection(db, 'profiles'), limit(150))),
        getDocs(query(collection(db, 'reports'), limit(80))),
        getDocs(query(collection(db, 'payments'), limit(120))),
        getDocs(query(collection(db, 'services'), limit(60))),
        getDocs(query(collection(db, 'chatUnlocks'), limit(120))),
        getDocs(query(collection(db, 'posts'), limit(100))),
        getDocs(query(collection(db, 'stories'), limit(80))),
        getDocs(query(collection(db, 'serviceRequests'), limit(80))),
        getDocs(query(collection(db, 'vouchers'), limit(100))),
        getDocs(query(collection(db, 'admins'), limit(50))),
      ]);

      setVerifications(vSnap.docs.map((d) => d.data() as Verification));
      setProfiles(pSnap.docs.map((d) => d.data() as Profile));
      setReports(rSnap.docs.map((d) => d.data() as SafetyReport));

      const payList = paySnap.docs.map((d) => d.data() as Payment);
      payList.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setPayments(payList);

      setServices(srvSnap.docs.map((d) => d.data() as ServiceOffering));

      const unlockList = uSnap.docs.map((d) => d.data() as ChatUnlock);
      unlockList.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setChatUnlocks(unlockList);

      const postList = postSnap.docs.map((d) => d.data() as PhotoPost);
      postList.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setPosts(postList);

      const storyList = storySnap.docs.map((d) => d.data() as Story);
      storyList.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setStories(storyList);

      const reqList = reqSnap.docs.map((d) => d.data() as ServiceRequest);
      reqList.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setServiceRequests(reqList);

      const vchList = vchSnap.docs.map((d) => d.data() as Voucher);
      vchList.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setVouchers(vchList);

      setAdmins(
        admSnap.docs.map((d) => ({
          uid: d.id,
          ...(d.data() as { note?: string; createdAt?: Timestamp }),
        }))
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'admin_dashboard');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const checkBackendHealth = async () => {
    setCheckingHealth(true);
    try {
      const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
      const res = await fetch(`${baseUrl}/api/health`);
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('application/json')) {
        setHealth(null);
        return;
      }
      setHealth((await res.json()) as HealthStatus);
    } catch {
      setHealth(null);
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleTestOauth = async () => {
    const user = auth.currentUser;
    if (!user) {
      notify('Please sign in again before testing Daraja auth.', 'error');
      return;
    }
    setTestingOauth(true);
    try {
      const token = await user.getIdToken();
      const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
      const res = await fetch(`${baseUrl}/api/payments/test-oauth`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json') ? await res.json() : null;
      if (!res.ok) {
        notify(data?.error || 'Could not authenticate with Safaricom Daraja.', 'error');
      } else {
        notify(data?.message || 'Safaricom Daraja OAuth succeeded.', 'success');
      }
      await checkBackendHealth();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Daraja connection test failed.', 'error');
    } finally {
      setTestingOauth(false);
    }
  };

  const handleSendTestStk = async (e: React.FormEvent) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user) {
      notify('Please sign in again before sending a test STK Push.', 'error');
      return;
    }
    setSendingTestStk(true);
    setTestStkResult(null);
    try {
      const token = await user.getIdToken();
      const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
      const res = await fetch(`${baseUrl}/api/payments/test-stk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ phone: testStkPhone }),
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json') ? await res.json() : null;
      if (!res.ok) {
        const msg = data?.error || 'Test STK Push failed.';
        setTestStkResult({ ok: false, text: msg });
        notify(msg, 'error');
      } else {
        const msg = `${data.message}${data.checkoutRequestId ? ` (ID: ${data.checkoutRequestId})` : ''}`;
        setTestStkResult({ ok: true, text: msg });
        notify(data.message, 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Test STK Push request failed.';
      setTestStkResult({ ok: false, text: msg });
      notify(msg, 'error');
    } finally {
      setSendingTestStk(false);
    }
  };

  useEffect(() => {
    loadAll();
    checkBackendHealth();
  }, []);

  const handleSeedStarterData = async () => {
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
      for (const srv of SEED_SERVICES) {
        batch.set(doc(db, 'services', srv.serviceId), {
          ...srv,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const post of SEED_SAMPLE_POSTS) {
        batch.set(doc(db, 'posts', post.postId), {
          ...post,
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
      notify('Seeded 5 profiles, 5 feed posts, 5 stories, and 4 default services.');
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to seed starter data.', 'error');
    } finally {
      setSeeding(false);
    }
  };

  // --- Member controls ---
  const handleToggleAccountStatus = async (p: Profile) => {
    const next = p.accountStatus === 'active' ? 'suspended' : 'active';
    try {
      await updateDoc(doc(db, 'profiles', p.userId), {
        accountStatus: next,
        updatedAt: serverTimestamp(),
      });
      notify(`${p.displayName} account is now ${next}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update account status.', 'error');
    }
  };

  const handleToggleBadge = async (p: Profile) => {
    const next = p.verificationStatus === 'approved' ? 'unverified' : 'approved';
    try {
      await updateDoc(doc(db, 'profiles', p.userId), {
        verificationStatus: next,
        updatedAt: serverTimestamp(),
      });
      notify(`${p.displayName} verification badge ${next === 'approved' ? 'granted' : 'removed'}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update badge.', 'error');
    }
  };

  const handleChangeTier = async (p: Profile, tier: MembershipTier) => {
    try {
      await updateDoc(doc(db, 'profiles', p.userId), {
        membershipTier: tier,
        updatedAt: serverTimestamp(),
      });
      notify(`${p.displayName} plan updated to ${tier}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update plan.', 'error');
    }
  };

  const handleDeleteProfile = async (userId: string) => {
    try {
      await deleteDoc(doc(db, 'profiles', userId));
      setConfirmDeleteId(null);
      notify('Profile deleted permanently.');
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete profile.', 'error');
    }
  };

  // --- Verification controls ---
  const handleVerificationDecision = async (v: Verification, status: 'approved' | 'rejected') => {
    const adminNote = (reviewNotes[v.userId] || '').trim().slice(0, 300);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'verifications', v.userId), {
        status,
        adminNote:
          adminNote ||
          (status === 'approved'
            ? 'Verified by admin.'
            : 'Please re-submit clearer documentation.'),
        reviewedBy: adminUid,
      });
      if (profilesMap[v.userId]) {
        batch.update(doc(db, 'profiles', v.userId), {
          verificationStatus: status,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      notify(`${v.displayName} marked as ${status}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update verification.', 'error');
    }
  };

  // --- Nearby request controls ---
  const handleUpdateRequestStatus = async (req: ServiceRequest, status: 'cancelled' | 'expired') => {
    try {
      await updateDoc(doc(db, 'serviceRequests', req.requestId), {
        status,
        updatedAt: serverTimestamp(),
      });
      notify(`Request "${req.serviceLabel}" marked ${status}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update request.', 'error');
    }
  };

  const handleDeleteRequest = async (requestId: string) => {
    try {
      await deleteDoc(doc(db, 'serviceRequests', requestId));
      notify('Nearby request deleted.');
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete request.', 'error');
    }
  };

  // --- Content moderation (Posts & Stories) ---
  const handleTogglePostVisibility = async (post: PhotoPost) => {
    const next = post.visibility === 'public' ? 'hidden' : 'public';
    try {
      await updateDoc(doc(db, 'posts', post.postId), {
        visibility: next,
        updatedAt: serverTimestamp(),
      });
      notify(`Post by ${post.authorName} is now ${next}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update post visibility.', 'error');
    }
  };

  const handleDeletePost = async (postId: string) => {
    try {
      await deleteDoc(doc(db, 'posts', postId));
      notify('Post deleted.');
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete post.', 'error');
    }
  };

  const handleToggleStoryVisibility = async (story: Story) => {
    const next = story.visibility === 'public' ? 'hidden' : 'public';
    try {
      await updateDoc(doc(db, 'stories', story.storyId), { visibility: next });
      notify(`Story by ${story.authorName} is now ${next}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update story visibility.', 'error');
    }
  };

  const handleDeleteStory = async (storyId: string) => {
    try {
      await deleteDoc(doc(db, 'stories', storyId));
      notify('Story deleted.');
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete story.', 'error');
    }
  };

  // --- Safety reports ---
  const handleReportStatus = async (
    r: SafetyReport,
    status: 'investigating' | 'resolved' | 'dismissed',
    suspendTarget = false
  ) => {
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'reports', r.reportId), {
        status,
        adminResolution: suspendTarget
          ? 'Account suspended by admin safety review.'
          : `Marked ${status} by admin.`,
        updatedAt: serverTimestamp(),
      });
      if (suspendTarget && profilesMap[r.reportedUserId]) {
        batch.update(doc(db, 'profiles', r.reportedUserId), {
          accountStatus: 'suspended',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      notify(
        suspendTarget
          ? `${r.reportedUserName} suspended and report resolved.`
          : `Report marked as ${status}.`
      );
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update report.', 'error');
    }
  };

  // --- Payments & STK Query ---
  const handlePaymentAction = async (
    pay: Payment,
    status: 'completed' | 'refunded' | 'disputed'
  ) => {
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'payments', pay.paymentId), {
        status,
        notes: `Updated to ${status} by admin.`,
        updatedAt: serverTimestamp(),
      });
      if (status === 'completed' && profilesMap[pay.userId]) {
        const lower = pay.serviceName.toLowerCase();
        if (lower.includes('plus')) {
          batch.update(doc(db, 'profiles', pay.userId), {
            membershipTier: 'plus',
            updatedAt: serverTimestamp(),
          });
        } else if (lower.includes('priority') || lower.includes('vvip')) {
          batch.update(doc(db, 'profiles', pay.userId), {
            membershipTier: 'priority',
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
      notify(`Payment ${pay.mpesaReceipt || pay.referenceCode} updated to ${status}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update payment.', 'error');
    }
  };

  const handleQueryStk = async (pay: Payment) => {
    const user = auth.currentUser;
    if (!user) return;
    setQueryingPaymentId(pay.paymentId);
    try {
      const token = await user.getIdToken();
      const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
      const res = await fetch(`${baseUrl}/api/payments/query`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ paymentId: pay.paymentId }),
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json') ? await res.json() : null;
      if (!res.ok) {
        throw new Error(data?.error || 'STK Query backend is not reachable.');
      }
      notify(
        `Safaricom STK Status: ${data?.result?.ResultDesc || data?.result?.ResponseDescription || 'Checked.'}`,
        'info'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'STK Query failed.', 'error');
    } finally {
      setQueryingPaymentId(null);
    }
  };

  const handleSavePaymentEdit = async (pay: Payment) => {
    const nextServiceName = editPayServiceName.trim().slice(0, 80);
    if (!nextServiceName) {
      notify('Payment service name cannot be empty.', 'error');
      return;
    }
    setSavingPayEdit(true);
    try {
      await updateDoc(doc(db, 'payments', pay.paymentId), {
        serviceName: nextServiceName,
        notes: editPayNotes.trim().slice(0, 300),
        updatedAt: serverTimestamp(),
      });
      setEditingPaymentId(null);
      notify(`Updated description for ${pay.mpesaReceipt || pay.referenceCode}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update payment description.', 'error');
    } finally {
      setSavingPayEdit(false);
    }
  };

  const handleToggleSupport = async (p: Profile) => {
    try {
      const nextVal = !p.isSupport;
      await updateDoc(doc(db, 'profiles', p.userId), {
        isSupport: nextVal,
        updatedAt: serverTimestamp(),
      });
      notify(`${p.displayName} ${nextVal ? 'labeled as Support.' : 'removed from Support label.'}`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update Support label.', 'error');
    }
  };

  // --- Chat unlocks ---
  const handleToggleChatUnlock = async (u: ChatUnlock, status: 'active' | 'revoked') => {
    try {
      await updateDoc(doc(db, 'chatUnlocks', u.unlockId), {
        status,
        adminNote: status === 'revoked' ? 'Revoked by admin M-Pesa audit.' : 'Restored by admin.',
      });
      notify(`Chat pass ${u.mpesaReceipt} marked ${status}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update chat pass.', 'error');
    }
  };

  // --- Services ---
  const startEditService = (srv: ServiceOffering) => {
    setEditingServiceId(srv.serviceId);
    setSrvName(srv.name);
    setSrvCategory(srv.category);
    setSrvPriceKes(String(Math.round((srv.priceCents || 0) / 100)));
    setSrvCycle(srv.billingCycle);
    setSrvDesc(srv.description);
    setSrvFeatures((srv.features || []).join(', '));
    setShowServiceForm(true);
  };

  const resetServiceForm = () => {
    setEditingServiceId(null);
    setSrvName('');
    setSrvCategory('membership');
    setSrvPriceKes('500');
    setSrvCycle('monthly');
    setSrvDesc('');
    setSrvFeatures('');
    setShowServiceForm(false);
  };

  const handleCreateService = async (e: React.FormEvent) => {
    e.preventDefault();
    const priceCents = Math.round(Number.parseFloat(srvPriceKes || '0') * 100);
    if (!Number.isFinite(priceCents) || priceCents < 0 || priceCents > 5000000) {
      notify('Enter a valid price between KSh 0 and KSh 50,000.', 'error');
      return;
    }
    const features = srvFeatures
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);
    try {
      if (editingServiceId) {
        await updateDoc(doc(db, 'services', editingServiceId), {
          name: srvName.trim().slice(0, 80),
          category: srvCategory,
          priceCents,
          billingCycle: srvCycle,
          description: srvDesc.trim().slice(0, 400),
          features,
          updatedAt: serverTimestamp(),
        });
        notify('Service updated.');
      } else {
        const serviceId = `srv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await setDoc(doc(db, 'services', serviceId), {
          serviceId,
          name: srvName.trim().slice(0, 80),
          category: srvCategory,
          priceCents,
          billingCycle: srvCycle,
          description: srvDesc.trim().slice(0, 400),
          features,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        notify('Service created and published.');
      }
      resetServiceForm();
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save service.', 'error');
    }
  };

  const handleToggleService = async (srv: ServiceOffering) => {
    try {
      await updateDoc(doc(db, 'services', srv.serviceId), {
        active: !srv.active,
        updatedAt: serverTimestamp(),
      });
      notify(`${srv.name} ${!srv.active ? 'activated' : 'paused'}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not toggle service.', 'error');
    }
  };

  const handleDeleteService = async (serviceId: string) => {
    try {
      await deleteDoc(doc(db, 'services', serviceId));
      notify('Service deleted.');
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete service.', 'error');
    }
  };

  // --- Vouchers ---
  const handleCreateVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = vchCode.trim().toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9_-]{4,32}$/.test(cleanCode)) {
      notify('Voucher code must be 4–32 uppercase letters, numbers, hyphens, or underscores.', 'error');
      return;
    }
    const maxUses = Math.floor(Number(vchMaxUses));
    if (!Number.isFinite(maxUses) || maxUses < 1 || maxUses > 10000) {
      notify('Max uses must be between 1 and 10,000.', 'error');
      return;
    }
    const rawVal = Math.floor(Number(vchValue));
    const discountValue = vchType === 'free_unlock' ? 100 : rawVal;
    if (vchType === 'percent' && (!Number.isFinite(discountValue) || discountValue < 1 || discountValue > 100)) {
      notify('Percentage discount must be between 1 and 100%.', 'error');
      return;
    }
    if (vchType === 'fixed_kes' && (!Number.isFinite(discountValue) || discountValue < 1 || discountValue > 5000)) {
      notify('Fixed discount must be between KSh 1 and KSh 5,000.', 'error');
      return;
    }
    const expiryDate = new Date(`${vchExpiresDate}T23:59:59`);
    if (Number.isNaN(expiryDate.getTime()) || expiryDate.getTime() <= Date.now()) {
      notify('Choose a future expiry date for the voucher.', 'error');
      return;
    }

    setSavingVoucher(true);
    try {
      const cleanDesc = vchDescription.trim().slice(0, 160);
      await setDoc(doc(db, 'vouchers', cleanCode), {
        voucherId: cleanCode,
        code: cleanCode,
        discountType: vchType,
        discountValue,
        maxUses,
        usedCount: 0,
        appliesTo: vchScope,
        ...(cleanDesc ? { description: cleanDesc } : {}),
        active: true,
        expiresAt: Timestamp.fromDate(expiryDate),
        createdBy: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setVchCode(generateShortCode('GUSII', 6));
      setVchDescription('');
      setShowVoucherForm(false);
      notify(`Voucher ${cleanCode} created and ready to share.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create voucher.', 'error');
    } finally {
      setSavingVoucher(false);
    }
  };

  const handleToggleVoucher = async (v: Voucher) => {
    try {
      await updateDoc(doc(db, 'vouchers', v.voucherId), {
        active: !v.active,
        updatedAt: serverTimestamp(),
      });
      notify(`Voucher ${v.code} ${!v.active ? 'activated' : 'paused'}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update voucher.', 'error');
    }
  };

  const handleDeleteVoucher = async (voucherId: string) => {
    try {
      await deleteDoc(doc(db, 'vouchers', voucherId));
      notify(`Voucher ${voucherId} deleted.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete voucher.', 'error');
    }
  };

  const handleCopyVoucherCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode(''), 2000);
    } catch {
      notify(`Copy code manually: ${code}`, 'info');
    }
  };

  // --- Admin access ---
  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = newAdminUid.trim();
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(uid)) {
      notify('Enter a valid Firebase user UID.', 'error');
      return;
    }
    try {
      await setDoc(doc(db, 'admins', uid), {
        uid,
        note: newAdminNote.trim().slice(0, 120) || 'Added by admin',
        createdAt: serverTimestamp(),
      });
      setNewAdminUid('');
      setNewAdminNote('');
      notify(`Admin access granted to ${uid}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not add admin.', 'error');
    }
  };

  const handleRemoveAdmin = async (uid: string) => {
    if (uid === adminUid) {
      notify('You cannot remove your own active admin access.', 'error');
      return;
    }
    try {
      await deleteDoc(doc(db, 'admins', uid));
      notify(`Admin access removed for ${uid}.`);
      await loadAll(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not remove admin.', 'error');
    }
  };

  // --- Computed KPIs & Filtered Lists ---
  const q = search.trim().toLowerCase();
  const pendingVerifications = verifications.filter((v) => v.status === 'pending').length;
  const openReports = reports.filter((r) => r.status === 'open' || r.status === 'investigating').length;
  const completedRevenueCents = payments
    .filter((p) => p.status === 'completed')
    .reduce((acc, p) => acc + p.amountCents, 0);
  const pendingPaymentsCount = payments.filter((p) => p.status === 'pending').length;
  const activePassesCount = chatUnlocks.filter((u) => isUnlockActive(u)).length;
  const openRequestsCount = serviceRequests.filter((r) => r.status === 'open').length;
  const verifiedMembersCount = profiles.filter((p) => p.verificationStatus === 'approved').length;

  const filteredProfiles = profiles.filter((p) => {
    if (memberFilter === 'active' && p.accountStatus !== 'active') return false;
    if (memberFilter === 'suspended' && p.accountStatus !== 'suspended') return false;
    if (memberFilter === 'verified' && p.verificationStatus !== 'approved') return false;
    if (memberFilter === 'women' && p.gender !== 'woman') return false;
    if (memberFilter === 'men' && p.gender !== 'man') return false;
    if (!q) return true;
    return (
      p.displayName.toLowerCase().includes(q) ||
      p.city.toLowerCase().includes(q) ||
      p.userId.toLowerCase().includes(q)
    );
  });

  const filteredPayments = payments.filter((p) => {
    if (paymentFilter !== 'all' && p.status !== paymentFilter) return false;
    if (!q) return true;
    return (
      (p.mpesaReceipt || '').toLowerCase().includes(q) ||
      (p.mpesaPhone || '').toLowerCase().includes(q) ||
      p.referenceCode.toLowerCase().includes(q) ||
      p.serviceName.toLowerCase().includes(q) ||
      (p.userDisplayName || '').toLowerCase().includes(q)
    );
  });

  const sidebarItems: { id: AdminTab; label: string; icon: React.ElementType; badge?: number }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'members', label: 'Members', icon: Users, badge: profiles.length },
    { id: 'verifications', label: 'Verifications', icon: ShieldCheck, badge: pendingVerifications || undefined },
    { id: 'nearby', label: 'Nearby Requests', icon: MapPin, badge: openRequestsCount || undefined },
    { id: 'content', label: 'Posts & Stories', icon: ImageIcon, badge: posts.length + stories.length },
    { id: 'payments', label: 'M-Pesa Ledger', icon: CreditCard, badge: pendingPaymentsCount || undefined },
    { id: 'passes', label: '24h Chat Passes', icon: Clock, badge: activePassesCount || undefined },
    { id: 'safety', label: 'Safety Reports', icon: ShieldAlert, badge: openReports || undefined },
    { id: 'services', label: 'Services & Prices', icon: Layers },
    { id: 'vouchers', label: 'Vouchers', icon: Ticket, badge: vouchers.length || undefined },
    { id: 'settings', label: 'Admins & M-Pesa', icon: Settings },
  ];

  return (
    <div className="max-w-[1440px] mx-auto px-3 sm:px-6 py-5 sm:py-7">
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Modern Sidebar Command Navigation */}
        <aside className="w-full lg:w-64 lg:sticky lg:top-20 bg-white border border-[#E4E6EB] rounded-2xl p-3 shadow-xs shrink-0 space-y-3">
          <div className="px-3 pt-2 pb-3 border-b border-[#E4E6EB]">
            <div className="flex items-center gap-2 text-[#1877F2]">
              <Shield className="w-5 h-5" />
              <span className="font-display text-lg font-bold text-[#050505]">Admin Center</span>
            </div>
            <p className="text-[11px] text-[#65676B] mt-0.5">
              Full control · Till {MPESA_TILL_NUMBER}
            </p>
          </div>

          <nav className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0">
            {sidebarItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#1877F2] text-white shadow-xs'
                      : 'text-[#050505] hover:bg-[#F0F2F5]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                        active ? 'bg-white/25 text-white' : 'bg-[#F0F2F5] text-[#65676B]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="hidden lg:block pt-2 border-t border-[#E4E6EB] space-y-2 px-1">
            <button
              type="button"
              onClick={handleSeedStarterData}
              disabled={seeding}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-[#1877F2]/30 text-[#1877F2] bg-[#E7F3FF]/60 hover:bg-[#E7F3FF] cursor-pointer disabled:opacity-60"
            >
              <Database className="w-3.5 h-3.5" />
              {seeding ? 'Seeding...' : 'Seed sample data'}
            </button>
          </div>
        </aside>

        {/* Main Content Canvas */}
        <div className="flex-1 min-w-0 w-full space-y-5">
          {/* Top Command Header */}
          <div className="bg-white border border-[#E4E6EB] rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl font-bold text-[#050505] capitalize">
                {sidebarItems.find((s) => s.id === tab)?.label}
              </h1>
              <p className="text-xs text-[#65676B] mt-0.5">
                {MPESA_BUSINESS_NAME} · Short Code {PRODUCTION_SHORT_CODE} · Buy Goods Till {MPESA_TILL_NUMBER}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-56">
                <Search className="w-3.5 h-3.5 text-[#65676B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search members, receipts..."
                  className="w-full pl-8 pr-3 py-2 text-xs bg-[#F0F2F5] border border-[#E4E6EB] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
                />
              </div>
              <button
                type="button"
                onClick={() => { loadAll(true); checkBackendHealth(); }}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505] cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          {toast && (
            <div
              role="status"
              className={`text-xs font-semibold px-4 py-3 rounded-xl flex items-center justify-between border ${
                toastTone === 'error'
                  ? 'bg-[#FEE4E2] text-[#D92D20] border-[#FECDCA]'
                  : toastTone === 'info'
                    ? 'bg-[#E7F3FF] text-[#1877F2] border-[#1877F2]/25'
                    : 'bg-[#DCFCE7] text-[#15803D] border-[#15803D]/25'
              }`}
            >
              <span>{toast}</span>
              <button type="button" onClick={() => setToast('')} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-28 rounded-2xl bg-white border border-[#E4E6EB] animate-pulse" />
              ))}
            </div>
          ) : tab === 'overview' ? (
            <div className="space-y-5">
              {/* KPI Grid */}
              <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-white border border-[#E4E6EB] rounded-2xl p-5 shadow-xs">
                  <p className="text-xs font-medium text-[#65676B]">Total members</p>
                  <p className="font-display text-3xl font-bold text-[#050505] mt-1 tabular-nums">{profiles.length}</p>
                  <p className="text-[11px] text-[#15803D] font-semibold mt-1">{verifiedMembersCount} verified</p>
                </div>
                <div className="bg-white border border-[#E4E6EB] rounded-2xl p-5 shadow-xs">
                  <p className="text-xs font-medium text-[#65676B]">Confirmed revenue</p>
                  <p className="font-display text-3xl font-bold text-[#15803D] mt-1 tabular-nums">{formatMoney(completedRevenueCents)}</p>
                  <p className="text-[11px] text-[#65676B] mt-1">{pendingPaymentsCount} pending STK</p>
                </div>
                <div className="bg-white border border-[#E4E6EB] rounded-2xl p-5 shadow-xs">
                  <p className="text-xs font-medium text-[#65676B]">Active 24h passes</p>
                  <p className="font-display text-3xl font-bold text-[#1877F2] mt-1 tabular-nums">{activePassesCount}</p>
                  <p className="text-[11px] text-[#65676B] mt-1">{chatUnlocks.length} total recorded</p>
                </div>
                <div className="bg-white border border-[#E4E6EB] rounded-2xl p-5 shadow-xs">
                  <p className="text-xs font-medium text-[#65676B]">Attention queue</p>
                  <p className="font-display text-3xl font-bold text-[#E41E3F] mt-1 tabular-nums">{pendingVerifications + openReports}</p>
                  <p className="text-[11px] text-[#65676B] mt-1">{pendingVerifications} verifications · {openReports} reports</p>
                </div>
              </div>

              {/* Secondary KPI Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <button
                  type="button"
                  onClick={() => setTab('nearby')}
                  className="bg-white border border-[#E4E6EB] hover:border-[#1877F2]/50 rounded-2xl p-4 text-left flex items-center justify-between cursor-pointer"
                >
                  <div>
                    <p className="text-xs text-[#65676B] font-medium">Open nearby requests</p>
                    <p className="text-xl font-bold text-[#050505] tabular-nums">{openRequestsCount}</p>
                  </div>
                  <MapPin className="w-6 h-6 text-[#1877F2]" />
                </button>
                <button
                  type="button"
                  onClick={() => setTab('content')}
                  className="bg-white border border-[#E4E6EB] hover:border-[#1877F2]/50 rounded-2xl p-4 text-left flex items-center justify-between cursor-pointer"
                >
                  <div>
                    <p className="text-xs text-[#65676B] font-medium">Posts & Stories</p>
                    <p className="text-xl font-bold text-[#050505] tabular-nums">{posts.length} / {stories.length}</p>
                  </div>
                  <ImageIcon className="w-6 h-6 text-[#15803D]" />
                </button>
                <button
                  type="button"
                  onClick={() => setTab('settings')}
                  className="bg-white border border-[#E4E6EB] hover:border-[#1877F2]/50 rounded-2xl p-4 text-left flex items-center justify-between cursor-pointer"
                >
                  <div>
                    <p className="text-xs text-[#65676B] font-medium">M-Pesa STK backend</p>
                    <p className={`text-sm font-bold ${health?.configured ? 'text-[#15803D]' : 'text-[#B45309]'}`}>
                      {health?.configured ? 'Live & Configured' : 'Needs Env Vars'}
                    </p>
                  </div>
                  <Activity className={`w-6 h-6 ${health?.configured ? 'text-[#15803D]' : 'text-[#B45309]'}`} />
                </button>
              </div>

              {/* Recent Payments + Recent Requests */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                <div className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden shadow-xs">
                  <div className="px-5 py-4 border-b border-[#E4E6EB] flex items-center justify-between">
                    <h2 className="text-sm font-bold text-[#050505]">Recent M-Pesa transactions</h2>
                    <button type="button" onClick={() => setTab('payments')} className="text-xs font-semibold text-[#1877F2] cursor-pointer">View all</button>
                  </div>
                  {payments.length === 0 ? (
                    <p className="p-6 text-xs text-[#65676B] text-center">No transactions yet.</p>
                  ) : (
                    <div className="divide-y divide-[#E4E6EB]">
                      {payments.slice(0, 5).map((p) => (
                        <div key={p.paymentId} className="px-5 py-3 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <p className="font-bold text-[#050505] truncate">{p.serviceName}</p>
                            <p className="text-[#65676B] font-mono truncate">{p.mpesaReceipt || p.referenceCode} · {p.mpesaPhone || '—'}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-bold text-[#050505] tabular-nums">{formatMoney(p.amountCents)}</p>
                            <p className={`capitalize font-semibold ${p.status === 'completed' ? 'text-[#15803D]' : p.status === 'pending' ? 'text-[#B45309]' : 'text-[#E41E3F]'}`}>{p.status}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden shadow-xs">
                  <div className="px-5 py-4 border-b border-[#E4E6EB] flex items-center justify-between">
                    <h2 className="text-sm font-bold text-[#050505]">Live nearby requests</h2>
                    <button type="button" onClick={() => setTab('nearby')} className="text-xs font-semibold text-[#1877F2] cursor-pointer">Manage</button>
                  </div>
                  {serviceRequests.length === 0 ? (
                    <p className="p-6 text-xs text-[#65676B] text-center">No nearby requests yet.</p>
                  ) : (
                    <div className="divide-y divide-[#E4E6EB]">
                      {serviceRequests.slice(0, 5).map((r) => (
                        <div key={r.requestId} className="px-5 py-3 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <p className="font-bold text-[#050505] truncate">{r.requesterName} · {r.serviceLabel}</p>
                            <p className="text-[#65676B] truncate">{r.locationName} · {r.radiusKm} km · {formatTimeAgo(r.createdAt)}</p>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize shrink-0 ${r.status === 'open' ? 'bg-[#DCFCE7] text-[#15803D]' : r.status === 'selected' ? 'bg-[#E7F3FF] text-[#1877F2]' : 'bg-[#F0F2F5] text-[#65676B]'}`}>
                            {r.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : tab === 'members' ? (
            <div className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden shadow-xs">
              <div className="p-4 border-b border-[#E4E6EB] flex flex-wrap items-center gap-1.5">
                {(['all', 'active', 'suspended', 'verified', 'women', 'men'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setMemberFilter(f)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                      memberFilter === f ? 'bg-[#E7F3FF] text-[#1877F2]' : 'bg-[#F0F2F5] text-[#65676B]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[#E4E6EB] text-left text-xs font-semibold text-[#65676B] bg-[#F0F2F5]/60">
                      <th className="px-5 py-3">Member</th>
                      <th className="px-5 py-3">City & Gender</th>
                      <th className="px-5 py-3">Plan Tier</th>
                      <th className="px-5 py-3">Badge</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E6EB]">
                    {filteredProfiles.map((p) => {
                      const presence = getPresenceInfo(p.lastActiveAt);
                      return (
                      <tr key={p.userId} className="hover:bg-[#F0F2F5]/40">
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-2.5">
                            <div className="relative w-9 h-9 shrink-0">
                              <div className="w-9 h-9 rounded-full overflow-hidden border border-[#E4E6EB]">
                                <SafeImage src={p.primaryPhotoUrl} alt={p.displayName} className="w-full h-full object-cover" />
                              </div>
                              {presence.online && (
                                <span
                                  className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#22C55E] ring-2 ring-white"
                                  title="Online now"
                                />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-[#050505] text-xs truncate flex items-center gap-1.5">
                                <span>{p.displayName}, {p.age}</span>
                                {p.isSupport && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#1877F2]">
                                    <Headphones className="w-3 h-3" /> Support
                                  </span>
                                )}
                              </p>
                              <p className="text-[10px] font-mono text-[#65676B] truncate">
                                {presence.label ? `${presence.label} · ` : ''}{p.userId.slice(0, 12)}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3 text-xs text-[#65676B] capitalize">{p.city} · {p.gender}</td>
                        <td className="px-5 py-3">
                          <select
                            value={p.membershipTier}
                            onChange={(e) => handleChangeTier(p, e.target.value as MembershipTier)}
                            className="px-2 py-1 text-xs bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg capitalize font-semibold"
                          >
                            <option value="free">Free</option>
                            <option value="plus">Plus</option>
                            <option value="priority">Priority / VVIP</option>
                          </select>
                        </td>
                        <td className="px-5 py-3">
                          <button
                            type="button"
                            onClick={() => handleToggleBadge(p)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer ${
                              p.verificationStatus === 'approved'
                                ? 'bg-[#E7F3FF] text-[#1877F2]'
                                : 'bg-[#F0F2F5] text-[#65676B]'
                            }`}
                          >
                            <BadgeCheck className="w-3.5 h-3.5" />
                            {p.verificationStatus === 'approved' ? 'Verified' : 'Verify'}
                          </button>
                        </td>
                        <td className="px-5 py-3 text-xs font-bold capitalize">
                          <span className={p.accountStatus === 'active' ? 'text-[#15803D]' : 'text-[#E41E3F]'}>
                            {p.accountStatus}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {onOpenMemberProfile && (
                              <button
                                type="button"
                                onClick={() => onOpenMemberProfile(p.userId)}
                                className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505] cursor-pointer"
                              >
                                Profile
                              </button>
                            )}
                            {onChatMember && p.userId !== adminUid && (
                              <button
                                type="button"
                                onClick={() => onChatMember(p)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-lg bg-[#15803D] hover:bg-[#166534] text-white cursor-pointer"
                              >
                                <MessageCircle className="w-3 h-3" />
                                Chat
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleToggleSupport(p)}
                              className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer ${
                                p.isSupport
                                  ? 'border-[#1877F2] bg-[#E7F3FF] text-[#1877F2]'
                                  : 'border-[#E4E6EB] text-[#65676B] hover:bg-[#F0F2F5]'
                              }`}
                            >
                              {p.isSupport ? 'Support ✓' : 'Support'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleAccountStatus(p)}
                              className="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-[#E4E6EB] hover:bg-[#F0F2F5] cursor-pointer"
                            >
                              {p.accountStatus === 'active' ? 'Suspend' : 'Restore'}
                            </button>
                            {confirmDeleteId === p.userId ? (
                              <button
                                type="button"
                                onClick={() => handleDeleteProfile(p.userId)}
                                className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-[#E41E3F] text-white cursor-pointer"
                              >
                                Confirm
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(p.userId)}
                                className="p-1.5 text-[#E41E3F] hover:bg-[#FEE4E2] rounded-lg cursor-pointer"
                                aria-label="Delete member"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : tab === 'verifications' ? (
            <div className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden shadow-xs">
              {verifications.length === 0 ? (
                <div className="p-10 text-center text-sm text-[#65676B]">No verification submissions yet.</div>
              ) : (
                <div className="divide-y divide-[#E4E6EB]">
                  {verifications.map((v) => (
                    <div key={v.userId} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="flex items-start gap-4">
                        {v.selfiePhotoUrl && (
                          <a href={v.selfiePhotoUrl} target="_blank" rel="noreferrer" className="w-16 h-16 rounded-xl overflow-hidden border border-[#E4E6EB] shrink-0 block">
                            <SafeImage src={v.selfiePhotoUrl} alt={v.displayName} className="w-full h-full object-cover" />
                          </a>
                        )}
                        <div className="space-y-1">
                          <p className="text-sm font-bold text-[#050505]">
                            {v.displayName} <span className="text-xs font-normal text-[#65676B] capitalize">· {v.gender}</span>{' '}
                            <span className={`text-xs capitalize font-bold ${v.status === 'approved' ? 'text-[#15803D]' : v.status === 'rejected' ? 'text-[#E41E3F]' : 'text-[#B45309]'}`}>
                              · {v.status}
                            </span>
                          </p>
                          <p className="text-xs text-[#65676B] font-mono">
                            ID: {v.idType.replace(/_/g, ' ')} ending {v.idLast4} · Pose code: {v.poseCode}
                          </p>
                          {(v.detectedFullName || v.detectedDob || typeof v.detectedAge === 'number') && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs bg-[#F7F8FA] border border-[#E4E6EB] rounded-lg px-2.5 py-1.5">
                              {v.detectedFullName && (
                                <span className="text-[#050505]">
                                  ID Name: <strong>{v.detectedFullName}</strong>
                                  {v.idNameMatches === true && (
                                    <span className="ml-1 text-[#15803D] font-semibold">(matches)</span>
                                  )}
                                  {v.idNameMatches === false && (
                                    <span className="ml-1 text-[#B45309] font-semibold">(mismatch)</span>
                                  )}
                                </span>
                              )}
                              {(v.detectedDob || typeof v.detectedAge === 'number') && (
                                <span className="text-[#050505] tabular-nums">
                                  DOB: <strong>{v.detectedDob || '—'}</strong>
                                  {typeof v.detectedAge === 'number' && ` (${v.detectedAge} yrs)`}
                                  {v.idAgeVerified === true && (
                                    <span className="ml-1 text-[#15803D] font-semibold">· 18+</span>
                                  )}
                                  {v.idAgeVerified === false && (
                                    <span className="ml-1 text-[#D92D20] font-semibold">· Under 18</span>
                                  )}
                                </span>
                              )}
                              {v.idScanConfidence && (
                                <span className="text-[11px] text-[#65676B] capitalize">
                                  Confidence: {v.idScanConfidence}
                                </span>
                              )}
                            </div>
                          )}
                          {v.notes && <p className="text-xs text-[#65676B]">Note: “{v.notes}”</p>}
                        </div>
                      </div>
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                        <input
                          type="text"
                          value={reviewNotes[v.userId] || ''}
                          onChange={(e) => setReviewNotes((prev) => ({ ...prev, [v.userId]: e.target.value }))}
                          placeholder="Reviewer note..."
                          maxLength={300}
                          className="px-3 py-1.5 text-xs bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg w-full sm:w-44"
                        />
                        <button
                          onClick={() => handleVerificationDecision(v, 'approved')}
                          className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-bold rounded-lg bg-[#15803D] text-white hover:bg-[#166534] cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" /> Approve
                        </button>
                        <button
                          onClick={() => handleVerificationDecision(v, 'rejected')}
                          className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-bold rounded-lg border border-[#E41E3F] text-[#E41E3F] hover:bg-[#FEE4E2] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" /> Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : tab === 'nearby' ? (
            <div className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden shadow-xs">
              {serviceRequests.length === 0 ? (
                <div className="p-10 text-center text-sm text-[#65676B]">No nearby requests broadcast yet.</div>
              ) : (
                <div className="divide-y divide-[#E4E6EB]">
                  {serviceRequests.map((req) => (
                    <div key={req.requestId} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="flex items-start gap-3">
                        <div className="w-11 h-11 rounded-full overflow-hidden border border-[#E4E6EB] shrink-0">
                          <SafeImage src={req.requesterPhoto} alt={req.requesterName} className="w-full h-full object-cover" />
                        </div>
                        <div className="space-y-0.5 text-xs">
                          <p className="text-sm font-bold text-[#050505]">
                            {req.requesterName} → {req.serviceLabel}
                          </p>
                          <p className="text-[#65676B]">
                            Target: <strong className="capitalize">{req.targetGender}</strong> · {req.locationName} ({req.radiusKm} km) · {formatTimeAgo(req.createdAt)}
                          </p>
                          {req.selectedResponderName && (
                            <p className="text-[#15803D] font-semibold">Selected: {req.selectedResponderName}</p>
                          )}
                          {req.notes && <p className="text-[#65676B]">“{req.notes}”</p>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold capitalize ${req.status === 'open' ? 'bg-[#DCFCE7] text-[#15803D]' : req.status === 'selected' ? 'bg-[#E7F3FF] text-[#1877F2]' : 'bg-[#F0F2F5] text-[#65676B]'}`}>
                          {req.status}
                        </span>
                        {req.status === 'open' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateRequestStatus(req, 'cancelled')}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#E4E6EB] hover:bg-[#F0F2F5] cursor-pointer"
                          >
                            Close
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteRequest(req.requestId)}
                          className="p-1.5 text-[#E41E3F] hover:bg-[#FEE4E2] rounded-lg cursor-pointer"
                          aria-label="Delete request"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : tab === 'content' ? (
            <div className="space-y-6">
              <div className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden shadow-xs">
                <div className="px-5 py-4 border-b border-[#E4E6EB]">
                  <h2 className="text-sm font-bold text-[#050505]">Feed Posts ({posts.length})</h2>
                </div>
                {posts.length === 0 ? (
                  <p className="p-8 text-xs text-[#65676B] text-center">No posts yet.</p>
                ) : (
                  <div className="divide-y divide-[#E4E6EB]">
                    {posts.map((post) => (
                      <div key={post.postId} className="p-4 flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-14 h-14 rounded-xl overflow-hidden bg-[#F0F2F5] shrink-0">
                            <SafeImage src={post.photoUrl} alt={post.caption} className="w-full h-full object-cover" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#050505] truncate">{post.authorName} · <span className="capitalize text-[#65676B] font-normal">{post.visibility}</span></p>
                            <p className="text-xs text-[#65676B] truncate">{post.caption}</p>
                            <p className="text-[11px] text-[#65676B] tabular-nums">{post.likesCount} likes · {post.commentsCount} comments</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleTogglePostVisibility(post)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-[#E4E6EB] hover:bg-[#F0F2F5] cursor-pointer"
                          >
                            {post.visibility === 'public' ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            {post.visibility === 'public' ? 'Hide' : 'Publish'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePost(post.postId)}
                            className="p-1.5 text-[#E41E3F] hover:bg-[#FEE4E2] rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden shadow-xs">
                <div className="px-5 py-4 border-b border-[#E4E6EB]">
                  <h2 className="text-sm font-bold text-[#050505]">Stories ({stories.length})</h2>
                </div>
                {stories.length === 0 ? (
                  <p className="p-8 text-xs text-[#65676B] text-center">No stories yet.</p>
                ) : (
                  <div className="divide-y divide-[#E4E6EB]">
                    {stories.map((story) => (
                      <div key={story.storyId} className="p-4 flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-12 h-14 rounded-xl overflow-hidden bg-[#F0F2F5] shrink-0">
                            <SafeImage src={story.mediaUrl} alt={story.authorName} className="w-full h-full object-cover" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#050505] truncate">{story.authorName} · <span className="capitalize text-[#65676B] font-normal">{story.visibility}</span></p>
                            <p className="text-xs text-[#65676B] truncate">{story.caption || story.petTag || 'Story'}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleStoryVisibility(story)}
                            className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-[#E4E6EB] hover:bg-[#F0F2F5] cursor-pointer"
                          >
                            {story.visibility === 'public' ? 'Hide' : 'Show'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteStory(story.storyId)}
                            className="p-1.5 text-[#E41E3F] hover:bg-[#FEE4E2] rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : tab === 'payments' ? (
            <div className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden shadow-xs">
              <div className="p-4 border-b border-[#E4E6EB] flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {(['all', 'pending', 'completed', 'failed', 'cancelled', 'refunded', 'disputed'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setPaymentFilter(f)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                        paymentFilter === f ? 'bg-[#1877F2] text-white' : 'bg-[#F0F2F5] text-[#65676B]'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
                <span className="text-xs font-bold text-[#15803D] tabular-nums">
                  Total completed: {formatMoney(completedRevenueCents)}
                </span>
              </div>
              {filteredPayments.length === 0 ? (
                <div className="p-10 text-center text-sm text-[#65676B]">No matching M-Pesa payments.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[#E4E6EB] text-left text-xs font-semibold text-[#65676B] bg-[#F0F2F5]/60">
                        <th className="px-5 py-3">Ref / M-Pesa</th>
                        <th className="px-5 py-3">Member</th>
                        <th className="px-5 py-3">Service</th>
                        <th className="px-5 py-3">Amount</th>
                        <th className="px-5 py-3">Status</th>
                        <th className="px-5 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E6EB]">
                      {filteredPayments.map((pay) => {
                        const isEditing = editingPaymentId === pay.paymentId;
                        return (
                        <tr key={pay.paymentId} className="hover:bg-[#F0F2F5]/40 align-top">
                          <td className="px-5 py-3 font-mono text-xs text-[#65676B]">
                            <div>{pay.mpesaReceipt || pay.referenceCode}</div>
                            <div className="text-[10px]">{pay.mpesaPhone || '—'}</div>
                          </td>
                          <td className="px-5 py-3 font-semibold text-xs text-[#050505]">{pay.userDisplayName}</td>
                          <td className="px-5 py-3 text-xs text-[#65676B] min-w-[200px]">
                            {isEditing ? (
                              <div className="space-y-1.5">
                                <input
                                  type="text"
                                  value={editPayServiceName}
                                  onChange={(e) => setEditPayServiceName(e.target.value)}
                                  maxLength={80}
                                  placeholder="Service label"
                                  className="w-full px-2.5 py-1 text-xs bg-white border border-[#1877F2] rounded-lg text-[#050505]"
                                />
                                <textarea
                                  rows={2}
                                  value={editPayNotes}
                                  onChange={(e) => setEditPayNotes(e.target.value)}
                                  maxLength={300}
                                  placeholder="Payment description / note..."
                                  className="w-full px-2.5 py-1 text-xs bg-white border border-[#CED0D4] rounded-lg text-[#050505] resize-none"
                                />
                                <div className="flex gap-1.5">
                                  <button
                                    type="button"
                                    disabled={savingPayEdit}
                                    onClick={() => handleSavePaymentEdit(pay)}
                                    className="px-2.5 py-1 text-[11px] font-bold rounded-md bg-[#1877F2] text-white cursor-pointer disabled:opacity-50"
                                  >
                                    {savingPayEdit ? 'Saving...' : 'Save'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingPaymentId(null)}
                                    className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-[#E4E6EB] text-[#65676B] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div>
                                <div className="font-semibold text-[#050505]">{pay.serviceName}</div>
                                {pay.notes && (
                                  <div className="text-[11px] text-[#65676B] mt-0.5 line-clamp-2">{pay.notes}</div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-5 py-3 font-mono text-xs font-bold tabular-nums">{formatMoney(pay.amountCents)}</td>
                          <td className="px-5 py-3 text-xs font-bold capitalize">
                            <span className={pay.status === 'completed' ? 'text-[#15803D]' : pay.status === 'pending' ? 'text-[#B45309]' : 'text-[#E41E3F]'}>
                              {pay.status}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2 text-xs font-semibold">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingPaymentId(pay.paymentId);
                                  setEditPayServiceName(pay.serviceName);
                                  setEditPayNotes(pay.notes || '');
                                }}
                                className="inline-flex items-center gap-1 text-[#050505] hover:underline cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" /> Edit
                              </button>
                              <button
                                onClick={() => handleQueryStk(pay)}
                                disabled={queryingPaymentId === pay.paymentId}
                                className="text-[#1877F2] hover:underline cursor-pointer disabled:opacity-50"
                              >
                                {queryingPaymentId === pay.paymentId ? 'Checking...' : 'Query STK'}
                              </button>
                              <button onClick={() => handlePaymentAction(pay, 'completed')} className="text-[#15803D] hover:underline cursor-pointer">Confirm</button>
                              <button onClick={() => handlePaymentAction(pay, 'refunded')} className="text-[#E41E3F] hover:underline cursor-pointer">Refund</button>
                            </div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : tab === 'passes' ? (
            <div className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden shadow-xs">
              {chatUnlocks.length === 0 ? (
                <div className="p-10 text-center text-sm text-[#65676B]">No 24h chat unlock passes recorded yet.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[#E4E6EB] text-left text-xs font-semibold text-[#65676B] bg-[#F0F2F5]/60">
                        <th className="px-5 py-3">Buyer</th>
                        <th className="px-5 py-3">Unlocked Profile</th>
                        <th className="px-5 py-3">M-Pesa</th>
                        <th className="px-5 py-3">Remaining</th>
                        <th className="px-5 py-3">Status</th>
                        <th className="px-5 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E6EB]">
                      {chatUnlocks.map((u) => {
                        const active = isUnlockActive(u);
                        return (
                          <tr key={u.unlockId} className="hover:bg-[#F0F2F5]/40">
                            <td className="px-5 py-3 font-semibold text-xs">{u.buyerName}</td>
                            <td className="px-5 py-3 text-xs">{u.targetName}</td>
                            <td className="px-5 py-3 font-mono text-xs text-[#65676B]">{u.mpesaReceipt} · {u.mpesaPhone}</td>
                            <td className="px-5 py-3 text-xs tabular-nums text-[#65676B]">
                              {u.status === 'revoked' ? 'Revoked' : formatRemainingTime(u.expiresAt)}
                            </td>
                            <td className="px-5 py-3 text-xs font-bold capitalize">
                              <span className={active ? 'text-[#15803D]' : 'text-[#E41E3F]'}>
                                {active ? 'active' : u.status === 'revoked' ? 'revoked' : 'expired'}
                              </span>
                            </td>
                            <td className="px-5 py-3 text-right">
                              {u.status === 'active' ? (
                                <button onClick={() => handleToggleChatUnlock(u, 'revoked')} className="text-xs font-semibold text-[#E41E3F] hover:underline cursor-pointer">
                                  Revoke
                                </button>
                              ) : (
                                <button onClick={() => handleToggleChatUnlock(u, 'active')} className="text-xs font-semibold text-[#1877F2] hover:underline cursor-pointer">
                                  Restore
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : tab === 'safety' ? (
            <div className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden shadow-xs">
              {reports.length === 0 ? (
                <div className="p-10 text-center text-sm text-[#65676B]">No safety reports submitted.</div>
              ) : (
                <div className="divide-y divide-[#E4E6EB]">
                  {reports.map((r) => (
                    <div key={r.reportId} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <p className="text-sm font-bold text-[#050505]">
                          {r.reportedUserName}{' '}
                          <span className="font-normal text-xs text-[#65676B]">
                            reported by {r.reporterName} · {r.category.replace(/_/g, ' ')} · <strong className="capitalize">{r.status}</strong>
                          </span>
                        </p>
                        <p className="text-xs text-[#65676B] max-w-2xl">{r.details}</p>
                      </div>
                      <div className="flex flex-wrap gap-2 shrink-0">
                        <button onClick={() => handleReportStatus(r, 'investigating')} className="px-3 py-1.5 text-xs font-semibold border border-[#E4E6EB] rounded-lg hover:bg-[#F0F2F5] cursor-pointer">Investigate</button>
                        <button onClick={() => handleReportStatus(r, 'resolved')} className="px-3 py-1.5 text-xs font-semibold bg-[#1877F2] text-white rounded-lg cursor-pointer">Resolve</button>
                        <button onClick={() => handleReportStatus(r, 'resolved', true)} className="px-3 py-1.5 text-xs font-semibold bg-[#E41E3F] text-white rounded-lg cursor-pointer">Suspend user</button>
                        <button onClick={() => handleReportStatus(r, 'dismissed')} className="px-3 py-1.5 text-xs font-semibold text-[#65676B] cursor-pointer">Dismiss</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : tab === 'services' ? (
            <div className="space-y-4">
              <div className="flex justify-end">
                <button
                  onClick={() => {
                    if (showServiceForm) resetServiceForm();
                    else {
                      resetServiceForm();
                      setShowServiceForm(true);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl bg-[#1877F2] text-white hover:bg-[#166FE5] cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  {showServiceForm ? 'Close form' : 'New service'}
                </button>
              </div>

              {showServiceForm && (
                <form onSubmit={handleCreateService} className="bg-white border border-[#E4E6EB] rounded-2xl p-5 shadow-xs space-y-4">
                  <p className="text-sm font-bold text-[#050505]">
                    {editingServiceId ? 'Edit service' : 'Add a new service'}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <input type="text" required value={srvName} onChange={(e) => setSrvName(e.target.value)} maxLength={80} placeholder="Service name" className="px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg" />
                    <select value={srvCategory} onChange={(e) => setSrvCategory(e.target.value as ServiceCategory)} className="px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg">
                      <option value="membership">Membership</option>
                      <option value="verification">Verification</option>
                      <option value="playdate_pass">Playdate pass</option>
                      <option value="safety">Safety plan</option>
                    </select>
                    <input type="number" step="1" min="0" max="50000" required value={srvPriceKes} onChange={(e) => setSrvPriceKes(e.target.value)} placeholder="Price (KES)" className="px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg tabular-nums" />
                    <select value={srvCycle} onChange={(e) => setSrvCycle(e.target.value as BillingCycle)} className="px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg">
                      <option value="once">One-time</option>
                      <option value="monthly">Monthly</option>
                      <option value="yearly">Yearly</option>
                    </select>
                  </div>
                  <textarea rows={2} required value={srvDesc} onChange={(e) => setSrvDesc(e.target.value)} maxLength={400} placeholder="Short service description..." className="w-full px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg resize-none" />
                  <input type="text" value={srvFeatures} onChange={(e) => setSrvFeatures(e.target.value)} placeholder="Features (comma separated)" className="w-full px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg" />
                  <div className="flex items-center gap-2">
                    <button type="submit" className="px-5 py-2 text-xs font-bold rounded-xl bg-[#15803D] text-white cursor-pointer">
                      {editingServiceId ? 'Save changes' : 'Publish service'}
                    </button>
                    {editingServiceId && (
                      <button type="button" onClick={resetServiceForm} className="px-4 py-2 text-xs font-semibold rounded-xl border border-[#E4E6EB] text-[#65676B] cursor-pointer">
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {services.map((srv) => (
                  <div key={srv.serviceId} className="bg-white border border-[#E4E6EB] rounded-2xl p-5 flex items-start justify-between gap-4 shadow-xs">
                    <div>
                      <p className="text-sm font-bold text-[#050505]">
                        {srv.name}{' '}
                        <span className={`text-xs font-semibold ${srv.active ? 'text-[#15803D]' : 'text-[#65676B]'}`}>
                          · {srv.active ? 'Active' : 'Paused'}
                        </span>
                      </p>
                      <p className="text-xs text-[#65676B] font-mono tabular-nums mt-0.5">
                        {formatMoney(srv.priceCents)} / {srv.billingCycle} · {srv.category.replace(/_/g, ' ')}
                      </p>
                      <p className="text-xs text-[#65676B] mt-1">{srv.description}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button onClick={() => startEditService(srv)} className="px-3 py-1.5 text-xs font-semibold border border-[#E4E6EB] rounded-lg hover:bg-[#F0F2F5] cursor-pointer">
                        Edit
                      </button>
                      <button onClick={() => handleToggleService(srv)} className="px-3 py-1.5 text-xs font-semibold border border-[#E4E6EB] rounded-lg hover:bg-[#F0F2F5] cursor-pointer">
                        {srv.active ? 'Pause' : 'Activate'}
                      </button>
                      <button onClick={() => handleDeleteService(srv.serviceId)} className="p-1.5 text-[#E41E3F] hover:bg-[#FEE4E2] rounded-lg cursor-pointer" aria-label="Delete service">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : tab === 'vouchers' ? (
            <div className="space-y-5">
              {/* Voucher KPI Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white border border-[#E4E6EB] rounded-2xl p-5 shadow-xs">
                  <p className="text-xs font-medium text-[#65676B]">Total vouchers</p>
                  <p className="font-display text-3xl font-bold text-[#050505] mt-1 tabular-nums">{vouchers.length}</p>
                </div>
                <div className="bg-white border border-[#E4E6EB] rounded-2xl p-5 shadow-xs">
                  <p className="text-xs font-medium text-[#65676B]">Active & valid</p>
                  <p className="font-display text-3xl font-bold text-[#15803D] mt-1 tabular-nums">
                    {
                      vouchers.filter((v) => {
                        const expired = v.expiresAt?.toMillis ? v.expiresAt.toMillis() <= Date.now() : false;
                        return v.active && !expired && v.usedCount < v.maxUses;
                      }).length
                    }
                  </p>
                </div>
                <div className="bg-white border border-[#E4E6EB] rounded-2xl p-5 shadow-xs">
                  <p className="text-xs font-medium text-[#65676B]">Total redemptions</p>
                  <p className="font-display text-3xl font-bold text-[#1877F2] mt-1 tabular-nums">
                    {vouchers.reduce((sum, v) => sum + Number(v.usedCount || 0), 0)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#65676B]">
                  Create promo or 100% free-unlock vouchers. Members apply them during checkout in the Chat Unlock modal or Services page.
                </p>
                <button
                  type="button"
                  onClick={() => setShowVoucherForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl bg-[#1877F2] text-white hover:bg-[#166FE5] cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  {showVoucherForm ? 'Close form' : 'Create voucher'}
                </button>
              </div>

              {showVoucherForm && (
                <form
                  onSubmit={handleCreateVoucher}
                  className="bg-white border border-[#E4E6EB] rounded-2xl p-5 shadow-xs space-y-4"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#050505] mb-1">Voucher code</label>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          required
                          value={vchCode}
                          onChange={(e) => setVchCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                          maxLength={32}
                          minLength={4}
                          placeholder="GUSII-WELCOME"
                          className="flex-1 px-3 py-2 text-sm font-mono uppercase bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() => setVchCode(generateShortCode('GUSII', 6))}
                          className="px-3 py-2 text-xs font-semibold bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg hover:bg-[#E4E6EB] cursor-pointer whitespace-nowrap"
                        >
                          Generate
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#050505] mb-1">Discount type</label>
                      <select
                        value={vchType}
                        onChange={(e) => {
                          const next = e.target.value as VoucherDiscountType;
                          setVchType(next);
                          if (next === 'free_unlock') setVchValue('100');
                          else if (next === 'percent') setVchValue('25');
                          else setVchValue('50');
                        }}
                        className="w-full px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg"
                      >
                        <option value="free_unlock">Free unlock (100% off)</option>
                        <option value="percent">Percentage off (%)</option>
                        <option value="fixed_kes">Fixed discount (KSh)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#050505] mb-1">
                        {vchType === 'percent' ? 'Percent off (1–100)' : vchType === 'fixed_kes' ? 'Amount off (KSh)' : 'Value (auto 100%)'}
                      </label>
                      <input
                        type="number"
                        required
                        min={1}
                        max={vchType === 'percent' ? 100 : 5000}
                        disabled={vchType === 'free_unlock'}
                        value={vchType === 'free_unlock' ? '100' : vchValue}
                        onChange={(e) => setVchValue(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg tabular-nums disabled:opacity-60"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#050505] mb-1">Applies to</label>
                      <select
                        value={vchScope}
                        onChange={(e) => setVchScope(e.target.value as VoucherScope)}
                        className="w-full px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg"
                      >
                        <option value="all">All services, packages & chat passes</option>
                        <option value="chat_unlock">24h chat unlocks only</option>
                        <option value="service">Services only</option>
                        <option value="package">Unlock packages only</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#050505] mb-1">Max redemptions</label>
                      <input
                        type="number"
                        required
                        min={1}
                        max={10000}
                        value={vchMaxUses}
                        onChange={(e) => setVchMaxUses(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#050505] mb-1">Expiry date</label>
                      <input
                        type="date"
                        required
                        value={vchExpiresDate}
                        onChange={(e) => setVchExpiresDate(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#050505] mb-1">Description / campaign note (optional)</label>
                    <input
                      type="text"
                      value={vchDescription}
                      onChange={(e) => setVchDescription(e.target.value)}
                      maxLength={160}
                      placeholder="e.g., Launch weekend promo for Kisii members"
                      className="w-full px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowVoucherForm(false)}
                      className="px-4 py-2 text-xs font-semibold text-[#65676B] hover:text-[#050505] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingVoucher}
                      className="px-5 py-2 text-xs font-bold rounded-xl bg-[#15803D] hover:bg-[#166534] text-white cursor-pointer disabled:opacity-50"
                    >
                      {savingVoucher ? 'Creating...' : 'Create voucher'}
                    </button>
                  </div>
                </form>
              )}

              <div className="bg-white border border-[#E4E6EB] rounded-2xl overflow-hidden shadow-xs">
                {vouchers.filter((v) =>
                  !q
                    ? true
                    : v.code.toLowerCase().includes(q) ||
                      (v.description || '').toLowerCase().includes(q) ||
                      v.appliesTo.toLowerCase().includes(q)
                ).length === 0 ? (
                  <div className="p-10 text-center text-sm text-[#65676B]">
                    No vouchers created yet. Click <strong>Create voucher</strong> to issue your first promo or free-unlock code.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-[#E4E6EB] text-left text-xs font-semibold text-[#65676B] bg-[#F0F2F5]/60">
                          <th className="px-5 py-3">Code</th>
                          <th className="px-5 py-3">Discount</th>
                          <th className="px-5 py-3">Scope</th>
                          <th className="px-5 py-3">Usage</th>
                          <th className="px-5 py-3">Expires</th>
                          <th className="px-5 py-3">Status</th>
                          <th className="px-5 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E6EB]">
                        {vouchers
                          .filter((v) =>
                            !q
                              ? true
                              : v.code.toLowerCase().includes(q) ||
                                (v.description || '').toLowerCase().includes(q) ||
                                v.appliesTo.toLowerCase().includes(q)
                          )
                          .map((v) => {
                            const expired = v.expiresAt?.toMillis ? v.expiresAt.toMillis() <= Date.now() : false;
                            const depleted = v.usedCount >= v.maxUses;
                            const statusLabel = !v.active
                              ? 'Paused'
                              : expired
                                ? 'Expired'
                                : depleted
                                  ? 'Used up'
                                  : 'Active';
                            const statusTone =
                              statusLabel === 'Active'
                                ? 'text-[#15803D]'
                                : statusLabel === 'Paused'
                                  ? 'text-[#B45309]'
                                  : 'text-[#E41E3F]';
                            const discountText =
                              v.discountType === 'free_unlock'
                                ? 'Free (100% off)'
                                : v.discountType === 'percent'
                                  ? `${v.discountValue}% off`
                                  : `KSh ${v.discountValue.toLocaleString('en-KE')} off`;
                            const scopeLabel: Record<VoucherScope, string> = {
                              all: 'Everything',
                              chat_unlock: '24h chat',
                              service: 'Services',
                              package: 'Packages',
                            };
                            return (
                              <tr key={v.voucherId} className="hover:bg-[#F0F2F5]/40">
                                <td className="px-5 py-3">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono font-bold text-xs text-[#050505]">{v.code}</span>
                                    <button
                                      type="button"
                                      onClick={() => handleCopyVoucherCode(v.code)}
                                      className="p-1 text-[#65676B] hover:text-[#1877F2] rounded cursor-pointer"
                                      title="Copy voucher code"
                                      aria-label={`Copy ${v.code}`}
                                    >
                                      {copiedCode === v.code ? (
                                        <Check className="w-3.5 h-3.5 text-[#15803D]" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  </div>
                                  {v.description && (
                                    <p className="text-[11px] text-[#65676B] mt-0.5 max-w-[220px] truncate">{v.description}</p>
                                  )}
                                </td>
                                <td className="px-5 py-3 text-xs font-semibold text-[#050505] tabular-nums">{discountText}</td>
                                <td className="px-5 py-3 text-xs text-[#65676B]">{scopeLabel[v.appliesTo] || v.appliesTo}</td>
                                <td className="px-5 py-3 text-xs font-mono text-[#050505] tabular-nums">
                                  {v.usedCount} / {v.maxUses}
                                </td>
                                <td className="px-5 py-3 text-xs text-[#65676B] tabular-nums">
                                  {v.expiresAt?.toDate
                                    ? v.expiresAt.toDate().toLocaleDateString('en-KE', {
                                        year: 'numeric',
                                        month: 'short',
                                        day: 'numeric',
                                      })
                                    : '—'}
                                </td>
                                <td className={`px-5 py-3 text-xs font-bold ${statusTone}`}>{statusLabel}</td>
                                <td className="px-5 py-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => handleToggleVoucher(v)}
                                      className="px-2.5 py-1 text-xs font-semibold border border-[#E4E6EB] rounded-lg hover:bg-[#F0F2F5] cursor-pointer"
                                    >
                                      {v.active ? 'Pause' : 'Activate'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteVoucher(v.voucherId)}
                                      className="p-1.5 text-[#E41E3F] hover:bg-[#FEE4E2] rounded-lg cursor-pointer"
                                      aria-label={`Delete ${v.code}`}
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Settings: Admins + Safaricom Daraja Production Config */
            <div className="space-y-5">
              <div className="bg-white border border-[#E4E6EB] rounded-2xl p-5 shadow-xs space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-[#050505] flex items-center gap-2">
                      <Smartphone className="w-5 h-5 text-[#15803D]" />
                      Safaricom M-Pesa Production (Buy Goods Till STK Push)
                    </h2>
                    <p className="text-xs text-[#65676B] mt-0.5">
                      Short Code <strong className="font-mono text-[#050505]">{PRODUCTION_SHORT_CODE}</strong> · Till <strong className="font-mono text-[#050505]">{MPESA_TILL_NUMBER}</strong> ({MPESA_BUSINESS_NAME}) · CustomerBuyGoodsOnline
                    </p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${health?.configured ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEF3C7] text-[#92400E]'}`}>
                    {checkingHealth ? 'Checking...' : health?.configured ? 'Live Ready' : 'Env Setup Needed'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
                  {[
                    ['Firebase Admin', health?.readiness?.hasFirebaseAdmin],
                    ['Consumer Key', health?.readiness?.hasConsumerKey],
                    ['Consumer Secret', health?.readiness?.hasConsumerSecret],
                    ['M-Pesa Passkey', health?.readiness?.hasPasskey],
                    ['Callback URL', health?.readiness?.hasCallbackUrl],
                  ].map(([label, ok]) => (
                    <div
                      key={label as string}
                      className={`rounded-xl px-3 py-2 border font-semibold ${
                        ok
                          ? 'bg-[#DCFCE7]/60 border-[#15803D]/30 text-[#15803D]'
                          : 'bg-[#F0F2F5] border-[#E4E6EB] text-[#65676B]'
                      }`}
                    >
                      {label}: {ok ? 'Set' : 'Missing'}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-3 bg-[#F0F2F5] p-3 rounded-xl">
                  <p className="text-xs text-[#65676B] flex-1 min-w-[220px]">
                    Add <code>DARAJA_CONSUMER_KEY</code>, <code>DARAJA_CONSUMER_SECRET</code>, <code>MPESA_PASSKEY</code>, and <code>FIREBASE_SERVICE_ACCOUNT_JSON</code> in AI Studio <strong>Settings → Secrets</strong> (or your production host environment). Secrets stay strictly on the server—never in browser code.
                  </p>
                  <button
                    type="button"
                    onClick={handleTestOauth}
                    disabled={testingOauth}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-[#15803D] hover:bg-[#166534] text-white cursor-pointer disabled:opacity-60 shrink-0"
                  >
                    <Activity className="w-3.5 h-3.5" />
                    {testingOauth ? 'Testing...' : 'Test Daraja Auth'}
                  </button>
                </div>

                <form onSubmit={handleSendTestStk} className="rounded-xl border border-[#15803D]/25 bg-[#DCFCE7]/30 p-3.5 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-[#050505]">Live STK Push Test (KSh 1)</p>
                      <p className="text-[11px] text-[#65676B]">
                        Sends a real KSh 1 Buy Goods prompt to Till {MPESA_TILL_NUMBER} (Short Code {PRODUCTION_SHORT_CODE}) to confirm Safaricom delivery.
                      </p>
                    </div>
                    <input
                      type="tel"
                      required
                      inputMode="tel"
                      value={testStkPhone}
                      onChange={(e) => setTestStkPhone(e.target.value)}
                      placeholder="0712345678"
                      disabled={sendingTestStk}
                      className="sm:w-44 px-3 py-2 text-xs bg-white border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#15803D]/30"
                    />
                    <button
                      type="submit"
                      disabled={sendingTestStk}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg bg-[#15803D] hover:bg-[#166534] text-white cursor-pointer disabled:opacity-60 shrink-0"
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      {sendingTestStk ? 'Sending...' : 'Send Test STK (KSh 1)'}
                    </button>
                  </div>
                  {testStkResult && (
                    <p
                      role={testStkResult.ok ? 'status' : 'alert'}
                      className={`text-xs font-medium px-3 py-2 rounded-lg ${
                        testStkResult.ok
                          ? 'bg-[#DCFCE7] text-[#15803D]'
                          : 'bg-[#FEE4E2] text-[#D92D20]'
                      }`}
                    >
                      {testStkResult.text}
                    </p>
                  )}
                </form>

                <div className="divide-y divide-[#E4E6EB] border border-[#E4E6EB] rounded-xl overflow-hidden">
                  {DARAJA_PRODUCTION_ENDPOINTS.map((ep) => (
                    <div key={ep.label} className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                      <span className="font-semibold text-[#050505]">{ep.label}</span>
                      <code className="text-[11px] text-[#1877F2] break-all">{ep.url}</code>
                    </div>
                  ))}
                </div>
              </div>

              {/* Admin Access Control */}
              <div className="bg-white border border-[#E4E6EB] rounded-2xl p-5 shadow-xs space-y-4">
                <h2 className="text-base font-bold text-[#050505] flex items-center gap-2">
                  <UserPlus className="w-5 h-5 text-[#1877F2]" />
                  Admin Access List
                </h2>
                <p className="text-xs text-[#65676B]">
                  Primary owner email: <strong className="font-mono text-[#050505]">obomobwane@gmail.com</strong> (verified sign-in always has admin access). Add extra admin UIDs below.
                </p>
                <form onSubmit={handleAddAdmin} className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    required
                    value={newAdminUid}
                    onChange={(e) => setNewAdminUid(e.target.value)}
                    placeholder="Firebase User UID"
                    className="flex-1 px-3 py-2 text-xs font-mono bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg"
                  />
                  <input
                    type="text"
                    value={newAdminNote}
                    onChange={(e) => setNewAdminNote(e.target.value)}
                    placeholder="Role / note (optional)"
                    className="flex-1 px-3 py-2 text-xs bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg"
                  />
                  <button type="submit" className="px-4 py-2 text-xs font-bold rounded-lg bg-[#1877F2] text-white cursor-pointer">
                    Grant admin
                  </button>
                </form>

                {admins.length === 0 ? (
                  <p className="text-xs text-[#65676B]">No extra admin UIDs added yet.</p>
                ) : (
                  <div className="divide-y divide-[#E4E6EB] border border-[#E4E6EB] rounded-xl">
                    {admins.map((a) => (
                      <div key={a.uid} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <p className="font-mono font-semibold text-[#050505]">{a.uid}</p>
                          {a.note && <p className="text-[#65676B]">{a.note}</p>}
                        </div>
                        {a.uid !== adminUid && (
                          <button onClick={() => handleRemoveAdmin(a.uid)} className="text-[#E41E3F] font-semibold hover:underline cursor-pointer">
                            Remove
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
