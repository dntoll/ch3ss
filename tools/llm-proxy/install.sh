#!/bin/sh
# Installs the LLM proxy. Run as root inside the VM, from a directory with
# proxy.js, llm-proxy.service and env.example (llm-proxy-install.sh on the
# Proxmox host does this). Safe to run again: the key in /etc/llm-proxy/env
# is kept.
set -eu
SRC=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" = 0 ] || { echo "Run as root." >&2; exit 1; }
for f in proxy.js llm-proxy.service env.example; do
    [ -f "$SRC/$f" ] || { echo "Missing $SRC/$f" >&2; exit 1; }
done
command -v node >/dev/null || { echo "node is missing" >&2; exit 1; }

# System user without shell or home.
if ! id llmproxy >/dev/null 2>&1; then
    useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin llmproxy
fi

# Code: root-owned copy that developer cannot change.
install -d -o root -g root -m 0755 /opt/llm-proxy
install -o root -g root -m 0644 "$SRC/proxy.js" /opt/llm-proxy/proxy.js

# Config with the key: root only. An existing file (with the real key) is kept.
install -d -o root -g root -m 0700 /etc/llm-proxy
if [ ! -f /etc/llm-proxy/env ]; then
    install -o root -g root -m 0600 "$SRC/env.example" /etc/llm-proxy/env
    echo "Created /etc/llm-proxy/env with UPSTREAM_KEY=REPLACE_ME."
fi
chown root:root /etc/llm-proxy/env
chmod 0600 /etc/llm-proxy/env

install -o root -g root -m 0644 "$SRC/llm-proxy.service" /etc/systemd/system/llm-proxy.service

# Point the app at the proxy, without a real key in its environment.
# The app runs under agent-devserver.service (agent-admin web tier).
if [ -f /etc/systemd/system/agent-devserver.service ]; then
    install -d -m 0755 /etc/systemd/system/agent-devserver.service.d
    cat > /etc/systemd/system/agent-devserver.service.d/llm-proxy.conf <<'EOF'
[Service]
Environment=LLM_API_URL=http://127.0.0.1:8787/v1
Environment=LLM_API_KEY=dummy
Environment=LLM_MODEL=proxy
EOF
    echo "agent-devserver.service now uses the proxy (LLM_API_URL=http://127.0.0.1:8787/v1)."
else
    echo "NOTE: agent-devserver.service not found; set LLM_API_URL/LLM_API_KEY for the app yourself." >&2
fi

systemctl daemon-reload
systemctl enable llm-proxy.service >/dev/null
systemctl restart llm-proxy.service
if systemctl is-active -q agent-devserver.service; then
    systemctl restart agent-devserver.service
    echo "Restarted agent-devserver.service."
fi

sleep 1
systemctl --no-pager --lines=0 status llm-proxy.service || true
ss -ltnp | grep ':8787 ' || true
if grep -q '^UPSTREAM_KEY=REPLACE_ME' /etc/llm-proxy/env; then
    echo "Key not set yet: the proxy answers 503 until llm-proxy-key.sh has been run."
fi
