//! Driver DHT11 por bit-banging (protocolo 1-Wire proprietário, 40 bits).
//!
//! Funcionamento: o ESP32 puxa a linha para baixo por >= 18ms (start),
//! solta o barramento (open-drain + pull-up) e o sensor responde com
//! 80µs baixo, 80µs alto e 40 bits. Cada bit é codificado pela DURAÇÃO
//! da fase alta: ~26µs = 0, ~70µs = 1. O timing é medido com
//! `std::time::Instant` (resolução em µs), sem calibração manual.
//!
//! Falhas esporádicas de checksum são NORMAIS em ambientes com Wi-Fi
//! ativo: trate com `log::warn!` e tente de novo no ciclo seguinte —
//! este driver nunca entra em pânico.

use esp_idf_hal::delay::Ets;
use esp_idf_hal::gpio::{InputOutput, PinDriver, Pull};
use esp_idf_hal::interrupt;
use esp_idf_svc::sys;
use esp_idf_svc::sys::EspError;
use log::warn;

/// Limite para aguardar cada borda do protocolo (µs).
const TIMEOUT_US: i64 = 100;
/// Fase alta acima disso (µs) é lida como bit 1.
const LIMIAR_BIT_1_US: i64 = 45;

/// Sensor DHT11 no pino de dados (constrói com `Dht11::new(pino)`).
pub struct Dht11 {
    pino: PinDriver<'static, InputOutput>,
}

#[derive(Debug)]
pub enum Erro {
    Gpio,
    /// Carrega a fase do protocolo onde travou — logada fora da seção
    /// crítica via `{:?}`, diferencia sensor mudo de frame corrompido.
    Timeout(&'static str),
    Checksum,
    ValoresInvalidos,
    /// Nunca vem do hardware: usado pelo modo `falha_sensor` da simulação.
    Simulado,
}

impl Dht11 {
    /// Cria o driver: pino em open-drain com pull-up, linha solta (idle alto).
    pub fn new(
        pino: impl esp_idf_hal::gpio::InputPin + esp_idf_hal::gpio::OutputPin + 'static,
    ) -> Result<Self, EspError> {
        let mut pino = PinDriver::input_output_od(pino, Pull::Up)?;
        pino.set_high()?; // solta a linha
        Ok(Self { pino })
    }

    /// Leitura completa de temperatura/umidade. Bloqueia por ~25ms.
    pub fn ler(&mut self) -> Result<(f32, f32), Erro> {
        // Diagnóstico: em idle a linha deve estar ALTA (pull-up). BAIXA aqui
        // indica fio solto, curto ou sensor segurando o barramento.
        if !self.pino.is_high() {
            warn!("[DHT] linha BAIXA antes do start — checar fio/pull-up/sensor");
        }

        // 1) Start: linha em nível baixo por ~20ms (mínimo 18ms do DHT11).
        self.pino.set_low().map_err(|e| {
            warn!("[DHT] erro de GPIO: {:?}", e);
            Erro::Gpio
        })?;
        Ets::delay_us(20_000);

        // 2) Solta a linha. Daqui em diante o timing é crítico (~4ms): a
        // task do Wi-Fi tem prioridade maior que a nossa NA MESMA CPU, e um
        // preemption de >100µs no meio do frame corrompe a leitura (era o
        // padrão de timeouts aleatórios que o log mostrava). Com interrupções
        // desligadas o frame fica determinístico. Nada de log/alocação aqui
        // dentro — os erros saem pelo `Erro::Timeout(fase)`.
        self.pino.set_high().map_err(|e| {
            warn!("[DHT] erro de GPIO: {:?}", e);
            Erro::Gpio
        })?;

        let resultado = interrupt::free(|| -> Result<[u8; 5], Erro> {
            // ack do sensor: baixo 80µs, alto 80µs
            esperar_nivel(&self.pino, false, "ack: sensor não assumiu a linha")?;
            esperar_nivel(&self.pino, true, "ack: fim do pulso baixo do sensor")?;
            esperar_nivel(&self.pino, false, "ack: fim do pulso alto do sensor")?;

            // 40 bits: fase baixa ~50µs (fixa) + fase alta (codifica o bit)
            let mut bytes = [0u8; 5];
            for bit in 0..40 {
                esperar_nivel(&self.pino, true, "bit: subida")?;
                let duracao_alto = medir_fase_alta(&self.pino, "bit: pulso alto")?;
                bytes[bit / 8] <<= 1;
                if duracao_alto > LIMIAR_BIT_1_US {
                    bytes[bit / 8] |= 1;
                }
                esperar_nivel(&self.pino, false, "bit: descida")?;
            }

            Ok(bytes)
        });

        // Fase do timeout logada AQUI — fora da seção crítica.
        if let Err(Erro::Timeout(fase)) = &resultado {
            warn!("[DHT] timeout na fase: {}", fase);
        }

        decodificar(resultado?)
    }
}

/// Valida checksum e converte os 5 bytes (DHT11: apenas parte inteira).
fn decodificar(b: [u8; 5]) -> Result<(f32, f32), Erro> {
    let soma = b[0]
        .wrapping_add(b[1])
        .wrapping_add(b[2])
        .wrapping_add(b[3]);
    if soma != b[4] {
        warn!(
            "[DHT] checksum: {:02x?} != {:02x}",
            [b[0], b[1], b[2], b[3]],
            b[4]
        );
        return Err(Erro::Checksum);
    }

    let umidade = b[0] as f32;
    let temperatura = b[2] as f32;

    // Faixa física do DHT11: 0–50°C e 20–90% UR. Fora disso = leitura corrompida.
    if !(0.0..=50.0).contains(&temperatura) || !(20.0..=90.0).contains(&umidade) {
        return Err(Erro::ValoresInvalidos);
    }

    Ok((temperatura, umidade))
}

/// Espera o pino atingir `nivel` (true = alto), com timeout de protocolo.
/// `fase` viaja dentro do `Erro::Timeout` — logada FORA da seção crítica.
fn esperar_nivel(
    pino: &PinDriver<'_, InputOutput>,
    nivel: bool,
    fase: &'static str,
) -> Result<(), Erro> {
    let inicio = agora_us();
    while pino.is_high() != nivel {
        if agora_us() - inicio > TIMEOUT_US {
            return Err(Erro::Timeout(fase));
        }
    }
    Ok(())
}

/// Mede a duração (µs) da fase alta atual até a linha cair para baixo.
fn medir_fase_alta(pino: &PinDriver<'_, InputOutput>, fase: &'static str) -> Result<i64, Erro> {
    let inicio = agora_us();
    while pino.is_high() {
        if agora_us() - inicio > TIMEOUT_US {
            return Err(Erro::Timeout(fase));
        }
    }
    Ok(agora_us() - inicio)
}

/// Microssegundos desde o boot. `esp_timer_get_time` é segura em ISR e em
/// seção crítica (sem locks) — não dá pra garantir o mesmo do `Instant`.
fn agora_us() -> i64 {
    unsafe { sys::esp_timer_get_time() }
}
