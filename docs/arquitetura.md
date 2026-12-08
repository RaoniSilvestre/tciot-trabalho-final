# Arquitetura

## Visão geral

O sistema integra WhatsApp, MQTT, Home Assistant, um ESP32 com DHT11 e um
agente LLM local. Ele é dividido em dois processos que só conversam pelo
broker:

- **bridge** — transporte WhatsApp ↔ MQTT (Baileys, sem Chromium).
- **agent** — decisão: comandos, confirmação, tools, alertas e histórico.

```
Celular (WhatsApp, self-chat)
   │
   ▼
[bridge] ──bot/entrada──► [Mosquitto] ──► [agent] ──► Ollama (LLM_MODEL)
   ▲                          ▲              │
   │                          │              ├── HTTP ──► HA Recorder (histórico)
   └──────bot/saida───────────┘              └── MQTT ──► ESP32
           bot/alerta ◄── HA (automações fixas)             │
                                                   iot/esp32/telemetria
```

## Componentes

| Componente | Responsabilidade |
|---|---|
| `bridge` (Node/Baileys) | Sessão do WhatsApp, QR, allowlist, dedupe, self-chat, cabeçalhos, `bot/*` |
| `agent` (Node/TypeScript) | Roteamento, confirmação, rate limit, tools, alertas, resumo diário, histórico via HA |
| Mosquitto | Broker MQTT; ponto de encontro de todos |
| Home Assistant | Recorder (histórico), dashboard, automações fixas, Discovery MQTT |
| ESP32 + DHT11 | Telemetria, estado do atuador, modos de simulação |
| Ollama | Modelo local com function calling (`/v1` compatível com OpenAI) |

## Tópicos MQTT

| Tópico | Direção | Payload |
|---|---|---|
| `iot/esp32/telemetria` | ESP32 → broker | `{temperatura, umidade, modo, sensor_ok}` (valores podem ser `null`) |
| `iot/esp32/atuadores/estado` | ESP32 → broker (retained) | `{"bomba":"ON"\|"OFF"}` |
| `iot/esp32/status` | ESP32 → broker (retained/LWT) | `online`/`offline` |
| `iot/esp32/simulacao/estado` | ESP32 → broker (retained) | `real`, `onda_calor`, `queda_umidade`, `falha_sensor` |
| `iot/esp32/atuadores/bomba/set` | agent → ESP32 | texto `ON`/`OFF` |
| `iot/esp32/simulacao/modo` | agent → ESP32 | texto do modo |
| `bot/entrada` | bridge → agent | `{id, from, phone, text, timestamp, self}` |
| `bot/saida` | agent → bridge | `{to?, text}` (sem `to` = self-chat/primeiro autorizado) |
| `bot/alerta` | HA → bridge | `{text, to?}` |

## Tools do agente

| Tool | O que faz |
|---|---|
| `ler_sensor` | Última leitura, modo, bomba e status online |
| `consultar_historico` | Média/mín/máx/tendência via API do HA |
| `controlar_dispositivo` | Liga/desliga a bomba; ligar exige confirmação; teto de 10 min |
| `criar_alerta` | Limiar persistido no SQLite, avaliado a cada telemetria |
| `listar_dispositivos` | Bomba, modo e status do ESP32 |

## Fluxos

**Mensagem do usuário**

1. bridge recebe, filtra allowlist/self-chat, deduplica e publica `bot/entrada`.
2. agent valida, aplica rate limit e decide:
   - pendência de confirmação → SIM/NÃO;
   - começa com `/` → comando determinístico;
   - senão → LLM + tools.
3. agent publica `bot/saida`; bridge envia ao WhatsApp.

**Telemetria**

1. ESP32 publica `iot/esp32/telemetria` a cada 5 s.
2. agent atualiza o cache em memória e avalia os alertas.
3. HA atualiza o dashboard e grava no Recorder.

**Alerta fixo**

1. Automação do HA detecta o limiar.
2. Publica `{"text": "..."}` em `bot/alerta`.
3. bridge envia ao WhatsApp, sem passar pelo agente.

**Histórico**

1. Usuário pede “como foi a temperatura nas últimas 3 h?”.
2. agent chama a API `/api/history/period` do HA.
3. Calcula média/mín/máx/tendência e responde.

## Decisões

- **Baileys** em vez de `whatsapp-web.js`: sem Chromium, menos RAM, mais simples
  no ARM.
- **Self-chat**: um número só; o bot é um dispositivo conectado na própria
  conta e responde em “Conversar comigo mesmo”.
- **Modelo 1.5B/3B**: escolha por RAM/CPU da Orange Pi. 1.5B é mais rápido;
  3B erra menos argumentos de tool.
- **Histórico no HA**: evita duplicar a telemetria no SQLite; o HA já grava no
  Recorder.
- **Alertas fixos no HA**: regras críticas não dependem do LLM.
- **Alertas ad-hoc no agente**: `criar_alerta` atende pedidos do tipo “me avisa
  quando a umidade cair abaixo de 40”.
- **Docker**: o compose do projeto sobe três serviços (`ollama`, `agent`,
  `bridge`); Mosquitto e HA também rodam em containers Docker na Orange Pi.

## Limitações conhecidas

- Só a bomba está implementada no firmware (sem ventilador/lâmpada).
- O agente ignora grupos, broadcasts e mensagens de mídia sem texto.
- Ações condicionais (“liga se passar de 28 °C”) são feitas por automação do HA,
  não pelo LLM.
- O resumo diário usa dedupe em memória: reiniciar o agente depois do horário
  pode reenviar no mesmo dia.
