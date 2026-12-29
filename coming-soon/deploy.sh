#!/usr/bin/env bash
set -u
cd "$(dirname "$0")"

gcloud alpha run deploy placeholder-coming-soon \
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
  --labels=managed-by=antigravity \
  --quiet
rc=$?
echo "DEPLOY_PLACEHOLDER_EXIT=$rc"
exit "$rc"
