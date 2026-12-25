# Security Specification — Kindred Paws

## 1. Data Invariants
1. **No Self-Approval**: A user cannot create or update their own `profiles/{uid}` with `verificationStatus: 'approved'`, `membershipTier: 'plus'|'priority'`, or `accountStatus: 'suspended'`. Only an admin can grant verification approval, modify membership tier, or suspend/restore accounts.
2. **Age Gate**: Every profile requires `ageConfirmed == true` and `age >= 18 && age <= 100`.
3. **PII Isolation**: Emails, phone numbers, dates of birth, emergency contacts, and government ID last-4 digits are stored exclusively in `/userPrivate/{uid}` and `/verifications/{uid}` and are readable only by the owning user or an admin.
4. **Master Gate on Chat**: Reading or writing `/matches/{matchId}/messages/{messageId}` requires membership (`userAId` or `userBId`) on the parent `/matches/{matchId}` document (or admin).
5. **Payment Integrity**: Non-admin users can only create `payments/{paymentId}` with `status == 'pending'`, `userId == request.auth.uid`, and `amountCents` matching an existing active service price (`get(/databases/$(database)/documents/services/$(incoming().serviceId)).data.priceCents`).
6. **Email Spoofing Guard**: Admin privileges via bootstrapped email (`obomobwane@gmail.com`) strictly require `request.auth.token.email_verified == true`.
7. **Temporal Integrity**: `createdAt` and `updatedAt` fields must equal `request.time`.
8. **Immutable Ownership**: `userId`, `ownerId`, `fromUserId`, `senderId`, `proposerId`, `reporterId`, and `createdAt` cannot be modified after creation.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Approved Profile**: User creates `/profiles/u1` with `verificationStatus: "approved"` -> `PERMISSION_DENIED`.
2. **Underage Profile**: User creates `/profiles/u1` with `age: 16` -> `PERMISSION_DENIED`.
3. **Shadow Ghost Field**: User updates `/profiles/u1` adding `isAdmin: true` -> `PERMISSION_DENIED`.
4. **Spoofed Admin Email**: Token has `email: "obomobwane@gmail.com"` with `email_verified: false` -> `PERMISSION_DENIED`.
5. **Cross-User PII Read**: User `u2` reads `/userPrivate/u1` -> `PERMISSION_DENIED`.
6. **Self-Approved Verification**: User updates `/verifications/u1` setting `status: "approved"` -> `PERMISSION_DENIED`.
7. **Price Tampering**: User creates `/payments/p1` with `amountCents: 1` for a `$19.99` service -> `PERMISSION_DENIED`.
8. **Non-Member Chat Injection**: User `u3` creates `/matches/u1_u2/messages/m1` -> `PERMISSION_DENIED`.
9. **Identity Spoofing on Swipe**: User `u1` creates `/swipes/u2_u3` with `fromUserId: "u2"` -> `PERMISSION_DENIED`.
10. **ID Poisoning**: User creates document with 1500-char ID or invalid characters `../bad` -> `PERMISSION_DENIED`.
11. **Report Status Hijack**: Reporter updates `/reports/r1` to `status: "resolved"` -> `PERMISSION_DENIED`.
12. **Client-Forged Timestamp**: User creates `/swipes/u1_u2` with `createdAt: "2099-01-01T00:00:00Z"` -> `PERMISSION_DENIED`.

## 3. Master Relationship Map
- `/profiles/{userId}` — Public discovery record owned by `userId`.
- `/userPrivate/{userId}` — Private PII owned by `userId`.
- `/verifications/{userId}` — Verification request owned by `userId`, reviewed by admin.
- `/swipes/{swipeId}` — Derived from `fromUserId` (creator) and `toUserId` (must exist in `/profiles`).
- `/matches/{matchId}` — Shared between `userAId` and `userBId` (sorted UID pair).
- `/matches/{matchId}/messages/{messageId}` — Child of `/matches/{matchId}`; access gated via `get()` on parent match.
- `/playdates/{playdateId}` — Child workflow linked to `matchId` between `proposerId` and `participantId`.
- `/services/{serviceId}` — Admin-managed catalog; active items readable by signed-in users.
- `/payments/{paymentId}` — Owned by `userId`, validated against `/services/{serviceId}` price, transitioned by admin.
- `/reports/{reportId}` — Submitted by `reporterId`, resolved by admin.
- `/blocks/{blockId}` — Owned by `blockerId`.
