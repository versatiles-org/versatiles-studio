#!/usr/bin/env bash
#
# Removes build-script output directories that no longer belong to any build.
#
#   scripts/prune-build-dirs.sh [--delete] [profile...]
#
# A helper for us, not part of the build. Cargo gives every build script a directory named after a
# fingerprint of its inputs, and starts a fresh one whenever those inputs change - a dependency
# bump, a feature, an environment variable in `.cargo/config.toml`. It never removes the old one.
# Most are kilobytes and nobody notices. `gdal-src` is 1.4 GB each, and seven of them once filled
# the disk mid-build.
#
# `cargo clean` is the blunt version: it also removes the directory in use, so the next build spends
# a quarter of an hour compiling GDAL again. This removes only what nothing points at.
#
# **Cargo is the authority on what is in use, and nothing else is.** Directory mtimes look like they
# would answer this and do not: a build that reuses an output does not touch it, so the live
# directory can be the oldest one there. `--message-format=json` reports `build-script-executed`
# with the real `out_dir` for every script in the build, including the ones it found fresh, so the
# query below costs nothing when there is nothing to build.
#
# **A profile that is not enumerated is not pruned.** The live set is only ever known for the
# configuration just asked about, and `target/release` holds a build this script knows nothing about
# when it is asked about `dev`. Pruning it from a debug query would delete outputs a release build
# needs. So each profile prunes itself or is left alone, which is why profiles are named rather than
# discovered.
#
# **Only the runs of build scripts.** In the layout Cargo uses now, `build/<package>/<hash>/` holds
# every unit Cargo builds, libraries too, and the query below names no library. What tells them apart
# is `run`, the directory a build script's output is recorded in: a unit without one is never
# touched. The layout before that, `build/<package>-<hash>/`, is not read any more - `cargo clean` is
# for that.
#
# **`dev` is asked twice, for `cargo build` and for `cargo check`.** Clippy, `cargo doc` and the editor
# check rather than build, and Cargo runs every build script once more for them: a GDAL of their own.
# Asking about `build` alone would delete it after every `npm run check`. Other profiles are only ever
# built, and checking one would compile that second GDAL just to ask. What `npm run e2e:build` makes
# is not asked about, so it counts as stale.
#
# Worth knowing before running it: removing a live directory would cost a rebuild, never a wrong
# build. Cargo re-runs a build script whose output is missing. The care taken here is about time.

set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

delete=false
profiles=()
for argument in "$@"; do
	case "$argument" in
		--delete) delete=true ;;
		-*) echo "unknown option: $argument" >&2; exit 1 ;;
		*) profiles+=("$argument") ;;
	esac
done
# `dev` writes to `target/debug`; the mapping is cargo's, not ours, hence the case below.
[ "${#profiles[@]}" -gt 0 ] || profiles=(dev)

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

total=0
for profile in "${profiles[@]}"; do
	case "$profile" in
		dev) directory=debug; flags=(--profile dev); commands=(build check) ;;
		release) directory=release; flags=(--release); commands=(build) ;;
		*) directory="$profile"; flags=(--profile "$profile"); commands=(build) ;;
	esac

	build="target/$directory/build"
	[ -d "$build" ] || { echo "$profile: no $build - nothing to prune"; continue; }

	# A no-op when the profile is already built, and a full build when it is not. That is the price
	# of asking, and it is why profiles are named explicitly rather than swept.
	live="$work/$directory.live"
	for command in "${commands[@]}"; do
		cargo "$command" --workspace "${flags[@]}" --message-format=json 2>/dev/null
	done |
		python3 -c '
import sys, json
for line in sys.stdin:
    try:
        message = json.loads(line)
    except ValueError:
        continue
    if message.get("reason") == "build-script-executed":
        print(message["out_dir"])
' | sort -u >"$live"

	# An empty live set means the query failed rather than that everything is stale - refusing here
	# is the difference between pruning and `cargo clean`.
	[ -s "$live" ] || {
		echo "$profile: cargo reported no build scripts at all; refusing to prune" >&2
		exit 1
	}

	# `grep -qxF` rather than an associative array: macOS ships bash 3.2, which has none.
	seen=0
	kept=0
	stale=()
	for run in "$build"/*/*/run; do
		[ -d "$run" ] || continue
		seen=$((seen + 1))
		unit="$(dirname "$run")"
		if grep -qxF "$root/$unit/out" "$live"; then
			kept=$((kept + 1))
		else
			stale+=("$unit")
		fi
	done

	# Cargo has just named directories, so finding none of them means it has moved them again. Saying
	# "0 MB" then is how the last move went unnoticed.
	[ "$kept" -gt 0 ] || {
		echo "$profile: none of $build is where cargo says its build scripts are ($seen seen); refusing to prune" >&2
		exit 1
	}

	# The `+` guards an empty array, which bash 3.2 calls unbound under `set -u`.
	for unit in ${stale[@]+"${stale[@]}"}; do
		name="${unit#"$build"/}"
		size="$(du -sk "$unit" | cut -f1)"
		total=$((total + size))
		if $delete; then
			rm -rf "$unit"
			printf 'removed  %6s MB  %s\n' "$((size / 1024))" "$name"
		else
			printf 'stale    %6s MB  %s\n' "$((size / 1024))" "$name"
		fi
	done
done

verb=$($delete && echo freed || echo reclaimable)
printf '%s: %s MB\n' "$verb" "$((total / 1024))"
$delete || echo 'nothing was removed - re-run with --delete'
