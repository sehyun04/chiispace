import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { ChatPane, type Transport } from "./Chat";
import { MoveCard, type Peer } from "./MoveCard";
import { moveLock, setMovable } from "./session-move";
import { StreamBar, effortLabel, folderLabel, modelLabel } from "./StreamBar";
import { titleFrom } from "./claude-stream";
import { agentActive, blockingPrompt, codexItems, hydrateCodexAgent, initialCodex, reduceCodex, resumedCodex, type CodexAgent, type CodexStream, type Data, type Request } from "./codex-stream";
import { CodexSubagents, CodexSubagentView } from "./CodexSubagents";
import { CodexRequestCards } from "./CodexRequestCards";
import { codexPhoneChild, codexPhoneSnapshot, type CodexPhoneCall } from "./codex-phone";
import { codexInput } from "./codex-images";
import type { Picture } from "./images";
import { limitMeter, type Meter } from "./usage";
import { updateCodexUsage, useCodexUsage } from "./useCodexUsage";
import { codexSettingsPending, codexThreadsInFolder, missingUnstarted, type CodexSettings, type StreamChat } from "./stream-session";
import { ago, barCommands, mergeCommands, type PaletteCommand } from "./palette";
import { CODEX_COMMANDS, codexCommand, codexPrompt, mcpReport, skillsReport, usageReport } from "./codex-commands";
import type { SubTarget } from "./SubagentView";

type Session = Extract<StreamChat, { agent: "codex" }>;
type Event = { id: string; run: string; seq: number; message: Data };
const sandboxModes: Record<string, string> = { readOnly: "read-only", workspaceWrite: "workspace-write", dangerFullAccess: "danger-full-access" };

export function CodexStreamPane({ ref, id, chat, slug, name, title, focused, onTitle, onBusy, onChange, onAgents, onDisconnect, onFolder, onResume, onNew, onTerminal, onMoved }: {
  ref: Ref<() => Promise<void>>;
  id: string; chat: Session; slug?: string; name?: string; title?: string; focused: boolean;
  onTitle: (id: string, title: string) => void;
  onBusy: (id: string, busy: boolean) => void;
  onChange: (id: string, patch: Partial<Session>) => void;
  onAgents: (id: string, session: string, run: string, agents: CodexAgent[]) => void;
  onDisconnect: (id: string, session: string, run: string) => void;
  /** 폴더 칩에서 다른 폴더를 골랐다. 부른 쪽이 그 폴더의 새 대화로 칸을 다시 연다. */
  onFolder: (id: string, agent: "codex", cwd: string) => void;
  /** `/resume` 에서 사용자가 고른 지난 대화로 이 칸을 다시 연다. */
  onResume: (id: string, session: string) => void;
  onNew: (id: string, model?: string) => void;
  /** 로그인처럼 터미널이 꼭 필요한 일을 새 탭의 터미널에서 돌린다. */
  onTerminal: (cmd: string, title: string) => void;
  onMoved: () => void;
}) {
  const [state, setState] = useState<CodexStream>(initialCodex);
  const latest = useRef(state);
  const put = (next: CodexStream) => { latest.current = next; setState(next); };
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState("");
  const [boot, setBoot] = useState(0);
  const reconnecting = useRef(false);
  const [models, setModels] = useState<Data[]>([]);
  const [settings, setSettings] = useState<CodexSettings & { sandbox?: Data }>({});
  const settingsRef = useRef(settings);
  const appliedSettings = useRef<CodexSettings>({});
  const isSettingsPending = (choices = models) => {
    const applied = appliedSettings.current;
    const defaultEffort = choices.find(m => m.model === applied.model || m.id === applied.model)?.defaultReasoningEffort;
    return codexSettingsPending(settingsRef.current, applied, defaultEffort);
  };
  const configure = (patch: CodexSettings) => {
    settingsRef.current = { ...settingsRef.current, ...patch };
    setSettings(settingsRef.current);
    onChange(id, { ...patch, settingsPending: isSettingsPending() });
  };
  const [status, setStatus] = useState(false);
  const [inspection, setInspection] = useState<{ title: string; text: string } | null>(null);
  const [subagent, setSubagent] = useState<SubTarget>();
  const [answering, setAnswering] = useState<string | number | null>(null);
  const replying = useRef(false);
  const [dispatching, setDispatching] = useState(false);
  const sending = useRef(false);
  const sentHere = useRef(false);
  const moving = useRef(false);
  const [moveTo, setMoveTo] = useState<{ peer: Peer; auto: boolean }>();
  const run = useRef("");
  const opening = useRef<Event[] | null>(null);
  const seq = useRef(0);
  const titled = useRef(false);
  const modelSelect = useRef<HTMLSelectElement>(null);
  const report = (error: unknown) => {
    const message = String(error);
    setFailure(message.endsWith(" already has an active writer")
      ? "다른 Codex 연결이 이 대화를 사용 중이야. 그 칸이나 터미널을 닫은 뒤 다시 연결해 줘."
      : message);
  };
  const stop = (token = run.current) => token ? invoke<void>("codex_stream_stop", { id, run: token }) : Promise.resolve();
  const request = (method: string, params: Data = {}) => invoke<Data>("codex_stream_request", { id, run: run.current, method, params });
  const usage = useCodexUsage(() => request("account/rateLimits/read"), ready, state.busy);
  const openThread = async (method: "thread/start" | "thread/resume", params: Data) => {
    const events: Event[] = [];
    opening.current = events;
    try { return { result: await request(method, params), events }; }
    catch (e) {
      if (opening.current === events) opening.current = null;
      throw e;
    }
  };
  const applyThread = ({ result, events }: Awaited<ReturnType<typeof openThread>>, unstarted: boolean, saved?: CodexSettings) => {
    setInspection(null);
    setSubagent(undefined);
    if (opening.current === events) opening.current = null;
    // 응답과 함께 온 알림은 새 대화 ID를 세운 뒤에 해석해야 복원 중 도착한 질문도 그려진다.
    put(events.reduce((state, event) => reduceCodex(state, event.message), resumedCodex(result.thread)));
    appliedSettings.current = { model: result.model, effort: result.reasoningEffort ?? undefined, approvalPolicy: result.approvalPolicy };
    const options = { model: saved?.model ?? appliedSettings.current.model,
      effort: saved?.effort ?? appliedSettings.current.effort,
      approvalPolicy: saved?.approvalPolicy ?? appliedSettings.current.approvalPolicy, sandbox: result.sandbox };
    settingsRef.current = options;
    setSettings(options);
    onChange(id, { session: result.thread.id, cwd: result.cwd, unstarted, ...options, settingsPending: isSettingsPending() });
  };
  useEffect(() => {
    let active = true;
    let token = "";
    let unlisten: (() => void) | undefined;
    setReady(false);
    setFailure("");
    sentHere.current = false;
    seq.current = 0;
    put(initialCodex);
    void (async () => {
      unlisten = await listen<Event>("codex:stream", ({ payload }) => {
        if (!active || payload.id !== id || payload.run !== token) return;
        seq.current = Math.max(seq.current, payload.seq);
        const m = payload.message;
        if (m.method === "chiispace/exit") { setReady(false); put({ ...latest.current, busy: false, prompts: [] }); report(m.params.error || "Codex 연결이 종료됐다"); return; }
        if (m.method === "account/rateLimits/updated") { updateCodexUsage(m.params); return; }
        if (opening.current) { opening.current.push(payload); return; }
        if (chat.imported && sentHere.current && m.method === "turn/completed"
          && m.params.threadId === latest.current.thread && m.params.turn.status === "completed") {
          onChange(id, { imported: false });
        }
        if (m.method === "thread/name/updated" && m.params.threadId === latest.current.thread && m.params.threadName) onTitle(id, m.params.threadName);
        put(reduceCodex(latest.current, m));
      });
      if (!active) { unlisten(); return; }
      try {
        token = await invoke<string>("codex_stream_start", { id, cwd: chat.cwd });
        if (!active) { await stop(token); return; }
        run.current = token;
        await request("initialize", { clientInfo: { name: "chiispace", title: "치이스페", version: "0.1.0" }, capabilities: { experimentalApi: true } });
        if (!active) return;
        // 터미널의 /resume·/cd로 폴더도 달라질 수 있다. 복원은 서버가 저장한 현재 폴더를 따른다.
        const options: Data = chat.session ? { threadId: chat.session } : chat.cwd ? { cwd: chat.cwd } : {};
        let localPermissions: Data | undefined;
        if (chat.imported) {
          // Resume can inherit the sender's approval and sandbox from the rollout. Use the receiving project's effective defaults.
          localPermissions = await request("thread/start", { cwd: chat.cwd, ephemeral: true });
          if (!active) return;
          const { activePermissionProfile, approvalsReviewer, approvalPolicy, runtimeWorkspaceRoots } = localPermissions;
          const profile = activePermissionProfile?.id;
          const sandbox = sandboxModes[localPermissions.sandbox?.type];
          if ((!profile && !sandbox) || !approvalPolicy || !approvalsReviewer) {
            throw new Error("받는 PC의 Codex 권한 설정을 확인하지 못했다");
          }
          Object.assign(options, { cwd: chat.cwd, approvalPolicy, approvalsReviewer, runtimeWorkspaceRoots,
            ...(profile ? { permissions: profile } : { sandbox }) });
        }
        let unstarted = !chat.session;
        let opened: Awaited<ReturnType<typeof openThread>>;
        try {
          opened = await openThread(chat.session ? "thread/resume" : "thread/start", options);
        } catch (e) {
          // 첫 전송 직후 앱 저장이 늦어져도 실제 대화를 먼저 찾는다. 미전송·이력 없음이 함께 확인돼야 새로 연다.
          if (!missingUnstarted(chat, e)) throw e;
          opened = await openThread("thread/start", chat.cwd ? { cwd: chat.cwd } : {});
          unstarted = true;
        }
        if (!active) return;
        if (localPermissions && ["approvalPolicy", "approvalsReviewer", "sandbox", "activePermissionProfile"].some(
          key => JSON.stringify(opened.result[key]) !== JSON.stringify(localPermissions[key]))) {
          throw new Error("받는 PC의 Codex 권한으로 대화를 열지 못했다");
        }
        applyThread(opened, unstarted, chat);
        titled.current = !unstarted;
        const choices: Data[] = [];
        let cursor: string | null = null;
        do {
          const page = await request("model/list", { cursor, limit: 100 });
          choices.push(...(page.data ?? [])); cursor = page.nextCursor;
        } while (cursor && active);
        if (!active) return;
        setModels(choices);
        onChange(id, { settingsPending: isSettingsPending(choices) });
        setReady(true);
      } catch (e) {
        if (active) report(e);
        await stop(token).catch(() => {});
      }
    })().catch(e => { if (active) report(e); });
    return () => {
      active = false;
      unlisten?.();
      if (token) void stop(token).catch(() => {});
      if (run.current === token) run.current = "";
    };
    // 서버가 발급한 대화 ID를 저장해도 현재 프로세스를 다시 띄우지 않는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, boot]);
  const thread = state.thread;
  useEffect(() => {
    if (ready && thread) onAgents(id, thread, run.current, state.agents);
  }, [id, ready, thread, chat.session, state.agents, onAgents]);
  useEffect(() => {
    if (!ready || !thread) return;
    const token = run.current;
    return () => onDisconnect(id, thread, token);
  }, [id, ready, thread, onDisconnect]);
  const agentsBusy = state.agents.some(agentActive);
  useEffect(() => { onBusy(id, (!ready && !failure) || state.busy || dispatching || !!moveTo || (ready && agentsBusy)); }, [id, ready, failure, state.busy, dispatching, agentsBusy, moveTo, onBusy]);
  const unknownAgents = state.agents.filter(a => a.status === "unknown").map(a => a.thread).join(",");
  useEffect(() => {
    let active = true;
    for (const threadId of unknownAgents.split(",").filter(Boolean)) {
      void request("thread/read", { threadId, includeTurns: true }).then(r => {
        if (active && r.thread) put(hydrateCodexAgent(latest.current, r.thread));
      }).catch(() => {});
    }
    return () => { active = false; };
    // 목록이 같으면 다시 읽지 않는다. 폴링이나 답 조각마다 이력을 다시 읽으면 요청이 계속 취소된다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unknownAgents]);
  useEffect(() => {
    if (ready && focused) (window as unknown as { __chats?: Record<string, HTMLTextAreaElement | null> }).__chats?.[id]?.focus();
  }, [ready, focused, id]);

  const releaseThread = async (change: () => void) => {
    const token = run.current;
    await stop(token);
    if (run.current === token) change();
  };
  const changeIdleThread = (change: () => void) => {
    if (!ready || moving.current || sending.current || latest.current.busy || latest.current.agents.some(agentActive)) return;
    sending.current = true; setDispatching(true);
    void releaseThread(change).catch(report).finally(() => { sending.current = false; setDispatching(false); });
  };
  useImperativeHandle(ref, () => async () => {
    if (moving.current || sending.current || replying.current || latest.current.busy || latest.current.agents.some(agentActive)) {
      throw new Error("진행 중인 답과 서브에이전트가 끝난 뒤 터미널로 옮겨 줘");
    }
    sending.current = true;
    setDispatching(true);
    try {
      await stop();
    } catch (e) {
      report(e);
      throw e;
    } finally {
      setReady(false);
      sending.current = false;
      setDispatching(false);
    }
  });
  const send = async (text: string, images?: readonly Pick<Picture, "url">[], allowCommands = true) => {
    if (moving.current) throw new Error("다른 PC로 이사하는 중이야");
    if (!ready || sending.current) throw new Error("Codex 연결을 기다려 줘");
    sending.current = true; setDispatching(true); setFailure("");
    try {
      const [rawCommand, ...args] = !allowCommands || images?.length ? [""] : text.split(/\s+/);
      const command = rawCommand.startsWith("/") ? codexCommand(rawCommand) : rawCommand;
      if (args.length && ["/mcp", "/skills", "/diff", "/pwd", "/usage", "/warnings", "/copy", "/agents"].includes(command)) {
        throw new Error("이 조회 명령은 추가 인자를 받지 않아. 인자를 지우고 다시 보내 줘.");
      }
      if (command === "/model") { modelSelect.current?.focus(); return; }
      if (command === "/status" || command === "/permissions") { setStatus(true); return; }
      if (command === "/new" || command === "/clear") {
        if (latest.current.busy || latest.current.agents.some(agentActive)) throw new Error("진행 중인 답과 서브에이전트가 끝난 뒤 새 대화를 열어 줘");
        await releaseThread(() => { onTitle(id, "새 대화"); onNew(id, settingsRef.current.model); });
        return;
      }
      if (command === "/compact") { await request("thread/compact/start", { threadId: latest.current.thread }); return; }
      if (command === "/rename") {
        if (!args.length) throw new Error("/rename 뒤에 대화 이름을 적어 줘");
        // 첫 턴 전에는 Codex의 rollout이 비어 있어 서버 메타데이터 갱신이 실패할 수 있다.
        titled.current = true;
        onTitle(id, args.join(" ")); return;
      }
      if (command === "/mcp") {
        const servers: Data[] = [];
        let cursor: string | null = null;
        do {
          const page = await request("mcpServerStatus/list", { threadId: latest.current.thread, cursor, limit: 100, detail: "toolsAndAuthOnly" });
          servers.push(...(page.data ?? [])); cursor = page.nextCursor;
        } while (cursor);
        setInspection({ title: "MCP 서버와 도구", text: mcpReport(servers) }); return;
      }
      if (command === "/skills") {
        const result = await request("skills/list", { cwds: chat.cwd ? [chat.cwd] : [], forceReload: false });
        setInspection({ title: "스킬", text: skillsReport(result.data ?? []) }); return;
      }
      if (command === "/diff") {
        const root = chat.cwd || await invoke<string>("home_dir");
        setInspection({ title: "작업 폴더의 Git 변경", text: await invoke<string>("git_diff", { root }) }); return;
      }
      if (command === "/pwd") { setInspection({ title: "작업 폴더", text: chat.cwd || await invoke<string>("home_dir") }); return; }
      if (command === "/usage") { setInspection({ title: "사용 한도", text: usageReport(await request("account/rateLimits/read")) }); return; }
      if (command === "/warnings") { setInspection({ title: "경고", text: latest.current.warnings?.join("\n\n") || "이 실행에서 받은 경고가 없다" }); return; }
      if (command === "/copy") {
        const last = [...codexItems(latest.current.entries)].reverse().find(i => i.kind === "bubble" && i.role === "assistant");
        if (!last || last.kind !== "bubble") throw new Error("복사할 답이 아직 없어");
        await writeText(last.text); setInspection({ title: "복사", text: "마지막 답을 복사했어" }); return;
      }
      if (command === "/agents") { setInspection({ title: "서브에이전트", text: latest.current.agents.map(a => `${a.label} · ${a.status}`).join("\n") || "이 대화에서 부른 서브에이전트가 없다" }); return; }
      const prompt = codexPrompt(command, args);
      if (prompt && latest.current.busy) throw new Error("진행 중인 답을 먼저 멈춰 줘");
      if (command.startsWith("/") && !prompt) throw new Error("이 명령은 아직 대화창에서 지원하지 않아. 머리줄의 [터미널]에서 같은 대화로 열 수 있어.");
      const current = latest.current;
      if (current.prompts.some(p => p.params.threadId === current.thread && blockingPrompt(p))) throw new Error("기다리는 질문에 먼저 답해 줘");
      // 응답을 받기 전에 앱이 닫혀도 이미 보낸 대화를 빈 칸으로 바꿔 버리지 않는다.
      onChange(id, { unstarted: false });
      const input = codexInput(prompt ?? text, images);
      const steering = current.busy && current.turn;
      const options = settingsRef.current;
      sentHere.current = true;
      const result = steering
        ? await request("turn/steer", { threadId: current.thread, expectedTurnId: current.turn, input })
        : await request("turn/start", { threadId: current.thread, input, model: options.model,
          effort: options.effort, approvalPolicy: options.approvalPolicy });
      if (!steering) {
        appliedSettings.current = options;
        onChange(id, { settingsPending: isSettingsPending() });
      }
      if (result.turn && !latest.current.turn) put(reduceCodex(latest.current, { method: "turn/started", params: { threadId: current.thread, turn: result.turn } }));
      if (!titled.current) {
        const title = titleFrom(text) || (images?.length ? "그림 첨부" : "");
        if (title) { titled.current = true; onTitle(id, title); }
      }
    } catch (e) { report(e); throw e; }
    finally { sending.current = false; setDispatching(false); }
  };
  const interrupt = async (turn: string) => {
    const current = latest.current;
    if (current.turn !== turn) throw new Error("이미 끝났거나 다른 작업이다");
    await request("turn/interrupt", { threadId: current.thread, turnId: turn });
  };
  const transport: Transport = {
    isCommand: text => text.startsWith("/"),
    images: true,
    send,
    interrupt: () => {
      const turn = latest.current.turn;
      if (turn) void interrupt(turn).catch(report);
    },
  };
  const answer = async (prompt: Request, result?: Data, error?: string) => {
    if (moving.current) throw new Error("다른 PC로 이사하는 중이야");
    if (replying.current) throw new Error("다른 요청에 답하는 중이다");
    replying.current = true;
    setAnswering(prompt.id); setFailure("");
    try {
      await invoke("codex_stream_answer", { id, run: run.current, requestId: prompt.id, threadId: prompt.params.threadId, result, error });
      put({ ...latest.current, prompts: latest.current.prompts.filter(p => p !== prompt) });
    } finally {
      replying.current = false;
      setAnswering(null);
    }
  };
  const phoneAction = useRef<((call: CodexPhoneCall) => Promise<unknown>) | null>(null);
  phoneAction.current = async ({ session, run: token, action }) => {
    const current = latest.current;
    if (session !== current.thread || token !== run.current || opening.current) throw new Error("PC 칸의 대화가 바뀌었다");
    if (action.kind === "snapshot") return codexPhoneSnapshot(current, token, seq.current, ready);
    if (!ready || action.run !== token) throw new Error("PC의 Codex 대화창이 준비되지 않았다");
    if (action.kind === "send") {
      if (action.turn !== current.turn) throw new Error("PC의 작업 상태가 바뀌었다. 다시 보내 줘");
      await send(action.text, action.images.map(url => ({ url })), false);
    } else if (action.kind === "interrupt") {
      await interrupt(action.turn);
    } else if (action.kind === "child") {
      if (!current.agents.some(a => a.thread === action.threadId)) throw new Error("이 Codex 대화의 서브에이전트가 아니다");
      const result = await request("thread/read", { threadId: action.threadId, includeTurns: true });
      if (result.thread?.id !== action.threadId) throw new Error("서브에이전트 기록을 찾지 못했다");
      return { thread: codexPhoneChild(result.thread) };
    } else {
      const prompt = current.prompts.find(p => p.id === action.requestId && p.params.threadId === action.threadId);
      if (!prompt) throw new Error("이미 답했거나 없는 요청이다");
      await answer(prompt, action.result);
    }
  };
  useEffect(() => {
    let active = true;
    const off = listen<CodexPhoneCall>("remote:codex-call", ({ payload }) => {
      if (!active || payload.id !== id) return;
      const { call } = payload;
      const reply = (value?: unknown, error?: string) => invoke("remote_codex_reply", { call, value, error });
      void phoneAction.current?.(payload).then(value => reply(value), e => reply(undefined, String(e))).catch(() => {});
    });
    return () => { active = false; void off.then(fn => fn()); };
  }, [id]);
  const selected = models.find(m => m.model === settings.model || m.id === settings.model);
  const disabled = !ready || state.busy || dispatching || agentsBusy || !!moveTo;
  const rendered = codexItems(state.entries);
  // 입력바 위 줄은 Claude 칸과 같은 부품(StreamBar)이다. 항목·순서·상태 표가 두 칸에서 같아야 한다.
  const policy = typeof settings.approvalPolicy === "string" ? settings.approvalPolicy : "custom";
  const policyName = APPROVALS.find(([v]) => v === policy)?.[1] ?? "기존 설정";
  const efforts: string[] = (selected?.supportedReasoningEfforts ?? []).map((e: Data) => e.reasoningEffort);
  const effort = settings.effort ?? selected?.defaultReasoningEffort;
  const fiveHour = usage?.fiveHour && limitMeter("5시간", usage.fiveHour);
  const sevenDay = usage?.sevenDay && limitMeter("7일", usage.sevenDay);
  // 줄과 `/` 명령이 같은 항목에서 나온다(Claude 칸과 같다).
  const bar: Parameters<typeof StreamBar>[0] = {
    model: {
      label: "모델", aria: "Codex 모델", selectRef: modelSelect, value: settings.model ?? "", disabled,
      choices: [...(selected ? [] : [{ value: settings.model ?? "", label: settings.model ?? "기본" }]), ...models.map(m => ({ value: m.model, label: m.displayName ?? m.model }))],
      onChange: v => { const m = models.find(m => m.model === v); configure({ model: v, effort: m?.defaultReasoningEffort }); },
    },
    effort: efforts.length ? {
      label: "추론", aria: "Codex 추론", value: effort ?? "", disabled,
      choices: efforts.map(v => ({ value: v, label: effortLabel(v) })),
      onChange: v => configure({ effort: v }),
    } : undefined,
    permission: {
      label: "권한", aria: "Codex 승인", value: policy, disabled,
      choices: [...(policy === "custom" ? [{ value: "custom", label: "기존 설정" }] : []), ...APPROVALS.map(([value, label]) => ({ value, label }))],
      onChange: v => configure({ approvalPolicy: v }),
    },
    statusOpen: status,
    onStatus: () => setStatus(v => !v),
    folder: { path: chat.cwd, fresh: !state.entries.length, disabled, onPick: to => changeIdleThread(() => onFolder(id, "codex", to)) },
    statusClass: "codex-status",
    meter: fiveHour,
    meters: [fiveHour, sevenDay].filter((m): m is Meter => !!m),
    status: [
      ["모델", modelLabel(selected?.displayName, settings.model)],
      ["추론", effort ? effortLabel(effort) : "기본"],
      ["권한", `${policyName} · 샌드박스 ${settings.sandbox?.type ?? "기존 설정"}`],
      ["폴더", folderLabel(chat.cwd)],
      ["사용 토큰", state.tokens ?? "집계 전"],
      ["대화", state.thread || "연결 중"],
    ],
  };
  const toolbar = <StreamBar {...bar} />;
  const moveBlock = () => moveLock({ agent: "codex", alive: ready && !!run.current, moving: moving.current,
    busy: latest.current.busy || sending.current || replying.current || latest.current.prompts.some(blockingPrompt),
    tasks: latest.current.agents.filter(agentActive).length, talked: !chat.unstarted && !!latest.current.entries.length });
  const move = (peer: Peer, auto: boolean) => {
    const why = moveBlock();
    if (why) { report(why); return; }
    moving.current = true;
    setMoveTo({ peer, auto });
  };
  const dropTo = useRef<(peer: string) => void>(() => {});
  dropTo.current = (peer) => {
    const token = run.current;
    void invoke<{ peers: Peer[] }>("remote_status").then(({ peers }) => {
      const target = peers.find(p => p.id === peer);
      if (target && run.current === token) move(target, true);
    }, report);
  };
  const moveReason = moveBlock();
  useEffect(() => {
    setMovable(id, { lock: moveReason, drop: (peer) => dropTo.current(peer) });
    return () => setMovable(id, null);
  }, [id, moveReason]);
  const peers = useRef<Peer[]>([]);
  // 지난 대화는 서버가 준 목록에서 사용자가 고른다. 서버가 준 id 라 그대로 thread/resume 한다(CLAUDE.md "새 Codex 칸은 서버가 준 ID만").
  const titles = useRef(new Map<string, string>());
  const paneCommands: PaletteCommand[] = [
    ...(disabled ? [] : [{
      name: "resume",
      hint: "지난 대화 고르기 — 이 폴더",
      empty: "이 폴더에 지난 대화가 없다",
      // 출처를 안 주면 서버가 대화형(CLI)만 돌려줘 대화창의 이력이 빠진다.
      load: async () => {
        const threads = await codexThreadsInFolder(chat.cwd, cursor =>
          request("thread/list", { cursor, limit: 100, sortKey: "updated_at", sourceKinds: ["cli", "vscode", "appServer"] }));
        return threads.map(t => {
            const title = String(t.name || t.preview || "").split(/\r?\n/)[0].slice(0, 60);
            titles.current.set(t.id, title);
            return { value: t.id, label: title || "이름 없는 대화", hint: ago(Number(t.updatedAt) * 1000), current: t.id === state.thread };
          });
      },
      run: (v?: string) => {
        if (!v || v === state.thread) return;
        changeIdleThread(() => { onTitle(id, titles.current.get(v) || "지난 대화"); onResume(id, v); });
      },
    }]),
    ...(moveReason ? [] : [{
      name: "move",
      hint: "다른 PC로 대화 옮기기",
      empty: "[폰 연결]에서 다른 PC를 먼저 이어 줘",
      load: async () => {
        peers.current = (await invoke<{ peers: Peer[] }>("remote_status")).peers;
        return peers.current.map(p => ({ value: p.id, label: p.name, hint: "짝지은 PC" }));
      },
      run: (value?: string) => { const peer = peers.current.find(p => p.id === value); if (peer) move(peer, false); },
    }]),
    { name: "login", hint: "로그인 — 새 탭의 터미널에서 codex login", run: () => onTerminal("codex login", "로그인") },
    { name: "logout", hint: "로그아웃 — 새 탭의 터미널에서 codex logout", run: () => onTerminal("codex logout", "로그아웃") },
  ];
  const extraCommands = CODEX_COMMANDS.filter(c => !disabled || !["compact", "init", "recap"].includes(c.name)).map(c => c.name === "agents"
    ? { ...c, empty: "이 대화에서 부른 서브에이전트가 없다", load: async () => latest.current.agents.map(a => ({ value: a.thread, label: a.label, hint: a.status })),
      run: (value?: string) => { const a = latest.current.agents.find(a => a.thread === value); if (a) setSubagent({ agent: a.thread, label: a.label }); } }
    : c);
  const commands = mergeCommands(barCommands({ ...bar, onNew: () => { void transport.send("/new").catch(() => {}); }, busy: disabled }), [...paneCommands, ...extraCommands]);
  return <>
    <div className="pane-body stream-body" />
    <ChatPane agent="codex" root={chat.cwd} id={state.thread} paneId={id} slug={slug} name={name}
      live={ready && !dispatching && !moveTo} working={state.busy || dispatching}
      waiting={state.prompts.some(p => p.params.threadId === state.thread && blockingPrompt(p))}
      unavailable={moveTo ? "다른 PC로 이사하는 중" : dispatching ? "메시지 보내는 중" : failure || state.error ? "Codex 연결 실패 · 오류를 확인하고 다시 연결해 줘" : "Codex 연결 중 · 잠시 기다려 줘"}
      fresh={!state.entries.length} transport={transport} content={rendered} toolbar={toolbar} commands={commands}
      activity={<CodexSubagents agents={state.agents} prompts={state.prompts} />}
      subagent={subagent}
      subagentView={(target, close) => <CodexSubagentView target={target} entries={state.entries} agents={state.agents} request={request} onClose={close} slug={slug} />}
      extra={<>
        {inspection && <section className="codex-report" role="region" aria-label={inspection.title}>
          <div className="codex-report-head"><strong>{inspection.title}</strong><button className="ask-no" onClick={() => setInspection(null)}>닫기</button></div>
          <pre>{inspection.text}</pre>
        </section>}
        <CodexRequestCards state={state} disabled={answering !== null} answer={(p, result, error) => void answer(p, result, error).catch(report)} />
        {moveTo && <MoveCard peer={moveTo.peer} auto={moveTo.auto} cwd={chat.cwd} session={state.thread}
          codex={{ pane: id, run: run.current }} title={title} slug={slug} name={name}
          onMoved={() => { void stop().catch(report).finally(onMoved); }}
          onClose={() => { moving.current = false; setMoveTo(undefined); }} />}
        {(failure || state.error) && <div className="note bad" role="alert">{failure || state.error}</div>}
        {!ready && failure && <button className="ask-go" onClick={async () => {
          if (reconnecting.current) return;
          reconnecting.current = true;
          try {
            await stop();
            setBoot(n => n + 1);
          } catch (e) { report(e); }
          finally { reconnecting.current = false; }
        }}>다시 연결</button>}
      </>} />
  </>;
}

/** Codex 승인 정책. 줄에서는 Claude 의 권한 모드와 같은 "권한" 자리에 선다. */
const APPROVALS: [string, string][] = [
  ["untrusted", "신뢰한 명령만 자동"],
  ["on-request", "요청 시 묻기"],
  ["on-failure", "실패 시 묻기"],
  ["never", "승인 요청 안 함"],
];
