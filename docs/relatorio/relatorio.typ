#set document(
  title: "Sistema IoT Inteligente com Agente LLM: Home Assistant, MQTT e WhatsApp",
  author: "Raoni Marti Silvestre Silva",
)

// ---------------------------------------------------------------- cores
#let azul = rgb("#1F3A5F")
#let azulclaro = rgb("#D9E2EC")
#let cinza = rgb("#4A5568")
#let cinzaclaro = rgb("#F4F6F8")
#let branco = rgb("#FFFFFF")

// ---------------------------------------------------------------- página
#set page(
  paper: "a4",
  margin: (x: 2.0cm, top: 2.15cm, bottom: 1.9cm),
  header: context {
    let p = counter(page).get().first()
    if p > 1 {
      set text(font: "Liberation Sans", size: 7.2pt, fill: cinza)
      grid(
        columns: (1fr, auto),
        [Sistema IoT Inteligente com Agente LLM],
        [UFRN · TCIoT],
      )
      v(-0.55em)
      line(length: 100%, stroke: 0.4pt + azulclaro)
    }
  },
  footer: context {
    let p = counter(page).get().first()
    if p > 1 {
      set text(font: "Liberation Sans", size: 8pt, fill: cinza)
      align(center)[#p]
    }
  },
)

#set text(
  font: "Libertinus Serif",
  size: 9.7pt,
  lang: "pt",
  region: "BR",
  hyphenate: true,
)
#set par(justify: true, leading: 0.66em, spacing: 0.85em)
#set heading(numbering: "1.1")

// ---------------------------------------------------------------- títulos
#show heading.where(level: 1): it => block(
  above: 1.25em,
  below: 0.5em,
  {
    set text(font: "Liberation Sans", size: 13pt, weight: "bold", fill: azul)
    if it.numbering != none {
      context counter(heading).display(it.numbering)
      h(0.45em)
    }
    it.body
    v(0.1em)
    line(length: 100%, stroke: 0.6pt + azulclaro)
  },
)

#show heading.where(level: 2): it => block(
  above: 0.85em,
  below: 0.3em,
  {
    set text(font: "Liberation Sans", size: 10.1pt, weight: "bold", fill: azul)
    if it.numbering != none {
      context counter(heading).display(it.numbering)
      h(0.4em)
    }
    it.body
  },
)

// ---------------------------------------------------------------- auxiliares
#let th(x) = text(font: "Liberation Sans", size: 7.6pt, weight: "bold", fill: branco, tracking: 0.03em)[#x]
#let td(x) = text(size: 8.1pt)[#x]
#let tds(x) = text(size: 7.6pt)[#x]

#let tabela(cols, ..celulas) = table(
  columns: cols,
  inset: (x: 0.38em, y: 0.25em),
  align: (left, left, left),
  stroke: (x, y) => if y == 0 { none } else { (bottom: 0.4pt + azulclaro) },
  fill: (x, y) => if y == 0 {
    azul
  } else if calc.even(y) {
    cinzaclaro
  } else {
    branco
  },
  ..celulas,
)

#let video = "https://drive.google.com/file/d/1keIszEoG1qQNpq2Bm1rwIhbXVZ_H0mg0/view?usp=sharing"

// ---------------------------------------------------------------- capa
#block(above: 0.2em, below: 1.0em)[
  #text(
    font: "Liberation Sans",
    size: 8pt,
    weight: "bold",
    fill: azul,
    tracking: 0.11em,
  )[UNIVERSIDADE FEDERAL DO RIO GRANDE DO NORTE]
  #v(0.2em)
  #text(font: "Liberation Sans", size: 8.3pt, fill: cinza)[
    Tecnologia da Informação · Tecnologias de Comunicação para IoT
  ]
  #v(0.9em)
  #text(
    font: "Liberation Sans",
    size: 20pt,
    weight: "bold",
    fill: azul,
    hyphenate: false,
  )[Sistema IoT Inteligente com Agente LLM]
  #v(0.1em)
  #text(font: "Liberation Sans", size: 12.5pt, fill: cinza)[
    Home Assistant, MQTT e WhatsApp
  ]
  #v(0.55em)
  #line(length: 100%, stroke: 1pt + azul)
  #v(0.45em)
  #grid(
    columns: (1fr, 1fr),
    [*Autor:* Raoni Marti Silvestre Silva],
    [*Professor:* Ramon dos Reis Fontes],
  )
  #v(0.15em)
  #text(size: 8.6pt, fill: cinza)[
    Relatório final — Unidade III · Dezembro de 2026
  ]
]

#block(
  width: 100%,
  inset: (left: 0.9em, right: 0.9em, top: 0.65em, bottom: 0.65em),
  radius: 2.5pt,
  fill: rgb("#F4F7FA"),
  stroke: (left: 3pt + azul),
)[
  *Resumo.* O projeto integra um ESP32 com DHT11 e bomba d'água ao Home
  Assistant por MQTT e ao WhatsApp por uma ponte Node/TypeScript. Um agente
  LLM local interpreta pedidos em linguagem natural e executa cinco
  ferramentas, enquanto regras críticas permanecem em automações fixas do
  Home Assistant. O sistema está em operação em uma Orange Pi e inclui
  cenários de simulação, confirmação de ações sensíveis e resumo diário.
]

= Introdução e objetivo

O objetivo deste trabalho é construir um sistema IoT completo de monitoramento
e controle, no qual temperatura e umidade são publicadas por um ESP32, exibidas
em um dashboard do Home Assistant e usadas por automações e por um agente LLM
acessível pelo WhatsApp. O usuário pode perguntar sobre a leitura atual, pedir
estatísticas de um período, criar alertas e acionar a bomba d'água em linguagem
natural.

A ideia central é separar responsabilidades: o WhatsApp é apenas um canal de
entrada e saída; o agente interpreta a intenção e chama ferramentas declaradas;
e as regras críticas — alerta de temperatura e limites da bomba — não dependem
do modelo. Assim, o sistema continua seguro e funcional mesmo se o LLM falhar.

= Arquitetura

O sistema é dividido em dois processos Node/TypeScript que conversam apenas pelo
broker Mosquitto: a *bridge* faz o transporte WhatsApp ↔ MQTT, e o *agente*
concentra decisão, ferramentas, alertas e histórico. O firmware do ESP32 publica
telemetria e estado; o Home Assistant consome os tópicos via MQTT Discovery,
grava o histórico no Recorder, exibe o dashboard e executa automações fixas. O
Ollama serve o modelo local com API compatível com a OpenAI.

#figure(
  image("arquitetura.svg", width: 100%),
  caption: [
    Arquitetura do sistema. A bridge e o agente só se comunicam pelo Mosquitto;
    todos os serviços rodam na Orange Pi em containers Docker.
  ],
)

#pagebreak()

== Componentes

#tabela(
  (3.5cm, 1fr),
  th[Componente], th[Responsabilidade],
  td[*ESP32 + DHT11*], td[Telemetria a cada 5 s, bomba, modos de simulação, LWT e watchdog],
  td[*Mosquitto*], td[Broker MQTT; ponto de encontro de todos os componentes],
  td[*Home Assistant*], td[Discovery, Recorder, dashboard e automações fixas],
  td[*Bridge (Baileys)*], td[Sessão do WhatsApp, allowlist, self-chat e deduplicação],
  td[*Agente (Node/TS)*], td[Comandos `/`, confirmação, tools, alertas e resumo diário],
  td[*Ollama*], td[Modelo local `qwen2.5:1.5b` com function calling],
)

== Tópicos MQTT

#tabela(
  (4.1cm, 2.5cm, 1fr),
  th[Tópico], th[Direção], th[Conteúdo],
  tds[`iot/esp32/telemetria`], tds[ESP32 → broker], tds[Temperatura, umidade, modo e `sensor_ok`],
  tds[`iot/esp32/atuadores/estado`], tds[ESP32 → broker], tds[Estado da bomba (`ON`/`OFF`, retained)],
  tds[`iot/esp32/status`], tds[ESP32 → broker], tds[`online`/`offline` via LWT (retained)],
  tds[`iot/esp32/simulacao/estado`], tds[ESP32 → broker], tds[Modo atual (`real`, `onda_calor`, ...)],
  tds[`iot/esp32/atuadores/bomba/set`], tds[agente → ESP32], tds[Comando `ON`/`OFF` da bomba],
  tds[`iot/esp32/simulacao/modo`], tds[agente → ESP32], tds[Troca do modo de simulação],
  tds[`bot/entrada`], tds[bridge → agente], tds[Mensagem normalizada do WhatsApp],
  tds[`bot/saida`], tds[agente → bridge], tds[Resposta do agente para o WhatsApp],
  tds[`bot/alerta`], tds[HA → bridge], tds[Alerta fixo publicado pela automação],
)

= Implementação

== Sensor e firmware

O firmware foi escrito em Rust sobre ESP-IDF. O DHT11 está no GPIO4 e a bomba no
GPIO19; a bomba nasce desligada por segurança, tem relé configurável e um
watchdog de 10 minutos. A telemetria é publicada a cada 5 s, e o Last Will
Testament marca o nó como `offline` se ele cair. Há quatro modos: `real`,
`onda_calor` (rampa de 28 °C a 34 °C), `queda_umidade` (55% a 32%) e
`falha_sensor` (valores nulos). O nó também publica heap, RSSI, uptime e erros
de leitura do DHT a cada 15 s.

== Home Assistant e dashboard

O MQTT Discovery cria os sensores de temperatura e umidade, o switch da bomba,
o select de modo e os sensores de saúde do ESP32. O dashboard é organizado em
três contextos: controles, histórico de 24 h e saúde do sistema (ESP32 e Orange
Pi). A automação fixa liga a bomba e publica um alerta em `bot/alerta` quando a
temperatura fica acima de *33 °C* por 30 s; a bridge envia a mensagem ao
WhatsApp sem passar pelo agente. O limiar de 33 °C foi escolhido porque o
ambiente frequentemente passava de 30 °C; assim, o alerta só ocorre em uma onda
de calor e evita disparos recorrentes. O valor é parametrizável e 30 °C
atenderia ao mínimo do enunciado.

== Bridge WhatsApp

A bridge usa Baileys, que conversa com o WhatsApp Web por WebSocket e dispensa
Chromium — uma escolha importante para uma placa ARM. O projeto opera em modo
*self-chat*: o bot é um dispositivo conectado à própria conta e o usuário
conversa em “Conversar comigo mesmo”. Há proteção contra loop por ID e por
texto, allowlist de números e descarte de grupos, broadcasts e mídia sem texto.

== Agente LLM

O agente escuta `bot/entrada`, revalida a autorização, aplica rate limit e
decide o fluxo. Mensagens iniciadas por `/` são comandos determinísticos; o
restante vai para o Ollama (`qwen2.5:1.5b`) com as cinco ferramentas. O loop de
tool calling é limitado a duas rodadas, os argumentos são validados com Zod e a
resposta é curta, em português. O histórico é lido da API
`/api/history/period` do Home Assistant, sem duplicar a telemetria no SQLite.

= Ferramentas do agente

#tabela(
  (3.6cm, 1fr),
  th[Ferramenta], th[O que faz],
  td[`ler_sensor`], td[Última leitura, modo, estado da bomba e se o ESP32 está online],
  td[`consultar_historico`], td[Média, mínimo, máximo e tendência de 1 a 72 h via HA],
  td[`controlar_dispositivo`], td[Liga/desliga a bomba; ligar exige confirmação e tem teto de 10 min],
  td[`criar_alerta`], td[Limiar personalizado persistido no SQLite, com histerese e cooldown],
  td[`listar_dispositivos`], td[Bomba, modo do simulador e status do ESP32],
)

Foram implementadas cinco ferramentas; o enunciado exigia no mínimo três.

#pagebreak()

= Segurança

- *Números autorizados.* A bridge descarta JIDs fora da allowlist; no modo
  self-chat, apenas a própria conta é aceita. O agente revalida a autorização
  como defesa em profundidade.
- *Allowlist de ações e tópicos.* O LLM só pode chamar as cinco ferramentas
  declaradas. O mapa dispositivo → tópico é fixo no código; o modelo nunca
  recebe um tópico MQTT como argumento.
- *Confirmação.* Ligar a bomba cria uma pendência de 60 s no SQLite. Nada é
  publicado em `atuadores/bomba/set` antes do `SIM`; `NÃO` cancela, e o estado
  fica fora do LLM.
- *Limites.* Rate limit de 10 mensagens/min por telefone, teto de 10 min para a
  bomba, timeout de 20 s na chamada do LLM e watchdog de 10 min no firmware.
- *Auditoria.* Os logs em `info` registram mensagem recebida, comando, tool e
  argumentos, confirmação e resposta publicada; payloads crus ficam em `debug`.
- *Fallback.* Com o Ollama fora ou em timeout, o agente responde de forma
  determinística e os comandos `/` continuam funcionando; as automações do HA
  vão direto para `bot/alerta`.

= Criatividade e resultados

O desafio criativo escolhido combina duas frentes. A primeira é o *resumo
diário inteligente*: todos os dias, a partir das 14h (horário configurável), o
agente envia um resumo das últimas 24 h com média, mínimo e máximo de
temperatura e umidade, leitura atual, estado da bomba e modo. O comando
`/resumo` produz o mesmo conteúdo sob demanda. A segunda é o *alerta dinâmico*:
o usuário pode pedir em linguagem natural, por exemplo, “me avisa quando a
umidade cair abaixo de 40%”; o agente valida o pedido, grava o limiar no SQLite
e avalia a condição a cada nova telemetria, com histerese e cooldown para não
repetir mensagens. Como extras, o projeto tem os modos de simulação e a
monitoração de saúde do ESP32.

O sistema está em operação em uma Orange Pi (ARM64). Todos os serviços de
software rodam na placa: o compose do projeto sobe Ollama, agente e bridge, e
Mosquitto e Home Assistant também executam em containers Docker. Foram
validados o fluxo de telemetria, o dashboard, o histórico, os comandos `/`, o tool calling,
a confirmação da bomba e o fallback. Como limitações, só a bomba está
implementada como atuador; pedidos condicionais como “liga se passar de 28 °C”
são feitos por automação do HA, e não pelo LLM; grupos e mídia sem texto são
ignorados. O código e os YAMLs do Home Assistant estão no repositório
#link("https://github.com/RaoniSilvestre/tciot-trabalho-final")[github.com/RaoniSilvestre/tciot-trabalho-final].

= Vídeo demonstrativo

#block(
  width: 100%,
  inset: (x: 0.8em, y: 0.6em),
  radius: 2.5pt,
  fill: cinzaclaro,
  stroke: 0.5pt + azulclaro,
)[
  *Vídeo de aproximadamente 10 minutos:* #link(video)[Video TCIOT UND 3 — Google Drive] \
  #text(size: 6.8pt, fill: cinza)[#link(video)[#raw(video)]]
]

= Uso responsável de IA

Este projeto foi desenvolvido com apoio de assistentes de código (LLM) para
scaffolding do projeto Node/TypeScript, refatorações, revisão de trechos e
geração de documentação. As decisões de arquitetura — separar o bot em ponte e
agente, usar MQTT entre os processos, manter as regras críticas no Home
Assistant, exigir confirmação para a bomba e limitar o tempo de acionamento —
foram definidas e validadas por mim. Todo código gerado foi lido, executado e
ajustado localmente; os testes manuais cobriram mensagens reais no WhatsApp,
telemetria do ESP32, histórico via HA e o fluxo de confirmação. Nenhuma
credencial, token ou senha foi gerada ou versionada por IA; os segredos ficam em
`.env`, fora do repositório. As respostas do agente em produção são geradas pelo
modelo local via Ollama, com ferramentas restritas e validação de argumentos por
schema.

= Considerações finais

A atividade foi concluída e todos os pontos requeridos pelo enunciado foram
atendidos. O sistema entrega o fluxo completo de monitoramento e controle:
sensor publicando temperatura e umidade, dashboard no Home Assistant,
automação fixa de alerta, bot WhatsApp, agente LLM com as cinco ferramentas
implementadas e camada de segurança. Como melhoria futura, pretendo integrar a
bomba ao sistema de irrigação da casa, dando continuidade ao projeto.
