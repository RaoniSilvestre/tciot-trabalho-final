import type { MqttClient } from "mqtt";
import { EstadoAtuadores, Modo, Telemetria } from "../shared/contracts.js";
import { log } from "../shared/logger.js";
import { checkAlerts } from "./alerts.js";
import { state } from "./state.js";
import { parseJson } from "./util.js";

export async function onTelemetria(
  raw: string,
  cliente: MqttClient,
): Promise<void> {
  const parsed = Telemetria.safeParse(parseJson(raw));
  if (!parsed.success) {
    log.warn({ raw }, "telemetria inválida");
    return;
  }

  const sensorAntes = state.telemetry?.sensor_ok;
  state.telemetry = parsed.data;
  state.lastTelemetryAt = Date.now();
  state.modo = parsed.data.modo;

  if (sensorAntes !== parsed.data.sensor_ok) {
    log.info({ sensor_ok: parsed.data.sensor_ok }, "sensor status");
  }

  log.debug(
    {
      temperatura: parsed.data.temperatura,
      umidade: parsed.data.umidade,
      modo: parsed.data.modo,
      sensor_ok: parsed.data.sensor_ok,
    },
    "telemetria",
  );

  await checkAlerts(parsed.data, cliente);
}

export function onEstadoAtuadores(raw: string): void {
  const parsed = EstadoAtuadores.safeParse(parseJson(raw));
  if (!parsed.success) return;
  if (parsed.data.bomba && parsed.data.bomba !== state.bomba) {
    log.info({ bomba: parsed.data.bomba }, "bomba");
    state.bomba = parsed.data.bomba;
  }
}

export function onStatus(raw: string): void {
  const s = raw.trim().toLowerCase();
  if (s === "online" || s === "offline") {
    const online = s === "online";
    if (online !== state.online) log.info({ online }, "ESP32 status");
    state.online = online;
  } else {
    log.warn({ raw }, "status do ESP32 inválido");
  }
}

export function onModo(raw: string): void {
  const parsed = Modo.safeParse(raw.trim());
  if (parsed.success) {
    if (parsed.data !== state.modo) {
      log.info({ modo: parsed.data }, "modo alterado");
    }
    state.modo = parsed.data;
  }
}
