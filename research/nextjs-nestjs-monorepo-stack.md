# Next.js (App Router) + NestJS Monorepo Tech Stack, Persistence, Auth, and Deployment Research

> Research report for `NzaHuy/oh-my-kno` — Ticket #16.
> Scope: Primary-source technical evaluation across **Phase 1 (MVP)**, **Phase 2 (AI BYOK streaming proxy & PDF highlights)**, and **Phase 3 (Spaced Repetition, Dashboard, full offline PWA)**.

---

## Executive Summary & Recommended Stack

| Layer | Recommended Choice | Key Primary-Source Rationale |
| :--- | :--- | :--- |
| **Monorepo** | **`pnpm workspaces` + Turborepo** | Minimal config (`turbo.json` + `pnpm-workspace.yaml`), wraps native `next build` / `nest build`, first-class `turbo prune --docker` and `pnpm deploy --prod` for lean containers. |
| **Shared Contracts** | **`packages/shared` (pure TS + Zod) + `nestjs-zod`** | Single source of truth for DTO validation, TypeScript types, and Quiz JSON/MD parser/validator across Next.js (ESM/bundler) and NestJS (CJS/SWC); dual-format build via `tsup` or `transpilePackages` + CJS build. |
| **Database & ORM** | **PostgreSQL 16+ + Drizzle ORM** | Native `.generatedAlwaysAs()` columns, `customType` for `tsvector`, direct `sql` template tags for `WITH RECURSIVE` folder trees and Vietnamese `unaccent` + `pg_trgm` indexes without Prisma `Unsupported(...)` migration drift. |
| **PDF Object Storage** | **Cloudflare R2 (prod) + S3-compatible local container (dev)** | $0 egress, 10 GB free storage + 10M Class B reads/mo, native S3 presigned URLs, CORS `ExposeHeader` support for `Accept-Ranges` / `Content-Range` required by `pdfjs-dist`. Avoid MinIO for new production deployments due to AGPLv3 and community image retirement. |
| **Auth & Sessions** | **HTTP-only cookies + Refresh Token Rotation (or Better Auth + Argon2id) behind Same-Site BFF / Reverse Proxy** | Immune to XSS token theft (`HttpOnly`), avoids cross-origin `SameSite=None` pitfalls by sharing a registrable domain or proxying `/api/*`, hardened with `SameSite=Lax` + `Sec-Fetch-Site` Fetch Metadata checks + OWASP Argon2id parameters. |
| **Hosting** | **Managed Cloud (Phase 1 MVP: Vercel Hobby + Fly.io/Railway + Neon + R2) → Self-Hosted VPS (Caddy + Docker Compose + R2) when traffic/AI streaming scales** | Managed free/low-cost tiers enable fast Phase 1 shipping ($0–$10/mo), while a Singapore VPS (Hetzner/DO, ~$8–$24/mo) + Caddy (`flush_interval -1`) eliminates cold starts, proxy idle drops, and platform seat fees for Phase 2 SSE streaming. |
| **Testing** | **Vitest (all unit/integration) + `@testing-library/react` + `unplugin-swc` (NestJS) + Supertest + `@testcontainers/postgresql` + Playwright** | Unified runner across `apps/web`, `packages/shared`, and `apps/api`; `unplugin-swc` preserves `emitDecoratorMetadata` for NestJS DI; real PostgreSQL via Testcontainers verifies Vietnamese FTS and recursive queries; Playwright covers App Router async Server Components and mobile/desktop viewports. |

---

## 1. Monorepo Tooling & Next.js ↔ NestJS Interop

### 1.1 `pnpm workspaces` + Turborepo vs Nx

- **Turborepo** ([Turborepo Docs](https://turborepo.dev/docs), [Turborepo Next.js Guide](https://turbo.build/repo/docs/handbook/frameworks/nextjs)):
  - **Model**: Lightweight task runner and content-hashed build cache layered over `pnpm-workspace.yaml` and standard `package.json` scripts (`next build`, `nest build`).
  - **Configuration**: Single root `turbo.json` with `dependsOn: ["^build"]` so `packages/shared` builds before `apps/web` and `apps/api`.
  - **Remote caching**: Free on Vercel or self-hostable via open Remote Cache API.
- **Nx** ([Nx Docs](https://nx.dev)):
  - **Model**: Full build platform with first-party framework plugins (`@nx/next`, `@nx/nest`), code generators, dependency graph boundary lint rules, and Nx Cloud distributed task execution.
  - **Trade-off**: Stronger governance for large multi-team repos (10+ apps/services), but adds plugin version coupling (upgrading Next.js or NestJS often waits on `@nx/*` plugin alignment) and heavier workspace metadata (`nx.json` + inferred/explicit project configs).

**Recommendation**: **`pnpm workspaces` + Turborepo**. For a 2-app (`apps/web`, `apps/api`) + shared-packages monorepo, Turborepo avoids framework-plugin lock-in while delivering full incremental caching and workspace orchestration.

### 1.2 Sharing `packages/shared` Across Next.js (ESM/Bundler) and NestJS (CJS/SWC)

The core friction between Next.js and NestJS in a monorepo is module resolution and decorator metadata:
- **Next.js App Router** uses SWC/Turbopack with `"moduleResolution": "bundler"` and prefers ESM ([Next.js Architecture: Compiler](https://nextjs.org/docs/architecture/nextjs-compiler)). By default, Next.js does not transpile packages in `node_modules` or workspace symlinks unless listed in `transpilePackages` ([Next.js `transpilePackages` Docs](https://nextjs.org/docs/app/api-reference/config/next-config-js/transpilePackages)).
- **NestJS** relies on TypeScript legacy decorators (`experimentalDecorators: true`, `emitDecoratorMetadata: true`) and CommonJS by default, though its SWC builder (`nest build -b swc`) natively supports `decoratorMetadata: true` via `.swcrc` ([NestJS SWC Recipe](https://docs.nestjs.com/recipes/swc)). Note that SWC strips types without type-checking unless `--type-check` is passed, and does not rewrite `tsconfig.json` `paths` aliases at runtime without `tsconfig-paths`.

**Best-practice architecture for `packages/shared`**:
1. Keep `packages/shared` **decorator-free** (pure TypeScript: Zod schemas, inferred DTO types, domain constants, Quiz JSON/Markdown parser & validator). This prevents `reflect-metadata` and NestJS runtime dependencies from leaking into the Next.js browser bundle.
2. Build `packages/shared` to **dual ESM + CJS with `.d.ts` declarations** (e.g., via `tsup` with `format: ['esm', 'cjs']`, `dts: true`) and declare conditional `exports` in `packages/shared/package.json`:
   ```json
   {
     "name": "@oh-my-kno/shared",
     "main": "./dist/index.js",
     "module": "./dist/index.mjs",
     "types": "./dist/index.d.ts",
     "exports": {
       ".": {
         "types": "./dist/index.d.ts",
         "import": "./dist/index.mjs",
         "require": "./dist/index.js"
       }
     }
   }
   ```
   - NestJS (`apps/api`, CJS) resolves `require` cleanly with zero ESM interop errors.
   - Next.js (`apps/web`, ESM/bundler) resolves `import` cleanly; optionally add `transpilePackages: ['@oh-my-kno/shared']` in `next.config.ts` if using Just-in-Time TypeScript exports during local development.
3. Reference via `pnpm`'s `"@oh-my-kno/shared": "workspace:*"` protocol ([pnpm Workspaces](https://pnpm.io/workspaces)).

### 1.3 `nestjs-zod` vs OpenAPI Codegen (`@nestjs/swagger` + `openapi-typescript`)

| Dimension | `nestjs-zod` ([GitHub: BenLorantfy/nestjs-zod](https://github.com/BenLorantfy/nestjs-zod)) | `@nestjs/swagger` + `openapi-typescript` ([NestJS OpenAPI Docs](https://docs.nestjs.com/openapi/introduction)) |
| :--- | :--- | :--- |
| **Source of truth** | Zod schemas in `packages/shared` wrapped on the server via `createZodDto(schema)` + `ZodValidationPipe`. | Decorator-annotated NestJS DTO classes (`class-validator` + `@ApiProperty`) → OpenAPI JSON → generated TS types. |
| **Client-side validation** | **Immediate reuse**: React forms, offline PWA input checks, and Quiz JSON/MD parser share the exact same Zod schemas. | Requires duplicating validation rules on the frontend (OpenAPI codegen emits types, not runtime validators). |
| **Swagger/OpenAPI docs** | Supported via `nestjs-zod` OpenAPI patch/integration without manual `@ApiProperty()` boilerplate. | Native first-party NestJS support. |
| **Build-step coupling** | Zero codegen step between API and Web; types update live via workspace symlink. | Requires running/exporting the NestJS OpenAPI spec and regenerating client types in CI/dev. |

**Recommendation**: **`nestjs-zod` + shared Zod schemas in `packages/shared`** for Phase 1–3. Because `oh-my-kno` already needs runtime Zod validation on the frontend (for Quiz JSON/MD import validation and Phase 3 offline PWA mutations), sharing Zod schemas eliminates double maintenance while still allowing optional Swagger export via `nestjs-zod`.

### 1.4 Lean Docker & CI Builds: `turbo prune --docker` vs `pnpm deploy`

- **`turbo prune <app> --docker`** ([Turborepo Pruning Docs](https://turborepo.dev/docs/reference/prune)):
  - Emits `out/json/` (pruned `package.json` files), `out/pnpm-lock.yaml` (pruned lockfile), and `out/full/` (only source files in the target app's dependency graph).
  - Ideal for maximizing Docker layer caching (`COPY out/json/ .` + `pnpm install --frozen-lockfile` before copying source).
- **`pnpm deploy --filter=<app> --prod /prod/<app>`** ([pnpm `deploy` Docs](https://pnpm.io/cli/deploy), [pnpm Docker Guide](https://pnpm.io/docker)):
  - Requires `injectWorkspacePackages: true` in `pnpm-workspace.yaml` (pnpm v10+) for clean workspace package injection.
  - Produces a standalone, flattened production directory containing only production `node_modules` and built artifacts for `<app>`—no devDependencies or sibling workspace bloat.

**Recommendation**: Combine both in multi-stage Dockerfiles:
- **For `apps/web` (Next.js)**: `turbo prune web --docker` → `next build` with `output: 'standalone'` ([Next.js Standalone Output](https://nextjs.org/docs/app/api-reference/config/next-config-js/output)).
- **For `apps/api` (NestJS)**: `turbo prune api --docker` → `turbo build --filter=api...` → `pnpm deploy --filter=api --prod /prod/api` into a minimal `node:22-alpine` runner stage.

---

## 2. Database & ORM: PostgreSQL + Drizzle ORM vs Prisma ORM

### 2.1 Core ORM Comparison

| Capability | Drizzle ORM ([Drizzle Docs](https://orm.drizzle.team/docs/overview)) | Prisma ORM ([Prisma Docs](https://www.prisma.io/docs)) |
| :--- | :--- | :--- |
| **Schema & TS Inference** | Pure TypeScript (`pgTable`); native compile-time inference (`typeof table.$inferSelect`, `$inferInsert`) with no codegen step. | Proprietary DSL (`schema.prisma`); requires `prisma generate` after every schema change. |
| **Migrations** | `drizzle-kit generate` outputs plain SQL migration files; transparent, zero shadow-DB surprises. | `prisma migrate dev` diffs against a shadow database; struggles with custom SQL expressions/extensions. |
| **Generated Columns & `tsvector`** | First-class `.generatedAlwaysAs((): SQL => sql\`...\`)` and `customType<{ data: string }>({ dataType: () => 'tsvector' })` ([Drizzle Generated Columns](https://orm.drizzle.team/docs/generated-columns)). | No native support; requires `Unsupported("tsvector GENERATED ALWAYS AS ...")`, omits field from Prisma Client types, and causes shadow-DB drift ([Prisma Unsupported Types](https://www.prisma.io/docs/orm/prisma-schema/data-model/unsupported-database-features)). |
| **Query Control & Overhead** | Thin SQL-like query builder; predictable 1:1 SQL output and low memory footprint (beneficial on 512 MB–1 GB containers). | Higher runtime memory footprint (Rust/WASM query engine or driver adapters) and `$queryRaw` escape hatches for advanced Postgres features. |

### 2.2 Nested `Folder` Tree Queries

In PostgreSQL, hierarchical folders (`folders(id, parent_id, user_id, name)`) are queried via **Adjacency List + `WITH RECURSIVE` CTE** (or `ltree` for deep read-heavy trees):
- **Drizzle ORM** supports standard CTEs via `db.$with(...)` ([Drizzle CTE Docs](https://orm.drizzle.team/docs/select#with-clause)), and executes `WITH RECURSIVE` cleanly using parameterized `sql` template tags (`db.execute(sql\`WITH RECURSIVE ...\`)`), preserving SQL-injection safety and direct table/column references.
- **Prisma ORM** has no native recursive CTE query builder; nested folder subtrees require `prisma.$queryRaw` with manual TypeScript result casting.

### 2.3 Vietnamese Diacritic-Aware Full-Text Search (`unaccent` + `tsvector` + `pg_trgm`)

Primary-source PostgreSQL constraints ([PostgreSQL `unaccent` Docs](https://www.postgresql.org/docs/current/unaccent.html), [PostgreSQL `pg_trgm` Docs](https://www.postgresql.org/docs/current/pgtrgm.html), [PostgreSQL Function Volatility](https://www.postgresql.org/docs/current/sql-createfunction.html#SQL-CREATEFUNCTION-VOLATILITY)):

1. **Why `unaccent()` cannot be indexed directly**: PostgreSQL marks `unaccent()` as `STABLE` (not `IMMUTABLE`) because its rules file can be modified externally. Expression indexes and `GENERATED ALWAYS AS (...) STORED` columns strictly require `IMMUTABLE` functions.
2. **Vietnamese `đ` / `Đ` gap**: PostgreSQL's default `unaccent.rules` does not comprehensively map Vietnamese `đ`/`Đ` and all stacked vowel diacritics (e.g., `ấ`, `ệ`, `ộ`, `ử`) across all Postgres builds.
   - **Self-hosted Postgres**: Custom `vietnamese.rules` in `tsearch_data/` + `CREATE TEXT SEARCH DICTIONARY vietnamese_unaccent (TEMPLATE = unaccent, RULES = 'vietnamese');`.
   - **Managed Postgres (Neon / Supabase) where `tsearch_data/` is read-only**: Create a portable `IMMUTABLE STRICT` SQL/PLpgSQL wrapper (e.g., `f_unaccent_vi(text)` using `translate()` for `đ`/`Đ` + `public.unaccent('public.unaccent', ...)` or full Vietnamese character translation) so it works identically on both Neon/Supabase and self-hosted Docker Postgres:
     ```sql
     CREATE EXTENSION IF NOT EXISTS unaccent;
     CREATE EXTENSION IF NOT EXISTS pg_trgm;

     CREATE OR REPLACE FUNCTION public.f_unaccent_vi(text)
     RETURNS text AS $$
       SELECT public.unaccent('public.unaccent', translate($1, 'đĐ', 'dD'));
     $$ LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE;
     ```
3. **Dictionary choice**: Use the `'simple'` text search configuration (`to_tsvector('simple', public.f_unaccent_vi(title))`) rather than `'english'`, because English stemming corrupts Vietnamese syllables. Pair a **GIN `tsvector` index** (for ranked multi-word search) with a **GIN `pg_trgm` index** (`USING gin (public.f_unaccent_vi(title) gin_trgm_ops)`) for partial/prefix/typo-tolerant matches (`ILIKE '%...%'` and `%` similarity).

**Recommendation**: **PostgreSQL 16+ + Drizzle ORM**. Drizzle handles generated `tsvector` columns, custom GIN indexes, `WITH RECURSIVE` folder trees, and plain SQL migrations for `f_unaccent_vi` without fighting an ORM schema validator.

---

## 3. PDF Object Storage & Streaming (>20 MB PDFs)

### 3.1 `pdfjs-dist` Requirements for HTTP Range Streaming

To render >20 MB PDFs progressively without downloading the entire file first, **PDF.js (`pdfjs-dist`)** issues `GET` requests with `Range: bytes=0-65535` (and subsequent byte ranges) ([mozilla/pdf.js](https://github.com/mozilla/pdf.js)).

Because `Range` is not a CORS-safelisted request header, cross-origin browsers send an `OPTIONS` preflight and **hide response headers unless explicitly exposed**:
- **Required Response Headers**:
  - `Accept-Ranges: bytes`
  - `Access-Control-Allow-Origin: <web-origin>`
  - `Access-Control-Expose-Headers: Accept-Ranges, Content-Encoding, Content-Length, Content-Range`
- **Required Preflight Headers**:
  - `Access-Control-Allow-Methods: GET, HEAD, PUT, OPTIONS` (`PUT` for direct presigned uploads)
  - `Access-Control-Allow-Headers: Range, Content-Type, If-None-Match`

If `Accept-Ranges` or `Content-Range` is missing from `Access-Control-Expose-Headers`, `pdfjs-dist` silently falls back to downloading the entire >20 MB PDF before rendering page 1.

### 3.2 Cloudflare R2 vs Self-Hosted MinIO

| Dimension | Cloudflare R2 ([R2 Pricing](https://developers.cloudflare.com/r2/pricing/), [R2 Presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/), [R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/)) | Self-Hosted MinIO ([MinIO Docs](https://min.io/docs/minio/linux/index.html)) |
| :--- | :--- | :--- |
| **Cost & Egress** | **Always Free**: 10 GB storage, 1M Class A ops, 10M Class B ops/mo, **$0 egress**. Over free tier: $0.015/GB-mo, $0.36/M Class B reads. | VPS disk + VPS bandwidth costs; zero per-request fee. |
| **Presigned URLs** | Standard AWS SigV4 via `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (expiry 1s to 7d). | Standard AWS SigV4; **Docker gotcha**: presigned URLs signed against internal `http://minio:9000` fail signature checks when rewritten to a public domain unless signed with the public endpoint. |
| **CORS & HTTP Range** | Native per-bucket JSON CORS (`AllowedHeaders: ["Range", ...]`, `ExposeHeaders: ["Accept-Ranges", "Content-Length", "Content-Range", "Content-Encoding"]`) and native `206 Partial Content` range responses. | Supports HTTP Range requests; global CORS via `MINIO_API_CORS_ALLOW_ORIGIN`, while per-bucket CORS tooling has been restricted across community/enterprise splits. |
| **Licensing & Maintenance** | Fully managed; S3 API avoids lock-in. | **AGPLv3** license; community repository moved to maintenance mode and official prebuilt community Docker images (`minio/minio`) have been deprecated/pulled in favor of commercial AIStor. |

**Recommendation**:
- **Production (both Managed Cloud and Self-Hosted VPS)**: **Cloudflare R2** with `@aws-sdk/client-s3` presigned `PUT` (upload) and `GET` (streaming view) URLs generated by NestJS after auth/ownership checks. Zero egress fees make streaming 20+ MB PDFs economically safe even on 4G mobile retries.
- **Local Dev / CI**: Use an S3-compatible local container (e.g., **SeaweedFS**, **RustFS**, or **LocalStack** S3) via the exact same `@aws-sdk/client-s3` client interface so storage remains 100% portable.

---

## 4. Authentication & Session Architecture (Next.js App Router + NestJS)

### 4.1 Auth Strategy Comparison

| Approach | How It Works | Pros | Cons / Risks |
| :--- | :--- | :--- | :--- |
| **Custom NestJS Auth (HTTP-only Cookies + JWT Access + Rotating Refresh Token + Argon2id)** | Short-lived access JWT (10–15 min) + opaque refresh token (7–30 days) stored in `HttpOnly; Secure; SameSite=Lax` cookies; hashed refresh token persisted in PostgreSQL with **token-family reuse detection** (revoking the entire family on replay). | Full control inside NestJS DI (`@UseGuards`), zero external auth framework lock-in, works seamlessly with Phase 1–3 domain models. | Must implement email verification, password reset, rate limiting, and session revocation carefully. |
| **Better Auth (`better-auth` + `@thallesp/nestjs-better-auth`)** ([Better Auth NestJS Docs](https://www.better-auth.com/docs/integrations/nestjs), [Better Auth Cookies](https://www.better-auth.com/docs/concepts/cookies)) | Database-backed sessions in signed `HttpOnly` cookies; built-in Drizzle adapter, OAuth, and NestJS global `AuthGuard` + `@Session()` / `@AllowAnonymous()` decorators. Requires `bodyParser: false` in `NestFactory.create()`. | Rapid setup for email/password + OAuth + session management; supports custom **Argon2id** hash/verify hooks (default is `scrypt`). | Adds third-party adapter (`@thallesp/nestjs-better-auth`) coupling; slightly more indirection when customizing NestJS request lifecycles. |
| **Passport.js (`@nestjs/passport`) + Argon2id** ([NestJS Auth Docs](https://docs.nestjs.com/security/authentication)) | Classic NestJS strategy pattern (`passport-local`, `passport-jwt`). | Well-documented in NestJS ecosystem. | Verbose boilerplate; still requires manual cookie + refresh-token rotation + CSRF wiring. |

**Password Hashing Standard**: Regardless of auth library, use **Argon2id** (`argon2` or `@node-rs/argon2`) with OWASP minimum parameters: `memoryCost: 19456` (19 MiB), `timeCost: 2`, `parallelism: 1` ([OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)).

### 4.2 Cross-Service Cookie Topology: BFF Proxy vs Cross-Origin Cookies

1. **Same-Origin / Same-Site Reverse Proxy or Next.js BFF (Recommended)**:
   - Serve Next.js at `app.example.com` and NestJS at `app.example.com/api/*` (via Caddy/Nginx on VPS, or Next.js `rewrites` / Route Handlers on Vercel) — OR same-site subdomains (`app.example.com` + `api.example.com`).
   - Cookies use **`HttpOnly; Secure; SameSite=Lax`** (never `SameSite=None`).
   - Eliminates Safari ITP / third-party cookie blocking and avoids CORS preflight latency on every API request.
   - **Next.js App Router Server Components**: Forward incoming `cookies()` from `next/headers` to NestJS on SSR fetches, and handle token refresh either in Next.js Middleware or a `/api/auth/refresh` Route Handler.
2. **Cross-Origin (`vercel.app` ↔ `onrender.com` / `fly.dev`)**:
   - Forces `SameSite=None; Secure` and `credentials: 'include'` with strict `Access-Control-Allow-Origin` (no `*`).
   - Frequently broken by Safari ITP and strict mobile privacy browsers; avoid in production by attaching a single custom domain (`example.com` + `api.example.com`).

### 4.3 CSRF Protection (Defense-in-Depth)

Per the [OWASP CSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html):
1. **`SameSite=Lax`** on session/refresh cookies (baseline browser protection; not sufficient alone).
2. **Fetch Metadata (`Sec-Fetch-Site`) middleware/guard** in NestJS: For all state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`), reject `Sec-Fetch-Site: cross-site`, with fallback `Origin` header validation against an explicit allowlist for older clients.
3. **JSON-only Content-Type enforcement**: Reject `application/x-www-form-urlencoded` / `text/plain` on JSON API endpoints so simple HTML form posts cannot trigger mutations.

---

## 5. Hosting & Deployment Comparison

Evaluating against project constraints: **FCP < 1.5s on 4G**, **cold starts**, **Phase 2 AI BYOK SSE streaming timeouts**, and **monthly cost**.

### 5.1 Managed Cloud (Free / Low-Cost Tier)

| Component | Provider Options | Pricing & Free Limits | Cold Starts & SSE Streaming Constraints |
| :--- | :--- | :--- | :--- |
| **Next.js (`apps/web`)** | **Vercel** ([Pricing](https://vercel.com/pricing), [Function Duration](https://vercel.com/docs/functions/configuring-functions/duration), [Fluid Compute](https://vercel.com/docs/fluid-compute)) | **Hobby**: $0/mo (non-commercial; 4 Active CPU hrs, 360 GB-hrs, 1M invocations). **Pro**: $20/mo/seat ($20 included credit). | Global Edge CDN gives strong FCP (<1.5s on 4G for SSR/static shells). Fluid Compute pauses CPU billing during I/O waits. `maxDuration` defaults to **300s** (Hobby & Pro), up to **800s** GA on Pro. **Crucial**: If Next.js proxies SSE to NestJS, the Vercel route is bound by `maxDuration`; calling NestJS directly for SSE avoids Vercel function limits. |
| **NestJS (`apps/api`)** | **Render** ([Free Tier](https://docs.render.com/free)) | **Free**: 750 hrs/mo, 512 MB RAM, 0.1 CPU. Paid Starter: $7/mo. | Free tier **spins down after 15 min idle** with **~60s cold start** (breaks UX). Paid tier has no spin-down. Proxy drops idle SSE unless periodic heartbeats (`:ping\n\n`) are sent. |
| **NestJS (`apps/api`)** | **Railway** ([Pricing](https://docs.railway.com/reference/pricing/plans)) | **Free**: $5/mo credit (sleeps when idle). Usage-based: ~$20/vCPU-mo + ~$10/GB-mo (~$5–$10/mo for small always-on API). | Free tier sleeps on idle; Hobby ($5/mo) keeps NestJS warm. Supports SSE/chunked transfer with 15–30s heartbeat pings. |
| **NestJS (`apps/api`)** | **Fly.io** ([Pricing](https://fly.io/docs/about/pricing/), [Machine Suspend](https://fly.io/docs/machines/guides-examples/machine-sizing/)) | **Free**: $5/mo credit (with card), up to 3 Machines; billed per second. | Firecracker `auto_stop_machines = "suspend"` resumes in **hundreds of milliseconds** (vs ~60s on Render). Supports Singapore (`sin`) region for low Vietnam/SEA latency and long-lived SSE with heartbeats. |
| **PostgreSQL** | **Neon** ([Plans](https://neon.com/docs/introduction/plans)) | **Free**: 1 GB storage/project, 100 CU-hrs/mo, 5 GB egress. | **Scale-to-zero after 5 min idle**; auto-wakes on next query in **hundreds of milliseconds** (never requires manual resume). |
| **PostgreSQL** | **Supabase** ([Free Tier Pausing](https://supabase.com/docs/guides/platform/migrating-and-upgrading-projects)) | **Free**: 500 MB DB, 2 projects, 5 GB egress. Pro: $25/mo. | **Hard-pauses after 7 days of low activity**; requests fail until manually resumed in dashboard (unsuitable for unattended staging/prod on Free tier). |
| **Object Storage** | **Cloudflare R2** ([Pricing](https://developers.cloudflare.com/r2/pricing/)) | **Free**: 10 GB storage, 10M Class B reads/mo, **$0 egress**. | Global edge network, native HTTP Range requests, no cold starts. |

**Managed Cloud Monthly Cost Estimate**:
- **Phase 1 MVP (Personal / Low Traffic)**: **$0–$5/mo** (Vercel Hobby + Fly.io `sin` or Railway Hobby + Neon Free + Cloudflare R2 Free).
- **Phase 2–3 Commercial Production**: **~$35–$55/mo** (Vercel Pro $20 + Railway/Fly always-on $10–$15 + Neon Launch ~$5–$19 + R2 $0–$2).

### 5.2 Self-Hosted VPS + Docker Compose

| Component | Recommended Setup | Primary-Source Notes |
| :--- | :--- | :--- |
| **VPS (Singapore / SEA)** | **Hetzner Cloud (Singapore)** ([Hetzner Cloud](https://www.hetzner.com/cloud)) or **DigitalOcean (SGP1)** ([DO Droplets](https://www.digitalocean.com/pricing/droplets)) | Hetzner CPX11/CPX21 (2–4 GB RAM, NVMe) ~€7.90–€16/mo (~$8.50–$17/mo); DigitalOcean 2 GB–4 GB RAM Droplet $12–$24/mo. |
| **Reverse Proxy** | **Caddy** ([Caddy `reverse_proxy`](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)) vs **Nginx** ([`ngx_http_proxy_module`](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)) | **Caddy** auto-provisions TLS (Let's Encrypt) and **automatically disables buffering** for `text/event-stream` / `Content-Length: -1` (plus `flush_interval -1` for explicit zero-delay SSE). **Nginx** buffers by default and requires `proxy_buffering off; proxy_http_version 1.1; proxy_set_header Connection ''; gzip off; proxy_read_timeout 86400s;`. |
| **Stack in Compose** | `caddy` + `web` (Next.js standalone) + `api` (NestJS) + `postgres:16-alpine` (with `pg_dump` backups to R2) + **Cloudflare R2** (external object storage) | **Zero cold starts**, **unlimited SSE streaming duration**, single origin (`https://app.example.com` + `/api/*`), full control over custom `vietnamese.rules` for PostgreSQL `unaccent`. |
| **FCP < 1.5s on 4G** | Put **Cloudflare CDN (Free)** in front of Caddy for static assets (`/_next/static/*`) + serve from Singapore region (`sin`/`SGP1`, ~30–50ms RTT to Vietnam). | Matches Vercel static asset latency while keeping NestJS + Postgres co-located on localhost (<1ms DB RTT). |

**Self-Hosted VPS Monthly Cost Estimate**: **~$9–$24/mo** flat (scales to Phase 3 with zero per-seat or serverless overage fees), trading ~1–2 hours/month of OS/backup maintenance.

---

## 6. Testing Stack Across the Monorepo

### 6.1 `apps/web` & `packages/shared`: Vitest + React Testing Library

- Official Next.js documentation recommends **Vitest + `@testing-library/react`** for unit/component tests ([Next.js Vitest Guide](https://nextjs.org/docs/app/guides/testing/vitest)):
  - Uses `@vitejs/plugin-react`, `jsdom`, and `vite-tsconfig-paths`.
  - **Known App Router constraint**: Vitest/Jest do **not** reliably execute `async` React Server Components; Next.js docs explicitly recommend covering async Server Components with **Playwright E2E** tests ([Next.js Testing Overview](https://nextjs.org/docs/app/guides/testing)).
- `packages/shared` (Quiz JSON/MD parser, Zod schemas, spaced-repetition SM-2/FSRS math in Phase 3) runs in Vitest with `environment: 'node'` at sub-second speed.

### 6.2 `apps/api` (NestJS): Vitest (`unplugin-swc`) vs Jest (`@swc/jest`) + Supertest + Testcontainers

| Dimension | Vitest + `unplugin-swc` | Jest + `@swc/jest` ([NestJS SWC Recipe](https://docs.nestjs.com/recipes/swc#jest)) |
| :--- | :--- | :--- |
| **`emitDecoratorMetadata` support** | Vitest's default `esbuild` strips decorator metadata, breaking NestJS DI. Adding **`unplugin-swc`** (`swc.vite({ module: { type: 'es6' } })`) delegates compilation to SWC and preserves `emitDecoratorMetadata` ([unplugin-swc](https://github.com/unplugin/unplugin-swc)). | Supported via `transform: { '^.+\\.(t|j)s$': ['@swc/jest'] }` + `.swcrc` (`decoratorMetadata: true`). |
| **Monorepo consistency** | **One test runner** (`vitest`) across `apps/web`, `apps/api`, and `packages/shared`; 2x–5x faster watch mode and native ESM support. | Requires maintaining two test runners (Vitest for web/shared, Jest for NestJS) and CJS mocking friction. |
| **Integration & DB Testing** | **Supertest** against `INestApplication` + **`@testcontainers/postgresql`** (`postgres:16-alpine`) ([Testcontainers Node](https://node.testcontainers.org/modules/postgresql/)). Run Drizzle migrations in `beforeAll` and truncate/rollback between tests (`pool: 'forks'` or sequential file execution for DB tests). | Identical Supertest + Testcontainers workflow, slightly slower startup. |

**Recommendation**: Standardize on **Vitest across the entire monorepo** (`unplugin-swc` in `apps/api`), paired with **Supertest + `@testcontainers/postgresql`** for API integration tests so Vietnamese `f_unaccent_vi` FTS, `tsvector` generated columns, and `WITH RECURSIVE` folder queries are tested against real PostgreSQL rather than mocks.

### 6.3 Full-Stack E2E: Playwright (Mobile & Desktop)

- Official Next.js recommendation for E2E and async Server Component verification ([Next.js Playwright Guide](https://nextjs.org/docs/app/guides/testing/playwright), [Playwright Docs](https://playwright.dev/docs/intro)).
- Configure `playwright.config.ts` with:
  - Multiple projects: Desktop Chromium (`devices['Desktop Chrome']`) and Mobile (`devices['Pixel 7']`, `devices['iPhone 14']`) to validate mobile-first PDF reader, quiz flows, and Phase 3 PWA offline behavior (Playwright supports `context.setOffline(true)`).
  - `webServer` array to boot both `apps/api` and `apps/web` against an ephemeral test database in CI.

---

## Primary Sources Index

- Turborepo Docs & Pruning: https://turborepo.dev/docs , https://turborepo.dev/docs/reference/prune , https://turbo.build/repo/docs/handbook/frameworks/nextjs
- pnpm Workspaces, `deploy`, & Docker: https://pnpm.io/workspaces , https://pnpm.io/cli/deploy , https://pnpm.io/docker
- Nx Docs: https://nx.dev
- Next.js Compiler, `transpilePackages`, Standalone Output, & Testing: https://nextjs.org/docs/architecture/nextjs-compiler , https://nextjs.org/docs/app/api-reference/config/next-config-js/transpilePackages , https://nextjs.org/docs/app/api-reference/config/next-config-js/output , https://nextjs.org/docs/app/guides/testing , https://nextjs.org/docs/app/guides/testing/vitest , https://nextjs.org/docs/app/guides/testing/playwright
- NestJS SWC, OpenAPI, & Auth: https://docs.nestjs.com/recipes/swc , https://docs.nestjs.com/openapi/introduction , https://docs.nestjs.com/security/authentication
- `nestjs-zod`: https://github.com/BenLorantfy/nestjs-zod
- Drizzle ORM Docs (Overview, Generated Columns, CTEs): https://orm.drizzle.team/docs/overview , https://orm.drizzle.team/docs/generated-columns , https://orm.drizzle.team/docs/select#with-clause
- Prisma ORM Docs (Unsupported Types): https://www.prisma.io/docs/orm/prisma-schema/data-model/unsupported-database-features
- PostgreSQL Official Docs (`unaccent`, `pg_trgm`, Volatility): https://www.postgresql.org/docs/current/unaccent.html , https://www.postgresql.org/docs/current/pgtrgm.html , https://www.postgresql.org/docs/current/sql-createfunction.html#SQL-CREATEFUNCTION-VOLATILITY
- Cloudflare R2 (Pricing, Presigned URLs, CORS): https://developers.cloudflare.com/r2/pricing/ , https://developers.cloudflare.com/r2/api/s3/presigned-urls/ , https://developers.cloudflare.com/r2/buckets/cors/
- PDF.js (`pdfjs-dist`): https://github.com/mozilla/pdf.js
- MinIO Docs: https://min.io/docs/minio/linux/index.html
- Better Auth (NestJS & Cookies): https://www.better-auth.com/docs/integrations/nestjs , https://www.better-auth.com/docs/concepts/cookies
- OWASP Cheat Sheets (CSRF & Password Storage): https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html , https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
- Vercel (Pricing, Function Duration, Fluid Compute): https://vercel.com/pricing , https://vercel.com/docs/functions/configuring-functions/duration , https://vercel.com/docs/fluid-compute
- Render Free Tier: https://docs.render.com/free
- Railway Pricing: https://docs.railway.com/reference/pricing/plans
- Fly.io Pricing & Machines: https://fly.io/docs/about/pricing/
- Neon Plans: https://neon.com/docs/introduction/plans
- Supabase Platform & Pausing: https://supabase.com/docs/guides/platform/migrating-and-upgrading-projects
- Hetzner Cloud & DigitalOcean Pricing: https://www.hetzner.com/cloud , https://www.digitalocean.com/pricing/droplets
- Caddy `reverse_proxy` & Nginx `ngx_http_proxy_module`: https://caddyserver.com/docs/caddyfile/directives/reverse_proxy , https://nginx.org/en/docs/http/ngx_http_proxy_module.html
- Vitest, `unplugin-swc`, Testcontainers, Playwright: https://vitest.dev/ , https://github.com/unplugin/unplugin-swc , https://node.testcontainers.org/modules/postgresql/ , https://playwright.dev/docs/intro
