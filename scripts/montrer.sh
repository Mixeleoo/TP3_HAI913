#!/bin/sh
# raccourci : sh scripts/montrer.sh nominal (etc)
exec node "$(dirname "$0")/montrer.mjs" "$@"
