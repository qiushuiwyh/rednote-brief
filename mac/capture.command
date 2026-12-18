#!/bin/zsh -f
# Preserve the caller's working directory for relative image paths.
umask 077
exec /usr/bin/osascript -l JavaScript "${0:A:h}/vision.js" "$@"
