import type { MqttClient } from "mqtt";
import { BotAlerta, BotSaida } from "../shared/contracts.js";
import { log } from "../shared/logger.js";
import { T, subscribe } from "../shared/mqtt.js";
import { destinoPadrao, enviar } from "./whatsapp.js";

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function iniciarMqtt(cliente: MqttClient): void {
  cliente.on("connect", () => {
    subscribe(cliente, T.botSaida, 1);
    subscribe(cliente, T.botAlerta, 1);
  });

  cliente.on("message", (topico, payload) => {
    const raw = payload.toString();

    if (topico === T.botSaida) {
      const parsed = BotSaida.safeParse(parseJson(raw) ?? {});
      if (!parsed.success) {
        log.warn({ raw }, "bot/saida inválido");
        return;
      }
      const destino = parsed.data.to ?? destinoPadrao();
      if (!destino) {
        log.warn(
          "bot/saida sem destino: defina ALLOWED_PHONES ou ALLOW_SELF_CHAT=true",
        );
        return;
      }
      void enviar(destino, parsed.data.text);
      return;
    }

    if (topico === T.botAlerta) {
      const parsed = BotAlerta.safeParse(parseJson(raw) ?? { text: raw });
      if (!parsed.success) {
        log.warn({ raw }, "bot/alerta inválido");
        return;
      }
      const destino = parsed.data.to ?? destinoPadrao();
      if (!destino) {
        log.warn(
          "bot/alerta sem destino: defina ALLOWED_PHONES ou ALLOW_SELF_CHAT=true",
        );
        return;
      }
      void enviar(destino, parsed.data.text, "alerta");
    }
  });
}
