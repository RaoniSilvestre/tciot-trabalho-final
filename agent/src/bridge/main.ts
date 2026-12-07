import { env } from "../shared/env.js";
import { log } from "../shared/logger.js";
import { startMqtt } from "../shared/mqtt.js";
import { iniciarMqtt } from "./mqtt.js";
import { encerrarWhatsApp, iniciarWhatsApp } from "./whatsapp.js";

async function main(): Promise<void> {
  if (env.ALLOW_SELF_CHAT) {
    log.info(
      "modo de numero unico: mande mensagens para voce mesmo (Conversar comigo mesmo) e o bot responde no mesmo chat",
    );
  }

  const cliente = startMqtt();
  iniciarMqtt(cliente);
  await iniciarWhatsApp(cliente);

  const encerrar = () => {
    log.info("encerrando ponte");
    encerrarWhatsApp();
    setTimeout(() => process.exit(0), 500).unref();
  };
  process.on("SIGINT", encerrar);
  process.on("SIGTERM", encerrar);
}

main().catch((err) => {
  log.error({ err: (err as Error).message }, "falha fatal na ponte");
  process.exit(1);
});
