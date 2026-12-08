#!/bin/bash
# First boot of a server (user data runs this once per instance). The stack
# wrote stack.env, app.env, gotrue.env, nginx.conf and db-setup.py beside it.
set -euxo pipefail
cd /opt/unfurl
set -a; . ./stack.env; set +a
export AWS_DEFAULT_REGION="$REGION"
md() { curl -s -H "X-aws-ec2-metadata-token: $(curl -sX PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 300')" "http://169.254.169.254/latest/meta-data/$1"; }

dnf install -y docker jq amazon-cloudwatch-agent
mkdir -p /usr/libexec/docker/cli-plugins
BASE=https://github.com/docker/compose/releases/latest/download
curl -fsSL -o /tmp/docker-compose-linux-aarch64 "$BASE/docker-compose-linux-aarch64"
curl -fsSL -o /tmp/compose.sha256 "$BASE/docker-compose-linux-aarch64.sha256"
(cd /tmp && sha256sum -c compose.sha256)
install -m 755 /tmp/docker-compose-linux-aarch64 /usr/libexec/docker/cli-plugins/docker-compose

# 2 GB of swap: the buffer for a short memory spike.
if [ ! -f /swapfile ]; then
  dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
  chmod 600 /swapfile; mkswap /swapfile; swapon /swapfile
  echo "/swapfile none swap sw 0 0" >> /etc/fstab
fi

if [ "$ROLE" = primary ]; then
  # The data disk outlives the server: take it (the server this one
  # replaces may still be letting go), format it only if it is blank.
  ID="$(md instance-id)"
  for i in $(seq 1 60); do
    aws ec2 attach-volume --volume-id "$VOLUME_ID" --instance-id "$ID" --device /dev/sdf && break
    aws ec2 describe-volumes --volume-ids "$VOLUME_ID" --query 'Volumes[0].Attachments[0].InstanceId' --output text | grep -q "$ID" && break
    sleep 10
  done
  DEV="/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_${VOLUME_ID/-/}"
  for i in $(seq 1 30); do [ -e "$DEV" ] && break; sleep 2; done
  # Never -F: mkfs refuses a disk that already holds a filesystem.
  [ -n "$(lsblk -dno FSTYPE "$DEV")" ] || mkfs.ext4 -L unfurl-data "$DEV" </dev/null
  mkdir -p /data
  grep -q unfurl-data /etc/fstab || echo "LABEL=unfurl-data /data ext4 defaults,nofail 0 2" >> /etc/fstab
  mount /data
  mkdir -p /data/postgres
  # Burst servers find the database, cache and sign-in at this name.
  aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch "{\"Changes\":[{\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"$PRIMARY_HOST\",\"Type\":\"A\",\"TTL\":30,\"ResourceRecords\":[{\"Value\":\"$(md local-ipv4)\"}]}}]}"
  echo "127.0.0.1 api.unfurl.internal auth.unfurl.internal" >> /etc/hosts
  printf 'POSTGRES_SERVER=postgres\nPOSTGRES_PORT=5432\nREDIS_URL=redis://valkey:6379/0\nSUPABASE_URL=http://gotrue:8080\n' > role.env
  cat > /etc/systemd/system/unfurl-backup.service <<UNIT
[Unit]
Description=Unfurl nightly database dump
[Service]
Type=oneshot
ExecStart=/opt/unfurl/backup.sh
UNIT
  cat > /etc/systemd/system/unfurl-backup.timer <<UNIT
[Unit]
Description=Unfurl nightly database dump (02:30 Manila)
[Timer]
OnCalendar=*-*-* 18:30:00 UTC
Persistent=true
[Install]
WantedBy=timers.target
UNIT
else
  echo "127.0.0.1 api.unfurl.internal" >> /etc/hosts
  printf 'POSTGRES_SERVER=%s\nPOSTGRES_PORT=5432\nREDIS_URL=redis://%s:6379/0\nSUPABASE_URL=http://%s:8080\n' "$PRIMARY_HOST" "$PRIMARY_HOST" "$PRIMARY_HOST" > role.env
  # The primary's address changes when it is replaced: keep the tunnel's
  # sign-in route pointing at it.
  cat > /opt/unfurl/auth-host.sh <<'SH'
#!/bin/bash
. /opt/unfurl/stack.env
IP="$(getent hosts "$PRIMARY_HOST" | awk '{print $1}')"
[ -n "$IP" ] || exit 0
grep -q "^$IP auth.unfurl.internal$" /etc/hosts && exit 0
sed -i '/ auth.unfurl.internal$/d' /etc/hosts
echo "$IP auth.unfurl.internal" >> /etc/hosts
SH
  chmod +x /opt/unfurl/auth-host.sh; /opt/unfurl/auth-host.sh
  cat > /etc/systemd/system/unfurl-auth-host.service <<UNIT
[Service]
Type=oneshot
ExecStart=/opt/unfurl/auth-host.sh
UNIT
  cat > /etc/systemd/system/unfurl-auth-host.timer <<UNIT
[Timer]
OnBootSec=30
OnUnitActiveSec=30
[Install]
WantedBy=timers.target
UNIT
fi

# Memory and swap, per Auto Scaling group: what the burst group scales on.
cat > /opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json <<'JSON'
{"metrics":{"append_dimensions":{"AutoScalingGroupName":"${aws:AutoScalingGroupName}"},"aggregation_dimensions":[["AutoScalingGroupName"]],"metrics_collected":{"mem":{"measurement":["mem_used_percent"],"metrics_collection_interval":60},"swap":{"measurement":["swap_used_percent"],"metrics_collection_interval":60}}}}
JSON
systemctl enable --now amazon-cloudwatch-agent
systemctl enable --now docker
chmod +x deploy.sh backup.sh
systemctl daemon-reload
[ "$ROLE" = primary ] && systemctl enable --now unfurl-backup.timer || systemctl enable --now unfurl-auth-host.timer
./deploy.sh
