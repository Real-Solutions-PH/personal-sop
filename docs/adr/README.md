# Architecture Decision Records

ADRs are numbered sequentially upward from `ADR-0001`, one file per decision: `NNNN-title.md`.
An ADR is required for **any** deviation from a constitution default (see `docs/constitution.md` §0.3), and must record the constitution clause deviated from plus the rationale.
Start new ADRs from [template.md](template.md).

| ADR | Title |
|---|---|
| [0011](0011-mobile-api-scope-and-local-first-sync.md) | Mobile API scope and local-first sync |
| [0012](0012-per-user-ai-providers.md) | Per-user AI providers and keys |
| [0013](0013-transport-per-ux.md) | Transport per user experience |
| [0014](0014-aggregate-statistic.md) | One aggregate statistic across modules |
| [0015](0015-fern-chat-agent.md) | Fern: one streamed, multi-step chat agent |
| [0016](0016-live-dictation-on-device.md) | Live dictation: on-device recognition, Deepgram as fallback |
| [0017](0017-fern-memory-and-context.md) | Fern's memory layer and per-turn context |
| [0018](0018-hey-fern-wake-word.md) | "Hey Fern": a foreground wake phrase on the phone's recogniser |
| [0019](0019-unfurl-brand-and-design-system.md) | Unfurl brand and design system for the whole app |
| [0020](0020-widgets-and-lock-screen-activities.md) | Home-screen widgets and lock-screen activities (WidgetKit, ActivityKit, Android widgets and ongoing notification) |
| [0021](0021-self-hosted-gotrue-on-aws.md) | Self-hosted GoTrue on AWS for sign-in (email, Apple, Google), not a Supabase project |
| [0022](0022-aws-cdk-for-infrastructure.md) | AWS CDK (TypeScript) for production infrastructure |
| [0023](0023-cloudflare-tunnel-no-alb-waf-nat.md) | Cloudflare Tunnel instead of a load balancer, WAF and NAT |
| [0024](0024-nutrition-as-its-own-module.md) | Nutrition as its own module, separate from Fitness |
| [0025](0025-focus-module.md) | Focus: a Pomodoro and stopwatch that record what the time went to |
| [0026](0026-eas-build-submit-and-update.md) | EAS Build, Submit and Update for iOS releases (no Xcode, over-the-air JS updates) |
| [0027](0027-screen-time.md) | Screen time: lower-bound minutes from DeviceActivity thresholds, auto habits, gated entitlement |
| [0028](0028-share-card-gradients.md) | Gradients on share artwork only (Fern and Dusk grounds); the interface stays flat |
| [0029](0029-fern-replay-eval-dataset.md) | Fern replay eval: scrubbed real chats in the repository, hashed denylist guard |
| [0030](0030-record-icons-are-emoji.md) | Icons people pick for their own records are emoji from one catalogue; interface icons stay lucide |
| [0031](0031-fern-claude-style-agent-loop.md) | Fern works each turn as a Claude-style agent loop (every tool, thinking every call, todo, multiple-choice asks) |
| [0032](0032-hand-drawn-line-in-the-app.md) | The brand's hand-drawn line in the app's shared chart parts; chrome stays calm |
| [0033](0033-recurring-transactions-generated-by-the-job.md) | Recurring transactions: the 15-minute job creates one record per occurrence, with interval rules and a 60-day catch-up |
| [0037](0037-revenuecat-for-unfurl-plus.md) | RevenueCat for Unfurl Plus; the server holds the plan, written only from verified webhooks and a refresh |
| [0038](0038-fern-allowance-and-plus-fair-use.md) | Fern allowance and Plus fair use: a turn ledger, server-key only, every limit in settings |
| [0039](0039-guided-tour-in-house-overlay.md) | The first-run guided tour is a small in-house overlay (reanimated + measure), not a tour library |
| [0040](0040-shared-money-own-tables-and-member-views.md) | Shared money: own tables with members and roles, linked ledger records, append-only propose/accept, a synced view per member |
| [0041](0041-beta-allowlist-backend-check.md) | Closed-beta allowlist: a backend check at first sign-in behind a flag (off by default), not GoTrue's sign-up switch |
