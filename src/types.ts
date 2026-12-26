import { Timestamp } from 'firebase/firestore';

export type Gender = 'woman' | 'man' | 'non-binary';
export type LookingFor = 'everyone' | 'women' | 'men';
export type PetSpecies = 'dog' | 'cat' | 'rabbit' | 'bird' | 'other';
export type VerificationStatus = 'unverified' | 'pending' | 'approved' | 'rejected';
export type AccountStatus = 'active' | 'suspended';
export type MembershipTier = 'free' | 'plus' | 'priority';
export type IdType = 'passport' | 'drivers_license' | 'national_id';
export type SwipeAction = 'like' | 'pass' | 'super';
export type MatchStatus = 'active' | 'unmatched' | 'blocked';
export type MessageType = 'text' | 'playdate_invite' | 'system';
export type PlaydateStatus = 'proposed' | 'accepted' | 'declined' | 'cancelled' | 'completed';
export type ServiceCategory = 'membership' | 'verification' | 'playdate_pass' | 'safety';
export type BillingCycle = 'once' | 'monthly' | 'yearly';
export type PaymentMethod = 'mpesa' | 'voucher';
export type PaymentStatus = 'pending' | 'completed' | 'failed' | 'cancelled' | 'refunded' | 'disputed';
export type ReportCategory =
  | 'inappropriate_photo'
  | 'fake_profile'
  | 'harassment'
  | 'unsafe_playdate'
  | 'payment_dispute'
  | 'other';
export type ReportStatus = 'open' | 'investigating' | 'resolved' | 'dismissed';

export interface Profile {
  userId: string;
  displayName: string;
  age: number;
  ageConfirmed: boolean;
  gender: Gender;
  lookingFor: LookingFor;
  city: string;
  neighborhood?: string;
  preferredTimes: string;
  favoriteSpot?: string;
  bio: string;
  primaryPhotoUrl: string;
  coverPhotoUrl?: string;
  petName: string;
  petSpecies: PetSpecies;
  petBreed: string;
  petAge: string;
  petPersonality: string[];
  petBio?: string;
  petVaccinated: boolean;
  verificationStatus: VerificationStatus;
  accountStatus: AccountStatus;
  membershipTier: MembershipTier;
  isSampleProfile: boolean;
  isSupport?: boolean;
  lastActiveAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserPrivate {
  userId: string;
  email: string;
  dateOfBirth: string;
  phone?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  updatedAt?: Timestamp;
}

export interface ContactCard {
  userId: string;
  phone: string;
  updatedAt?: Timestamp;
}

export interface Verification {
  userId: string;
  displayName: string;
  gender: Gender;
  idType: IdType;
  idLast4: string;
  poseCode: string;
  petPhotoConfirmed: boolean;
  ageConfirmed: boolean;
  safetyPledgeAccepted: boolean;
  selfiePhotoUrl?: string;
  notes?: string;
  detectedFullName?: string;
  detectedDob?: string;
  detectedAge?: number;
  idScanConfidence?: 'high' | 'medium' | 'low';
  idNameMatches?: boolean;
  idAgeVerified?: boolean;
  status: 'pending' | 'approved' | 'rejected';
  adminNote?: string;
  submittedAt?: Timestamp;
  reviewedBy?: string;
}

export interface Swipe {
  fromUserId: string;
  toUserId: string;
  action: SwipeAction;
  createdAt?: Timestamp;
}

export interface Match {
  matchId: string;
  userAId: string;
  userBId: string;
  userAName: string;
  userBName: string;
  userAPhoto: string;
  userBPhoto: string;
  userAPet: string;
  userBPet: string;
  lastMessage: string;
  lastMessageAt?: Timestamp;
  status: MatchStatus;
  createdAt?: Timestamp;
}

export interface Message {
  id: string;
  matchId: string;
  senderId: string;
  senderName: string;
  text: string;
  messageType: MessageType;
  playdateId?: string;
  createdAt?: Timestamp;
}

export interface Playdate {
  playdateId: string;
  matchId: string;
  proposerId: string;
  participantId: string;
  location: string;
  scheduledDate: string;
  scheduledTime: string;
  notes?: string;
  status: PlaydateStatus;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ServiceOffering {
  serviceId: string;
  name: string;
  category: ServiceCategory;
  priceCents: number;
  billingCycle: BillingCycle;
  description: string;
  features: string[];
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Payment {
  paymentId: string;
  userId: string;
  userDisplayName: string;
  serviceId: string;
  serviceName: string;
  amountCents: number;
  currency: 'KES' | 'USD';
  paymentMethod: PaymentMethod;
  mpesaPhone?: string;
  mpesaReceipt?: string;
  voucherCode?: string;
  originalAmountKes?: number;
  discountKes?: number;
  referenceCode: string;
  status: PaymentStatus;
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type VoucherDiscountType = 'percent' | 'fixed_kes' | 'free_unlock';
export type VoucherScope = 'all' | 'chat_unlock' | 'service' | 'package';

export interface Voucher {
  voucherId: string;
  code: string;
  discountType: VoucherDiscountType;
  discountValue: number;
  maxUses: number;
  usedCount: number;
  appliesTo: VoucherScope;
  description?: string;
  active: boolean;
  expiresAt?: Timestamp;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ChatUnlockStatus = 'active' | 'revoked';

export interface ChatUnlock {
  unlockId: string;
  buyerId: string;
  buyerName: string;
  targetUserId: string;
  targetName: string;
  targetPhoto: string;
  amountKes: number;
  currency: 'KES';
  mpesaPhone: string;
  mpesaReceipt: string;
  status: ChatUnlockStatus;
  adminNote?: string;
  createdAt?: Timestamp;
  expiresAt?: Timestamp;
}

export interface SafetyReport {
  reportId: string;
  reporterId: string;
  reporterName: string;
  reportedUserId: string;
  reportedUserName: string;
  category: ReportCategory;
  details: string;
  status: ReportStatus;
  adminResolution?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type BookingType = 'playdate' | 'coffee_walk' | 'hosted_meetup';
export type BookingStatus = 'pending' | 'accepted' | 'declined' | 'cancelled' | 'completed';

export type PostMediaType = 'photo' | 'video';

export interface PhotoPost {
  postId: string;
  authorId: string;
  authorName: string;
  authorPhoto: string;
  authorVerified: boolean;
  photoUrl: string;
  mediaType?: PostMediaType;
  videoUrl?: string;
  thumbnailUrl?: string;
  durationSec?: number;
  caption: string;
  petTag?: string;
  location?: string;
  visibility: 'public' | 'hidden';
  likesCount: number;
  commentsCount: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Story {
  storyId: string;
  authorId: string;
  authorName: string;
  authorPhoto: string;
  authorVerified: boolean;
  mediaType: PostMediaType;
  mediaUrl: string;
  caption?: string;
  petTag?: string;
  visibility: 'public' | 'hidden';
  viewsCount: number;
  createdAt?: Timestamp;
  expiresAt?: Timestamp;
}

export interface PostComment {
  commentId: string;
  postId: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt?: Timestamp;
}

export interface Booking {
  bookingId: string;
  requesterId: string;
  requesterName: string;
  hostUserId: string;
  hostName: string;
  hostPhoto: string;
  hostPet: string;
  location: string;
  scheduledDate: string;
  scheduledTime: string;
  bookingType: BookingType;
  feeCents: number;
  notes?: string;
  status: BookingStatus;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ServiceRequestStatus = 'open' | 'selected' | 'cancelled' | 'expired';
export type ServiceRequestTarget = 'women' | 'men' | 'everyone';
export type AvailabilityResponseStatus = 'available' | 'selected' | 'declined';

export interface ServiceRequest {
  requestId: string;
  requesterId: string;
  requesterName: string;
  requesterPhoto: string;
  requesterGender: Gender;
  targetGender: ServiceRequestTarget;
  serviceLabel: string;
  locationName: string;
  latitude: number;
  longitude: number;
  radiusKm: number;
  notes?: string;
  status: ServiceRequestStatus;
  selectedResponderId?: string;
  selectedResponderName?: string;
  createdAt?: Timestamp;
  expiresAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AvailabilityResponse {
  responderId: string;
  requestId: string;
  responderName: string;
  responderPhoto: string;
  responderGender: Gender;
  responderVerified: boolean;
  locationName: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  note?: string;
  status: AvailabilityResponseStatus;
  createdAt?: Timestamp;
}

export type AppView =
  | 'discover'
  | 'photos'
  | 'videos'
  | 'nearby'
  | 'matches'
  | 'services'
  | 'profile'
  | 'member_profile'
  | 'admin';
