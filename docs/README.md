# Project Docs

Context pack for human + AI programmers building this SaaS. Fill each template; keep updated as project evolves.

## Index

| File | Purpose | Owner |
|------|---------|-------|
| [00-vision.md](00-vision.md) | North star, mission, problem statement | Founder/PM |
| [01-market-research.md](01-market-research.md) | TAM/SAM/SOM, competitors, ICP | PM |
| [02-prd.md](02-prd.md) | Product requirements, features, scope | PM |
| [03-user-personas.md](03-user-personas.md) | Target users, jobs-to-be-done | PM/Design |
| [04-user-journeys.md](04-user-journeys.md) | Flows, touchpoints, edge cases | Design |
| [05-project-plan.md](05-project-plan.md) | Milestones, timeline, resources | PM |
| [08-data-model.md](08-data-model.md) | Entities, schema, relationships (incl. the mobile API domain ERD, 2026-10-18) | Backend |
| [10-implementation-plan.md](10-implementation-plan.md) | Phases, tasks, dependencies | Tech lead |
| [13-deployment.md](13-deployment.md) | Single-environment policy, manual promotion, production on AWS (ap-southeast-1) incl. self-hosted GoTrue (2026-10-23) | DevOps |
| [23-aws-infrastructure.md](23-aws-infrastructure.md) | AWS production stacks (`infra/`, CDK): what they define, backend env map, cost estimate, first-deploy commands (2026-10-23; Cloudflare Tunnel design 2026-10-24) | DevOps |
| [24-focus-data-model.md](24-focus-data-model.md) | Focus timer data model: sessions, segments, settings, invariants, derived numbers, sync (2026-10-24) | Backend |
| [25-retention-kpis.md](25-retention-kpis.md) | Retention KPIs: north star (weekly active loggers), cohort retention, return after lapse, definitions, source tables, targets; analytics SDK evaluation; day-14 survey spec (2026-11-08) | PM/Backend |
| [26-retention-algorithms.md](26-retention-algorithms.md) | Slice 1 built (best-time nudge, comeback ladder, visible rest days); Slices 2–3 proposed: retention algorithms — Duolingo mechanics adapted (rest days, best-time nudge, lapse ladder), archetypes, churn risk, next-best-action, notification budget, goal sizing, Fern openers, ethics guardrails, three-slice build plan (2026-11-12) | PM/Backend |
| [27-retention-audit.md](27-retention-audit.md) | Retention audit of every page and feature: hooks, problems and severity per page, cross-cutting loops, review of doc 26 and Slice 1, ranked top-10 fix plan, decisions for Kai (2026-11-12) | PM |
| [28-fern-model-choice.md](28-fern-model-choice.md) | Proposed: Fern chat model — DeepSeek V4.1 Flash, MiniMax, gpt-oss (Nebius) vs Claude Haiku 5.5 / Sonnet 5.5 measured on 80 replay cases (latency, accuracy, cost, caching), cost at 100–10,000 users, recommendation Haiku 5.5 with DeepSeek fallback, rollout (2026-11-12) | Backend |
| [14-observability.md](14-observability.md) | Logs, metrics, traces, alerts | DevOps |
| [15-pricing-monetization.md](15-pricing-monetization.md) | Plans, billing, gates | PM/Finance |
| [16-go-to-market.md](16-go-to-market.md) | Launch, channels, growth loops | Marketing |
| [17-roadmap.md](17-roadmap.md) | Quarterly themes, future bets | PM |
| [18-risks.md](18-risks.md) | Risks, mitigations, owners | All |
| [19-glossary.md](19-glossary.md) | Domain terms, acronyms | All |
| [20-decision-log.md](20-decision-log.md) | Deprecated — pointer to `adr/` | Tech lead |
| [21-onboarding.md](21-onboarding.md) | Dev setup, repo tour, runbook | Eng |
| [22-ai-module.md](22-ai-module.md) | AI module — LLM provider/key setup, chat transport, spend-cap posture | Backend |
| [22-data-protection.md](22-data-protection.md) | Deletion, retention, GDPR export/erase, audit trail | Backend |
| [mobile.md](mobile.md) | Native Expo prototype, shared domain, running and verification, widgets and lock-screen activities | Eng |
| [brand/fern.md](brand/fern.md) | Fern, the AI companion: mark, orb, colour, voice (2026-10-20) | Design |
| [brand/positioning-and-name.md](brand/positioning-and-name.md) | Positioning, product name (Unfurl), brand, launch pricing and channels (2026-10-22) | Founder/Marketing |
| [brand/design-system/](brand/design-system/project/README.md) | Unfurl design system: logo, tokens, brand book, component previews in HTML (2026-10-22) | Design |
| [brand/share-and-brand-kit.pdf](brand/share-and-brand-kit.pdf) | Share and brand kit (PDF, 27 pages): Fern as the C1 wreath sprite and its moods, share cards, marketing kit, campaign (2026-11-03) | Design |
| [brand/unfurl-card-library.pdf](brand/unfurl-card-library.pdf) | Card library (PDF, 82 pages): every share card as a win and a miss; Today, Stats and area-screen cards in loading, empty, few, 10+ and error states; share and Stats flows; the onboarding flow; research on onboarding length (2026-11-03) | Design |
| [constitution.md](constitution.md) | Engineering Constitution — stack defaults and conventions | All |
| [ia/](ia/README.md) | Information architecture — screens, flows, open questions per module | Design |
| [adr/](adr/) | Architecture Decision Records — one file per decision | Tech lead |
| [adr/0028-share-card-gradients.md](adr/0028-share-card-gradients.md) | Gradients allowed on share artwork only, amending the brand's flat rule (2026-10-30) | Design |
| [adr/0029-fern-replay-eval-dataset.md](adr/0029-fern-replay-eval-dataset.md) | Fern replay eval dataset: scrubbed real chats in the public repository (2026-11-02) | Testing |
| [adr/0030-record-icons-are-emoji.md](adr/0030-record-icons-are-emoji.md) | Icons people pick for their records are emoji from one catalogue; interface icons stay lucide (2026-11-02) | Design |
| [adr/0031-fern-claude-style-agent-loop.md](adr/0031-fern-claude-style-agent-loop.md) | Fern works each turn as a Claude-style agent loop: every tool, thinking every call, todo, multiple-choice asks (2026-11-03) | Architecture |
| [adr/0032-hand-drawn-line-in-the-app.md](adr/0032-hand-drawn-line-in-the-app.md) | The brand's hand-drawn line in the app's shared chart parts (progress, rings, small bars, sparklines), amending ADR-0019's flat rule for data marks (2026-11-03) | Design |
| [adr/0033-recurring-transactions-generated-by-the-job.md](adr/0033-recurring-transactions-generated-by-the-job.md) | Recurring transactions are created by the scheduled auto-log job: interval rules (every N days/weeks/months/years), month-end clamping, one record per occurrence, 60-day catch-up (2026-11-04) | Architecture |
| [adr/0034-fern-eval-private-store-with-consent.md](adr/0034-fern-eval-private-store-with-consent.md) | Fern eval: other people's chats only with their opt-in ("Help improve Fern"), in a private repository; the public dataset stays Kai-only (2026-11-04) | Testing |
| [adr/0035-product-analytics-sdk-deferred.md](adr/0035-product-analytics-sdk-deferred.md) | Proposed: no product analytics SDK yet; retention read from our own tables plus `usage_event`; PostHog with full masking when it is time (2026-11-08) | Architecture |
| [adr/0036-marketing-site-static-workspace.md](adr/0036-marketing-site-static-workspace.md) | Proposed: the public marketing site is a static Next.js export in its own `marketing/` workspace, not a route group in `frontend/` (2026-11-08) | Architecture |
| [adr/0037-revenuecat-for-unfurl-plus.md](adr/0037-revenuecat-for-unfurl-plus.md) | Proposed: Unfurl Plus through RevenueCat; the server holds the plan, written only from verified webhooks and a refresh against RevenueCat (2026-11-09) | Architecture |
| [adr/0038-fern-allowance-and-plus-fair-use.md](adr/0038-fern-allowance-and-plus-fair-use.md) | Fern allowance and Plus fair use: one `fern_turn` row per message on the server key, light model and every limit in settings (2026-11-09) | Architecture |
| [adr/0040-shared-money-own-tables-and-member-views.md](adr/0040-shared-money-own-tables-and-member-views.md) | Shared money (loans): own tables with members and roles, each member's ledger gets its own records, append-only propose/accept, a synced per-member view for offline (2026-11-15) | Architecture |
| [adr/0041-beta-allowlist-backend-check.md](adr/0041-beta-allowlist-backend-check.md) | Closed-beta allowlist: a backend check at first sign-in behind a flag, off by default (2026-12-01) | Tech lead |
| [adr/0042-pre-release-production-on-one-server.md](adr/0042-pre-release-production-on-one-server.md) | Pre-release production: one self-healing EC2 server (Compose: API, worker, GoTrue, Postgres, Valkey, tunnel) plus a burst group; replaces Fargate + RDS + ElastiCache until launch (2026-12-08) | DevOps |
| [runbook.md](runbook.md) | Deploy, rollback, backup/restore, common ops, incidents | DevOps |

### Feature specs and plans

| File | Purpose | Owner |
|------|---------|-------|
| [superpowers/specs/2026-10-25-personalized-plans-design.md](superpowers/specs/2026-10-25-personalized-plans-design.md) | Personalized plans: design spec (2026-10-25) | Eng |
| [superpowers/plans/2026-10-25-personalized-plans.md](superpowers/plans/2026-10-25-personalized-plans.md) | Personalized plans: implementation plan, six tasks (2026-10-25) | Eng |
| [superpowers/specs/2026-10-25-savings-tracking-design.md](superpowers/specs/2026-10-25-savings-tracking-design.md) | Savings tracking: goals, interest, time deposits, rates directory (2026-10-25) | Eng |

## Conventions

- Update doc when reality changes. Stale doc worse than no doc.
- Decisions live in `docs/adr/` as ADRs (`docs/20-decision-log.md` is deprecated — see its banner).
- Date entries `YYYY-MM-DD`.
- Keep AI-context-friendly: short sections, headings, tables.
