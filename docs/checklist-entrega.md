# Checklist de entrega

Atualizado em 06/12/2026. Entrega: 09/12/2026.

## Requisitos técnicos (PDF §5)

- [x] Sensor publicando temperatura/umidade via MQTT
- [x] Cenários de simulação (`real`, `onda_calor`, `queda_umidade`, `falha_sensor`)
- [x] Dashboard no Home Assistant
- [x] Automação fixa sem LLM no HA (temperatura/umidade → WhatsApp)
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

- [x] Resumo diário automático (`SUMMARY_TIME`, padrão 14:00)
- [x] `/resumo` sob demanda
- [ ] (Opcional) detecção de anomalias

## Entregáveis (PDF §9)

- [ ] Repositório único no GitHub (monorepo `agent/` + `sensor/`)
- [ ] `homeassistant/automations.yaml` e `dashboard.yaml` exportados
- [x] Documento curto: `docs/arquitetura.md` + `docs/seguranca.md`
- [ ] Vídeo de ~10 min (`docs/video-roteiro.md`)
- [x] Parágrafo de uso responsável de IA (`docs/uso-de-ia.md`)

## Docker

- [x] `docker/Dockerfile.agent`
- [x] `docker/Dockerfile.ollama`
- [x] `docker/ollama-entrypoint.sh` (pull automático + serve)
- [x] `docker/docker-compose.yml` (ollama, agent, bridge)
- [x] Build local e pull do `qwen2.5:1.5b`
- [ ] Build/teste na Orange Pi (ARM64)
- [ ] Validar `host.docker.internal` com Mosquitto/HA do host
- [ ] Medir RAM/CPU com 1.5B + HA + broker + agent + bridge

## Validação real

- [x] `typecheck`
- [x] Runtime local (WhatsApp, HA, telemetria)
- [x] Token e histórico do HA
- [x] Chat no WhatsApp
- [ ] Matriz de comandos com `qwen2.5:1.5b` no ambiente real
- [ ] Resumo diário disparando às 14h no ambiente real
- [ ] Ensaio completo do roteiro do vídeo

## Próximos passos

1. Fechar a documentação e revisar o README.
2. Montar o monorepo no diretório pai, preservando o histórico do `sensor/`.
3. Ajustar Dockerfile/compose para os caminhos do monorepo.
4. Exportar as automações/dashboard do HA.
5. `git init`, commit e push.
6. Na Pi: `git clone`, `.env`, `docker compose up -d --build`.
7. Rodar a matriz de comandos e o resumo das 14h.
8. Gravar o vídeo.
