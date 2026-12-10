//! 启动随 RoseCode 提供的 Antigravity-Hans，本地校验后使用。

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use anyhow::{Context, bail};
use sha2::{Digest, Sha256};

const VERSION: &str = "v0.5.7";

struct ReleaseAsset {
    name: String,
    size: usize,
    sha256: &'static str,
}

impl ReleaseAsset {
    fn current() -> anyhow::Result<Self> {
        // 大小和 SHA-256 来自 v0.5.7 的 GitHub Release 附件元数据。
        let (platform, size, sha256) = match (std::env::consts::OS, std::env::consts::ARCH) {
            ("windows", "x86_64") => (
                "windows-amd64.exe",
                10_094_080,
                "5506e3e89eb81bcd9ae63e13f6fc566415a30a6a56ae65911d649b7fc3d862d3",
            ),
            ("windows", "aarch64") => (
                "windows-arm64.exe",
                9_254_912,
                "81a902deb12c5b14d20cf6bd5b0a55a76c900311f44e0055b0335777a46b3a32",
            ),
            ("macos", "x86_64") => (
                "macos-amd64",
                9_498_496,
                "506f0bf002f6f9d13e254ccbbb644366434b62b35bb031353b99e7765e15c419",
            ),
            ("macos", "aarch64") => (
                "macos-arm64",
                8_887_170,
                "59e56f0497345c1e8cd7173f8d80ce8d37bc9f6fb37e30b9015f4bc791edcad0",
            ),
            ("linux", "x86_64") => (
                "linux-amd64",
                9_187_488,
                "d694edd0e28c1897b589f1a35a4fc60a2e398b66ce8aded1d11379b945e85670",
            ),
            ("linux", "aarch64") => (
                "linux-arm64",
                8_519_840,
                "a7622e64d47834c66560e261bdd4fc14cd3f6fdfbe3bfaf28903d9165d8f1ed0",
            ),
            _ => bail!("当前平台没有 Antigravity-Hans 发布包。"),
        };
        Ok(Self {
            name: format!("antigravity-hans-{platform}"),
            size,
            sha256,
        })
    }

    fn verifies(&self, bytes: &[u8]) -> bool {
        bytes.len() == self.size && format!("{:x}", Sha256::digest(bytes)) == self.sha256
    }

    fn cache_valid(&self, path: &Path) -> bool {
        std::fs::symlink_metadata(path).is_ok_and(|metadata| {
            metadata.is_file()
                && metadata.len() == self.size as u64
                && std::fs::read(path).is_ok_and(|bytes| self.verifies(&bytes))
        })
    }

    fn stage(&self, path: &Path, bundled: &[u8]) -> anyhow::Result<()> {
        // 升级用户可以继续使用 1.0.5 中已获取并校验通过的附件。
        if self.cache_valid(path) {
            return Ok(());
        }
        match std::fs::symlink_metadata(path) {
            Ok(_) => bail!("现有 Antigravity-Hans 文件校验失败：{}", path.display()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error).context("无法读取 Antigravity-Hans 文件状态"),
        }
        if bundled.is_empty() {
            bail!("这个 RoseCode 构建未内置 Antigravity 中文包。");
        }
        if !self.verifies(bundled) {
            bail!("内置 Antigravity 中文包与当前平台的发布校验值不符。");
        }
        crate::settings::atomic_write(path, bundled).context("无法写入内置 Antigravity 中文包")
    }
}

fn release_directory(state: &Path) -> PathBuf {
    state
        .join("companions")
        .join("antigravity-hans")
        .join(VERSION)
}

fn reported_start_error(path: &Path, offset: u64) -> std::io::Result<bool> {
    let mut log = std::fs::File::open(path)?;
    log.seek(SeekFrom::Start(offset))?;
    let mut output = Vec::new();
    log.take(16 * 1024).read_to_end(&mut output)?;
    Ok(String::from_utf8_lossy(&output)
        .lines()
        .any(|line| line.starts_with("[错误]")))
}

/// 首次使用时释放内置附件，后续复用校验通过的本地副本。
pub async fn launch(bundled: &[u8]) -> anyhow::Result<()> {
    static START: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = START.lock().await;
    let asset = ReleaseAsset::current()?;
    let dir = release_directory(&crate::paths::default_app_state_dir());
    let executable = dir.join(&asset.name);
    asset.stage(&executable, bundled)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o700))?;
    }
    #[cfg(windows)]
    {
        // 上游 0.5.7 首次通过 Go 的受限根创建目录时可能失败，预先建立普通目录。
        let config = std::env::var_os("APPDATA")
            .filter(|path| !path.is_empty())
            .map_or_else(std::env::temp_dir, PathBuf::from);
        std::fs::create_dir_all(config.join("antigravity-hans"))
            .context("无法创建 Antigravity-Hans 监视器状态目录")?;
    }
    let log_path = dir.join("launch.log");
    let log = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)?;
    let log_offset = log.metadata()?.len();
    let mut command = tokio::process::Command::new(executable);
    command
        .args(["--app", "--nogui"])
        .current_dir(&dir)
        .stdin(Stdio::null())
        .stdout(log.try_clone()?)
        .stderr(log);
    #[cfg(windows)]
    command.creation_flags(crate::windows_create_no_window());
    let mut child = command.spawn().context("无法启动 Antigravity-Hans")?;
    if let Ok(status) = tokio::time::timeout(Duration::from_secs(3), child.wait()).await {
        // 上游在找不到客户端时也可能退出为 0；已有监视器时会直接聚焦客户端并静默退出。
        if !status?.success() || reported_start_error(&log_path, log_offset)? {
            bail!(
                "Antigravity-Hans 启动失败，请查看日志：{}",
                log_path.display()
            );
        }
    } else {
        tokio::spawn(async move {
            let _ = child.wait().await;
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_requires_exact_length_and_digest() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("fixture");
        let asset = ReleaseAsset {
            name: "fixture".into(),
            size: 3,
            sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        };
        assert!(!asset.cache_valid(&file));
        for (bytes, valid) in [
            (&b"abc"[..], true),
            (&b"abd"[..], false),
            (&b"abcd"[..], false),
        ] {
            std::fs::write(&file, bytes).unwrap();
            assert_eq!(asset.cache_valid(&file), valid);
        }
    }

    #[test]
    fn startup_error_check_ignores_logs_from_an_earlier_launch() {
        let temp = tempfile::tempdir().unwrap();
        let log = temp.path().join("launch.log");
        let previous = "[错误] previous launch\n";
        std::fs::write(&log, format!("{previous}[提示] current launch\n")).unwrap();
        assert!(!reported_start_error(&log, previous.len() as u64).unwrap());
        std::fs::write(&log, format!("{previous}[错误] current launch\n")).unwrap();
        assert!(reported_start_error(&log, previous.len() as u64).unwrap());
    }

    #[test]
    fn first_use_stages_only_verified_bundled_bytes() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("v0.5.7").join("fixture");
        let asset = ReleaseAsset {
            name: "fixture".into(),
            size: 3,
            sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        };
        assert!(asset.stage(&file, b"").is_err());
        assert!(asset.stage(&file, b"abd").is_err());
        assert!(!file.exists());
        asset.stage(&file, b"abc").unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"abc");
        asset.stage(&file, b"").unwrap();
        std::fs::write(&file, b"abd").unwrap();
        assert!(asset.stage(&file, b"abc").is_err());
        assert_eq!(std::fs::read(&file).unwrap(), b"abd");
    }
}
