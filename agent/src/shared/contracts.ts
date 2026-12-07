import { z } from "zod";

export const Modo = z.enum([
  "real",
  "onda_calor",
  "queda_umidade",
  "falha_sensor",
]);
export type Modo = z.infer<typeof Modo>;

/** Payload real publicado pelo firmware em `iot/esp32/telemetria`. */
export const Telemetria = z.object({
  temperatura: z.number().nullable(),
  umidade: z.number().nullable(),
  modo: z.string(),
  sensor_ok: z.boolean(),
});
export type Telemetria = z.infer<typeof Telemetria>;

/** Estado retained em `iot/esp32/atuadores/estado` (hoje so a bomba). */
export const EstadoAtuadores = z
  .object({ bomba: z.enum(["ON", "OFF"]).optional() })
  .loose();
export type EstadoAtuadores = z.infer<typeof EstadoAtuadores>;

/** Ponte -> agente. */
export const botEntrada = z.object({
  id: z.string(),
  from: z.string(),
  phone: z.string().optional(),
  text: z.string(),
  timestamp: z.number().optional(),
  /** true quando veio do proprio chat do dono (modo de numero unico). */
  self: z.boolean().optional(),
});
export type botEntrada = z.infer<typeof botEntrada>;

/** Agente -> ponte. */
export const BotSaida = z.object({
  to: z.string().optional(),
  text: z.string(),
});
export type BotSaida = z.infer<typeof BotSaida>;

/** Automacao do HA -> ponte. */
export const BotAlerta = z.object({
  to: z.string().optional(),
  text: z.string(),
});
export type BotAlerta = z.infer<typeof BotAlerta>;
