# TC-IoT — Agente LLM + WhatsApp + Home Assistant

Sistema de monitoramento e controle para um ESP32 com DHT11 e bomba d'água,
comandado por WhatsApp em linguagem natural, com agente LLM local (Ollama) e
regras críticas no Home Assistant.

## Arquitetura

```
Celular (WhatsApp, self-chat)
   │
   ▼
[bridge] ──bot/entrada──► [Mosquitto] ──► [agent] ──► Ollama
   ▲                          ▲              │
   │                          │              ├── HTTP ──► HA Recorder
   └──────bot/saida───────────┘              └── MQTT ──► ESP32
           bot/alerta ◄── HA (automações fixas)
```

- **`agent/`** — cérebro: comandos `/`, confirmação, tools, alertas, histórico.
- **`bridge/`** — está em `agent/src/bridge/`: ponte WhatsApp ↔ MQTT.
- **`sensor/`** — firmware Rust/ESP-IDF do ESP32 + DHT11.
- **`docker/`** — Compose e Dockerfiles (Ollama, agent, bridge).
- **`docs/`** — arquitetura, segurança, roteiro do vídeo e uso de IA.

## Estrutura

```
.
├─ agent/          # Node/TypeScript (agent + bridge)
├─ sensor/         # firmware ESP32
├─ docker/         # docker-compose.yml + Dockerfiles
├─ docs/           # documentação do projeto
├─ .env.example
├─ .dockerignore
└─ README.md
```

## Quick start (Docker)

Pré-requisitos: Docker + Compose na Orange Pi, Mosquitto e Home Assistant em
containers Docker na placa, e o ESP32 ligado.

```bash
cp .env.example .env
# edite: MQTT_USERNAME, MQTT_PASSWORD, HA_TOKEN e os entity IDs
docker compose -f docker/docker-compose.yml up -d --build
```

O container do Ollama baixa o modelo de `LLM_MODEL` (padrão `qwen2.5:1.5b`)
antes de o agente subir. Na primeira subida da ponte, escaneie o QR:

```bash
docker compose -f docker/docker-compose.yml logs -f bridge
```

Depois, no WhatsApp, mande mensagem para você mesmo em “Conversar comigo
mesmo”:

```
/status
/ajuda
```

Se estiver dentro de `docker/`, pode omitir o `-f`:

```bash
cd docker && docker compose up -d --build
```

## Configuração (`.env`)

| Variável | Para quê |
|---|---|
| `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD` | Broker |
| `ALLOWED_PHONES` | Números extras autorizados (self-chat não precisa) |
| `ALLOW_SELF_CHAT` | Um número só, conversando consigo mesmo |
| `HA_BASE_URL`, `HA_TOKEN` | Histórico do Home Assistant |
| `HA_TEMP_ENTITY`, `HA_HUMIDITY_ENTITY` | Entidades do Discovery |
| `LLM_BASE_URL`, `LLM_MODEL` | Ollama e modelo |
| `SUMMARY_TIME` | Resumo diário automático (padrão `14:00`) |
| `PUMP_MAX_MINUTES`, `RATE_LIMIT_PER_MIN` | Limites de segurança |

O Docker força `MQTT_URL` e `HA_BASE_URL` para `host.docker.internal`; se os
containers do broker/HA estiverem em outra máquina, ajuste no
`docker-compose.yml`.

## Home Assistant

- Broker Mosquitto e HA em containers Docker na Orange Pi.
- Integração MQTT com o Discovery do firmware (sensores, switch da bomba,
  select de modo e saúde do nó).
- Automações fixas (temperatura/umidade) publicam em `bot/alerta`.
- O dashboard e as automações devem ser exportados para o repositório
  (`docs/checklist-entrega.md` ainda marca isso como pendente).

## Firmware

O firmware fica em `sensor/` (Rust/ESP-IDF). Ele publica telemetria a cada 5 s,
respeita os 4 modos (`real`, `onda_calor`, `queda_umidade`, `falha_sensor`) e
controla a bomba com watchdog de 10 min.

- Credenciais: copie `sensor/.env.example` para `sensor/.env`.
- Build/flash conforme o `sensor/Cargo.toml` e o `sensor/.cargo/config.toml`
  (ESP-IDF + `espflash`/`cargo build`).

## Comandos e segurança

A lista completa está em [`agent/README.md`](agent/README.md). Resumo:

- `/status`, `/ligar bomba [min]`, `/desligar bomba`, `/modo`, `/alertas`,
  `/resumo`, `/ajuda`.
- Linguagem natural com 5 tools via Ollama.
- Ligar a bomba exige confirmação (`SIM`/`NÃO`), teto de 10 min.
- Allowlist de números, rate limit, fallback determinístico, regras críticas no
  HA.
- Logs de auditoria no terminal/journald (`LOG_LEVEL=info`; detalhes em `debug`).

## Documentação

- [`docs/arquitetura.md`](docs/arquitetura.md)
- [`docs/seguranca.md`](docs/seguranca.md)
- [`docs/video-roteiro.md`](docs/video-roteiro.md)
- [`docs/uso-de-ia.md`](docs/uso-de-ia.md)
- [`docs/checklist-entrega.md`](docs/checklist-entrega.md)
