import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Size,
  Stack,
  type StackProps,
} from "aws-cdk-lib"
import * as autoscaling from "aws-cdk-lib/aws-autoscaling"
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch"
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions"
import * as ec2 from "aws-cdk-lib/aws-ec2"
import * as iam from "aws-cdk-lib/aws-iam"
import * as logs from "aws-cdk-lib/aws-logs"
import * as route53 from "aws-cdk-lib/aws-route53"
import * as s3 from "aws-cdk-lib/aws-s3"
import * as s3assets from "aws-cdk-lib/aws-s3-assets"
import type { Construct } from "constructs"
import { CLIENT_IP_HEADER, RATE_LIMITS } from "./cloudflare"
import {
  BACKEND_REPOSITORY,
  GOTRUE_POOL_SIZE,
  IMAGES,
  PREFIX,
  type UnfurlConfig,
} from "./config"
import { DB_SETUP_PY } from "./db-setup"

const here = path.dirname(fileURLToPath(import.meta.url))

export interface LeanStackProps extends StackProps {
  config: UnfurlConfig
}

/** What the burst group scales on (the primary server's load). */
export const BURST = {
  maxServers: 2,
  cpuOutPercent: 60,
  cpuInPercent: 25,
  memoryOutPercent: 90,
  memoryInPercent: 85,
} as const

/** Burst servers reach the primary at this private name. */
const ZONE = `lean.${PREFIX}`
const PRIMARY_HOST = `primary.${ZONE}`

/** As prod-stack's NGINX_CONF, plus Docker's bridge as a trusted hop: the
 * tunnel reaches the proxy through the published port. */
const NGINX_CONF = `server {
  listen 8080;
  set_real_ip_from 10.0.0.0/8;
  set_real_ip_from 172.16.0.0/12;
  real_ip_header ${CLIENT_IP_HEADER};
  client_max_body_size 1m;
  location = /auth/v1/health {
    proxy_pass http://127.0.0.1:9999/health;
  }
  location /auth/v1/ {
    proxy_pass http://127.0.0.1:9999/;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_read_timeout 60s;
  }
  location / {
    return 404;
  }
}
`

const envFile = (vars: Record<string, string>) =>
  `${Object.entries(vars)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n")}\n`

/**
 * Unfurl's pre-release production (ADR-0042): the whole backend on one
 * small server, in an Auto Scaling group of one that replaces it if it
 * dies, with its database on a disk that outlives it, and a burst group of
 * same-size servers that adds API capacity under load. It lives in the VPC
 * the production stack made and reads that stack's secrets and media bucket.
 */
export class LeanStack extends Stack {
  constructor(scope: Construct, id: string, props: LeanStackProps) {
    super(scope, id, props)
    const { config } = props
    const zoneA = `${this.region}a`
    const vpc = ec2.Vpc.fromLookup(this, "Vpc", { vpcName: PREFIX })
    const publicUrl = `https://${config.apiHost}`
    const issuer = `${publicUrl}/auth/v1`
    const mediaBucketName = `${PREFIX}-media-${this.account}`
    const smtpHost = `email-smtp.${this.region}.amazonaws.com`
    const fromAddress = config.emailDomain
      ? `noreply@${config.emailDomain}`
      : ""

    // Nothing admits the internet: requests arrive through the Cloudflare
    // tunnel cloudflared opens outward. Shell access is SSM Session Manager.
    const primarySg = new ec2.SecurityGroup(this, "PrimarySg", {
      vpc,
      securityGroupName: `${PREFIX}-lean-primary`,
      description: "Unfurl primary server",
    })
    const burstSg = new ec2.SecurityGroup(this, "BurstSg", {
      vpc,
      securityGroupName: `${PREFIX}-lean-burst`,
      description: "Unfurl burst servers",
    })
    for (const [port, what] of [
      [5432, "Postgres"],
      [6379, "Valkey"],
      [8080, "Sign-in proxy"],
    ] as const) {
      primarySg.addIngressRule(burstSg, ec2.Port.tcp(port), what)
    }

    const data = new ec2.Volume(this, "Data", {
      volumeName: `${PREFIX}-data`,
      availabilityZone: zoneA,
      size: Size.gibibytes(20),
      volumeType: ec2.EbsDeviceVolumeType.GP3,
      encrypted: true,
      removalPolicy: RemovalPolicy.RETAIN,
    })
    const zone = new route53.PrivateHostedZone(this, "Zone", {
      zoneName: ZONE,
      vpc,
    })
    const dumps = new s3.Bucket(this, "Dumps", {
      bucketName: `${PREFIX}-db-dumps-${this.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.RETAIN,
      lifecycleRules: [{ expiration: Duration.days(14) }],
    })
    const logGroup = new logs.LogGroup(this, "Logs", {
      logGroupName: `/${PREFIX}/lean`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.RETAIN,
    })
    const files = new s3assets.Asset(this, "ServerFiles", {
      path: path.join(here, "..", "server"),
    })

    const role = new iam.Role(this, "ServerRole", {
      roleName: `${PREFIX}-lean-server`,
      assumedBy: new iam.ServicePrincipal("ec2.amazonaws.com"),
      managedPolicies: [
        "AmazonSSMManagedInstanceCore",
        "CloudWatchAgentServerPolicy",
        "AmazonEC2ContainerRegistryReadOnly",
      ].map((n) => iam.ManagedPolicy.fromAwsManagedPolicyName(n)),
    })
    const arn = (service: string, resource: string, region = this.region) =>
      `arn:${this.partition}:${service}:${region}:${this.account}:${resource}`
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["secretsmanager:GetSecretValue"],
        resources: [arn("secretsmanager", `secret:${PREFIX}/*`)],
      }),
    )
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetParameter"],
        resources: [arn("ssm", `parameter/${PREFIX}/lean/*`)],
      }),
    )
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ec2:AttachVolume"],
        resources: [
          arn("ec2", `volume/${data.volumeId}`),
          arn("ec2", "instance/*"),
        ],
      }),
    )
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ec2:DescribeVolumes"],
        resources: ["*"],
      }),
    )
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["route53:ChangeResourceRecordSets"],
        resources: [zone.hostedZoneArn],
      }),
    )
    const media = s3.Bucket.fromBucketName(this, "Media", mediaBucketName)
    media.grantReadWrite(role)
    media.grantDelete(role)
    dumps.grantPut(role)
    logGroup.grantWrite(role)
    files.grantRead(role)

    // Every variable prod-stack.ts set on the Fargate tasks, bar the three
    // that differ per server (role.env, written by server/boot.sh).
    const appEnv: Record<string, string> = {
      ENVIRONMENT: "production",
      PROJECT_NAME: "Unfurl",
      FRONTEND_HOST: config.siteUrl,
      PUBLIC_API_URL: publicUrl,
      FIRST_SUPERUSER: config.adminEmail,
      SUPABASE_JWT_ISSUER: issuer,
      POSTGRES_DB: "app",
      POSTGRES_USER: "postgres",
      POSTGRES_APP_USER: "app_user",
      SMTP_HOST: smtpHost,
      SMTP_PORT: "587",
      SMTP_TLS: "true",
      SMTP_SSL: "false",
      EMAILS_FROM_EMAIL: fromAddress,
      EMAILS_FROM_NAME: "Unfurl",
      // S3 with the server's instance role (the containers reach the
      // metadata service: the launch template allows two hops).
      OBJECT_STORAGE_IAM_AUTH: "true",
      MINIO_ENDPOINT: `https://s3.${this.region}.amazonaws.com`,
      MINIO_REGION: this.region,
      MINIO_DEFAULT_BUCKET: mediaBucketName,
      MEDIA_BUCKET: mediaBucketName,
      OCR_BUCKET: mediaBucketName,
      AWS_DEFAULT_REGION: this.region,
      AI_ENABLED: "true",
      AI_SERVER_FALLBACK: "true",
      DEFAULT_LLM_PROVIDER: "openrouter",
      JOBS_ENABLED: "true",
      PUSH_ENABLED: "true",
      OCR_ENABLED: "false",
      CLIENT_IP_HEADER,
      RATE_LIMIT_AI_PER_MINUTE: String(RATE_LIMITS.aiPerMinute),
      RATE_LIMIT_ACCOUNT_PER_MINUTE: String(RATE_LIMITS.accountPerMinute),
      FORWARDED_ALLOW_IPS: "*",
    }
    const mailPath = "/auth/v1/verify"
    const gotrueEnv: Record<string, string> = {
      GOTRUE_API_HOST: "127.0.0.1",
      GOTRUE_API_PORT: "9999",
      API_EXTERNAL_URL: publicUrl,
      GOTRUE_DB_DRIVER: "postgres",
      GOTRUE_DB_NAMESPACE: "auth",
      GOTRUE_DB_MAX_POOL_SIZE: String(GOTRUE_POOL_SIZE),
      GOTRUE_SITE_URL: config.siteUrl,
      GOTRUE_URI_ALLOW_LIST: config.authRedirectUrls.join(","),
      GOTRUE_DISABLE_SIGNUP: "false",
      GOTRUE_JWT_ISSUER: issuer,
      GOTRUE_JWT_AUD: "authenticated",
      GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated",
      GOTRUE_JWT_ADMIN_ROLES: "service_role",
      GOTRUE_JWT_EXP: "3600",
      GOTRUE_SECURITY_REFRESH_TOKEN_ROTATION_ENABLED: "true",
      GOTRUE_SECURITY_REFRESH_TOKEN_REUSE_INTERVAL: "10",
      GOTRUE_PASSWORD_MIN_LENGTH: "8",
      GOTRUE_EXTERNAL_EMAIL_ENABLED: "true",
      GOTRUE_MAILER_AUTOCONFIRM: String(!config.requireEmailConfirmation),
      GOTRUE_MAILER_SECURE_EMAIL_CHANGE_ENABLED: "true",
      GOTRUE_MAILER_OTP_EXP: "3600",
      GOTRUE_MAILER_URLPATHS_CONFIRMATION: mailPath,
      GOTRUE_MAILER_URLPATHS_INVITE: mailPath,
      GOTRUE_MAILER_URLPATHS_RECOVERY: mailPath,
      GOTRUE_MAILER_URLPATHS_EMAIL_CHANGE: mailPath,
      GOTRUE_SMTP_HOST: smtpHost,
      GOTRUE_SMTP_PORT: "587",
      GOTRUE_SMTP_ADMIN_EMAIL: fromAddress,
      GOTRUE_SMTP_SENDER_NAME: "Unfurl",
      GOTRUE_SMTP_MAX_FREQUENCY: "1s",
      GOTRUE_RATE_LIMIT_HEADER: "X-Real-IP",
      GOTRUE_RATE_LIMIT_EMAIL_SENT: "30",
      GOTRUE_RATE_LIMIT_TOKEN_REFRESH: "150",
      GOTRUE_RATE_LIMIT_VERIFY: "30",
      GOTRUE_RATE_LIMIT_OTP: "30",
      GOTRUE_EXTERNAL_APPLE_ENABLED: String(config.appleSignIn),
      GOTRUE_EXTERNAL_GOOGLE_ENABLED: String(config.googleSignIn),
      GOTRUE_EXTERNAL_APPLE_REDIRECT_URI: `${issuer}/callback`,
      GOTRUE_EXTERNAL_GOOGLE_REDIRECT_URI: `${issuer}/callback`,
      GOTRUE_LOG_LEVEL: "info",
    }

    const registry = `${this.account}.dkr.ecr.${this.region}.amazonaws.com`
    const userData = (serverRole: "primary" | "burst") => {
      const stackEnv = envFile({
        ROLE: serverRole,
        REGION: this.region,
        ECR: registry,
        BACKEND_REPOSITORY,
        VOLUME_ID: data.volumeId,
        ZONE_ID: zone.hostedZoneId,
        PRIMARY_HOST,
        DUMP_BUCKET: dumps.bucketName,
        LOG_GROUP: logGroup.logGroupName,
        GOTRUE_IMAGE: IMAGES.gotrue,
        NGINX_IMAGE: IMAGES.nginx,
        CLOUDFLARED_IMAGE: IMAGES.cloudflared,
      })
      const write = (name: string, body: string) =>
        `cat > /opt/unfurl/${name} <<'UNFURL_EOF'\n${body}UNFURL_EOF`
      const ud = ec2.UserData.forLinux()
      ud.addCommands(
        "set -euxo pipefail",
        "mkdir -p /opt/unfurl && cd /opt/unfurl",
        write("stack.env", stackEnv),
        write("app.env", envFile(appEnv)),
        write("gotrue.env", envFile(gotrueEnv)),
        write("nginx.conf", NGINX_CONF),
        write("db-setup.py", `${DB_SETUP_PY.trim()}\n`),
        `aws s3 cp ${files.s3ObjectUrl} /tmp/server.zip --region ${this.region}`,
        "python3 -m zipfile -e /tmp/server.zip /opt/unfurl",
        "bash /opt/unfurl/boot.sh > /var/log/unfurl-boot.log 2>&1",
      )
      return ud
    }
    const template = (
      name: string,
      serverRole: "primary" | "burst",
      securityGroup: ec2.ISecurityGroup,
    ) =>
      new ec2.LaunchTemplate(this, `${name}Template`, {
        launchTemplateName: `${PREFIX}-lean-${serverRole}`,
        instanceType: ec2.InstanceType.of(
          ec2.InstanceClass.T4G,
          ec2.InstanceSize.SMALL,
        ),
        machineImage: ec2.MachineImage.latestAmazonLinux2023({
          cpuType: ec2.AmazonLinuxCpuType.ARM_64,
        }),
        role,
        securityGroup,
        // The one route out (no NAT); nothing is admitted in.
        associatePublicIpAddress: true,
        requireImdsv2: true,
        httpPutResponseHopLimit: 2,
        blockDevices: [
          {
            deviceName: "/dev/xvda",
            volume: ec2.BlockDeviceVolume.ebs(20, {
              volumeType: ec2.EbsDeviceVolumeType.GP3,
              encrypted: true,
            }),
          },
        ],
        userData: userData(serverRole),
      })

    // One server, replaced by itself when it fails. It stays in the data
    // disk's zone, because a disk attaches only within its zone.
    const primary = new autoscaling.AutoScalingGroup(this, "Primary", {
      autoScalingGroupName: `${PREFIX}-primary`,
      vpc,
      vpcSubnets: {
        subnetType: ec2.SubnetType.PUBLIC,
        availabilityZones: [zoneA],
      },
      launchTemplate: template("Primary", "primary", primarySg),
      minCapacity: 1,
      maxCapacity: 1,
    })
    const burst = new autoscaling.AutoScalingGroup(this, "Burst", {
      autoScalingGroupName: `${PREFIX}-burst`,
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      launchTemplate: template("Burst", "burst", burstSg),
      minCapacity: 0,
      maxCapacity: BURST.maxServers,
    })

    // Out when the primary's CPU or memory runs high; in only when both are
    // low again (one expression, so the two never pull against each other).
    const dims = { AutoScalingGroupName: primary.autoScalingGroupName }
    const cpu = new cloudwatch.Metric({
      namespace: "AWS/EC2",
      metricName: "CPUUtilization",
      dimensionsMap: dims,
      period: Duration.minutes(5),
      statistic: "Average",
    })
    const memory = new cloudwatch.Metric({
      namespace: "CWAgent",
      metricName: "mem_used_percent",
      dimensionsMap: dims,
      period: Duration.minutes(5),
      statistic: "Average",
    })
    const step = (name: string, adjustment: number) => {
      const action = new autoscaling.StepScalingAction(this, name, {
        autoScalingGroup: burst,
        adjustmentType: autoscaling.AdjustmentType.CHANGE_IN_CAPACITY,
        estimatedInstanceWarmup: Duration.minutes(5),
      })
      if (adjustment > 0) action.addAdjustment({ adjustment, lowerBound: 0 })
      else action.addAdjustment({ adjustment, upperBound: 0 })
      return new cwActions.AutoScalingAction(action)
    }
    const out = step("ScaleOut", 1)
    new cloudwatch.Alarm(this, "CpuHigh", {
      alarmName: `${PREFIX}-lean-cpu-high`,
      alarmDescription: "Primary CPU high: add a burst server",
      metric: cpu,
      threshold: BURST.cpuOutPercent,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(out)
    new cloudwatch.Alarm(this, "MemoryHigh", {
      alarmName: `${PREFIX}-lean-memory-high`,
      alarmDescription: "Primary memory high: add a burst server",
      metric: memory,
      threshold: BURST.memoryOutPercent,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(out)
    new cloudwatch.Alarm(this, "Quiet", {
      alarmName: `${PREFIX}-lean-quiet`,
      alarmDescription:
        "Primary CPU and memory both low: remove a burst server",
      metric: new cloudwatch.MathExpression({
        expression: `IF(cpu < ${BURST.cpuInPercent} AND mem < ${BURST.memoryInPercent}, 0, 1)`,
        usingMetrics: { cpu, mem: memory },
        period: Duration.minutes(5),
      }),
      threshold: 0,
      comparisonOperator:
        cloudwatch.ComparisonOperator.LESS_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 3,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(step("ScaleIn", -1))

    new CfnOutput(this, "DataVolume", { value: data.volumeId })
    new CfnOutput(this, "DumpsBucket", { value: dumps.bucketName })
    new CfnOutput(this, "LogGroup", { value: logGroup.logGroupName })
    new CfnOutput(this, "PrimarySecurityGroup", {
      value: primarySg.securityGroupId,
    })
  }
}
