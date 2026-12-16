# chiispace

터미널을 한 칸으로 두는 작업환경. Tauri + xterm.js, 치이카와 테마. PTY 는 만들지 않고 kasaterm 의 `kasa-pty` 를 git 의존성으로 쓴다.

이 파일은 **규칙만** 둔다. 규칙마다 왜 생겼는지(밟은 버그·사용자 말·되돌린 시도)는 [결정과 그 이유](docs/DECISIONS.md)에 원문이 있다 —
규칙을 바꾸거나 "왜 이렇게 짰지" 싶으면 거기부터 읽는다. 다른 문서:
[README](README.md)(구조·단축키·헤드리스 검증·함정 — 코드 만지기 전에 "헤드리스 검증"·"엔진을 같이 고칠 때" 두 절) ·
[코드 지도](docs/CODEMAP.md) · [작업 정리](docs/WORKLOG.md) · [배포 기록](docs/DEPLOYS.md) · [폐기한 결정·지난 진단](docs/HANDOFF-ARCHIVE.md) ·
[Codex 대화창 남은 인계](docs/HANDOFF-CODEX-PARITY.md). 코드 주석의 "결정 N번"은 DECISIONS 의 번호다. 재개할 때는 `git status` 와 이 파일을 먼저 보고 관련 기록만 읽는다.

## 일하는 법 — 사용자가 정한 것

- **master 에 바로 커밋·푸시한다. PR·브랜치를 만들지 않는다.** 먼저 푸시한 세션이 있으면 `git pull --rebase`. 따로 폴더가 필요하면 `git worktree add --detach`.
  예외는 하치와레 밤 작업의 `hachi/...` 브랜치 — 사용자가 아침 화면 [합치기]·[버리기]로 정한다. 세션이 합치거나 지우지 마라.
- **`git add -A` 금지.** 만진 파일만 이름으로 add 하고, 커밋 전 `git status --short` 로 남의 변경이 섞였는지 본다. 여러 세션이 같은 작업본을 쓴다.
- **일을 받으면 만질 파일부터 말한다**([코드 지도](docs/CODEMAP.md)). `ui/App.tsx` 를 만지는 일은 한 번에 하나만 — 새 기능은 제 파일(`Pane`·`use*`·`saved`)에 넣고 App 에는 조립 한두 줄.
- **exe 빌드·교체는 사용자가 말할 때만.** `node scripts/deploy.mjs --allow-running` — origin/master 를 그대로 굽고 전체 검증 없이 교체한다.
  `--verify` 는 사용자가 말할 때만. `docs/DEPLOYS.md` 에 붙은 줄은 직접 커밋·푸시. 고정 경로(`target/release`)에 손으로 굽지 않는다.
  사용자 앱을 죽이거나 다시 켜지 않는다(`failed to remove file` 이면 사용자 창인지부터). 릴리스 업로드가 HTTP 408 이면 초안 → 파일마다 올리기 → 공개
  (대상은 전체 해시). 배포 백업의 `session-before.json` 은 세션이 날아갔을 때 되살릴 사본이다. 커밋·굽기는 한 세션이 전담하는 편이 낫다.
- **검증은 `node scripts/test.mjs`**(단위 · `--build` 는 `target/test-build` 에 구워 실제 앱 · `--exe <경로>` · 파일 이름 낱말로 골라 돌리기).
  고친 곳에 닿는 것만 돌린다. 보고에는 깨진 것만 말하고 통과 개수를 늘어놓지 않는다.
- **검증은 사용자 상태에 닿지 않는다.** 별도 `CHIISPACE_STATE`·CLI 상태 폴더·로컬 테스트 서버를 쓴다. 사용자 대화·인증을 복제하지 않고,
  OS 키보드·마우스로 입력하지 않는다. 격리 검증 통과를 사용자 실사용 해결로 치지 않는다(합성 대화·가짜 서버는 물리 한글 IME·실제 망을 대신 못 한다).
- 캐릭터 보강은 최후순위, 사용자가 요청할 때만.

## 지금 — 2026-12-16

- **칸은 두 종류**다. 터미널 칸(xterm + ConPTY 로 셸·claude TUI·codex CLI)과 대화창 칸(Claude 는 `claude -p` stream-json,
  Codex 는 로컬 `codex app-server`). 머리줄 [터미널][대화창]으로 같은 대화를 오간다. **방향:** TUI 에만 있는 기능을 대화창으로 다 옮기면
  대화창이 메인이다. 새 기능은 대화창에 넣는다.
- 들어온 것: 폰 연결(중계 `relay/`, 1단계) · 기기 묶음 · 세션이사(Claude·Codex) · 칸 사이 협업 · 새 판 알림 · 낮밤 테마.
- 마지막 배포는 [배포 기록](docs/DEPLOYS.md) 맨 아래 줄이 정본이다.
- **알려진 문제:** `codex-chat` 검증(PTY Codex)이 codex 0.177.3(12월 12일) 뒤로 "대기 시간 초과"로 실패한다. 미조사.
- **사용자 실사용 확인이 남은 것:** 실제 두 PC 세션이사 · 아이폰 짝짓기와 휴대폰 망 · Codex 첫 연결 안내와 터미널 왕복 · 켤 때 대화창으로
  옮겨진 Claude 칸 · 새 Codex 칸 첫 턴 이름 · 모델 변경 뒤 연속 대화.
- **남은 범위:** 대화창의 칸 사이 협업 · TUI 전용 메뉴(`/rewind`·`/hooks`·`/add-dir`·`/plugin` 등, 지금은 [터미널]로 연다) ·
  Codex `/review`·`/fork`(사용자 선택 대기) · Codex 켤 때 자동 전환(보류) · 폰 2단계(터미널 칸·알림·모델/권한 바꾸기·멈춘 칸 다시 켜기) ·
  창 분리·설정·터미널 검색 · 두 앱 동시 기동 타임아웃(미진단) · 실모델 위임·Claude 팀 연동(별도 범위).

## 깨뜨리지 말 것

### 대화 고르기 · 복원

- **대화 파일을 뒤져 ID 를 추측하지 않는다.** 칸의 id 는 그 칸 claude 가 자기 pid 로 쓴 명부에서만 온다(`claude_session_of_pid`, `procStart`·폴더·uuid
  모양까지 맞춘 뒤). 명부는 칸이 본 claude 의 자식이 쓸 수 있어 `roster_pids` 로 자손까지 본다 — 테스트는 잎 claude 에만 명부를 쓴다.
  `--session-id` 로 새 대화를 대신 만들지 않는다. 대화창은 명부가 준 id 의 파일을 그리기만 한다.
- **`/resume` 목록(`claude_conversations`·Codex `thread/list`)은 사람이 고르라고 보여 주기만 한다.** 켤 때 복원·머리줄 옮기기·폴더 칩 어디에도
  쓰지 마라. 사용자가 누른 id 만 `--resume`·`thread/resume` 으로 연다.
- 예외: 새 대화 목록으로 연 대화창은 앱이 id 를 정해 `--session-id` 로 주고, 다시 켤 때 그 파일이 있을 때만 `--resume` 한다. PTY 복원으로 넓히지 마라.
- 켤 때 터미널 Claude 칸을 대화창으로 옮기는 것은 명부 id 와 실제 대화 파일이 둘 다 있을 때만. `--continue` 칸은 옮기지 않는다.
  머리줄로 옮길 때 대화 파일이 어디에도 없으면 아직 말이 없는 대화라 그 폴더의 새 claude·새 대화창으로 연다. `/clear` 뒤엔 통로가 준 새 id 를 따라 적는다.
- 칸에 id 가 있으면 `--resume <id>`, 없으면 `--continue`. **둘째 칸부터 선택 목록으로 돌리던 가드를 다시 넣지 마라.**
- 에이전트 이어 열기는 자동 실행한다(`pty_write`, `paste` 아님). 일반 명령은 쳐 두기만. `continuePlan` 의 구형 명령 전환은 한 번만, 실패해 멈춘 명령을 매번 재시도하지 않는다.
- 복원 명령 앞에 빈 줄 하나를 던진다(PowerShell 이 첫 바이트를 먹는다).
- `PaneStatus.agent_pid` 는 `agentPid` 로 내보낸다. 명부는 못 얻으면 2초, 얻은 뒤에도 5초마다 다시 본다.
- **되살릴 정보는 누적한다.** 스냅숏 하나로 지우지 않는다: 붙임은 에이전트를 본 적 있는 칸만 놓고, 복원 명령은 실행을 본 칸이 연달아 네 번 비었을 때만 놓는다.
- **부고(`pty:exit`)는 모아서 센다.** 짧은 사이 여럿이면 무너지는 중이라 받지 않는다. 이미 배치에 없는 칸의 부고는 세지 않는다. Rust 쪽에서 막지 마라(`SHUTTING_DOWN` 은 되돌렸다).
  칸이 하나도 안 남은 배치는 저장하지 않는다.
- **세션 파일은 디스크까지 내린 뒤 갈아 끼우고 같은 내용은 다시 쓰지 않는다**(`workspace.rs` `write_whole`·`save_session`). 깨진 파일은 `.broken-<시각>` 으로 치우고 `.bak`(10분 간격)으로 켠다. 깨진 세션을 기본 배치로 덮는 길을 열지 마라.
- `CLAUDE_CODE_CHILD_SESSION` 을 칸에 물려주지 않는다(대화 저장이 꺼진다).
- `paneTitles` 는 표시 이름일 뿐 ID 근거가 아니다. 위임 알림이 지은 이름(`chiispace task-`·`chiispace_*`)은 자동 이름으로 받지 않는다. `onTitle` 은 안정 참조.
- 대화창 칸 이름은 `/rename` 이름(`custom-title`)만 받는다 — `ai-title` 은 받지 않는다. 옆칸에서 붙인 이름(`names`)이 앞선다.

### 대화창

- 대화창 칸(`ClaudeStreamPane`·`CodexStreamPane`)은 PTY 폴링(`stat`)에 섞지 않는다. 머리줄·옆칸은 `paneView` 로 보여 주기만.
- 권한 답에는 `toolUseID` 를 꼭 싣는다. 대화 파일 쪽의 지난 질문은 그리지 않는다(답할 질문은 통로가 카드로 준다).
- **대화창 원문은 화면이 안 읽는 것을 걷은 뒤 몫으로 자른다**(`phone_transcript.rs` 의 `PC`·`PHONE`). 날것의 끝 N MB 로 되돌리지 마라.
  화면에 새 기록 종류가 필요하면 `slim` 의 남기는 목록에 더한다.
- **입력바 위 줄은 `StreamBar` 한 부품**이다(모델 · 추론 · 권한 · 5시간 게이지 · [폴더] [상태]). `/` 명령의 같은 항목도 거기서 만든다(`barCommands`).
  새 대화는 `/clear`. 추론은 `apply_flag_settings` 로 — 사용자 설정 파일을 고치지 않는다. 모델은 같은 모델로 풀리는 줄 중 이름 있는 줄을 보인다.
  구독 한도가 없는 계정엔 게이지를 띄우지 않는다. 권한 칸은 묻지 않기일 때만 빼고 걷지는 마라. Claude 칸의 다른 명령은 claude 가 준 것만 띄운다.
- 터미널 칸 위에 대화창을 덮지 않는다. 옮기지 못할 때는 머리줄 단추를 잠그고 까닭을 풀이에 둔다. 포커스는 `focusPane` 이 칸 종류로 고른다.
- 폴더 칩으로 폴더를 바꾸면 그 폴더의 새 대화다(주고받은 말이 있으면 한 번 묻고, 대화 파일은 지우지 않는다). 대화창 하나뿐인 탭은 그 칸 폴더가
  **바뀔 때만** 탭 폴더가 따라간다(`followRoots`).
- `/memory` 목록은 claude 가 준 `memoryFiles` 만 쓴다. `/export` 는 칸 폴더의 새 `.md` 로만 쓰고 덮지 않는다.
- **로그인은 앱 안에 만들지 않는다.** `/login` 은 새 탭 터미널에서 CLI 로그인을 돌린다. `/mcp`·`/context`·`/usage`·`/config 키=값` 은 claude `-p` 가 직접 답하므로 앱이 만들지 않는다.

### 프록시 · 서브에이전트

- **`proxy.rs` 는 인증 헤더를 넘기기만 하고 기록하지 않는다.** 칸 셸에 `ANTHROPIC_BASE_URL` 과 `ENABLE_TOOL_SEARCH=true` 를 함께 준다. 압축을 청하지 않는다. `CHIISPACE_PROXY=0` 이면 끈다.
- 서브에이전트 스트림은 `x-claude-code-agent-id` 로 가려 `chat:sub` 로 따로 흘린다. 서브에이전트 줄은 그 서브에이전트의 마지막 답(`end_turn`)이 끝날 때 걷는다 — 본 대화가 말하는 것으로 걷지 마라.
- 서브에이전트 보기의 Esc 는 화면만 닫는다.
- 서브에이전트 옆 칸: 첫 칸은 본 칸 오른쪽, 다음은 그 아래로(`attach`), 전체를 `balance` 하지 않는다. 포커스는 본 칸. 칸 목록은 ref 가 주인. 닫은 것은 다시 열지 않는다. 세션에 `subPanes` 로 적는다.
- 칸 사이 협업은 실행별 MCP·대기열이다. 네이티브 팀 연동·실모델 위임으로 넓히지 않는다.

### Codex

- 새 Codex 칸은 서버가 준 ID 만 `thread/resume` 한다. 그 ID 에 정확히 `no rollout found` 이고 한 번도 안 보낸 칸일 때만 새 빈 대화로 연다. 보낸 대화의 복원 실패·인증 오류·시간 초과를 새 대화로 덮지 않는다. `agent` 없는 구형 기록은 Claude 다.
- 같은 칸을 다른 대화로 열거나 [터미널]로 바꿀 때는 앞 app-server 가 다 내려간 뒤에 띄운다("already has an active writer").
- 이름은 앱의 `paneTitles` 에 둔다 — `thread/name/set` 을 보내지 않는다. 승인 답은 칸·실행 세대·요청 ID·대화 ID 를 맞추고 CLI 가 준 선택지만 보낸다.
- 터미널 Codex → 대화창 전환 ID 는 **그 전환의 새 종료 요약**에서만 받는다. 초안·작업·메뉴 중엔 종료하지 않고, 전환 중 입력·협업 전달을 잠근다. 옵션·상태 폴더를 보존할 수 없는 실행은 종료 전 거절. 이 수동 전환을 켤 때 자동 전환 근거로 쓰지 않는다.
- 로컬 CLI 를 그대로 돌린다 — 걷어 낸 원격 TUI 중계(`codex_transport.rs`)를 되살리지 않는다. 래퍼는 MCP 연결·`--no-alt-screen`·상태/작업 폴더·허용 옵션 전달만 한다. `--profile`·샌드박스·승인 옵션을 없애거나 권한을 넓히지 않는다. 원문·MCP 인증을 저장하지 않는다.
  **훅 신뢰 DB·전역 설정을 고치지 않는다.** 앱 종료 때 Job Object 로 자식까지 거둔다.
- **app-server 로는 허용한 메서드만 보낸다**(`permitted`). 늘릴 때는 읽기만 하는지부터 본다 — 실행·설정 쓰기·로그인은 막는다. 자식 `thread/read` 는 서버가 지금 대화의 자식으로 알려 준 ID 만, 읽기만(턴·중단 불가, 부모가 바뀌면 끝).
  `/diff` 는 고정 로컬 git 조회(외부 diff·textconv·fsmonitor 끔, 한도 안)이고 임의 명령 길을 열지 않는다.
- Codex 스크롤은 `--no-alt-screen` · 내장 ConPTY `1.24.260710001` · xterm 중복 조회 응답 차단을 함께 둔다. 64청크 구독 지연을 셸 종료로 보지 않는다.

### 터미널 칸

- pane 을 배치 트리대로 DOM 중첩하지 않는다 — 평평하게 깔고 좌표만. 그 값으로 배치가 바뀌면 포커스를 손으로 되돌린다(`__terms[id].focus()`). "지금 터미널"을 전역 하나로 들지 않는다.
- 안 보이는 탭은 `visibility:hidden`(`display:none` 아님). 단축키는 캡처 단계에서 잡는다.
- **한글 확정분은 우리가 보낸다**(`compositionend` 에서 `pty_write`, 조합 중 xterm 출력은 버림). 조합은 `blur`·keydown `isComposing` 으로도 푼다.
  판정은 `attachCustomKeyEventHandler` 에서 먼저 하고, keyCode 229 를 예외로 두지 않는다.
- **claude 대체 화면은 우리가 끈다**(`PtyOptions.env` 의 `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1`, 확인은 `buffer.active.type === "normal"`). claude 칸 스크롤백을 없애지 마라.
  스크롤백을 0 으로 만들면 휠도 막는다(`attachCustomWheelEventHandler`). 고르기 창을 닫은 뒤 커서는 `launch.rs` `settle_cursor` 가 내린다 — **웹뷰에서 xterm 커서를 옮겨 고치지 마라.**
- 기본 셸은 `shells()` 목록 맨 앞이고, 목록은 첫 칸이 뜨기 전에 받는다.
- 위로 올려다보는 동안 claude 입력 상자를 색까지 베껴 칸 밑에 덧그린다(`.pinned`). 상자를 못 찾으면 아무것도 안 띄운다.
- 칸을 늘리면 `balance()` 로 고르게 편다. `/rename` 은 `pty_write` 로 claude 에도 보내고 확정은 한 경로에서만.
- `stat` 을 effect deps 로 쓸 때 800ms 보다 긴 타이머를 걸지 않는다. `.term-host` 상하 여백은 최소로.
- `powershell-render.ts` 는 PowerShell 입력줄 재그리기에만(40ms·64KiB 보류). Claude·Codex 출력에 넓히지 않는다. `tap_bytes_with_snapshot()` 을 둘로 쪼개지 않는다(README).
- **색은 대비부터 잰다.** `minimumContrastRatio: 4.5` 를 안전망으로 두고, 낮은 `#fffdf8`·밤은 `#2a221c`(카드 바탕)에 대고 잰다. 흰 글자 바탕은 `--pick`·`--link-fill`·`--bad-fill` 처럼 따로 둔다.
- 빌드가 ``crate `softbuffer` required to be available in rlib format`` 로 깨지면 `cargo clean` 전체다. 의존성을 건드려 고치지 마라.

### 폰 · 기기 묶음 · 세션이사 · 새 판

- **`remote.rs` 는 PC 가 중계에 먼저 붙는다 — PC 에 듣는 포트를 열지 마라.** 폰이 부를 수 있는 것은 `dispatch` 목록뿐이고, 늘릴 때는 읽기만 하는지부터 본다.
  읽기는 PC 가 알려 준 칸의 (폴더, 대화 id)로 좁히고, 보내는 줄은 말·기다리는 권한 요청의 답·멈추기만. **칸 띄우기·끄기·파일 열기/쓰기·설정·`pty_write` 를 폰에 열지 마라.**
- 짝짓기 뒤의 말은 바꾼 키로만 연다(`remote_crypto.rs` ↔ `ui/phone-crypto.ts`, 같은 시험값). 짝짓기는 [폰 짝짓기] 뒤 5분, 폰이 키를 해시로 먼저 약속(commit)하고
  여섯 자리를 사람이 견준 뒤 PC [맞다] — 약속 단계를 빼지 마라. 중계는 암호문만 나르고 PC 비밀 해시 하나만 둔다. 중계는 열린 PC 연결 중 가장 새것을 고르고
  보내기에서 예외를 던지지 않는다(실제 중계 검증은 `CHIISPACE_LIVE_RELAY`). PC 는 45초 조용하면 다시 붙는다. 중계 계정 가입·로그인·배포는 앱이 하지 않는다.
- 폰 화면 파일은 `dist/m` 묶음 목록으로 거른 것만 내준다(`phone_files`). 폰은 PC 칸에 붙기만 한다 — 칸을 띄우거나 대화를 고르게 하지 마라.
  폰 화면은 PC 대화창 부품을 그대로 쓰고 `invoke`·`listen` 만 바꿔 끼운다(`remote-shim.ts`). 시작점은 `ui/phone-main.tsx`(`mobile.tsx` 는 `Mobile.tsx` 와 부딪힌다).
- 폰의 메시지는 슬래시 명령으로 해석하지 않는다. Codex 폰 요청은 칸·서버 대화 ID·실행 세대를 맞춰 PC 입력바와 같은 길로. 재연결 땐 이벤트 순번으로 이미 받은 조각을 다시 잇지 않는다.
  폰의 "일하는 중"은 턴(`busy`)과 서브에이전트(`tasks`, `background_tasks_changed`) 둘이다.
- **기기 묶음:** 소개장으로 들이는 것은 폰뿐(PC 는 사람이 숫자로 잇는다). 소개장 HMAC 은 방·기기 id·공개키·이름을 다 묶는다. PC 짝이 부를 수 있는 것은
  `session_move_offer`·`group_link`·`remote_panes` 뿐 — 대화 읽기·말 보내기를 열지 마라. 대화 줄 이벤트는 폰에만(`seal_phones`).
- **세션이사:** 대화 파일과 옆 폴더(`<id>/`)만 옮기고 안의 경로를 고치지 않는다. 묻지 않고 받는 것은 git 원격이 같은 폴더가 하나로 정해질 때(`autoFolder`)와,
  그 레포가 없어 보낸 PC 홈 아래 같은 빈 자리에 https 로(인증 창 없이) 클론했을 때뿐 — 이름만 같은 폴더로는 묻지 않고 받지 마라. 검증 앱은 `CHIISPACE_MOVE_HOME` 없이 사용자 홈에 클론하지 않는다.
  끌어 놓기(`MoveDock`)는 칸이 적은 상태(`setMovable`·`moveLock`)로만 보낸다. 이 PC 의 더 긴 같은 대화를 덮지 않고, 같은 id 는 있던 자리에 쓴다.
  보낸 칸은 받았다는 답 뒤에만 닫고, 끊기면 저절로 살리지 않고 사람이 정한다. Codex 이사로 받은 칸은 그 PC 에서 고른 폴더와 로컬 권한으로 연다.
- **새 판: 저절로 다시 켜지 마라.** [다시 켜기]는 창 닫기(`close()`) 뒤 도우미가 같은 자리 exe 를 띄운다(겹쳐 띄우지 않는다). 검증 앱(`CHIISPACE_STATE`)은 업데이터를 돌리지 않는다.

## 옆 폴더 kasaterm

로컬 `main` 은 upstream 과 크게 갈라져 있어 로컬 파일로 보면 엔진 API·LFS·테마가 없는 것처럼 보인다. `git show origin/main:<경로>` 로 본다(Git Bash 에서는 `MSYS_NO_PATHCONV=1`).
