# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev       # Start development server
npm run build     # Production build
npm run start     # Start production server
npm run lint      # Run ESLint
```

No test suite is configured. There is no single-test command.

## Environment Variables

Required in `.env.local`:
```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
```

Online payments (optional; without `PAYMENT_SECRETS_KEY` clinics cannot save provider keys):
```
PAYMENT_SECRETS_KEY   # 32 random bytes, base64: encrypts each clinic's Stripe/JazzCash/Easypaisa credentials
APP_URL               # public https origin of the app, used for payment links and provider callbacks
STRIPE_API_BASE / JAZZCASH_BASE_URL / EASYPAISA_BASE_URL   # only to point at a different (e.g. test) gateway
```

Scheduled jobs (optional; without them automatic reminders and backups never run):
```
CRON_SECRET           # shared secret. Call GET/POST /api/cron/messages and /api/cron/backups about every 15 minutes
                      # with "Authorization: Bearer <CRON_SECRET>" (any cron service; there is no vercel.json)
                      # /api/cron/backups answers at once and takes the snapshots after the response (schedulers time out at ~30s)
WHATSAPP_API_BASE     # only to point the clinics' WhatsApp Cloud API sending at a different (e.g. test) endpoint
```

AI drafting (optional; off until the clinic owner switches it on; without a provider the buttons do not appear):
```
ANTHROPIC_API_KEY     # Anthropic Messages API (AI_MODEL optional; defaults to a Sonnet model)
AI_PROVIDER=openai    # or: any OpenAI-compatible chat endpoint, with AI_API_KEY, AI_BASE_URL and AI_MODEL
AI_API_KEY / AI_BASE_URL / AI_MODEL   # override the key / endpoint / model of either provider
```
No key is hardcoded anywhere; keys live only in the server environment.

## Database setup

Run the `supabase_*.sql` files in the Supabase SQL Editor, each is safe to re-run. Order:
`supabase_migration`, `demo_requests`, `reviews`, `rate_limits`, `clinic_features`, `clinic_tools`, `online_booking`,
`billing_ledger`, `staff_permissions`, `tenant_isolation`, `clinical`, `patient_fields`, `treatment_master`, `clinic_logos`,
`onboarding`, `online_payments`, `patient_forms`, `staff_write_lock`, `reminders`, `vat`, then **`enterprise`, then `ai`, then `purchase_stock`**
(`purchase_stock` links purchases to inventory: it adds stock on save and corrects it on edit/delete; `ai` uses a function `enterprise` creates; `enterprise` adds the branch rule only to tables that already exist, so run it after the others).
In Supabase also turn on Authentication > MFA (TOTP) for two-factor sign-in.

## Architecture

**DentEase** is a dental clinic management SaaS. Stack: Next.js 16 (App Router), React 19, TypeScript 5, Tailwind CSS 4, Supabase (PostgreSQL + Auth).

### Routing & Middleware

All routes under `/dashboard/*` are protected by `src/middleware.ts`. The middleware:
- Redirects unauthenticated users to `/`
- Reads staff permissions from Supabase and maps them to page access (e.g., the `patients` permission gates `/dashboard/patients`)
- Blocks inactive staff accounts
- Redirects unauthorized access to `/unauthorized`

Public routes: `/`, `/login`, `/forgot-password`, `/reset-password`.

### Data Layer

All data access goes through Supabase:
- `src/lib/supabase.ts` exports the browser client (uses `NEXT_PUBLIC_*` keys)
- API routes (`src/app/api/`) use the service role key for admin operations
- Dashboard pages fetch data client-side in `useEffect` hooks via the Supabase JS client
- Key tables: `patients`, `appointments`, `doctors`, `labs`, `staff`, `materials`, `purchases`, `expenses`, `settings`

### Branches

Branch-scoped tables carry `branch_id`; the database applies a restrictive RLS rule per branch (owners and admins: all branches; other staff: the branches assigned to them, else the Main branch). The browser tells the database which branch it is working in with the `x-branch-id` header (`src/lib/supabase.ts`). Server routes use a service-role client, which skips RLS, so any route that acts on a patient, invoice, recall or message by id must call `inBranch` / `patientInBranch` / `invoiceInBranch` from `src/lib/branchGuard.ts` after `staffContext()`.

### Permissions Model

Staff have a `permissions` field (stored in Supabase) listing which modules they can access. The middleware reads this on every request and enforces access. The `staff` page is only accessible to the clinic owner/admin.

### Currency

`src/lib/useCurrency.ts` auto-detects the user's currency (PKR, USD, AED, GBP, EUR, SAR, CAD, AUD) based on browser timezone via `Intl.DateTimeFormat().resolvedOptions().timeZone`. Use this hook anywhere monetary values are displayed.

### Shared Components

- `src/components/Sidebar.tsx` — main navigation, handles responsive collapse and active-link highlighting via `usePathname`
- `src/components/Receipt.tsx` — printable receipt/invoice component

### Landing Page (`src/app/page.tsx`)

The landing page is a standalone marketing page with heavy animation (canvas waves, parallax, intersection observers, feature carousel). It uses inline styles and direct DOM manipulation via `useRef`/`useEffect` — this is intentional for animation performance. It includes a welcome popup (shown on every load), a WhatsApp chat widget, and a review submission form that writes to Supabase.

### Path Alias

`@/*` maps to `src/*` (configured in `tsconfig.json`). Use this for all internal imports.
