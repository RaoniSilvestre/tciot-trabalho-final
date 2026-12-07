import type { MqttClient } from "mqtt";
import { env } from "../shared/env.js";
import { log } from "../shared/logger.js";
import { T, publishJson } from "../shared/mqtt.js";
import { resumoDiario } from "./tools.js";

let ultimoResumoDia: string | null = null;

function dataLocal(d: Date): string {
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mes}-${dia}`;
}

/** Envia o resumo uma vez por dia, a partir de SUMMARY_TIME (hora local). */
export function iniciarResumoScheduler(cliente: MqttClient): void {
  const [hora, minuto] = env.SUMMARY_TIME.split(":").map(Number);

  setInterval(() => {
    const agora = new Date();
    const alvo = new Date(agora);
    alvo.setHours(hora, minuto, 0, 0);
    if (agora < alvo) return;

    const dia = dataLocal(agora);
    if (ultimoResumoDia === dia) return;
    ultimoResumoDia = dia;

    void (async () => {
      try {
        const texto = await resumoDiario();
        await publishJson(cliente, T.botSaida, { text: texto });
        log.info("resumo diário enviado");
      } catch (err) {
        ultimoResumoDia = null; // tenta de novo no proximo tick
        log.error({ err: (err as Error).message }, "falha no resumo diário");
      }
    })();
  }, 30_000).unref();
}
