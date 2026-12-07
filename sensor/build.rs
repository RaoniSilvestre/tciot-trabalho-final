//! Injeta credenciais do `.env` via `env!()` em tempo de compilação e
//! integra o build com o esp-idf-sys (padrão dos projetos esp-idf-template).

use std::env;

fn main() {
    // `.env` é opcional se as variáveis já estiverem no ambiente.
    let _ = dotenvy::dotenv();

    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=.env");

    for var in [
        "WIFI_SSID",
        "WIFI_PASS",
        "MQTT_URL",
        "MQTT_USERNAME",
        "MQTT_PASSWORD",
    ] {
        let valor = env::var(var).unwrap_or_else(|_| {
            panic!("Variável {var} ausente: copie .env.example para .env e preencha.")
        });
        // Torna a variável visível para `env!()` no código.
        println!("cargo:rustc-env={var}={valor}");
    }

    // Hook do esp-idf-sys (baixa/compila o ESP-IDF v5.5 na primeira vez).
    embuild::espidf::sysenv::output();
}
