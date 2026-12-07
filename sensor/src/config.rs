//! Configuração central: credenciais, tópicos e temporização.
//!
//! Pinout: DHT11 no GPIO4 (atuadores entram na F4: ventilador=GPIO2,
//! lâmpada=GPIO18, bomba=GPIO19).

use std::time::Duration;

// Credenciais injetadas em tempo de compilação pelo build.rs a partir do
// .env — nunca hardcoded no código.
pub const WIFI_SSID: &str = env!("WIFI_SSID");
pub const WIFI_PASS: &str = env!("WIFI_PASS");
pub const MQTT_URL: &str = env!("MQTT_URL");
pub const MQTT_USERNAME: &str = env!("MQTT_USERNAME");
pub const MQTT_PASSWORD: &str = env!("MQTT_PASSWORD");

/// Tópicos do contrato (prefixo `iot/esp32/`).
pub const TOPIC_STATUS: &str = "iot/esp32/status";
pub const TOPIC_TELEMETRIA: &str = "iot/esp32/telemetria";
pub const TOPIC_SISTEMA: &str = "iot/esp32/sistema";
pub const TOPIC_BOMBA_SET: &str = "iot/esp32/atuadores/bomba/set";
/// Tópico agregado de estado (retain): mais atuadores entram no mesmo JSON.
pub const TOPIC_ATUADORES_ESTADO: &str = "iot/esp32/atuadores/estado";
pub const TOPIC_SIM_MODO: &str = "iot/esp32/simulacao/modo";
pub const TOPIC_SIM_ESTADO: &str = "iot/esp32/simulacao/estado";

pub const MQTT_CLIENT_ID: &str = "esp32-sala";

/// Cadência da telemetria (respeita o mínimo de 2s entre leituras do DHT11).
pub const INTERVALO_TELEMETRIA: Duration = Duration::from_secs(5);

/// Bomba d'água (GPIO19). Módulos de relé comuns energizam em nível LOW —
/// se for o teu caso, troque para `true`.
pub const BOMBA_ATIVO_EM_NIVEL_BAIXO: bool = false;

/// Watchdog: tempo máximo da bomba ligada sem comando de desligar.
/// Excedido, o ESP32 desliga sozinho e publica o novo estado.
pub const MAX_BOMBA_SEGUNDOS: Duration = Duration::from_secs(600);

/// Pacing da bomba de eventos.
pub const TICK_MS: u64 = 200;
