//! Controle seguro da bomba d'água (GPIO19).
//!
//! Regras de segurança: o pino nasce DESLIGADO no boot (antes do Wi-Fi),
//! e um watchdog local desliga a bomba sozinha se ela permanecer ligada
//! além de `MAX_BOMBA_SEGUNDOS` — independente de comando externo.

use crate::config;
use esp_idf_hal::gpio;
use esp_idf_svc::sys::EspError;
use log::warn;
use std::time::Instant;

/// Ação recebida via MQTT.
#[derive(Debug)]
pub enum Acao {
    Ligar,
    Desligar,
}

/// Bomba d'água com failsafe de boot e watchdog de tempo máximo ligada.
pub struct Bomba {
    pino: gpio::PinDriver<'static, gpio::Output>,
    ativo_baixo: bool,
    ligada: bool,
    ligada_desde: Option<Instant>,
}

impl Bomba {
    /// Cria com a bomba DESLIGADA — chamar no boot, antes do Wi-Fi.
    /// `ativo_baixo`: módulos de relé comuns energizam em nível LOW.
    pub fn new(pino: impl gpio::OutputPin + 'static, ativo_baixo: bool) -> Result<Self, EspError> {
        let mut bomba = Self {
            pino: gpio::PinDriver::output(pino)?,
            ativo_baixo,
            ligada: false,
            ligada_desde: None,
        };
        bomba.aplicar_nivel(false)?; // failsafe: nasce desligada
        Ok(bomba)
    }

    pub fn ligada(&self) -> bool {
        self.ligada
    }

    /// Aplica a ação e (re)inicia o marcador do watchdog.
    pub fn aplicar(&mut self, acao: Acao) -> Result<(), EspError> {
        self.ligada = matches!(acao, Acao::Ligar);
        self.aplicar_nivel(self.ligada)?;
        self.ligada_desde = if self.ligada {
            Some(Instant::now())
        } else {
            None
        };
        Ok(())
    }

    /// Watchdog local: corta a bomba se exceder `MAX_BOMBA_SEGUNDOS`.
    /// Retorna `true` se cortou agora (o chamador publica o estado novo).
    pub fn tick(&mut self) -> Result<bool, EspError> {
        let Some(desde) = self.ligada_desde else {
            return Ok(false);
        };
        if desde.elapsed() >= config::MAX_BOMBA_SEGUNDOS {
            warn!(
                "[BOMBA] watchdog: ligada há {}s — desligando sozinha",
                config::MAX_BOMBA_SEGUNDOS.as_secs()
            );
            self.aplicar(Acao::Desligar)?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// Escreve o nível físico correspondente a `ligada`.
    fn aplicar_nivel(&mut self, ligada: bool) -> Result<(), EspError> {
        // ligada XOR ativo_baixo: com relé ativo-baixo, "ligada" = LOW.
        if ligada != self.ativo_baixo {
            self.pino.set_high()?;
        } else {
            self.pino.set_low()?;
        }
        Ok(())
    }
}
