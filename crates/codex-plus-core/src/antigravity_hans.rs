//! 按需使用 Antigravity-Hans 原项目发布的独立启动器。

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use anyhow::{Context, bail};
use sha2::{Digest, Sha256};

const VERSION: &str = "v0.5.7";
const RELEASE_URL: &str = "https://github.com/yuexps/Antigravity-Hans/releases/download";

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

    async fn download(&self) -> anyhow::Result<Vec<u8>> {
        let url = format!("{RELEASE_URL}/{VERSION}/{}", self.name);
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(180))
            .build()?;
        let mut bytes = Vec::with_capacity(self.size);
        for _ in 0..3 {
            if let Err(error) = self.download_attempt(&client, &url, &mut bytes).await {
                if !error.downcast_ref::<reqwest::Error>().is_some_and(|error| {
                    error.is_connect() || error.is_timeout() || error.is_body() || error.is_decode()
                }) {
                    return Err(error);
                }
            }
            if bytes.len() == self.size {
                break;
            }
        }
        if bytes.len() != self.size {
            bail!("Antigravity-Hans 下载未完成，请检查与 GitHub 的连接后重试。");
        }
        if !self.verifies(&bytes) {
            bail!("Antigravity-Hans 下载文件 SHA-256 校验失败。");
        }
        Ok(bytes)
    }

    async fn download_attempt(
        &self,
        client: &reqwest::Client,
        url: &str,
        bytes: &mut Vec<u8>,
    ) -> anyhow::Result<()> {
        let offset = bytes.len();
        let mut request = client.get(url);
        if offset > 0 {
            request = request.header(reqwest::header::RANGE, format!("bytes={offset}-"));
        }
        let mut response = request
            .send()
            .await
            .context("下载 Antigravity-Hans 失败")?
            .error_for_status()
            .context("Antigravity-Hans 发布附件不可用")?;
        if response.status() == reqwest::StatusCode::PARTIAL_CONTENT {
            let expected = format!("bytes {offset}-{}/{}", self.size - 1, self.size);
            let range = response.headers().get(reqwest::header::CONTENT_RANGE);
            if range.and_then(|header| header.to_str().ok()) != Some(expected.as_str()) {
                bail!("Antigravity-Hans 下载续传范围与发布记录不符。");
            }
        } else {
            bytes.clear();
        }
        while let Some(chunk) = response.chunk().await.context("读取汉化工具下载内容失败")?
        {
            if chunk.len() > self.size - bytes.len() {
                bail!("Antigravity-Hans 下载大小与发布记录不符。");
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(())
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

/// 只启动当前平台已校验的发布包。首启下载，后续复用本地副本。
pub async fn launch() -> anyhow::Result<()> {
    static START: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = START.lock().await;
    let asset = ReleaseAsset::current()?;
    let dir = release_directory(&crate::paths::default_app_state_dir());
    let executable = dir.join(&asset.name);
    if !asset.cache_valid(&executable) {
        if std::fs::symlink_metadata(&executable).is_ok() {
            bail!(
                "现有 Antigravity-Hans 文件校验失败：{}",
                executable.display()
            );
        }
        let bytes = asset.download().await?;
        crate::settings::atomic_write(&executable, &bytes)?;
    }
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

    #[tokio::test]
    async fn interrupted_download_resumes_from_the_received_byte_count() {
        use wiremock::matchers::{header, method};
        use wiremock::{Mock, MockServer, ResponseTemplate};

        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(header("range", "bytes=2-"))
            .respond_with(
                ResponseTemplate::new(206)
                    .insert_header("Content-Range", "bytes 2-2/3")
                    .set_body_string("c"),
            )
            .expect(1)
            .mount(&server)
            .await;
        let asset = ReleaseAsset {
            name: "fixture".into(),
            size: 3,
            sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        };
        let mut bytes = b"ab".to_vec();
        asset
            .download_attempt(&reqwest::Client::new(), &server.uri(), &mut bytes)
            .await
            .unwrap();
        assert!(asset.verifies(&bytes));
    }
}
