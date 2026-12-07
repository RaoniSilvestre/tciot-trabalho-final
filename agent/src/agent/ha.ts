import { env } from "../shared/env.js";
import { log } from "../shared/logger.js";

type HaState = { state: string; last_changed?: string };
type HaHistory = HaState[] | HaState[][];

/**
 * Historico de um sensor direto do Recorder do Home Assistant.
 * A API devolve mudancas de estado (nao amostras fixas); ignoramos
 * unavailable/unknown e devolvemos so os numeros.
 */
export async function historicoHA(
  sensor: "temperatura" | "umidade",
  horas: number,
): Promise<number[]> {
  if (!env.HA_TOKEN) {
    throw new Error("HA_TOKEN nao configurado no .env");
  }

  const entity =
    sensor === "temperatura" ? env.HA_TEMP_ENTITY : env.HA_HUMIDITY_ENTITY;
  const inicio = new Date(Date.now() - horas * 3_600_000).toISOString();
  const base = env.HA_BASE_URL.replace(/\/+$/, "");
  const url =
    `${base}/api/history/period/${inicio}` +
    `?filter_entity_id=${encodeURIComponent(entity)}` +
    `&minimal_response=1&no_attributes=1`;

  const resposta = await fetch(url, {
    headers: { Authorization: `Bearer ${env.HA_TOKEN}` },
    signal: AbortSignal.timeout(env.HA_TIMEOUT_MS),
  });

  if (!resposta.ok) {
    throw new Error(`Home Assistant respondeu ${resposta.status}`);
  }

  const json = (await resposta.json()) as HaHistory;
  const estados = Array.isArray(json) ? json.flat() : [];

  const valores: number[] = [];
  for (const estado of estados) {
    const valor = Number.parseFloat(estado.state);
    if (Number.isFinite(valor)) valores.push(valor);
  }

  log.debug(
    { sensor, horas, entity, amostras: valores.length },
    "historico lido do HA",
  );
  return valores;
}
