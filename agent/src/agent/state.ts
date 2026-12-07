import type { Telemetria } from "../shared/contracts.js";

/** Cache em memoria do que chega do ESP32 (o SQLite guarda o historico). */
export type AgentState = {
  online: boolean;
  telemetry: Telemetria | null;
  bomba: "ON" | "OFF" | null;
  modo: string;
  lastTelemetryAt: number | null;
};

export const state: AgentState = {
  online: false,
  telemetry: null,
  bomba: null,
  modo: "real",
  lastTelemetryAt: null,
};
