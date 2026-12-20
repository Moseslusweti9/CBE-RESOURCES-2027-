# CBE RESOURCE — Security Specification (Phase 0)

## 1. Data Invariants
1. **Default-Deny Catch-All**: Every path not explicitly matched under `/databases/{database}/documents` is denied for both reads and writes.
2. **User PII Isolation (`/users/{userId}`)**: User profiles contain `email` and are readable (`get`) only by the owning user (`request.auth.uid == userId`) or a verified System Owner (`isAdmin()`). Non-admins cannot `list` `/users`.
3. **No Self-Assigned Admin Role**: On `/users/{userId}` creation, non-admins can only register with `role` in `['teacher', 'learner']` and cannot escalate `role` to `'admin'` on update.
4. **System Owner Exclusivity (`/resources/{resourceId}`, `/admins/{userId}`)**: Only verified System Owners (`isAdmin()`, verified via `/admins/{uid}` or `request.auth.token.email == 'moseslusweti9@gmail.com' && request.auth.token.email_verified == true`) can create, update, or delete curriculum resources, assessments, or admin records.
5. **Draft Ownership (`/teacherDrafts/{draftId}`)**: Teacher drafts require `ownerId == request.auth.uid` on creation, preserve `ownerId`, `toolType`, and `createdAt` as immutable, and forbid non-admins from reading, listing, modifying, or deleting another user's drafts.
6. **Terminal State Locking**: Once a `CurriculumResource` reaches `status == 'archived'` or a `TeacherDraft` reaches `status == 'finalized'`, non-admin updates are blocked.
7. **Temporal & Key Strictness**: All documents require exact key allowlists (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update), server timestamps (`request.time`), string length bounds, and regex-validated document IDs (`^[a-zA-Z0-9_\\-]+$`).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Assigned Admin Privilege Escalation**: User creates `/users/attackerUid` with `{ role: 'admin', ... }`. Expected: `PERMISSION_DENIED`.
2. **Role Escalation via Profile Update**: Existing teacher updates `/users/teacherUid` changing `role` to `'admin'`. Expected: `PERMISSION_DENIED`.
3. **PII Blanket Read / List**: Authenticated teacher calls `getDoc('/users/otherUid')` or `getDocs(collection(db, 'users'))`. Expected: `PERMISSION_DENIED`.
4. **Unverified EmailSpoof Admin**: User with unverified email token (`email_verified: false`) matching owner email attempts to write `/resources/r1`. Expected: `PERMISSION_DENIED`.
5. **Non-Admin Curriculum Injection**: Regular teacher attempts to `setDoc('/resources/r1', ...)` to publish a resource or assessment. Expected: `PERMISSION_DENIED`.
6. **Shadow Ghost Field Injection**: Teacher creates `/teacherDrafts/d1` including extra field `isApproved: true`. Expected: `PERMISSION_DENIED`.
7. **Identity Spoofing on Draft Create**: Teacher A creates `/teacherDrafts/d1` with `ownerId: 'teacherB'`. Expected: `PERMISSION_DENIED`.
8. **Cross-User Draft Read/List Scraping**: Teacher A attempts `getDoc('/teacherDrafts/teacherBDraft')` or `getDocs(collection(db, 'teacherDrafts'))` without `where('ownerId', '==', teacherA)`. Expected: `PERMISSION_DENIED`.
9. **Terminal State Bypass**: Teacher attempts to edit `topic` on `/teacherDrafts/d1` after `status` is `'finalized'`. Expected: `PERMISSION_DENIED`.
10. **Immortal Timestamp Tampering**: Client submits `createdAt: new Date(0)` instead of `serverTimestamp()` or attempts to mutate `createdAt` during update. Expected: `PERMISSION_DENIED`.
11. **ID Poisoning / Oversized String Attack**: Attacker uses a 2KB document ID or sends a 50KB `outline` / `title` string. Expected: `PERMISSION_DENIED`.
12. **Immutable Field Swap**: Teacher updates `/teacherDrafts/d1` attempting to change `toolType` from `'schemes'` to `'lessons'` or `ownerId` to another user. Expected: `PERMISSION_DENIED`.
