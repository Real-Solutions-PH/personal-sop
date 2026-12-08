#!/bin/bash
# Nightly: every database, as SQL, to the dumps bucket (kept 14 days).
set -euo pipefail
cd /opt/unfurl; . ./stack.env
docker exec unfurl-postgres-1 pg_dumpall -U postgres | gzip | aws s3 cp - "s3://$DUMP_BUCKET/$(date -u +%F).sql.gz" --region "$REGION"
