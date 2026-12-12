#!/usr/bin/env bash
# Fails a pull request that changes the app without bumping VERSION, or
# without a CHANGELOG.md entry for the new version. See CLAUDE.md, "Versioning".
#   scripts/check-version.sh <base-ref>     e.g. origin/main
set -euo pipefail

base_ref="${1:-origin/main}"
merge_base="$(git merge-base "$base_ref" HEAD)"

# App changes = anything that ends up in the server, web app or iPad app.
app_changes="$(git diff --name-only "$merge_base" HEAD -- src Dockerfile | head -20)"
if [[ -z "$app_changes" ]]; then
  echo "No app changes (src/, Dockerfile): no version bump needed."
  exit 0
fi

semver='^[0-9]+\.[0-9]+\.[0-9]+$'
new="$(tr -d '[:space:]' < VERSION)"
old="$(git show "$merge_base:VERSION" 2>/dev/null | tr -d '[:space:]' || true)"

if [[ ! "$new" =~ $semver ]]; then
  echo "::error file=VERSION::VERSION must be MAJOR.MINOR.PATCH, got '$new'."
  exit 1
fi

if [[ -n "$old" ]]; then
  highest="$(printf '%s\n%s\n' "$old" "$new" | sort -V | tail -1)"
  if [[ "$new" == "$old" || "$highest" != "$new" ]]; then
    echo "::error file=VERSION::This PR changes the app but VERSION is still $old (needs to go up)."
    echo "Bump PATCH for fixes, MINOR for new features, MAJOR for breaking changes (CLAUDE.md, \"Versioning\")."
    echo "Changed app files include:"
    echo "$app_changes"
    exit 1
  fi
fi

if ! grep -q "^## \[$new\]" CHANGELOG.md; then
  echo "::error file=CHANGELOG.md::Add a '## [$new]' section to CHANGELOG.md describing this change."
  exit 1
fi

echo "VERSION ${old:-(none)} -> $new, with a CHANGELOG entry."
