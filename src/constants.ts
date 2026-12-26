import { Timestamp } from 'firebase/firestore';
import { PhotoPost, Profile, ServiceOffering, Story } from './types';

export const HERO_IMAGE = '/src/assets/images/hero_park_dogs_1798095110532.jpg';

export const PRESET_PORTRAITS = [
  {
    label: 'Woman & Golden Retriever',
    url: '/src/assets/images/profile_woman_golden_1798095111823.jpg',
    species: 'dog' as const,
  },
  {
    label: 'Man & French Bulldog',
    url: '/src/assets/images/profile_man_frenchie_1798095111732.jpg',
    species: 'dog' as const,
  },
  {
    label: 'Woman & Ginger Tabby',
    url: '/src/assets/images/profile_woman_cat_1798095110985.jpg',
    species: 'cat' as const,
  },
  {
    label: 'Man & Siberian Husky',
    url: '/src/assets/images/profile_man_husky_1798095111778.jpg',
    species: 'dog' as const,
  },
  {
    label: 'Woman & Pembroke Corgi',
    url: '/src/assets/images/profile_woman_corgi_1798095111862.jpg',
    species: 'dog' as const,
  },
];

export const PET_TRAIT_OPTIONS = [
  'Playful',
  'Gentle',
  'Social',
  'Energetic',
  'Calm',
  'Curious',
  'Affectionate',
  'Trail-ready',
  'Shy at first',
  'Loves fetch',
  'Apartment-friendly',
  'Great with dogs',
];

export const CHAT_UNLOCK_KES = 100;
export const MPESA_TILL_NUMBER = '8290768';
export const MPESA_BUSINESS_NAME = 'GUSII MEET KENYA';
export const SUPPORT_EMAIL = 'emilyrachami@gmail.com';
export const PHONE_EMAIL_DOMAIN = 'phone.gusiimeet.app';

export function isPhoneIdentifier(raw: string): boolean {
  const trimmed = raw.trim();
  return Boolean(trimmed) && !trimmed.includes('@');
}

export function identifierToAuthEmail(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes('@')) return trimmed.toLowerCase();
  const safeToken = trimmed.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  return `p_${safeToken}@${PHONE_EMAIL_DOMAIN}`;
}

export function isPhoneAliasEmail(email?: string | null): boolean {
  return Boolean(email && email.toLowerCase().endsWith(`@${PHONE_EMAIL_DOMAIN}`));
}

export function extractPhoneFromAlias(email?: string | null): string {
  if (!isPhoneAliasEmail(email) || !email) return '';
  return email.slice(0, email.indexOf('@')).replace(/^p_/, '');
}

/**
 * Normalizes Kenyan mobile inputs (07..., 01..., 7..., 1..., 254..., +254...)
 * to strict E.164 format (+2547XXXXXXXX or +2541XXXXXXXX).
 * Returns null if the input does not match a valid Kenyan mobile number.
 */
export function normalizeKenyanPhone(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s\-()]/g, '');
  if (!cleaned) return null;
  let digits = cleaned.startsWith('+') ? cleaned.slice(1) : cleaned;
  if (!/^\d+$/.test(digits)) return null;
  if (digits.startsWith('0') && digits.length === 10) {
    digits = `254${digits.slice(1)}`;
  } else if ((digits.startsWith('7') || digits.startsWith('1')) && digits.length === 9) {
    digits = `254${digits}`;
  }
  if (!/^254[17]\d{8}$/.test(digits)) return null;
  return `+${digits}`;
}

export function isValidKenyanPhone(raw: string): boolean {
  return normalizeKenyanPhone(raw) !== null;
}

export interface UnlockPackageDefinition {
  id: string;
  name: string;
  price: number;
  detail: string;
  ladies?: boolean;
  highlight?: string;
}

export const SHARED_UNLOCK_PACKAGES: UnlockPackageDefinition[] = [
  { id: 'premium', name: 'Premium', price: 100, detail: '1 profile unlock credit' },
  { id: 'gold', name: 'Gold', price: 400, detail: '5 profile unlock credits', highlight: 'Best value' },
  { id: 'weekly_ladies', name: 'Weekly Ladies', price: 1000, detail: '7 days unlimited unlocks + VVIP matching', ladies: true },
  { id: 'monthly_ladies', name: 'Monthly Ladies', price: 2000, detail: '30 days unlimited unlocks + VVIP matching', ladies: true },
  { id: 'vvip', name: 'VVIP', price: 3000, detail: '30 days unlimited profile unlocks', highlight: 'Unlimited' },
];

export const SUGGESTED_PLAYDATE_SPOTS = [
  'Milimani Garden Cafe · Kisii',
  'Gusii Stadium Walk · Kisii',
  'Karura Forest Trail · Nairobi',
  'Kilimani Courtyard Cafe · Nairobi',
  'Nyali Beach Walk · Mombasa',
  'Hyrax Hill Lawn · Nakuru',
  'Eldoret Golf Lawn · Eldoret',
];

export const SEED_SAMPLE_PROFILES: Omit<Profile, 'createdAt' | 'updatedAt'>[] = [
  {
    userId: 'sample_claire_bennett',
    displayName: 'Faith Moraa',
    age: 26,
    ageConfirmed: true,
    gender: 'woman',
    lookingFor: 'men',
    city: 'Kisii, Kenya',
    neighborhood: 'Milimani',
    preferredTimes: 'Sat & Sun mornings (8–11 AM)',
    favoriteSpot: 'Milimani Garden Cafe · Kisii',
    bio: 'Architect and weekend baker in Kisii looking for someone genuine who loves morning coffee walks, greenery, and good company.',
    primaryPhotoUrl: '/src/assets/images/profile_woman_golden_1798095111823.jpg',
    petName: 'Simba',
    petSpecies: 'dog',
    petBreed: 'Golden Retriever',
    petAge: '3 years',
    petPersonality: ['Social', 'Gentle', 'Loves fetch'],
    petBio: 'Simba greets everyone like an old friend and carries his own ball on every morning walk.',
    petVaccinated: true,
    verificationStatus: 'approved',
    accountStatus: 'active',
    membershipTier: 'plus',
    isSampleProfile: true,
  },
  {
    userId: 'sample_daniel_moreau',
    displayName: 'Brian Omondi',
    age: 29,
    ageConfirmed: true,
    gender: 'man',
    lookingFor: 'women',
    city: 'Nairobi, Kenya',
    neighborhood: 'Kilimani',
    preferredTimes: 'Weekday evenings & Sunday afternoons',
    favoriteSpot: 'Kilimani Courtyard Cafe · Nairobi',
    bio: 'Product designer hunting down pet-friendly coffee spots in Kilimani and quiet weekend road trips out of town.',
    primaryPhotoUrl: '/src/assets/images/profile_man_frenchie_1798095111732.jpg',
    petName: 'Milo',
    petSpecies: 'dog',
    petBreed: 'French Bulldog',
    petAge: '2 years',
    petPersonality: ['Affectionate', 'Calm', 'Social'],
    petBio: 'Small paws, loves sunny patios, and always ready to make new friends at the cafe.',
    petVaccinated: true,
    verificationStatus: 'approved',
    accountStatus: 'active',
    membershipTier: 'free',
    isSampleProfile: true,
  },
  {
    userId: 'sample_hannah_lind',
    displayName: 'Mercy Nyaboke',
    age: 25,
    ageConfirmed: true,
    gender: 'woman',
    lookingFor: 'everyone',
    city: 'Kisii, Kenya',
    neighborhood: 'Jogoo',
    preferredTimes: 'Weekend afternoons & quiet evenings',
    favoriteSpot: 'Gusii Stadium Walk · Kisii',
    bio: 'Illustrator who loves slow Sundays, Kisii highlands air, good tea, and meeting kind, verified pet owners.',
    primaryPhotoUrl: '/src/assets/images/profile_woman_cat_1798095110985.jpg',
    petName: 'Marmalade',
    petSpecies: 'cat',
    petBreed: 'Domestic Longhair Tabby',
    petAge: '4 years',
    petPersonality: ['Curious', 'Calm', 'Apartment-friendly'],
    petBio: 'Window-sill supervisor, calm indoors, and warms up quickly to gentle guests.',
    petVaccinated: true,
    verificationStatus: 'approved',
    accountStatus: 'active',
    membershipTier: 'free',
    isSampleProfile: true,
  },
  {
    userId: 'sample_marcus_reid',
    displayName: 'Kevin Kipchoge',
    age: 31,
    ageConfirmed: true,
    gender: 'man',
    lookingFor: 'women',
    city: 'Eldoret, Kenya',
    neighborhood: 'Elgon View',
    preferredTimes: 'Early mornings & weekend hikes',
    favoriteSpot: 'Eldoret Golf Lawn · Eldoret',
    bio: 'Physiotherapist and morning runner. Always planning the next scenic trail walk with coffee and an energetic copilot.',
    primaryPhotoUrl: '/src/assets/images/profile_man_husky_1798095111778.jpg',
    petName: 'Koda',
    petSpecies: 'dog',
    petBreed: 'Siberian Husky',
    petAge: '3 years',
    petPersonality: ['Energetic', 'Trail-ready', 'Playful'],
    petBio: 'Loyal, social, and happily runs five kilometres before breakfast with active dog buddies.',
    petVaccinated: true,
    verificationStatus: 'approved',
    accountStatus: 'active',
    membershipTier: 'priority',
    isSampleProfile: true,
  },
  {
    userId: 'sample_sofia_kim',
    displayName: 'Sharon Wanjiku',
    age: 27,
    ageConfirmed: true,
    gender: 'woman',
    lookingFor: 'men',
    city: 'Nakuru, Kenya',
    neighborhood: 'Milimani Nakuru',
    preferredTimes: 'Saturday mornings & golden hour walks',
    favoriteSpot: 'Hyrax Hill Lawn · Nakuru',
    bio: 'Nurse who recharges outdoors around gardens, weekend markets, and laughing at corgi zoomies.',
    primaryPhotoUrl: '/src/assets/images/profile_woman_corgi_1798095111862.jpg',
    petName: 'Waffles',
    petSpecies: 'dog',
    petBreed: 'Pembroke Welsh Corgi',
    petAge: '2 years',
    petPersonality: ['Playful', 'Great with dogs', 'Affectionate'],
    petBio: 'Certified social butterfly at every weekend garden hangout in Nakuru.',
    petVaccinated: true,
    verificationStatus: 'approved',
    accountStatus: 'active',
    membershipTier: 'plus',
    isSampleProfile: true,
  },
];

export const SEED_SERVICES: Omit<ServiceOffering, 'createdAt' | 'updatedAt'>[] = [
  {
    serviceId: 'srv_kindred_plus',
    name: 'Gusii Plus Membership',
    category: 'membership',
    priceCents: 50000,
    billingCycle: 'monthly',
    description: 'Unlimited swipes, priority placement in Kisii & Nairobi, and breed compatibility filters.',
    features: [
      'Unlimited daily likes & rewinds',
      'County & breed matching filters',
      'See who liked you first',
      'Verified-only discovery mode',
    ],
    active: true,
  },
  {
    serviceId: 'srv_express_verify',
    name: 'Express Identity & Pet Review',
    category: 'verification',
    priceCents: 20000,
    billingCycle: 'once',
    description: 'Move to the top of the admin security queue for same-day identity and pet selfie approval.',
    features: [
      'Same-day manual admin review',
      'Age & selfie authenticity check',
      'Priority queue for women & men',
      'Direct note from safety reviewer',
    ],
    active: true,
  },
  {
    serviceId: 'srv_playdate_pass',
    name: 'Curated Park Playdate Pass',
    category: 'playdate_pass',
    priceCents: 100000,
    billingCycle: 'once',
    description: 'Hosted weekend morning meetup pass at vetted pet-friendly gardens with coffee vouchers.',
    features: [
      'Entry for 2 verified owners & pets',
      'Two coffee & tea vouchers',
      'Shaded, pet-friendly venue',
      'On-site host safety check-in',
    ],
    active: true,
  },
  {
    serviceId: 'srv_safety_concierge',
    name: 'Date Safety Check-In Plan',
    category: 'safety',
    priceCents: 30000,
    billingCycle: 'monthly',
    description: 'Enhanced meetup safety tools with location summaries and priority dispute support.',
    features: [
      'Emergency contact alert logs',
      'Vetted Kisii & Nairobi venue list',
      '24-hour priority safety review',
      'M-Pesa dispute protection',
    ],
    active: true,
  },
];

export const SEED_SAMPLE_POSTS: Omit<PhotoPost, 'createdAt' | 'updatedAt'>[] = [
  {
    postId: 'post_claire_prospect',
    authorId: 'sample_claire_bennett',
    authorName: 'Faith Moraa',
    authorPhoto: '/src/assets/images/profile_woman_golden_1798095111823.jpg',
    authorVerified: true,
    photoUrl: '/src/assets/images/profile_woman_golden_1798095111823.jpg',
    caption: 'Fresh Saturday sunshine in Milimani with Simba before the afternoon rain. Anyone around Kisii up for a coffee walk?',
    petTag: 'Simba · Golden Retriever',
    location: 'Milimani Garden Cafe · Kisii',
    visibility: 'public',
    likesCount: 42,
    commentsCount: 0,
  },
  {
    postId: 'post_daniel_cafe',
    authorId: 'sample_daniel_moreau',
    authorName: 'Brian Omondi',
    authorPhoto: '/src/assets/images/profile_man_frenchie_1798095111732.jpg',
    authorVerified: true,
    photoUrl: '/src/assets/images/profile_man_frenchie_1798095111732.jpg',
    caption: 'Milo insists on greeting everyone outside our favourite Kilimani patio. Tap Book Me or unlock chat for 100 bob to say hi.',
    petTag: 'Milo · French Bulldog',
    location: 'Kilimani Courtyard Cafe · Nairobi',
    visibility: 'public',
    likesCount: 31,
    commentsCount: 0,
  },
  {
    postId: 'post_hannah_window',
    authorId: 'sample_hannah_lind',
    authorName: 'Mercy Nyaboke',
    authorPhoto: '/src/assets/images/profile_woman_cat_1798095110985.jpg',
    authorVerified: true,
    photoUrl: '/src/assets/images/profile_woman_cat_1798095110985.jpg',
    caption: 'Golden afternoon light at home in Jogoo with Marmalade. Free to view my feed — unlock chat anytime for a full day.',
    petTag: 'Marmalade · Tabby Cat',
    location: 'Jogoo · Kisii',
    visibility: 'public',
    likesCount: 27,
    commentsCount: 0,
  },
  {
    postId: 'post_marcus_trail',
    authorId: 'sample_marcus_reid',
    authorName: 'Kevin Kipchoge',
    authorPhoto: '/src/assets/images/profile_man_husky_1798095111778.jpg',
    authorVerified: true,
    photoUrl: '/src/assets/images/profile_man_husky_1798095111778.jpg',
    caption: 'Five km morning run done in Elgon View with Koda. Looking for someone active for a weekend trail walk.',
    petTag: 'Koda · Siberian Husky',
    location: 'Eldoret Golf Lawn · Eldoret',
    visibility: 'public',
    likesCount: 54,
    commentsCount: 0,
  },
  {
    postId: 'post_sofia_garden',
    authorId: 'sample_sofia_kim',
    authorName: 'Sharon Wanjiku',
    authorPhoto: '/src/assets/images/profile_woman_corgi_1798095111862.jpg',
    authorVerified: true,
    photoUrl: '/src/assets/images/profile_woman_corgi_1798095111862.jpg',
    caption: 'Waffles found the blooming lawn at Hyrax Hill and refused to go home. Say hello for a Saturday stroll in Nakuru.',
    petTag: 'Waffles · Pembroke Corgi',
    location: 'Hyrax Hill Lawn · Nakuru',
    visibility: 'public',
    likesCount: 38,
    commentsCount: 0,
  },
];

export function formatMoney(cents: number, currency: 'KES' | 'USD' = 'KES'): string {
  const value = cents / 100;
  if (currency === 'USD') {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(value);
  }
  const hasDecimals = Math.abs(value - Math.round(value)) > 0.001;
  return `KSh ${new Intl.NumberFormat('en-KE', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: hasDecimals ? 2 : 0,
  }).format(value)}`;
}

export function formatRemainingTime(expiresAt?: Timestamp | null): string {
  if (!expiresAt || typeof expiresAt.toMillis !== 'function') return '';
  const diffMs = expiresAt.toMillis() - Date.now();
  if (diffMs <= 0) return 'Expired';
  const totalMin = Math.ceil(diffMs / 60000);
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs <= 0) return `${mins}m left`;
  return `${hrs}h ${mins}m left`;
}

export function isUnlockActive(unlock?: { status: string; expiresAt?: Timestamp | null } | null): boolean {
  if (!unlock || unlock.status !== 'active' || !unlock.expiresAt) return false;
  if (typeof unlock.expiresAt.toMillis !== 'function') return false;
  return unlock.expiresAt.toMillis() > Date.now();
}

export function computeAgeFromDob(dob: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const birth = new Date(`${dob}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
    age -= 1;
  }
  return age;
}

export function buildMatchId(uidA: string, uidB: string): string {
  return uidA < uidB ? `${uidA}_${uidB}` : `${uidB}_${uidA}`;
}

export const SEED_SAMPLE_STORIES: Omit<Story, 'createdAt' | 'expiresAt'>[] = [
  {
    storyId: 'story_claire_morning',
    authorId: 'sample_claire_bennett',
    authorName: 'Faith Moraa',
    authorPhoto: '/src/assets/images/profile_woman_golden_1798095111823.jpg',
    authorVerified: true,
    mediaType: 'photo',
    mediaUrl: '/src/assets/images/profile_woman_golden_1798095111823.jpg',
    caption: 'Morning coffee walk in Milimani — who is free?',
    petTag: 'Simba · Golden Retriever',
    visibility: 'public',
    viewsCount: 24,
  },
  {
    storyId: 'story_daniel_patio',
    authorId: 'sample_daniel_moreau',
    authorName: 'Brian Omondi',
    authorPhoto: '/src/assets/images/profile_man_frenchie_1798095111732.jpg',
    authorVerified: true,
    mediaType: 'photo',
    mediaUrl: '/src/assets/images/profile_man_frenchie_1798095111732.jpg',
    caption: 'Milo saved us a patio table in Kilimani',
    petTag: 'Milo · French Bulldog',
    visibility: 'public',
    viewsCount: 19,
  },
  {
    storyId: 'story_hannah_sunbeam',
    authorId: 'sample_hannah_lind',
    authorName: 'Mercy Nyaboke',
    authorPhoto: '/src/assets/images/profile_woman_cat_1798095110985.jpg',
    authorVerified: true,
    mediaType: 'photo',
    mediaUrl: '/src/assets/images/profile_woman_cat_1798095110985.jpg',
    caption: 'Afternoon chai & purrs in Kisii town',
    petTag: 'Marmalade · Tabby Cat',
    visibility: 'public',
    viewsCount: 26,
  },
  {
    storyId: 'story_marcus_hike',
    authorId: 'sample_marcus_reid',
    authorName: 'Kevin Kipchoge',
    authorPhoto: '/src/assets/images/profile_man_husky_1798095111778.jpg',
    authorVerified: true,
    mediaType: 'photo',
    mediaUrl: '/src/assets/images/profile_man_husky_1798095111778.jpg',
    caption: 'Koda ready for an Elgon View morning run',
    petTag: 'Koda · Siberian Husky',
    visibility: 'public',
    viewsCount: 33,
  },
  {
    storyId: 'story_sofia_garden',
    authorId: 'sample_sofia_kim',
    authorName: 'Sharon Wanjiku',
    authorPhoto: '/src/assets/images/profile_woman_corgi_1798095111862.jpg',
    authorVerified: true,
    mediaType: 'photo',
    mediaUrl: '/src/assets/images/profile_woman_corgi_1798095111862.jpg',
    caption: 'Hyrax Hill zoomies hour starts at 4 PM sharp',
    petTag: 'Waffles · Pembroke Corgi',
    visibility: 'public',
    viewsCount: 28,
  },
];

export function formatRelativeTime(ts?: Timestamp | null): string {
  if (!ts || typeof ts.toMillis !== 'function') return 'Just now';
  const diffMs = Date.now() - ts.toMillis();
  const sec = Math.max(0, Math.floor(diffMs / 1000));
  if (sec < 60) return 'Just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d`;
  return new Date(ts.toMillis()).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds)) return '';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function generateShortCode(prefix: string, len = 6): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${prefix}-${out}`;
}
