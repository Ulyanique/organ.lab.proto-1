#!/bin/sh
# Require the event tag, checked-out commit and the default branch to agree.
set -eu
: "${RELEASE_TAG:?missing release tag}"
: "${DEFAULT_BRANCH:?missing default branch}"
: "${GITHUB_SHA:?missing event SHA}"
event_commit="$(git rev-parse --verify "${GITHUB_SHA}^{commit}")"
tag_commit="$(git rev-parse --verify "refs/tags/${RELEASE_TAG}^{commit}")"
head_commit="$(git rev-parse --verify 'HEAD^{commit}')"
if [ "$head_commit" != "$event_commit" ] || [ "$tag_commit" != "$event_commit" ]; then
  echo 'release-ref-check: event, tag and checkout must point to the same commit' >&2
  exit 1
fi
if ! git merge-base --is-ancestor "$event_commit" "refs/remotes/origin/$DEFAULT_BRANCH"; then
  echo 'release-ref-check: tagged commit must belong to the default branch' >&2
  exit 1
fi
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  printf 'commit=%s\n' "$event_commit" >> "$GITHUB_OUTPUT"
fi
echo 'release-ref-check: verified tagged commit is on default branch'
