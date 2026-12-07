//! Monitoração do próprio ESP32: thread que amostra heap, uptime, RSSI e
//! erros do DHT a cada 15s, loga na serial e manda o snapshot por canal
//! `mpsc`. O loop principal (dono do cliente MQTT) publica em
//! `iot/esp32/sistema`.

use esp_idf_svc::sys;
use log::info;
use serde::Serialize;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::Sender;
use std::thread::Builder;
use std::time::Duration;

/// Período de amostragem (ms).
const PERIODO_MS: u64 = 15_000;

/// Falhas de leitura do DHT (timeout/checksum/valores) desde o boot.
/// Incrementado pelo loop de telemetria; lido pela thread de monitoração.
pub static ERROS_DHT: AtomicU32 = AtomicU32::new(0);

/// Snapshot de saúde do ESP32, publicado em `iot/esp32/sistema`.
#[derive(Serialize, Debug)]
pub struct InfoSistema {
    pub uptime_s: u64,
    pub heap_total: u32,
    pub heap_livre: u32,
    pub heap_minimo: u32,
    /// Porcentagem do heap em uso: (total - livre) / total.
    pub heap_uso_pct: u32,
    pub rssi: Option<i8>,
    /// Rótulo legível do sinal: otimo/bom/medio/fraco/sem_conexao.
    pub sinal: &'static str,
    pub erros_dht: u32,
}

/// Sobe a thread de monitoração. Encerra sozinha se o canal fechar.
pub fn iniciar(tx: Sender<InfoSistema>) -> Result<(), std::io::Error> {
    Builder::new()
        .stack_size(8 * 1024)
        .spawn(move || {
            info!(
                "[SYS] monitoração iniciada (período de {}s)",
                PERIODO_MS / 1_000
            );
            loop {
                let info = amostrar();
                info!(
                    "[SYS] up {}s | heap {}% em uso ({}/{} KiB, mín {} KiB) | RSSI {:?} dBm ({}) | erros DHT {}",
                    info.uptime_s,
                    info.heap_uso_pct,
                    (info.heap_total - info.heap_livre) / 1024,
                    info.heap_total / 1024,
                    info.heap_minimo / 1024,
                    info.rssi,
                    info.sinal,
                    info.erros_dht
                );
                if tx.send(info).is_err() {
                    break; // canal fechado: o loop principal encerrou
                }
                std::thread::sleep(Duration::from_millis(PERIODO_MS));
            }
        })?;

    Ok(())
}

/// Amostra as métricas. As funções do ESP-IDF usadas são thread-safe.
fn amostrar() -> InfoSistema {
    // SAFETY: getters thread-safe do ESP-IDF, sem estado mutável compartilhado.
    let uptime_us = unsafe { sys::esp_timer_get_time() };
    let heap_livre = unsafe { sys::esp_get_free_heap_size() };
    let heap_minimo = unsafe { sys::esp_get_minimum_free_heap_size() };
    // Total alocável de 8 bits (DRAM + D/IRAM). É o denominador honesto:
    // o SRAM físico do chip já tem boa parte comida pelos estáticos (blobs
    // do Wi-Fi, .data/.bss) e não serve de referência pra OOM.
    let heap_total = unsafe { sys::heap_caps_get_total_size(sys::MALLOC_CAP_8BIT) } as u32;
    let heap_uso_pct = (heap_total.saturating_sub(heap_livre) * 100)
        .checked_div(heap_total)
        .unwrap_or(0);

    let rssi = rssi_sta();

    InfoSistema {
        uptime_s: (uptime_us.max(0) as u64) / 1_000_000,
        heap_total,
        heap_livre,
        heap_minimo,
        heap_uso_pct,
        sinal: classificar_sinal(rssi),
        rssi,
        erros_dht: ERROS_DHT.load(Ordering::Relaxed),
    }
}

/// RSSI do AP associado; `None` se ainda não estiver conectado.
fn rssi_sta() -> Option<i8> {
    // SAFETY: registro POD zerado é o estado esperado pela API; a função só
    // escreve nele e é chamável de qualquer task do FreeRTOS.
    let mut ap: sys::wifi_ap_record_t = unsafe { core::mem::zeroed() };
    if unsafe { sys::esp_wifi_sta_get_ap_info(&mut ap) } == sys::ESP_OK {
        Some(ap.rssi)
    } else {
        None
    }
}

/// Classifica o RSSI em faixas legíveis. Em dBm, quanto mais perto de
/// zero, mais forte — as faixas são as usuais de Wi-Fi.
fn classificar_sinal(rssi: Option<i8>) -> &'static str {
    match rssi {
        Some(dbm) if dbm >= -50 => "otimo",
        Some(dbm) if dbm >= -65 => "bom",
        Some(dbm) if dbm >= -75 => "medio",
        Some(_) => "fraco",
        None => "sem_conexao",
    }
}
