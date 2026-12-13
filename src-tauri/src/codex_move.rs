//! Codex rollouts keep their native location and contents across PCs.
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::Value;

use crate::session_move::{relation, uuid_shaped, Relation};

pub fn home() -> Result<PathBuf, String> {
    std::env::var_os("CODEX_HOME").filter(|p| !p.is_empty()).map(PathBuf::from)
        .or_else(|| std::env::var_os("USERPROFILE").map(|p| PathBuf::from(p).join(".codex")))
        .ok_or_else(|| "Codex 상태 폴더를 찾을 수 없다".into())
}

fn digits(part: &str, width: usize, min: u32, max: u32) -> bool {
    part.len() == width && part.bytes().all(|b| b.is_ascii_digit())
        && part.parse::<u32>().is_ok_and(|n| (min..=max).contains(&n))
}

fn filename(name: &str) -> Option<(&str, &str)> {
    let (stamp, id) = name.strip_prefix("rollout-")?.strip_suffix(".jsonl")?.split_at_checked(19)?;
    let id = id.strip_prefix('-')?;
    if !uuid_shaped(id) { return None; }
    let (date, time) = stamp.split_once('T')?;
    let [h, m, s]: [&str; 3] = time.split('-').collect::<Vec<_>>().try_into().ok()?;
    (digits(h, 2, 0, 23) && digits(m, 2, 0, 59) && digits(s, 2, 0, 59)).then_some((date, id))
}

fn thread_id(rel: &str) -> Option<&str> {
    let ["sessions", year, month, day, name]: [&str; 5] = rel.split('/').collect::<Vec<_>>().try_into().ok()? else { return None; };
    let (date, id) = filename(name)?;
    (digits(year, 4, 1, 9999) && digits(month, 2, 1, 12) && digits(day, 2, 1, 31)
        && date == format!("{year}-{month}-{day}")).then_some(id)
}

fn normal_dir(home: &Path, dir: &Path) -> Result<bool, String> {
    match fs::canonicalize(dir) {
        Ok(real) if real == dir && real.starts_with(home) => Ok(real.is_dir()),
        Ok(_) => Err("Codex 대화 폴더가 다른 위치를 가리킨다".into()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

fn scan(home: &Path, dir: &Path, depth: usize, ids: &HashSet<&str>, found: &mut HashMap<String, PathBuf>) -> Result<(), String> {
    if !normal_dir(home, dir)? { return Ok(()); }
    for file in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let file = file.map_err(|e| e.to_string())?;
        let name = file.file_name();
        let Some(name) = name.to_str() else { continue; };
        let kind = file.file_type().map_err(|e| e.to_string())?;
        if depth > 0 {
            let date = match depth { 3 => digits(name, 4, 1, 9999), 2 => digits(name, 2, 1, 12), _ => digits(name, 2, 1, 31) };
            if date && kind.is_dir() { scan(home, &file.path(), depth - 1, ids, found)?; }
            continue;
        }
        let file_path = file.path();
        let local = file_path.strip_prefix(home).map_err(|e| e.to_string())?.to_string_lossy().replace('\\', "/");
        let Some(id) = thread_id(&local) else { continue; };
        if !ids.contains(id) { continue; }
        if !kind.is_file() || fs::canonicalize(&file_path).map_err(|e| e.to_string())? != file_path {
            return Err("Codex 대화 파일이 다른 위치를 가리킨다".into());
        }
        if found.insert(id.into(), file_path).is_some() {
            return Err("Codex에 같은 ID의 대화 파일이 여러 개 있다".into());
        }
    }
    Ok(())
}

fn find(home: &Path, ids: &HashSet<&str>) -> Result<HashMap<String, PathBuf>, String> {
    let mut found = HashMap::new();
    scan(home, &home.join("sessions"), 3, ids, &mut found)?;
    let archive = home.join("archived_sessions");
    if normal_dir(home, &archive)? {
        for entry in fs::read_dir(archive).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            if filename(&entry.file_name().to_string_lossy()).is_some_and(|(_, id)| ids.contains(id)) {
                return Err("보관된 Codex 대화가 있다 — 보관을 풀고 다시 이사해 줘".into());
            }
        }
    }
    Ok(found)
}

pub fn files(home: &Path, root: &str, children: &[String]) -> Result<Vec<(PathBuf, String)>, String> {
    let home = fs::canonicalize(home).map_err(|e| e.to_string())?;
    let ids = std::iter::once(root).chain(children.iter().map(String::as_str)).collect();
    let paths = find(&home, &ids)?;
    if !paths.contains_key(root) { return Err("옮길 Codex 대화 파일이 아직 없다".into()); }
    paths.into_values().map(|p| {
        let rel = p.strip_prefix(&home).map_err(|e| e.to_string())?.to_string_lossy().replace('\\', "/");
        Ok((p, rel))
    }).collect()
}

pub fn validate(files: &[(String, Vec<u8>)], root: &str) -> Result<(), String> {
    let mut ids = HashMap::new();
    for (rel, bytes) in files {
        let id = thread_id(rel).ok_or("받을 수 없는 Codex 파일 자리다")?;
        let first = bytes.split(|b| *b == b'\n').next().unwrap_or_default();
        let meta: Value = serde_json::from_slice(first).map_err(|_| "Codex 대화 파일 첫 줄을 읽지 못했다")?;
        if meta["type"] != "session_meta" || meta["payload"]["id"] != id || !bytes.ends_with(b"\n") {
            return Err("Codex 대화 파일이 잘렸거나 ID가 다르다".into());
        }
        let parent = meta["payload"]["source"]["subagent"]["thread_spawn"]["parent_thread_id"].as_str().map(str::to_owned);
        if ids.insert(id, parent).is_some() { return Err("꾸러미에 같은 Codex 대화가 여러 개 있다".into()); }
    }
    if !ids.contains_key(root) { return Err("꾸러미에 Codex 본 대화가 없다".into()); }
    for id in ids.keys() {
        let mut id = *id;
        let mut visited = HashSet::new();
        while id != root {
            if !visited.insert(id) { return Err("Codex 서브에이전트의 부모 정보가 잘못됐다".into()); }
            id = ids.get(id).and_then(Option::as_deref).ok_or("본 대화에서 부른 Codex 서브에이전트만 옮길 수 있다")?;
        }
    }
    Ok(())
}

pub fn safe_rel(rel: &str) -> bool { thread_id(rel).is_some() }

fn ensure_dir(home: &Path, dir: &Path) -> Result<(), String> {
    if normal_dir(home, dir)? { return Ok(()); }
    let parent = dir.parent().filter(|p| p.starts_with(home)).ok_or("Codex 대화 폴더를 만들 위치가 없다")?;
    ensure_dir(home, parent)?;
    match fs::create_dir(dir) {
        Ok(()) => {},
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {},
        Err(e) => return Err(e.to_string()),
    }
    normal_dir(home, dir)?.then_some(()).ok_or_else(|| "Codex 대화 위치가 폴더가 아니다".into())
}

fn publication_lock(home: &Path) -> Result<(PathBuf, File), String> {
    let dir = home.join("thread-writer-locks");
    ensure_dir(home, &dir)?;
    // Codex holds this coordination lock while claiming a writer. Holding it through publication
    // keeps a CLI on the receiving PC from opening a rollout between the check and replacement.
    let file = OpenOptions::new().read(true).write(true).create(true).truncate(false)
        .open(dir.join(".coordination.lock")).map_err(|e| e.to_string())?;
    file.try_lock().map_err(|e| format!("Codex가 대화를 여는 중이야. 잠시 뒤 다시 받아 줘 — {e}"))?;
    Ok((dir, file))
}

fn check_writer(dir: &Path, id: &str) -> Result<(), String> {
    match OpenOptions::new().read(true).write(true).open(dir.join(format!("{id}.lock"))) {
        Ok(file) => file.try_lock().map_err(|_| "받는 PC에서 같은 Codex 대화가 열려 있어. 그 칸을 닫고 다시 받아 줘".into()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn compare(here: Option<&PathBuf>, incoming: &[u8], max_bytes: u64) -> Result<Relation, String> {
    let Some(path) = here else { return Ok(Relation::New); };
    let mut data = Vec::new();
    File::open(path).and_then(|f| f.take(max_bytes + 1).read_to_end(&mut data)).map_err(|e| e.to_string())?;
    if data.len() as u64 > max_bytes { return Ok(Relation::Ahead); }
    Ok(relation(Some(&data), incoming))
}

fn inspect(home: &Path, root: &str, files: &[(String, Vec<u8>)], max_bytes: u64) -> Result<(Relation, Vec<(PathBuf, Relation)>), String> {
    let ids = files.iter().map(|(path, _)| thread_id(path).unwrap()).collect();
    let existing = find(home, &ids)?;
    let mut plans = Vec::with_capacity(files.len());
    let mut root_relation = Relation::New;
    for (path, data) in files {
        let id = thread_id(path).unwrap();
        let present = existing.get(id);
        let rel = compare(present, data, max_bytes)?;
        if id == root { root_relation = rel; }
        plans.push((present.cloned().unwrap_or_else(|| home.join(path.replace('/', std::path::MAIN_SEPARATOR_STR))), rel));
    }
    let combined = if plans.iter().any(|(_, r)| *r == Relation::Split) { Relation::Split }
        else if plans.iter().any(|(_, r)| *r == Relation::Ahead) { Relation::Ahead }
        else if root_relation == Relation::Same && plans.iter().any(|(_, r)| *r != Relation::Same) { Relation::Behind }
        else { root_relation };
    Ok((combined, plans))
}

pub fn inspect_relation(home: &Path, root: &str, files: &[(String, Vec<u8>)], max_bytes: u64) -> Result<Relation, String> {
    let home = match fs::canonicalize(home) {
        Ok(path) => path,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Relation::New),
        Err(e) => return Err(e.to_string()),
    };
    Ok(inspect(&home, root, files, max_bytes)?.0)
}

fn publish(path: &Path, data: &[u8], before: Relation) -> Result<(), String> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let serial = NEXT.fetch_add(1, Ordering::Relaxed);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis();
    let suffix = format!("{now}-{}-{serial}", std::process::id());
    if before == Relation::Split {
        let mut from = File::open(path).map_err(|e| e.to_string())?;
        let mut to = OpenOptions::new().write(true).create_new(true).open(path.with_extension(format!("jsonl.before-move-{suffix}")))
            .map_err(|e| e.to_string())?;
        io::copy(&mut from, &mut to).and_then(|_| to.sync_all()).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension(format!("chiispace-move-{suffix}"));
    let mut file = OpenOptions::new().write(true).create_new(true).open(&tmp).map_err(|e| e.to_string())?;
    let wrote = file.write_all(data).and_then(|_| file.sync_all());
    drop(file);
    let result = wrote.and_then(|_| fs::rename(&tmp, path));
    if result.is_err() { let _ = fs::remove_file(&tmp); }
    result.map_err(|e| format!("Codex 대화를 저장하지 못했다 — {e}"))
}

pub fn receive(home: &Path, root: &str, files: &[(String, Vec<u8>)], expected: Relation, max_bytes: u64) -> Result<Relation, String> {
    fs::create_dir_all(home).map_err(|e| e.to_string())?;
    let home = fs::canonicalize(home).map_err(|e| e.to_string())?;
    let (lock_dir, _coordination) = publication_lock(&home)?;
    check_writer(&lock_dir, root)?;
    let (relation, plans) = inspect(&home, root, files, max_bytes)?;
    if relation != expected && matches!(relation, Relation::Ahead | Relation::Split) {
        return Err("받는 PC의 Codex 대화가 바뀌었다. 다시 보내면 현재 상태를 보고 받을 수 있어".into());
    }
    let mut changes = Vec::new();
    for ((name, data), (path, before)) in files.iter().zip(plans) {
        if matches!(before, Relation::Same | Relation::Ahead) { continue; }
        let id = thread_id(name).unwrap();
        if id != root { check_writer(&lock_dir, id)?; }
        ensure_dir(&home, path.parent().ok_or("Codex 대화 폴더가 없다")?)?;
        changes.push((id == root, path, before, data));
    }
    changes.sort_by_key(|(is_root, ..)| *is_root);
    for (_, path, before, data) in changes { publish(&path, data, before)?; }
    Ok(relation)
}

#[cfg(test)]
mod tests {
    use super::*;
    const ROOT: &str = "aaaaaaaa-0000-7000-8000-000000000000";
    const CHILD: &str = "bbbbbbbb-0000-7000-8000-000000000000";

    fn rollout(id: &str, parent: Option<&str>, suffix: &str) -> (String, Vec<u8>) {
        let source = parent.map(|id| serde_json::json!({"subagent":{"thread_spawn":{"parent_thread_id":id}}}));
        let meta = serde_json::json!({"type":"session_meta","payload":{"id":id,"source":source}});
        (format!("sessions/2026/12/13/rollout-2026-12-13T20-30-40-{id}.jsonl"), format!("{meta}\n{suffix}").into_bytes())
    }

    #[test]
    fn codex_move_only_accepts_a_rollout_and_its_descendants() {
        let root = rollout(ROOT, None, "");
        assert!(safe_rel(&root.0));
        assert!(!safe_rel(&root.0.replace("/12/13/", "/../13/")));
        assert!(!safe_rel(&root.0.replace("/12/13/", "/12/14/")));
        assert!(!safe_rel(&root.0.replace('/', "\\")));
        assert!(validate(&[root.clone(), rollout(CHILD, Some(ROOT), "")], ROOT).is_ok());
        assert!(validate(&[root.clone(), rollout(CHILD, None, "")], ROOT).is_err());
        assert!(validate(&[root.clone(), rollout(CHILD, Some(CHILD), "")], ROOT).is_err());
        assert!(validate(&[root.clone(), root], ROOT).is_err());
    }

    #[test]
    fn codex_move_preserves_ahead_and_rejects_an_active_writer() {
        let root = std::env::temp_dir().join(format!("chiispace-codex-move-test-{:x}", getrandom::u64().unwrap()));
        fs::create_dir(&root).unwrap();
        let first = rollout(ROOT, None, "{\"marker\":1}\n");
        let next = rollout(ROOT, None, "{\"marker\":1}\n{\"marker\":2}\n");
        let child = rollout(CHILD, Some(ROOT), "");
        assert_eq!(receive(&root, ROOT, &[first.clone(), child.clone()], Relation::New, 10000).unwrap(), Relation::New);
        assert_eq!(inspect_relation(&root, ROOT, &[next.clone(), child.clone()], 10000).unwrap(), Relation::Behind);
        let writer = OpenOptions::new().read(true).write(true).create_new(true)
            .open(root.join("thread-writer-locks").join(format!("{ROOT}.lock"))).unwrap();
        writer.try_lock().unwrap();
        assert!(receive(&root, ROOT, &[next.clone(), child.clone()], Relation::Behind, 10000).is_err());
        drop(writer);
        assert_eq!(receive(&root, ROOT, &[next.clone(), child], Relation::Behind, 10000).unwrap(), Relation::Behind);
        assert_eq!(receive(&root, ROOT, &[first], Relation::Ahead, 10000).unwrap(), Relation::Ahead);
        assert_eq!(fs::read(root.join(next.0)).unwrap(), next.1);
    }
}
