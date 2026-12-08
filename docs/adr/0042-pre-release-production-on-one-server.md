# ADR-0042 — Pre-release production runs on one self-healing server with a burst group

- **Date:** 2026-12-08
- **Status:** accepted (supersedes the Fargate + RDS + ElastiCache topology of ADR-0021 until launch)
- **Deciders:** Kai (2026-12-08: "the leanest possible setup for the app… we are still in the pre-release", then "go, build it and switch"); build session

## Context

November 2026 cost US$110.81 for an app with about ten people on it: four Fargate tasks (US$44.92), RDS `db.t4g.micro` (US$21.43), four public IPv4 addresses (US$14.42), ElastiCache (US$13.82), Secrets Manager (US$3.61). Almost all of it is fixed cost, not use.

Options considered:

1. **Keep the topology, add a NAT instance** to drop three public addresses: saves about US$7.50 and adds a single point of failure for all egress.
2. **One Fargate task with every container, keep RDS:** about US$52 a month; keeps managed backups.
3. **Everything on one EC2 server,** with auto scaling for failure and for load: about US$24 a month before tax.

## Decision

Option 3, in `infra/lib/lean-stack.ts` (stack `UnfurlLean`) and `infra/server/`.

- **Primary server:** one `t4g.small` (2 GB, plus 2 GB swap) in an Auto Scaling group of exactly one, in `ap-southeast-1a`. Docker Compose runs Postgres 18 (pgvector), Valkey, GoTrue with its nginx proxy, the migration, the API, the job worker and cloudflared (`server/compose.primary.yml`). A failed server is replaced by the group; the replacement runs `server/boot.sh`.
- **Data** lives on a separate 20 GB EBS volume (`unfurl-data`, retained), which the replacement attaches and mounts at `/data`. A server failure loses no data.
- **Burst group:** zero to two more `t4g.small` servers running only the API and a tunnel connector (`server/compose.burst.yml`), using the primary's database, cache and sign-in through `primary.lean.unfurl` (a private Route 53 name the primary updates at boot). It adds a server when the primary's CPU is above 60% or its memory above 90% for five minutes, and removes one when CPU is below 25% **and** memory below 85% for fifteen. Cloudflare spreads requests over every connector, so there is no load balancer.
- **The tunnel is unchanged.** cloudflared runs on the host network and `/etc/hosts` maps the ingress rules' names (`api.` and `auth.unfurl.internal`) to the local containers, so `scripts/cloudflare.ts` and the tunnel's configuration did not change. Nothing is admitted from the internet; shell access is SSM Session Manager.
- **Releases** no longer run `cdk deploy`: `infra/scripts/release-lean.sh <tag>` writes the tag to SSM Parameter Store (`/unfurl/lean/image-tag`) and runs `/opt/unfurl/deploy.sh` on every server over SSM. `/unfurl/lean/stage` (`data`, `app`, `live`) says how much of the stack runs.
- **Backups:** one `pg_dumpall` a night to `s3://unfurl-db-dumps-<account>` (kept 14 days). No point-in-time recovery (Kai: "this is something that we don't need").
- **Secrets** stay in Secrets Manager (the names the Fargate stack made); `deploy.sh` reads them with the instance role into root-only env files.

The Fargate stack (`UnfurlProd`) still owns the VPC, the secrets, the media bucket and SES. RDS, ElastiCache, the ECS cluster with its four services and their alarms were deleted on 2026-12-08, after the app was confirmed working on the one server: `cdk.json` sets `unfurl:managedBackend` to `false`, and `prod-stack.ts` builds them only when that flag is on, which is the way back to the ADR-0021 topology at launch. The last RDS data is kept in the manual snapshot `unfurl-final-before-lean-2026-12-08` and in the snapshot CloudFormation takes when it deletes the instance.

## Consequences

- About US$27 a month with tax instead of US$112 (estimate from list prices; measure after one month).
- One availability zone: the data volume cannot leave `ap-southeast-1a`. A zone outage is an outage.
- A primary failure is about five and a half minutes of downtime (measured: 325 s) while the replacement boots; a release restarts the API for a few seconds.
- A lost data volume loses up to a day (the nightly dump). The phones are local-first and can re-upload.
- Valkey is not persisted (rate limits, event replay, stop flags: all safe to lose) and has no password; only the burst security group can reach it.
- Going back to managed services at launch is a planned dump and restore; `prod-stack.ts` is the way back.

## Verification (2026-12-08)

- Rehearsal and final copy from RDS: every table's row count equal on both sides (app: 152 tables, 589,846 rows; auth: 27 tables, 1,447 rows); RDS still held 589,846 rows after the switch.
- Switch 06:07:48–06:09:50 UTC; public `/api/v1/utils/health-check/` and `/auth/v1/health` answered 200 from the new server; S3 and Valkey reached from the API container.
- Memory with everything running: 957 MB of 1,846 MB used, 40 MB of swap.
- Replacement exercised 06:19:12 UTC: the primary was terminated on purpose; the group started a new one, which re-attached the data volume without formatting it and came back with every container healthy. 325 seconds without the API; the same 1,089 `companion_message` rows and 7 users before and after.
- **Not yet exercised:** a burst scale-out.

## Constitution clause deviated from

§ managed services by default for data stores: deviated before launch for cost, with infrastructure code as the way back.
