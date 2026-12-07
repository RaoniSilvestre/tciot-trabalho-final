import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import { env } from "../shared/env.js";
import { log } from "../shared/logger.js";
import { state } from "./state.js";
import { tools, type ToolContext, type ToolResult } from "./tools.js";

const client = new OpenAI({
  baseURL: env.LLM_BASE_URL,
  apiKey: env.LLM_API_KEY,
  timeout: env.LLM_TIMEOUT_MS,
  maxRetries: 1,
});

const FALLBACK =
  "IA indisponível no momento. Use /status, /ligar bomba, /desligar bomba, /modo ou /ajuda.";

const toolDefs: ChatCompletionTool[] = [...tools].map(([name, t]) => ({
  type: "function" as const,
  function: { name, description: t.description, parameters: t.parameters },
}));

function systemPrompt(): string {
  const t = state.telemetry;
  const leitura =
    t && t.sensor_ok
      ? `temperatura ${t.temperatura?.toFixed(1)} °C, umidade ${t.umidade?.toFixed(1)} %, modo ${state.modo}`
      : `sem leitura válida (modo ${state.modo})`;

  return [
    "Você é o assistente de uma casa. Responde em português do Brasil, curto e direto (no máximo 3 frases).",
    "Use as ferramentas para obter dados reais; nunca invente leituras nem estados.",
    "Único atuador: bomba d'água.",
    "Ligar a bomba exige confirmação: chame controlar_dispositivo e apenas repita a pergunta retornada. Nunca diga que ligou antes do SIM.",
    "Se o pedido estiver ambíguo, faça uma pergunta curta. Não escreva JSON nem código.",
    `Estado atual: ESP32 ${state.online ? "online" : "offline"}, ${leitura}, bomba ${state.bomba ?? "desconhecida"}.`,
  ].join("\n");
}

async function executar(
  nome: string,
  rawArgs: string,
  ctx: ToolContext,
): Promise<ToolResult> {
  const tool = tools.get(nome);
  if (!tool) {
    log.warn({ tool: nome }, "tool desconhecida");
    return { text: `Ferramenta desconhecida: ${nome}` };
  }

  let json: unknown;
  try {
    json = JSON.parse(rawArgs || "{}");
  } catch {
    log.warn({ tool: nome }, "argumentos em JSON inválido");
    return {
      text: "Argumentos em JSON inválido. Corrija e chame a ferramenta de novo.",
    };
  }

  const parsed = tool.schema.safeParse(json);
  if (!parsed.success) {
    const detalhe = parsed.error.issues
      .map((i) => `${i.path.join(".") || "args"}: ${i.message}`)
      .join("; ");
    log.warn({ tool: nome, detalhe }, "argumentos inválidos");
    return {
      text: `Argumentos inválidos (${detalhe}). Corrija e chame de novo.`,
    };
  }

  try {
    log.info({ tool: nome, args: parsed.data }, "tool chamada");
    const resultado = await tool.run(parsed.data, ctx);
    log.info(
      {
        tool: nome,
        chars: resultado.text.length,
        resultado: resultado.text.slice(0, 120).replace(/\n/g, " | "),
      },
      "tool concluída",
    );
    return resultado;
  } catch (err) {
    const msg = (err as Error).message;
    log.error({ tool: nome, err: msg }, "tool falhou");
    return { text: `Falha ao executar ${nome}: ${msg}` };
  }
}

/**
 * Loop de tool calling com no máximo 2 rodadas. Se uma tool devolver
 * `reply`, essa resposta substitui o texto do modelo (fluxo de confirmação).
 */
export async function responder(
  ctx: ToolContext & { text: string },
): Promise<string> {
  const messages: ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt() },
    { role: "user", content: ctx.text },
  ];

  for (let rodada = 0; rodada < 2; rodada++) {
    const completion = await client.chat.completions.create({
      model: env.LLM_MODEL,
      messages,
      tools: toolDefs,
      tool_choice: "auto",
      temperature: 0.1,
      max_tokens: 350,
    });

    const msg = completion.choices[0]?.message;
    if (!msg) return FALLBACK;

    messages.push(msg as ChatCompletionMessageParam);
    const chamadas = msg.tool_calls ?? [];

    log.debug(
      {
        rodada: rodada + 1,
        toolCalls: chamadas
          .filter((c) => c.type === "function")
          .map((c) => c.function.name),
      },
      "LLM respondeu",
    );

    if (chamadas.length === 0) {
      return msg.content?.trim() || FALLBACK;
    }

    for (const chamada of chamadas) {
      if (chamada.type !== "function") continue;
      const resultado = await executar(
        chamada.function.name,
        chamada.function.arguments,
        ctx,
      );
      if (resultado.reply) return resultado.reply;
      messages.push({
        role: "tool",
        tool_call_id: chamada.id,
        content: resultado.text,
      });
    }
  }

  log.warn("LLM atingiu o limite de rodadas sem resposta final");
  return "Não consegui concluir. Tente reformular ou use /ajuda.";
}
