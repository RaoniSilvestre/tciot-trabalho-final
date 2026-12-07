import type { MqttClient } from "mqtt";
import { env, isAllowed, normalizePhone } from "../shared/env.js";
import { log } from "../shared/logger.js";
import { botEntrada, Modo } from "../shared/contracts.js";
import { T, publishJson, publishRaw } from "../shared/mqtt.js";
import { clearPending, getPending } from "./db.js";
import { responder } from "./llm.js";
import {
  askPumpConfirmation,
  executePending,
  formatAlerts,
  resumo24h,
  statusText,
  turnOffPump,
  type ToolContext,
} from "./tools.js";
import {
  onEstadoAtuadores,
  onModo,
  onStatus,
  onTelemetria,
} from "./telemetry.js";
import { parseJson, semAcento } from "./util.js";

const AJUDA = [
  "Comandos:",
  "/status — leitura atual",
  "/ligar bomba [min] — liga (pede confirmação)",
  "/desligar bomba",
  "/modo real|onda_calor|queda_umidade|falha_sensor",
  "/alertas — lista alertas ativos",
  "/resumo — resumo das últimas 24 h",
  "/ajuda",
  "",
  'Ou fale naturalmente: "como está a temperatura?", "me avise se passar de 30 graus".',
].join("\n");

async function reply(
  cliente: MqttClient,
  jid: string,
  texto: string,
): Promise<void> {
  await publishJson(cliente, T.botSaida, { to: jid, text: texto });
  log.info({ jid, chars: texto.length }, "resposta publicada");
}

const hits = new Map<string, number[]>();

function rateLimited(phone: string): boolean {
  const agora = Date.now();
  const recentes = (hits.get(phone) ?? []).filter((t) => agora - t < 60_000);
  if (recentes.length >= env.RATE_LIMIT_PER_MIN) {
    hits.set(phone, recentes);
    return true;
  }
  recentes.push(agora);
  hits.set(phone, recentes);
  return false;
}

async function handleCommand(ctx: ToolContext, texto: string): Promise<void> {
  const [cmd = "", ...args] = semAcento(texto.toLowerCase()).split(/\s+/);
  log.info({ cmd, args }, "comando");

  switch (cmd) {
    case "/start":
    case "/ajuda":
    case "/help":
      await reply(ctx.cliente, ctx.jid, AJUDA);
      return;

    case "/status":
      await reply(ctx.cliente, ctx.jid, statusText());
      return;

    case "/ligar": {
      const dispositivo = args[0] ?? "bomba";
      if (dispositivo !== "bomba") {
        await reply(
          ctx.cliente,
          ctx.jid,
          "Só tenho a bomba d'água como atuador.",
        );
        return;
      }
      let minutos: number | undefined;
      if (args[1] !== undefined) {
        minutos = Number.parseInt(args[1], 10);
        if (
          !Number.isFinite(minutos) ||
          minutos < 1 ||
          minutos > env.PUMP_MAX_MINUTES
        ) {
          await reply(
            ctx.cliente,
            ctx.jid,
            `Use /ligar bomba [1..${env.PUMP_MAX_MINUTES}].`,
          );
          return;
        }
      }
      await reply(ctx.cliente, ctx.jid, askPumpConfirmation(ctx, minutos));
      return;
    }

    case "/desligar": {
      const dispositivo = args[0] ?? "bomba";
      if (dispositivo !== "bomba") {
        await reply(
          ctx.cliente,
          ctx.jid,
          "Só tenho a bomba d'água como atuador.",
        );
        return;
      }
      clearPending(ctx.phone);
      await turnOffPump(ctx.cliente);
      await reply(ctx.cliente, ctx.jid, "Bomba desligada.");
      return;
    }

    case "/modo": {
      const modo = Modo.safeParse(args[0]);
      if (!modo.success) {
        await reply(
          ctx.cliente,
          ctx.jid,
          "Modos: real, onda_calor, queda_umidade, falha_sensor.",
        );
        return;
      }
      await publishRaw(ctx.cliente, T.simModo, modo.data);
      await reply(ctx.cliente, ctx.jid, `Modo alterado para ${modo.data}.`);
      return;
    }

    case "/alertas":
      await reply(ctx.cliente, ctx.jid, formatAlerts(ctx.jid));
      return;

    case "/resumo":
      await reply(ctx.cliente, ctx.jid, await resumo24h());
      return;

    default:
      await reply(ctx.cliente, ctx.jid, `Comando desconhecido.\n\n${AJUDA}`);
  }
}

async function handleEntrada(
  raw: string,
  cliente: MqttClient,
): Promise<void> {
  const parsed = botEntrada.safeParse(parseJson(raw));
  if (!parsed.success) {
    log.warn({ raw }, "mensagem de bot/entrada inválida");
    return;
  }

  const msg = parsed.data;

  const autorizado =
    isAllowed(msg.from) || (env.ALLOW_SELF_CHAT && msg.self === true);
  if (!autorizado) {
    log.warn(
      { jid: msg.from, phone: msg.phone ?? normalizePhone(msg.from) },
      "remetente fora da allowlist (adicione os dígitos em ALLOWED_PHONES se for você)",
    );
    return;
  }

  const phone = msg.phone ?? normalizePhone(msg.from);
  const ctx: ToolContext = { phone, jid: msg.from, cliente };

  if (rateLimited(phone)) {
    log.warn({ phone }, "rate limit atingido");
    await reply(
      ctx.cliente,
      ctx.jid,
      "Muitas mensagens em pouco tempo. Aguarde um minuto.",
    );
    return;
  }

  const texto = msg.text.trim();
  if (!texto) return;

  log.info(
    {
      from: msg.from,
      self: msg.self === true,
      chars: texto.length,
      texto: texto.slice(0, 80),
    },
    "mensagem recebida",
  );

  // Fluxo de confirmacao pendente (bomba) tem prioridade sobre tudo.
  const pendente = getPending(phone);
  if (pendente) {
    const norm = semAcento(texto.toLowerCase());
    if (/^(sim|s|yes|y|pode|confirma|confirmo|manda|ok)\b/.test(norm)) {
      log.info({ phone }, "pendência confirmada");
      const resultado = await executePending(pendente, cliente);
      await reply(ctx.cliente, ctx.jid, resultado);
      return;
    }
    if (/^(nao|n|cancela|cancelar|deixa)\b/.test(norm)) {
      log.info({ phone }, "pendência cancelada");
      clearPending(phone);
      await reply(ctx.cliente, ctx.jid, "Cancelado. Nada foi acionado.");
      return;
    }
    // Outra coisa: descarta a pendencia e segue o fluxo normal.
    log.info({ phone }, "pendência descartada");
    clearPending(phone);
  } else {
    const norm = semAcento(texto.toLowerCase());
    if (/^(sim|s|nao|n|cancela|cancelar)\b/.test(norm)) {
      await reply(ctx.cliente, ctx.jid, "Nenhuma ação pendente.");
      return;
    }
  }

  if (texto.startsWith("/")) {
    await handleCommand(ctx, texto);
    return;
  }

  try {
    log.info({ chars: texto.length }, "encaminhando para o LLM");
    const resposta = await responder({ ...ctx, text: texto });
    await reply(ctx.cliente, ctx.jid, resposta);
  } catch (err) {
    log.error({ err: (err as Error).message }, "falha na IA");
    await reply(
      ctx.cliente,
      ctx.jid,
      "IA indisponível no momento. Use /status, /ligar bomba, /desligar bomba, /modo ou /ajuda.",
    );
  }
}

export async function onMessage(
  topico: string,
  raw: string,
  cliente: MqttClient,
): Promise<void> {
  switch (topico) {
    case T.telemetria:
      return onTelemetria(raw, cliente);
    case T.estadoAtuadores:
      return onEstadoAtuadores(raw);
    case T.status:
      return onStatus(raw);
    case T.simEstado:
      return onModo(raw);
    case T.botEntrada:
      return handleEntrada(raw, cliente);
    default:
      log.debug({ topico }, "tópico não tratado");
  }
}
