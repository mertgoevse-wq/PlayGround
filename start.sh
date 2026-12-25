#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
cd "$PROJECT_DIR"
PORT="${PORT:-3000}"
[[ "$PORT" =~ ^[0-9]+$ ]] && (( PORT > 0 && PORT < 65536 )) || { echo "PORT must be between 1 and 65535." >&2; exit 1; }

if [[ -f "$PROJECT_DIR/package.json" ]]; then
  if ! command -v npm >/dev/null 2>&1; then
    echo 'npm is required to build this project.' >&2
    exit 1
  fi
  if [[ -f "$PROJECT_DIR/package-lock.json" ]]; then
    /usr/bin/time -p npm ci --no-audit --no-fund
  else
    /usr/bin/time -p npm install --no-audit --no-fund
  fi
  if node -e 'const p=require(process.argv[1]); process.exit(p.scripts?.build ? 0 : 1)' "$PROJECT_DIR/package.json"; then
    /usr/bin/time -p npm run build
  else
    echo 'package.json has no build script; refusing to serve unbuilt package sources.' >&2
    exit 1
  fi
  STATIC_DIR="${BUILD_DIR:-$PROJECT_DIR/dist}"
  [[ "$STATIC_DIR" = /* ]] || STATIC_DIR="$PROJECT_DIR/$STATIC_DIR"
else
  # A plain static project is already built; serve its in-project root directory.
  STATIC_DIR="$PROJECT_DIR"
fi

STATIC_DIR="$(cd "$STATIC_DIR" 2>/dev/null && pwd -P)" || {
  echo "Built static directory does not exist: ${BUILD_DIR:-$PROJECT_DIR/dist}" >&2
  exit 1
}
case "$STATIC_DIR/" in
  "$PROJECT_DIR/"*) ;;
  *) echo "Built static directory must be inside PROJECT_DIR: $STATIC_DIR" >&2; exit 1 ;;
esac
[[ -f "$STATIC_DIR/index.html" ]] || {
  echo "No built index.html found in $STATIC_DIR. Add the app source/build before starting the preview." >&2
  exit 1
}

DEPLOYMENT_FILE="/home/runner/work/_temp/omgithub-web/deployment-output.json"
/usr/bin/time -p mkdir -p "$(dirname "$DEPLOYMENT_FILE")"
/usr/bin/time -p node -e 'const fs=require("node:fs"); fs.writeFileSync(process.argv[1], JSON.stringify({project:process.argv[2], directory:process.argv[3]}, null, 2)+"\n")' \
  "$DEPLOYMENT_FILE" "$PROJECT_DIR" "$STATIC_DIR"

export PORT STATIC_DIR
if ! command -v python3 >/dev/null 2>&1; then
  echo 'python3 is required to serve the built static site.' >&2
  exit 1
fi
echo "Serving $STATIC_DIR on 0.0.0.0:$PORT"
exec /usr/bin/time -p python3 -m http.server "$PORT" --bind 0.0.0.0 --directory "$STATIC_DIR"
