#!/usr/bin/env bash
set -Eeuo pipefail

# Run by com.docker.compose.update launchd job every 5 minutes from the compose directory
# on the mac mini (e.g. ~/Documents/root). Refreshes compose.yaml from the repo, regenerates
# .env from Infisical (Machine Identity / Universal Auth, no login needed), then pulls and
# (re)starts the stack. `docker compose up -d` only recreates containers whose config actually
# changed, so this is safe to run unconditionally.
#
# Required host env vars: INFISICAL_CLIENT_ID, INFISICAL_CLIENT_SECRET, INFISICAL_PROJECT_ID
# Optional: INFISICAL_ENV (defaults to "prod")
#
# Logs in to Docker Hub on every run with DOCKERHUB_USERNAME and DOCKERHUB_TOKEN from the
# Infisical /deploy folder. These live outside the root folder so they never end up in .env,
# which is passed to the api container. Logging in each run means a login Docker Desktop
# dropped (e.g. after it signed out) is restored within 5 minutes rather than breaking pulls.
#
# Pings healthchecks.io on every run so a silently-broken deploy (expired credentials, a
# launchd job that stopped firing, Docker itself being down, ...) gets noticed within
# minutes instead of discovered by accident weeks later. If this box's check hasn't pinged
# within its grace period, healthchecks.io emails/alerts. Losing network access to
# hc-ping.com must never fail the deploy itself, so every ping is best-effort.
HEALTHCHECK_URL="https://hc-ping.com/b1addef2-6c79-417b-9ad2-8eeaf5e7329b"

log() {
  echo "[$(date -u +'%Y-%m-%dT%H:%M:%SZ')] $*"
}

ping_healthcheck() {
  curl -fsS -m 10 --retry 3 "$1" -o /dev/null || true
}

on_error() {
  log "Deploy failed"
  ping_healthcheck "$HEALTHCHECK_URL/fail"
}
trap on_error ERR

cd "$(dirname "$0")"

: "${INFISICAL_CLIENT_ID:?INFISICAL_CLIENT_ID is not set}"
: "${INFISICAL_CLIENT_SECRET:?INFISICAL_CLIENT_SECRET is not set}"
: "${INFISICAL_PROJECT_ID:?INFISICAL_PROJECT_ID is not set}"
INFISICAL_ENV="${INFISICAL_ENV:-prod}"

log "Starting deploy"
ping_healthcheck "$HEALTHCHECK_URL/start"

log "Refreshing compose.yaml from master"
curl -fsSL https://raw.githubusercontent.com/GeorgeSheppard/api.georgesheppard.dev/master/infra/compose.yaml -o ~/Documents/root/compose.yaml

log "Authenticating with Infisical"
INFISICAL_TOKEN="$(infisical login --method=universal-auth \
  --client-id="$INFISICAL_CLIENT_ID" \
  --client-secret="$INFISICAL_CLIENT_SECRET" \
  --silent --plain)"

log "Exporting secrets from Infisical ($INFISICAL_ENV)"
infisical export \
  --token="$INFISICAL_TOKEN" \
  --projectId="$INFISICAL_PROJECT_ID" \
  --env="$INFISICAL_ENV" \
  --format=dotenv-export > .env

infisical_secret() {
  infisical secrets get "$1" \
    --token="$INFISICAL_TOKEN" \
    --projectId="$INFISICAL_PROJECT_ID" \
    --env="$INFISICAL_ENV" \
    --path=/deploy \
    --silent --plain
}

# Strips whitespace and trailing literal "\n" / "\r" sequences (the Infisical UI can save a
# newline typed after the value as those two characters), then refuses anything empty, with a
# backslash or that isn't plain printable ASCII, which Docker rejects as a malformed auth header.
docker_hub_secret() {
  local value
  value="$(infisical_secret "$1" | LC_ALL=C tr -d '[:space:]' | LC_ALL=C sed -E 's/(\\[nr])+$//')"
  if [[ -z "$value" || "$value" == *\\* ]] || LC_ALL=C grep -q '[^[:graph:]]' <<<"$value"; then
    log "$1 from Infisical /deploy is empty or contains unexpected characters"
    return 1
  fi
  printf '%s' "$value"
}

log "Logging in to Docker Hub"
DOCKERHUB_USERNAME="$(docker_hub_secret DOCKERHUB_USERNAME)"
DOCKERHUB_TOKEN="$(docker_hub_secret DOCKERHUB_TOKEN)"
printf '%s' "$DOCKERHUB_TOKEN" | docker login --username "$DOCKERHUB_USERNAME" --password-stdin
unset DOCKERHUB_TOKEN

log "Pulling images"
docker compose pull

log "Restarting any containers with a changed image or config"
docker compose up -d --remove-orphans

log "Deploy succeeded"
ping_healthcheck "$HEALTHCHECK_URL"
