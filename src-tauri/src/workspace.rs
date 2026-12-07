//! 파일트리와 git 상태. 층 ②("작업환경")의 첫 조각 — 터미널 옆에 "지금 연
//! 프로젝트"가 있어야 이게 터미널이 아니라 작업환경이 된다.

use std::collections::HashMap;
use std::process::Command;

use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

/// 시작할 때 열어 둘 폴더. `chiispace <경로>` 또는 CHIISPACE_ROOT.
/// `code .` 과 같은 기대를 따른다 — 터미널에서 폴더를 지정해 여는 것이 기본 동선이다.
#[tauri::command]
pub fn initial_root() -> Option<String> {
    let arg = std::env::args().nth(1).filter(|a| !a.starts_with('-'));
    let raw = arg.or_else(|| std::env::var("CHIISPACE_ROOT").ok())?;
    let abs = std::fs::canonicalize(&raw).ok()?;
    let s = abs.to_string_lossy().replace('\\', "/");
    // canonicalize 는 Windows 에서 \?\C:\... 를 준다. 그대로 두면 화면에도
    // 그렇게 뜨고 git -C 에도 그 형태가 넘어간다.
    Some(s.trim_start_matches("//?/").to_string())
}

/// 폴더 고르기. 콜백 API + 채널로 받는다 — `blocking_pick_folder` 를 GUI
/// 스레드에서 부르면 그대로 멈춘다.
#[tauri::command]
pub async fn fs_pick(app: AppHandle) -> Option<String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog().file().pick_folder(move |p| {
        let _ = tx.send(p);
    });
    let picked = rx.recv().ok().flatten()?;
    Some(picked.into_path().ok()?.to_string_lossy().replace('\\', "/"))
}

/// 폴더 없이 연 대화창(`cwd` 빈 값)이 실제로 도는 자리. claude_chat.rs 가 그 칸의 claude 를 홈에서 띄우므로,
/// 같은 대화를 터미널로 옮길 때도 홈에서 연다 — 셸은 폴더를 안 주면 앱 프로세스의 폴더(대개 exe 옆)에서 뜬다.
#[tauri::command]
pub fn home_dir() -> Option<String> {
    std::env::var("USERPROFILE").ok().map(|p| p.replace('\\', "/"))
}

#[derive(serde::Serialize)]
pub struct Dirs {
    parent: Option<String>,
    children: Vec<String>,
}

/// 대화창의 폴더 칩에서 한 단계 위(`..`)와 바로 아래 폴더들. 고르기 상자를 열지 않고 옮겨 다니게 하려는 것이다.
/// 숨은 폴더(`.git`·`$RECYCLE.BIN` 따위)는 뺀다 — 들어갈 일이 없는데 목록 맨 위를 차지한다.
/// 빈 경로는 홈이다(새 대화를 폴더 없이 연 칸).
#[tauri::command]
pub fn fs_dirs(path: String) -> Result<Dirs, String> {
    let dir = if path.is_empty() {
        std::path::PathBuf::from(std::env::var("USERPROFILE").map_err(|e| e.to_string())?)
    } else {
        std::path::PathBuf::from(&path)
    };
    let slash = |p: &std::path::Path| p.to_string_lossy().replace('\\', "/");
    let mut children: Vec<String> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter(|e| !e.file_name().to_string_lossy().starts_with(['.', '$']))
        .map(|e| slash(&e.path()))
        .collect();
    children.sort_by_key(|p| p.to_lowercase());
    Ok(Dirs { parent: dir.parent().map(slash), children })
}

#[derive(serde::Serialize, Default)]
pub struct GitInfo {
    branch: String,
    ahead: u32,
    behind: u32,
    /// 레포 루트 기준 상대 경로 -> 한 글자 상태(M/A/D/R/?).
    files: HashMap<String, String>,
}

fn git(root: &str, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C").arg(root).args(args);
    // 이게 없으면 창 없는 릴리스 빌드에서 git 을 부를 때마다 콘솔 창이 번쩍인다.
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

#[tauri::command]
pub fn git_status(root: String) -> GitInfo {
    let mut info = GitInfo::default();
    let Some(text) = git(&root, &["status", "-b", "--porcelain"]) else {
        return info; // git 레포가 아니면 조용히 빈 값 — 오류로 띄울 일이 아니다.
    };

    for line in text.lines() {
        if let Some(head) = line.strip_prefix("## ") {
            // "main...origin/main [ahead 2, behind 1]" 또는 "main"
            info.branch = head
                .split_once("...")
                .map(|(b, _)| b)
                .unwrap_or(head)
                .split(' ')
                .next()
                .unwrap_or("")
                .to_string();
            if let Some(rest) = head.split_once('[').map(|(_, r)| r) {
                info.ahead = pick_num(rest, "ahead ");
                info.behind = pick_num(rest, "behind ");
            }
            continue;
        }
        if line.len() < 4 {
            continue;
        }
        let (code, path) = line.split_at(3);
        // 이름이 바뀐 항목은 "old -> new" 로 온다. 지금 있는 쪽만 표시한다.
        let path = path.rsplit(" -> ").next().unwrap_or(path);
        let path = path.trim().trim_matches('"').replace('\\', "/");
        let mark = if code.contains('?') {
            "?"
        } else if code.contains('A') {
            "A"
        } else if code.contains('D') {
            "D"
        } else if code.contains('R') {
            "R"
        } else {
            "M"
        };
        info.files.insert(path, mark.to_string());
    }
    info
}

fn pick_num(s: &str, key: &str) -> u32 {
    s.split_once(key)
        .and_then(|(_, r)| {
            r.chars()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .parse()
                .ok()
        })
        .unwrap_or(0)
}

// ── 세션 ─────────────────────────────────────────────────────────
//
// 배치와 연 폴더만 저장한다. PTY 는 되살리지 않는다 — 프로세스는 앱과 함께
// 죽었고, 죽은 셸을 흉내 낸 화면을 복원하면 사용자가 살아 있다고 믿는다.
// 복원되는 것은 "어떻게 나눠 놓고 어디서 일하고 있었나"까지다.

/// 검증이 쓸 다른 자리. `CHIISPACE_STATE` 가 있으면 그 파일을 세션으로 삼는다.
///
/// 복원을 확인하려면 "이 칸이 무엇을 돌리고 있었나"를 꾸며 넣어야 하는데, 그 자리가
/// 사용자가 실제로 쓰는 파일 하나뿐이면 **검증이 곧 덮어쓰기**가 된다. 실제로 없는
/// 대화 id 하나가 그렇게 들어가 눌러앉았고, 그 칸은 켤 때마다 빈 새 대화로 떴다 —
/// 저장이 그 값을 그대로 다시 쓰므로 사용자 손으로는 빠져나올 길이 없다. 검증은
/// 임시 파일을 주고 돌리면 사용자 상태에 닿지 않는다.
fn probe_state_file() -> Option<std::path::PathBuf> {
    let p = std::path::PathBuf::from(std::env::var("CHIISPACE_STATE").ok()?);
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    Some(p)
}

pub(crate) fn state_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    if let Some(p) = probe_state_file() {
        return Some(p);
    }
    use tauri::Manager;
    let dir = app.path().app_config_dir().ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir.join("session.json"))
}

#[tauri::command]
pub fn state_save(app: AppHandle, json: String) {
    if let Some(p) = state_file(&app) {
        save_session(&p, &json, &LAST_SAVED);
    }
}

/// 마지막으로 쓴 세션. 웹뷰는 칸 폴링을 따라 바뀐 것이 없어도 1초에 한 번꼴로 저장을 부른다. 그때마다 다시 쓰면 디스크에
/// 다 내려가지 않은 판이 늘 하나 떠 있어, 전원이 나가는 순간 파일이 깨질 틈이 늘 열려 있다(12월 6일 노트북이 절전 중 꺼진 뒤
/// 세션이 통째로 날아갔다). 쓰는 동안 잠금을 쥔다 — 두 저장이 겹치면 같은 `.saving` 에 섞여 쓴다.
static LAST_SAVED: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// 세션 백업을 새로 뜨는 간격. 세션 파일이 어떻게든 깨지면 많아야 이만큼 전의 배치로 켜진다.
const BACKUP_EVERY: std::time::Duration = std::time::Duration::from_secs(10 * 60);

fn beside(p: &std::path::Path, suffix: &str) -> std::path::PathBuf {
    let mut name = p.file_name().unwrap_or_default().to_os_string();
    name.push(suffix);
    p.with_file_name(name)
}

fn save_session(p: &std::path::Path, json: &str, last: &std::sync::Mutex<Option<String>>) {
    let mut last = last.lock().unwrap_or_else(|e| e.into_inner());
    if last.as_deref() == Some(json) {
        return;
    }
    if write_whole(p, json.as_bytes()).is_err() {
        return;
    }
    *last = Some(json.to_string());
    let bak = beside(p, ".bak");
    let age = std::fs::metadata(&bak).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
    if age.map_or(true, |a| a >= BACKUP_EVERY) {
        let _ = write_whole(&bak, json.as_bytes());
    }
}

fn is_session(s: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(s).is_ok_and(|v| v.is_object())
}

/// 깨진 세션 파일(전원이 나가 비거나 0 으로 채워진 것)은 옆에 치워 두고 백업을 읽는다. 깨진 것을 그대로 넘기면 웹뷰는
/// 기본 배치로 켜고, 그 첫 저장이 깨진 파일을 덮어 무엇이 있었는지 볼 길도 없어진다.
/// 세션 파일도 백업도 아예 없을 때만 `None` 과 함께 거기 없었다고 알린다(옛 이름 자리를 읽어도 되는 때).
fn load_session(p: &std::path::Path) -> (Option<String>, bool) {
    let bak = beside(p, ".bak");
    let existed = p.exists() || bak.exists();
    if let Ok(bytes) = std::fs::read(p) {
        match String::from_utf8(bytes) {
            Ok(s) if is_session(&s) => return (Some(s), true),
            _ => {
                let when = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_or(0, |d| d.as_secs());
                let _ = std::fs::rename(p, beside(p, &format!(".broken-{when}")));
            }
        }
    }
    (std::fs::read_to_string(&bak).ok().filter(|s| is_session(s)), existed)
}

/// 옆 파일에 다 쓴 뒤 이름을 바꿔 통째로 갈아 끼운다. 그대로 덮어쓰면 쓰는 도중에 읽는 쪽(켤 때의 앱·검증)이 빈 파일이나
/// 반쪽을 보고, 그 사이 앱이 꺼지면 탭·짝지은 기기가 통째로 사라진다. 이름 바꾸기가 막히면(백신이 잠깐 쥐는 등) 그대로 덮어쓴다.
/// 이름을 바꾸기 전에 내용을 디스크까지 내린다 — 안 내리면 전원이 나갈 때 NTFS 가 이름 바꾸기만 살리고 내용은 비운 채 남긴다.
pub(crate) fn write_whole(path: &std::path::Path, data: &[u8]) -> std::io::Result<()> {
    fn synced(p: &std::path::Path, data: &[u8]) -> std::io::Result<()> {
        use std::io::Write;
        let mut f = std::fs::File::create(p)?;
        f.write_all(data)?;
        f.sync_all()
    }
    let tmp = beside(path, ".saving");
    if synced(&tmp, data).is_ok() && std::fs::rename(&tmp, path).is_ok() {
        return Ok(());
    }
    let _ = std::fs::remove_file(&tmp);
    synced(path, data)
}

/// 이름이 chiispace 가 되기 전에 쓰던 자리.
///
/// Tauri 는 설정 폴더를 `identifier` 로 잡는다. 그래서 이름을 바꾸는 순간 앱은 빈
/// 새 폴더를 보게 되고, 사용자에게는 **쓰던 탭과 배치가 통째로 사라진 것**으로 보인다.
/// 새 자리에 아무것도 없을 때만 옛 자리를 읽어 준다. 쓰기는 늘 새 자리로 하므로
/// 한 번 켜고 저장이 한 번 돌면 저절로 옮겨진다.
fn legacy_state_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    // 검증용 자리를 줬으면 옛 자리도 보지 않는다. 꾸며 넣은 파일이 비어 있을 때
    // 사용자 것을 읽어 오면 그 상태로 저장까지 돌아 검증이 다시 사용자에게 샌다.
    if probe_state_file().is_some() {
        return None;
    }
    use tauri::Manager;
    let dir = app.path().app_config_dir().ok()?;
    Some(dir.parent()?.join("com.sehyun.kasaspace").join("session.json"))
}

#[tauri::command]
pub fn state_load(app: AppHandle) -> Option<String> {
    if let Some(p) = state_file(&app) {
        let (s, existed) = load_session(&p);
        if s.is_some() || existed {
            return s;
        }
    }
    std::fs::read_to_string(legacy_state_file(&app)?).ok()
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_saved_file_is_replaced_whole_and_leaves_nothing_beside_it() {
        let dir = std::env::temp_dir().join(format!("chiispace-write-whole-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("session.json");
        std::fs::write(&p, "{\"old\":true,\"long\":\"xxxxxxxxxxxxxxxx\"}").unwrap();
        super::write_whole(&p, b"{\"new\":1}").unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "{\"new\":1}");
        // 처음 쓰는 파일도 된다.
        let q = dir.join("remote.json");
        super::write_whole(&q, b"{}").unwrap();
        assert_eq!(std::fs::read_to_string(&q).unwrap(), "{}");
        let names: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names.len(), 2, "옆에 남은 파일: {names:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn scratch(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("chiispace-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_session_broken_by_power_loss_is_set_aside_and_the_backup_opens() {
        let dir = scratch("broken-session");
        let p = dir.join("session.json");
        // 전원이 나간 뒤 NTFS 가 남기는 모양 — 길이는 그대로, 내용은 0
        std::fs::write(&p, vec![0u8; 480]).unwrap();
        std::fs::write(dir.join("session.json.bak"), "{\"tabs\":[]}").unwrap();
        let (s, existed) = super::load_session(&p);
        assert_eq!(s.as_deref(), Some("{\"tabs\":[]}"));
        assert!(existed);
        assert!(!p.exists(), "깨진 파일이 제자리에 남으면 첫 저장이 덮는다");
        let aside = std::fs::read_dir(&dir).unwrap().flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("session.json.broken-")).count();
        assert_eq!(aside, 1);

        // 백업도 없으면 빈 채로 켜되, 옛 이름 자리로 넘어가지 않게 있었다고 알린다
        std::fs::write(&p, "").unwrap();
        std::fs::remove_file(dir.join("session.json.bak")).unwrap();
        assert_eq!(super::load_session(&p), (None, true));
        // 처음 켜는 PC
        let fresh = dir.join("none").join("session.json");
        assert_eq!(super::load_session(&fresh), (None, false));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_same_session_is_not_written_again_and_the_backup_lags() {
        let dir = scratch("save-session");
        let p = dir.join("session.json");
        let bak = dir.join("session.json.bak");
        let last = std::sync::Mutex::new(None);
        super::save_session(&p, "{\"n\":1}", &last);
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "{\"n\":1}");
        assert_eq!(std::fs::read_to_string(&bak).unwrap(), "{\"n\":1}");
        // 같은 내용이면 파일에 손대지 않는다 — 바깥에서 바꿔 둔 것이 그대로 남는다
        std::fs::write(&p, "{\"outside\":true}").unwrap();
        super::save_session(&p, "{\"n\":1}", &last);
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "{\"outside\":true}");
        // 바뀌면 쓰고, 백업은 10분이 지나기 전엔 앞의 것 그대로
        super::save_session(&p, "{\"n\":2}", &last);
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "{\"n\":2}");
        assert_eq!(std::fs::read_to_string(&bak).unwrap(), "{\"n\":1}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
