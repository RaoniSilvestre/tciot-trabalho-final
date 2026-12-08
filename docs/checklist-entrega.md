# Checklist de entrega

Atualizado em 07/12/2026. Entrega: 09/12/2026.

## Requisitos técnicos (PDF §5)

- [x] Sensor publicando temperatura/umidade via MQTT
- [x] Cenários de simulação (`real`, `onda_calor`, `queda_umidade`, `falha_sensor`)
- [x] Dashboard no Home Assistant
- [x] Automação fixa sem LLM no HA (temperatura ≥ 33 °C → bomba + WhatsApp)
- [x] Bot WhatsApp integrado via MQTT (self-chat validado)
- [x] Agente LLM com 5 ferramentas em linguagem natural
- [x] Camada de segurança (allowlist, confirmação, limites, fallback, auditoria via logs)

## Ferramentas (PDF §4)

- [x] `ler_sensor`
- [x] `consultar_historico` (API do HA)
- [x] `controlar_dispositivo`
- [x] `criar_alerta`
- [x] `listar_dispositivos`
- [x] Mínimo de 3 — temos 5

## Criatividade (PDF §7)

- [x] Resumo diário automático (14:00, horário configurável)
- [x] `/resumo` sob demanda
- [x] Alertas dinâmicos via `criar_alerta`
- [ ] (Opcional) detecção de anomalias

## Entregáveis (PDF §9)

- [x] Repositório único no GitHub (monorepo `agent/` + `sensor/`): [RaoniSilvestre/tciot-trabalho-final](https://github.com/RaoniSilvestre/tciot-trabalho-final)
- [x] `configs/automations.yaml` e `configs/dashboard.yaml` exportados
- [x] Documento curto: `docs/arquitetura.md` + `docs/seguranca.md` + `docs/relatorio/relatorio.pdf`
- [x] Vídeo de ~10 min: [Video TCIOT UND 3](https://drive.google.com/file/d/1keIszEoG1qQNpq2Bm1rwIhbXVZ_H0mg0/view?usp=sharing)
- [x] Parágrafo de uso responsável de IA (`docs/uso-de-ia.md`)

## Docker

- [x] `docker/Dockerfile.agent`
- [x] `docker/Dockerfile.ollama`
- [x] `docker/ollama-entrypoint.sh` (pull automático + serve)
- [x] `docker/docker-compose.yml` (ollama, agent, bridge)
- [x] Build local e pull do `qwen2.5:1.5b`
- [x] Build/teste na Orange Pi (ARM64)
- [x] Validar `host.docker.internal` com Mosquitto/HA em containers Docker
- [x] Medir RAM/CPU com 1.5B + HA + broker + agent + bridge

## Validação real

- [x] `typecheck`
- [x] Runtime local (WhatsApp, HA, telemetria)
- [x] Token e histórico do HA
- [x] Chat no WhatsApp
- [x] Matriz de comandos com `qwen2.5:1.5b` no ambiente real
- [x] Resumo diário disparando às 14h no ambiente real
- [x] Ensaio completo do roteiro do vídeo

## Situação final

Todos os requisitos obrigatórios, ferramentas, desafio criativo, Docker,
validação real e entregáveis foram concluídos. O relatório final está em
`docs/relatorio/relatorio.pdf` e o vídeo demonstrativo está disponível no
Google Drive. O único item em aberto é o opcional de detecção de anomalias.
