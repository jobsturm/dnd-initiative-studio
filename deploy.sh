#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
echo "Building D&D Initiative Studio..."
npm run build

if [ -z "${DEPLOY_TARGET:-}" ]; then
  echo "Usage: DEPLOY_TARGET=user@host:/path/to/static/root/ [DEPLOY_URL=https://example.com] ./deploy.sh" >&2
  exit 1
fi

echo "Deploying static bundle to ${DEPLOY_TARGET}..."
rsync -az --delete dist/ "${DEPLOY_TARGET}"

if [ -n "${DEPLOY_URL:-}" ]; then
  echo "Done! Live at ${DEPLOY_URL}"
else
  echo "Done!"
fi
