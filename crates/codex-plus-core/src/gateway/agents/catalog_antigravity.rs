//! Antigravity CLI 与桌面版的 Enterprise Gateway。
//! 配置字段参考 CC Switch（MIT），见 docs/agy-integration-zh.md
//! https://github.com/farion1231/cc-switch/tree/c2825a3cba3fc8521dfd5e45bb50772805345022

use std::path::PathBuf;

use serde_json::json;

use super::catalog_core::output_limit;
use super::{AgentEnv, AgentSpec, AgentWire, FileSet, Os, Wiring};

fn config_path(env: &AgentEnv) -> PathBuf {
    env.home_path(".gemini/config/config.json")
}

fn detect(env: &AgentEnv) -> bool {
    env.has_binary("agy")
        || (env.os == Os::Windows && env.local_app_data().join("agy/bin/agy.exe").is_file())
        || env
            .home_path(".gemini/antigravity-cli/settings.json")
            .is_file()
        || env.home_path(".gemini/antigravity").is_dir()
        || config_path(env).is_file()
}

fn write(env: &AgentEnv, wiring: &Wiring, set: &mut FileSet) -> anyhow::Result<()> {
    let config = set.json(&config_path(env))?;
    let models: Vec<_> = wiring
        .models
        .iter()
        .map(|model| {
            // agy 对未知模型族要求窗口大于零，且不小于输出上限的两倍。
            let window = model.context_window.unwrap_or(128_000).max(2);
            json!({
                "modelId": model.id,
                "displayName": model.display_name,
                "maxTokens": window,
                "maxOutputTokens": output_limit(window),
            })
        })
        .collect();
    config.insert(
        "gateway".into(),
        json!({
            "enabled": true,
            "url": wiring.root,
            "apiKey": wiring.token,
            "wireProtocol": "genai",
        }),
    );
    config.insert(
        "models".into(),
        json!({ "defaultModelId": wiring.default_model, "list": models }),
    );
    Ok(())
}

pub(super) static ANTIGRAVITY: AgentSpec = AgentSpec {
    id: "antigravity",
    name: "Antigravity",
    binary: "agy",
    wire: AgentWire::Gemini,
    detect,
    config_path,
    write,
    hint: "请使用支持 Enterprise Gateway 的 Antigravity 版本，接入后重开 agy 或桌面版。",
};
