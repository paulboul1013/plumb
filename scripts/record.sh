#!/usr/bin/env bash
# Capture from a permitted Bash session when Node cannot spawn Git.
set -euo pipefail
usage() {
  echo 'usage: bash record.sh <slug> <name> -- <command> [args...] | --note' >&2
  exit 2
}
[[ $# -ge 3 ]] || usage
slug=$1 name=$2 mode=$3
shift 3
for part in "$slug" "$name"; do
  [[ -n $part && $part != . && $part != *..* && $part != *[[:space:]/\\]* ]] || usage
done
case "$mode" in
  --) [[ $# -gt 0 ]] || usage ;;
  --note) [[ $# -eq 0 ]] || usage ;;
  *) usage ;;
esac

root=$(git rev-parse --show-toplevel)
cd -- "$root"
sha=$(git rev-parse --verify HEAD)
dir=".plumb/$slug/evidence"
for path in .plumb ".plumb/$slug" "$dir"; do
  if [[ -L $path ]]; then echo "refusing symlink: $path" >&2; exit 2; fi
done
if ! git check-ignore -q .plumb/; then
  exclude=$(git rev-parse --git-path info/exclude)
  [[ ! -L $exclude ]] || exit 2
  mkdir -p -- "$(dirname -- "$exclude")"
  printf '\n.plumb/\n' >> "$exclude"
  git check-ignore -q .plumb/ || { echo 'Evidence must be ignored by Git' >&2; exit 2; }
fi
# Only record clean when the entire checkout is clean. No compatible diff
# digest is available here, so reviewers must rerun checks on a dirty tree.
state=$(git status --porcelain --untracked-files=all --ignore-submodules=none)
diff=clean
[[ -z $state ]] || diff=dirty-unverified
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
stamp=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p -- "$dir"
tmp=$(mktemp -d "$dir/.capture.XXXXXXXX")
trap 'rm -f -- "$tmp/out" "$tmp/err" "$tmp/log"; rmdir -- "$tmp"' EXIT
status=0
if [[ $mode == -- ]]; then
  ( "$@" ) >"$tmp/out" 2>"$tmp/err" || status=$?
else
  cat >"$tmp/out"
fi
{
  if [[ $mode == -- ]]; then
    printf '# cmd:'
    printf ' %q' "$@"
    printf '\n# exit: %d\n' "$status"
  fi
  printf '# cwd: .\n# sha: %s\n# diff: %s\n# time: %s\n\n' "$sha" "$diff" "$now"
  if [[ $mode == -- ]]; then
    printf 'stdout:\n'
    cat "$tmp/out"
    printf '\nstderr:\n'
    cat "$tmp/err"
  else
    cat "$tmp/out"
  fi
} >"$tmp/log"
file="$dir/$stamp-$name-${tmp##*.}.log"
# Publish the complete file without replacing another invocation's evidence.
ln -- "$tmp/log" "$file"
if [[ $mode == -- ]]; then
  cat "$tmp/out"
  cat "$tmp/err" >&2
  [[ ! -s $tmp/err ]] || printf '\n' >&2
fi
echo "recorded: $root/$file" >&2
exit "$status"
