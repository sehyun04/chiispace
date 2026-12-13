//! 새 대화 칸은 로컬 app-server의 stdio만 쓴다. 기존 PTY·훅 연결과 실행 수명을 공유하지 않는다.
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{atomic::{AtomicU64, Ordering}, mpsc, Arc, Condvar, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

struct PendingRequest {
    method: String,
    sender: mpsc::Sender<Result<Value, String>>,
}
type Pending = Arc<Mutex<HashMap<String, PendingRequest>>>;
#[derive(Default)]
pub struct CodexStreams(Mutex<Processes>);

#[derive(Default)]
struct Processes {
    running: HashMap<String, Proc>,
    leaving: HashMap<String, Arc<Leaving>>,
}
impl Processes {
    fn retire(&mut self, id: &str, run: &str) -> Option<(Proc, Arc<Leaving>)> {
        if self.running.get(id)?.run != run { return None; }
        let proc = self.running.remove(id)?;
        let leaving = Arc::new(Leaving::default());
        self.leaving.insert(id.to_owned(), leaving.clone());
        Some((proc, leaving))
    }
}

#[derive(Default)]
struct Leaving { result: Mutex<Option<Result<(), String>>>, signal: Condvar }
impl Leaving {
    fn finish(&self, result: Result<(), String>) {
        *self.result.lock().unwrap() = Some(result);
        self.signal.notify_all();
    }
    fn wait(&self, limit: Duration) -> Result<(), String> {
        let result = self.result.lock().unwrap();
        let (result, _) = self.signal.wait_timeout_while(result, limit, |r| r.is_none()).unwrap();
        result.clone().unwrap_or_else(|| Err("이전 Codex 연결이 종료되는 중이다. 잠시 뒤 다시 연결해 줘".into()))
    }
}
struct Proc {
    run: String,
    stdin: ChildStdin,
    child: Child,
    pending: Pending,
    scope: Arc<Mutex<ThreadScope>>,
    job: Job,
}
static NEXT: AtomicU64 = AtomicU64::new(1);

// npm 실행기 밑의 네이티브 프로세스도 앱 종료와 함께 내려가야 한다.
struct Job(#[cfg(windows)] windows_sys::Win32::Foundation::HANDLE);
unsafe impl Send for Job {}
impl Job {
    fn attach(child: &Child) -> Result<Self, String> {
        #[cfg(windows)] unsafe {
            use std::os::windows::io::AsRawHandle;
            use windows_sys::Win32::{Foundation::CloseHandle, System::JobObjects::*};
            let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if handle.is_null() { return Err("Codex 실행 수명을 준비하지 못했다".into()); }
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(handle, JobObjectExtendedLimitInformation, &limits as *const _ as _, std::mem::size_of_val(&limits) as u32) == 0
                || AssignProcessToJobObject(handle, child.as_raw_handle() as _) == 0 {
                CloseHandle(handle);
                return Err(format!("Codex 실행 수명 연결 실패: {}", std::io::Error::last_os_error()));
            }
            Ok(Self(handle))
        }
        #[cfg(not(windows))] { let _ = child; Ok(Self()) }
    }

    #[cfg(windows)]
    fn wait_empty(&self, grace: Duration) -> std::io::Result<bool> {
        use windows_sys::Win32::System::JobObjects::*;
        let until = Instant::now() + grace;
        loop {
            let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = unsafe { std::mem::zeroed() };
            let ok = unsafe { QueryInformationJobObject(self.0, JobObjectBasicAccountingInformation,
                (&mut info as *mut JOBOBJECT_BASIC_ACCOUNTING_INFORMATION).cast(),
                std::mem::size_of_val(&info) as u32, std::ptr::null_mut()) };
            if ok == 0 { return Err(std::io::Error::last_os_error()); }
            if info.ActiveProcesses == 0 { return Ok(true); }
            if Instant::now() >= until { return Ok(false); }
            std::thread::sleep(Duration::from_millis(25));
        }
    }

    fn shutdown(&self, child: &mut Child, grace: Duration) -> std::io::Result<()> {
        #[cfg(windows)] {
            // npm 실행기가 먼저 내려가도 실제 writer가 포함된 Job이 비어야 잠금이 풀린다.
            if !self.wait_empty(grace)? {
                use windows_sys::Win32::System::JobObjects::TerminateJobObject;
                if unsafe { TerminateJobObject(self.0, 1) } == 0 { return Err(std::io::Error::last_os_error()); }
                if !self.wait_empty(Duration::from_secs(5))? {
                    return Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "Codex processes still active"));
                }
            }
        }
        #[cfg(not(windows))] {
            let until = Instant::now() + grace;
            while Instant::now() < until && child.try_wait()?.is_none() {
                std::thread::sleep(Duration::from_millis(25));
            }
            if child.try_wait()?.is_none() { child.kill()?; }
        }
        child.wait()?;
        Ok(())
    }
}
impl Drop for Job {
    fn drop(&mut self) {
        #[cfg(windows)] unsafe { windows_sys::Win32::Foundation::CloseHandle(self.0); }
    }
}
#[derive(Clone, Serialize)]
struct Event<'a> { id: &'a str, run: &'a str, seq: u64, message: &'a Value }

fn emit_stream(app: &AppHandle, id: &str, run: &str, phone_root: Option<&str>, message: Value) {
    let seq = NEXT.fetch_add(1, Ordering::Relaxed);
    let _ = app.emit("codex:stream", Event { id, run, seq, message: &message });
    if let Some(root) = phone_root {
        crate::remote::codex_event(app, id, root, run, seq, &message);
    }
}

pub(crate) fn phone_connection(app: &AppHandle, id: &str, session: &str) -> Option<(String, usize)> {
    let streams = app.state::<CodexStreams>();
    let processes = streams.0.lock().unwrap();
    let proc = processes.running.get(id)?;
    let scope = proc.scope.lock().unwrap();
    (scope.root.as_deref() == Some(session)).then(|| (proc.run.clone(), scope.questions.len()))
}

pub(crate) fn move_children(app: &AppHandle, pane: &str, run: &str, session: &str) -> Result<Vec<String>, String> {
    let streams = app.state::<CodexStreams>();
    let mut processes = streams.0.lock().unwrap();
    let proc = current(&mut processes.running, pane, run)?;
    let scope = proc.scope.lock().unwrap();
    if scope.root.as_deref() != Some(session) || !scope.questions.is_empty() {
        return Err("현재 Codex 대화가 바뀌었거나 답을 기다리고 있어".into());
    }
    Ok(scope.readable.keys().cloned().collect())
}

fn write(proc: &mut Proc, value: &Value) -> Result<(), String> {
    let mut bytes = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    bytes.push(b'\n');
    proc.stdin.write_all(&bytes).and_then(|_| proc.stdin.flush()).map_err(|e| format!("Codex에 보내지 못했다: {e}"))
}
// 목록 조회는 이 칸의 연결·스킬을 보여 주기만 한다. 설정·인증을 바꾸는 메서드는 열지 않는다.
fn permitted(method: &str) -> bool {
    matches!(method, "initialize" | "thread/start" | "thread/resume" | "thread/read" | "thread/list"
        | "thread/compact/start" | "turn/start" | "turn/steer" | "turn/interrupt"
        | "model/list" | "account/read" | "account/rateLimits/read" | "mcpServerStatus/list" | "skills/list")
}
fn current<'a>(map: &'a mut HashMap<String, Proc>, id: &str, run: &str) -> Result<&'a mut Proc, String> {
    map.get_mut(id).filter(|p| p.run == run).ok_or_else(|| "Codex 실행이 바뀌었거나 종료됐다".into())
}

fn record_children(message: &Value, root: Option<&str>, readable: &mut HashMap<String, String>) {
    let Some(root) = root else { return };
    let p = &message["params"];
    let thread = &p["thread"];
    let parent = thread["parentThreadId"].as_str()
        .or_else(|| thread["source"]["subAgent"]["thread_spawn"]["parent_thread_id"].as_str())
        .or_else(|| p["threadId"].as_str());
    if !parent.is_some_and(|p| p == root || readable.get(p).is_some_and(|r| r == root)) { return }
    let item = &p["item"];
    let ids: Vec<&str> = if message["method"] == "thread/started" {
        thread["id"].as_str().into_iter().collect()
    } else if matches!(message["method"].as_str(), Some("item/started" | "item/completed")) {
        match item["type"].as_str() {
            Some("collabAgentToolCall") => item["receiverThreadIds"].as_array().into_iter().flatten().filter_map(Value::as_str).collect(),
            Some("subAgentActivity") => item["agentThreadId"].as_str().into_iter().collect(),
            _ => vec![],
        }
    } else { vec![] };
    for child in ids { if child != root { readable.insert(child.into(), root.into()); } }
}

fn can_target(method: &str, target: &str, root: Option<&str>, readable: &HashMap<String, String>) -> bool {
    root == Some(target) || (method == "thread/read" && root.is_some_and(|r| readable.get(target).is_some_and(|v| v == r)))
}

#[derive(Default)]
struct ThreadScope {
    root: Option<String>,
    readable: HashMap<String, String>,
    questions: HashMap<String, Value>,
    settled: HashMap<String, HashSet<String>>,
    seen_requests: HashSet<String>,
}

#[derive(Debug, PartialEq, Eq)]
enum Incoming { Forward, Ignore, Reject }

impl ThreadScope {
    fn can_target(&self, method: &str, thread: &str) -> bool {
        can_target(method, thread, self.root.as_deref(), &self.readable)
    }

    fn phone_root(&self, message: &Value) -> Option<String> {
        let p = &message["params"];
        let target = match message["method"].as_str()? {
            "thread/started" => p["thread"]["parentThreadId"].as_str()
                .or_else(|| p["thread"]["source"]["subAgent"]["thread_spawn"]["parent_thread_id"].as_str()),
            "turn/started" | "turn/completed" | "thread/closed" | "item/started" | "item/completed"
            | "item/agentMessage/delta" | "item/reasoning/summaryTextDelta" | "item/commandExecution/outputDelta"
            | "item/commandExecution/requestApproval" | "item/fileChange/requestApproval"
            | "item/permissions/requestApproval" | "item/tool/requestUserInput" | "serverRequest/resolved" => p["threadId"].as_str(),
            _ => None,
        }?;
        if self.can_target("thread/read", target) { self.root.clone() } else { None }
    }

    fn sync_history(&mut self, method: &str, response: &Value) {
        let thread = &response["thread"];
        let Some(id) = thread["id"].as_str() else { return };
        if matches!(method, "thread/start" | "thread/resume") && self.root.as_deref() != Some(id) {
            // Request IDs belong to the connection. A late request from the previous thread must stay retired.
            *self = Self { root: Some(id.into()), seen_requests: std::mem::take(&mut self.seen_requests), ..Self::default() };
        }
        if !matches!(method, "thread/resume" | "thread/read") || !self.can_target("thread/read", id) { return }
        for turn in thread["turns"].as_array().into_iter().flatten() {
            if turn["status"].as_str().is_some_and(|s| s != "inProgress") {
                if let Some(turn_id) = turn["id"].as_str() { self.settle_turn(id, turn_id); }
            }
            for item in turn["items"].as_array().into_iter().flatten() {
                record_children(&json!({"method":"item/completed","params":{"threadId":id,"item":item}}), self.root.as_deref(), &mut self.readable);
            }
        }
    }

    fn settle_turn(&mut self, thread: &str, turn: &str) {
        self.settled.entry(thread.into()).or_default().insert(turn.into());
        self.questions.retain(|_, q| q["params"]["threadId"] != thread || q["params"]["turnId"] != turn);
    }

    fn observe(&mut self, message: &Value) -> Incoming {
        record_children(message, self.root.as_deref(), &mut self.readable);
        let p = &message["params"];
        let method = message["method"].as_str();
        if let Some(id) = message.get("id") {
            if !(id.is_string() || id.is_i64()) { return Incoming::Ignore }
            let key = id.to_string();
            if !self.seen_requests.insert(key.clone()) { return Incoming::Ignore }
            let (Some(thread), Some(turn)) = (p["threadId"].as_str(), p["turnId"].as_str()) else { return Incoming::Reject };
            if !self.can_target("thread/read", thread) || self.settled.get(thread).is_some_and(|turns| turns.contains(turn)) {
                return Incoming::Reject;
            }
            if !matches!(method, Some("item/commandExecution/requestApproval" | "item/fileChange/requestApproval"
                | "item/permissions/requestApproval" | "item/tool/requestUserInput")) { return Incoming::Reject }
            self.questions.insert(key, message.clone());
            return Incoming::Forward;
        }
        let Some(thread) = p["threadId"].as_str() else { return Incoming::Forward };
        match method {
            Some("serverRequest/resolved") => {
                let key = p["requestId"].to_string();
                if self.questions.get(&key).is_some_and(|q| q["params"]["threadId"] == thread) { self.questions.remove(&key); }
            }
            Some("turn/completed") if self.can_target("thread/read", thread) => {
                if let Some(turn) = p["turn"]["id"].as_str() {
                    self.settle_turn(thread, turn);
                }
            }
            Some("thread/closed") => self.questions.retain(|_, q| q["params"]["threadId"] != thread),
            _ => {}
        }
        Incoming::Forward
    }

    fn take_answer(&mut self, id: &Value, thread: &str, result: Option<&Value>) -> Result<(), String> {
        let key = id.to_string();
        let pending = self.questions.get(&key).ok_or("이미 끝났거나 찾을 수 없는 Codex 요청이다")?;
        if pending["params"]["threadId"] != thread || !self.can_target("thread/read", thread) {
            return Err("대화가 바뀐 Codex 요청이다".into());
        }
        if result.is_some_and(|r| !valid_result(pending, r)) { return Err("Codex가 요청한 선택과 답이 맞지 않는다".into()) }
        self.questions.remove(&key);
        Ok(())
    }
}

fn valid_result(question: &Value, result: &Value) -> bool {
    let params = &question["params"];
    match question["method"].as_str() {
        Some("item/commandExecution/requestApproval" | "item/fileChange/requestApproval") => {
            let decision = &result["decision"];
            let Some(choice @ ("accept" | "acceptForSession" | "decline" | "cancel")) = decision.as_str() else { return false };
            let offered = params["availableDecisions"].as_array().map_or(choice != "acceptForSession", |choices| choices.contains(decision));
            offered && result == &json!({"decision": choice})
        }
        Some("item/permissions/requestApproval") => {
            let permissions = &result["permissions"];
            permissions.as_object().is_some_and(|p| p.is_empty() || permissions == &params["permissions"])
                && result == &json!({"permissions": permissions, "scope": "turn"})
        }
        Some("item/tool/requestUserInput") => {
            let (Some(questions), Some(answers)) = (params["questions"].as_array(), result["answers"].as_object()) else { return false };
            result.as_object().is_some_and(|r| r.len() == 1) && questions.len() == answers.len() && questions.iter().all(|q| {
                q["id"].as_str().and_then(|id| answers.get(id)).is_some_and(|a| {
                    a.as_object().is_some_and(|a| a.len() == 1)
                        && a["answers"].as_array().is_some_and(|items| items.iter().all(Value::is_string))
                })
            })
        }
        _ => false,
    }
}

// 실행 중인 서버를 빼는 순간부터 종료를 기록해야 새 연결이 그 사이에 들어오지 않는다.
#[tauri::command]
pub async fn codex_stream_start(app: AppHandle, id: String, cwd: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let streams = app.state::<CodexStreams>();
        loop {
            let mut processes = streams.0.lock().unwrap();
            let Some(leaving) = processes.leaving.get(&id).cloned() else {
                return start(&app, id, cwd, &mut processes.running);
            };
            drop(processes);
            leaving.wait(Duration::from_secs(5))?;
        }
    }).await.map_err(|e| e.to_string())?
}

fn start(app: &AppHandle, id: String, cwd: String, map: &mut HashMap<String, Proc>) -> Result<String, String> {
    if map.contains_key(&id) { return Err("이 칸의 Codex가 이미 실행 중이다".into()); }
    let dir = if cwd.is_empty() { std::env::var("USERPROFILE").map_err(|e| e.to_string())? } else { cwd };
    if !std::path::Path::new(&dir).is_dir() { return Err("작업 폴더가 없다".into()); }
    let program = crate::launchers::program("codex").ok_or("설치된 Codex를 찾지 못했다")?;
    let mut cmd = Command::new(&program.exe);
    cmd.args(&program.args).args(["app-server", "--listen", "stdio://"])
        .current_dir(dir).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)] { use std::os::windows::process::CommandExt; cmd.creation_flags(0x0800_0000); }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let job = match Job::attach(&child) { Ok(j) => j, Err(e) => { let _ = child.kill(); let _ = child.wait(); return Err(e); } };
    let stdin = child.stdin.take().ok_or("Codex 입력이 없다")?;
    let stdout = child.stdout.take().ok_or("Codex 출력이 없다")?;
    let stderr = child.stderr.take().ok_or("Codex 오류 출력이 없다")?;
    let run = format!("codex-stream-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let pending: Pending = Arc::default();
    let scope = Arc::new(Mutex::new(ThreadScope::default()));
    let errors = Arc::new(Mutex::new(String::new()));
    let sink = errors.clone();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stderr);
        let mut buf = [0u8; 4096];
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 { break; }
            let mut tail = sink.lock().unwrap();
            tail.push_str(&String::from_utf8_lossy(&buf[..n]));
            *tail = tail.chars().rev().take(2000).collect::<String>().chars().rev().collect();
        }
    });
    map.insert(id.clone(), Proc { run: run.clone(), stdin, child, pending: pending.clone(), scope: scope.clone(), job });
    let token = run.clone();
    let app = app.clone();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) { Ok(0) | Err(_) => break, Ok(_) => {} }
            let Ok(message) = serde_json::from_str::<Value>(&line) else { continue };
            if message.get("method").is_none() {
                if let Some(key) = message.get("id").and_then(Value::as_str) {
                    let request = pending.lock().unwrap().remove(key);
                    if let Some(request) = request {
                        let answer = if let Some(e) = message.get("error") { Err(e["message"].as_str().unwrap_or("Codex 요청 실패").to_string()) }
                            else { Ok(message["result"].clone()) };
                        // 바로 다음 줄이 새 대화의 질문일 수 있어서, 웹뷰에 응답을 돌려주기 전에 범위를 바꾼다.
                        if let Ok(value) = &answer { scope.lock().unwrap().sync_history(&request.method, value); }
                        let _ = request.sender.send(answer);
                    }
                }
                continue;
            }
            let (incoming, phone_root) = {
                let mut scope = scope.lock().unwrap();
                let incoming = scope.observe(&message);
                let root = if incoming == Incoming::Forward { scope.phone_root(&message) } else { None };
                (incoming, root)
            };
            match incoming {
                Incoming::Forward => {
                    emit_stream(&app, &id, &token, phone_root.as_deref(), message);
                }
                Incoming::Reject => {
                    let state = app.state::<CodexStreams>();
                    let mut processes = state.0.lock().unwrap();
                    let Ok(proc) = current(&mut processes.running, &id, &token) else { break };
                    let reply = json!({"id":message["id"],"error":{"code":-32601,"message":"이 대화창에서 처리할 수 없는 Codex 요청"}});
                    if write(proc, &reply).is_err() { break }
                }
                Incoming::Ignore => {}
            }
        }
        for (_, request) in pending.lock().unwrap().drain() { let _ = request.sender.send(Err("Codex 연결이 종료됐다".into())); }
        let own = {
            let state = app.state::<CodexStreams>();
            let mut processes = state.0.lock().unwrap();
            processes.retire(&id, &token)
        };
        if let Some((proc, leaving)) = own {
            let code = reap(&app, &id, proc, &leaving, Duration::ZERO);
            let root = scope.lock().unwrap().root.clone();
            emit_stream(&app, &id, &token, root.as_deref(), json!({"method":"chiispace/exit", "params":{"code":code,"error":errors.lock().unwrap().clone()}}));
        }
    });
    Ok(run)
}

#[tauri::command]
pub async fn codex_stream_request(app: AppHandle, id: String, run: String, method: String, params: Value) -> Result<Value, String> {
    if !permitted(&method) { return Err("지원하지 않는 Codex 요청".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let key = format!("request-{}", NEXT.fetch_add(1, Ordering::Relaxed));
        let (tx, rx) = mpsc::channel();
        let state = app.state::<CodexStreams>();
        let pending = {
            let mut processes = state.0.lock().unwrap();
            let proc = current(&mut processes.running, &id, &run)?;
            if method != "thread/resume" {
                if let Some(t) = params.get("threadId").and_then(Value::as_str) {
                    if !proc.scope.lock().unwrap().can_target(&method, t) {
                        return Err("다른 칸의 대화에는 보낼 수 없다".into());
                    }
                }
            }
            proc.pending.lock().unwrap().insert(key.clone(), PendingRequest { method: method.clone(), sender: tx });
            if let Err(e) = write(proc, &json!({"id":key,"method":method,"params":params})) {
                proc.pending.lock().unwrap().remove(&key);
                return Err(e);
            }
            proc.pending.clone()
        };
        let result = rx.recv_timeout(Duration::from_secs(60)).map_err(|_| "Codex 응답을 기다리다 연결이 끝났다".to_string());
        pending.lock().unwrap().remove(&key);
        let value = result??;
        if method == "initialize" {
            let mut processes = state.0.lock().unwrap();
            write(current(&mut processes.running, &id, &run)?, &json!({"method":"initialized"}))?;
        }
        Ok(value)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn codex_stream_answer(app: AppHandle, id: String, run: String, request_id: Value, thread_id: String, result: Option<Value>, error: Option<String>) -> Result<(), String> {
    let streams = app.state::<CodexStreams>();
    let mut processes = streams.0.lock().unwrap();
    let proc = current(&mut processes.running, &id, &run)?;
    let msg = match (&result, error) {
        (Some(value), None) => json!({"id":request_id,"result":value}),
        (None, Some(error)) => json!({"id":request_id,"error":{"code":-32601,"message":error}}),
        _ => return Err("Codex 요청의 답이나 거절 이유를 하나만 보내 줘".into()),
    };
    proc.scope.lock().unwrap().take_answer(&request_id, &thread_id, result.as_ref())?;
    if let Err(error) = write(proc, &msg) {
        // 줄의 일부가 먼저 들어갔을 수 있어 같은 통로로 답을 다시 보내면 안 된다.
        drop(processes);
        stop(&app, &id, &run);
        emit_stream(&app, &id, &run, None, json!({"method":"chiispace/exit", "params":{"error":error}}));
        return Err(error);
    }
    Ok(())
}

fn reap(app: &AppHandle, id: &str, proc: Proc, leaving: &Leaving, grace: Duration) -> Option<i32> {
    let Proc { stdin, mut child, pending, job, .. } = proc;
    drop(stdin);
    for (_, request) in pending.lock().unwrap().drain() { let _ = request.sender.send(Err("Codex 연결이 종료됐다".into())); }
    let result = job.shutdown(&mut child, grace).map_err(|e| format!("이전 Codex 연결의 종료를 확인하지 못했다: {e}"));
    let code = child.try_wait().ok().flatten().and_then(|s| s.code());
    drop(job);
    if result.is_ok() { app.state::<CodexStreams>().0.lock().unwrap().leaving.remove(id); }
    leaving.finish(result);
    code
}

fn stop(app: &AppHandle, id: &str, run: &str) -> Option<Arc<Leaving>> {
    let state = app.state::<CodexStreams>();
    let mut processes = state.0.lock().unwrap();
    let Some((proc, leaving)) = processes.retire(id, run) else { return processes.leaving.get(id).cloned(); };
    let (app, id, completion) = (app.clone(), id.to_owned(), leaving.clone());
    std::thread::spawn(move || { reap(&app, &id, proc, &completion, Duration::from_secs(3)); });
    Some(leaving)
}

#[tauri::command]
pub async fn codex_stream_stop(app: AppHandle, id: String, run: String) -> Result<(), String> {
    if let Some(leaving) = stop(&app, &id, &run) {
        tauri::async_runtime::spawn_blocking(move || leaving.wait(Duration::from_secs(5))).await.map_err(|e| e.to_string())??;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chat_transport_cannot_execute_arbitrary_processes_or_write_config() {
        for method in ["process/spawn", "command/exec", "config/value/write", "config/batchWrite", "skills/config/write", "mcpServer/oauth/login", "account/login/start", "thread/name/set", "review/start", "thread/fork"] { assert!(!permitted(method)); }
        for method in ["thread/start", "thread/resume", "thread/list", "turn/start", "turn/interrupt", "model/list", "mcpServerStatus/list", "skills/list"] { assert!(permitted(method)); }
    }
    #[test]
    fn reopening_waits_until_the_previous_server_is_gone() {
        let leaving = Arc::new(Leaving::default());
        let signal = leaving.clone();
        let started = Instant::now();
        std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(150)); signal.finish(Ok(())); });
        assert!(leaving.wait(Duration::from_secs(5)).is_ok());
        assert!(started.elapsed() >= Duration::from_millis(150) && started.elapsed() < Duration::from_secs(2));
        let stuck = Leaving::default();
        let started = Instant::now();
        assert!(stuck.wait(Duration::from_millis(100)).is_err());
        assert!(started.elapsed() >= Duration::from_millis(100));
    }
    #[test]
    fn only_announced_children_of_the_current_thread_can_be_read() {
        let mut readable = HashMap::new();
        let notice = json!({"method":"item/completed","params":{"threadId":"main","item":{"type":"collabAgentToolCall","receiverThreadIds":["child"]}}});
        record_children(&notice, Some("main"), &mut readable);
        assert!(can_target("thread/read", "child", Some("main"), &readable));
        for method in ["turn/start", "turn/interrupt", "thread/compact/start"] { assert!(!can_target(method, "child", Some("main"), &readable)); }
        assert!(!can_target("thread/read", "other", Some("main"), &readable));
        assert!(!can_target("thread/read", "child", Some("new-main"), &readable));
        record_children(&json!({"method":"item/completed","params":{"threadId":"other","item":{"type":"subAgentActivity","agentThreadId":"foreign"}}}), Some("main"), &mut readable);
        assert!(!readable.contains_key("foreign"));
    }

    fn test_scope() -> ThreadScope {
        let mut scope = ThreadScope::default();
        scope.sync_history("thread/resume", &json!({"thread":{"id":"main","turns":[{"id":"past","status":"completed","items":[
            {"type":"collabAgentToolCall","receiverThreadIds":["child","sibling"]}
        ]}]}}));
        scope
    }

    fn child_approval(id: u64, thread: &str, turn: &str) -> Value {
        json!({"id":id,"method":"item/commandExecution/requestApproval","params":{
            "threadId":thread,"turnId":turn,"availableDecisions":["decline","cancel"]
        }})
    }

    #[test]
    fn only_the_exact_pending_child_request_can_be_answered() {
        let mut scope = test_scope();
        let id = json!(7);
        let decline = json!({"decision":"decline"});
        let prompt = child_approval(7, "child", "turn");
        assert_eq!(scope.observe(&prompt), Incoming::Forward);
        assert_eq!(scope.observe(&prompt), Incoming::Ignore);
        assert_eq!(scope.observe(&child_approval(8, "unknown", "turn")), Incoming::Reject);
        assert_eq!(scope.observe(&json!({"id":9,"method":"account/chatgptAuthTokens/refresh","params":{}})), Incoming::Reject);
        assert_eq!(scope.observe(&json!({"id":10,"method":"item/tool/call","params":{"threadId":"child","turnId":"turn"}})), Incoming::Reject);
        assert_eq!(scope.observe(&child_approval(11, "main", "past")), Incoming::Reject);
        assert!(scope.take_answer(&id, "sibling", Some(&decline)).is_err());
        assert!(scope.take_answer(&json!("7"), "child", Some(&decline)).is_err());
        assert!(scope.take_answer(&id, "child", Some(&json!({"decision":"accept"}))).is_err());
        assert!(scope.take_answer(&id, "child", Some(&decline)).is_ok());
        assert!(scope.take_answer(&id, "child", Some(&decline)).is_err());
        assert_eq!(scope.observe(&prompt), Incoming::Ignore);
    }

    #[test]
    fn child_requests_resolve_by_thread_and_turn_and_expire_on_root_change() {
        let mut scope = test_scope();
        let decline = json!({"decision":"decline"});
        assert_eq!(scope.observe(&child_approval(1, "main", "same")), Incoming::Forward);
        assert_eq!(scope.observe(&child_approval(2, "child", "same")), Incoming::Forward);
        scope.observe(&json!({"method":"serverRequest/resolved","params":{"threadId":"sibling","requestId":2}}));
        assert!(scope.questions.contains_key("2"));
        scope.observe(&json!({"method":"turn/completed","params":{"threadId":"main","turn":{"id":"same"}}}));
        assert!(scope.take_answer(&json!(1), "main", Some(&decline)).is_err());
        assert!(scope.questions.contains_key("2"));
        scope.observe(&json!({"method":"serverRequest/resolved","params":{"threadId":"child","requestId":2}}));
        assert!(scope.take_answer(&json!(2), "child", Some(&decline)).is_err());
        assert_eq!(scope.observe(&child_approval(3, "child", "same")), Incoming::Forward);
        scope.observe(&json!({"method":"turn/completed","params":{"threadId":"child","turn":{"id":"same"}}}));
        assert!(scope.take_answer(&json!(3), "child", Some(&decline)).is_err());
        assert_eq!(scope.observe(&child_approval(4, "child", "same")), Incoming::Reject);
        assert_eq!(scope.observe(&child_approval(5, "child", "next")), Incoming::Forward);
        scope.sync_history("thread/start", &json!({"thread":{"id":"next-root"}}));
        assert!(scope.take_answer(&json!(5), "child", Some(&decline)).is_err());
        assert!(!scope.can_target("thread/read", "child"));
        assert_eq!(scope.observe(&child_approval(5, "child", "next")), Incoming::Ignore);
    }

    #[test]
    fn child_permissions_and_questions_validate_their_payloads() {
        let mut scope = test_scope();
        let permissions = json!({"fileSystem":{"write":["C:/fixture"]}});
        let prompt = json!({"id":1,"method":"item/permissions/requestApproval","params":{"threadId":"child","turnId":"turn","permissions":permissions}});
        assert_eq!(scope.observe(&prompt), Incoming::Forward);
        assert!(scope.take_answer(&json!(1), "child", Some(&json!({"permissions":permissions,"scope":"session"}))).is_err());
        assert!(scope.take_answer(&json!(1), "child", Some(&json!({"permissions":{"network":{"enabled":true}},"scope":"turn"}))).is_err());
        assert!(scope.take_answer(&json!(1), "child", Some(&json!({"permissions":permissions,"scope":"turn"}))).is_ok());
        let prompt = json!({"id":2,"method":"item/tool/requestUserInput","params":{"threadId":"child","turnId":"turn","questions":[{"id":"direction"}]}});
        assert_eq!(scope.observe(&prompt), Incoming::Forward);
        assert!(scope.take_answer(&json!(2), "child", Some(&json!({"answers":{"other":{"answers":["오른쪽"]}}}))).is_err());
        assert!(scope.take_answer(&json!(2), "child", Some(&json!({"answers":{"direction":{"answers":["오른쪽"]}}}))).is_ok());
    }
}
