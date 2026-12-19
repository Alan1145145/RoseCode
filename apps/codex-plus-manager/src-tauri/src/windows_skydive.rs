use codex_plus_core::{
    bridge, cdp,
    global_dictation::{self, GlobalDictationConfig},
    status::StatusStore,
};
use serde_json::{Value, json};
use std::time::Duration;

const NATIVE_BUTTON: &str = include_str!("windows_skydive.js");

fn conflicts(config: &GlobalDictationConfig) -> bool {
    config.enabled && global_dictation::hotkeys_match(&config.hotkey, "Ctrl+Shift+Space")
}

fn main_window(targets: &[cdp::CdpTarget]) -> Result<&cdp::CdpTarget, &'static str> {
    let mut windows = targets.iter().filter(|target| {
        cdp::extension_cdp_kind(target) == Some("main")
            && (target.url == "app://-/index.html"
                || target.title.trim().eq_ignore_ascii_case("ChatGPT")
                || cdp::is_primary_codex_page_target(target))
    });
    let window = windows.next().ok_or("disconnected")?;
    if windows.next().is_some() {
        return Err("ambiguous");
    }
    Ok(window)
}

async fn native_button(open: bool) -> Result<&'static str, &'static str> {
    // 仅使用管理器已有的主实例连接；不扫描端口，不接收外部提供的 URL 或脚本。
    let port = StatusStore::default()
        .load_latest()
        .ok()
        .flatten()
        .and_then(|status| status.debug_port)
        .ok_or("disconnected")?;
    let targets = cdp::list_targets(port).await.map_err(|_| "disconnected")?;
    let ws = main_window(&targets)?
        .web_socket_debugger_url
        .as_deref()
        .ok_or("disconnected")?;
    let result = bridge::evaluate_script_return_by_value(ws, &format!("({NATIVE_BUTTON})({open})"))
        .await
        .map_err(|_| "unconfirmed")?;
    match result.pointer("/result/result/value").and_then(Value::as_str) {
        Some("ready") if !open => Ok("ready"),
        Some("requested") if open => Ok("requested"),
        Some("disabled") => Ok("disabled"),
        Some("active") => Ok("active"),
        Some("missing") => Ok("missing"),
        Some("ambiguous") => Ok("ambiguous"),
        _ => Err("unconfirmed"),
    }
}

#[tauri::command]
pub async fn windows_skydive(open: bool) -> Value {
    if !cfg!(windows) {
        return json!({"state": "unsupported", "dictationConflict": false});
    }
    let state = tokio::time::timeout(Duration::from_secs(4), native_button(open))
        .await
        .unwrap_or(Err("unconfirmed"))
        .unwrap_or_else(|state| state);
    json!({"state": state, "dictationConflict": conflicts(&global_dictation::load_config())})
}

#[tauri::command]
pub fn move_skydive_dictation_hotkey() -> Result<(), String> {
    if !cfg!(windows) {
        return Err("unsupported".into());
    }
    let next = GlobalDictationConfig { enabled: true, ..Default::default() };
    crate::global_dictation::update_config(&next, |config| {
        // update_config 持有注册锁；保存前复核，避免覆盖另一窗口刚改过的热键。
        anyhow::ensure!(conflicts(&global_dictation::load_config()), "hotkey changed");
        global_dictation::save_config(config)
    })
    .map_err(|_| "dictation_hotkey_not_changed".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(url: &str) -> cdp::CdpTarget {
        cdp::CdpTarget {
            id: "1".into(),
            target_type: "page".into(),
            title: "Codex".into(),
            url: url.into(),
            web_socket_debugger_url: Some("ws://127.0.0.1:9229/devtools/page/1".into()),
        }
    }

    #[test]
    fn skydive_only_uses_one_native_main_window() {
        let mut targets = vec![
            page("https://chatgpt.com/"),
            page("app://-/index.html?initialRoute=/avatar-overlay"),
            page("app://-/index.html?initialRoute=/chatgpt/quick-chat"),
        ];
        assert_eq!(main_window(&targets).unwrap_err(), "disconnected");
        let mut chatgpt = page("app://-/index.html?initialRoute=%2F");
        chatgpt.title = "ChatGPT".into();
        targets.push(chatgpt);
        assert_eq!(main_window(&targets).unwrap().title, "ChatGPT");
        targets.pop();
        targets.push(page("app://-/index.html"));
        assert_eq!(main_window(&targets).unwrap().url, "app://-/index.html");
        targets.push(page("app://-/index.html"));
        assert_eq!(main_window(&targets).unwrap_err(), "ambiguous");
    }

    #[cfg(windows)]
    #[test]
    fn skydive_only_moves_an_enabled_matching_shortcut() {
        let mut config = GlobalDictationConfig { enabled: true, hotkey: "SHIFT + Control + space".into() };
        assert!(conflicts(&config));
        config.enabled = false;
        assert!(!conflicts(&config));
        config.enabled = true;
        config.hotkey = "Ctrl+Alt+Space".into();
        assert!(!conflicts(&config));
    }
}
