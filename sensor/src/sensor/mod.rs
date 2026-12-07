//! Abstração de leitura do sensor + máquina de estados da simulação.

pub mod dht;

/// Modos de operação do nó (Requisito 5.1: sensor publicando com pelo
/// menos um cenário de simulação — dispensa secador de cabelo no DHT).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Modo {
    /// Leitura física do DHT11.
    Real,
    /// Rampa de temperatura 28→34°C (dispara a automação de 30°C no HA).
    OndaCalor,
    /// Temperatura estável, umidade despenca até <35%.
    QuedaUmidade,
    /// Sensor "morto": `sensor_ok: false` e valores nulos.
    FalhaSensor,
}

impl Modo {
    /// Aceita os nomes do contrato (case-insensitive).
    pub fn from_str(s: &str) -> Option<Modo> {
        [
            (Self::Real, "real"),
            (Self::OndaCalor, "onda_calor"),
            (Self::QuedaUmidade, "queda_umidade"),
            (Self::FalhaSensor, "falha_sensor"),
        ]
        .into_iter()
        .find(|(_, nome)| s.eq_ignore_ascii_case(nome))
        .map(|(modo, _)| modo)
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Modo::Real => "real",
            Modo::OndaCalor => "onda_calor",
            Modo::QuedaUmidade => "queda_umidade",
            Modo::FalhaSensor => "falha_sensor",
        }
    }
}

/// Transforma (ou substitui) a leitura física conforme o modo ativo.
pub struct Simulador {
    modo: Modo,
    temperatura: f32,
    umidade: f32,
}

impl Simulador {
    pub fn new() -> Self {
        Self {
            modo: Modo::Real,
            temperatura: 28.0,
            umidade: 55.0,
        }
    }

    pub fn modo(&self) -> Modo {
        self.modo
    }

    /// Muda o modo, resetando o cenário correspondente. `true` se mudou.
    pub fn set_modo(&mut self, modo: Modo) -> bool {
        if modo == self.modo {
            return false;
        }
        self.modo = modo;
        match modo {
            Modo::OndaCalor => self.temperatura = 28.0,
            Modo::QuedaUmidade => self.umidade = 55.0,
            _ => {}
        }
        true
    }

    /// Aplica o modo à leitura física do ciclo atual.
    pub fn processar(
        &mut self,
        fisica: Result<(f32, f32), dht::Erro>,
    ) -> Result<(f32, f32), dht::Erro> {
        match self.modo {
            Modo::Real => fisica,
            Modo::OndaCalor => {
                // +0,5°C por ciclo até o teto de 34°C.
                self.temperatura = (self.temperatura + 0.5).min(34.0);
                Ok((self.temperatura, 45.0))
            }
            Modo::QuedaUmidade => {
                // -2% por ciclo até o piso de 32%.
                self.umidade = (self.umidade - 2.0).max(32.0);
                Ok((25.0, self.umidade))
            }
            // Falha proposital: o loop de telemetria publica sensor_ok=false
            // sem contaminar o contador de erros do sensor físico.
            Modo::FalhaSensor => Err(dht::Erro::Simulado),
        }
    }
}
