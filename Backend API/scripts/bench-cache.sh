#!/usr/bin/env bash
# Proves Workers Cache helps: per endpoint, median server time (TTFB minus TCP/TLS setup, so your network
# distance cancels out) of forced misses (unique ?_b= param = old behaviour) vs repeated identical URL.
# Fails if any repeat is not a HIT or isn't faster.
# Usage: scripts/bench-cache.sh [base_url] [runs]
set -u
BASE=${1:-https://cineby-backend-api.agungmethodist78.workers.dev}
N=${2:-5}
PATHS=(
  "/api/movies?page=1"
  "/api/series?page=1"
  "/api/movies/550"
  "/api/search?q=batman"
  "/api/playback/resolve?contentType=movie&contentId=550"
)
median() { sort -n | awk '{a[NR]=$1} END{print a[int((NR+1)/2)]}'; }
fail=0
printf '%-55s %10s %10s %8s %s\n' endpoint miss_ms hit_ms speedup statuses
for p in "${PATHS[@]}"; do
  sep='?'; [[ $p == *\?* ]] && sep='&'
  miss=$(for i in $(seq "$N"); do
    curl -s -o /dev/null -m 40 -w '%{time_starttransfer} %{time_pretransfer}\n' "$BASE$p${sep}_b=$RANDOM$RANDOM" | awk '{print $1-$2}'; done | median)
  curl -s -o /dev/null -m 40 "$BASE$p" # warm
  statuses=""; times=""
  for i in $(seq "$N"); do
    out=$(curl -s -o /dev/null -D - -m 40 -w 'T=%{time_starttransfer} %{time_pretransfer}' "$BASE$p")
    statuses+="$(grep -i '^cf-cache-status' <<<"$out" | awk '{print $2}' | tr -d '\r')," 
    times+="$(awk '{print $1-$2}' <<<"${out##*T=}")"$'\n'
  done
  hit=$(printf '%s' "$times" | median)
  ms() { awk -v t="$1" 'BEGIN{printf "%d", t*1000}'; }
  speed=$(awk -v a="$miss" -v b="$hit" 'BEGIN{printf "%.1fx", a/b}')
  printf '%-55s %10s %10s %8s %s\n' "$p" "$(ms "$miss")" "$(ms "$hit")" "$speed" "$statuses"
  [[ $statuses == *HIT* ]] || { echo "  FAIL: no cache HIT"; fail=1; }
  awk -v a="$miss" -v b="$hit" 'BEGIN{exit !(b<a)}' || { echo "  FAIL: not faster"; fail=1; }
done
exit $fail
