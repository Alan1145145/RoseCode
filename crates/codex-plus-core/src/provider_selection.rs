//! Codex 模型菜单的供应商选择。目录只展示公开身份，切换复用原有事务与回滚。
use std::path::Path;
use std::sync::{Mutex, OnceLock};

use anyhow::Context;
use serde_json::{Value, json};

use crate::settings::{BackendSettings, RelayMode, RelayProfile, SettingsStore};

pub fn switch_mutex() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn official_id(profile: &RelayProfile) -> String {
    format!("rosecode-official-{}", profile.id)
}

fn cached_official_models(home: &Path) -> Vec<String> {
    std::fs::read_to_string(home.join("models_cache.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .map(|value| crate::model_catalog::parse_official_model_ids(&value))
        .unwrap_or_default()
}

pub(crate) fn choices(settings: &BackendSettings, home: &Path) -> Value {
    if !settings.relay_profiles_enabled
        || settings.active_relay_id == crate::gateway::apply::CODEX_GATEWAY_RELAY_ID
    {
        return json!([]);
    }
    let official_models = cached_official_models(home);
    let companion_ids: Vec<_> = settings
        .relay_profiles
        .iter()
        .filter(|profile| profile.relay_mode == RelayMode::Official && profile.official_mix_api_key)
        .map(official_id)
        .collect();
    let mut result = Vec::new();
    for profile in &settings.relay_profiles {
        if profile.id == crate::gateway::apply::CODEX_GATEWAY_RELAY_ID
            || (!profile.official_channel_source_id.is_empty()
                && companion_ids.contains(&profile.id))
        {
            continue;
        }
        let official = crate::official_login::is_official_login_profile(profile);
        let mixed = profile.relay_mode == RelayMode::Official && profile.official_mix_api_key;
        let models = if official {
            official_models.clone()
        } else {
            crate::model_catalog::relay_profile_model_ids(profile)
        };
        result.push(json!({
            "id": profile.id, "profileId": profile.id,
            "channel": if official { "official" } else { "api" },
            "name": if mixed { format!("{} · API 额度", profile.name) } else { profile.name.clone() },
            "models": models, "active": settings.active_relay_id == profile.id,
        }));
        if mixed {
            result.push(json!({
                "id": official_id(profile), "profileId": profile.id, "channel": "official",
                "name": format!("{} · 官方额度", profile.name),
                "models": official_models,
                "active": settings.active_relay_id == official_id(profile),
            }));
        }
    }
    Value::Array(result)
}

/// 只接受现有供应商身份，不接收 URL、Key 或客户端提供的整份设置。
pub fn select_in_home(
    store: &SettingsStore,
    home: &Path,
    profile_id: &str,
    channel: &str,
    model: &str,
) -> anyhow::Result<BackendSettings> {
    let _guard = switch_mutex()
        .lock()
        .map_err(|_| anyhow::anyhow!("供应商切换锁不可用"))?;
    let mut settings = store.load()?;
    anyhow::ensure!(settings.relay_profiles_enabled, "当前实例未开启供应商切换");
    anyhow::ensure!(
        settings.active_relay_id != crate::gateway::apply::CODEX_GATEWAY_RELAY_ID,
        "请先在 RoseCode 中断开网关，再切换直连供应商"
    );
    let mut source = settings
        .relay_profiles
        .iter()
        .find(|profile| profile.id == profile_id)
        .cloned()
        .context("供应商已不存在，请刷新模型菜单")?;
    anyhow::ensure!(
        source.id != crate::gateway::apply::CODEX_GATEWAY_RELAY_ID,
        "请在接入页连接网关"
    );
    let official = channel == "official";
    anyhow::ensure!(official || channel == "api", "无效的额度通道");
    let mixed = source.relay_mode == RelayMode::Official && source.official_mix_api_key;
    anyhow::ensure!(
        !official || source.relay_mode == RelayMode::Official,
        "此供应商没有官方登录通道"
    );
    anyhow::ensure!(
        official || !crate::official_login::is_official_login_profile(&source),
        "此供应商没有 API 通道"
    );
    if source.relay_mode == RelayMode::Official {
        source = crate::native_auth::resolve_profile_credentials(&source)?;
        let live = std::fs::read_to_string(home.join("auth.json")).ok();
        source.auth_contents =
            crate::official_login::prefer_live_auth(&source.auth_contents, live.as_deref());
    }
    let mut target = if official && mixed {
        let id = official_id(&source);
        if let Some(existing) = settings
            .relay_profiles
            .iter()
            .find(|profile| profile.id == id)
        {
            anyhow::ensure!(
                crate::official_login::is_official_login_profile(existing)
                    && existing.official_channel_source_id == source.id,
                "官方通道 ID 与已有供应商冲突"
            );
            let mut target = existing.clone();
            target.name = format!("{} · 官方额度", source.name);
            target.auth_contents = source.auth_contents.clone();
            target.official_account_ref = source.official_account_ref.clone();
            target
        } else {
            RelayProfile {
                id,
                name: format!("{} · 官方额度", source.name),
                auth_contents: source.auth_contents.clone(),
                official_account_ref: source.official_account_ref.clone(),
                official_channel_source_id: source.id.clone(),
                use_common_config: source.use_common_config,
                ..RelayProfile::default()
            }
        }
    } else {
        source
    };
    if !model.trim().is_empty() {
        let allowed = if official {
            cached_official_models(home)
        } else {
            crate::model_catalog::relay_profile_model_ids(&target)
        };
        anyhow::ensure!(
            allowed
                .iter()
                .any(|item| crate::model_suffix::parse_model_suffix(item).0 == model),
            "模型不属于所选供应商，请刷新模型菜单"
        );
        target.model = model.to_string();
        let mut config: toml_edit::DocumentMut = target
            .config_contents
            .parse()
            .context("供应商配置解析失败")?;
        config["model"] = toml_edit::value(model);
        target.config_contents = config.to_string();
    }
    let previous = settings.active_relay_id.clone();
    settings.active_relay_id = target.id.clone();
    if let Some(existing) = settings
        .relay_profiles
        .iter_mut()
        .find(|profile| profile.id == target.id)
    {
        *existing = target;
    } else {
        settings.relay_profiles.push(target);
    }
    // 切换前确保需要的协议代理可用；启动失败时还没有写入设置或实时文件。
    if settings.active_relay_uses_protocol_proxy() {
        crate::resident_helper::ensure_resident_helper(
            crate::protocol_proxy::protocol_proxy_port(),
        )?;
    }
    let switched =
        crate::relay_switch::switch_relay_profile_in_home(store, home, settings, &previous)?;
    Ok(switched.settings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn choices_keep_official_and_api_models_separate_and_exclude_credentials() {
        let home = tempfile::tempdir().unwrap();
        std::fs::write(
            home.path().join("models_cache.json"),
            r#"{"models":[{"slug":"official-only"},{"slug":"hidden","visibility":"hide"}]}"#,
        )
        .unwrap();
        let settings = BackendSettings {
            relay_profiles_enabled: true,
            active_relay_id: "a".into(),
            relay_profiles: vec![
                RelayProfile {
                    id: "a".into(),
                    name: "相同名字".into(),
                    official_mix_api_key: true,
                    model_list: "api-only".into(),
                    api_key: "fixture-secret".into(),
                    ..RelayProfile::default()
                },
                RelayProfile {
                    id: "b".into(),
                    name: "相同名字".into(),
                    relay_mode: RelayMode::PureApi,
                    model_list: "other-only".into(),
                    ..RelayProfile::default()
                },
            ],
            ..BackendSettings::default()
        };
        let catalog = choices(&settings, home.path());
        assert_eq!(catalog.as_array().unwrap().len(), 3);
        assert_eq!(catalog[0]["models"], json!(["api-only"]));
        assert_eq!(catalog[1]["models"], json!(["official-only"]));
        assert_eq!(catalog[2]["models"], json!(["other-only"]));
        assert_ne!(catalog[0]["id"], catalog[2]["id"]);
        assert!(!catalog.to_string().contains("fixture-secret"));
        let disabled = BackendSettings {
            relay_profiles_enabled: false,
            ..settings
        };
        assert_eq!(choices(&disabled, home.path()), json!([]));
    }
}
