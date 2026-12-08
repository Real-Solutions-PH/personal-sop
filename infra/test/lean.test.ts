import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { App } from "aws-cdk-lib"
import { Match, Template } from "aws-cdk-lib/assertions"
import { loadConfig } from "../lib/config"
import { BURST, LeanStack } from "../lib/lean-stack"

const cdkJson = JSON.parse(
  readFileSync(path.join(import.meta.dir, "..", "cdk.json"), "utf8"),
)
// The VPC lookup's answer, as `cdk synth` cached it (committed).
const lookups = JSON.parse(
  readFileSync(path.join(import.meta.dir, "..", "cdk.context.json"), "utf8"),
)
const app = new App({ context: { ...cdkJson.context, ...lookups } })
const config = loadConfig(app.node)
const lean = Template.fromStack(
  new LeanStack(app, "UnfurlLean", {
    env: { account: config.account, region: config.region },
    config,
  }),
)

describe("lean production (ADR-0042)", () => {
  test("one self-healing primary server and a burst group that rests at zero", () => {
    lean.hasResourceProperties("AWS::AutoScaling::AutoScalingGroup", {
      AutoScalingGroupName: "unfurl-primary",
      MinSize: "1",
      MaxSize: "1",
    })
    lean.hasResourceProperties("AWS::AutoScaling::AutoScalingGroup", {
      AutoScalingGroupName: "unfurl-burst",
      MinSize: "0",
      MaxSize: String(BURST.maxServers),
    })
  })

  test("same small Graviton size for both, IMDSv2 with a hop for containers", () => {
    const templates = lean.findResources("AWS::EC2::LaunchTemplate")
    expect(Object.keys(templates)).toHaveLength(2)
    for (const t of Object.values(templates)) {
      const d = t.Properties.LaunchTemplateData
      expect(d.InstanceType).toBe("t4g.small")
      expect(d.MetadataOptions).toMatchObject({
        HttpTokens: "required",
        HttpPutResponseHopLimit: 2,
      })
    }
  })

  test("the data disk is kept when the stack or the server goes", () => {
    lean.hasResource("AWS::EC2::Volume", { DeletionPolicy: "Retain" })
  })

  test("nothing is admitted from the internet; only burst servers reach the primary", () => {
    for (const sg of Object.values(
      lean.findResources("AWS::EC2::SecurityGroup"),
    )) {
      expect(sg.Properties.SecurityGroupIngress ?? []).toEqual([])
    }
    const ports = Object.values(
      lean.findResources("AWS::EC2::SecurityGroupIngress"),
    ).map((r) => r.Properties.FromPort)
    expect(ports.sort()).toEqual([5432, 6379, 8080])
  })

  test("scale out on CPU or memory, in only when both are low", () => {
    lean.resourceCountIs("AWS::AutoScaling::ScalingPolicy", 2)
    lean.hasResourceProperties("AWS::CloudWatch::Alarm", {
      AlarmName: "unfurl-lean-quiet",
      Metrics: Match.anyValue(),
    })
  })

  test("database dumps expire after 14 days", () => {
    lean.hasResourceProperties("AWS::S3::Bucket", {
      BucketName: "unfurl-db-dumps-619648596614",
      LifecycleConfiguration: {
        Rules: [Match.objectLike({ ExpirationInDays: 14, Status: "Enabled" })],
      },
    })
  })
})
