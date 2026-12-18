use codex_plus_core::provider_selection::select_in_home;
use codex_plus_core::relay_config::{
    apply_relay_profile_to_home_with_switch_rules, relay_profile_api_key,
};
use codex_plus_core::settings::{BackendSettings, RelayMode, RelayProfile, SettingsStore};
use serde_json::json;

fn mixed() -> RelayProfile {
    RelayProfile {
        id: "vendor-a".into(), name: "同名供应商".into(),
        relay_mode: RelayMode::Official, official_mix_api_key: true,
        model: "api-only".into(), model_list: "api-only\nshared".into(),
        upstream_base_url: "https://vendor-a.example/v1".into(),
        api_key: "fixture-api-a".into(),
        config_contents: "model = 'api-only'\nmodel_provider = 'custom'\n[model_providers.custom]\nname = 'vendor-a'\nwire_api = 'responses'\nbase_url = 'https://vendor-a.example/v1'\nrequires_openai_auth = true\nexperimental_bearer_token = 'fixture-api-a'\n".into(),
        auth_contents: json!({"auth_mode":"chatgpt", "tokens":{"access_token":"fixture-oauth", "refresh_token":"fixture-refresh"}}).to_string(),
        ..RelayProfile::default()
    }
}

fn setup() -> (tempfile::TempDir, SettingsStore) {
    let temp = tempfile::tempdir().unwrap();
    let store = SettingsStore::new(temp.path().join("settings.json"));
    let profile = mixed();
    let settings = BackendSettings {
        relay_profiles_enabled: true,
        active_relay_id: profile.id.clone(),
        relay_profiles: vec![profile.clone()],
        ..BackendSettings::default()
    };
    store.save(&settings).unwrap();
    apply_relay_profile_to_home_with_switch_rules(temp.path(), &profile, "").unwrap();
    (temp, store)
}

#[test]
fn mixed_official_api_roundtrip_keeps_login_key_and_separate_model_lists() {
    let _lock = super::common::global_state_lock();
    let (temp, store) = setup();
    // 旧网关的根级 URL 不能让“官方额度”继续请求 API/本地网关。
    let config_path = temp.path().join("config.toml");
    let config = std::fs::read_to_string(&config_path).unwrap();
    std::fs::write(&config_path, format!("openai_base_url = 'http://127.0.0.1:57321/gw/codex/v1'\nchatgpt_base_url = 'http://127.0.0.1:57321/gw/codex/v1'\n{config}")).unwrap();
    let mut settings = store.load().unwrap();
    settings.relay_profiles[0].config_contents = std::fs::read_to_string(&config_path).unwrap();
    store.save(&settings).unwrap();
    let official = select_in_home(&store, temp.path(), "vendor-a", "official", "").unwrap();
    assert_eq!(official.active_relay_id, "rosecode-official-vendor-a");
    let config = std::fs::read_to_string(temp.path().join("config.toml")).unwrap();
    assert!(!config.contains("vendor-a.example"));
    assert!(!config.contains("fixture-api-a"));
    assert!(!config.contains("model_catalog_json"));
    assert!(!config.contains("api-only"));
    assert!(!config.contains("chatgpt_base_url"));
    assert!(!config.contains("openai_base_url"));
    let auth = std::fs::read_to_string(temp.path().join("auth.json")).unwrap();
    assert!(auth.contains("fixture-oauth"));
    assert!(!auth.contains("fixture-api-a"));
    let source = official
        .relay_profiles
        .iter()
        .find(|profile| profile.id == "vendor-a")
        .unwrap();
    assert_eq!(relay_profile_api_key(source), "fixture-api-a");
    assert_eq!(source.model_list, "api-only\nshared");
    let api = select_in_home(&store, temp.path(), "vendor-a", "api", "shared").unwrap();
    assert_eq!(api.active_relay_id, "vendor-a");
    let config = std::fs::read_to_string(temp.path().join("config.toml")).unwrap();
    assert!(config.contains("vendor-a.example"));
    assert!(config.contains("fixture-api-a"));
    assert!(config.contains("shared"));
    assert!(
        std::fs::read_to_string(temp.path().join("auth.json"))
            .unwrap()
            .contains("fixture-oauth")
    );
    // 第二次切官方复用同一个通道，不不断复制供应商。
    let official = select_in_home(&store, temp.path(), "vendor-a", "official", "").unwrap();
    assert_eq!(official.relay_profiles.len(), 2);
}

#[test]
fn invalid_provider_channel_or_model_leaves_all_files_unchanged() {
    let _lock = super::common::global_state_lock();
    let (temp, store) = setup();
    let paths = [
        temp.path().join("config.toml"),
        temp.path().join("auth.json"),
        temp.path().join("settings.json"),
    ];
    let before: Vec<_> = paths
        .iter()
        .map(|path| std::fs::read(path).unwrap())
        .collect();
    for (id, channel, model) in [
        ("missing", "api", ""),
        ("vendor-a", "bad", ""),
        ("vendor-a", "api", "official-only"),
    ] {
        assert!(select_in_home(&store, temp.path(), id, channel, model).is_err());
        let after: Vec<_> = paths
            .iter()
            .map(|path| std::fs::read(path).unwrap())
            .collect();
        assert_eq!(after, before);
    }
}

#[test]
fn official_channel_rejects_user_id_collision_without_changing_files() {
    let _lock = super::common::global_state_lock();
    let (temp, store) = setup();
    let mut settings = store.load().unwrap();
    settings.relay_profiles.push(RelayProfile {
        id: "rosecode-official-vendor-a".into(),
        name: "用户已有账号".into(),
        ..RelayProfile::default()
    });
    store.save(&settings).unwrap();
    let before = std::fs::read(temp.path().join("settings.json")).unwrap();
    assert!(select_in_home(&store, temp.path(), "vendor-a", "official", "").is_err());
    assert_eq!(
        std::fs::read(temp.path().join("settings.json")).unwrap(),
        before
    );
}

#[test]
fn switching_channels_keeps_rotated_login_and_accepts_updated_source_account() {
    use base64::Engine;
    let _lock = super::common::global_state_lock();
    let (temp, store) = setup();
    let auth = |subject: &str, generation: u32| {
        json!({
        "auth_mode": "chatgpt",
        "tokens": {
            "account_id": "fixture-workspace",
            "id_token": format!("e30.{}.fixture", base64::engine::general_purpose::URL_SAFE_NO_PAD
                .encode(json!({"sub": subject, "iss": "https://auth.openai.com"}).to_string())),
            "access_token": format!("{subject}-access-{generation}"),
            "refresh_token": format!("{subject}-refresh-{generation}")
        }
    }).to_string()
    };
    let mut settings = store.load().unwrap();
    settings.relay_profiles[0].auth_contents = auth("alice", 0);
    store.save(&settings).unwrap();
    std::fs::write(temp.path().join("auth.json"), auth("alice", 1)).unwrap();
    select_in_home(&store, temp.path(), "vendor-a", "official", "").unwrap();
    assert!(
        std::fs::read_to_string(temp.path().join("auth.json"))
            .unwrap()
            .contains("alice-access-1")
    );
    std::fs::write(temp.path().join("auth.json"), auth("alice", 2)).unwrap();
    select_in_home(&store, temp.path(), "vendor-a", "api", "").unwrap();
    assert!(
        std::fs::read_to_string(temp.path().join("auth.json"))
            .unwrap()
            .contains("alice-access-2")
    );
    let mut settings = store.load().unwrap();
    settings
        .relay_profiles
        .iter_mut()
        .find(|p| p.id == "vendor-a")
        .unwrap()
        .auth_contents = auth("bob", 0);
    store.save(&settings).unwrap();
    select_in_home(&store, temp.path(), "vendor-a", "official", "").unwrap();
    let live = std::fs::read_to_string(temp.path().join("auth.json")).unwrap();
    assert!(live.contains("bob-access-0"));
    assert!(!live.contains("alice-access"));
}
