import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { watchUserFiles } from "./user-files.mjs";

const exe = process.env.CHIISPACE_TEST_EXE;
const codex = process.env.CHIISPACE_TEST_REAL_CODEX;
const delay = ms => new Promise(r => setTimeout(r, ms));

test("터미널 없는 Codex: 두 칸·승인·질문·서브에이전트·그림·한도·복원·종료", { skip: !exe || !codex, timeout: 240000 }, async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "chiispace-codex-stream-"));
  const home = path.join(root, "codex-state"), project = path.join(root, "project"), state = path.join(root, "session.json");
  mkdirSync(home); mkdirSync(project);
  const git = (...args) => {
    const r = spawnSync("git", ["-c", "core.hooksPath=", "-c", "commit.gpgsign=false", "-C", project, ...args], { windowsHide: true, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  git("init"); writeFileSync(path.join(project, "tracked.txt"), "BASE\n"); git("add", "tracked.txt");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@localhost", "commit", "-m", "fixture");
  writeFileSync(path.join(project, "tracked.txt"), "TRACKED_CMD_MARK\n");
  writeFileSync(path.join(project, "untracked.txt"), "UNTRACKED_CMD_MARK\n");
  const skillDir = path.join(home, "skills", "parity"); mkdirSync(skillDir, { recursive: true });
  writeFileSync(path.join(skillDir, "SKILL.md"), "---\nname: parity-fixture\ndescription: Isolated skill inventory fixture\n---\nReturn synthetic text only.\n");
  const protectedFiles = [path.join(os.homedir(), ".codex", "config.toml"), path.join(os.homedir(), ".codex", "hooks.json"),
    ...["com.sehyun.chiispace", "com.sehyun.kasaspace"].map(s => path.join(process.env.APPDATA, s, "session.json"))];
  const guard = watchUserFiles(protectedFiles, { root, exe });
  const probe = "/" + randomUUID(), commands = [], requests = [], observations = [], apps = [];
  let latest = {}, slow, finishChild;
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", c => body += c);
    req.on("end", async () => {
      if (req.url === probe) {
        res.setHeader("Access-Control-Allow-Origin", "*");
        latest = JSON.parse(body); observations.push(latest);
        res.end(JSON.stringify(commands.splice(0))); return;
      }
      if (req.url !== "/v1/responses") { res.writeHead(404).end(); return; }
      const data = JSON.parse(body), input = data.input ?? [];
      const user = [...input].reverse().find(i => i.role === "user");
      const imageInput = user?.content?.filter(part => part.type === "input_image") ?? [];
      const mark = JSON.stringify(user ?? {}).match(/CS_[A-Z]+/)?.[0] ?? (imageInput.length ? "CS_IMAGE" : "CS_NONE");
      const afterTool = input.at(-1)?.type === "function_call_output";
      requests.push({ ...data, mark, afterTool });
      const n = requests.length, id = `resp_${n}`;
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        ...(mark === "CS_FIRST" ? {
          "x-codex-primary-used-percent": "28",
          "x-codex-primary-window-minutes": "300",
          "x-codex-secondary-used-percent": "41",
          "x-codex-secondary-window-minutes": "10080",
        } : {}),
      });
      const emit = (type, rest) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...rest })}\n\n`);
      emit("response.created", { response: { id, status: "in_progress", output: [] } });
      if (!afterTool && ["CS_ALLOW", "CS_DENY", "CS_ASK", "CS_SUB", "CS_CHILD"].includes(mark)) {
        const names = (data.tools ?? []).map(t => t.name);
        const spawnTool = (data.tools ?? []).flatMap(t => t.type === "namespace" ? (t.tools ?? []).map(x => ({ ...x, namespace: t.name })) : [t]).find(t => t.name === "spawn_agent");
        if (mark === "CS_SUB") assert.ok(spawnTool, "격리 Codex에 spawn_agent가 없음");
        const name = mark === "CS_SUB" ? spawnTool.name : mark === "CS_ASK" ? "request_user_input" : names.includes("exec_command") ? "exec_command" : "shell_command";
        const dir = mark === "CS_CHILD" ? "child_allowed_dir" : mark === "CS_ALLOW" ? "allowed_dir" : "denied_dir";
        const args = mark === "CS_SUB" ? { message: "CS_CHILD 맡긴 일 — 합성 답만 반환" }
          : mark === "CS_ASK" ? { questions: [{ id: "direction", header: "방향", question: "어느 쪽으로 갈까?", options: [{ label: "왼쪽", description: "첫 선택" }, { label: "오른쪽", description: "둘째 선택" }] }] }
          : { [name === "exec_command" ? "cmd" : "command"]: `New-Item -ItemType Directory -Path ${dir}`, workdir: project, sandbox_permissions: "require_escalated", justification: "격리 테스트 폴더 생성 허락" };
        const item = { id: `fn_${n}`, type: "function_call", call_id: `call_${n}`, name, ...(mark === "CS_SUB" ? { namespace: spawnTool.namespace } : {}), arguments: JSON.stringify(args), status: "completed" };
        emit("response.output_item.added", { output_index: 0, item: { ...item, arguments: "", status: "in_progress" } });
        emit("response.function_call_arguments.delta", { item_id: item.id, output_index: 0, delta: item.arguments });
        emit("response.output_item.done", { output_index: 0, item });
        emit("response.completed", { response: { id, status: "completed", output: [item], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } });
        res.end(); return;
      }
      const text = mark + (afterTool ? "_AFTER_TOOL" : "_REPLY");
      const item = { type: "message", id: `msg_${n}`, role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
      emit("response.output_item.added", { output_index: 0, item: { ...item, status: "in_progress", content: [] } });
      emit("response.content_part.added", { item_id: item.id, output_index: 0, content_index: 0, part: { type: "output_text", text: "", annotations: [] } });
      emit("response.output_text.delta", { item_id: item.id, output_index: 0, content_index: 0, delta: mark + "_" });
      if (mark === "CS_SLOW") { slow = res; return; }
      if (mark === "CS_CHILD") await new Promise(resolve => { finishChild = resolve; });
      await delay(600);
      if (res.destroyed) return;
      emit("response.output_text.delta", { item_id: item.id, output_index: 0, content_index: 0, delta: afterTool ? "AFTER_TOOL" : "REPLY" });
      emit("response.output_text.done", { item_id: item.id, output_index: 0, content_index: 0, text });
      emit("response.output_item.done", { output_index: 0, item });
      emit("response.completed", { response: { id, status: "completed", output: [item], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } });
      res.end();
    });
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  // 실제 모델·사용자 인증 없이 설치된 CLI의 승인·질문 프로토콜을 구동한다.
  writeFileSync(path.join(home, "config.toml"), `model = "gpt-5.4"\nmodel_provider = "local_test"\napproval_policy = "on-request"\nsandbox_mode = "read-only"\ncheck_for_update_on_startup = false\n[features]\ndefault_mode_request_user_input = true\nmulti_agent = true\n[model_providers.local_test]\nname = "Local stream fixture"\nbase_url = "${base}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n[projects.${JSON.stringify(project)}]\ntrust_level = "trusted"\n`);
  const configBefore = readFileSync(path.join(home, "config.toml"), "utf8") +
    `\n[mcp_servers.parity_fixture]\ncommand = ${JSON.stringify(process.execPath)}\nargs = [${JSON.stringify(path.resolve("scripts/fixtures/codex-mcp-server.mjs"))}]\n`;
  writeFileSync(path.join(home, "config.toml"), configBefore);
  writeFileSync(state, JSON.stringify({ tabs: [{ key: "t0", focus: "%0", root: project.replaceAll("\\", "/"), shell: path.join(process.env.SystemRoot, "System32", "cmd.exe"), layout: { kind: "leaf", id: "%0" } }], active: 0, nextPane: 1, nextTab: 1, procs: {}, restoreMode: "native-continue" }));
  const pane = (id = "%1") => latest.panes?.[id] ?? {};
  const saved = () => { try { return JSON.parse(readFileSync(state, "utf8")); } catch { return {}; } };
  const until = async (fn, message, timeout = 30000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { if (fn()) return; await delay(100); }
    throw new Error(message + ": " + JSON.stringify(latest));
  };
  async function launch() {
    latest = {};
    const env = { ...process.env, CHIISPACE_STATE: state, CODEX_HOME: home };
    for (const key of Object.keys(env)) if (key.startsWith("CHIISPACE_AUTO") || key.startsWith("CHIISPACE_PROBE") || key === "CHIISPACE_ROOT" || /API_KEY|AUTH_TOKEN|CODEX_TUI_RECORD|CODEX_TUI_SESSION_LOG/.test(key)) delete env[key];
    const pathKey = Object.keys(env).find(k => k.toLowerCase() === "path");
    if (process.env.CHIISPACE_TEST_CODEX_PATH !== "inherited") env[pathKey] = `${path.dirname(codex)};${env[pathKey]}`;
    env.CHIISPACE_PROBE_MS = "500";
    env.CHIISPACE_PROBE = `(() => { let pending = false; setInterval(async () => {
      if (pending) return; pending = true;
      try {
        const side = document.querySelector('.side'), panes = {};
        for (const slot of document.querySelectorAll('[data-pane]')) {
          const over = slot.querySelector('.chat-over'), input = over?.querySelector('.composer textarea'), sub = slot.querySelector('.sub-body');
          const texts = sel => [...(over?.querySelector('.chat')?.querySelectorAll(sel) ?? [])].map(e => e.textContent);
          panes[slot.dataset.pane] = { over: !!over, xterm: !!slot.querySelector('.xterm'), termButton: !!slot.querySelector('.composer-term'),
            input: !!input, disabled: input?.disabled, value: input?.value, focused: input === document.activeElement,
            mine: texts('.msg.mine:not(.sending) .bubble'), theirs: texts('.msg:not(.mine) .bubble'), sending: texts('.msg.sending .bubble'),
            perm: over?.querySelector('.ask.perm')?.textContent, ask: over?.querySelector('.ask.choose')?.textContent,
            error: texts('[role="alert"]'), stop: !!over?.querySelector('.composer-stop'), status: over?.querySelector('.codex-status')?.textContent,
            models: [...(over?.querySelectorAll('select[aria-label="Codex 모델"] option') ?? [])].map(o => o.value),
            model: over?.querySelector('select[aria-label="Codex 모델"]')?.value, title: slot.querySelector('.pane-head .title')?.textContent,
            palette: texts('.palette-row'), pics: over?.querySelectorAll('.composer-pic').length,
            mineImages: over?.querySelectorAll('.msg.mine:not(.sending) .msg-img').length,
            barMeter: over?.querySelector('.bar-meter .gauge-num')?.textContent,
            statusMeters: texts('.codex-status .status-meter'),
            sub: sub ? { task: sub.querySelector('.subview-task')?.textContent, text: sub.textContent,
              done: sub.querySelector('.sub-done')?.textContent, editable: !!sub.querySelector('textarea, [contenteditable="true"]') } : null };
          panes[slot.dataset.pane].report = over?.querySelector('.codex-report')?.textContent ?? null;
          panes[slot.dataset.pane].subs = texts('.subs .sub');
          const v = over?.querySelector('.subview');
          panes[slot.dataset.pane].view = v ? { task: v.querySelector('.subview-task')?.textContent, text: v.textContent } : null;
        }
        const r = await fetch(${JSON.stringify(base + probe)}, {method:'POST', body:JSON.stringify({panes, picker: !!side?.querySelector('.contacts')})});
        for (const c of await r.json()) {
          const slot = document.querySelector('[data-pane="' + (c.id ?? '%1') + '"]'), over = slot?.querySelector('.chat-over');
          if (c.click) (c.side ? side : over)?.querySelector(c.click)?.click();
          if (c.button) [...(over?.querySelectorAll('button') ?? [])].find(b => b.textContent === c.button)?.click();
          // 키 사이에 화면이 다시 그려져야 한다. 몰아 보내면 Enter 가 화살표로 옮기기 전의 줄을 고른다.
          if (c.key) { over?.querySelector('.composer textarea')?.dispatchEvent(new KeyboardEvent('keydown', {key:c.key, bubbles:true, cancelable:true})); await new Promise(r => setTimeout(r, 80)); }
          const input = over?.querySelector('.composer textarea');
          if (c.pasteImage && input) {
            const canvas = document.createElement('canvas'); canvas.width = 3; canvas.height = 2;
            canvas.getContext('2d').fillRect(0, 0, canvas.width, canvas.height);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            const transfer = new DataTransfer(); transfer.items.add(new File([blob], 'shot.png', { type: 'image/png' }));
            input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles:true, cancelable:true }));
          }
          if (c.send !== undefined && input) {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, c.send);
            input.dispatchEvent(new Event('input', {bubbles:true})); await new Promise(r => setTimeout(r, 50));
            input.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}));
          }
          if (c.model) { const sel = over?.querySelector('select[aria-label="Codex 모델"]'); sel.value = c.model; sel.dispatchEvent(new Event('change', {bubbles:true})); }
          if (c.close) slot?.querySelector('.pane-head .x')?.click();
          if (c.esc) (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}));
        }
      } finally { pending = false; }
    }, 100); return 'isolated codex stream'; })()`;
    const app = spawn(exe, [], { env, windowsHide: true, stdio: "ignore" }); apps.push(app);
    await until(() => latest.panes, "앱 시작"); return app;
  }
  const close = async app => {
    if (app.exitCode !== null) return;
    spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-Process -Id ${app.pid} -ErrorAction SilentlyContinue).CloseMainWindow()`], { windowsHide: true });
    await until(() => app.exitCode !== null, "테스트 앱 종료", 8000);
  };
  const childPids = app => JSON.parse(spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Filter "ParentProcessId=${app.pid}" | Where-Object { $_.Name -in @('codex.exe','node.exe') } | Select-Object -ExpandProperty ProcessId)`], { windowsHide: true, encoding: "utf8" }).stdout || "[]");
  const alive = pids => Number(spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `@(Get-Process -Id ${pids.join(",")} -ErrorAction SilentlyContinue).Count`], { windowsHide: true, encoding: "utf8" }).stdout.trim());
  const pick = async () => {
    commands.push({ side: true, click: ".newtab" }); await until(() => latest.picker, "새 대화 목록");
    commands.push({ side: true, click: '.ct[data-agent="codex"]' });
  };
  const reply = async (mark, id = "%1", suffix = "_REPLY") => {
    await until(() => pane(id).input && !pane(id).disabled && !pane(id).stop, "입력 준비");
    commands.push({ id, send: mark + " 한글\n다음 줄" });
    await until(() => pane(id).theirs?.includes(mark + suffix) && !pane(id).stop, mark + " 응답");
  };
  const resume = async (id, mark) => {
    commands.push({ id, send: "/resume" });
    await until(() => pane(id).value === "/resume " && pane(id).palette?.some(t => t.includes(mark)), "지난 대화 목록");
    const choice = pane(id).palette.findIndex(t => t.includes(mark));
    for (let i = 0; i < choice; i++) commands.push({ id, key: "ArrowDown" });
    commands.push({ id, key: "Enter" });
  };
  const shot = (app, name) => {
    if (process.env.CHIISPACE_TEST_SCREENSHOT !== "1") return;
    const r = spawnSync("powershell.exe", ["-NoProfile", "-File", "scripts/shot.ps1", "-ProcessId", String(app.pid), "-WaitSec", "1", "-Out", path.join(root, name + ".png")], { windowsHide: true, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  try {
    let app = await launch(); await pick();
    await until(() => pane().input && !pane().disabled, "Codex 연결");
    assert.equal(pane().xterm, false); assert.equal(pane().termButton, false);
    await reply("CS_FIRST");
    assert.deepEqual(pane().error, [], "첫 턴의 이름 저장 오류");
    assert.deepEqual(pane().mine, ["CS_FIRST 한글\n다음 줄"]);
    assert.deepEqual(pane().theirs, ["CS_FIRST_REPLY"]);
    assert.ok(observations.some(o => o.panes?.["%1"]?.theirs.includes("CS_FIRST_")), "실시간 조각 누락");
    await until(() => saved().streams?.["%1"]?.session, "대화 ID 저장");
    const first = saved().streams["%1"].session;

    await until(() => pane().barMeter === "28%", "응답 알림의 5시간 게이지");
    commands.push({ click: ".bar-meter" });
    await until(() => pane().statusMeters?.some(t => t.includes("7일") && t.includes("41%")), "7일 한도 상태 표시");
    commands.push({ click: ".bar-meter" });
    await until(() => !pane().status, "상태 표시 닫기");
    commands.push({ pasteImage: true });
    await until(() => pane().pics === 1, "붙여넣은 그림 미리보기");
    commands.push({ send: "" });
    await until(() => pane().theirs?.includes("CS_IMAGE_REPLY") && !pane().stop && pane().mineImages === 1 && pane().pics === 0, "그림만 보내고 대화에 표시");
    const imageMessage = requests.find(r => r.mark === "CS_IMAGE").input.filter(i => i.role === "user").at(-1);
    assert.deepEqual(imageMessage.content.map(p => p.type), ["input_image"], "그림만 보낸 입력");
    assert.match(imageMessage.content[0].image_url, /^data:image\//);

    const queriesBefore = requests.length;
    for (const [command, mark] of [["/mcp", "fixture_tool"], ["/skills", "parity-fixture"], ["/diff", "UNTRACKED_CMD_MARK"], ["/cwd", project], ["/warnings", "경고"]]) {
      commands.push({ send: command });
      await until(() => pane().report?.includes(mark), command + " 조회 결과");
    }
    assert.ok(pane().report?.includes("경고"));
    assert.equal(requests.length, queriesBefore, "조회 명령이 모델 턴을 열었음");
    commands.push({ send: "/diff" }); await until(() => pane().report?.includes("TRACKED_CMD_MARK"), "tracked Git 변경");
    shot(app, "commands");
    commands.push({ send: "/recap CS_RECAP" });
    await until(() => pane().theirs?.includes("CS_RECAP_REPLY") && !pane().stop, "일반 턴 대화 요약");
    assert.ok(JSON.stringify(requests.find(r => r.mark === "CS_RECAP").input).includes("파일을 변경하지 말고"));
    commands.push({ send: "/init CS_INIT" });
    await until(() => pane().theirs?.includes("CS_INIT_REPLY") && !pane().stop, "일반 턴 프로젝트 지침 요청");
    assert.ok(JSON.stringify(requests.find(r => r.mark === "CS_INIT").input).includes("AGENTS.md"));
    assert.equal(saved().streams["%1"].session, first, "조회·일반 턴 명령이 새 대화를 만듦");
    await pick(); await reply("CS_SECOND", "%2");
    assert.notEqual(saved().streams["%2"].session, first);
    assert.ok(pane("%1").mine.includes("CS_FIRST 한글\n다음 줄"));
    assert.deepEqual(pane("%2").mine, ["CS_SECOND 한글\n다음 줄"]);
    assert.equal(pane("%2").barMeter, "28%", "다른 Codex 칸도 같은 계정 사용량 표시");

    commands.push({ id: "%2", send: "CS_ALLOW" });
    await until(() => pane("%2").perm?.includes("allowed_dir"), "실행 승인 카드");
    shot(app, "approval");
    commands.push({ id: "%2", click: ".ask.perm .ask-go:first-child" });
    await until(() => pane("%2").theirs?.includes("CS_ALLOW_AFTER_TOOL") && !pane("%2").stop, "승인 뒤 응답");
    assert.ok(existsSync(path.join(project, "allowed_dir")), "승인한 작업 실행 누락");
    commands.push({ id: "%2", send: "CS_DENY" });
    await until(() => pane("%2").perm?.includes("denied_dir"), "거절 카드");
    // CLI가 이 실행에 내준 선택지는 허락·취소뿐이다. 없는 decline을 임의로 보내지 않는다.
    commands.push({ id: "%2", button: "취소" });
    await until(() => !pane("%2").stop && !pane("%2").perm, "거절 뒤 종료");
    assert.equal(existsSync(path.join(project, "denied_dir")), false);

    commands.push({ id: "%2", send: "CS_ASK" });
    await until(() => pane("%2").ask?.includes("어느 쪽"), "질문 카드");
    commands.push({ id: "%2", click: ".ask.choose .ask-opt:nth-child(2)" }); await delay(350);
    commands.push({ id: "%2", click: ".ask.choose .ask-go" });
    await until(() => pane("%2").theirs?.includes("CS_ASK_AFTER_TOOL") && !pane("%2").stop, "질문 답변");
    assert.ok(requests.some(r => r.mark === "CS_ASK" && JSON.stringify(r.input).includes("오른쪽")), "질문 답 유실");

    commands.push({ id: "%2", send: "CS_SUB" });
    await until(() => pane("%2").theirs?.includes("CS_SUB_AFTER_TOOL") && !pane("%2").stop &&
      pane("%2").subs?.length && pane("%2").perm?.includes("child_allowed_dir"), "본 대화 완료 뒤 자식 승인과 진행 줄 유지");
    assert.equal(existsSync(path.join(project, "child_allowed_dir")), false, "자식 명령이 승인 전에 실행됨");
    let childPane;
    await until(() => {
      childPane = Object.keys(latest.panes).find(id => pane(id).sub?.task?.includes("CS_CHILD"));
      return childPane && saved().subPanes?.[childPane]?.parent === "%2";
    }, "맡긴 일이 보이는 자식 칸 저장");
    assert.equal(saved().subPanes[childPane].harness, "codex");
    assert.equal(saved().subPanes[childPane].session, saved().streams["%2"].session);
    assert.equal(pane(childPane).sub.editable, false);
    assert.equal(pane(childPane).xterm, false);
    assert.equal(pane("%2").focused, true, "자식 칸을 띄우며 본 입력바의 포커스를 빼앗음");
    assert.equal(childPids(app).length, 2, "자식 칸을 위한 별도 Codex 프로세스가 생김");
    assert.ok(!pane("%2").theirs.some(t => t.includes("CS_CHILD")), "자식 말이 본 대화에 섞임");
    commands.push({ id: "%2", send: "CS_SLOW" });
    await until(() => pane("%2").stop && pane("%2").theirs?.includes("CS_SLOW_"), "자식 승인 대기 중에도 본 대화 시작");
    commands.push({ id: "%2", click: ".subs .sub" });
    await until(() => pane("%2").view?.task?.includes("CS_CHILD"), "자식 thread/read 상세 보기");
    shot(app, "subagent");
    commands.push({ id: "%2", esc: true });
    await until(() => !pane("%2").view, "상세 화면 Esc 닫기");
    assert.ok(pane("%2").stop, "상세 화면 Esc가 본 대화를 중단함");
    commands.push({ id: "%2", click: ".composer-stop" });
    await until(() => !pane("%2").stop, "본 대화 중단"); slow?.destroy();
    assert.match(pane("%2").perm, /child_allowed_dir/, "본 대화 중단이 자식 승인을 닫음");
    commands.push({ id: "%2", click: ".ask.perm .ask-go:first-child" });
    await until(() => finishChild && existsSync(path.join(project, "child_allowed_dir")) && !pane("%2").perm, "승인한 자식 명령 실행");
    finishChild();
    await until(() => !pane("%2").subs?.length && pane(childPane).sub?.text?.includes("CS_CHILD_AFTER_TOOL") &&
      pane(childPane).sub?.done?.includes("다 했어") && saved().subPanes?.[childPane]?.done, "자식 완료 뒤 진행 줄 걷기와 옆 칸 최종 답");
    commands.push({ id: "%2", click: ".note.launch" });
    await until(() => pane("%2").view?.text?.includes("CS_CHILD_AFTER_TOOL"), "완료 뒤 부름 줄의 자식 대화");
    commands.push({ id: "%2", esc: true });
    await until(() => !pane("%2").view, "자식 대화 닫기");
    commands.push({ id: "%2", send: "/agents" });
    await until(() => pane("%2").value === "/agents " && pane("%2").palette?.length, "서브에이전트 명령 목록");
    commands.push({ id: "%2", key: "Enter" });
    await until(() => pane("%2").view?.text?.includes("CS_CHILD_AFTER_TOOL"), "명령에서 고른 자식 대화");
    commands.push({ id: "%2", esc: true });
    await until(() => !pane("%2").view, "명령으로 연 자식 대화 닫기");
    assert.ok(!pane("%2").theirs.some(t => t.includes("CS_CHILD")), "완료한 자식 말이 본 대화에 섞임");
    commands.push({ id: "%2", send: "CS_SLOW" });
    await until(() => pane("%2").stop && pane("%2").theirs?.includes("CS_SLOW_"), "느린 답");
    commands.push({ id: "%2", click: ".composer-stop" });
    await until(() => !pane("%2").stop, "중단"); slow?.destroy();

    const model = pane("%2").models.find(m => m && m !== pane("%2").model);
    assert.ok(model, "변경할 모델 없음"); commands.push({ id: "%2", model });
    await until(() => pane("%2").model === model, "모델 선택");
    commands.push({ id: "%2", send: "/status" }); await until(() => pane("%2").status?.includes(model), "상태 표시");
    await reply("CS_MODEL", "%2");
    shot(app, "status");
    assert.equal(requests.find(r => r.mark === "CS_MODEL").model, model);
    assert.ok(!pane("%2").mine.includes("/status") && !pane("%2").sending.length, "메뉴 명령 말풍선 누출");
    const pids = childPids(app); assert.equal(pids.length, 2);
    await close(app); await until(() => alive(pids) === 0, "앱 종료 후 Codex 회수", 10000);
    app = await launch(); await until(() => pane("%1").mine?.includes("CS_FIRST 한글\n다음 줄") && !pane("%1").disabled, "같은 대화 복원");
    assert.equal(saved().streams["%1"].session, first);
    assert.equal(pane("%1").title, "CS_FIRST 한글");
    assert.ok(!pane("%1").mine.includes("CS_SECOND 한글\n다음 줄"));
    assert.equal(pane("%1").mineImages, 1, "재시작 뒤 보낸 그림 복원");
    await until(() => pane(childPane).sub?.text?.includes("CS_CHILD_AFTER_TOOL"), "재시작 뒤 자식 칸 대화 복원");
    assert.equal(pane(childPane).sub.editable, false);
    assert.equal(pane(childPane).xterm, false);
    await reply("CS_RESUME", "%2");
    assert.ok(JSON.stringify(requests.find(r => r.mark === "CS_RESUME").input).includes("CS_SECOND"));
    assert.equal(pane("%2").model, model);
    const second = saved().streams["%2"].session;
    await resume("%1", "CS_SECOND");
    await until(() => pane("%1").disabled && pane("%1").error?.some(text => text.includes("다른 Codex 연결이 이 대화를 사용 중")), "이미 쓰는 대화의 잠금 안내");
    commands.push({ id: "%2", send: "/new" });
    await until(() => saved().streams?.["%2"]?.session !== second && !pane("%2").mine?.length && pane("%2").disabled === false, "새 대화 전환");
    commands.push({ id: "%1", button: "다시 연결" });
    await until(() => pane("%1").mine?.some(t => t.includes("CS_SECOND")) && pane("%1").disabled === false, "/new 뒤 다른 칸에서 이전 대화 다시 연결");
    assert.equal(saved().streams["%1"].session, second);
    await resume("%1", "CS_FIRST");
    await until(() => pane("%1").mine?.some(t => t.includes("CS_FIRST")) && pane("%1").disabled === false, "첫 대화로 복귀");
    await reply("CS_NEW", "%2");
    assert.deepEqual(pane("%2").error, [], "새 대화 첫 턴의 이름 저장 오류");
    assert.ok(!JSON.stringify(requests.find(r => r.mark === "CS_NEW").input).includes("CS_SECOND"));
    // /resume: 서버가 준 지난 대화 목록에서 /new 앞의 대화를 골라 thread/resume 으로 다시 연다. 고르는 것은 사람이다.
    commands.push({ id: "%2", send: "/resume" });
    await until(() => pane("%2").value === "/resume " && pane("%2").palette?.some(t => t.includes("CS_SECOND")) && pane("%2").palette.some(t => t.includes("지금")), "지난 대화 목록");
    const older = pane("%2").palette.findIndex(t => t.includes("CS_SECOND"));
    for (let i = 0; i < older; i++) commands.push({ id: "%2", key: "ArrowDown" });
    commands.push({ id: "%2", key: "Enter" });
    await until(() => saved().streams?.["%2"]?.session === second, "고른 지난 대화로 전환");
    await until(() => pane("%2").mine?.some(t => t.includes("CS_SECOND")) && !pane("%2").mine.some(t => t.includes("CS_NEW")), "고른 대화의 이력");
    await reply("CS_BACK", "%2");
    assert.ok(JSON.stringify(requests.find(r => r.mark === "CS_BACK").input).includes("CS_SECOND"), "고른 대화로 이어 가지 않음");
    // 다시 연 칸의 앞 app-server 는 거둔다. 남는 것은 두 칸 몫이다.
    await until(() => childPids(app).length === 2, "다시 연 칸의 앞 Codex 회수", 12000);
    const remaining = childPids(app); assert.equal(remaining.length, 2);
    commands.push({ id: "%2", close: true });
    await until(() => !latest.panes?.["%2"] && !saved().streams?.["%2"], "칸 닫기");
    await until(() => alive(remaining) === 1, "닫은 칸의 Codex 회수", 12000);
    assert.equal(app.exitCode, null, "칸 닫기가 앱 종료로 전파됨");
    const existing = new Set(Object.keys(latest.panes));
    let emptyPane;
    await pick();
    await until(() => {
      emptyPane = Object.keys(latest.panes).find(id => !existing.has(id) && pane(id).input && !pane(id).disabled);
      return emptyPane && saved().streams?.[emptyPane]?.session;
    }, "빈 새 칸 준비");
    const empty = saved().streams[emptyPane].session;
    await close(app); app = await launch();
    await until(() => pane(emptyPane).input && !pane(emptyPane).disabled, "한 번도 말하지 않은 새 칸 복원");
    await until(() => saved().streams?.[emptyPane]?.session !== empty, "미전송 칸은 새 빈 대화로 열기");
    assert.equal(pane(emptyPane).mine.length, 0);
    commands.push({ id: emptyPane, send: "/rename 수동 이름" });
    await until(() => pane(emptyPane).title === "수동 이름", "빈 대화의 이름 바꾸기");
    assert.deepEqual(pane(emptyPane).error, []);
    await reply("CS_EMPTY", emptyPane);
    assert.equal(pane(emptyPane).title, "수동 이름");
    assert.deepEqual(pane(emptyPane).error, [], "복원한 빈 대화 첫 턴의 이름 저장 오류");
    commands.push({ id: emptyPane, send: "/unsupported-command" });
    await until(() => pane(emptyPane).value === "/unsupported-command" && pane(emptyPane).error.length > 0, "실패한 입력 초안 복구");
    assert.ok(!pane(emptyPane).sending.length);
    await reply("CS_RECOVER", emptyPane);
    assert.equal(pane(emptyPane).error.length, 0);
    shot(app, "resumed");
    const renamedThread = saved().streams[emptyPane].session;
    await close(app); app = await launch();
    await until(() => pane(emptyPane).title === "수동 이름" && !pane(emptyPane).disabled, "수동 이름 재시작 복원");
    assert.equal(saved().streams[emptyPane].session, renamedThread);
    assert.equal(existsSync(path.join(home, "hooks.json")), false, "추가 훅 신뢰 요구");
    assert.equal(readFileSync(path.join(home, "config.toml"), "utf8"), configBefore, "대화창 명령이 설정 파일을 고침");
    console.log("터미널·훅 없이 두 칸 대화, 승인·질문·서브에이전트 옆칸·그림·한도·복원·종료 확인");
  } catch (e) {
    writeFileSync(path.join(root, "failure.json"), JSON.stringify({ latest, requests, observations })); throw e;
  } finally {
    for (const app of apps) await close(app).catch(() => app.kill());
    finishChild?.(); slow?.destroy(); server.closeAllConnections(); await new Promise(r => server.close(r));
    guard("사용자 세션·설정 변경");
    console.log("Codex stream 검증:", root);
  }
});
