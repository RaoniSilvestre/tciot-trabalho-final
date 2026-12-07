import { env, allowedPhones } from "../shared/env.js";
import { log } from "../shared/logger.js";
import { T, startMqtt, subscribe } from "../shared/mqtt.js";
import { onMessage } from "./router.js";
import { iniciarResumoScheduler } from "./scheduler.js";

async function main(): Promise<void> {
  const cliente = startMqtt();
  iniciarResumoScheduler(cliente);

  cliente.on("connect", () => {
    subscribe(cliente, T.telemetria, 0);
    subscribe(cliente, T.estadoAtuadores, 1);
    subscribe(cliente, T.status, 1);
    subscribe(cliente, T.simEstado, 1);
    subscribe(cliente, T.botEntrada, 1);
  });

  cliente.on("message", (topico, payload) => {
    onMessage(topico, payload.toString(), cliente).catch((err) =>
      log.error(
        { topico, err: (err as Error).message },
        "erro ao tratar mensagem",
      ),
    );
  });

  log.info(
    {
      model: env.LLM_MODEL,
      numerosAutorizados: allowedPhones.size,
      selfChat: env.ALLOW_SELF_CHAT,
      resumo: env.SUMMARY_TIME,
      fuso: env.TZ,
    },
    "agente iniciado",
  );

  const encerrar = () => {
    log.info("encerrando agente");
    cliente.end(true, {}, () => process.exit(0));
    setTimeout(() => process.exit(0), 1_000).unref();
  };
  process.on("SIGINT", encerrar);
  process.on("SIGTERM", encerrar);
}

main().catch((err) => {
  log.error({ err: (err as Error).message }, "falha fatal no agente");
  process.exit(1);
});
