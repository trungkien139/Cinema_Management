#!/usr/bin/env bash
set -euo pipefail
# Requires mermaid-cli and a Chromium executable supplied in PUPPETEER_CONFIG.
: "${PUPPETEER_CONFIG:?Set PUPPETEER_CONFIG to a Puppeteer JSON config with executablePath}"
MERMAID_CONFIG="${MERMAID_CONFIG:-docs/report/mermaid-theme.json}"
for source in docs/report/diagrams/*.mmd; do
  name="$(basename "$source" .mmd)"
  if [[ -f "docs/report/assets/$name.png" && "$source" -ot "docs/report/assets/$name.png" ]]; then continue; fi
  PUPPETEER_SKIP_DOWNLOAD=1 npm exec --yes --package @mermaid-js/mermaid-cli@11.12.0 -- mmdc -i "$source" -o "docs/report/assets/$name.png" -p "$PUPPETEER_CONFIG" -c "$MERMAID_CONFIG" -b white -s 2
 done
