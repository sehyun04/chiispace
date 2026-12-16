# 코드 지도

| 파일 | 하는 일 |
|---|---|
| `src-tauri/src/lib.rs` | PTY ↔ 웹뷰 다리, pane 상태, 검증 손잡이 |
| `src-tauri/src/workspace.rs` | 연 폴더 · git · 세션 파일 |
| `src-tauri/src/claude_files.rs` | claude 명부에서 칸의 대화 id 읽기 · 대화·서브에이전트 파일 읽기 · `/resume` 의 지난 대화 목록 |
| `src-tauri/src/claude_menus.rs` | 대화창 `/memory` 의 메모리 파일 열기(있는 `.md` 만) · `/export` 저장(칸 폴더의 새 `.md` 만, 덮지 않음) |
| `src-tauri/src/claude_chat.rs` | `claude -p` stream-json 통로 — 띄우기·줄 주고받기·거두기 |
| `src-tauri/src/codex_stream.rs` | 새 Codex 칸의 로컬 app-server |
| `src-tauri/src/remote.rs` · `src-tauri/src/remote_crypto.rs` | 폰 연결 — 중계에 붙기·숫자 비교 짝짓기·암호 통로, 폰이 부를 수 있는 명령 목록, 알려 준 칸의 이벤트만 넘기기, 폰 묶음 파일, 기기 묶음(서로 잇기·소개장) · P-256/HKDF/AES-GCM/HMAC |
| `src-tauri/src/session_move.rs` | 세션이사 — 보낼 꾸러미(대화 파일·옆 폴더·git 상태), 받는 PC 의 [받기] 기다리기·파일 자리 검사·덮지 않기·폴더 후보 |
| `relay/` | 사용자 Cloudflare 에 올리는 중계(Worker + Durable Object) — PC·폰을 잇고 암호문만 나른다. 검증은 `wrangler dev` 로 이 PC 안에서 |
| `src-tauri/src/codex_switch.rs` | 터미널 Codex의 새 종료 요약으로 현재 ID 확인·대화창 복귀 |
| `src-tauri/src/git_diff.rs` | `/diff`의 고정 읽기 전용 Git 경로 — tracked·untracked, 외부 diff 차단·출력 한도 |
| `src-tauri/src/proxy.rs` | 루프백 프록시 — 칸의 claude API 를 그대로 넘기며 본 대화 스트림만 옆에서 읽는다 |
| `src-tauri/src/launch.rs` · `src-tauri/src/bin/chiispace-cli.rs` | 칸 셸의 `claude`·`codex` 래퍼 — 실행별 MCP 연결, 끝난 뒤 커서 내리기(`settle_cursor`) |
| `src-tauri/src/shells.rs` | 이 컴퓨터에 있는 셸 찾기 |
| `ui/App.tsx` | 얼개 — 탭 · 배치 · 세션 저장/복원을 쥐고 아래를 조립한다 |
| `ui/Pane.tsx` | 칸 하나 — 머리줄([터미널][대화창]), 터미널 또는 대화창 중 무엇을 그릴지 |
| `ui/usePaneAgents.ts` | 터미널 칸 폴링(`stat`) · 복원 명령 누적(`procs`·`seeds`) · 명부의 대화 id(`chatIds`) |
| `ui/useStreams.ts` | 터미널 없는 칸(`streams`) · 같은 대화를 터미널 칸과 오가기 · 머리줄용 `paneView` |
| `ui/focus.ts` | 칸에 포커스 주기(`focusPane` — 대화창 칸은 입력바, 터미널 칸은 xterm) · `termOf` |
| `ui/useShortcuts.ts` · `ui/useDrag.ts` · `ui/useTabCleanup.ts` | 단축키(캡처 단계) · 경계선·칸 끌기 · 칸이 사라질 때 배치 정리(부고 모으기) |
| `ui/saved.ts` | 세션 파일 읽기·쓰기, 켤 때 옮길 칸 고르기 — 순수 함수, `saved.test.mjs` |
| `ui/Sidebar.tsx` | 옆칸 — 탭 묶음과 칸 목록, 새 대화 상대(연락처) 목록. 그리기만 하고 판단은 App 이 준다 |
| `ui/roster.tsx` · `ui/casting.ts` | 치이카와 로스터와 얼굴 · 누가 어느 칸을 맡는가(`useCasting`, 떠 있는 칸과 겹치지 않게 고르기는 `assign`) |
| `ui/SplitPicker.tsx` | 칸 나누기(Ctrl+Shift+D·E)에서 새 칸에 Claude·Codex·터미널 중 누구를 부를지 고르는 창 |
| `ui/session.ts` | 칸이 무엇을 돌고 있고 그것을 어떻게 되살리는가 |
| `ui/layout.ts` | pane 배치 트리 · 끌어 옮기기 · 고르게 펴기 |
| `ui/Term.tsx` | xterm.js 배선 · 한글 IME · 복원 명령 |
| `ui/Chat.tsx` · `ui/ChatRows.tsx` · `ui/Composer.tsx` | 대화창 — 대화 읽기·실시간 답 · 말풍선과 카드 · 입력바 |
| `ui/SubAgents.tsx` · `ui/SubagentView.tsx` | 서브에이전트 진행 줄(`chat:sub`) · 그 대화 전체 보기(원문 따라 읽기는 `useSubagentTranscript`) |
| `ui/useSubPanes.ts` · `ui/SubPane.tsx` | 오케스트레이션 때 서브에이전트마다 옆에 여는 읽기 전용 칸 · 그 칸의 몸통 |
| `ui/ClaudeStreamPane.tsx` · `ui/claude-stream.ts` | 터미널 없는 Claude 칸 — 권한·질문 카드, 모델·추론·권한 모드, 통로 해석(단위 검증) |
| `ui/CodexStreamPane.tsx` · `ui/codex-stream.ts` | 터미널 없는 Codex 칸 — 승인·질문·설정, 스트림 해석 |
| `ui/CodexSubagents.tsx` | Codex 자식 진행 줄·서버가 알려 준 자식 대화 읽기. 행·상세 틀은 Claude와 공유 |
| `ui/codex-commands.ts` | Codex의 실제 연결한 명령 목록·일반 턴 요청·조회 결과 표시 |
| `ui/StreamBar.tsx` · `ui/FolderChip.tsx` | 터미널 없는 두 칸의 입력바 위 줄 — 모델·추론·권한·게이지·폴더·상태 카드 · 폴더 칩(`fs_dirs`) |
| `ui/claude-menus.ts` | Claude 대화창의 `/memory` 목록·`/copy` 마지막 답·`/export` 마크다운과 파일 이름(단위 검증) |
| `ui/images.ts` | 입력바에 붙인 그림을 claude 터미널판 한도(한 변 2000·3.75MB)로 줄여 base64 로 읽기(단위 검증) |
| `ui/group.ts` · `ui/usePeers.ts` | 기기 묶음 — [PC 잇기] 뒤 서로 잇기 · 옆칸이 묶인 PC 에 늘 붙어 켜짐/꺼짐과 칸 목록 따라가기 |
| `ui/RemotePanel.tsx` · `ui/remote.css` | PC 쪽 [폰 연결] 창 — 켜기·중계 주소·폰 주소 QR·짝짓기 숫자·짝지은 폰 · 폰이 볼 칸 알리기(`useRemotePanes`) |
| `mobile.html` · `vite.mobile.config.ts` · `ui/phone-main.tsx` · `ui/Mobile.tsx` · `ui/mobile.css` · `ui/phone-public/` | 폰 화면 — 따로 굽는 묶음(`dist/m`) · 시작점 · 짝짓기·칸 목록·칸 하나(PC 대화창 부품 그대로) · 폰 얼개 · 홈 화면 아이콘 |
| `ui/MoveCard.tsx` · `ui/MoveOffer.tsx` · `ui/MoveDock.tsx` · `ui/session-move.ts` | 세션이사 — 보내는 칸의 카드(폰과 같은 길로 받는 PC 에 붙음) · 받는 PC 의 받기(묻지 않음·[받기] 창) · 옆칸 맨 아래의 다른 PC(늘 보임) · 꾸러미·안내 글·묻지 않을 조건·끌 수 있는 칸(단위 검증) |
| `ui/phone-link.ts` · `ui/phone-crypto.ts` · `ui/remote-shim.ts` · `ui/phone.ts` | 폰 쪽 짝짓기와 암호 통로 · WebCrypto · `invoke`·`listen` 바꿔 끼우기 · 폰 값 다루기(단위 검증) |
| `ui/usage.ts` · `ui/usePlanUsage.ts` | 구독 사용 한도(`get_usage`)·문맥 게이지 값 해석(단위 검증) · 모든 Claude 칸이 같이 보는 한도 조회 |
| `ui/palette.ts` | 입력바 `/` 명령 목록 — 줄 항목·claude 가 준 명령·터미널 칸 고정 목록(단위 검증) |
| `ui/transcript.ts` · `ui/tools.ts` · `ui/live.ts` | 대화 파일 평탄화 · 도구 한 줄 요약 · SSE 모으기 (React 없음, 단위 검증) |
| `ui/app.css` · `ui/theme.css` · `ui/chat.css` | 치이카와 테마 — 낮 판과 밤 판(`data-theme="night"`, 색은 chiiOS 홈과 같은 값) |
| `src-tauri/src/update.rs` · `ui/UpdateNotice.tsx` | 켜 둔 앱의 새 판 — 깐 자리면 업데이터 주기 실행, exe 자리가 바뀌면 옆칸 [다시 켜기](창 닫기 뒤 도우미가 새로 띄움) |
| `ui/theme-mode.ts` · `ui/ThemeButton.tsx` | 낮밤 고르기(자동=저녁 7시~아침 7시·낮·밤·시스템, `chii-theme` 에 저장, 단위 검증) · 옆칸 맨 아래 단추 |
| `ui/assets/faces/` · `scripts/make-motion.py` · `scripts/make-icon.py` | 얼굴 그림과 움직임 · 그 얼굴로 굽는 앱 아이콘(3인방) |
| `src-tauri/src/phone_transcript.rs` | 대화창(PC·폰)에 넘길 대화 원문 — 화면이 안 읽는 기록을 걷고 줄인 뒤 몫으로 자르기, 파일마다 새 줄만 읽기(`PC`·`PHONE` 몫) |
| `src-tauri/src/codex_move.rs` · `src-tauri/src/codex_session.rs` | Codex 대화창 이사(rollout 옮기기) · Codex 실행 정보·이어가기(앱과 CLI 가 같이 씀) |
| `src-tauri/src/collab.rs` · `src-tauri/src/mcp.rs` · `src-tauri/src/bridge.rs` · `src-tauri/src/rpc.rs` | 칸 사이 협업 — 실행별 대기열 · 칸의 claude 가 부르는 MCP 도구 · CLI↔앱 named pipe |
| `src-tauri/src/conpty.rs` · `src-tauri/src/pty_stream.rs` · `src-tauri/src/pane_agent.rs` | 내장 ConPTY 런타임 · PTY 출력 구독과 화면 스냅숏 · 칸의 전경 에이전트 찾기 |
| `src-tauri/src/launchers.rs` · `src-tauri/src/launch_config.rs` | 칸 셸에 `claude`·`codex` 래퍼 깔기 |
| `scripts/test.mjs` · `scripts/deploy.mjs` | 검증 한 줄 · 고정 경로 배포 |

`ui/App.tsx` 는 얼개라 여러 일이 만나기 쉽다. **거기를 만지는 일은 한 번에 하나만** 돌린다. 새 기능은 되도록 위의
제 파일(`Pane`·`use*`·`saved`)에 넣고 App 에는 조립 한두 줄만 더한다 — 10월 16일에 그러려고 나눴다.
