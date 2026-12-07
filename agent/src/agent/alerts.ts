import type { MqttClient } from "mqtt";
import type { Telemetria } from "../shared/contracts.js";
import { activeAlerts, markAlertFired, rearmAlert } from "./db.js";
import { log } from "../shared/logger.js";
import { T, publishJson } from "../shared/mqtt.js";

/**
 * Avalia todos os alertas ativos a cada nova telemetria.
 * Histerese: depois de disparar, o alerta so rearma quando o valor volta
 * para o lado seguro (com uma margem), evitando disparos em flapping.
 */
export async function checkAlerts(
  t: Telemetria,
  cliente: MqttClient,
): Promise<void> {
  if (!t.sensor_ok) return;

  for (const a of activeAlerts()) {
    const valor = a.sensor === "temperatura" ? t.temperatura : t.umidade;
    if (valor === null) continue;

    const margem = a.sensor === "temperatura" ? 0.5 : 2;
    const disparou = a.condicao === ">" ? valor > a.valor : valor < a.valor;
    const normalizou =
      a.condicao === ">" ? valor < a.valor - margem : valor > a.valor + margem;

    if (!disparou) {
      if (!a.armed && normalizou) rearmAlert(a.id);
      continue;
    }
    if (!a.armed) continue;
    if (a.last_fired_at && Date.now() - a.last_fired_at < a.cooldown_s * 1000)
      continue;

    markAlertFired(a.id);
    const unidade = a.sensor === "temperatura" ? "°C" : "%";
    const texto =
      `⚠️ Alerta: ${a.sensor} ${a.condicao} ${a.valor}${unidade} ` +
      `(leitura atual ${valor.toFixed(1)}${unidade}).`;

    try {
      await publishJson(cliente, T.botSaida, { to: a.jid, text: texto });
      log.info({ alertId: a.id, valor }, "alerta disparado");
    } catch (err) {
      log.error({ err: (err as Error).message }, "falha ao publicar alerta");
    }
  }
}
