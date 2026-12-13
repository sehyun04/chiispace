import assert from "node:assert/strict";
import test from "node:test";
import { execFile, spawn, spawnSync } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { watchUserFiles } from "./user-files.mjs";
import { edge, phoneBrowser } from "./phone-browser.mjs";
import { codexResponse } from "./fixtures/remote-codex-responses.mjs";
import { Link, pair, socketUrl } from "../ui/phone-link.ts";
import { b64u, commitOf, newKey, open, random, sasOf, seal, sessionKeys, unb64u } from "../ui/phone-crypto.ts";
import { askBeforeSend, autoFolder, cloneWanted, dropMove, moveFailure, moveLock, moveOffer, pcNote, pcState, receiverNotes, roomOf, senderNotes, setMovable, sizeLabel } from "../ui/session-move.ts";

test("이사 꾸러미와 두 PC 화면의 안내", () => {
  const git = { origin: "github.com/a/b", branch: "main", head: "abcdef1234", dirty: 2 };
  const pack = { session: "s", cwd: "C:/x", git, files: [{ rel: "s.jsonl", gz: "x" }], bytes: 2048 };
  assert.deepEqual(moveOffer(pack, { title: "t", slug: "usagi" }), { v: 1, agent: "claude", session: "s", cwd: "C:/x", git, files: pack.files, title: "t", slug: "usagi", name: "" });
  assert.equal(moveOffer({ ...pack, agent: "codex" }, {}).agent, "codex");
  assert.equal(sizeLabel(2048), "2KB");
  assert.equal(sizeLabel(10), "1KB");
  assert.equal(sizeLabel(3 * 1024 * 1024), "3.0MB");
  // 대화만 가고 코드는 안 간다.
  assert.deepEqual(senderNotes(git), ["커밋 안 한 변경 2개는 이 PC 에만 남는다 — 대화만 간다"]);
  assert.match(senderNotes({ dirty: 0 })[0], /폴더를 직접 고른다/);
  const notes = receiverNotes({ git, relation: "split" }, { head: "1111111aaa", branch: "dev", dirty: 0 });
  assert.ok(notes.some((n) => n.includes("갈라졌다")), notes.join("|"));
  assert.ok(notes.some((n) => n.includes("커밋 안 한 변경 2개")));
  assert.ok(notes.some((n) => n.includes("여기 1111111 · 보낸 PC abcdef1")));
  assert.ok(notes.some((n) => n.includes("가지가 다르다")));
  assert.match(receiverNotes({ git: { dirty: 0 }, relation: "ahead" })[0], /덮지 않고/);
  assert.deepEqual(receiverNotes({ git: { head: "a", branch: "m", dirty: 0 }, relation: "new" }, { head: "a", branch: "m", dirty: 5 }), []);
  // 붙은 뒤에 끊기면 받는 PC 에 열렸을 수 있다. 받는 PC 의 답(거절)은 확실하다.
  assert.equal(moveFailure(new Error("PC 와 끊겼다"), true).unsure, true);
  assert.equal(moveFailure(new Error("PC 와 끊겼다"), false).unsure, false);
  assert.deepEqual(moveFailure("받는 PC 에서 거절했다", true), { text: "받는 PC 에서 거절했다", unsure: false });
  const room = "1b0016dbe43537733003e79293f26bd9";
  assert.equal(roomOf(`https://r.dev/r/${room}/`), room);
  assert.equal(roomOf(`https://r.dev/r/${room.toUpperCase()}`), room);
  assert.equal(roomOf("https://r.dev/x"), null);
});

test("끌어 놓는 이사 — 막는 까닭, 묻지 않고 보내기·받기", () => {
  const ok = { alive: true, busy: false, tasks: 0, talked: true, moving: false };
  assert.equal(moveLock(ok), null);
  assert.match(moveLock({ ...ok, busy: true }), /일하는 중/);
  assert.match(moveLock({ ...ok, tasks: 2 }), /서브에이전트/);
  assert.match(moveLock({ ...ok, talked: false }), /주고받은 말이 없다/);
  assert.match(moveLock({ ...ok, alive: false }), /안 떠 있다/);
  assert.match(moveLock({ ...ok, busy: true, moving: true }), /이사하는 중/);
  // 커밋 안 한 코드는 안 따라가니 그때만 카드로 묻는다.
  assert.equal(askBeforeSend({ dirty: 0 }), false);
  assert.equal(askBeforeSend({ dirty: 3 }), true);

  const origin = "github.com/a/b";
  const g = (path, o, remembered = false) => ({ path, git: { origin: o, dirty: 0 }, remembered });
  const offer = (relation, o = origin) => ({ git: { origin: o, dirty: 0 }, relation });
  // 같은 레포가 하나뿐이면 그 폴더로, 여럿이면 전에 고른 것으로, 그것도 없으면 사람이 고른다.
  assert.equal(autoFolder(offer("new"), [g("C:/b", origin)]), "C:/b");
  assert.equal(autoFolder(offer("behind"), [g("C:/x", "github.com/x/y"), g("C:/b", origin)]), "C:/b");
  assert.equal(autoFolder(offer("new"), [g("C:/b", origin), g("D:/b", origin)]), null);
  assert.equal(autoFolder(offer("new"), [g("C:/b", origin), g("D:/b", origin, true)]), "D:/b");
  // 전에 고른 폴더가 지금은 다른 레포면 쓰지 않는다.
  assert.equal(autoFolder(offer("new"), [g("D:/old", "github.com/x/y", true)]), null);
  assert.equal(autoFolder(offer("same"), [g("C:/b", origin)]), "C:/b");
  // 이 PC 의 같은 대화가 더 길거나 갈라졌으면, 원격이 없는 폴더면, 후보가 없으면 묻는다.
  assert.equal(autoFolder(offer("ahead"), [g("C:/b", origin)]), null);
  assert.equal(autoFolder(offer("split"), [g("C:/b", origin)]), null);
  assert.equal(autoFolder(offer("new", null), [g("C:/b", null)]), null);
  assert.equal(autoFolder(offer("new"), []), null);
  // 같은 레포가 이 PC 에 하나도 없으면 받아 와서 받는다. 원격이 없거나 이 PC 의 대화가 더 길거나 갈라졌으면 받아 오지 않고 묻는다.
  assert.equal(cloneWanted(offer("new"), []), true);
  assert.equal(cloneWanted(offer("behind"), [g("C:/x", "github.com/x/y")]), true);
  assert.equal(cloneWanted(offer("new"), [g("D:/old", "github.com/x/y", true)]), true);
  assert.equal(cloneWanted(offer("new"), [g("C:/b", origin)]), false);
  assert.equal(cloneWanted(offer("new"), [g("C:/b", origin), g("D:/b", origin)]), false);
  assert.equal(cloneWanted(offer("new", null), []), false);
  assert.equal(cloneWanted(offer("ahead"), []), false);
  assert.equal(cloneWanted(offer("split"), []), false);

  // 놓인 칸이 잠겨 있으면 보내지 않는다. 적어 두지 않은 칸(터미널·Codex)은 아무 일도 없다.
  const got = [];
  setMovable("%1", { lock: null, drop: (p) => got.push(["%1", p]) });
  setMovable("%2", { lock: "일하는 중", drop: (p) => got.push(["%2", p]) });
  dropMove("%1", "pc1");
  dropMove("%2", "pc1");
  dropMove("%3", "pc1");
  setMovable("%1", null);
  dropMove("%1", "pc2");
  assert.deepEqual(got, [["%1", "pc1"]]);

  // 옆칸의 PC 줄은 늘 보인다. 끌지 않을 때는 쓰는 법, 끄는 동안은 놓을 수 있는지와 까닭.
  const note = (o) => pcNote({ dragging: true, movable: true, lock: null, over: false, state: "on", ...o });
  assert.deepEqual(pcNote({ dragging: false, movable: false, lock: null, over: false, state: "on" }), { text: "켜짐 · 칸을 끌어 놓으면 이사", lock: false });
  assert.deepEqual(pcNote({ dragging: false, movable: false, lock: null, over: false, state: "off" }), { text: "꺼져 있다", lock: false });
  // 꺼진 PC 에는 놓지 못한다. 이 PC 를 잊은 PC 는 끌지 않아도 까닭을 보인다.
  assert.deepEqual(note({ state: "off" }), { text: "꺼져 있다 — 켜져 있어야 옮긴다", lock: true });
  assert.equal(pcNote({ dragging: false, movable: false, lock: null, over: false, state: "forgot" }).lock, true);
  assert.deepEqual(note({ state: "wait" }), { text: "여기에 놓는다", lock: false });
  assert.deepEqual(["open", "pc-offline", "forgot", "connecting", "retrying", undefined].map(pcState), ["on", "off", "forgot", "wait", "wait", "wait"]);
  assert.deepEqual(note({ movable: false }), { text: "대화창 칸을 놓으면 옮길 수 있다", lock: true });
  assert.deepEqual(note({ lock: "일하는 중 — 답이 끝난 뒤에 옮긴다" }), { text: "일하는 중 — 답이 끝난 뒤에 옮긴다", lock: true });
  assert.deepEqual(note({}), { text: "여기에 놓는다", lock: false });
  assert.deepEqual(note({ over: true }), { text: "놓으면 옮기고 이 칸은 닫는다", lock: false });
});

const exe = process.env.CHIISPACE_TEST_EXE;
const claude = process.env.CHIISPACE_TEST_REAL_CLAUDE;
const codex = process.env.CHIISPACE_TEST_REAL_CODEX;
const relayDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "relay");
const wrangler = path.join(relayDir, "node_modules", ".bin", "wrangler.cmd");
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (ok, n = 300) => {
  for (let i = 0; i < n && !(await ok()); i++) await delay(100);
  return ok();
};
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
const killTree = (pid) => spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
const same = (a, b) => String(a).replaceAll("\\", "/").toLowerCase() === String(b).replaceAll("\\", "/").toLowerCase();
const slug = (p) => p.replace(/[^a-zA-Z0-9]/g, "-");
const unpack = (f) => gunzipSync(Buffer.from(f.gz, "base64")).toString("utf8");

/** claude 대화 파일 한 개(사용자 말 하나, 답 하나). */
function conversation(sid, cwd, mark) {
  const user = randomUUID();
  const common = { sessionId: sid, cwd, version: "2.1.328", isSidechain: false, userType: "external", timestamp: new Date().toISOString() };
  return [
    { ...common, type: "user", uuid: user, parentUuid: null, message: { role: "user", content: `${mark} 물음` } },
    { ...common, type: "assistant", uuid: randomUUID(), parentUuid: user, message: { id: "msg_0", type: "message", role: "assistant", model: "claude-sonnet-4-6", content: [{ type: "text", text: `${mark} 답` }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
  ].map((v) => JSON.stringify(v)).join("\n") + "\n";
}

/** 이사 받는 PC 노릇. 중계의 그 방에 PC 로 붙어 짝짓기·인사·암호 통로를 PC 쪽(remote.rs)과 같은 규칙으로 받는다.
 *  `session_move_offer` 가 오면 꾸러미를 적어 두고, 검증이 `release` 할 때까지 답을 미룬다. */
async function fakePc(base, room, secret) {
  const key = await newKey();
  const ws = new WebSocket(base.replace(/^http/, "ws") + `/pc/${room}`, { headers: { Authorization: `Bearer ${secret}` } });
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  let release;
  const held = new Promise((r) => (release = r));
  const st = {
    pend: null, sas: null, devices: new Map(), sessions: new Map(), offers: [], error: null,
    // 묶기로 받은 것(이 PC 로 들어올 길·소개장 열쇠)과 이 PC 가 준 소개장 열쇠.
    links: [], invite: null, calls: [],
    panes: [{ id: "%7", title: "데스크톱 칸", cwd: "D:/desk/project", session: randomUUID(), slug: "usagi", name: "우사기", agent: "claude", alive: true, busy: true, tasks: 0, waiting: 0 }],
  };
  const send = (p, v) => ws.send(JSON.stringify({ t: "msg", p, d: JSON.stringify(v) }));
  const reply = async (p, s, v) => send(p, { k: "x", n: s.tx, c: await seal(s.k.down, s.tx++, JSON.stringify(v)) });
  async function handle(text) {
    if (text === "pong") return;
    const m = JSON.parse(text);
    if (m.t !== "msg") return;
    const p = m.p;
    const d = JSON.parse(m.d);
    if (d.k === "pair1") {
      st.pend = { p, c: d.c, name: d.name, kind: d.kind, nb: random(16) };
      send(p, { k: "pair2", pc: b64u(key.pub), nb: b64u(st.pend.nb) });
    } else if (d.k === "pair3") {
      const pub = unb64u(d.pub);
      const na = unb64u(d.na);
      if (b64u(await commitOf(pub, na)) !== st.pend?.c) return send(p, { k: "no", why: "짝짓기 말이 맞지 않는다" });
      st.pend.pub = pub;
      st.sas = await sasOf(pub, key.pub, na, st.pend.nb);
      send(p, { k: "sas" });
    } else if (d.k === "hello") {
      // 묶인 PC(앱)가 써 준 소개장을 든 폰은 들인다 — 앱에 준 열쇠로 다시 계산해 맞을 때만(remote.rs `admit` 과 같은 규칙).
      const inv = d.invite;
      if (!st.devices.has(d.dev) && inv && st.invite && inv.by === "0123456789abcdef") {
        const mac = createHmac("sha256", Buffer.from(st.invite, "hex")).update(`chiispace-invite\n${room}\n${d.dev}\n${inv.pub}\n${inv.name}`).digest();
        if (b64u(mac) === inv.mac) st.devices.set(d.dev, unb64u(inv.pub));
      }
      const pub = st.devices.get(d.dev);
      if (!pub) return send(p, { k: "no", why: "unknown" });
      const nb = random(16);
      st.sessions.set(p, { k: await sessionKeys(key.priv, pub, unb64u(d.na), nb, d.dev), rx: 0, tx: 0, parts: [] });
      send(p, { k: "hi", nb: b64u(nb) });
    } else if (d.k === "x") {
      const s = st.sessions.get(p);
      if (!s || d.n !== s.rx) throw new Error("순번이 어긋났다");
      let c = d.c;
      if (typeof d.of === "number") {
        s.parts.push(c);
        if (s.parts.length < d.of) return;
        c = s.parts.join("");
        s.parts = [];
      }
      const msg = JSON.parse(await open(s.k.up, s.rx++, c));
      if (msg.t !== "invoke") return;
      st.calls.push(msg.cmd);
      if (msg.cmd === "group_link") {
        st.links.push(msg.args);
        st.invite = randomBytes(32).toString("hex");
        return reply(p, s, { t: "ret", i: msg.i, ok: true, v: { invite: st.invite, name: "데스크톱" } });
      }
      if (msg.cmd === "remote_panes") return reply(p, s, { t: "ret", i: msg.i, ok: true, v: st.panes });
      if (msg.cmd !== "session_move_offer") return reply(p, s, { t: "ret", i: msg.i, ok: false, e: "모르는 명령" });
      st.offers.push(msg.args);
      await held;
      await reply(p, s, { t: "ret", i: msg.i, ok: true, v: { session: msg.args.session, cwd: "D:/desk/project", relation: "new" } });
    }
  }
  let chain = Promise.resolve();
  ws.onmessage = (e) => {
    chain = chain.then(() => handle(String(e.data))).catch((err) => (st.error = String(err)));
  };
  return {
    st,
    release,
    confirm: () => {
      st.devices.set("0123456789abcdef", st.pend.pub);
      send(st.pend.p, { k: "paired", dev: "0123456789abcdef", name: "데스크톱" });
    },
    close: () => ws.close(),
  };
}

test("세션이사 — PC 로 짝짓기, 받는 PC 에서 묻고 받기·묻지 않고 받기·거절, 보내는 PC 의 /move·칸 끌어 놓기와 칸 닫기, 막기", { skip: !exe || !claude || !existsSync(wrangler), timeout: 480000 }, async () => {
  // 격리: 별도 앱 세션·CLAUDE_CONFIG_DIR·폰 연결 설정, 가짜 키와 가짜 Anthropic 서버, 이 PC 안의 중계(wrangler).
  const root = mkdtempSync(path.join(os.tmpdir(), "chiispace-move-"));
  const project = path.join(root, "project");
  mkdirSync(project);
  const git = (...a) => spawnSync("git", ["-C", project, "-c", "core.hooksPath=", "-c", "commit.gpgsign=false", "-c", "user.name=Fixture", "-c", "user.email=fixture@localhost", ...a], { windowsHide: true, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", "https://github.com/example/move-fixture.git");
  git("commit", "-q", "--allow-empty", "-m", "fixture");
  const home = path.join(root, "claude-state");
  mkdirSync(home);
  // 이 PC 에 없는 레포를 받아 올 원격(검증은 임시 폴더). 앱은 이 아래 `<원격 주소>` 폴더에서 받고, 받아 둘 홈도 임시 폴더다.
  const gitBase = path.join(root, "git-base");
  const moveHome = path.join(root, "move-home");
  const fixtureRemote = path.join(gitBase, "github.com", "example", "clone-fixture");
  mkdirSync(fixtureRemote, { recursive: true });
  const gitIn = (dir, ...a) => spawnSync("git", ["-C", dir, "-c", "core.hooksPath=", "-c", "commit.gpgsign=false", "-c", "user.name=Fixture", "-c", "user.email=fixture@localhost", ...a], { windowsHide: true, encoding: "utf8" });
  gitIn(fixtureRemote, "init", "-q", "-b", "main");
  gitIn(fixtureRemote, "commit", "-q", "--allow-empty", "-m", "fixture");
  gitIn(fixtureRemote, "branch", "feature");
  const cloned = path.join(moveHome, "work", "clone-fixture");
  const guard =watchUserFiles(["com.sehyun.chiispace", "com.sehyun.kasaspace"].flatMap((id) => ["session.json", "remote.json"].map((f) => path.join(process.env.APPDATA, id, f))), { root, exe });
  const settings = {
    hasCompletedOnboarding: true,
    theme: "light",
    hasSeenAutoDefaultNudge: true,
    hasSeenAutoModeEntryWarning: true,
    projects: Object.fromEntries([project, cloned].flatMap((p) => [p, p.replaceAll("\\", "/")]).map((p) => [p, { hasTrustDialogAccepted: true }])),
    customApiKeyResponses: { approved: ["chiispace-fixture-key", "chiispace-fixture-key".slice(-20)], rejected: [] },
  };
  for (const config of [path.join(home, ".claude.json"), home + ".json"]) writeFileSync(config, JSON.stringify(settings));
  writeFileSync(path.join(home, "settings.json"), JSON.stringify({ permissions: { defaultMode: "default" } }));
  // 보낼 대화. 칸 %0 이 이 대화로 이어 열린다.
  const sid = randomUUID();
  const cwd = project.replaceAll("\\", "/");
  mkdirSync(path.join(home, "projects", slug(project)), { recursive: true });
  writeFileSync(path.join(home, "projects", slug(project), sid + ".jsonl"), conversation(sid, project, "MOVE_OUT_MARK"));
  const state = path.join(root, "session.json");
  const shell = path.join(process.env.SystemRoot, "System32", "cmd.exe");
  writeFileSync(
    state,
    JSON.stringify({
      tabs: [{ key: "t0", focus: "%0", root: cwd, shell, layout: { kind: "leaf", id: "%0" } }],
      active: 0,
      nextPane: 1,
      nextTab: 1,
      restoreMode: "native-continue",
      procs: {},
      streams: { "%0": { agent: "claude", session: sid, cwd } },
      paneTitles: { "%0": "보낼 대화" },
      casting: { "%0": "hachiware" },
    }),
  );

  const relayPort = await freePort();
  const relayBase = `http://127.0.0.1:${relayPort}`;
  const relay = spawn(`"${wrangler}" dev --ip 127.0.0.1 --port ${relayPort} --persist-to "${path.join(root, "relay-state")}"`, { cwd: relayDir, shell: true, windowsHide: true, stdio: "ignore" });
  const room = randomBytes(16).toString("hex");
  const remoteFile = path.join(root, "remote.json");
  writeFileSync(remoteFile, JSON.stringify({ on: true, relay: relayBase, room, secret: randomBytes(32).toString("hex"), devices: [] }));
  const page = `${relayBase}/r/${room}/`;
  const wsUrl = socketUrl(page);

  const probe = "/" + randomUUID();
  let latest = {};
  const commands = [];
  const sse = (res, type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const codexHome = path.join(root, "codex-state");
  mkdirSync(codexHome);
  let continued = false;
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url === probe) {
        res.setHeader("Access-Control-Allow-Origin", "*");
        latest = JSON.parse(body);
        return res.end(JSON.stringify(commands.splice(0)));
      }
      if (req.url === "/v1/responses") {
        const request = JSON.parse(body);
        const input = JSON.stringify(request.input);
        continued ||= input.includes("PHONE_CODEX_CONTINUE") && input.includes("PHONE_CODEX_SUB");
        return void codexResponse(res, request, project, []).catch(e => res.destroy(e));
      }
      if (req.method !== "POST") return res.writeHead(200).end();
      if (req.url.includes("count_tokens")) return res.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":1}');
      let j = {};
      try {
        j = JSON.parse(body);
      } catch {}
      const message = { id: "msg_" + randomUUID().slice(0, 8), type: "message", role: "assistant", model: j.model ?? "m", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } };
      if (!j.stream) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...message, content: [{ type: "text", text: "제목" }], stop_reason: "end_turn" }));
      res.writeHead(200, { "content-type": "text/event-stream" });
      sse(res, "message_start", { message });
      sse(res, "content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      sse(res, "content_block_delta", { index: 0, delta: { type: "text_delta", text: "안녕" } });
      sse(res, "content_block_stop", { index: 0 });
      sse(res, "message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } });
      sse(res, "message_stop", {});
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const apiBase = "http://127.0.0.1:" + server.address().port;
  const env = { ...process.env, CHIISPACE_STATE: state, CLAUDE_CONFIG_DIR: home, CODEX_HOME: codexHome };
  for (const key of Object.keys(env)) {
    if (key.startsWith("CHIISPACE_AUTO") || key.startsWith("CHIISPACE_PROBE") || key === "CHIISPACE_ROOT" || key === "CHIISPACE_PROXY" || /API_KEY|AUTH_TOKEN|CLAUDE_CODE_USE_|ENABLE_TOOL_SEARCH|CLAUDECODE|CLAUDE_CODE_ENTRYPOINT/.test(key)) delete env[key];
  }
  Object.assign(env, { ANTHROPIC_API_KEY: "chiispace-fixture-key", ANTHROPIC_BASE_URL: apiBase, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" });
  Object.assign(env, { CHIISPACE_MOVE_HOME: moveHome, CHIISPACE_MOVE_GIT_BASE: gitBase });
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path");
  env[pathKey] = [path.dirname(claude), ...(codex ? [path.dirname(codex)] : []), env[pathKey]].join(";");
  const codexConfig = (cwd, sandbox, approval) => [
    'model = "gpt-5.4"', 'model_provider = "local_test"', 'check_for_update_on_startup = false',
    `sandbox_mode = "${sandbox}"`, `approval_policy = "${approval}"`, '[features]', 'multi_agent = true',
    '[model_providers.local_test]', 'name = "Local move fixture"', `base_url = "${apiBase}/v1"`,
    'wire_api = "responses"', 'requires_openai_auth = false', `[projects.${JSON.stringify(cwd)}]`, 'trust_level = "trusted"', '',
  ].join("\n");
  writeFileSync(path.join(codexHome, "config.toml"), codexConfig(project, "read-only", "on-request"));
  env.CHIISPACE_PROBE_MS = "500";
  env.CHIISPACE_PROBE = `(() => { let pending = false;
  setInterval(async () => {
    if (pending) return; pending = true;
    try {
      const side = document.querySelector('.side');
      const over = document.querySelector('[data-pane="%0"] .chat-over');
      const input = over?.querySelector('.composer textarea');
      const panel = document.querySelector('section[aria-label="폰 연결"]');
      const offer = document.querySelector('.move-offer');
      const texts = (root, sel) => [...(root?.querySelectorAll(sel) ?? [])].map(e => e.textContent);
      const dom = {
        input: !!input, inputDisabled: !!input?.disabled, value: input?.value ?? null,
        palette: texts(over, '.palette-row'),
        moveCard: over?.querySelector('.ask.move')?.textContent ?? null,
        moveStep: over?.querySelector('.ask.move .move-step')?.textContent ?? null,
        moveCards: texts(document, '.ask.move'),
        pcs: side?.querySelector('.side-pcs') ? {
          text: side.querySelector('.side-pcs').textContent,
          on: !!side.querySelector('.pc-row.on'),
          link: !!side.querySelector('.pc-link'),
          dragging: !!side.querySelector('.side-pcs.dragging'),
          state: side.querySelector('.pc-row[data-state]')?.dataset.state ?? null,
          panes: texts(side, '.pc-pane-nm'),
          here: texts(side, '.side-dev'),
        } : null,
        toast: document.querySelector('.move-toast')?.textContent ?? null,
        remote: panel ? {
          state: panel.querySelector('.remote-switch span')?.textContent ?? null,
          sas: panel.querySelector('.remote-digits[data-sas]')?.dataset.sas ?? null,
          sasText: panel.querySelector('.remote-pair small')?.textContent ?? null,
          pair: panel.querySelector('.remote-pair')?.textContent ?? null,
          devices: texts(panel, '.remote-devs:not(.remote-peers) .remote-dev > span'),
          peers: texts(panel, '.remote-peers .remote-dev > span'),
          peerSas: panel.querySelector('[data-peer-sas]')?.dataset.peerSas ?? null,
          peerErr: panel.querySelector('.remote-peer-form .remote-bad')?.textContent ?? null,
        } : null,
        offer: offer ? {
          title: offer.querySelector('.remote-title')?.textContent ?? null,
          lead: offer.querySelector('.remote-lead')?.textContent ?? null,
          folders: [...offer.querySelectorAll('.move-folder')].map(e => ({ text: e.textContent, on: e.classList.contains('on') })),
          notes: texts(offer, '.move-offer-note'),
          bad: offer.querySelector('.remote-bad')?.textContent ?? null,
        } : null,
        panes: [...document.querySelectorAll('[data-pane]')].map(s => ({
          id: s.dataset.pane,
          title: s.querySelector('.pane-head .title')?.textContent ?? null,
          bubbles: texts(s, '.chat-over .msg:not(.mine):not(.live) .bubble'),
          approval: s.querySelector('select[aria-label="Codex 승인"]')?.value,
          disabled: s.querySelector('.composer textarea')?.disabled,
          errors: texts(s, '[role="alert"]'),
        })),
      };
      const r = await fetch(${JSON.stringify(apiBase + probe)}, { method: 'POST', body: JSON.stringify({ dom }) });
      for (const c of await r.json()) {
        const targetOver = c.pane ? document.querySelector('[data-pane="' + c.pane + '"] .chat-over') : over;
        const scope = ({ side, remote: panel, offer, over: targetOver })[c.in ?? 'over'];
        const input = targetOver?.querySelector('.composer textarea');
        if (c.click) scope?.querySelector(c.click)?.click();
        if (c.down) scope?.querySelector(c.down)?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        if (c.button) [...(scope?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === c.button)?.click();
        if (c.fill) {
          const el = scope?.querySelector(c.fill);
          if (el) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, c.value); el.dispatchEvent(new Event('input', { bubbles: true })); }
        }
        // 칸(머리줄 또는 옆칸의 칸 줄)을 잡아 옆칸의 다른 PC 위까지 끌고 멈춘다. 놓기(drop)·되돌리기(cancel)는 다음 명령이다 —
        // 그 사이에 놓을 곳을 본다.
        if (c.drag) {
          const grab = document.querySelector(c.drag);
          const ev = (el, type, x, y, buttons) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons }));
          const t = document.querySelector('[data-drop-out]');
          if (grab && t) {
            const h = grab.getBoundingClientRect();
            const x0 = h.x + Math.min(40, h.width / 2), y0 = h.y + h.height / 2;
            ev(grab, 'mousedown', x0, y0, 1);
            ev(grab, 'mousemove', x0, y0, 1);
            ev(grab, 'mousemove', x0 + 50, y0 + 50, 1);
            await new Promise(r => setTimeout(r, 200));
            const b = t.getBoundingClientRect();
            ev(t, 'mousemove', b.x + b.width / 2, b.y + b.height / 2, 1);
            window.__drop = () => ev(t, 'mouseup', b.x + b.width / 2, b.y + b.height / 2, 0);
            window.__cancel = () => { ev(grab, 'mousemove', x0, y0, 1); ev(grab, 'mouseup', x0, y0, 0); };
          }
        }
        if (c.cancel) { window.__cancel?.(); window.__cancel = null; }
        if (c.drop) { window.__drop?.(); window.__drop = null; }
        if (c.key && input) { input.dispatchEvent(new KeyboardEvent('keydown', { key: c.key, bubbles: true, cancelable: true })); await new Promise(r => setTimeout(r, 80)); }
        if (c.send && input) {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, c.send);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          await new Promise(r => setTimeout(r, 50));
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        }
      }
    } finally { pending = false; }
  }, 100); return 'isolated move test'; })()`;

  const dom = () => latest.dom ?? {};
  const seen = () => JSON.stringify(dom());
  // CHIISPACE_TEST_SCREENSHOT=1 로 직접 돌릴 때 검증 창만 찍는다. 사용자 창은 건드리지 않는다.
  const shot = (name) => {
    if (process.env.CHIISPACE_TEST_SCREENSHOT !== "1" || !app) return;
    spawnSync("powershell.exe", ["-NoProfile", "-File", "scripts/shot.ps1", "-ProcessId", String(app.pid), "-WaitSec", "1", "-Out", path.join(root, name + ".png")], { windowsHide: true });
  };
  let app = null;
  let host = null;
  const links = [];
  const open = (paired) => {
    let status = null;
    const link = new Link({ url: wsUrl, paired, onStatus: (s) => (status = s), onEvent: () => {}, onUnpaired: () => {} });
    links.push(link);
    link.start();
    return { link, open: () => until(() => status === "open", 100) };
  };
  const pairAs = async (name, kind) => {
    commands.push({ in: "remote", button: "폰 짝짓기" });
    assert.ok(await until(() => /폰에서 \[연결\]/.test(dom().remote?.pair ?? ""), 50), "짝짓기 받기가 안 열림: " + seen());
    let shown = null;
    const pairing = pair(wsUrl, name, (s) => (shown = s), kind);
    assert.ok(await until(() => shown && dom().remote?.sas === shown, 100), `${name} 의 숫자가 PC 에 안 맞음: ` + seen());
    const text = dom().remote.sasText;
    commands.push({ in: "remote", button: "맞다" });
    return { paired: await pairing, text };
  };
  try {
    assert.ok(await until(async () => (await fetch(relayBase + "/").then((r) => r.status, () => 0)) === 404, 300), "중계가 안 뜸");
    app = spawn(exe, [], { env, windowsHide: true, stdio: "ignore" });
    assert.ok(await until(() => dom().input && !dom().inputDisabled, 600), "칸의 claude 가 안 켜짐: " + seen());
    // 옆칸은 기기별로 나뉜다. 위 목록은 이 PC, 맨 아래는 다른 PC — 아직 이은 PC 가 없으면 잇는 길이 늘 보인다.
    assert.ok(await until(() => dom().pcs?.link && dom().pcs.here.join() === "이 PC,다른 PC", 100), "옆칸에 기기 구역이 안 보임: " + seen());
    commands.push({ in: "side", click: ".pc-link" });
    assert.ok(await until(() => /중계에 붙음/.test(dom().remote?.state ?? ""), 200), "[다른 PC 잇기]가 [폰 연결]을 안 엶: " + seen());

    // 1. PC 로 짝짓기. 받는 PC 의 숫자 확인에 PC 라고 보이고, 짝지은 쪽은 받는 PC 의 이름을 받는다.
    const laptop = await pairAs("노트북", "pc");
    assert.match(laptop.text, /다른 PC\(노트북\)가 묶으려 한다/, "PC 짝짓기인 것이 안 보임");
    assert.equal(laptop.paired.name, process.env.COMPUTERNAME || "PC", "받는 PC 가 제 이름을 안 알려 줌");
    assert.ok(await until(() => dom().remote?.devices?.some((t) => t.includes("노트북") && t.includes("PC · 이사 받기")), 50), "짝지은 PC 가 PC 로 안 보임: " + seen());
    const phone = await pairAs("iPhone");
    assert.ok(await until(() => dom().remote?.devices?.length === 2, 50));

    const pc = open(laptop.paired);
    const ph = open(phone.paired);
    assert.ok(await pc.open() && (await ph.open()), "평소 연결이 안 열림");
    // 2. 막기: 폰은 이사 명령을 못 부르고, PC 짝은 폰 명령을 못 부른다. 꾸러미 밖의 파일 자리는 받지 않는다.
    const S2 = randomUUID();
    const incoming = conversation(S2, "C:\\sender\\project", "MOVED_IN_MARK");
    const gz = (s) => gzipSync(Buffer.from(s)).toString("base64");
    const offerOf = (session, files) => ({
      v: 1, agent: "claude", session, cwd: "C:\\sender\\project", title: "이사 시험", slug: "usagi", name: "우사기",
      git: { origin: "github.com/example/move-fixture", branch: "main", head: "1234567890abcdef1234567890abcdef12345678", dirty: 2 },
      files,
    });
    const good = offerOf(S2, [{ rel: `${S2}.jsonl`, gz: gz(incoming) }, { rel: `${S2}/subagents/agent-a7c9ae52f4cfba48c.jsonl`, gz: gz("{}\n") }]);
    await assert.rejects(ph.link.invoke("session_move_offer", good), /폰에서는 부를 수 없는/);
    // PC 짝은 칸 목록만 본다(옆칸에 보이려고). 대화를 읽거나 칸에 말을 보내지 못한다.
    assert.ok(Array.isArray(await pc.link.invoke("remote_panes", {})), "PC 짝이 칸 목록을 못 봄");
    await assert.rejects(pc.link.invoke("claude_transcript_raw", { root: "C:/x", id: S2 }), /PC 짝은/);
    await assert.rejects(pc.link.invoke("claude_chat_send", { id: "%0", line: "{}" }), /PC 짝은/);
    await assert.rejects(pc.link.invoke("session_move_offer", offerOf(S2, [{ rel: `${S2}/../evil.jsonl`, gz: gz("x") }])), /받을 수 없는 파일 자리/);
    await assert.rejects(pc.link.invoke("session_move_offer", { ...good, v: 2 }), /모르는 이사 꾸러미/);
    assert.equal(dom().offer, null, "막힌 이사에 창이 뜸");

    // 3. 이 PC 의 같은 대화와 갈라졌으면 묻는다. 같은 원격 주소의 폴더(이 PC 의 탭)를 권하고, 커밋 안 한 변경·다른 커밋을 알린다.
    // 받으면 이 PC 의 것을 옆에 남겨 두고 받은 것으로 바꾼다.
    const written = path.join(home, "projects", slug(cwd), S2 + ".jsonl");
    const diverged = conversation(S2, project, "HERE_MARK");
    writeFileSync(written, diverged);
    const got = pc.link.invoke("session_move_offer", good);
    assert.ok(await until(() => /노트북 에서 대화가 이사 온다/.test(dom().offer?.title ?? ""), 100), "받는 창이 안 뜸: " + seen());
    assert.ok(await until(() => dom().offer.folders.some((f) => f.on && same(f.text.split(" ·")[0], cwd)), 100), "같은 레포 폴더를 권하지 않음: " + seen());
    assert.ok(dom().offer.notes.some((n) => n.includes("갈라졌다")), "갈라진 것을 안 알림: " + seen());
    assert.ok(dom().offer.notes.some((n) => n.includes("커밋 안 한 변경 2개")), "보낸 PC 의 커밋 안 한 변경을 안 알림: " + seen());
    assert.ok(dom().offer.notes.some((n) => n.includes("다른 커밋이다")), "커밋이 다른 것을 안 알림: " + seen());
    shot("move-offer");
    commands.push({ in: "offer", button: "받기" });
    const r = await got;
    assert.equal(r.session, S2);
    assert.ok(same(r.cwd, cwd), "고른 폴더가 아님: " + JSON.stringify(r));
    assert.equal(readFileSync(written, "utf8"), incoming, "받은 대화가 claude 자리에 안 써짐");
    const kept = readdirSync(path.dirname(written)).filter((f) => f.startsWith(S2 + ".jsonl.before-move-"));
    assert.equal(kept.length, 1, "갈라진 이 PC 의 대화를 안 남김");
    assert.equal(readFileSync(path.join(path.dirname(written), kept[0]), "utf8"), diverged);
    assert.ok(existsSync(path.join(home, "projects", slug(cwd), S2, "subagents", "agent-a7c9ae52f4cfba48c.jsonl")), "서브에이전트 대화가 안 옴");
    assert.ok(await until(() => dom().panes?.some((p) => p.id !== "%0" && p.bubbles.some((b) => b.includes("MOVED_IN_MARK")) && p.title === "이사 시험"), 200), "받은 대화가 새 칸에 안 열림: " + seen());
    assert.equal(JSON.parse(readFileSync(remoteFile, "utf8")).move_folders?.["github.com/example/move-fixture"], cwd, "고른 폴더를 기억하지 않음");

    // 4. 같은 레포 폴더가 정해지면 묻지 않고 받아 새 탭에 열고, 한 줄로 알린다.
    const S4 = randomUUID();
    const autoIn = conversation(S4, "C:\\sender\\project", "AUTO_MARK");
    const autoOffer = { ...offerOf(S4, [{ rel: `${S4}.jsonl`, gz: gz(autoIn) }]), title: "자동 시험" };
    let asked = false;
    const watch = setInterval(() => (asked ||= !!dom().offer), 50);
    const r4 = await pc.link.invoke("session_move_offer", autoOffer);
    assert.ok(same(r4.cwd, cwd), "같은 레포 폴더로 안 받음: " + JSON.stringify(r4));
    assert.equal(readFileSync(path.join(home, "projects", slug(cwd), S4 + ".jsonl"), "utf8"), autoIn);
    assert.ok(await until(() => /노트북 에서 "자동 시험" 대화가 이사 왔다/.test(dom().toast ?? ""), 50), "묻지 않고 받은 것을 안 알림: " + seen());
    shot("move-toast");
    assert.ok(await until(() => dom().panes?.some((p) => p.bubbles.some((b) => b.includes("AUTO_MARK")) && p.title === "자동 시험"), 200), "묻지 않고 받은 대화가 안 열림: " + seen());
    assert.equal(asked, false, "같은 레포 폴더가 정해졌는데 물음: " + seen());
    // 같은 대화를 다시 받아도 칸을 또 열지 않는다(이미 연 칸을 다시 연다). 받은 칸의 claude 가 이어 열며 줄을 더 적었으면
    // 이 PC 쪽이 더 길다 — 그때는 덮지 않고 묻는다.
    let settled = false;
    const again = pc.link.invoke("session_move_offer", autoOffer).finally(() => (settled = true));
    assert.ok(await until(() => settled || dom().offer, 100), "다시 보낸 같은 대화에 답이 없음: " + seen());
    clearInterval(watch);
    if (!settled) {
      assert.ok(dom().offer.notes.some((n) => /더 길다/.test(n)), "이 PC 쪽이 더 긴 것을 안 알림: " + seen());
      commands.push({ in: "offer", button: "받기" });
    }
    await again;
    await delay(1000);
    assert.equal(dom().panes.filter((p) => p.bubbles.some((b) => b.includes("AUTO_MARK"))).length, 1, "같은 대화로 칸을 또 엶: " + seen());

    // 4-2. 그 레포가 이 PC 에 없으면 원격에서 받아 와 묻지 않고 받는다 — 보낸 PC 의 홈 아래와 같은 자리에, 보낸 가지로.
    // 다음 이사는 받아 둔 폴더를 기억해 바로 쓴다. 원격에 없으면 까닭을 보이며 묻는다.
    const cloneOffer = (session, mark, repo = "clone-fixture") => {
      const senderCwd = `C:\\Users\\someone\\work\\${repo}`;
      return {
        ...offerOf(session, [{ rel: `${session}.jsonl`, gz: gz(conversation(session, senderCwd, mark)) }]),
        title: mark,
        cwd: senderCwd,
        git: { origin: `github.com/example/${repo}`, branch: "feature", head: null, dirty: 0 },
      };
    };
    asked = false;
    const watch2 = setInterval(() => (asked ||= !!dom().offer), 50);
    try {
      const S5 = randomUUID();
      const r5 = await pc.link.invoke("session_move_offer", cloneOffer(S5, "CLONED_MARK"));
      assert.ok(same(r5.cwd, cloned), "보낸 PC 와 같은 자리에 안 받아 옴: " + JSON.stringify(r5));
      assert.equal(gitIn(cloned, "rev-parse", "--abbrev-ref", "HEAD").stdout.trim(), "feature", "보낸 PC 의 가지로 안 둠");
      assert.ok(existsSync(path.join(home, "projects", slug(cloned), S5 + ".jsonl")), "받아 온 레포 자리에 대화를 안 씀");
      assert.ok(await until(() => /CLONED_MARK" 대화가 이사 왔다 — 레포를 .+ 새로 받아/.test(dom().toast ?? ""), 50), "레포를 받아 온 것을 안 알림: " + seen());
      assert.ok(await until(() => dom().panes?.some((p) => p.bubbles.some((b) => b.includes("CLONED_MARK"))), 200), "받아 온 레포의 대화가 안 열림: " + seen());
      const S6 = randomUUID();
      const r6 = await pc.link.invoke("session_move_offer", cloneOffer(S6, "CLONED_AGAIN"));
      assert.ok(same(r6.cwd, cloned), "받아 둔 폴더를 다음 이사에 안 씀: " + JSON.stringify(r6));
      assert.equal(asked, false, "레포를 받아 와 받을 이사에 창을 띄움: " + seen());
      const S7 = randomUUID();
      const missing = pc.link.invoke("session_move_offer", cloneOffer(S7, "MISSING_MARK", "missing"));
      assert.ok(await until(() => /받아 오지 못했다/.test(dom().offer?.bad ?? ""), 150), "못 받아 온 까닭을 보이며 묻지 않음: " + seen());
      commands.push({ in: "offer", button: "거절" });
      await assert.rejects(missing, /거절했다/);
      assert.ok(!existsSync(path.join(moveHome, "work", "missing")), "못 받아 온 자리를 남김");
      // 보낸 쪽에 거절이 먼저 닿고 창은 그 뒤에 걷힌다. 다음 단계의 [거절]이 이 창에 눌리지 않게 걷힌 뒤에 넘어간다.
      assert.ok(await until(() => dom().offer === null, 50), "거절한 창이 안 걷힘: " + seen());
    } finally {
      clearInterval(watch2);
    }

    // 5. 거절. 원격이 없는 폴더의 대화는 묻는다.
    const S3 = randomUUID();
    const refused = pc.link.invoke("session_move_offer", { ...offerOf(S3, [{ rel: `${S3}.jsonl`, gz: gz(conversation(S3, "C:\\x", "REFUSED_MARK")) }]), git: { dirty: 0 } });
    assert.ok(await until(() => dom().offer !== null, 100), "두 번째 받는 창이 안 뜸");
    commands.push({ in: "offer", button: "거절" });
    await assert.rejects(refused, /거절했다/);
    assert.ok(!readdirSync(path.join(home, "projects")).some((d) => existsSync(path.join(home, "projects", d, S3 + ".jsonl"))), "거절했는데 대화를 씀");

    // 6. 보내는 PC: 받는 PC(흉내)의 방에 [PC 잇기]. 이 PC 자신의 주소는 막는다.
    const room2 = randomBytes(16).toString("hex");
    host = await fakePc(relayBase, room2, randomBytes(32).toString("hex"));
    commands.push({ in: "remote", fill: ".remote-peer-form input", value: page });
    await delay(300);
    commands.push({ in: "remote", button: "PC 잇기" });
    assert.ok(await until(() => /이 PC 의 주소다/.test(dom().remote?.peerErr ?? ""), 50), "제 주소로 잇기를 안 막음: " + seen());
    commands.push({ in: "remote", fill: ".remote-peer-form input", value: `${relayBase}/r/${room2}` });
    await delay(300);
    commands.push({ in: "remote", button: "PC 잇기" });
    assert.ok(await until(() => host.st.sas && dom().remote?.peerSas === host.st.sas, 150), "두 PC 의 숫자가 안 맞음: " + JSON.stringify({ host: host.st, dom: dom().remote }));
    assert.equal(host.st.pend.kind, "pc", "PC 라고 밝히지 않음");
    assert.equal(host.st.pend.name, process.env.COMPUTERNAME || "PC");
    host.confirm();
    assert.ok(await until(() => dom().remote?.peers?.some((t) => t.includes("데스크톱") && t.includes("서로 이음")), 100), "이은 PC 가 목록에 없거나 한쪽만 이음: " + seen());
    // 한 번 이으면 서로 묶인다. 그 PC 가 이 PC 로 들어올 길(이 PC 가 만든 기기)과 이 PC 방의 소개장 열쇠를 넘기고, 그 PC 방의 열쇠를 받는다.
    {
      const saved = JSON.parse(readFileSync(remoteFile, "utf8"));
      const back = saved.devices.find((d) => d.id === saved.peers?.[0]?.device);
      assert.equal(saved.peers[0].invite, host.st.invite, "그 PC 방의 소개장 열쇠를 안 적음");
      assert.ok(back && back.kind === "pc" && back.invite === host.st.links[0]?.invite, "그 PC 가 들어올 길을 안 만듦: " + JSON.stringify(saved.devices));
      assert.equal(host.st.links[0].page, page);
      assert.equal(host.st.links[0].paired.dev, back.id);
      assert.equal(host.st.links[0].paired.pc, laptop.paired.pc, "이 PC 의 공개키가 아님");
      assert.ok(host.st.links[0].paired.jwk?.d, "그 PC 가 들어올 키를 안 넘김");
      assert.ok(!dom().remote.devices.some((t) => t.includes("데스크톱")), "묶인 PC 가 폰 목록에도 보임: " + seen());
    }
    shot("move-peers");
    // 짝지을 때 받은 컴퓨터 이름은 알아보기 어려워 바꿀 수 있다.
    commands.push({ in: "remote", click: ".remote-peers .remote-dev-acts button" });
    await delay(300);
    commands.push({ in: "remote", fill: ".remote-peer-name input", value: "집 데스크톱" });
    await delay(300);
    commands.push({ in: "remote", click: ".remote-peer-name button" });
    assert.ok(await until(() => dom().remote?.peers?.some((t) => t.startsWith("집 데스크톱")), 50), "PC 이름이 안 바뀜: " + seen());
    assert.equal(JSON.parse(readFileSync(remoteFile, "utf8")).peers?.[0]?.name, "집 데스크톱", "바꾼 이름을 저장하지 않음");
    commands.push({ in: "remote", click: ".remote-x" });
    // 끌기 전에도 옆칸 맨 아래에 이은 PC 가 늘 보인다.
    assert.ok(await until(() => !dom().remote && /집 데스크톱켜짐 · 칸을 끌어 놓으면 이사/.test(dom().pcs?.text ?? "") && !dom().pcs.link, 150), "옆칸에 이은 PC 가 켜짐으로 안 보임: " + seen());
    // 묶인 PC 에 열린 칸도 옆칸에 보인다.
    assert.ok(await until(() => dom().pcs?.panes?.includes("데스크톱 칸"), 100), "옆칸에 그 PC 의 칸이 안 보임: " + seen());
    shot("move-side");

    // 7. /move — 카드가 뜨는 동안 입력바가 잠기고, 받는 PC 의 답을 기다린 뒤 이 칸을 닫는다. 받은 대화가 새 탭으로 열려
    // 있으니 보낼 칸의 탭(첫 탭)으로 돌아간다.
    commands.push({ in: "side", down: ".tg-head" });
    assert.ok(await until(() => dom().panes?.some((p) => p.id === "%0") && dom().input && !dom().inputDisabled, 100));
    commands.push({ send: "/move" });
    assert.ok(await until(() => dom().value === "/move " && dom().palette.some((t) => t.includes("데스크톱")), 100), "/move 목록에 이은 PC 가 없음: " + seen());
    commands.push({ key: "Enter" });
    assert.ok(await until(() => /이 대화를 집 데스크톱 PC 로 이사할까/.test(dom().moveCard ?? "") && dom().inputDisabled, 100), "이사 카드가 안 뜨거나 입력바가 안 잠김: " + seen());
    assert.ok(await until(() => /KB/.test(dom().moveCard ?? ""), 100), "꾸러미를 못 만듦: " + seen());
    commands.push({ click: ".ask.move .ask-go" });
    assert.ok(await until(() => host.st.offers.length === 1, 150), "받는 PC 에 꾸러미가 안 옴: " + JSON.stringify({ error: host.st.error, dom: dom().moveCard }));
    assert.ok(await until(() => /받기를 기다린다/.test(dom().moveStep ?? ""), 50), "받는 PC 를 기다린다고 안 보임: " + seen());
    shot("move-card");
    const sent = host.st.offers[0];
    assert.equal(sent.session, sid);
    assert.equal(sent.title, "보낼 대화");
    assert.equal(sent.slug, "hachiware");
    assert.equal(sent.git.origin, "github.com/example/move-fixture");
    assert.ok(unpack(sent.files.find((f) => f.rel === `${sid}.jsonl`)).includes("MOVE_OUT_MARK"), "보낸 꾸러미에 대화가 없음");
    assert.ok(dom().panes.some((p) => p.id === "%0"), "받기 전에 칸을 닫음");
    host.release();
    assert.ok(await until(() => !dom().panes?.some((p) => p.id === "%0"), 100), "받은 뒤에 보낸 칸이 안 닫힘: " + seen());
    assert.ok(existsSync(path.join(home, "projects", slug(project), sid + ".jsonl")), "보낸 대화 파일을 지움");

    // 8. 칸을 끌어 옆칸 맨 아래의 PC 에 놓는다. 머리줄로 끌어 PC 위에 가면 놓을 곳이 켜지고, 되돌려 놓으면 아무 일이 없다.
    // 옆칸의 칸 줄을 끌어 놓으면 커밋 안 한 변경이 없으니 카드로 묻지 않고 보내고, 받으면 닫는다.
    const autoPane = dom().panes.find((p) => p.title === "자동 시험")?.id;
    assert.ok(autoPane, "끌 칸이 없음: " + seen());
    commands.push({ in: "side", down: '.prow[title="자동 시험"]' });
    await delay(500);
    commands.push({ drag: `[data-pane="${autoPane}"] .pane-head` });
    assert.ok(await until(() => dom().pcs?.dragging && dom().pcs.on, 100), "머리줄로 끌 때 PC 가 놓을 곳으로 안 켜짐: " + seen());
    assert.match(dom().pcs.text, /놓으면 옮기고 이 칸은 닫는다/);
    shot("move-dock");
    commands.push({ cancel: true });
    assert.ok(await until(() => !dom().pcs?.dragging, 50), "되돌려 놓았는데 끌기가 안 끝남: " + seen());
    await delay(1000);
    assert.equal(host.st.offers.length, 1, "PC 에 안 놓았는데 보냄");
    assert.ok(dom().panes.some((p) => p.id === autoPane), "PC 에 안 놓았는데 칸이 닫힘");
    commands.push({ drag: '.prow[title="자동 시험"]' });
    assert.ok(await until(() => dom().pcs?.dragging && dom().pcs.on, 100), "옆칸 칸 줄로 끌 때 PC 가 놓을 곳으로 안 켜짐: " + seen());
    commands.push({ drop: true });
    assert.ok(await until(() => host.st.offers.length === 2, 150), "끌어 놓았는데 안 보냄: " + JSON.stringify({ error: host.st.error, cards: dom().moveCards }));
    assert.equal(host.st.offers[1].session, S4);
    assert.equal(host.st.offers[1].title, "자동 시험");
    assert.ok(await until(() => !dom().pcs?.dragging && !dom().panes?.some((p) => p.id === autoPane), 100), "받은 뒤에 끌어 보낸 칸이 안 닫힘: " + seen());

    if (codex) {
      const sourceHome = path.join(root, "codex-from"), sourceCwd = path.join(root, "sender-project");
      mkdirSync(sourceHome); mkdirSync(sourceCwd);
      writeFileSync(path.join(sourceHome, "config.toml"), codexConfig(sourceCwd, "danger-full-access", "never"));
      const generate = promisify(execFile)(codex, ["exec", "--json", "--skip-git-repo-check", "PHONE_CODEX_SUB"], {
        cwd: sourceCwd, env: { ...env, CODEX_HOME: sourceHome }, windowsHide: true, timeout: 30000,
      });
      generate.child.stdin.end();
      await generate;
      const logs = readdirSync(path.join(sourceHome, "sessions"), { recursive: true }).filter(p => p.endsWith(".jsonl")).map(rel => {
        const data = readFileSync(path.join(sourceHome, "sessions", rel), "utf8");
        return { rel: "sessions/" + rel.replaceAll("\\", "/"), data, meta: JSON.parse(data.split("\n", 1)[0]).payload };
      });
      const parent = logs.find(log => log.data.includes("PHONE_CODEX_SUB_ANSWER"));
      assert.ok(parent, "보낸 Codex 본 대화 파일이 없다");
      const child = logs.find(log => log.meta.source?.subagent?.thread_spawn?.parent_thread_id === parent.meta.id);
      assert.ok(child, "보낸 Codex 서브에이전트 파일이 없다");
      const codexOffer = { ...offerOf(parent.meta.id, [parent, child].map(log => ({ rel: log.rel, gz: gz(log.data) }))),
        agent: "codex", cwd: sourceCwd, title: "Codex 이사", git: { origin: "github.com/example/move-fixture", dirty: 0 } };
      const received = await pc.link.invoke("session_move_offer", codexOffer);
      assert.equal(received.agent, "codex");
      assert.equal(received.session, parent.meta.id);
      assert.ok(same(received.cwd, cwd));
      const moved = () => dom().panes?.find(p => p.title === "Codex 이사");
      assert.ok(await until(() => moved()?.disabled === false && moved().bubbles.includes("PHONE_CODEX_SUB_ANSWER"), 150), "받는 폴더에서 Codex 대화를 못 엶: " + seen());
      assert.equal(moved().approval, "on-request", "보낸 PC의 승인 모드가 따라옴");
      assert.equal(readFileSync(path.join(codexHome, child.rel), "utf8"), child.data);
      assert.equal(JSON.parse(readFileSync(path.join(codexHome, parent.rel), "utf8").split("\n", 1)[0]).payload.cwd, sourceCwd);
      const blocked = assert.rejects(pc.link.invoke("session_move_offer", codexOffer), /같은 Codex 대화가 열려 있어/);
      assert.ok(await until(() => dom().offer, 100));
      if (!dom().offer.bad) commands.push({ in: "offer", button: "받기" });
      await blocked;
      assert.ok(await until(() => dom().offer?.bad, 50));
      commands.push({ in: "offer", button: "거절" });
      assert.ok(await until(() => dom().offer === null, 50));
      commands.push({ pane: moved().id, send: "PHONE_CODEX_CONTINUE" });
      assert.ok(await until(() => continued && moved()?.bubbles.includes("PHONE_CODEX_CONTINUE_ANSWER") && moved().disabled === false, 150), "같은 문맥으로 Codex 대화를 이어 쓰지 못함: " + seen());
      commands.push({ drag: `[data-pane="${moved().id}"] .pane-head` });
      assert.ok(await until(() => dom().pcs?.dragging && dom().pcs.on, 100), "Codex 칸을 놓을 수 없다: " + seen());
      commands.push({ drop: true });
      assert.ok(await until(() => host.st.offers.length === 3, 150), "Codex 이사 꾸러미를 보내지 못함: " + seen());
      const sent = host.st.offers[2];
      assert.equal(sent.agent, "codex");
      assert.equal(sent.session, parent.meta.id);
      assert.ok(unpack(sent.files.find(file => file.rel === parent.rel)).includes("PHONE_CODEX_CONTINUE"));
      assert.equal(unpack(sent.files.find(file => file.rel === child.rel)), child.data);
      assert.ok(await until(() => !moved(), 100), "받았다는 답 뒤에 Codex 칸이 안 닫힘");
      console.log("Codex 대화·서브에이전트 파일을 받는 폴더에서 이어 쓰고 다시 보내기 확인");
    }

    // 9. 기기 묶음. 폰은 붙은 PC 에서 묶인 PC 와, 그 PC 가 이 PC 에 준 열쇠로 만든 소개장을 받는다(비밀키는 폰이 만든다).
    const hmac = (key, roomId, dev, pub, name) => createHmac("sha256", Buffer.from(key, "hex")).update(`chiispace-invite\n${roomId}\n${dev}\n${pub}\n${name}`).digest();
    const g = await ph.link.invoke("group_pcs", {});
    const desk = g.pcs.find((x) => x.name === "집 데스크톱");
    assert.ok(desk && desk.page === `${relayBase}/r/${room2}/` && g.me, "묶인 PC 가 폰에 안 보임: " + JSON.stringify(g));
    const phoneKey = await newKey();
    const inv = await ph.link.invoke("group_invite", { peer: desk.id, pub: b64u(phoneKey.pub) });
    assert.deepEqual([inv.invite.name, inv.invite.by, inv.page, inv.pcName], ["iPhone", "0123456789abcdef", desk.page, "집 데스크톱"]);
    assert.equal(inv.invite.mac, b64u(hmac(host.st.invite, room2, inv.dev, b64u(phoneKey.pub), "iPhone")), "소개장이 그 PC 의 열쇠로 만든 것이 아님");
    await assert.rejects(ph.link.invoke("group_link", {}), /폰에서는 부를 수 없는/);
    // 다른 PC(노트북 흉내)가 이 PC 와 묶으면, 그 PC 의 소개장을 든 새 폰을 숫자 확인 없이 들인다. 소개장이 조금이라도 다르면 안 들인다.
    const room3 = randomBytes(16).toString("hex");
    const lapKey = await newKey();
    const lap = await pc.link.invoke("group_link", { name: "노트북", page: `${relayBase}/r/${room3}/`, paired: { dev: "fedcba9876543210", jwk: lapKey.jwk, pc: b64u(lapKey.pub) }, invite: randomBytes(32).toString("hex") });
    assert.equal(lap.name, process.env.COMPUTERNAME || "PC");
    assert.ok(/^[0-9a-f]{64}$/.test(lap.invite), "소개장 열쇠를 안 줌");
    const tabKey = await newKey();
    const tabDev = randomBytes(8).toString("hex");
    const invite = { by: laptop.paired.dev, pub: b64u(tabKey.pub), name: "iPad", mac: b64u(hmac(lap.invite, room, tabDev, b64u(tabKey.pub), "iPad")) };
    let turnedAway = false;
    const forged = new Link({ url: wsUrl, paired: { dev: tabDev, jwk: tabKey.jwk, pc: laptop.paired.pc, invite: { ...invite, name: "iPod" } }, onStatus: () => {}, onEvent: () => {}, onUnpaired: () => (turnedAway = true) });
    links.push(forged);
    forged.start();
    assert.ok(await until(() => turnedAway, 100), "이름을 바꾼 소개장으로 들어옴");
    const tab = open({ dev: tabDev, jwk: tabKey.jwk, pc: laptop.paired.pc, invite });
    assert.ok(await tab.open(), "소개받은 폰이 안 붙음");
    assert.ok(Array.isArray(await tab.link.invoke("remote_panes", {})), "소개받은 폰이 칸 목록을 못 봄");
    const admitted = JSON.parse(readFileSync(remoteFile, "utf8")).devices.find((d) => d.id === tabDev);
    assert.deepEqual([admitted?.name, admitted?.kind, admitted?.via], ["iPad", undefined, "노트북"], "소개받은 폰을 잘못 적음");
    assert.ok((await ph.link.invoke("group_pcs", {})).pcs.some((x) => x.name === "노트북" && x.page === `${relayBase}/r/${room3}/`), "새로 묶인 PC 가 폰 목록에 없음");

    // 10. 폰 화면(헤드리스 Edge, 아이폰 크기) 하나에 묶인 PC 가 다 뜬다. 이 PC 와 짝지은 폰으로 열면 묶인 데스크톱에 소개장으로 들어가
    // 그 PC 의 칸이 보이고, 꺼진 PC(노트북 흉내)는 꺼져 있다고 보인다. 다른 PC 의 칸을 누르면 그 PC 로 묻는다.
    if (edge) {
      const browser = await phoneBrowser(path.join(root, "edge-profile"));
      try {
        await browser.send("Page.navigate", { url: page });
        assert.ok(await until(async () => (await browser.evaluate("document.readyState").catch(() => "")) === "complete", 100), "폰 화면이 안 뜸");
        await browser.evaluate(`localStorage.setItem("chiispace.paired:" + location.pathname, ${JSON.stringify(JSON.stringify(phone.paired))}); location.reload(); true`);
        const sections = () =>
          browser
            .evaluate(`[...document.querySelectorAll('.m-pc')].map(s => ({ name: s.querySelector('.m-pc-name')?.textContent ?? null, state: s.querySelector('.m-pc-state')?.textContent ?? null, rows: [...s.querySelectorAll('.m-row-title')].map(e => e.textContent), hrefs: [...s.querySelectorAll('.m-row')].map(e => e.getAttribute('href')) }))`)
            .catch(() => []);
        let list = [];
        const deskOf = () => list.find((x) => x.name === "집 데스크톱");
        assert.ok(
          await until(async () => {
            list = await sections();
            return list.length === 3 && deskOf()?.state === "켜짐" && deskOf().rows.includes("데스크톱 칸") && list[0].rows.includes("이사 시험") && list[0].state === "켜짐";
          }, 300),
          "폰 한 화면에 묶인 PC 가 안 뜸: " + JSON.stringify(list),
        );
        assert.equal(list.find((x) => x.name === "노트북")?.state, "꺼져 있다", "꺼진 PC 를 꺼졌다고 안 보임: " + JSON.stringify(list));
        assert.equal(deskOf().hrefs[0], `#/pc/${room2}/p/%257`, "다른 PC 의 칸 주소에 그 PC 가 안 붙음");
        assert.ok([...host.st.devices.keys()].some((k) => k !== "0123456789abcdef"), "소개장을 든 폰을 데스크톱이 안 들임");
        if (process.env.CHIISPACE_TEST_SCREENSHOT === "1") await browser.shot(path.join(root, "phone-group.png"));
        const before = host.st.calls.length;
        await browser.evaluate(`location.hash = ${JSON.stringify(deskOf().hrefs[0])}; true`);
        assert.ok(await until(async () => (await browser.evaluate("document.querySelector('.m-head .m-title')?.textContent ?? ''").catch(() => "")) === "데스크톱 칸", 100), "다른 PC 의 칸이 안 열림");
        assert.ok(await until(() => host.st.calls.slice(before).some((c) => c !== "remote_panes" && c !== "group_pcs"), 100), "다른 PC 의 칸 화면이 그 PC 로 묻지 않음: " + JSON.stringify(host.st.calls.slice(before)));
      } finally {
        browser.close();
      }
    } else console.log("Edge 가 없어 폰 화면 묶음 검증은 건너뜀");
    console.log("세션이사 확인", root);
  } catch (e) {
    writeFileSync(path.join(root, "failure.json"), JSON.stringify({ latest, host: host?.st ?? null }));
    console.error("세션이사 검증 기록", root);
    throw e;
  } finally {
    host?.release();
    host?.close();
    for (const l of links) l.stop();
    if (app && app.exitCode === null) {
      spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-Process -Id ${app.pid} -ErrorAction SilentlyContinue).CloseMainWindow()`], { windowsHide: true });
      for (let i = 0; i < 100 && app.exitCode === null; i++) await delay(100);
      if (app.exitCode === null) app.kill();
    }
    killTree(relay.pid);
    server.closeAllConnections();
    server.close();
  }
  guard("사용자 세션·폰 연결 파일 보호");
});
