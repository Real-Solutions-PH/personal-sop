/**
 * Every setting in `backend/app/core/config.py` that production does NOT
 * set, and why. The stack sets the rest as plain environment variables or
 * Secrets Manager references (lib/prod-stack.ts). A test reads config.py and
 * fails when a new setting is in neither place, so a variable added to the
 * backend is a decision here, never a silent default.
 */
export const BACKEND_DEFAULTED: Record<string, string> = {
  API_V1_STR:
    "Constant `/api/v1`; the tunnel routes the API host's non-auth paths to the API.",
  BACKEND_CORS_ORIGINS:
    "No browser client in production yet; FRONTEND_HOST is always allowed.",
  EMAIL_TEST_USER: "Test-only.",
  BETA_ALLOWLIST_ENABLED:
    "Default false: sign-up stays open. Set true to admit only waitlist-approved emails (docs/adr/0041).",
  BETA_CONFIRM_EMAIL:
    "Default false: no waitlist confirm email while SES is in its sandbox (it would fail after the form already answered). Set true once SES has production access.",
  BETA_TESTFLIGHT_URL:
    "Unset until a public TestFlight link exists; the invite email says the link is on its way.",
  BETA_ANDROID_URL:
    "Unset until a Play testing link exists; the invite email says the link is on its way.",
  BETA_INVITE_LINK_HOURS:
    "Default 1, matching GOTRUE_MAILER_OTP_EXP (3600 s) below; change both together.",
  EMAILS_POSTAL_ADDRESS:
    "Unset until the company's postal address for email footers is chosen; the footer names the company only.",
  DEFAULT_TENANT_SLUG: "Default `default`, the seeded tenant.",
  MAX_REQUEST_BODY_SIZE_MB: "Default 25.",
  DB_POOL_SIZE:
    "Default 10 (app engine, per process); config.ts's connectionBudget counts every pool at its maximum against the database's max_connections.",
  DB_MAX_OVERFLOW: "Default 10; counted in connectionBudget.",
  DB_OWNER_POOL_SIZE:
    "Default 3 (owner engine, per process); counted in connectionBudget.",
  DB_OWNER_MAX_OVERFLOW: "Default 5; counted in connectionBudget.",
  DB_POOL_TIMEOUT: "Default 30 s.",
  JOBS_DB_POOL_MAX:
    "Default 4 (job queue, per process); counted in connectionBudget.",
  MAX_IN_FLIGHT_REQUESTS:
    "Default 20, below the API's 40 threadpool threads, so a request holding a database connection always gets a thread to finish on.",
  RATE_LIMIT_PER_MINUTE:
    "Left at 0 (off): the bucket is per tenant and every user is in the one default tenant, so any budget would be global. RATE_LIMIT_AI_PER_MINUTE and RATE_LIMIT_ACCOUNT_PER_MINUTE limit per user and per address instead.",
  MINIO_ROOT_USER: "Unused: OBJECT_STORAGE_IAM_AUTH signs with the task role.",
  MINIO_ROOT_PASSWORD:
    "Unused: OBJECT_STORAGE_IAM_AUTH signs with the task role.",
  MEDIA_PUBLIC_ENDPOINT:
    "Unset: phones reach S3's public regional endpoint, the same one the API signs for.",
  DEEPGRAM_MODEL: "Code default (nova-3).",
  DEEPGRAM_BASE_URL: "Code default.",
  DEEPGRAM_TTS_MODEL: "Code default.",
  STT_CHECK_ENABLED: "Code default (on).",
  STT_CHECK_MODEL: "Code default (google/gemini-3.8-flash on OpenRouter).",
  STT_CHECK_REASONING: "Code default.",
  STT_CHECK_TIMEOUT_SECONDS: "Code default.",
  AI_USD_TO_PHP: "Code default.",
  NEBIUS_BASE_URL: "Code default.",
  NEBIUS_MODEL: "Code default.",
  NEBIUS_VISION_MODEL: "Code default.",
  NEBIUS_VISION_READERS: "Code default.",
  VISION_READ_DEADLINE_SECONDS: "Code default.",
  NEBIUS_EMBEDDING_MODEL: "Code default.",
  OPENROUTER_BASE_URL: "Code default.",
  OPENROUTER_MODEL: "Code default.",
  OPENROUTER_VISION_MODEL: "Code default.",
  OPENROUTER_VISION_READERS: "Code default.",
  OPENROUTER_EMBEDDING_MODEL: "Code default.",
  OCR_DEFAULT_PROVIDER: "OCR is off (OCR_ENABLED=false).",
  OCR_MAX_FILE_SIZE_MB: "OCR is off.",
  OCR_ALLOWED_MIME_TYPES: "OCR is off.",
  AI_CREDENTIALS_KEK_VERSION: "1 until the first key rotation.",
  AI_REQUEST_TIMEOUT_SECONDS: "Code default.",
  AI_THINKING: "Code default (off: replies took minutes with thinking on).",
  AI_CONTEXT_WINDOW_DEFAULT:
    "Code default (128k): the window assumed for a model the catalogue does not list.",
  FERN_HISTORY_MAX_TOKENS:
    "Code default (64k): Fern's chat history cap; raise only to spend more per reply.",
  FERN_RULE_VOTER_SALT: "Falls back to the credentials KEK.",
  FERN_ALLOWANCE_ENFORCED:
    "Code default (false) while the app is in testing: no Fern message is refused.",
  FERN_FREE_WEEK_ONE_DAYS:
    "Code default (7): the pricing ruling's first week of the free Fern allowance.",
  FERN_FREE_DAILY_WEEK_ONE: "Code default (15), the pricing ruling.",
  FERN_FREE_DAILY: "Code default (5), the pricing ruling.",
  FERN_FREE_DAILY_WEEK_ONE_LOW_PRICE: "Code default (10), the pricing ruling.",
  FERN_FREE_DAILY_LOW_PRICE: "Code default (3), the pricing ruling.",
  FERN_LOW_PRICE_TIER: "Code default (3): tier 3 is the low-price countries.",
  FERN_PLUS_BUDGET_USD_TIER_1: "Code default (US$2.50), the pricing ruling.",
  FERN_PLUS_BUDGET_USD_TIER_2: "Code default (US$1.50), the pricing ruling.",
  FERN_PLUS_BUDGET_USD_TIER_3: "Code default (US$1.00), the pricing ruling.",
  FERN_PLUS_DAILY_HARD_STOP: "Code default (60), the pricing ruling.",
  FERN_PLUS_MONTHLY_HARD_STOP_USD: "Code default (US$5), the pricing ruling.",
  FERN_LIGHT_MODELS:
    "Code default (chat on Nemotron 3.5 Lightning): Plus past its budget.",
  PRICE_TIER_COUNTRIES:
    "Code default: the pricing study's tiers 2 (BR, MX) and 3 (PH, IN, ID).",
  MEDIA_MAX_IMAGE_MB: "Code default.",
  MEDIA_MAX_VIDEO_MB: "Code default.",
  MEDIA_MAX_AUDIO_MB: "Code default.",
  MEDIA_MAX_FILE_MB: "Code default.",
  MEDIA_URL_TTL_SECONDS: "Code default.",
  EVENTS_REPLAY_SECONDS: "Code default.",
  EVENTS_HEARTBEAT_SECONDS:
    "Code default 25 s, inside Cloudflare's 100 s limit on a silent proxied response.",
  EXPO_PUSH_URL: "Code default.",
  EXPO_PUSH_RECEIPTS_URL: "Code default.",
  SUPABASE_AUTH_HOOK_SECRET:
    "NOT FILLABLE YET: it signs a Supabase Database Webhook on auth.users, a Supabase-platform feature that self-hosted GoTrue on RDS does not have. Deletions still work (the backend deletes its own row on account deletion); a user deleted directly in GoTrue leaves a local row until a replacement is built.",
  REVENUECAT_WEBHOOK_AUTH:
    "NOT SET YET: waits for the RevenueCat project. Unset, POST /webhooks/revenuecat answers 404 and every account stays free. To turn on: add it (and REVENUECAT_SECRET_API_KEY) to THIRD_PARTY_FIELDS and the API's secrets in prod-stack.ts, fill unfurl/third-party with `bun run secrets`, then deploy (ADR-0037).",
  REVENUECAT_SECRET_API_KEY:
    "NOT SET YET: as REVENUECAT_WEBHOOK_AUTH. Unset, POST /billing/refresh keeps the stored plan.",
  REVENUECAT_ENTITLEMENT_ID: "Code default (`plus`).",
  REVENUECAT_ALLOW_SANDBOX:
    "Code default (true) while TestFlight sandbox purchases count; set false at App Store launch.",
  WEATHER_FORECAST_URL: "Code default.",
  WEATHER_GEOCODE_URL: "Code default.",
  WEATHER_CACHE_SECONDS: "Code default.",
}
