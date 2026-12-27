# P-21 Phase 4 Audit Record

## Archive completeness

| Archive | ZIP entries | Regular files | Directory entries |
|---|---:|---:|---:|
| Phase 2 | 64 | 41 | 23 |
| Phase 3 | 45 | 45 | 0 |

Exact regular-file comparison: **0 Phase 2 files dropped**. All 41 Phase 2 files are present in Phase 3, including `supabase/schema.sql`, `PHASE2_SUPABASE_MIGRATION.md`, `.env.example`, `vercel.json`, guest auth, matchmaking cancel, profile, service worker, all API routes, and source modules.

Phase 3 added four files relative to Phase 2:

- `src/lib/offline-persistence.ts`
- `public/icons/p21-192.svg`
- `public/icons/p21-512.svg`
- `p21-phase3-test-output.txt` (a report artifact, not application source)

The final production ZIP intentionally excludes `p21-phase3-test-output.txt` because the final test log is delivered separately, and excludes `tsconfig.tsbuildinfo` because it is a generated TypeScript incremental-build cache. It adds `DEPLOYMENT_GUIDE.md`, `PHASE4_AUDIT.md`, `public/icons/p21-192.png`, `public/icons/p21-512.png`, and `public/icons/apple-touch-icon.png`. Final archive: 48 regular files.

## Static audit

- 25 TypeScript/TSX source files scanned.
- 49 relative and `@/` alias imports resolved; no unresolved local imports found.
- Environment references match `.env.example`; `NODE_ENV` is the framework-provided built-in and is intentionally not declared there.
- Server-only guards are present in `store.ts`, `auth.ts`, `dictionary.ts`, and `rate-limit.ts`.
- Browser APIs (`window`, `document`, `navigator`, `localStorage`) are used from client effects or interaction handlers, not during initial render.
- The countdown previously calculated `Date.now()` in a render-time memo. It now updates a clock state from an effect and derives the displayed countdown from that state, avoiding a server/client clock mismatch during hydration.
- Forbidden legacy-term scan returned zero matches.
- Manifest JSON parses; PNG dimensions verified as 192×192, 512×512, and 180×180 Apple touch icon. Soft Linen colors verified as `#F6F5F0` and `#2F6F62`.

## Verification boundary

`node --test tests/engine.test.mjs`: 15 passed, 0 failed.

A full Next.js production build could not be run in this environment: `npm install --no-audit --no-fund` timed out before dependencies were installed, and `npm run build` then reported `next: not found`. This is not a build pass. Complete the build in a network-enabled environment using the commands in `DEPLOYMENT_GUIDE.md` before deployment.
