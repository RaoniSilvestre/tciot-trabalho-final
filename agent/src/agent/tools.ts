import type { MqttClient } from "mqtt";
import { z } from "zod";
import { env } from "../shared/env.js";
import { log } from "../shared/logger.js";
import { T, publishJson, publishRaw } from "../shared/mqtt.js";
import {
  createAlert,
  clearPending,
  listAlerts,
  setPending,
} from "./db.js";
import type { Pending } from "./db.js";
import { historicoHA } from "./ha.js";
import { state } from "./state.js";

export type ToolContext = {
  phone: string;
  jid: string;
  cliente: MqttClient;
};
export type ToolResult = { text: string; reply?: string };

const fmt = (n: number | null | undefined, digits = 1): string =>
  n === null || n === undefined ? "--" : n.toFixed(digits);

function minMax(valores: number[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const n of valores) {
    if (n < min) min = n;
    if (n > max) max = n;
  }
  return { min, max };
}

export function statusText(): string {
  const t = state.telemetry;
  const linhas: string[] = [];
  linhas.push(`ESP32: ${state.online ? "online" : "OFFLINE"}`);

  if (!t) {
    linhas.push("Sem leitura de telemetria ainda.");
  } else if (!t.sensor_ok) {
    linhas.push(`Sensor com falha (modo ${t.modo}).`);
  } else {
    linhas.push(`Temperatura: ${fmt(t.temperatura)} °C`);
    linhas.push(`Umidade: ${fmt(t.umidade)} %`);
  }

  linhas.push(`Modo: ${state.modo}`);
  linhas.push(`Bomba: ${state.bomba ?? "desconhecido"}`);

  if (state.lastTelemetryAt) {
    const s = Math.round((Date.now() - state.lastTelemetryAt) / 1000);
    linhas.push(`Última leitura: há ${s} s`);
  }
  return linhas.join("\n");
}

// ---------------------------------------------------------------- bomba

const pumpTimers = new Map<string, NodeJS.Timeout>();

export function turnOffPump(cliente: MqttClient): Promise<void> {
  const timer = pumpTimers.get("bomba");
  if (timer) {
    clearTimeout(timer);
    pumpTimers.delete("bomba");
  }
  log.info("bomba desligada");
  return publishRaw(cliente, T.bombaSet, "OFF");
}

function schedulePumpOff(
  minutes: number,
  jid: string,
  cliente: MqttClient,
): void {
  const timer = pumpTimers.get("bomba");
  if (timer) clearTimeout(timer);
  log.info({ minutos: minutes }, "desligamento automático agendado");
  pumpTimers.set(
    "bomba",
    setTimeout(() => {
      pumpTimers.delete("bomba");
      log.info({ minutos: minutes }, "bomba desligada automaticamente");
      publishRaw(cliente, T.bombaSet, "OFF").catch(() => {});
      publishJson(cliente, T.botSaida, {
        to: jid,
        text: `Bomba desligada automaticamente após ${minutes} min.`,
      }).catch(() => {});
    }, minutes * 60_000),
  );
}

function pumpQuestion(minutos?: number): string {
  const por = minutos ? ` por ${minutos} min` : "";
  return `Confirma ligar a BOMBA D'ÁGUA${por}? Responda SIM para confirmar ou NÃO para cancelar (vale por 60 s).`;
}

/** Cria a pendencia e devolve a pergunta que o usuario deve receber. */
export function askPumpConfirmation(
  ctx: ToolContext,
  minutos?: number,
): string {
  setPending(
    ctx.phone,
    ctx.jid,
    JSON.stringify({ acao: "ON", duracao_minutos: minutos }),
  );
  log.info(
    { phone: ctx.phone, minutos },
    "confirmação da bomba solicitada",
  );
  return pumpQuestion(minutos);
}

/** Executa a pendencia confirmada (somente bomba ON). */
export async function executePending(
  pending: Pending,
  cliente: MqttClient,
): Promise<string> {
  let args: { acao: "ON"; duracao_minutos?: number };
  try {
    args = JSON.parse(pending.args);
  } catch {
    clearPending(pending.phone);
    return "Pendência inválida. Tente de novo.";
  }
  clearPending(pending.phone);
  await publishRaw(cliente, T.bombaSet, "ON");

  const minutos = Math.min(
    args.duracao_minutos ?? env.PUMP_MAX_MINUTES,
    env.PUMP_MAX_MINUTES,
  );
  log.info({ minutos }, "bomba ligada");
  schedulePumpOff(minutos, pending.jid, cliente);
  const texto = args.duracao_minutos
    ? `Bomba ligada por ${minutos} min. Vou desligar automaticamente.`
    : `Bomba ligada. Por segurança, desligo em ${minutos} min (use /desligar antes se quiser).`;
  return texto;
}

// ---------------------------------------------------------------- tools

export type ToolDef = {
  description: string;
  parameters: Record<string, unknown>;
  schema: z.ZodType;
  run: (args: any, ctx: ToolContext) => Promise<ToolResult> | ToolResult;
};

const noArgs = { type: "object", properties: {}, additionalProperties: false };

export const tools = new Map<string, ToolDef>([
  [
    "ler_sensor",
    {
      description:
        "Lê a última leitura real de temperatura/umidade, o modo atual, o estado da bomba e se o ESP32 está online.",
      parameters: noArgs,
      schema: z.object({}),
      run: () => ({ text: statusText() }),
    },
  ],
  [
    "consultar_historico",
    {
      description:
        'Estatísticas das últimas N horas de um sensor (média, mínimo, máximo e tendência). Use para perguntas como "como esteve a temperatura hoje".',
      parameters: {
        type: "object",
        properties: {
          sensor: { type: "string", enum: ["temperatura", "umidade"] },
          horas: { type: "integer", minimum: 1, maximum: 72 },
        },
        required: ["sensor", "horas"],
        additionalProperties: false,
      },
      schema: z.object({
        sensor: z.enum(["temperatura", "umidade"]),
        horas: z.coerce.number().int().min(1).max(72),
      }),
      run: async (args: {
        sensor: "temperatura" | "umidade";
        horas: number;
      }) => {
        let valores: number[];
        try {
          valores = await historicoHA(args.sensor, args.horas);
        } catch (err) {
          log.warn(
            {
              sensor: args.sensor,
              horas: args.horas,
              err: (err as Error).message,
            },
            "falha ao consultar o HA",
          );
          return {
            text: `Histórico indisponível: ${(err as Error).message}.`,
          };
        }
        if (valores.length < 2) {
          return {
            text: `Não há dados suficientes de ${args.sensor} nas últimas ${args.horas} h.`,
          };
        }
        const media = valores.reduce((a, b) => a + b, 0) / valores.length;
        const { min, max } = minMax(valores);
        const q = Math.max(1, Math.floor(valores.length / 3));
        const inicio = valores.slice(0, q).reduce((a, b) => a + b, 0) / q;
        const fim = valores.slice(-q).reduce((a, b) => a + b, 0) / q;
        const delta = fim - inicio;
        const limiar = args.sensor === "temperatura" ? 0.3 : 1.0;
        const tendencia =
          delta > limiar ? "subindo" : delta < -limiar ? "caindo" : "estável";
        const unidade = args.sensor === "temperatura" ? "°C" : "%";
        return {
          text:
            `${args.sensor} nas últimas ${args.horas} h (${valores.length} amostras): ` +
            `média ${media.toFixed(1)} ${unidade}, mín ${min.toFixed(1)}, máx ${max.toFixed(1)}, ` +
            `tendência ${tendencia}.`,
        };
      },
    },
  ],
  [
    "controlar_dispositivo",
    {
      description:
        "Liga ou desliga a bomba d'água. Ligar cria uma confirmação: repita a pergunta ao usuário e não diga que ligou ainda. Duração opcional em minutos (máximo 10); o agente desliga sozinho.",
      parameters: {
        type: "object",
        properties: {
          nome: { type: "string", enum: ["bomba"] },
          acao: { type: "string", enum: ["ON", "OFF"] },
          duracao_minutos: { type: "integer", minimum: 1, maximum: 10 },
        },
        required: ["nome", "acao"],
        additionalProperties: false,
      },
      schema: z.object({
        nome: z.enum(["bomba"]),
        acao: z.enum(["ON", "OFF"]),
        duracao_minutos: z.coerce.number().int().min(1).max(10).optional(),
      }),
      run: async (args, ctx) => {
        if (args.acao === "ON") {
          return {
            text: "Ação de ligar a bomba depende de confirmação do usuário.",
            reply: askPumpConfirmation(ctx, args.duracao_minutos),
          };
        }
        await turnOffPump(ctx.cliente);
        return { text: "Bomba desligada." };
      },
    },
  ],
  [
    "criar_alerta",
    {
      description:
        "Cria um alerta automatico quando um sensor cruzar um limite. Ex.: avisar quando a temperatura passar de 30 ou a umidade cair abaixo de 40.",
      parameters: {
        type: "object",
        properties: {
          sensor: { type: "string", enum: ["temperatura", "umidade"] },
          condicao: { type: "string", enum: [">", "<"] },
          valor: { type: "number" },
        },
        required: ["sensor", "condicao", "valor"],
        additionalProperties: false,
      },
      schema: z
        .object({
          sensor: z.enum(["temperatura", "umidade"]),
          condicao: z.enum([">", "<"]),
          valor: z.coerce.number(),
        })
        .refine(
          (a) =>
            a.sensor === "temperatura"
              ? a.valor >= -10 && a.valor <= 60
              : a.valor >= 0 && a.valor <= 100,
          { message: "valor fora da faixa plausivel para o sensor" },
        ),
      run: (args, ctx) => {
        createAlert({ jid: ctx.jid, ...args });
        log.info(
          {
            sensor: args.sensor,
            condicao: args.condicao,
            valor: args.valor,
          },
          "alerta criado",
        );
        const unidade = args.sensor === "temperatura" ? "°C" : "%";
        return {
          text: `Alerta criado: avisar quando ${args.sensor} ${args.condicao} ${args.valor}${unidade}.`,
        };
      },
    },
  ],
  [
    "listar_dispositivos",
    {
      description:
        "Lista os atuadores disponiveis, o estado atual e o modo do simulador.",
      parameters: noArgs,
      schema: z.object({}),
      run: () => ({
        text:
          `Dispositivos: bomba d'água (${state.bomba ?? "desconhecido"}). ` +
          `Modo do simulador: ${state.modo}. ESP32: ${state.online ? "online" : "offline"}.`,
      }),
    },
  ],
]);

export function formatAlerts(jid: string): string {
  const alertas = listAlerts(jid);
  if (alertas.length === 0) return "Nenhum alerta ativo.";
  return alertas
    .map((a) => {
      const unidade = a.sensor === "temperatura" ? "°C" : "%";
      return `#${a.id} ${a.sensor} ${a.condicao} ${a.valor}${unidade}`;
    })
    .join("\n");
}

export async function resumo24h(): Promise<string> {
  const [temp, umid] = await Promise.allSettled([
    historicoHA("temperatura", 24),
    historicoHA("umidade", 24),
  ]);

  const partes = ["Resumo das últimas 24 h:"];

  if (temp.status === "fulfilled" && temp.value.length > 0) {
    const media = temp.value.reduce((a, b) => a + b, 0) / temp.value.length;
    const { min, max } = minMax(temp.value);
    partes.push(
      `Temperatura: média ${media.toFixed(1)} °C, mín ${min.toFixed(1)}, máx ${max.toFixed(1)}.`,
    );
  } else {
    partes.push(
      `Temperatura: ${temp.status === "rejected" ? "histórico indisponível" : "sem dados"}.`,
    );
  }

  if (umid.status === "fulfilled" && umid.value.length > 0) {
    const media = umid.value.reduce((a, b) => a + b, 0) / umid.value.length;
    const { min, max } = minMax(umid.value);
    partes.push(
      `Umidade: média ${media.toFixed(1)} %, mín ${min.toFixed(1)}, máx ${max.toFixed(1)}.`,
    );
  } else {
    partes.push(
      `Umidade: ${umid.status === "rejected" ? "histórico indisponível" : "sem dados"}.`,
    );
  }

  partes.push(
    `Leitura atual: ${fmt(state.telemetry?.temperatura)} °C, ${fmt(state.telemetry?.umidade)} %.`,
  );
  return partes.join("\n");
}

/** Texto do resumo automatico (agendado no agent.ts). */
export async function resumoDiario(): Promise<string> {
  const data = new Date().toLocaleDateString("pt-BR");
  const corpo = await resumo24h();
  return (
    `Resumo diário — ${data}\n\n${corpo}\n` +
    `Bomba: ${state.bomba ?? "desconhecido"} | Modo: ${state.modo}`
  );
}
