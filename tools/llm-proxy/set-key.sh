#!/bin/sh
# Sets UPSTREAM_KEY in /etc/llm-proxy/env from stdin. Run as root inside the
# VM (llm-proxy-key.sh on the Proxmox host pipes the key here). The key is
# never an argument, never echoed and only written to the root-only env file.
set -eu
ENV=/etc/llm-proxy/env
[ "$(id -u)" = 0 ] || { echo "Run as root." >&2; exit 1; }
[ -f "$ENV" ] || { echo "$ENV is missing; run the install first." >&2; exit 1; }

IFS= read -r KEY || true
case $KEY in
    "") echo "No key received." >&2; exit 1 ;;
    *[!A-Za-z0-9_-]*) echo "Key contains unexpected characters; not saved." >&2; exit 1 ;;
esac

umask 077
tmp=$(mktemp /etc/llm-proxy/env.XXXXXX)
grep -v '^UPSTREAM_KEY=' "$ENV" > "$tmp" || true
printf 'UPSTREAM_KEY=%s\n' "$KEY" >> "$tmp"
KEY=""
chown root:root "$tmp"
chmod 0600 "$tmp"
mv "$tmp" "$ENV"

systemctl restart llm-proxy.service
sleep 1
systemctl is-active llm-proxy.service
echo "Key saved (length not shown). Proxy restarted."
