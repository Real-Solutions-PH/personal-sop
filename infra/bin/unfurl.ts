#!/usr/bin/env bun
import { App, Tags } from "aws-cdk-lib"
import { CiStack } from "../lib/ci-stack"
import { loadConfig } from "../lib/config"
import { LeanStack } from "../lib/lean-stack"
import { ProdStack } from "../lib/prod-stack"

const app = new App()
const config = loadConfig(app.node)
const env = { account: config.account, region: config.region }

new CiStack(app, "UnfurlCi", {
  env,
  config,
  description: "Unfurl: ECR repository and the GitHub OIDC deploy role",
})

// With its managed backend on, the production stack needs an image tag;
// `cdk deploy UnfurlCi` alone (the first step, before any image exists)
// does not.
if (config.imageTag || !config.managedBackend) {
  new ProdStack(app, "UnfurlProd", {
    env,
    config,
    description:
      "Unfurl production base: VPC, S3, SES, Secrets Manager; with unfurl:managedBackend on, also ECS Fargate on Graviton (API, worker, GoTrue, Cloudflare Tunnel), RDS, ElastiCache and alarms",
    terminationProtection: true,
  })
}

// Pre-release production (ADR-0042): the whole backend on one server.
new LeanStack(app, "UnfurlLean", {
  env,
  config,
  description:
    "Unfurl pre-release production: one self-healing EC2 server (API, worker, GoTrue, Postgres, Valkey, Cloudflare Tunnel) and a burst group",
  terminationProtection: true,
})

Tags.of(app).add("project", "unfurl")
Tags.of(app).add("managed-by", "cdk")
