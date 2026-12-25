# Security Specification: Shared Custom Catalog Links

## Data Invariants
1. Every document in `/customLinks/{linkId}` must have `id == linkId` matching `^custom-[a-zA-Z0-9_-]{4,64}$`.
2. Every `customUrl`, and any non-empty `bannerUrl` or `subtitleUrl`, must use `http://` or `https://` and stay within 2048 characters.
3. `catalogCategory` must belong to the fixed 11-category allowlist (`trending`, `aireels`, `movie`, `tv`, `kdrama`, `anime`, `action`, `horror`, `comedy`, `romance`, `top`).
4. Only signed-in users with `email_verified == true` may create, update, or delete documents in `/customLinks/{linkId}`.
5. `createdByUid` must equal `request.auth.uid` on create and remain immutable on update.
6. `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` (on update) must equal `request.time`.
7. Public reads (`get` / `list`) are restricted to documents where `resource.data.isPublic == true`.
8. `/admins/{adminUid}` is strictly read-only for the matching user (`request.auth.uid == adminUid`) and never writable from client SDKs.

## Dirty Dozen Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated Create**: Create `/customLinks/custom-abcd1234` with `request.auth == null`.
2. **Unverified Email Create**: Create with `email_verified: false` (including spoofed admin email).
3. **Identity Spoofing**: Create with `createdByUid: "someone-else"` != `request.auth.uid`.
4. **Shadow Ghost Field**: Create including extra field `isAdmin: true` or `verified: true`.
5. **Poisoned Document ID**: Create `/customLinks/../../evil` or 200-char ID.
6. **JavaScript Scheme Injection**: Create with `customUrl: "javascript:alert(1)"` or `bannerUrl: "data:text/html,<script>"`.
7. **Invalid Category**: Create with `catalogCategory: "unlisted"`.
8. **Forged Timestamp**: Create with client-supplied `createdAt: "2020-01-01T00:00:00Z"` != `request.time`.
9. **Oversized Title / URL**: Create with `title` length 200 (>140) or `customUrl` length 2500 (>2048).
10. **Non-Owner Delete/Update**: Authenticated non-admin user tries to delete or update another user's link.
11. **Immutable Field Mutation**: Owner tries to modify `createdByUid`, `id`, `isPublic`, or `createdAt` on update.
12. **Admin Escalation**: Authenticated user tries to write `/admins/{uid}` (`{ enabled: true }`).
