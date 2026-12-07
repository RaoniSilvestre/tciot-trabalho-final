import { existsSync } from "node:fs";
import { z } from "zod";

for (const arquivo of [".env", "../.env"]) {
  if (!existsSync(arquivo)) continue;
  try {
    process.loadEnvFile(arquivo);
  } catch (err) {
    console.error(`Falha ao carregar ${arquivo}:`, (err as Error).message);
  }
  break;
}

const EnvSchema = z.object({
  MQTT_URL: z.string().default("mqtt://127.0.0.1:1883"),
  MQTT_USERNAME: z.string().default(""),
  MQTT_PASSWORD: z.string().default(""),

  ALLOWED_PHONES: z.string().default(""),

  // Modo de numero unico: aceita mensagens que o dono envia para si mesmo
  // ("Conversar comigo mesmo"). E o modo padrao deste projeto.
  ALLOW_SELF_CHAT: z
    .string()
    .default("true")
    .transform((v) =>
      ["1", "true", "yes", "on"].includes(v.trim().toLowerCase()),
    ),

  DB_PATH: z.string().default("./data/tciot.db"),
  WA_AUTH_DIR: z.string().default("./data/baileys"),

  // Historico oficial vem do Home Assistant (Recorder).
  HA_BASE_URL: z.string().default("http://127.0.0.1:8123"),
  HA_TOKEN: z.string().default(""),
  HA_TEMP_ENTITY: z.string().default("sensor.esp32_sala_temperatura_sala"),
  HA_HUMIDITY_ENTITY: z.string().default("sensor.esp32_sala_umidade_sala"),
  HA_TIMEOUT_MS: z.coerce.number().int().positive().default(5_000),

  // Resumo diario enviado pelo agente (hora local, TZ).
  SUMMARY_TIME: z
    .string()
    .regex(/^\d{2}:\d{2}$/, "use HH:MM")
    .default("14:00"),

  LLM_BASE_URL: z.string().default("http://127.0.0.1:11434/v1"),
  LLM_MODEL: z.string().default("hermes3:3b"),
  LLM_API_KEY: z.string().default("ollama"),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),

  RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(10),
  PUMP_MAX_MINUTES: z.coerce.number().int().positive().max(10).default(10),

  TZ: z.string().default("America/Fortaleza"),
  LOG_LEVEL: z.string().default("info"),
});

export const env = EnvSchema.parse(process.env);

// Timestamps e o resumo diario usam o fuso local.
process.env.TZ = env.TZ;

export const allowedPhones = new Set(
  env.ALLOWED_PHONES.split(/[,\s;]+/)
    .map((p) => p.replace(/\D/g, ""))
    .filter(Boolean),
);

/** Extrai so os digitos do JID: "5584...:12@s.whatsapp.net" -> "5584...". */
export function normalizePhone(jid: string): string {
  return jid.split("@")[0].split(":")[0].replace(/\D/g, "");
}

/**
 * Allowlist por numero. JIDs @lid nao carregam o telefone; nesse caso a
 * comparacao falha de proposito e o log mostra o JID para cadastro manual.
 * No modo de numero unico, o proprio chat do dono e autorizado pela ponte.
 */
export function isAllowed(jid: string): boolean {
  return allowedPhones.size > 0 && allowedPhones.has(normalizePhone(jid));
}
