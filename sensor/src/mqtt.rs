//! Contrato MQTT: structs tipadas (serde) e configuração do cliente.

use crate::config::{self, MQTT_PASSWORD, MQTT_USERNAME};
use crate::sensor::dht::Dht11;
use crate::sensor::{Modo, Simulador};
use crate::sistema::{ERROS_DHT, InfoSistema};
use esp_idf_svc::mqtt::client::{EspMqttClient, LwtConfiguration, MqttClientConfiguration, QoS};
use esp_idf_svc::sys::EspError;
use log::{info, warn};
use serde::Serialize;
use serde_json::json;
use std::sync::atomic::Ordering;
use std::time::Duration;

/// Payload de telemetria publicado a cada 5s em `iot/esp32/telemetria`.
#[derive(Serialize)]
pub struct Telemetria {
    pub temperatura: Option<f32>,
    pub umidade: Option<f32>,
    pub modo: &'static str,
    pub sensor_ok: bool,
}

/// Configuração do cliente: id fixo + Last Will Testament.
///
/// O LWT faz o broker publicar `"offline"` (retained) em `iot/esp32/status`
/// se o ESP32 cair sem desconectar (queda de energia, reset, travamento).
pub fn configuracao() -> MqttClientConfiguration<'static> {
    MqttClientConfiguration {
        client_id: Some(config::MQTT_CLIENT_ID),
        keep_alive_interval: Some(Duration::from_secs(30)),
        lwt: Some(LwtConfiguration {
            topic: config::TOPIC_STATUS,
            payload: b"offline",
            qos: QoS::AtLeastOnce,
            retain: true,
        }),
        username: Some(MQTT_USERNAME),
        password: Some(MQTT_PASSWORD),
        ..Default::default()
    }
}

/// Lê o sensor, aplica o modo de simulação e publica a telemetria.
/// Falhas do DHT (modo real) viram `sensor_ok: false` + `warn!`, nunca
/// pânico; falhas de publish sobem pro chamador.
pub fn publicar_telemetria(
    client: &mut EspMqttClient<'static>,
    dht: &mut Dht11,
    sim: &mut Simulador,
) -> Result<(), EspError> {
    let modo = sim.modo();
    let leitura = sim.processar(dht.ler());

    let telemetria = match (&leitura, modo) {
        (Ok((temperatura, umidade)), _) => {
            info!(
                "[DHT] {:.1} C, {:.1}% UR ({})",
                temperatura,
                umidade,
                modo.as_str()
            );
            Telemetria {
                temperatura: Some(*temperatura),
                umidade: Some(*umidade),
                modo: modo.as_str(),
                sensor_ok: true,
            }
        }
        // Falha sintética do modo `falha_sensor`: proposital, sem warn e
        // sem contaminar o contador de erros do sensor físico.
        (Err(_), Modo::FalhaSensor) => Telemetria {
            temperatura: None,
            umidade: None,
            modo: modo.as_str(),
            sensor_ok: false,
        },
        (Err(e), _) => {
            warn!("[DHT] leitura falhou: {:?}", e);
            ERROS_DHT.fetch_add(1, Ordering::Relaxed);
            Telemetria {
                temperatura: None,
                umidade: None,
                modo: modo.as_str(),
                sensor_ok: false,
            }
        }
    };

    // Serialização de um struct fixo e minúsculo: não falha na prática.
    let payload = serde_json::to_string(&telemetria).unwrap_or_default();
    client
        .publish(
            config::TOPIC_TELEMETRIA,
            QoS::AtMostOnce,
            false,
            payload.as_bytes(),
        )
        .map(|_| ())
}

/// Publica o snapshot de saúde do ESP32 em `iot/esp32/sistema`.
pub fn publicar_sistema(
    client: &mut EspMqttClient<'static>,
    info: &InfoSistema,
) -> Result<(), EspError> {
    let payload = serde_json::to_string(info).unwrap_or_default();
    client
        .publish(
            config::TOPIC_SISTEMA,
            QoS::AtMostOnce,
            false,
            payload.as_bytes(),
        )
        .map(|_| ())
}

/// Estado da bomba (retained) no tópico agregado de atuadores.
pub fn publicar_estado_bomba(
    client: &mut EspMqttClient<'static>,
    ligada: bool,
) -> Result<(), EspError> {
    let payload = json!({ "bomba": if ligada { "ON" } else { "OFF" } }).to_string();
    client
        .publish(
            config::TOPIC_ATUADORES_ESTADO,
            QoS::AtLeastOnce,
            true,
            payload.as_bytes(),
        )
        .map(|_| ())
}

/// MQTT Discovery do Home Assistant: 2 sensors, 1 switch (bomba) e 1
/// select (modo de simulação). Retained e republicado a cada conexão —
/// cobre inclusive restart do broker.
pub fn publicar_discovery(client: &mut EspMqttClient<'static>) -> Result<(), EspError> {
    let device = json!({
        "identifiers": ["esp32_sala"],
        "name": "ESP32 Sala",
        "manufacturer": "TC-IoT",
    });

    let entidades = [
        (
            "homeassistant/sensor/esp32_sala/temperatura/config",
            json!({
                "name": "Temperatura Sala",
                "unique_id": "esp32_sala_temperatura",
                "state_topic": config::TOPIC_TELEMETRIA,
                "value_template": "{{ value_json.temperatura }}",
                "unit_of_measurement": "°C",
                "device_class": "temperature",
                "availability_topic": config::TOPIC_STATUS,
                "device": device.clone(),
            }),
        ),
        (
            "homeassistant/sensor/esp32_sala/umidade/config",
            json!({
                "name": "Umidade Sala",
                "unique_id": "esp32_sala_umidade",
                "state_topic": config::TOPIC_TELEMETRIA,
                "value_template": "{{ value_json.umidade }}",
                "unit_of_measurement": "%",
                "device_class": "humidity",
                "availability_topic": config::TOPIC_STATUS,
                "device": device.clone(),
            }),
        ),
        (
            "homeassistant/switch/esp32_sala/bomba/config",
            json!({
                "name": "Bomba",
                "unique_id": "esp32_sala_bomba",
                "state_topic": config::TOPIC_ATUADORES_ESTADO,
                "value_template": "{{ value_json.bomba }}",
                "command_topic": config::TOPIC_BOMBA_SET,
                "payload_on": "ON",
                "payload_off": "OFF",
                "state_on": "ON",
                "state_off": "OFF",
                "availability_topic": config::TOPIC_STATUS,
                "device": device.clone(),
            }),
        ),
        (
            "homeassistant/select/esp32_sala/modo/config",
            json!({
                "name": "Modo de Simulação",
                "unique_id": "esp32_sala_modo",
                "state_topic": config::TOPIC_SIM_ESTADO,
                "command_topic": config::TOPIC_SIM_MODO,
                "options": ["real", "onda_calor", "queda_umidade", "falha_sensor"],
                "availability_topic": config::TOPIC_STATUS,
                "device": device.clone(),
            }),
        ),
        // Saúde do nó (iot/esp32/sistema).
        (
            "homeassistant/sensor/esp32_sala/heap/config",
            json!({
                "name": "Heap em Uso",
                "unique_id": "esp32_sala_heap",
                "state_topic": config::TOPIC_SISTEMA,
                "value_template": "{{ value_json.heap_uso_pct }}",
                "unit_of_measurement": "%",
                "device_class": "percentage",
                "availability_topic": config::TOPIC_STATUS,
                "device": device.clone(),
            }),
        ),
        (
            "homeassistant/sensor/esp32_sala/rssi/config",
            json!({
                "name": "Sinal Wi-Fi",
                "unique_id": "esp32_sala_rssi",
                "state_topic": config::TOPIC_SISTEMA,
                "value_template": "{{ value_json.rssi }}",
                "unit_of_measurement": "dBm",
                "device_class": "signal_strength",
                "availability_topic": config::TOPIC_STATUS,
                "device": device.clone(),
            }),
        ),
        (
            "homeassistant/sensor/esp32_sala/sinal/config",
            json!({
                "name": "Qualidade do Sinal",
                "unique_id": "esp32_sala_sinal",
                "state_topic": config::TOPIC_SISTEMA,
                "value_template": "{{ value_json.sinal }}",
                "availability_topic": config::TOPIC_STATUS,
                "device": device.clone(),
            }),
        ),
        (
            "homeassistant/sensor/esp32_sala/erros_dht/config",
            json!({
                "name": "Erros de Leitura DHT",
                "unique_id": "esp32_sala_erros_dht",
                "state_topic": config::TOPIC_SISTEMA,
                "value_template": "{{ value_json.erros_dht }}",
                "availability_topic": config::TOPIC_STATUS,
                "device": device.clone(),
            }),
        ),
        (
            "homeassistant/sensor/esp32_sala/uptime/config",
            json!({
                "name": "Uptime",
                "unique_id": "esp32_sala_uptime",
                "state_topic": config::TOPIC_SISTEMA,
                "value_template": "{{ value_json.uptime_s }}",
                "unit_of_measurement": "s",
                "device_class": "duration",
                "availability_topic": config::TOPIC_STATUS,
                "device": device,
            }),
        ),
    ];

    for (topico, corpo) in entidades {
        client
            .publish(topico, QoS::AtLeastOnce, true, corpo.to_string().as_bytes())
            .map(|_| ())?;
    }
    Ok(())
}
