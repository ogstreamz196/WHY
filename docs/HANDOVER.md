# Handover notes

This is where Why? stands as of 1 December 2026, written so the next person (or Claude session) can pick it up. Read `AGENTS.md` first; its rules apply to every change.

## How the project fits together

Why? is one TanStack Start website with a Supabase backend. The Android and iOS apps in `mobile/` are Capacitor shells that load the live site, so a web change reaches all three without a store release. Only changes inside `mobile/` need a new app build.

The main branch syncs with Lovable. Never force-push or rewrite pushed history on it. Database changes live in `supabase/migrations/` and are applied through Lovable (the owner approves them there). `drizzle/migrations/` holds copies of the same changes for other tooling.

Other docs: `docs/ADULT_MODE.md` (18+ mode, website only), `docs/WHY_PLUS.md` (the only thing sold, and how purchases work), `docs/AVATARS.md`, `docs/SEO.md`.

## Recent work (October to December 2026)

- First visit made calmer: the birthday is a card at the top of the home page, not a pop-up; the backup-email prompt waits a day; the install bar is slim and appears later.
- Accounts: usernames are stored in `profiles`, so username sign-in survives adding a backup email. Under-13 accounts are blocked. Sign-in redirects only go to pages on this site.
- Fair play: coins for discoveries are paid once per real fact (`first_discoveries`), quiz points are scored and timed on the server, the chain coin cap is enforced in `claim_chain_layer_reward`, mission tasks are checked from server records, and avatars or status messages can only change through `updateMyProfile`.
- Daily Challenge follows the account, not the device, for signed-in players.
- Payments: the Paddle webhook stores the subscription's real state fetched from Paddle; Plus is hidden in app builds that can't sell it.
- Privacy policy updated on 20 October 2026 (guest progress on device, Google Sheets backup).
- Both database updates (usernames, fair play) have been applied on Lovable Cloud.

## Hosting outside Lovable (optional, merged but switched off)

An earlier session prepared Why? to run against the OGSTREAMZ HUB Supabase project (`supabase/hub/why_schema.sql`, `src/integrations/supabase/schema.ts`). Nothing changes on Lovable Cloud: it only takes effect when `VITE_SUPABASE_DB_SCHEMA` and `SUPABASE_DB_SCHEMA` are set to `why`.

The hub schema was copied on 21 November, before the fair-play update. It is missing `first_discoveries`, `quiz_question_serves`, `claim_chain_layer_reward` and the `guard_profile_server_fields` trigger from `supabase/migrations/20261020000000_fair_play.sql`. The code falls back to the older checks without them, but apply that migration to the `why` schema before relying on the hub.

## Known gaps worth doing next

- Quizzes still send all answer choices when the quiz starts, so a player could read them before the timer begins. Sending choices only when a question is revealed would close this.
- The "Follow a chain" mission task counts three chain layers claimed today, not three layers in one chain, because reward tickets don't record their depth.
- The equipped theme is saved only on the device, so on a shared device a signed-in player's theme stays selected for the next guest.
- The Collections section on the Favourites page is hidden because it was never finished (server functions exist in `chains.functions.ts`).

## Working on the code

- `npm install`, then `npx tsc --noEmit -p .`, `npx vitest run` and `npm run build`. All pass on main.
- Vitest prints "The animation was canceled" errors from framer-motion in a few test files. The tests still pass; this noise was already there.
- The dev server and the build regenerate `src/routeTree.gen.ts` with lines in a different order. Discard that change (`git checkout src/routeTree.gen.ts`) unless you added a route.
- A few files have older `no-explicit-any` lint errors (`backup.server.ts`, `plus.server.ts`, the Paddle webhook).

## In progress (24 December 2026)

- Visual/UX: home question control touch targets, visible focus and category arrow visibility. Branch `design/why-home-touch-accessibility`; reserved `src/components/WhyHome.tsx`, `src/components/FeedbackToggles.tsx`, `src/components/BottomNav.tsx`, `src/components/DailyChallenge.tsx` `tests/visual/why-home-targets.mjs`, `tests/visual/why-mock-backend.py`, `.github/workflows/why-home-accessibility.yml` and this handover. Verification-only public hosted job, no secrets. No learning/gameplay, AI, rewards, auth, billing, backend, native or deployment changes. Remove this entry after checked merge.
