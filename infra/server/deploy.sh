#!/bin/bash
# Bring this server to the image tag and stage held in SSM Parameter Store.
# Run at boot and by every release (infra/scripts/release-lean.sh, over SSM).
# Stage: data (database only), app (+ sign-in, migration, API: no tunnel, no
# jobs), live (everything).
set -euo pipefail
cd /opt/unfurl
set -a; . ./stack.env; set +a
export AWS_DEFAULT_REGION="$REGION"
param() { aws ssm get-parameter --name "/unfurl/lean/$1" --query Parameter.Value --output text; }
export TAG="$(param image-tag)"
STAGE="$(param stage)"

secret() { aws secretsmanager get-secret-value --secret-id "unfurl/$1" --query SecretString --output text; }
# NAME='value' lines; compose reads a single-quoted value literally.
kv() { printf "%s=%s\n" "$1" "$(printf '%s' "$2" | jq -r --arg f "$3" '.[$f] // "" | tostring | @sh')"; }
umask 077
MASTER="$(secret rds-master-user)"; AUTHDB="$(secret auth-db)"; APPUSER="$(secret app-user-db)"
GOTRUE="$(secret gotrue)"; SMTP="$(secret smtp)"; APP="$(secret app)"
THIRD="$(secret third-party)"; PROVIDERS="$(secret auth-providers)"; TUNNEL="$(secret tunnel-token)"
kv POSTGRES_PASSWORD "$MASTER" password > pg.env
{ kv MASTER_PASSWORD "$MASTER" password; kv AUTH_PASSWORD "$AUTHDB" password; kv APP_USER_PASSWORD "$APPUSER" password; } > dbsetup.env
{
  kv POSTGRES_PASSWORD "$MASTER" password
  kv POSTGRES_APP_PASSWORD "$APPUSER" password
  kv FIRST_SUPERUSER_PASSWORD "$APP" first_superuser_password
  kv AI_CREDENTIALS_KEK "$APP" ai_credentials_kek
  kv SUPABASE_ANON_KEY "$GOTRUE" anon_key
  kv SUPABASE_SERVICE_ROLE_KEY "$GOTRUE" service_role_key
  kv SMTP_USER "$SMTP" username
  kv SMTP_PASSWORD "$SMTP" password
  kv NEBIUS_API_KEY "$THIRD" nebius_api_key
  kv DEEPGRAM_API_KEY "$THIRD" deepgram_api_key
  kv OPENROUTER_API_KEY "$THIRD" openrouter_api_key
  kv BRAVE_API_KEY "$THIRD" brave_api_key
  kv EXPO_ACCESS_TOKEN "$THIRD" expo_access_token
  kv SENTRY_DSN "$THIRD" sentry_dsn
} > secrets.env
{
  kv DB_PASSWORD "$AUTHDB" password
  kv GOTRUE_JWT_KEYS "$GOTRUE" jwt_keys
  kv GOTRUE_JWT_SECRET "$GOTRUE" jwt_secret
  kv GOTRUE_SMTP_USER "$SMTP" username
  kv GOTRUE_SMTP_PASS "$SMTP" password
  kv GOTRUE_EXTERNAL_APPLE_CLIENT_ID "$PROVIDERS" apple_client_id
  kv GOTRUE_EXTERNAL_APPLE_SECRET "$PROVIDERS" apple_secret
  kv GOTRUE_EXTERNAL_GOOGLE_CLIENT_ID "$PROVIDERS" google_client_id
  kv GOTRUE_EXTERNAL_GOOGLE_SECRET "$PROVIDERS" google_secret
} > gotrue-secrets.env
kv TUNNEL_TOKEN "$TUNNEL" token > tunnel.env

aws ecr get-login-password | docker login --username AWS --password-stdin "$ECR" >/dev/null
PROFILES=()
case "$STAGE" in
  data) ;;
  app) PROFILES=(--profile app) ;;
  live) PROFILES=(--profile app --profile live) ;;
  *) echo "unknown stage: $STAGE" >&2; exit 1 ;;
esac
C=(docker compose -f "compose.$ROLE.yml")
if [ "$ROLE" = burst ] && [ "$STAGE" != live ]; then echo "burst: nothing to run at stage $STAGE"; exit 0; fi
"${C[@]}" "${PROFILES[@]}" pull -q
"${C[@]}" "${PROFILES[@]}" up -d --remove-orphans
docker image prune -af >/dev/null 2>&1 || true
"${C[@]}" ps --format '{{.Service}} {{.State}} {{.Health}}'
echo "deployed tag=$TAG stage=$STAGE role=$ROLE"
