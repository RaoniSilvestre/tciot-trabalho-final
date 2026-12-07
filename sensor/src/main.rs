//! Nó IoT: ESP32 + DHT11 + MQTT (esp-idf-svc sobre std/FreeRTOS).
//!
//! Arquitetura: `main` monta as peças e vira a bomba de eventos (tick de
//! 200ms). O callback do MQTT e a thread de monitoração só empurram coisas
//! por canais — nenhum GPIO ou publish acontece fora deste loop.

mod atuadores;
mod config;
mod mqtt;
mod sensor;
mod sistema;

use crate::atuadores::{Acao, Bomba};
use crate::config::TICK_MS;
use crate::sensor::dht::Dht11;
use crate::sensor::{Modo, Simulador};
use esp_idf_hal::modem::Modem;
use esp_idf_svc::eventloop::{EspEventLoop, EspSystemEventLoop, System};
use esp_idf_svc::mqtt::client::{EspMqttClient, EventPayload, QoS};
use esp_idf_svc::nvs::{EspDefaultNvsPartition, EspNvsPartition, NvsDefault};
use esp_idf_svc::wifi::{AuthMethod, BlockingWifi, ClientConfiguration, Configuration, EspWifi};
use log::{info, warn};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    esp_idf_svc::sys::link_patches();
    esp_idf_svc::log::EspLogger::initialize_default();

    let peripherals = esp_idf_hal::peripherals::Peripherals::take()?;
    let sys_loop = EspSystemEventLoop::take()?;
    let nvs = EspDefaultNvsPartition::take()?;

    // Failsafe primeiro: a bomba nasce desligada antes de qualquer rede.
    let mut bomba = Bomba::new(peripherals.pins.gpio19, config::BOMBA_ATIVO_EM_NIVEL_BAIXO)?;
    // O handle do Wi-Fi fica vivo até o fim — o Drop dele desliga o rádio.
    let _wifi = conectar_wifi(peripherals.modem, sys_loop, nvs)?;

    let mut dht = Dht11::new(peripherals.pins.gpio4)?;
    let mut sim = Simulador::new();

    let (mut client, conectado, rx_comandos) = conectar_mqtt()?;
    let rx_sistema = iniciar_monitoracao()?;

    let mut sessao_aberta = false;
    // Força a primeira telemetria no primeiro tick conectado.
    let mut ultima_telemetria = Instant::now() - config::INTERVALO_TELEMETRIA;

    loop {
        let online = conectado.load(Ordering::Relaxed);

        iniciar_sessao(&mut client, &bomba, &sim, online, &mut sessao_aberta);
        processar_telemetria(
            &mut client,
            &mut dht,
            &mut sim,
            online,
            &mut ultima_telemetria,
        );
        publicar_monitoracao_pendente(&mut client, &rx_sistema, online);
        aplicar_comandos(&mut client, &mut bomba, &mut sim, &rx_comandos);
        vigiar_bomba(&mut client, &mut bomba);

        std::thread::sleep(Duration::from_millis(TICK_MS));
    }
}

/// Comando vindo do broker, aplicado no loop de eventos (via canal).
enum Comando {
    Bomba(Acao),
    Modo(Modo),
}

/// Parse do payload recebido (roda na thread do MQTT): só traduz e manda
/// pelo canal — o GPIO só é mexido no loop de eventos.
fn tratar_mensagem(topico: &str, data: &[u8], tx: &mpsc::Sender<Comando>) {
    let Some(texto) = core::str::from_utf8(data).ok().map(str::trim) else {
        warn!("[MQTT] payload não é UTF-8 em {}", topico);
        return;
    };

    if topico == config::TOPIC_BOMBA_SET {
        if texto.eq_ignore_ascii_case("on") {
            let _ = tx.send(Comando::Bomba(Acao::Ligar));
        } else if texto.eq_ignore_ascii_case("off") {
            let _ = tx.send(Comando::Bomba(Acao::Desligar));
        } else {
            warn!("[MQTT] payload de bomba inválido: {:?}", texto);
        }
    } else if topico == config::TOPIC_SIM_MODO {
        match Modo::from_str(texto) {
            Some(modo) => {
                let _ = tx.send(Comando::Modo(modo));
            }
            None => warn!("[MQTT] modo desconhecido: {:?}", texto),
        }
    }
}

// ---------------------------- montagem -------------------------------

/// Sobe o Wi-Fi STA e bloqueia até obter IP (a reconexão em runtime é do
/// próprio ESP-IDF). O handle devolvido precisa ficar vivo até o fim do
/// programa: o `Drop` dele desliga o rádio.
fn conectar_wifi(
    modem: Modem<'static>,
    sys_loop: EspEventLoop<System>,
    nvs: EspNvsPartition<NvsDefault>,
) -> Result<BlockingWifi<EspWifi<'static>>, Box<dyn std::error::Error>> {
    let mut wifi = BlockingWifi::wrap(EspWifi::new(modem, sys_loop.clone(), Some(nvs))?, sys_loop)?;
    wifi.set_configuration(&Configuration::Client(ClientConfiguration {
        ssid: config::WIFI_SSID
            .try_into()
            .map_err(|_| "SSID maior que 32 bytes")?,
        auth_method: AuthMethod::WPAWPA2Personal,
        password: config::WIFI_PASS
            .try_into()
            .map_err(|_| "senha maior que 64 bytes")?,
        ..Default::default()
    }))?;
    wifi.start()?;
    wifi.connect()?;
    wifi.wait_netif_up()?;
    info!(
        "[WIFI] conectado, IP: {}",
        wifi.wifi().sta_netif().get_ip_info()?.ip
    );
    Ok(wifi)
}

/// Cliente MQTT + flag de conexão (setado pelo callback) + canal de comandos.
type SessaoMqtt = (EspMqttClient<'static>, Arc<AtomicBool>, Receiver<Comando>);

/// Cria o cliente MQTT (com LWT). O callback roda na thread do cliente e
/// só seta o flag de conexão e traduz comandos pro canal — nada de GPIO
/// ou publish fora do loop de eventos.
fn conectar_mqtt() -> Result<SessaoMqtt, Box<dyn std::error::Error>> {
    let (tx_comandos, rx_comandos) = mpsc::channel::<Comando>();
    let conectado = Arc::new(AtomicBool::new(false));
    let flag = conectado.clone();

    let client =
        EspMqttClient::new_cb(
            config::MQTT_URL,
            &mqtt::configuracao(),
            move |evento| match evento.payload() {
                EventPayload::Connected(_) => flag.store(true, Ordering::Relaxed),
                EventPayload::Disconnected => flag.store(false, Ordering::Relaxed),
                EventPayload::Received {
                    topic: Some(topico),
                    data,
                    ..
                } => {
                    tratar_mensagem(topico, data, &tx_comandos);
                }
                _ => {}
            },
        )?;

    Ok((client, conectado, rx_comandos))
}

/// Sobe a thread de monitoração (saúde do ESP32 a cada 15s) e devolve o
/// canal por onde chegam os snapshots.
fn iniciar_monitoracao() -> Result<Receiver<sistema::InfoSistema>, std::io::Error> {
    let (tx, rx) = mpsc::channel::<sistema::InfoSistema>();
    sistema::iniciar(tx)?;
    Ok(rx)
}

// ------------------------- bomba de eventos --------------------------

/// Borda de conexão: na subida, (re)inscreve os comandos e repõe no broker
/// o status, o estado atual e o Discovery — tudo retained, cobre inclusive
/// restart do broker. Na descida, só registra no log.
///
/// O subscribe SÓ pode rodar depois do `CONNECTED` — chamá-lo na criação
/// do cliente falha com "Client has not connected" (race que derrubava o
/// boot). Com clean session o broker esquece as inscrições a cada
/// reconexão, então reinscrever por sessão é o correto.
fn iniciar_sessao(
    client: &mut EspMqttClient<'static>,
    bomba: &Bomba,
    sim: &Simulador,
    online: bool,
    sessao_aberta: &mut bool,
) {
    if online && !*sessao_aberta {
        if let Err(e) = client.subscribe(config::TOPIC_BOMBA_SET, QoS::AtLeastOnce) {
            warn!("[MQTT] subscribe bomba: {:?}", e);
        }
        if let Err(e) = client.subscribe(config::TOPIC_SIM_MODO, QoS::AtLeastOnce) {
            warn!("[MQTT] subscribe modo: {:?}", e);
        }
        match client.publish(config::TOPIC_STATUS, QoS::AtLeastOnce, true, b"online") {
            Ok(_) => info!("[MQTT] conectado ao broker"),
            Err(e) => warn!("[MQTT] falha ao publicar status: {:?}", e),
        }
        if let Err(e) = mqtt::publicar_estado_bomba(client, bomba.ligada()) {
            warn!("[MQTT] estado da bomba: {:?}", e);
        }
        if let Err(e) = client.publish(
            config::TOPIC_SIM_ESTADO,
            QoS::AtLeastOnce,
            true,
            sim.modo().as_str().as_bytes(),
        ) {
            warn!("[MQTT] estado do modo: {:?}", e);
        }
        if let Err(e) = mqtt::publicar_discovery(client) {
            warn!("[MQTT] discovery: {:?}", e);
        }
    } else if !online && *sessao_aberta {
        warn!("[MQTT] conexão perdida — reconexão automática em andamento");
    }
    *sessao_aberta = online;
}

/// Telemetria no intervalo configurado, apenas com o broker alcançável.
fn processar_telemetria(
    client: &mut EspMqttClient<'static>,
    dht: &mut Dht11,
    sim: &mut Simulador,
    online: bool,
    ultima: &mut Instant,
) {
    if online && ultima.elapsed() >= config::INTERVALO_TELEMETRIA {
        *ultima = Instant::now();
        if let Err(e) = mqtt::publicar_telemetria(client, dht, sim) {
            warn!("[MQTT] telemetria falhou: {:?}", e);
        }
    }
}

/// Publica os snapshots de saúde que chegaram da thread de monitoração.
fn publicar_monitoracao_pendente(
    client: &mut EspMqttClient<'static>,
    rx: &Receiver<sistema::InfoSistema>,
    online: bool,
) {
    while let Ok(info) = rx.try_recv() {
        if online && let Err(e) = mqtt::publicar_sistema(client, &info) {
            warn!("[MQTT] sistema falhou: {:?}", e);
        }
    }
}

/// Aplica os comandos que chegaram do callback (bomba e modo de simulação)
/// e publica o novo estado.
fn aplicar_comandos(
    client: &mut EspMqttClient<'static>,
    bomba: &mut Bomba,
    sim: &mut Simulador,
    rx: &Receiver<Comando>,
) {
    while let Ok(comando) = rx.try_recv() {
        match comando {
            Comando::Bomba(acao) => match bomba.aplicar(acao) {
                Ok(_) => {
                    info!(
                        "[BOMBA] {}",
                        if bomba.ligada() {
                            "ligada"
                        } else {
                            "desligada"
                        }
                    );
                    if let Err(e) = mqtt::publicar_estado_bomba(client, bomba.ligada()) {
                        warn!("[MQTT] estado da bomba: {:?}", e);
                    }
                }
                Err(e) => warn!("[BOMBA] erro de GPIO: {:?}", e),
            },
            Comando::Modo(modo) => {
                if sim.set_modo(modo) {
                    info!("[SIM] modo: {}", modo.as_str());
                    if let Err(e) = client.publish(
                        config::TOPIC_SIM_ESTADO,
                        QoS::AtLeastOnce,
                        true,
                        modo.as_str().as_bytes(),
                    ) {
                        warn!("[MQTT] estado do modo: {:?}", e);
                    }
                }
            }
        }
    }
}

/// Watchdog da bomba: corta sozinha se exceder `MAX_BOMBA_SEGUNDOS` e
/// publica o novo estado.
fn vigiar_bomba(client: &mut EspMqttClient<'static>, bomba: &mut Bomba) {
    match bomba.tick() {
        Ok(true) => {
            if let Err(e) = mqtt::publicar_estado_bomba(client, bomba.ligada()) {
                warn!("[MQTT] estado da bomba: {:?}", e);
            }
        }
        Ok(false) => {}
        Err(e) => warn!("[BOMBA] erro de GPIO no watchdog: {:?}", e),
    }
}
