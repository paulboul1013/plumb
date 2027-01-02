#!/usr/bin/env bash
# Capture from a permitted Bash session when Node cannot spawn Git.
set -euo pipefail
usage() {
  echo 'usage: bash record.sh <slug> <name> (--|--local) <command> [args...] | --note' >&2
  exit 2
}
[[ $# -ge 3 ]] || usage
slug=$1 name=$2 mode=$3
shift 3
for part in "$slug" "$name"; do
  [[ -n $part && $part != . && $part != *..* && $part != *[[:space:]/\\]* ]] || usage
done
case "$mode" in
  --|--local) [[ $# -gt 0 ]] || usage ;;
  --note) [[ $# -eq 0 ]] || usage ;;
  *) usage ;;
esac

helper=$(cd -- "$(dirname -- "$0")" && pwd)/local-check.mjs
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
# Opt in only for deterministic local suites with all inputs in the checkout.
# Never use command output, a note, or an unverifiable tree as a cache hit.
key=
fingerprint() {
  local rev runner
  rev=$(git rev-parse --verify HEAD) || return 1
  runner=$(type -P "$1") || return 1
  git ls-files -z --cached --others --exclude-standard |
    node "$helper" key "$rev" "$runner" "$@"
}
if [[ $mode == --local ]]; then
  mode=--
  if [[ ($1 == node && ${2-} == --test) || ($1 == python3 && ${2-} == -m && ${3-} == unittest) ]]; then
    if key=$(fingerprint "$@") && [[ -n $key ]]; then
      if hit=$(node "$helper" lookup "$dir" "$key"); then
        printf 'reused: %s/%s\n' "$root" "$hit" >&2
        cat -- "$hit"
        exit 0
      fi
    else
      key=
    fi
  fi
fi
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
if [[ -n $key && $status == 0 ]] && after=$(fingerprint "$@") && [[ $key == "$after" ]]; then
  node "$helper" save "$dir" "$key" "$file" || echo 'not cached' >&2
fi
if [[ $mode == -- ]]; then
  cat "$tmp/out"
  cat "$tmp/err" >&2
  [[ ! -s $tmp/err ]] || printf '\n' >&2
fi
echo "recorded: $root/$file" >&2
exit "$status"
