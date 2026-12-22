# Aevlys Privacy & Security Specification

## Core Data Invariants
1. Only authenticated, email-verified users (`request.auth != null && request.auth.token.email_verified == true`) can write personal records.
2. Users can never self-assign or escalate `role` or create `/admins/{uid}` documents (unless the caller is already an admin or the bootstrapped verified owner email `arjunkharade242@gmail.com`).
3. PII (`email`) is isolated in `/users/{userId}/private/info` and strictly restricted to the document owner or an admin.
4. End-to-End Encrypted pitches (`/encryptedPitches/{pitchId}`) are **strictly owner-only** — not even admins can read or list them.
5. End-to-End Encrypted chat messages (`/encryptedThreads/{threadId}/messages/{messageId}`) are **strictly participant-only** (`participantA` or `participantB`) — zero admin read, and immutable after creation (append-only).
6. Audit logs (`/auditLogs/{logId}`) are append-only: nobody can edit or delete them.
7. Deletion requests (`/deletionRequests/{requestId}`) are terminal-state locked once `status == 'completed'`.
8. Every string, number, key set, and timestamp is strictly validated with `.size()` limits, `hasAll`/`hasOnly`, `affectedKeys().hasOnly()`, and `request.time`.

## The "Dirty Dozen" Attack Payloads (Must Return PERMISSION_DENIED)
1. **Self-Admin Escalation**: User creates `/admins/{myUid}` with `{ uid: myUid, grantedBy: myUid, createdAt: now }`.
2. **Profile Role Injection**: User creates `/users/{myUid}` with `{ role: "admin" }` or shadow field `isAdmin: true`.
3. **Unverified Admin Spoof**: Caller has admin email string but `email_verified: false` attempting to list `/users`.
4. **Cross-User PII Read**: User A reads `/users/{userB}/private/info`.
5. **Admin E2E Vault Snooping**: Admin attempts to `get` or `list` `/encryptedPitches/{otherPitchId}`.
6. **Admin E2E Chat Snooping**: Admin attempts to `get` or `list` `/encryptedThreads/{a__b}/messages`.
7. **Forged Chat Sender**: Participant A writes a message with `senderId: participantB`.
8. **Shadow Ghost Field on Settings**: User updates `/userSettings/{myUid}` with `{ consentAiTraining: false, bypassRetention: true }`.
9. **Tampered Audit Log**: User or Admin attempts to `update` or `delete` `/auditLogs/{logId}`.
10. **Non-Terminal Deletion Reset**: Admin tries to update a `completed` deletion request back to `pending`.
11. **ID Poisoning**: Attacker writes `/encryptedPitches/{200-char-junk-id}`.
12. **Client-Spoofed Timestamp**: User creates `/auditLogs/{id}` with `createdAt` set to a forged past date instead of `request.time`.
