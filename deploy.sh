#!/usr/bin/env bash
set -u
cd "$(dirname "$0")"

gcloud alpha run deploy placeholder \
  --project united-weaver-z3x0l \
  --region asia-east1 \
  --source . \
  --no-build \
  --base-image=nodejs22 \
  --run-upload \
  --no-cpu-boost \
  --min-instances=0 \
  --max-instances=1 \
  --concurrency=80 \
  --memory=512Mi \
  --cpu=1 \
  --port=8080 \
  --timeout=300 \
  --allow-unauthenticated \
  --quiet > /home/antigravity/deploy.log 2>&1
rc=$?
echo "$rc" > /home/antigravity/deploy.rc
exit "$rc"
