#!/bin/sh
cd "$(dirname "$0")/.." || exit 1
(cd ../../packages/ui && bun run storybook:build >/dev/null) || exit 1
rm -rf static/storybook
cp -R ../../packages/ui/dist/storybook static/storybook
