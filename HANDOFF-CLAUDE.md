# KidsCam Secure handoff

This file is the shared continuation note for Claude Code and other contributors.

## Current checkout

- Repository: `nguyenbahoa20-dotcom/KIDS-CAM-SECURE`
- Branch: `codex/mvp-app-hardening` (draft PR #3 targets `mvp-app`; do not merge to `main` without review)
- Worktree: `C:\Users\HP\Documents\Codex\2026-10-10\toi\work\KIDS-CAM-SECURE-mvp-hardening`
- No camera passwords, invitation tokens, or `.env` contents belong in this file, Git, or chat.

## Changes in this handoff

- Fixed the go2rtc stream cleanup query to use the `src` alias parameter and improved safe camera-connect failure messages.
- Added camera connection editing. It creates a separate new stream, probes for an MP4 response, updates the camera row only after the new source responds, then removes the old alias. A failed probe leaves the old camera source in place. Camera credentials are never read back into the UI or stored in the app database.
- Added parent access expiration (`users.access_expires_at`), default invitation duration of one year, presets (90 days, 1 year, 3 years, no expiry), and a custom expiration date.
- Added admin editing of parent name, expiry, and child ACLs, plus explicit confirmation before reactivating a disabled account. Disabled-email invite attempts now explain that the existing account must be edited instead of inviting a duplicate.
- Hardened reactivation feedback: the parent update endpoint returns the persisted status from `UPDATE ... RETURNING`; the UI refuses to show success/close the editor unless the server confirms the expected status, and immediately updates the local parent row before refreshing the rest of the dashboard.
- Enforced expiry at login, on authenticated requests, and for already-open camera streams.
- Updated deployment and Windows pilot guidance. `schema.sql` adds the new column idempotently; run `npm run db:init` during deployment before starting the updated server.

## Verification and deployment state

- `npm run build`: passed.
- `npm run lint`: passed.
- `git diff --check`: passed.
- Automated test suite was not run in this handoff.
- The current installed portal at `localhost:32001` was not migrated or restarted. A previous local camera-add path was confirmed on the Windows gateway, but these new edit/expiry flows still need end-to-end verification after deploying the branch and applying the schema.

## Suggested next work

1. Review the new camera replacement and parent reactivation flows for transaction and concurrency edge cases.
2. Add safe database-backed tests for parent expiry, disabled-account handling, and camera update rollback; use only the dedicated `_test` database safeguards.
3. Apply `npm run db:init` to the intended pilot database, restart the correct app process, and verify one child-free camera plus parent ACL behavior before any real parent access.
4. Keep the draft PR and pilot restricted; do not enable public access, parent distribution, or real child footage until the separate production-readiness controls are completed.
