# Segurança e boas práticas

## Números autorizados

- A ponte descarta mensagens de JIDs fora de `ALLOWED_PHONES`.
- No modo self-chat (`ALLOW_SELF_CHAT=true`), o próprio chat do dono é aceito
  mesmo com `ALLOWED_PHONES` vazio.
- O agente revalida a autorização (defesa em profundidade), incluindo o flag
  `self` enviado pela ponte.

## Allowlist de ações e tópicos

- O LLM só pode chamar as 5 tools declaradas.
- O mapeamento `dispositivo → tópico` é fixo no código; o modelo nunca recebe
  um tópico MQTT como argumento.
- Comandos determinísticos (`/status`, `/ligar`, `/desligar`, `/modo`) não
  dependem do LLM.

## Confirmação de ações sensíveis

- Ligar a bomba cria uma pendência de **60 s** no SQLite; nada é publicado em
  `atuadores/bomba/set` antes do `SIM`.
- “NÃO” cancela; qualquer outra mensagem descarta a pendência.
- O estado fica fora do LLM: mesmo que o modelo tente “ligar”, a tool só cria a
  pergunta.
- O teto de acionamento é **10 min**, igual ao watchdog do firmware.

## Limites

- Rate limit de **10 mensagens/min** por telefone (`RATE_LIMIT_PER_MIN`).
- Teto de 10 min para a bomba (`PUMP_MAX_MINUTES`).
- Timeout de 20 s na chamada do LLM (`LLM_TIMEOUT_MS`).

## Auditoria

O requisito é atendido pelos logs do processo (terminal/journald), em `info`:

```
mensagem recebida ...
comando {"cmd":"/ligar","args":["bomba","5"]}
confirmação da bomba solicitada ...
bomba ligada {"minutos":5}
resposta publicada ...
```

Ferramentas e argumentos aparecem em `info`; payloads crus e telemetria
individual ficam em `debug` (`LOG_LEVEL=debug`).

## Fallback

- Com Ollama fora/timeout, o agente responde com uma mensagem determinística e
  os comandos `/` continuam funcionando.
- Automações fixas do HA vão direto para `bot/alerta`, sem o agente.
- Se a ponte cair, o agente continua processando MQTT; as respostas só não
  chegam ao WhatsApp.

## Segredos

- `.env` fica no `.gitignore`; `data/` (sessão do Baileys e SQLite) também.
- `HA_TOKEN`, senha do MQTT e credenciais do Wi-Fi nunca são logados.
- O token do HA é de longa duração e deve ser revogado se vazar.
- No Docker, `env_file` passa os segredos; não publique portas do Ollama/MQTT
  para a internet.

## Home Assistant

- Regras críticas (temperatura, umidade, bomba) ficam em automações do HA.
- O dashboard e as automações devem ser exportados para o repositório.
- O broker deve ter usuário/senha; não use `allow_anonymous` em produção.
