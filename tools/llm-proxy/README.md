# llm-proxy

En liten proxy (Node, inga beroenden) så att coachen i ch3ss kan anropa en
OpenAI-kompatibel modell utan att API-nyckeln någonsin är läsbar för
användaren `developer`, och därmed inte för kodagenten som kör som den
användaren.

## Hur det fungerar

- Lyssnar bara på `127.0.0.1:8787` och har `POST /v1/chat/completions` och
  `GET /health`.
- Läser `UPSTREAM_URL`, `UPSTREAM_KEY`, `MODEL` med flera från
  `/etc/llm-proxy/env` (root, 0600) via systemd. Klientens modell och nyckel
  ignoreras; bara `messages` (och `response_format`) skickas vidare.
- Tak: `MAX_COMPLETION_TOKENS` per anrop (inklusive resonemangstokens),
  `MAX_REQUEST_BYTES` per anrop (413), `REQUESTS_PER_MINUTE` (429) och
  `TOKENS_PER_DAY` (429). Dygnsräknaren ligger i `/var/lib/llm-proxy/usage.json`
  och överlever omstart.
- Loggar (journald) bara tid, status och tokenantal. Felsvar från leverantören
  skickas vidare som status och typ, aldrig med leverantörens text (den kan
  citera delar av nyckeln).
- Tjänsten kör som systemanvändaren `llmproxy` från en root-ägd kopia i
  `/opt/llm-proxy`, med `NoNewPrivileges`, `ProtectSystem=strict`,
  `ProtectHome` och `PrivateTmp`. `developer` kan inte läsa env-filen eller
  processens `/proc/<pid>/environ`.

Appen pekas mot proxyn med en systemd-drop-in för `agent-devserver.service`:
`LLM_API_URL=http://127.0.0.1:8787/v1`, `LLM_API_KEY=dummy`.

## Installation

Filerna här är en versionerad kopia. Installationen körs från Proxmox-värdens
kopia (`/root/agent-admin/llm-proxy`), inte från `~/project`, eftersom
`developer` kan ändra filerna i projektet:

```sh
/root/agent-admin/llm-proxy-install.sh <vm-id>   # installerar, nyckeln = REPLACE_ME
/root/agent-admin/llm-proxy-key.sh <vm-id>       # läser nyckeln med read -s
```

`install.sh` kan också köras som root direkt i VM:en från en katalog med
`proxy.js`, `llm-proxy.service` och `env.example`. `set-key.sh` läser nyckeln
från stdin.

## Kontroll

```sh
curl -s http://127.0.0.1:8787/health          # configured, dagens tokens
journalctl -u llm-proxy -f                    # som root
```

Medvetet: `developer` (och agenten) kan fortfarande *anropa* proxyn. Nyckeln
skyddas, kostnaden begränsas av taken. Lägg gärna även en utgiftsgräns på
nyckeln hos leverantören.
