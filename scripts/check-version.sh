#!/usr/bin/env bash
# Fails a pull request that changes an app without bumping that app's version,
# or without a changelog entry for the new version. See CLAUDE.md, "Versioning".
#   scripts/check-version.sh <base-ref>     e.g. origin/main
#
# Two apps, versioned separately:
#   - Server + web app: VERSION, CHANGELOG.md (everything in src/ except the
#     iPad app, plus the Dockerfile).
#   - iPad app: MARKETING_VERSION in its Xcode project,
#     src/WhitePad.iPad/CHANGELOG.md.
set -euo pipefail

base_ref="${1:-origin/main}"
merge_base="$(git merge-base "$base_ref" HEAD)"
semver='^[0-9]+\.[0-9]+\.[0-9]+$'
pbxproj='src/WhitePad.iPad/WhitePad.iPad.xcodeproj/project.pbxproj'
failed=0

server_version() { # <ref or empty for the working tree>
  if [[ -z "$1" ]]; then cat VERSION; else git show "$1:VERSION" 2>/dev/null || true; fi | tr -d '[:space:]'
}

ipad_version() { # <ref or empty for the working tree>
  if [[ -z "$1" ]]; then cat "$pbxproj"; else git show "$1:$pbxproj" 2>/dev/null || true; fi |
    grep -oE 'MARKETING_VERSION = [^;]+' | head -1 | sed 's/MARKETING_VERSION = //; s/"//g' || true
}

# check <name> <version-fn> <version-file> <changelog> <pathspec>...
check() {
  local name="$1" version_fn="$2" version_file="$3" changelog="$4"
  shift 4
  local changes new old highest
  changes="$(git diff --name-only "$merge_base" HEAD -- "$@" | head -20)"
  if [[ -z "$changes" ]]; then
    echo "$name: no changes, no version bump needed."
    return
  fi

  new="$("$version_fn" "")"
  old="$("$version_fn" "$merge_base")"
  # A version that isn't MAJOR.MINOR.PATCH yet (the iPad project started at
  # "1.0") counts as no version: this is the first numbered one.
  [[ "$old" =~ $semver ]] || old=""

  if [[ ! "$new" =~ $semver ]]; then
    echo "::error file=$version_file::$name version must be MAJOR.MINOR.PATCH, got '$new'."
    failed=1
    return
  fi

  if [[ -n "$old" ]]; then
    highest="$(printf '%s\n%s\n' "$old" "$new" | sort -V | tail -1)"
    if [[ "$new" == "$old" || "$highest" != "$new" ]]; then
      local where="$version_file"
      [[ "$version_file" == "$pbxproj" ]] && where="MARKETING_VERSION in $pbxproj, every build configuration"
      echo "::error file=$version_file::This PR changes the $name but its version is still $old (needs to go up: $where)."
      echo "Bump PATCH for fixes and small tweaks, MINOR for new features, MAJOR for breaking changes (CLAUDE.md, \"Versioning\")."
      echo "Changed $name files include:"
      echo "$changes"
      failed=1
      return
    fi
  fi

  if ! grep -q "^## \[$new\]" "$changelog"; then
    echo "::error file=$changelog::Add a '## [$new]' section to $changelog describing this change."
    failed=1
    return
  fi

  echo "$name: ${old:-(none)} -> $new, with a $changelog entry."
}

check "server and web app" server_version VERSION CHANGELOG.md \
  src Dockerfile ':(exclude)src/WhitePad.iPad'

# Every build configuration of the iPad project must carry the same version.
distinct="$(grep -oE 'MARKETING_VERSION = [^;]+' "$pbxproj" | sort -u | wc -l)"
if [[ "$distinct" -ne 1 ]]; then
  echo "::error file=$pbxproj::MARKETING_VERSION differs between build configurations; set them all to the same version."
  failed=1
fi

# Tests, the integration harness and design notes don't ship in the app.
check "iPad app" ipad_version "$pbxproj" src/WhitePad.iPad/CHANGELOG.md \
  src/WhitePad.iPad \
  ':(exclude)src/WhitePad.iPad/WhitePad.iPadTests' \
  ':(exclude)src/WhitePad.iPad/IntegrationTests' \
  ':(exclude)src/WhitePad.iPad/docs'

exit "$failed"
