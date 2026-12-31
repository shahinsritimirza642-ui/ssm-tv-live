# SSM TV Security Specification

## 1. Data Invariants
1. Public catalog collections (`countries`, `categories`, `channels`, `stream_servers`, `app_settings`) are publicly readable so visitors can browse channels and watch authorized streams, and writable **only** by verified administrators.
2. User profiles (`/users/{userId}`) contain PII (`email`) and are strictly readable only by the profile owner or a verified admin. Users can never self-assign `role: "admin"` or modify `role`/`status` fields.
3. Administrator access (`/admins/{adminId}`) requires either an existing verified admin record OR the bootstrapped owner email `shahinsmritemirza642@gmail.com` with `email_verified == true`.
4. User-owned interaction collections (`favorites`, `watch_history`) strictly require `userId == request.auth.uid` on `get`, `list`, `create`, `update`, and `delete`.
5. Broken stream reports (`reports`) require an authenticated verified user on `create` with `reporterId == request.auth.uid` and `status == 'open'`. Only admins can list all reports or mutate `status`/`adminNote`; reporters may only read their own reports.
6. All document IDs must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters (180 for composite `uid_channelId` IDs).
7. Every string field enforces strict `.size()` bounds. No shadow/ghost keys are allowed on `create`, and every `update` enforces `affectedKeys().hasOnly(...)` inside an action-based update pattern.
8. Server timestamps (`request.time`) are strictly enforced on `createdAt` (create) and `updatedAt` (create & update). `createdAt`, `uid`, `userId`, and `reporterId` are immutable after creation.
9. The `stream_servers` collection enforces `serverSlot` in `[1, 5]` and validates URL schemes against `http://` or `https://` when non-empty.
10. Reports transition out of `open`/`reviewing` into terminal states `resolved`/`dismissed`; non-admin mutations are blocked.

## 2. The "Dirty Dozen" Attack Payloads
1. **Self-Admin Escalation on Signup**: Regular user writes `/users/u1` with `{ role: "admin" }`. -> **DENIED**
2. **Email Spoofing Admin Bypass**: Token has `email: "shahinsmritemirza642@gmail.com"` with `email_verified: false` writing `/channels/ch1`. -> **DENIED**
3. **Shadow Field Injection on Channel**: Non-admin or admin writes `/channels/ch1` with extra field `isHacked: true`. -> **DENIED**
4. **PII Cross-User Read**: User A reads `/users/userB`. -> **DENIED**
5. **Unbounded ID Poisoning**: Attacker creates `/countries/<150-char string>`. -> **DENIED**
6. **Unauthorized Catalog Mutation**: Signed-in non-admin creates/updates/deletes `/channels/btv` or `/stream_servers/btv_s1`. -> **DENIED**
7. **Favorite Ownership Spoofing**: User A creates `/favorites/userB_btv` with `userId: "userB"`. -> **DENIED**
8. **Blanket List Query on History**: User A queries `/watch_history` without filtering `userId == userA.uid`. -> **DENIED**
9. **Report Status Forgery**: Regular user submits `/reports/r1` with `status: "resolved"`. -> **DENIED**
10. **Value Poisoning on Stream Server**: Write `/stream_servers/s1` with `serverSlot: 99` or `streamUrl: "javascript:alert(1)"`. -> **DENIED**
11. **Timestamp Backdating**: User creates `/reports/r1` with client-forged `createdAt` instead of `request.time`. -> **DENIED**
12. **App Settings Tampering**: Non-admin updates `/app_settings/global` with fake `appName` or `privacyPolicy`. -> **DENIED**
