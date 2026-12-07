import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import qrcode from "qrcode-terminal";
import type { MqttClient } from "mqtt";
import { mkdirSync } from "node:fs";
import {
  env,
  allowedPhones,
  isAllowed,
  normalizePhone,
} from "../shared/env.js";
import { log } from "../shared/logger.js";
import { T, publishJson } from "../shared/mqtt.js";

mkdirSync(env.WA_AUTH_DIR, { recursive: true });

type Sock = ReturnType<typeof makeWASocket>;
let sock: Sock | null = null;
let conectando = false;

const vistos = new Set<string>();

function jaVisto(id: string): boolean {
  if (vistos.has(id)) return true;
  vistos.add(id);
  if (vistos.size > 1000) {
    const primeiro = vistos.values().next().value;
    if (primeiro) vistos.delete(primeiro);
  }
  return false;
}

// --------------------------------------------------- anti-loop do self-chat

type MensagemEnviada = Awaited<ReturnType<Sock["sendMessage"]>>;

const idsEnviados = new Set<string>();
const textosEnviados = new Map<string, number>(); // texto -> expira em epoch ms

/** Registra o que a ponte enviou para nao reprocessar o proprio eco. */
function lembrarEnvio(msg: MensagemEnviada, texto: string): void {
  const id = msg?.key?.id;
  if (id) {
    idsEnviados.add(id);
    if (idsEnviados.size > 1000) {
      const primeiro = idsEnviados.values().next().value;
      if (primeiro) idsEnviados.delete(primeiro);
    }
  }
  const agora = Date.now();
  textosEnviados.set(texto.trim(), agora + 15_000);
  for (const [t, exp] of textosEnviados) {
    if (exp <= agora) textosEnviados.delete(t);
  }
}

function ehEcoDoBot(id: string | null | undefined, texto: string): boolean {
  // Backstop: toda mensagem da ponte em self-chat comeca com a barra.
  if (texto.startsWith(BARRA)) return true;
  if (id && idsEnviados.has(id)) return true;
  const expira = textosEnviados.get(texto.trim());
  return !!expira && expira > Date.now();
}

/** True se o JID (ou o alternativo) e o da propria conta pareada. */
function ehPropriaConta(jid: string, alt?: string | null): boolean {
  const proprio = sock?.user?.id;
  if (!proprio) return false;
  const alvo = jidNormalizedUser(proprio);
  for (const candidato of [jid, alt]) {
    if (candidato && jidNormalizedUser(candidato) === alvo) return true;
  }
  return false;
}

function ehChatIgnorado(jid: string): boolean {
  return (
    jid.endsWith("@g.us") ||
    jid.endsWith("@broadcast") ||
    jid.endsWith("@newsletter") ||
    jid === "status@broadcast"
  );
}

function textoDe(msg: { message?: Record<string, any> | null }): string {
  const m = msg.message;
  if (!m) return "";
  return (
    m.conversation ??
    m.extendedTextMessage?.text ??
    m.imageMessage?.caption ??
    m.videoMessage?.caption ??
    ""
  );
}

const BARRA = "==============================";

/** Cabecalho para deixar claro que a mensagem saiu do bot, nao de voce. */
function formatarSaida(texto: string, origem: "agente" | "alerta"): string {
  if (!env.ALLOW_SELF_CHAT) return texto;
  const titulo = origem === "alerta" ? "🔔 ALERTA" : "🤖 AGENTE";
  return `${BARRA}\n${titulo}\n${BARRA}\n${texto}`;
}

export async function enviar(
  to: string,
  texto: string,
  origem: "agente" | "alerta" = "agente",
): Promise<void> {
  if (!sock) {
    log.warn({ to }, "WhatsApp ainda não conectado; mensagem descartada");
    return;
  }
  const corpo = formatarSaida(texto, origem);
  try {
    const enviada = await sock.sendMessage(to, { text: corpo });
    lembrarEnvio(enviada, corpo);
    log.info({ to, origem }, "mensagem enviada");
  } catch (err) {
    log.error(
      { to, err: (err as Error).message },
      "falha ao enviar no WhatsApp",
    );
  }
}

/** Destino padrao quando a mensagem nao traz `to`: primeiro numero autorizado
 *  ou o proprio chat (self-chat). */
export function destinoPadrao(): string {
  const primeiro = allowedPhones.values().next().value;
  if (primeiro) return `${primeiro}@s.whatsapp.net`;
  if (env.ALLOW_SELF_CHAT && sock?.user?.id) {
    return jidNormalizedUser(sock.user.id);
  }
  return "";
}

export async function iniciarWhatsApp(cliente: MqttClient): Promise<void> {
  if (conectando) return;
  conectando = true;

  const { state: authState, saveCreds } = await useMultiFileAuthState(
    env.WA_AUTH_DIR,
  );

  let version: [number, number, number] | undefined;
  try {
    const v = await fetchLatestBaileysVersion();
    version = v.version as [number, number, number];
    log.info({ version, latest: v.isLatest }, "versão do WhatsApp Web");
  } catch (err) {
    log.warn(
      { err: (err as Error).message },
      "não foi possível checar a versão; usando a embutida",
    );
  }

  sock = makeWASocket({
    auth: authState,
    version,
    logger: log.child({ mod: "baileys" }, { level: "warn" }),
    printQRInTerminal: false,
    syncFullHistory: false,
    markOnlineOnConnect: false,
    generateHighQualityLinkPreview: false,
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log(
        "\nEscaneie o QR abaixo em WhatsApp > Dispositivos conectados:\n",
      );
      qrcode.generate(qr, { small: true });
    }

    if (connection === "open") {
      conectando = false;
      log.info({ jid: sock?.user?.id }, "WhatsApp conectado");
    }

    if (connection === "close") {
      conectando = false;
      const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
      if (statusCode === DisconnectReason.loggedOut) {
        log.error(
          "Sessão do WhatsApp encerrada (logout). Apague a pasta %s e pareie de novo.",
          env.WA_AUTH_DIR,
        );
        process.exit(1);
      }
      log.warn({ statusCode }, "conexão caiu; reconectando em 3 s");
      setTimeout(() => void iniciarWhatsApp(cliente), 3_000);
    }
  });

  sock.ev.on("messages.upsert", ({ messages, type }) => {
    if (type !== "notify") return;

    for (const msg of messages) {
      const jid = msg.key.remoteJid;
      if (!jid || ehChatIgnorado(jid)) continue;
      if (!msg.message) continue;

      const texto = textoDe(msg).trim();
      if (!texto) continue;

      const selfChat =
        env.ALLOW_SELF_CHAT && ehPropriaConta(jid, msg.key.remoteJidAlt);

      // Mensagens da propria conta so passam no modo self-chat.
      if (msg.key.fromMe && !selfChat) {
        log.debug(
          {
            jid,
            alt: msg.key.remoteJidAlt,
            selfChatHabilitado: env.ALLOW_SELF_CHAT,
          },
          "fromMe ignorado (fora do self-chat)",
        );
        continue;
      }

      // No self-chat, ignora o eco das respostas que a propria ponte enviou.
      if (msg.key.fromMe && ehEcoDoBot(msg.key.id, texto)) {
        log.debug({ id: msg.key.id }, "eco da propria ponte ignorado");
        continue;
      }

      // Alguns aparelhos usam @lid; remoteJidAlt costuma trazer o JID por telefone.
      // No self-chat, a resposta volta para o mesmo chat que originou a mensagem.
      const alt = msg.key.remoteJidAlt;
      const from = selfChat ? jid : alt?.endsWith("@s.whatsapp.net") ? alt : jid;

      // O proprio chat do dono e sempre autorizado no modo de numero unico.
      if (!selfChat && !isAllowed(from)) {
        log.warn(
          { jid, alt, phone: normalizePhone(from) },
          "mensagem de número não autorizado (ajuste ALLOWED_PHONES)",
        );
        continue;
      }

      if (msg.key.id && jaVisto(msg.key.id)) continue;

      const timestamp = Number(
        msg.messageTimestamp ?? Math.floor(Date.now() / 1000),
      );

      void publishJson(cliente, T.botEntrada, {
        id: msg.key.id ?? `${from}-${timestamp}`,
        from,
        phone: normalizePhone(from),
        text: texto,
        timestamp,
        self: selfChat || undefined,
      }).catch((err) =>
        log.error(
          { err: (err as Error).message },
          "falha ao publicar bot/entrada",
        ),
      );

      log.info({ from, chars: texto.length, selfChat }, "mensagem recebida");
    }
  });
}

export function encerrarWhatsApp(): void {
  try {
    sock?.end(undefined);
  } catch {
    // ignora
  }
}
