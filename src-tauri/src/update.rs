//! 켜 둔 앱이 새 판을 알아채기.
//!
//! 데스크톱은 끄지 않고 절전만 해서, 바로가기를 눌러야 도는 업데이터(`scripts/chiispace-update.ps1`)로는 새 판을 받아 놓고도
//! 떠 있는 앱이 옛 판 그대로였다(12월 2일 사용자 — "데스크탑은 왜 업뎃 안되냐"). 그래서 앱이 켜진 동안
//! ① 바로가기로 깐 자리면 업데이터를 몇십 분마다 조용히 돌려 새 판을 받아 두고
//! ② 자기 exe 자리의 파일이 켤 때와 달라졌는지 보아 옆칸에 [다시 켜기]를 띄운다(노트북에서 deploy.mjs 가 떠 있는 앱 옆에 놓은 판도 같다).
//! 다시 켜기는 사람이 누른다 — 저절로 다시 켜면 돌던 셸·빌드·대화 턴이 끊긴다.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime};

/// 업데이터를 처음 돌리기까지. 켜자마자 돌리면 앱이 뜨는 동안 내려받기가 겹친다.
const FIRST_CHECK: Duration = Duration::from_secs(90);
/// GitHub API 는 로그인 없이 시간당 60번이라 넉넉하다. 새 판은 하루 몇 번이다.
const EVERY: Duration = Duration::from_secs(30 * 60);
/// 업데이터가 망에 걸려 멈춰도 다음 확인은 돌아야 한다.
const SCRIPT_WAIT: Duration = Duration::from_secs(10 * 60);

#[derive(Clone, PartialEq, Debug)]
struct Stamp {
    len: u64,
    modified: Option<SystemTime>,
}

fn stamp(p: &Path) -> Option<Stamp> {
    let m = std::fs::metadata(p).ok()?;
    Some(Stamp { len: m.len(), modified: m.modified().ok() })
}

/// 켤 때 본 exe 와 지금 그 자리의 파일이 다른가. 업데이터·deploy.mjs 는 떠 있는 exe 를 `.old-<시각>` 으로 옮기고 새 파일을
/// 놓으므로 그 자리가 바뀐다. 옮기는 도중(자리가 빈 순간)은 아직 아니다.
fn changed(at_start: Option<&Stamp>, now: Option<&Stamp>) -> bool {
    matches!((at_start, now), (Some(a), Some(b)) if a != b)
}

/// `VERSION` 의 `build-<시각>-<커밋>` 에서 커밋만. 옆칸에 "어느 판"인지 짧게 보이려고.
fn short_tag(version: &str) -> Option<String> {
    let v = version.trim();
    let c = v.rsplit('-').next()?;
    (v.starts_with("build-") && c.len() >= 7 && c.chars().all(|ch| ch.is_ascii_hexdigit())).then(|| c.to_string())
}

/// 바로가기로 깐 자리인가 — 업데이터가 옆에 있고 받은 판을 `VERSION` 에 적어 둔 곳. 노트북의 개발 판(`target/release`)은 아니다.
fn installed(dir: &Path) -> bool {
    dir.join("chiispace-update.ps1").is_file() && dir.join("VERSION").is_file()
}

pub struct Update {
    exe: Option<PathBuf>,
    at_start: Option<Stamp>,
}

impl Update {
    pub fn new() -> Self {
        let exe = std::env::current_exe().ok();
        let at_start = exe.as_deref().and_then(stamp);
        Self { exe, at_start }
    }
}

#[derive(serde::Serialize)]
pub struct UpdateStatus {
    ready: bool,
    tag: Option<String>,
}

#[tauri::command]
pub fn update_status(state: tauri::State<'_, Update>) -> UpdateStatus {
    let Some(exe) = state.exe.as_deref() else { return UpdateStatus { ready: false, tag: None } };
    let ready = changed(state.at_start.as_ref(), stamp(exe).as_ref());
    let tag = ready
        .then(|| exe.parent().and_then(|d| std::fs::read_to_string(d.join("VERSION")).ok()))
        .flatten()
        .and_then(|v| short_tag(&v));
    UpdateStatus { ready, tag }
}

/// 이 앱이 다 내려간 뒤 같은 자리의 exe 를 띄울 도우미를 놓는다. 끄기는 웹뷰가 창 닫기(`close()`)로 한다 — 사람이 창을
/// 닫을 때와 같은 길이라 세션 저장·칸 거두기가 그대로 돈다. 둘을 겹쳐 띄우면 세션 파일·명부·중계 연결이 부딪힌다.
#[tauri::command]
pub fn update_relaunch(state: tauri::State<'_, Update>) -> Result<(), String> {
    let exe = state.exe.clone().ok_or("이 앱의 실행 파일 자리를 모른다")?;
    if !exe.is_file() {
        return Err(format!("{} 가 없다", exe.display()));
    }
    let dir = exe.parent().map(Path::to_path_buf).unwrap_or_default();
    let mut cmd = Command::new("powershell.exe");
    // 경로는 인자 글자로 잇지 않고 환경 변수로 넘긴다 — 폴더 이름의 따옴표가 명령이 되지 않게.
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Wait-Process -Id $env:CHIISPACE_RELAUNCH_PID -ErrorAction SilentlyContinue; \
         Start-Process -FilePath $env:CHIISPACE_RELAUNCH_EXE -WorkingDirectory $env:CHIISPACE_RELAUNCH_DIR",
    ])
    .env("CHIISPACE_RELAUNCH_PID", std::process::id().to_string())
    .env("CHIISPACE_RELAUNCH_EXE", &exe)
    .env("CHIISPACE_RELAUNCH_DIR", &dir)
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP — 앱이 내려갈 때 같이 끊기지 않게
        cmd.creation_flags(0x0800_0000 | 0x0000_0200);
    }
    cmd.spawn().map(|_| ()).map_err(|e| format!("다시 켤 도우미를 못 띄웠다: {e}"))
}

/// 바로가기로 깐 자리면 업데이터를 인자 없이(받기만) 주기적으로 돌린다. 받은 판은 다음 실행부터라 떠 있는 앱은 그대로고,
/// 바뀐 것은 `update_status` 가 알아챈다. 검증 앱(`CHIISPACE_STATE`)은 진짜 GitHub 에서 받아 사용자 자리를 바꾸지 않는다.
pub fn start() {
    let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) else { return };
    if !installed(&dir) || std::env::var_os("CHIISPACE_STATE").is_some() {
        return;
    }
    std::thread::spawn(move || {
        std::thread::sleep(FIRST_CHECK);
        loop {
            fetch(&dir);
            std::thread::sleep(EVERY);
        }
    });
}

fn fetch(dir: &Path) {
    let script = dir.join("chiispace-update.ps1");
    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(&script)
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    // 무슨 일이 있었는지는 업데이터가 update.log 에 남긴다
    let Ok(mut child) = cmd.spawn() else { return };
    let deadline = Instant::now() + SCRIPT_WAIT;
    while Instant::now() < deadline {
        if !matches!(child.try_wait(), Ok(None)) {
            return;
        }
        std::thread::sleep(Duration::from_secs(2));
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_file_in_the_exe_place_means_ready() {
        let t = SystemTime::UNIX_EPOCH + Duration::from_secs(1_800_000_000);
        let old = Stamp { len: 27_000_000, modified: Some(t) };
        let new = Stamp { len: 27_100_000, modified: Some(t + Duration::from_secs(60)) };
        assert!(!changed(Some(&old), Some(&old.clone())));
        assert!(changed(Some(&old), Some(&new)));
        // 옮기는 도중 자리가 빈 순간·켤 때 못 본 경우는 아니다
        assert!(!changed(Some(&old), None));
        assert!(!changed(None, Some(&new)));
    }

    #[test]
    fn only_the_commit_of_a_release_tag_is_shown() {
        assert_eq!(short_tag("build-20261129-212459-71a8176\r\n").as_deref(), Some("71a8176"));
        assert_eq!(short_tag("v1.0"), None);
        assert_eq!(short_tag("build-20261129-212459-zz"), None);
    }

    #[test]
    fn only_a_shortcut_install_runs_the_updater() {
        let dir = std::env::temp_dir().join(format!("chiispace-update-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!installed(&dir));
        std::fs::write(dir.join("chiispace-update.ps1"), "").unwrap();
        // 업데이터만 있고 받은 판 기록이 없으면 손으로 놓은 것이다
        assert!(!installed(&dir));
        std::fs::write(dir.join("VERSION"), "build-20261129-212459-71a8176").unwrap();
        assert!(installed(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
