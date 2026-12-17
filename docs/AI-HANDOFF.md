# KidsCam — handoff for the next AI session

## Start here

Read `README.md`, then `docs/PRODUCT-REQUIREMENTS.md`, `docs/DEMO-SCOPE.md`, `docs/ARCHITECTURE-PILOT.md`, and `docs/SECURITY-REVIEW.md` before changing product behavior or deployment security.

The user asked that substantial app changes be discussed and critically reviewed before implementation. First present the problem, options, failure modes, and a recommended decision; then implement and provide a reviewable test build.

## Product goal

Build a school-managed CCTV portal for roughly 50–100 parents. School staff manage cameras and accounts, assign camera-level access, and parents view authorized streams remotely over HTTPS without VPN. Cameras stay on the school's private network; never expose RTSP/ONVIF or camera credentials to the public Internet.

## Repository map

- `index.html`, `src/`: visual-only SPA demonstration. It has no real authentication or video.
- `server/`: self-hosted portal/API and deployment scaffolding.
- `windows-app/`: Windows local camera gateway/viewer pilot.
- `pilot-gateway/`: older Docker gateway path; reference/migration only.
- `docs/`: requirements, architecture, demo scope, security review, and this handoff.

## Current local portal profile

`server/compose.local.yaml` is a local control-plane demo. It publishes only Caddy at `127.0.0.1:8088`; API and PostgreSQL have no host ports and use an internal backend network. `MEDIA_ADAPTER_ENABLED=false`; there is no MediaMTX, RTSP, video, or parent Internet sharing in this profile. The camera rows are names for access-control workflow practice, not live sources.

On Windows, start Docker Desktop, then from `server/` run `.\Start-Portal-Local.ps1`. Stop it with `.\Stop-Portal-Local.ps1`. `.env.local` and `.portal-local-admin.txt` are machine-local ignored files; never add them to Git or paste their values into chat. Local startup and health were verified on the user's Windows PC; this does not verify remote streaming or production deployment.

## Next engineering priority

Do not begin multi-camera gateway work yet. First complete one camera end-to-end on a school-controlled Linux staging host: gateway outbound connection, HTTPS/media negotiation, parent login and identity verification, camera ACL, time-window enforcement, revoke behavior, and audit. Use adult-only test footage with audio disabled. Only expand to multiple cameras after that path passes review.

Before any production or public CCTV deployment, resolve the release blockers in `docs/SECURITY-REVIEW.md` and verify privacy/legal requirements with the school. Never use real child footage in development or public demos.

## Git hygiene

Local secrets and build caches are ignored. Generated `release-candidate/` installers and ZIPs are intentionally excluded from source commits; several exceed GitHub's 100 MB per-file limit. Keep source and docs in Git; publish installers as release assets or another approved artifact store when requested.
