import { connect, type MqttClient } from "mqtt";
import { env } from "./env.js";
import { log } from "./logger.js";

/** Contrato de topicos (prefixo iot/esp32 = firmware em ../sensor). */
export const T = {
  telemetria: "iot/esp32/telemetria",
  estadoAtuadores: "iot/esp32/atuadores/estado",
  status: "iot/esp32/status",
  simEstado: "iot/esp32/simulacao/estado",
  bombaSet: "iot/esp32/atuadores/bomba/set",
  simModo: "iot/esp32/simulacao/modo",
  botEntrada: "bot/entrada",
  botSaida: "bot/saida",
  botAlerta: "bot/alerta",
} as const;

export function startMqtt(): MqttClient {
  const cliente = connect(env.MQTT_URL, {
    clientId: `tciot-${Math.random().toString(16).slice(2, 10)}`,
    username: env.MQTT_USERNAME || undefined,
    password: env.MQTT_PASSWORD || undefined,
    reconnectPeriod: 3_000,
    connectTimeout: 10_000,
    clean: true,
  });

  cliente.on("connect", () => log.info({ url: env.MQTT_URL }, "MQTT conectado"));
  cliente.on("reconnect", () => log.warn("MQTT reconectando..."));
  cliente.on("close", () => log.warn("MQTT desconectado"));
  cliente.on("error", (err) => log.error({ err: err.message }, "MQTT erro"));

  return cliente;
}

export function subscribe(
  cliente: MqttClient,
  topic: string,
  qos: 0 | 1 = 1,
): void {
  cliente.subscribe(topic, { qos }, (err) => {
    if (err) log.error({ topic, err: err.message }, "falha ao assinar");
    else log.debug({ topic }, "assinei");
  });
}

export type PublishOpts = { qos?: 0 | 1; retain?: boolean };

export function publishRaw(
  cliente: MqttClient,
  topic: string,
  payload: string,
  { qos = 1, retain = false }: PublishOpts = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    cliente.publish(topic, payload, { qos, retain }, (err) =>
      err ? reject(err) : resolve(),
    );
  });
}

export function publishJson(
  cliente: MqttClient,
  topic: string,
  payload: unknown,
  opts: PublishOpts = {},
): Promise<void> {
  return publishRaw(cliente, topic, JSON.stringify(payload), opts);
}
