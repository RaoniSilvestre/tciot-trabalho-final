import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { env } from "../shared/env.js";

mkdirSync(dirname(env.DB_PATH), { recursive: true });

export const db = new Database(env.DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");
db.pragma("busy_timeout = 3000");

db.exec(`
  CREATE TABLE IF NOT EXISTS pending (
    phone TEXT PRIMARY KEY,
    jid TEXT NOT NULL,
    args TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jid TEXT NOT NULL,
    sensor TEXT NOT NULL,
    condicao TEXT NOT NULL,
    valor REAL NOT NULL,
    cooldown_s INTEGER NOT NULL DEFAULT 1800,
    last_fired_at INTEGER,
    armed INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
`);

// Migracao dos alertas antigos (texto -> simbolo).
db.exec(`
  UPDATE alerts SET condicao = '>' WHERE condicao = 'maior_que';
  UPDATE alerts SET condicao = '<' WHERE condicao = 'menor_que';
`);

// ------------------------------------------------------------- confirmacoes

export type Pending = {
  phone: string;
  jid: string;
  args: string;
  expires_at: number;
};

export function setPending(
  phone: string,
  jid: string,
  args: string,
  ttlMs = 60_000,
): void {
  const now = Date.now();
  db.prepare(
    `INSERT INTO pending (phone, jid, args, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(phone) DO UPDATE SET
       jid = excluded.jid, args = excluded.args,
       created_at = excluded.created_at, expires_at = excluded.expires_at`,
  ).run(phone, jid, args, now, now + ttlMs);
}

export function getPending(phone: string): Pending | undefined {
  const p = db.prepare("SELECT * FROM pending WHERE phone = ?").get(phone) as
    Pending | undefined;
  if (!p) return undefined;
  if (p.expires_at <= Date.now()) {
    clearPending(phone);
    return undefined;
  }
  return p;
}

export function clearPending(phone: string): void {
  db.prepare("DELETE FROM pending WHERE phone = ?").run(phone);
}

// ------------------------------------------------------------------- alertas

export type AlertRow = {
  id: number;
  jid: string;
  sensor: "temperatura" | "umidade";
  condicao: ">" | "<";
  valor: number;
  cooldown_s: number;
  last_fired_at: number | null;
  armed: number;
  active: number;
  created_at: number;
};

export function createAlert(a: {
  jid: string;
  sensor: "temperatura" | "umidade";
  condicao: ">" | "<";
  valor: number;
  cooldown_s?: number;
}): number {
  const info = db
    .prepare(
      `INSERT INTO alerts (jid, sensor, condicao, valor, cooldown_s, armed, active, created_at)
       VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
    )
    .run(
      a.jid,
      a.sensor,
      a.condicao,
      a.valor,
      a.cooldown_s ?? 1800,
      Date.now(),
    );
  return Number(info.lastInsertRowid);
}

export function listAlerts(jid: string): AlertRow[] {
  return db
    .prepare("SELECT * FROM alerts WHERE jid = ? AND active = 1 ORDER BY id")
    .all(jid) as AlertRow[];
}

export function activeAlerts(): AlertRow[] {
  return db
    .prepare("SELECT * FROM alerts WHERE active = 1")
    .all() as AlertRow[];
}

export function markAlertFired(id: number): void {
  db.prepare("UPDATE alerts SET last_fired_at = ?, armed = 0 WHERE id = ?").run(
    Date.now(),
    id,
  );
}

export function rearmAlert(id: number): void {
  db.prepare("UPDATE alerts SET armed = 1 WHERE id = ?").run(id);
}
