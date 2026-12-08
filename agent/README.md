# tciot-agent — Agente LLM + ponte WhatsApp (Orange Pi)

Dois processos Node/TypeScript que conversam **só por MQTT** com o ESP32
(pasta `sensor/` do monorepo) e com o Home Assistant:

```
WhatsApp <-> [bridge] <-> Mosquitto 127.0.0.1:1883 <-> [agent] <-> Ollama (LLM_MODEL)
                                                          |
                                                       ESP32 / HA
```

- **`src/bridge/`** — Baileys (WhatsApp Web por WebSocket, sem Chromium).
  Filtra números, publica em `bot/entrada` e envia o que chega em
  `bot/saida`/`bot/alerta`.
- **`src/agent/`** — comandos `/`, alertas, confirmação da bomba e tool
  calling no Ollama; o histórico é lido da API do Home Assistant.

## Requisitos no Orange Pi

O caminho recomendado é **Docker** (seção abaixo). Para rodar direto no host:

```bash
node -v                 # 22 LTS ou mais novo
sudo apt install build-essential python3   # caso better-sqlite3 compile
ollama pull qwen2.5:1.5b # ou qwen2.5:3b para mais precisão
ollama list
```

Mosquitto já roda na placa (com HA). Crie um usuário/senha para o agente e
use exatamente esses valores no `.env`.

## Instalação

Na raiz do monorepo:

```bash
cp .env.example .env
# edite: MQTT_USERNAME, MQTT_PASSWORD, LLM_MODEL
# e, para histórico: HA_TOKEN + HA_TEMP_ENTITY + HA_HUMIDITY_ENTITY
# (ALLOWED_PHONES só é necessário para outros remetentes; self-chat não precisa)
cd agent && npm install
```

`ALLOWED_PHONES` = somente dígitos, ex.: `5584999999999`. No modo de número
único (padrão), seu próprio chat é sempre aceito e esse campo pode ficar vazio;
outros remetentes precisam estar listados.

## Histórico no Home Assistant

`consultar_historico` e `/resumo` leem o Recorder do HA; o agente não grava
mais telemetria no SQLite. Configure no `.env`:

```ini
HA_BASE_URL=http://127.0.0.1:8123
HA_TOKEN=token_de_longa_duracao
HA_TEMP_ENTITY=sensor.esp32_sala_temperatura_sala
HA_HUMIDITY_ENTITY=sensor.esp32_sala_umidade_sala
HA_TIMEOUT_MS=5000
```

- Token: **Perfil → Segurança → Tokens de acesso de longa duração**.
- Entity IDs: confirme em **Ferramentas do desenvolvedor → Estados**. Pelo
  Discovery do firmware criam `sensor.esp32_sala_temperatura_sala` e
  `sensor.esp32_sala_umidade_sala`.
- Teste rápido:
  ```bash
  curl -s -H "Authorization: Bearer $HA_TOKEN" \
    "http://127.0.0.1:8123/api/history/period/$(date -u -d '2 hours ago' +%Y-%m-%dT%H:%M:%SZ)?filter_entity_id=sensor.esp32_sala_temperatura_sala&minimal_response&no_attributes" | head
  ```

Os alertas (`criar_alerta`) continuam no agente e usam a telemetria MQTT ao
vivo; o SQLite guarda apenas alertas e confirmações pendentes.

## Modo de número único (self-chat)

O projeto funciona **sem chip secundário**: o bot é um dispositivo conectado
na sua própria conta e você conversa com ele em **“Conversar comigo mesmo”**.

- `ALLOW_SELF_CHAT=true` (padrão no `.env.example`).
- Você manda `/status`, “liga a bomba” etc. para o seu próprio número.
- A ponte reconhece que a mensagem é da sua conta, processa e responde no
  mesmo chat.
- As respostas enviadas pela ponte são ignoradas na volta (`id`/texto), para
  não criar loop.
- Toda mensagem do bot chega com um cabeçalho: `🤖 AGENTE` para respostas e
  `🔔 ALERTA` para o caminho do Home Assistant.
- Se um dia usar um segundo número como usuário, coloque-o em
  `ALLOWED_PHONES` e mude `ALLOW_SELF_CHAT=false`.

## Rodar

Em dois terminais (ou via systemd, abaixo):

```bash
npm run bridge   # 1ª vez mostra o QR; escaneie em Dispositivos conectados
npm run agent
```

A sessão do WhatsApp fica em `data/baileys/` (não commitar).

## Resumo diário automático

Todos os dias, a partir de `SUMMARY_TIME` (padrão `14:00`, hora local), o
agente envia sozinho um resumo das últimas 24 h: temperatura, umidade, leitura
atual, bomba e modo. O destino é o seu próprio chat (self-chat) ou o primeiro
número de `ALLOWED_PHONES`. O agendamento vive enquanto o agente estiver
rodando; reiniciar depois do horário pode reenviar o resumo no mesmo dia.

## Comandos no WhatsApp

| Comando | Efeito |
|---|---|
| `/status` | Última leitura, modo, bomba e se o ESP32 está online |
| `/ligar bomba [min]` | Pede confirmação (SIM/NÃO); `min` até 10 |
| `/desligar bomba` | Desliga na hora |
| `/modo real\|onda_calor\|queda_umidade\|falha_sensor` | Troca o cenário |
| `/alertas` | Lista alertas ativos |
| `/resumo` | Estatísticas das últimas 24 h |
| `/ajuda` | Lista de comandos |

Sem `/`, quem responde é o LLM com as 5 tools: `ler_sensor`,
`consultar_historico`, `controlar_dispositivo`, `criar_alerta`,
`listar_dispositivos`. Se o Ollama cair/timeout, o agente responde com o
fallback e os comandos `/` continuam funcionando.

Ligar a bomba **sempre** passa por confirmação de 60 s e é limitado a 10 min
(igual ao watchdog do firmware).

## Docker (Ollama + agent + bridge)

Tudo em `docker/`, na raiz do monorepo. O Compose sobe **3 serviços**: `ollama`, `agent` e `bridge`.
O próprio container do Ollama faz o `ollama pull "$LLM_MODEL"` no início e só
depois fica `healthy`; o agente espera isso. Mosquitto e HA também rodam em
containers Docker na Orange Pi.

Pré-requisitos:

- Docker + Compose na Orange Pi;
- Mosquitto e HA com portas publicadas na placa (acessíveis aos containers do
  compose);
- `.env` na raiz preenchido (`MQTT_USERNAME`, `MQTT_PASSWORD`, `HA_TOKEN`, etc.);
- **pare qualquer instância do Ollama fora deste compose** na placa, para não
  duplicar RAM.

```bash
# da raiz do projeto
docker compose -f docker/docker-compose.yml up -d --build

# ou de dentro de docker/
cd docker && docker compose up -d --build

docker compose -f docker/docker-compose.yml logs -f ollama
docker compose -f docker/docker-compose.yml logs -f agent bridge
```

Na primeira subida da ponte, o QR aparece no log do `bridge`. A sessão fica em
`./data/baileys` e o SQLite em `./data/tciot.db`.

Detalhes:

- O modelo vem de `LLM_MODEL` no `.env` (ex.: `qwen2.5:1.5b`). O entrypoint do
  Ollama faz o pull se ainda não existir no volume.
- O healthcheck do Ollama só passa quando o modelo aparece em `ollama list`;
  o `agent` depende de `ollama: condition: service_healthy`.
- `LLM_BASE_URL` dentro do agente é `http://ollama:11434/v1`.
- `MQTT_URL` e `HA_BASE_URL` são forçados para `host.docker.internal`, via
  `extra_hosts`. Se os containers do broker/HA estiverem em outra máquina,
  troque essas URLs no `docker-compose.yml`.
- Se o container do Mosquitto publicar a porta só em `127.0.0.1` e o
  `host.docker.internal` falhar, troque `MQTT_URL` para o IP da Pi
  (`mqtt://192.168.1.129:1883`) ou use `network_mode: host` nos serviços
  `agent` e `bridge`.
- Volume `tciot_ollama`: o modelo não é rebaixado a cada `up`.
- Parar: `docker compose -f docker/docker-compose.yml down` (os volumes e
  `./data` ficam).

Estrutura:

```
docker/
├─ docker-compose.yml
├─ Dockerfile.agent
├─ Dockerfile.ollama
└─ ollama-entrypoint.sh
```

O `.dockerignore` fica na raiz porque o contexto de build é `..`.

## Documentação

- [`../docs/arquitetura.md`](../docs/arquitetura.md) — componentes, tópicos, tools e decisões.
- [`../docs/seguranca.md`](../docs/seguranca.md) — allowlist, confirmação, limites, auditoria e fallback.
- [`../docs/video-roteiro.md`](../docs/video-roteiro.md) — roteiro do vídeo de ~10 min.
- [`../docs/uso-de-ia.md`](../docs/uso-de-ia.md) — parágrafo de uso responsável de IA.
- [`../docs/checklist-entrega.md`](../docs/checklist-entrega.md) — o que está pronto e o que falta.
