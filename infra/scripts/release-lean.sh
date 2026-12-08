#!/bin/bash
# Release a backend image to the lean production servers (ADR-0042):
# point the servers at the tag, then have each one pull and restart.
#   infra/scripts/release-lean.sh <image tag already in ECR>
set -euo pipefail
TAG=${1:?image tag (12-character git sha) already pushed to ECR}
export AWS_REGION=${AWS_REGION:-ap-southeast-1}
aws ecr describe-images --repository-name unfurl-backend --image-ids imageTag="$TAG" >/dev/null
aws ssm put-parameter --name /unfurl/lean/image-tag --type String --value "$TAG" --overwrite >/dev/null
IDS=$(aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names unfurl-primary unfurl-burst \
  --query 'AutoScalingGroups[].Instances[?LifecycleState==`InService`].InstanceId' --output text)
[ -n "$IDS" ] || { echo "no servers in service" >&2; exit 1; }
# shellcheck disable=SC2086
CMD=$(aws ssm send-command --instance-ids $IDS --document-name AWS-RunShellScript \
  --parameters 'commands=["/opt/unfurl/deploy.sh 2>&1 | tail -15"],executionTimeout=["1800"]' \
  --query Command.CommandId --output text)
for ID in $IDS; do
  aws ssm wait command-executed --command-id "$CMD" --instance-id "$ID" || true
  aws ssm get-command-invocation --command-id "$CMD" --instance-id "$ID" \
    --query '[InstanceId,Status,StandardOutputContent]' --output text
done
aws ssm list-command-invocations --command-id "$CMD" --query 'CommandInvocations[].Status' --output text | grep -qv Success && exit 1
echo "RELEASED $TAG"
