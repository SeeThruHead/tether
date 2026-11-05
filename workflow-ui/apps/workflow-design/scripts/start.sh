#!/bin/sh
cd "$(dirname "$0")/.." || exit 1
bun run storybook || exit 1
bun run props >/dev/null
docusaurus start --host "${HOST:-127.0.0.1}" --port "${PORT:-3220}" --no-open
