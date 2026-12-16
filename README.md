# chiispace

터미널을 **한 칸**으로 두는 작업환경. 여러 개를 나란히 띄워 놓고 각 칸에 에이전트를 하나씩
앉히는 것이 목적이다. 치이카와 테마.

Windows 전용. Tauri 2 + React + xterm.js.

초기 제작부터 구현·오류 수정·검증·배포·남은 작업까지는 [누적 작업 정리](docs/WORKLOG.md)에 모았다.
현재 인수인계와 회귀 방지 규칙은 [CLAUDE.md](CLAUDE.md)를 따른다.

**터미널은 만들지 않는다.** PTY 생성과 VT 파싱은
[2rami/kasaterm](https://github.com/2rami/kasaterm) 의 `kasa-pty` 를 git 의존성으로 그대로
당겨 쓰고, 화면은 웹뷰의 xterm.js 가 그린다. 이 레포의 코드는 그 위에 올라가는 것 — 배치,
세션, git, 에이전트 배선 — 만 갖는다.

```
셸 ──▶ kasa-pty (PTY·ConPTY) ──▶ tap_bytes ──▶ Tauri 이벤트 ──▶ xterm.js
                    ▲                                              │
                    └──────────── pty_write ◀── onData ────────────┘
```

`kasa_pty::PtySession::tap_bytes_with_snapshot()` 은 구독 등록과 "지금 화면"(ANSI) 채취를
락 하나 안에서 끝낸다. 둘로 나누면 그 사이 출력이 유실되거나 두 번 그려진다 — 엔진이
xterm.js 같은 소비자를 처음부터 상정하고 만들어져 있다.

> 로컬 폴더 이름만 `kasaspace` 로 남겨 두었다. claude 는 대화를
> `~/.claude/projects/<경로를 인코딩한 폴더>/` 에 쌓아서, 폴더를 옮기면 지금까지의 대화를
> 새 경로에서 못 찾는다. 이름과 상관없는 자리라 그냥 둔다.

## 코드 맵

| | |
|---|---|
| `src-tauri/src/lib.rs` | PTY ↔ 웹뷰 다리, 칸 상태, 헤드리스 검증 손잡이 |
| `src-tauri/src/pty_stream.rs` | 출력 지연 재연결과 실제 셸 종료 구분 |
| `src-tauri/src/codex_session.rs` | Codex 실행 폴더·복원 옵션 검증과 구형 메타데이터 전환 |
| `src-tauri/src/codex_stream.rs` | 새 Codex 칸의 로컬 app-server·요청 격리·프로세스 수명 |
| `ui/CodexStreamPane.tsx`, `ui/codex-stream.ts` | Codex 대화·승인·질문·설정과 스트림 해석 |
| `ui/stream-session.ts` | 터미널 없는 Claude·Codex 칸의 저장 구분·빈 대화 복원 경계 |
| `src-tauri/src/workspace.rs` | 연 폴더 · git · 세션 파일 |
| `src-tauri/src/claude_files.rs` | claude 명부에서 칸의 대화 id 읽기 · 대화·서브에이전트 파일 읽기 · `/resume` 의 지난 대화 목록 |
| `src-tauri/src/claude_menus.rs` | 대화창 `/memory` 의 메모리 파일 열기 · `/export` 저장(새 파일만) |
| `src-tauri/src/claude_chat.rs` | 터미널 없는 Claude 칸의 `claude -p` stream-json 통로 · 뒤늦게 붙는 폰에 건넬 칸의 지금 상태 |
| `src-tauri/src/remote.rs`, `src-tauri/src/remote_crypto.rs` | 폰 연결 — 중계에 붙기, 숫자 비교 짝짓기, 암호 통로, 폰이 부를 수 있는 명령 목록, 폰 화면 파일 |
| `src-tauri/src/phone_transcript.rs` | 폰에 줄 대화 원문 — 화면이 안 읽는 칸·큰 글을 걷고 끝 2MB, 새로 붙은 줄만 읽기 |
| `src-tauri/src/session_move.rs` | 세션이사 — 보낼 꾸러미, 받는 PC 의 [받기]·파일 쓰기·폴더 후보 |
| `relay/` | 사용자 Cloudflare 에 올리는 중계 — PC 와 폰을 잇고 암호문만 나른다 |
| `src-tauri/src/proxy.rs` | 루프백 프록시 — 쓰이는 중인 답(SSE)을 옆에서 읽는다 |
| `src-tauri/src/shells.rs` | 이 컴퓨터에 실제로 있는 셸 찾기 |
| `ui/App.tsx` | 얼개 — 탭 · 배치 · 세션 저장/복원을 쥐고 아래를 조립한다 |
| `ui/Pane.tsx` | 칸 하나 — 머리줄([터미널][대화창])과 터미널 또는 대화창 |
| `ui/usePaneAgents.ts` | 터미널 칸 폴링 · 복원 명령 누적 · 명부의 대화 id |
| `ui/useStreams.ts` | 터미널 없는 칸과, 같은 대화를 터미널 칸과 오가기 |
| `ui/focus.ts` | 칸에 포커스 주기 — 대화창 칸은 입력바, 터미널 칸은 xterm |
| `ui/useShortcuts.ts`, `ui/useDrag.ts`, `ui/useTabCleanup.ts` | 단축키 · 경계선·칸 끌기 · 칸이 사라질 때 배치 정리 |
| `ui/saved.ts` | 세션 파일 읽기·쓰기와 켤 때 옮길 칸 고르기(순수 함수, 단위 검증) |
| `ui/Sidebar.tsx` | 옆칸. 그리기만 하고 판단은 App 이 준다 |
| `ui/session.ts` | 칸이 무엇을 돌고 있고 그것을 어떻게 되살리는가 |
| `ui/Chat.tsx`, `ui/ChatRows.tsx`, `ui/Composer.tsx` | 대화창 — 대화 읽기·실시간 답 · 말풍선과 카드 · 입력바 |
| `ui/palette.ts` | 입력바 `/` 명령 목록 — 줄의 모델·추론·권한, claude 가 준 명령 (React 없음, 단위 검증) |
| `ui/ClaudeStreamPane.tsx`, `ui/claude-stream.ts`, `ui/StreamBar.tsx`, `ui/FolderChip.tsx` | 터미널 없는 Claude 칸 · 통로 해석 · 두 칸 공통 입력바 위 줄 · 폴더 칩 |
| `ui/claude-menus.ts` | Claude 대화창의 `/memory`·`/copy`·`/export` 값 다루기(단위 검증) |
| `ui/images.ts` | 입력바에 붙인 그림을 claude 터미널판 한도로 줄여 base64 로 읽기(단위 검증) |
| `ui/RemotePanel.tsx` | PC 쪽 [폰 연결] 창(이 PC 이름·중계 주소·QR·짝짓기·[PC 잇기])과 폰이 볼 칸 알리기 |
| `ui/group.ts`, `ui/usePeers.ts` | 기기 묶음 — [PC 잇기] 뒤 서로 잇기(키·소개장 열쇠 주고받기) · 옆칸이 묶인 PC 에 늘 붙어 켜짐/꺼짐과 칸 목록 따라가기 |
| `ui/MoveCard.tsx`, `ui/MoveOffer.tsx`, `ui/MoveDock.tsx`, `ui/session-move.ts` | 세션이사 — 보내는 칸의 카드, 받는 PC 의 받기(같은 레포면 묻지 않음)·[받기] 창, 옆칸 맨 아래의 다른 PC(늘 보이는 놓을 곳·잇기 길), 꾸러미·안내 글·묻지 않을 조건 |
| `mobile.html`, `vite.mobile.config.ts`, `ui/phone-main.tsx`, `ui/Mobile.tsx`, `ui/phone-link.ts`, `ui/phone-crypto.ts`, `ui/remote-shim.ts`, `ui/phone.ts` | 폰 화면 — 따로 굽는 묶음(`dist/m`), PC 대화창 부품을 그대로 쓰고 `invoke`·`listen` 만 암호 통로로 바꿔 끼운다 |
| `ui/usage.ts`, `ui/usePlanUsage.ts` | 구독 사용 한도·문맥 게이지 값 · 모든 Claude 칸이 같이 보는 한도 조회 |
| `ui/roster.tsx`, `ui/casting.ts` | 치이카와 로스터 · 누가 어느 칸을 맡는가(겹치지 않게 고르기는 단위 검증) |
| `ui/SplitPicker.tsx` | 칸 나누기 단축키의 상대 고르기 창 |
| `ui/layout.ts` | 칸 배치 트리 · 끌어 옮기기 · 고르게 펴기 |
| `ui/Term.tsx` | xterm.js 배선 · 한글 IME · 복원 명령 |
| `ui/app.css`, `ui/theme.css` | 치이카와 테마 |

값을 치르고 알아낸 결정들("왜 이렇게 짰지" 하고 정리하면 그대로 깨지는 것들)은
[CLAUDE.md](./CLAUDE.md) 에 규칙으로, 번호와 사연은 [결정과 그 이유](docs/DECISIONS.md)에 모아 두었다.

## 되는 것

**칸 나누기** — 좌우·상하 분할, 경계선 드래그, 방향키로 포커스 이동. 칸을 늘리면 전체가
고르게 다시 나뉜다. 분할이 "지금 칸을 반으로"만 하면 같은 자리를 다섯 번 나눴을 때 456px
옆에 14px 이 남아 사실상 사라진다.

**칸 옮기기** — 헤더를 잡고 끌어다 놓는다. 다른 칸 가운데에 놓으면 자리를 맞바꾸고,
가장자리에 놓으면 그쪽으로 갈라 붙는다. 놓기 전에 어디로 갈지 파란 영역으로 보여 준다.
배치 트리를 다시 엮어도 PTY 는 안 죽는다 — 칸을 배치 모양대로 DOM 에 중첩하지 않고 평평하게
깔고 좌표만 주기 때문이다. 단축키로 두지 않은 이유는 `Ctrl+Alt+방향키` 를 그래픽 드라이버가
화면 회전으로 먼저 채 가는 환경이 흔해서다.

**새 대화와 셸 고르기** — 탭마다 자기 배치·자기 폴더·자기 셸을 갖는다. 옆칸의 `새 대화` 를
누르면 연락처처럼 상대(Claude · Codex)가 뜨고, 고르면 지금 폴더로 새 탭이 열리며 그 에이전트가
바로 켜진다. 셸을 연 뒤 명령을 치는 단계를 사용자에게 넘기지 않는다.

- **Claude 는 터미널 없이 연다.** 칸 셸의 TUI 대신 `claude -p` 의 stream-json 통로로 돌려서, 권한 묻기·
  선택지 질문이 화면 글자가 아니라 데이터로 온다. 대화창이 그것을 카드로 받고(허락 · 다시 묻지 않기 · 거절,
  선택지 · 직접 쓰기), 입력바 위에서 모델과 권한 모드를 바꾼다. 터미널로 넘어갈 일이 없으니 터미널을 두지
  않는다. 쓰이는 중인 답·서브에이전트는 앱의 루프백 프록시가 옆에서 읽어 그린다.
  본 대화가 서브에이전트를 부르면 본 칸 오른쪽에 읽기 전용 칸이 열려 그 대화가 실시간으로 흐른다(여럿이면 아래로 쌓인다).
  끝나도 "다 했어" 표시와 함께 남고, 닫는 것은 사람이다. 닫은 서브에이전트는 다시 열지 않는다.
  대화 id 는 앱이 정해 `--session-id` 로 주고 세션에 적어, 다시 켜면 `--resume` 으로 그 대화를 이어 연다.
  입력바 위 줄의 모델은 실제로 도는 모델 이름(예: Opus 5.5)으로 보이고, 권한 옆 게이지가 구독의 5시간 한도 중 쓴 몫을 보인다
  (claude 의 `get_usage`, 모든 Claude 칸이 같은 값). 게이지나 [상태]·`/status` 를 누르면 5시간·7일·문맥 막대와 모델·추론·권한·
  폴더·대화, claude 판·구독이 한 카드로 펴진다. API 키처럼 구독 한도가 없는 계정에는 게이지가 없다.
  권한 칸은 묻지 않기일 때 줄에서 빠지고 다른 모드가 되면 다시 보인다.
  그림은 입력바에 붙여 넣거나(캡처 뒤 Ctrl+V) 입력바 왼쪽 그림 단추로 고른다. 입력바 윗줄에 작게 떠서 하나씩 뺄 수 있고, 글과
  함께(또는 그림만) 보낸다. 큰 그림은 claude 터미널판과 같은 한도(한 변 2000px·3.75MB)로 줄여 보낸다. 끌어 놓기는 아직 안 된다.
  `claude -p` 가 받지 않는 TUI 명령 셋은 앱이 한다: `/copy`(마지막 답 복사), `/export`(대화를 마크다운으로 클립보드에, 또는 칸 폴더의
  `날짜-시각-첫 말.md` 새 파일로 — 있는 파일은 덮지 않는다), `/memory`(claude 가 이 대화에 불러온 CLAUDE.md 들을 골라 기본 편집기로 열기).
  `/mcp`·`/context`·`/usage` 는 claude 가 직접 받아 답이 "출력" 카드로 남는다.
- **Codex도 터미널 없이 연다.** 설치된 CLI의 로컬 `app-server`를 칸마다 독립 실행한다. 새 훅을 주입하거나
  `/hooks` 신뢰를 요구하지 않는다. 답변은 실시간으로 흐르고 승인·질문은 카드로, 모델·추론·승인은 입력바 위에서
  고른다. `/model`은 모델 선택으로, `/status`·`/permissions`는 상태 표시로 연결된다.
  `/new`·`/clear`·`/rename`·`/compact`도 지원한다. 지원 범위 밖 명령은 안내하고 입력 초안을 보존한다.
  `/mcp`·`/skills`·`/diff`·`/pwd`(`/cwd`)·`/usage`·`/warnings`는 조회, `/agents`(`/subagents`)는 자식 대화 고르기,
  `/copy`는 마지막 답 복사다. `/init`·`/recap`은 같은 대화에서 일반 요청 턴으로 처리한다.
  첫 메시지의 자동 이름과 `/rename` 이름은 앱 세션에 저장한다. 첫 턴 직후에는 Codex의 대화 파일이
  아직 비어 있을 수 있으므로 서버의 `thread/name/set`에 의존하지 않는다.
  서버가 발급한 ID를 저장해 `thread/resume`으로 이어 연다. 한 번도 전송하지 않아 CLI가 이력을 만들지 않은 칸은
  그 사실이 확인된 경우에만 새 빈 대화로 연다. 기존 대화 복원 실패를 새 대화로 대신하지 않는다.

터미널 칸은 터미널 그대로 쓴다. 10월 17일부터 터미널 위에 대화창을 덮지 않는다 — 대화로 보는 길은 대화창 칸 하나다.

**폰으로 밖에서** — 아이폰에서 PC 에 열어 둔 Claude·Codex 대화창을 보고, 말하고, 승인·질문 카드에 답한다. 폰에서 한 말은 PC 대화창에도,
PC 에서 한 말은 폰에도 남고, 한쪽에서 답한 카드는 다른 쪽에서도 걷힌다. 새 칸은 PC에서 연다.

1. 중계를 한 번 올린다. Cloudflare 에 가입하고(무료) 이 저장소의 `relay` 폴더에서 `npm install`, `npx wrangler login`, `npx wrangler deploy`.
   나온 주소(`https://chiispace-relay.<이름>.workers.dev`)를 기억해 둔다. 앱을 새로 구워도 중계는 다시 올리지 않는다.
2. chiispace 옆칸 맨 아래 폰 단추 → [폰 연결] → 켜기, 중계 주소를 넣고 저장. "중계에 붙음"이 뜬다.
3. 창의 QR 을 아이폰 카메라로 찍어 사파리로 열고 공유 → 홈 화면에 추가.
4. [폰 연결]에서 [폰 짝짓기]를 누르고 홈 화면의 chiispace 에서 [연결]. 두 화면에 같은 여섯 자리가 뜨면 PC 에서 [맞다].

집 PC 에는 열린 포트가 없다 — PC 앱이 중계에 먼저 붙어 있고 폰도 거기로 온다. 폰과 PC 는 짝지을 때 키를 바꾸고, 그 뒤 오가는 말은 그
키로 암호화되어 중계에는 암호문만 지나간다. 폰이 할 수 있는 것은 그 칸의 대화 읽기·말하기·권한 답하기·멈추기뿐이다. PC 가 켜져 있고
chiispace 가 떠 있어야 한다. 짝지은 폰은 [폰 연결]에서 잊을 수 있고, 잊으면 바로 끊긴다. PC 앱을 새로 구우면 폰 화면은 다시 붙을 때 판이
바뀐 것을 알아채고 저절로 새로 불러온다(입력바에 쓰던 말이 있으면 "새 판이 있다" 띠만 띄운다). 본 대화가 답을 마쳐도 서브에이전트가
돌고 있으면 폰에는 일하는 중으로 보이고, 폰을 늦게 열어도 그 서브에이전트 줄이 짧은 설명과 함께 보인다.

**세션이사(다른 PC 로 대화 옮기기).** 노트북에서 하던 Claude 대화창 칸을 데스크톱 chiispace 로 옮겨 이어 쓴다. 받는 PC 의 [폰 연결]이 켜져 있어야
한다. 처음 한 번, 받는 PC 의 [폰 연결]에서 [폰 짝짓기]를 누르고 보내는 PC 의 [폰 연결] → [PC 잇기]에 받는 PC 의 폰 주소를 넣어 숫자를 견줘
짝짓는다. [PC 잇기] 목록의 [이름]으로 "집 데스크톱"처럼 알아보기 쉬운 이름을 붙일 수 있다. 옆칸은 기기별로 나뉜다 — 위 목록이
이 PC 의 칸이고 맨 아래 "다른 PC" 에 이은 PC 가 늘 보인다(아직 없으면 [다른 PC 잇기]). 대화창 칸을 머리줄이나 옆칸의 칸 줄째 끌어 그 PC 에 놓으면 보낸다(`/move` → PC 고르기 → [보내기]도 같다). 커밋하지 않은 코드 변경이 있을 때만 카드에서
한 번 묻는다 — 대화만 가고 그 변경은 안 간다. 받는 PC 는 같은 git 원격의 폴더가 하나로 정해지면(전에 고른 폴더 또는 열린 탭 가운데 그 레포
하나) 묻지 않고 받아 새 탭에 열고 한 줄로 알린다. 그 레포가 받는 PC 에 하나도 없으면 원격에서 클론해 와 묻지 않고 받는다 — 보낸 PC 의
홈 아래와 같은 자리(`C:\Users\<보낸 사람>\desktop\sehyun\kasaspace` 면 받는 PC 의 `<홈>\desktop\sehyun\kasaspace`)에, 보낸 가지로 받고
그 폴더를 기억해 다음부터 바로 쓴다. https 원격만 받고 인증을 묻지 않는다(받는 PC 에 GitHub 로그인이 돼 있어야 비공개 레포를 받는다).
못 받아 오거나 못 정하거나 그 PC 의 같은 대화가 더 길거나 갈라졌으면 창을 띄워 폴더를 고르고 [받기].
보낸 칸은 받았다는 답이 온 뒤에 닫힌다.

**기기 묶음.** [PC 잇기] 한 번으로 두 PC 가 묶인다 — 양쪽 옆칸에 서로가 뜨고(켜짐/꺼짐 점, 그 PC 에 열린 칸) 양쪽으로 옮긴다. 폰은 어느 한
PC 와만 짝지으면 된다. 붙을 때 그 PC 와 묶인 다른 PC 의 소개장을 받아 숫자 확인 없이 들어가고, 홈 화면 앱 하나에 PC 별로 칸이 보인다.
[폰 연결] 맨 위의 "이 PC" [이름]으로 묶인 PC·폰에 보일 이름을 붙인다. 묶음 안 한 대가 털리면 나머지도 열린다 — 소개로 들어온 폰은
[폰 연결]에 "○○ 소개"로 보이니 모르는 것은 잊는다.

위 새 대화 기능은 9월 29일 고정 경로 앱·CLI에 반영했다. 기존 PTY Codex 훅 정리는 10월 16일 반영했다.

앱을 켤 때 복원되는 기존 터미널 Claude 칸도, 그 칸의 claude 가 명부에 써 둔 대화 ID 가 있고 그 대화 파일이 있으면
대화창으로 연다(`--continue` 로 돌던 칸이나 파일을 못 찾는 칸은 예전처럼 터미널로). Claude 칸 머리줄의 **[터미널][대화창]** 이
같은 대화를 두 방식 사이에서 옮긴다. [터미널]로 옮긴 칸은 다음에 켜도 터미널로 남는다 — `/config` 같은 터미널 메뉴가 필요할
때의 길이다. [대화창]은 claude 가 일하는 중이거나 아직 대화 id 를 알려 주지 않았으면 잠기고, 까닭을 풀이에 보인다.
Codex도 [터미널][대화창]으로 같은 대화를 옮긴다. 돌아올 때는 빈 입력칸에서 CLI를 정상 종료하고 그때 받은 현재 ID로 연다.
별도 실행 옵션·다른 상태 폴더를 준 Codex는 설정 보존을 위해 터미널에서 이어 쓴다.

대화창 입력바 위 줄 오른쪽의 폴더 칩을 누르면 한 단계 위(`..`), 바로 아래 폴더들, 다른 폴더 고르기가 뜬다. 고르면 그 폴더의
새 대화로 다시 연다(claude 는 대화를 폴더별로 적어 같은 대화를 옮겨 갈 수 없다). 주고받은 말이 있으면 한 번 묻는다.
새 대화는 `/clear` 다.

`/resume` 은 이 폴더의 지난 대화를 최근 것부터 띄운다(이름은 `/rename` 으로 붙인 것 · claude 가 지은 것 · 마지막 말 순, Codex 는
서버의 `thread/list`). 고르면 그 칸이 그 대화로 다시 열린다 — 폴더 칩으로 바꾸고 두고 온 대화로 돌아가는 길이기도 하다.
목록은 보여 주기만 하고 고르는 것은 사람이다. `/login`·`/logout` 은 새 탭의 터미널에서 CLI 의 로그인을 돌린다
(`claude auth login`·`codex login`). 브라우저 인증을 앱이 대신 받지 않는다.

터미널 없는 칸은 아직 칸 사이 협업(다른 칸이 글을 넣거나 화면을 엿보는 것)을 받지 않는다. 목록 아래 `셸만` 은 명령 없이 셸로 열고,
**이 컴퓨터에 실제로 있는 셸만** 뜬다(명령 프롬프트 · Windows PowerShell · PowerShell 7 · Git Bash). 목록을 앱에 박아 두면 없는 것을 골랐을 때 칸이
뜨자마자 죽는데, 그때 화면에 남는 건 빈 칸뿐이라 왜 안 되는지 알 수가 없다.

**세션 목록** — 탭 줄을 위에 따로 두지 않고 옆칸 목록에 묶음으로 넣었다. 같은 것을 두
군데서 고르게 하지 않으려고. 한 줄은 얼굴·이름·폴더이고, 누르면 그 탭으로 건너가 그 칸을
잡는다. 파일 탐색기는 두지 않는다 — 파일을 뒤지는 일은 칸 안의 에이전트가 한다.

**세션 복원** — 탭·배치·폴더·글자 크기, 그리고 그 칸이 돌리던 것까지 되살린다.

- **셸에서 실행한 칸:** Claude는 PID 명부의 ID가 있으면 `claude --resume <id>`, 없으면 `claude --continue`.
  Codex는 `codex resume --last`로 **그 폴더의 최근 대화**를 이어 연다.
  칸별 ID를 추측하거나 없는 ID를 새 대화로 대신 만들지 않는다. 이전 버전의 저장 명령은 처음 한 번 전환한다.
  Codex 명령은 OpenAI Docs의 [resume 옵션](https://learn.chatgpt.com/docs/cli/reference#codex-resume)과
  설치된 CLI 도움말을 기준으로 한다.
- 같은 폴더에 여러 칸이 있어도 저장된 이어가기 명령을 그대로 쓴다. 둘째 칸부터 선택 목록으로 돌리지 않는다.
  **새 대화 목록으로 만든 터미널 없는 칸**은 위의 `streams`에 저장된 정확한 ID로 각각 복원한다.
- Claude 대화 파일 탐색·자동 background attach·지난 대화 프리로드는 하지 않는다.
  이어갈 대화와 히스토리 표시는 CLI에 맡긴다. 사용자가 직접 저장한 attach 등 별도 명령은 보존한다.
  다른 창이 대화를 사용 중인 경우 등은 CLI가 안내하며, 앱은 임의로 다른 대화를 대신 고르지 않는다.
- **Codex는 일반 터미널 스크롤을 사용한다.** 치이스페의 Codex 실행 래퍼가
  `--no-alt-screen`을 붙여 대체 화면으로 전환하지 않게 한다. 새 대화와 `codex resume`
  모두 적용되며, 이미 같은 옵션을 붙인 명령에는 중복하지 않는다. 전역 설정은 바꾸지 않는다.
  OpenAI Docs의 [CLI 옵션](https://developers.openai.com/codex/cli/reference/) 기준이다.
  **이 옵션만으로는 Windows 10에서 부족하다.** OS 기본 ConPTY가 Codex의 영역 스크롤을
  화면 덮어쓰기로 바꿔 스크롤백이 0줄로 남는 것을 실제 Codex에서 재현했다.
  [Microsoft ConPTY 1.24.260710001](https://www.nuget.org/packages/microsoft.windows.console.conpty/)
  을 앱에 내장하고 앱 캐시에서 로드한다. 사용자가 DLL을 설치하거나 exe 위치를 바꿀 필요는 없다.
  PTY 엔진이 이미 답한 장치·커서·색 조회에는 xterm이 중복 응답하지 않아야 한다.
  그렇지 않으면 늦게 온 응답이 셸 명령이나 Codex 초안으로 들어간다.
  출력 전송이 밀려 구독이 끊겨도 칸을 닫지 않고 엔진의 화면·스크롤백으로 다시 연결한다.
  실제 셸 종료는 별도로 확인한다. 재연결은 엔진에 남아 있는 이력 범위이며 모든 원시 출력의 보관은 아니다.
  기존 앱에서 실행 중인 Codex에는 소급 적용되지 않는다.
- PTY의 Codex는 로컬 CLI 그대로 실행한다. 이전 원격 TUI 중계·대화 ID별 잠금은 제거했다.
  새 대화 칸의 로컬 stdio app-server 연결과는 다른 경로다.
  치이스페 래퍼는 상태 폴더(`CODEX_HOME`)·작업 폴더·명시적인 모델·프로필·샌드박스·승인 옵션만 저장한다.
  옵션 해석은 Codex에 맡기며 권한을 임의로 바꾸지 않는다. 상대 `-C`는 실제 작업 폴더로 정규화한다.
  내부 `codex-continue` 명령은 이 정보를 안전하게 전달하는 용도이며 대화 ID는 넘기지 않는다.
  원문 프롬프트·첨부·임의 MCP 인증은 복제하지 않는다. 외부 원격 연결 등 실행 정보를 모르는 칸은 수동 선택한다.
  새로운 복원 실패는 명령·옵션을 보존하고 자동 재시도만 멈춘다.
- 빌드·배포 같은 일반 명령은 **실행하지 않고 프롬프트에 쳐 두기만 한다.** 저 혼자 다시
  도는 건 곤란하다. 이어 여는 것은 대화를 불러오는 것뿐이라 부작용이 없어 그것만 실행한다.

**칸 이름** — 헤더를 두 번 누르면 붙는다. claude 가 도는 칸이면 `/rename` 으로 **대화
이름까지 같이** 바뀌어 `claude --resume` 목록에도 같은 이름으로 뜬다. 이름을 안 붙였으면
CLI가 보내는 터미널 타이틀을 쓴다. 자동 이름도 `paneTitles`로 별도 저장해 다음 시작부터
헤더·옆 목록·칸 연결 도구에 바로 표시한다. 직접 붙인 이름이 우선이며, 새 CLI 제목을 받으면
자동 이름만 갱신한다. 셸 경로·기본 프로그램 이름·일시적인 실행 명령은 저장된 이름을 덮지 않는다.
숨긴 탭도 저장하고 닫힌 칸은 저장 대상에서 뺀다. 제목 안의 `/`는 경로처럼 잘라 버리지 않는다.
저장한 이름이나 새 제목이 전혀 없을 때만 프로세스 이름을 표시한다.
이것은 칸의 마지막 표시 이름이지 continue가 원래 대화를 골랐다는 보장이 아니다.
이전 버전에서 저장하지 않은 자동 이름은 CLI가 제목을 다시 보낼 때부터 보존한다.

**캐릭터** — 칸마다 로스터에서 한 명이 맡는다. 새 칸은 떠 있는 칸과 겹치지 않는 아이를 받고(`casting.ts`),
옆칸에서 얼굴을 누르면 누가 맡을지 고를 수 있다. 배정은 세션에 남아 다시 켜도 같은 얼굴이 같은 칸에 붙는다.
일하는 동안은 칸 테두리를 따라 그 칸 아이 색 크레용 띠가 돈다(갈색 손그림 그림자, 빛 번짐 없음). 그림이 들어온 사람만
세운다 — 스무 명을 다 세우면 색 동그라미가 섞여 나와 들어온 그림이 묻힌다.
`ui/assets/faces/<slug>.png` 를 넣으면 그때부터 그 얼굴이 붙고(vite 가 모아 준다),
`scripts/make-motion.py` 가 그 한 장에서 "일하는 중" 움직임을 구워 준다. 앱 아이콘(작업 표시줄·제목줄)은
`scripts/make-icon.py` 가 치이카와·하치와레·우사기 얼굴을 한 장에 모아 굽는다 — 얼굴을 바꾸면 다시 돌리고 exe 를 다시 굽는다.

**칸 사이 연결** — `kasa-socket`을 PTY와 같은 rev로 당겨 쓴다. 각 앱은 별도 Windows
named pipe를 열고, 칸의 셸에 `CHIISPACE_SOCKET_PATH`, `CHIISPACE_PANE_ID`,
`CHIISPACE_CLI`를 넘긴다. `KASATERM_SOCKET_PATH`와 `CMUX_SOCKET_PATH`도 같은 주소다.
에이전트는 CLI로 다른 칸의 목록·화면을 읽고, 텍스트·키를 보내거나 칸을 나누고 닫을 수 있다.
배치는 React가 계속 소유하며, 분할은 새 PTY가 준비된 뒤 응답한다. 기본 분할은 포커스를 옮기지 않는다.

```powershell
& $env:CHIISPACE_CLI list
& $env:CHIISPACE_CLI peek '%2' 30
& $env:CHIISPACE_CLI text '%2' '검토 결과를 알려줘'
& $env:CHIISPACE_CLI key '%2' Enter
& $env:CHIISPACE_CLI split right
```

`text`는 원시 텍스트 전송이며 Enter를 덧붙이지 않는다. 여러 줄이나 제어 문자가 들어 있으면
그것도 그대로 전달되므로, 터미널 입력과 같은 의미다. 긴 글은 `text-stdin <칸 ID>`로 넣는다.
`split`은 칸 안에서는 호출한 칸을 기준으로 하고, 밖에서는 기준 ID를 지정해야 한다.
`focus`, `close`, `board`, `ping`도 지원한다. 밖에서 호출하려면 `--socket <주소>`를 앞에 붙인다.
이는 터미널 입력을 통한 연결이며 Claude의 `SendMessage`·팀 인박스와는 별개다.
CLI는 앱 exe와 같은 폴더에 두어야 한다.

**에이전트끼리 작업 맡기기** — 새 버전에서 각 칸의 `claude` 또는 `codex`를 시작하면
협업 MCP 도구가 실행별로 붙는다. 예를 들어 오른쪽 칸에 에이전트를 켜 둔 뒤 왼쪽 칸에서
"오른쪽 칸에 테스트 맡기고 결과 알려줘"라고 요청한다. 상대가 여러 명이면 이름이나 방향을
지정한다. `chiispace_context`로 자기 ID·이웃·연결 상태를 확인할 수 있다.

- `chiispace_delegate`: ID, 방향(`left/right/up/down`), 중복되지 않는 칸 이름·캐릭터로 요청
- `chiispace_status`: 작업 ID로 대기·전달·수행·완료·실패와 실제 결과 조회, 최대 25초 대기
- `chiispace_claim` / `chiispace_complete`: 받은 에이전트의 작업 수락과 결과 보고
- `chiispace_cancel`: 아직 전달 전인 자기 작업 취소. 실행 중인 상대를 중단하지 않는다
- `chiispace_peek`: 포커스를 옮기지 않고 상대 화면 조회

상대가 작업 중이거나 입력 중이면 대기하고, 빈 에이전트 입력창을 확인한 뒤 작업 ID만 알린다.
본문과 결과는 MCP로 주고받는다. 완료는 상대가 결과를 보고해야 확정되며 화면 출력을 보고
추측하지 않는다. 요청한 에이전트는 상태 도구로 결과를 회수한다. 기존 raw `text`·`key` CLI는
이 대기열을 거치지 않으므로 작업 위임에는 MCP 도구를 쓴다.

Windows 앱의 PATH에 실행 래퍼를 우선 배치한다. 전역 PATH, Claude 설정, Codex `config.toml`,
프로젝트 지침은 바꾸지 않는다. 모델·권한 설정과 사용자가 넘긴 인자는 유지한다.
OpenAI Docs의 [실행별 MCP 설정](https://developers.openai.com/codex/mcp/)과
[Claude MCP 설정](https://code.claude.com/docs/en/mcp)을 사용하며 각 에이전트의 기존 도구 승인 절차를 따른다.
별칭이나 셸 프로필이 PATH를 덮으면 PowerShell에서 아래처럼 명시적으로 실행한다.

```powershell
& $env:CHIISPACE_CLI agent claude
& $env:CHIISPACE_CLI agent codex
```

이미 실행 중인 에이전트나 `claude attach`로 붙은 외부 백그라운드 세션에는 새 도구를 소급해
넣지 않는다. 해당 칸에서 새로 실행해야 한다. 대기열은 앱 메모리에만 있으며, 칸·에이전트가
종료/재시작되면 관련 미완료 작업을 실패로 닫는다. 대기는 15분, 미완료 작업은 64개까지다.
프롬프트 형태를 확인할 수 없거나 초안을 지운 뒤에도 대기하면 빈 입력창에서 Ctrl+C로
입력 상태를 정리한다. Claude 네이티브 팀 인박스나 `SendMessage` 연결은 아니다.

그 밖에 복사/붙여넣기(bracketed paste 포함, OS 클립보드 직접 사용) · git 브랜치와 변경
파일 수 · 글자 크기 · 링크 열기 · 스크롤백 10000 · 한글 입력.

## 단축키

| | |
|---|---|
| `Ctrl+Shift+D` / `E` | 좌우 / 상하 분할 — 새 칸에 누구를 부를지 묻는다(1 Claude · 2 Codex · 3 터미널, 방향키·Enter, Esc 취소) |
| `Ctrl+Shift+W` | 칸 닫기 |
| `Ctrl+Shift+←↑↓→` | 포커스 이동 |
| `Ctrl+Shift+T` | 새 탭 (묻지 않고 지금 탭과 같은 셸로) |
| `Ctrl+Shift+PgUp` / `PgDn` | 탭 이동 |
| `Ctrl+Shift+C` / `V` | 복사 / 붙여넣기 |
| `Ctrl+Shift+O` | 폴더 열기 |
| `Ctrl+Shift+B` | 옆칸 접기·펴기 (왼쪽 위 단추로도) |
| `Ctrl` `+` / `-` / `0` | 글자 크기 |

단축키는 **캡처 단계에서** 잡는다. xterm 은 숨은 textarea 로 키를 받아서 버블 단계에서는
이미 셸로 흘러간 뒤다.

## 실행

```powershell
npm install
npm run tauri dev
```

`tauri dev` 는 끝나지 않는 명령이라 그 셸을 계속 붙잡는다. 그냥 쓰려는 거라면 단독 exe 를
굽는 편이 낫다 — dist 를 안에 박아서 vite 도 터미널도 필요 없다.

```powershell
npm run build          # tsc --noEmit 을 먼저 돈다. npx vite build 는 타입을 안 본다
cd src-tauri; cargo build --release --features custom-protocol --bins
# -> src-tauri/target/release/chiispace.exe  (더블클릭으로 뜬다)
# -> src-tauri/target/release/chiispace-cli.exe  (칸 연결용)
```

사용자가 쓰는 고정 경로의 두 exe 를 바꾸는 일(배포)은 손으로 하지 않고 `node scripts/deploy.mjs` 로 한다.
origin/master 를 커밋 그대로의 임시 워크트리에서 굽고(작업본에는 다른 세션의 미커밋 변경이 섞여 있다), 전체 검증 없이
앱·CLI·세션을 백업하고 바꾸고 해시를 확인해 [배포 기록](docs/DEPLOYS.md)에 한 줄을 붙인다. 전체 검증은 `--verify` 를 줄 때만
돌린다(쓰는 사람이 사용자 하나라 빨리 받아 써 보는 쪽을 골랐다). 앱이 떠 있으면 멈춘다. `--dry-run` 은 굽기까지만 한다.

같은 exe 는 GitHub 릴리스로도 올라가고, 소스가 없는 PC(데스크톱)는 `scripts/chiispace-update.ps1` 로 깐 `C:\chiispace` 에서 받는다.
켜 둔 앱은 30분마다 그 업데이터를 조용히 돌려 새 판을 받아 두고, 자기 exe 자리의 파일이 켤 때와 달라지면 옆칸에
[새 판 받음 · 다시 켜기]를 띄운다(`src-tauri/src/update.rs`, `ui/UpdateNotice.tsx`). 누르면 창 닫기와 같은 길로 끄고, 다 내려간 뒤
도우미가 새 판을 띄운다. 노트북에서 떠 있는 앱 옆에 deploy.mjs 가 놓은 판도 같은 단추로 넘어간다. 저절로 다시 켜지는 않는다.

Windows 첫 빌드에서는 `scripts/prepare-conpty.ps1`이 Microsoft NuGet에서 고정 버전의
ConPTY 패키지를 받아 SHA-256을 검사하고 `OUT_DIR`에 풀어 둔다. 이후 빌드는 검증한 캐시를
재사용한다. DLL·호스트·MIT 고지를 exe에 포함하므로 배포 파일은 여전히 앱과 CLI 두 개다.
실행할 때 앱 캐시의 버전·아키텍처별 디렉터리에 원자적으로 배치하고 바이트 일치를 확인한다.

**`--features custom-protocol` 을 빠뜨리면 안 된다.** Tauri 는 릴리스 여부를 `--release`
가 아니라 이 feature 로 가른다. 꺼져 있으면 `generate_context!` 가 dev 모드로 컴파일되어
dist 를 exe 안에 박지 않고 `devUrl`(vite) 을 본다. 그러면 release exe 인데 창에
"localhost 연결을 거부했습니다"(`ERR_CONNECTION_REFUSED`) 만 뜬다.

빌드가 갑자기 ``crate `softbuffer` required to be available in rlib format`` 으로 깨지면
코드가 아니라 `target` 의 fingerprint 가 상한 것이다. `cargo clean -p` 로는 안 풀리고
`cargo clean` 전체가 필요하다. crate-type 이나 의존성을 건드려 고치려 들지 마라.

## 테마

굵은 테두리는 **캐릭터에만** 쓴다. 화면 구조까지 두르면 카드가 여러 장 놓인 모양이 되어
터미널보다 상자가 먼저 보인다 — 칸은 틈과 바탕색으로 가르고, 지금 보고 있는 칸만 안쪽에
얇은 선을 두른다. 칸 머리줄은 투명하고 아래 선 한 줄로만 나뉜다.

`ui/theme.css` 한 파일이 색의 전부다. 값은 upstream 의 `theme-src-chiikawa/roster.json` 에서
왔다 — 그건 색 테마가 아니라 **캐릭터 로스터**(21명, 페르소나 + `header_color`)이고,
`desc.txt` 가 말하는 외형("순백 서양배 모양 몸 · 두꺼운 따뜻한 갈색 테두리 · 분홍 볼터치")이
곧 UI 규칙이다. 그래서 이건 어두운 터미널이 아니라 **밝은 터미널**이다. 의도된 것이다.

UI 폰트는 Quicksand + 주아(둘 다 OFL, `ui/assets/`). 라틴·숫자를 Quicksand 가 먼저
가져가는 것은 멋이 아니라 필요다 — 한글 폰트는 백슬래시를 원화(₩)로 그려서 옆칸의 윈도우
경로가 `C:₩Users₩...` 로 보인다.

터미널 글자는 **D2Koding Ligature Nerd Font**(시스템 설치본, 레포에 넣지 않는다 — 6.6MB 다).
claude 상태줄이 브랜치·폴더 아이콘을 사설 영역 글자(`U+E0A0`, `U+F07B` …)로 찍는데 Nerd
판이 아니면 그 자리가 전부 두부(□)가 된다. **"Mono" 붙은 변형은 쓰지 마라** — 한글까지 한
칸으로 좁혀 글자가 겹친다. 없는 기계에서는 Cascadia Code(OFL, `ui/assets/`)로 물러선다.
아이콘은 두부가 되지만 글자는 멀쩡하고, Consolas 보다 글자를 더 갖고 있다(진행 막대 `▁▂`,
도는 표시 `⠋` 가 Consolas 에는 없다).

둥근 등폭(Sono · Comic Mono · Recursive Casual)은 재 보고 접었다 — 박스 문자(`─ │ ╭ ├`)가
아예 없어서 다른 폰트가 대신 그리고, 그 폰트의 자간이 달라 칸 격자에서 어긋난다. claude 의
프롬프트 상자가 부서진다는 뜻이다.

## 헤드리스 검증

평소에는 `node scripts/test.mjs` 한 줄이다. 설치된 claude·Codex 경로를 찾아 아래의 환경 변수를 채우고, 무엇을
썼는지·무엇을 건너뛰었는지·실패한 것의 첫 줄을 요약한다.

```powershell
node scripts/test.mjs                  # 단위만(앱 exe 가 없으면 실제 앱 검증은 건너뛴다)
node scripts/test.mjs --build          # 지금 작업본을 target/test-build 에 구워 실제 앱까지
node scripts/test.mjs --exe <경로>     # 그 exe 로 실제 앱까지
node scripts/test.mjs chat stream      # 파일 이름에 그 낱말이 든 검증만
```

아래는 검증마다 무엇을 보는지와, 환경 변수를 손으로 줄 때의 방법이다.

폰 연결(`remote-app`)은 `relay` 의 wrangler 로 중계를 이 PC 안에 띄우고(상태 폴더도 따로, Cloudflare 계정에 닿지 않는다) 격리 앱을 거기
붙인다. 폰 역할은 둘이다 — Node 가 `ui/phone-link.ts` 로 짝짓기·암호 통로·막기를(중계를 지나는 날것의 줄에 평문이 없는지도 엿본다),
별도 프로필의 헤드리스 Edge(아이폰 크기, CDP)가 폰 화면을 누른다. 사용자 브라우저와 OS 입력은 쓰지 않는다. `relay/node_modules` 가 없으면
건너뛴다(`relay` 에서 `npm install`). 화면 캡처는 검증 임시 폴더에 남는다. 실제로 올린 중계로 돌리려면
`CHIISPACE_LIVE_RELAY=https://chiispace-relay.<이름>.workers.dev` 를 준다 — 매번 새 난수 방을 쓰고 그 방에는 PC 비밀의 해시 하나만 남는다.
설치된 Codex가 있으면 격리 app-server와 로컬 응답 대역으로 Codex 칸의 말·그림·승인·질문·중단, 다시 붙을 때 대기 카드 복원,
이전 실행이나 공개하지 않은 대화 접근 차단도 확인한다.

세션이사(`session-move`)는 격리 앱 하나로 두 쪽을 다 본다. 받기는 Node 가 보내는 PC 노릇(`pair`·`Link`)을 하고, 보내기는 Node 가 받는 PC 의
방을 흉내 낸다(같은 이 PC 안의 중계에 PC 로 붙어 짝짓기·인사·암호 통로를 받는다). `CHIISPACE_TEST_SCREENSHOT=1` 로 직접 돌리면 받는 창·
[PC 잇기]·이사 카드·옆칸의 다른 PC(평소·끄는 중)를 검증 창에서 찍는다. 끌기는 프로브가 칸 머리줄·옆칸 칸 줄에 마우스 이벤트를 보내 흉내 낸다(OS 마우스는 쓰지 않는다).
기기 묶음도 여기서 본다 — 흉내 낸 받는 PC 가 묶기(`group_link`)·칸 목록에 답하고 소개장을 든 폰을 들이며, Node 가 소개장을 그 열쇠로 다시
계산해 견준다. Edge 가 있으면 폰 화면(헤드리스, `scripts/phone-browser.mjs`) 하나에 묶인 PC 가 다 뜨는지도 본다(`phone-group.png`).

클립보드·편집기처럼 사용자 것을 건드리는 명령은 실제로 부르지 않는다. 프로브가 앱 명령이 지나는 IPC 요청(`fetch`)을
가로채 적어 두기만 한다(`chat-stream`). `__TAURI_INTERNALS__.invoke` 는 바꿔 끼울 수 없게 막혀 있다. 가로채기가 되는지는
없는 파일을 여는 시험 호출로 먼저 본다 — 못 가로채도 그 호출은 앱이 거절하고 끝나므로, 확인된 뒤에만 클립보드 단계로 간다.

세션 선택 회귀 테스트는 `npm test`, Rust 검증은
`cargo test --manifest-path src-tauri/Cargo.toml --release --features custom-protocol`로 돌린다.
실제 칸 연결은 아래처럼 별도 앱 두 개를 순차 기동하고 임시 세션으로 검증한다. 일반 `npm test`에서는
실제 앱 검증을 건너뛴다. 사용자 세션 파일은 실행 전후 SHA-256을 비교한다.

```powershell
$env:CHIISPACE_TEST_EXE = (Resolve-Path src-tauri/target/release/chiispace.exe).Path
node --test --test-concurrency=1 scripts/bridge.test.mjs scripts/collab.test.mjs
```

사용자 앱이 실행 중이면 빌드에 `--target-dir target/agent-bridge`를 붙여 별도 폴더에 만들고
`CHIISPACE_TEST_EXE`에도 그쪽 exe를 지정한다. CLI도 함께 빌드해야 한다.
이 경로는 임시 검증용이다. 사용자용 실행 경로는 `src-tauri/target/release/chiispace.exe`로
고정하고, 검증 후 앱·CLI를 그 위치에 함께 반영한다. 실행 중이면 사용자가 작업을 정리하고
종료한 뒤 반영하며, 임시 경로를 새 실행 위치로 안내하지 않는다.
협업 검증은 `rustc`로 테스트용 Claude/Codex 대역 exe를 임시 폴더에 만들고 실제 PTY와
MCP를 연결한다. 유료 모델은 호출하지 않으며 모델이 자연어 지침을 따르는지까지 검증하는
테스트는 아니다. 초안·작업 중 대기, 결과 회수, 실패·취소, 재시작·칸 종료와 전역 설정 해시를
확인한다. `CHIISPACE_TEST_SHELL`로 PowerShell 등 셸 경로를 지정할 수 있다.
`CHIISPACE_TEST_CODEX_JS`에 설치된 `@openai/codex/bin/codex.js` 경로를 주면 실제 Codex의
읽기 전용 `mcp get` 명령으로 주입한 설정 파싱도 검증한다.

Codex 스크롤은 대역 출력이나 `scrollToTop()`만으로 검증하지 않는다. 설치된 네이티브 Codex의
exe 경로를 `CHIISPACE_TEST_REAL_CODEX`에 넣고 `node --test scripts/codex-scroll.test.mjs`를 실행한다.
별도 `CODEX_HOME`·앱 세션·오프라인 제공자를 사용하며, 모델 요청 없이 `/status` 출력 6개가
누락·중복 없이 쌓이는지와 실제 DOM 휠 이벤트로 상단·하단 이동이 되는지를 확인한다.
사용자 대화·인증을 가져오지 않으며 OS 키보드나 마우스를 조작하지 않는다.
`CHIISPACE_TEST_SCREENSHOT=1`이면 실패한 테스트의 격리 창을 임시 폴더의 `failure.png`에 찍는다.
`CHIISPACE_TEST_CODEX_PATH=inherited`를 함께 주면 네이티브 경로를 앞세우지 않고 평소 PATH의
실행 래퍼(npm 설치에서는 Node)를 검증한다. PowerShell 테스트는 `/quit` 이후 종료 코드 0과
기존 셸이 남아 있는지도 확인한다. 격리에는 OpenAI Docs의
[CODEX_HOME 환경 변수](https://learn.chatgpt.com/docs/config-file/environment-variables)를 사용한다.

Codex 대화 복원은 같은 실행 파일 환경 변수로 `node --test scripts/codex-resume.test.mjs`를 실행한다.
별도 상태 폴더와 로컬 가짜 Responses 서버만 사용하며 유료·외부 모델을 호출하지 않는다.
작업 폴더별 최근 본문, 재시작, `/new` 뒤 최근 대화, 숨겨진 탭, 같은 폴더의 중복 칸 선택 목록을 검증한다.
권한 포함 프로필과 명시적인 CLI 권한은 이전 본문·모델 입력과 실제 turn 기록으로 확인한다.
문법 오류 프로필은 명령·옵션을 보존하고 자동 재시도를 멈추는지 검증한다.
`CHIISPACE_TEST_CODEX_PATH=inherited`로 npm/Node 경로도 검증하며 사용자 세션·설정 해시를 비교한다.

Claude는 `CHIISPACE_TEST_REAL_CLAUDE`에 설치된 exe를 지정한 뒤
`node --test scripts/claude-continue.test.mjs`를 실행한다. 별도 `CLAUDE_CONFIG_DIR`에 합성 대화를 만들고
구형 ID 복원 명령이 `--continue`로 바뀌어 실제 CLI에 이전 내용이 표시되는지 확인한다.
테스트 프로젝트만 신뢰하고 가짜 인증 키·루프백 서버를 사용한다. CLI 연결 확인 외 모델 API 요청은 허용하지 않는다.
같은 격리로 `scripts/claude-exit.test.mjs` 는 PowerShell 칸에서 `claude --resume` 고르기 창을 Esc·Ctrl+C 로 닫은 뒤 프롬프트가
남은 목록 아래에 찍히는지, 다시 띄운 claude 가 남은 글자 위에 겹쳐 그리지 않는지 본다(claude 래퍼의 `settle_cursor`).

백스페이스는 `node --test scripts/terminal-input.test.mjs`로 실제 WebView의 textarea에
`KeyboardEvent`·조합·blur 이벤트를 보내고 실제 PTY 수신 바이트를 확인한다.
일반 삭제, 조합 종료 유실 뒤 첫 삭제, 조합 중 브라우저 삭제, 유령 조합 차단, 한글 단일 확정을 확인한다.
`term.input()`만 호출하는 검증이나 물리 한글 IME 전체 동작 확인과는 구별한다.

PowerShell의 입력·삭제 후 갈색 잔상은 같은 `CHIISPACE_TEST_EXE`로
`node --test scripts/terminal-render.test.mjs`를 실행한다. 사용자 프로필·히스토리를 쓰지 않는
PSReadLine에서 영문·한글·긴 줄 삭제와 셀 배경색, 다른 프로그램의 명시적 색 보존을 확인한다.
`CHIISPACE_TEST_SCREENSHOT=1`이면 각 단계의 자체 테스트 창도 캡처한다. 사용자 창에는 입력하지 않는다.
바이트 경계·불완전 출력·선택 반전 보존은 `scripts/powershell-render.test.mjs`의 단위 검증이다.
새 Codex 대화 칸은 `/hooks` 신뢰가 필요 없다. 기존 PTY Codex 칸에서도 훅 주입을 제거했고,
10월 16일 사용자용 고정 경로 앱·CLI에 함께 반영했다.
새 칸의 모델 변경·`/status` 후 연속 대화는 격리 테스트로 확인했다. 배포 상태는 작업 정리 4·19절을 따른다.

쓰이는 중인 답은 `CHIISPACE_TEST_EXE`·`CHIISPACE_TEST_REAL_CLAUDE`로 `node --test scripts/chat-live.test.mjs`를
실행한다. 앱의 루프백 프록시 뒤에 **가짜 Anthropic 서버**를 두어, 대화창 칸의 실제 claude 의 답이 쓰이는 동안
대화창에 흐르고 끝나면 대화 파일의 답으로 겹침 없이 넘어가는지 본다. 터미널 칸 위 덮개를 보던 `chat-view` 는 덮개와 함께 걷었다.
격리 claude 는 승인한 API 키를 끝 20글자로 기억하므로 설정에 그 값도 넣는다(없으면 "Not logged in").
claude 2.1.285 부터는 셋이 더 바뀌었다. 시작할 때 "auto 모드를 기본으로 할까" 창을 띄우므로 `hasSeenAutoDefaultNudge`
로 미리 답해 둔다(안 하면 그 창이 TUI 를 막아 보낸 말이 제출되지 않는다). 격리 설정 폴더에도 제 명부(`sessions/<pid>.json`)를
쓰므로 검증은 그 명부를 기준으로 본다. 모델 요청의 503 은 10번까지 다시 시도하므로, 모델을 안 부르는 가짜 서버는
다시 시도하지 않는 400 으로 끝낸다(안 하면 바쁜 claude 에 보낸 메뉴 명령이 대기열에 들어간다).
유료 모델은 부르지 않는다.
`scripts/chat-sub.test.mjs` 는 가짜 서버가 본 대화에서 Agent 도구를 부르게 해 실제 claude 가 서브에이전트를
띄우게 하고, 그 서브에이전트의 일이 대화창에 한 줄로 보이는지, 본 대화 말풍선에 안 섞이는지, 마치면
걷히는지 본다. 그 줄과 "부름" 줄을 눌러 서브에이전트 대화 전체가 열리는지, 그 화면의 Esc 가 claude 로 새지
않는지도 본다. 가짜 서버도 서브에이전트를 본문이 아니라 `x-claude-code-agent-id` 헤더로 가른다.
서브에이전트가 뜨면 본 칸 오른쪽에 읽기 전용 칸이 열려 맡긴 일과 마지막 답까지 보이는지, 포커스를 안 가져가는지,
끝나면 테두리가 멈추고 "다 했어"와 함께 남는지, 세션에 적히는지, 닫은 칸이 다시 안 열리는지도 본다.
`CHIISPACE_TEST_SCREENSHOT=1` 로 직접 돌리면 그 칸을 찍는다. 배치(`attach`)는 `layout.test.mjs` 가 본다.

기존 PTY Codex 칸은 `CHIISPACE_TEST_EXE`·`CHIISPACE_TEST_REAL_CODEX`로 `node --test scripts/codex-chat.test.mjs`를 실행한다.
별도 `CODEX_HOME`과 로컬 Responses 서버를 사용해 훅 신뢰 화면이 없는지, 두 칸 터미널 대화,
`/new`, 네이티브 이어가기와 종료 후 셸 유지를 검증한다. 대화창 자체는 아래의 `codex-stream-view`가 맡는다.

켤 때의 전환과 두 방향 옮기기는 같은 두 변수로 `node --test scripts/stream-restore.test.mjs` 를 실행한다. 대화 파일이
있는 칸은 대화창으로, 없는 칸은 터미널로 열리는지, 머리줄 [터미널][대화창]으로 옮길 때마다 같은 대화를 쥔 claude 가
한쪽만 남는지, 터미널 칸에 대화창이 덮이지 않는지, 터미널로 되돌린 칸이 다시 켜도 터미널로 남는지 본다.

Codex 왕복은 `scripts/codex-switch.test.mjs`로 같은 대화의 TUI 복원, 작업 중 잠금, 미전송 대화의 새 CLI,
재시작 뒤 터미널 유지, 초안 보호와 `/new`·`/resume` 뒤 현재 대화 복귀를 확인한다. 터미널 → 대화창은 빈 입력칸에서
CLI를 정상 종료하고 그때 새로 출력된 현재 ID만 쓴다. 별도 실행 옵션·다른 상태 폴더는 설정 보존을 위해 전환하지 않는다.
켜질 때의 자동 전환은 하지 않는다. 연결 준비·전송 중 입력바가 Codex 없음으로 표시되지 않는지도 검증한다.

터미널 없는 Claude 칸은 같은 두 변수로 `node --test scripts/chat-stream.test.mjs` 를 실행한다. 앱 프록시 뒤에 가짜
Anthropic 서버를 두고 실제 claude 를 `-p` stream-json 통로로 띄워, 터미널 없이 말이 오가는지, 권한 카드의 허락·거절이
실제 실행을 가르는지, 선택지 질문의 답이 claude 에 가는지, 중단·모델 바꾸기, 다시 켰을 때 같은 대화로 이어 열리는지,
`/` 명령 목록, `/clear`, 폴더 칩(물어보고 그 폴더의 새 대화로 다시 열기), 칸을 닫으면 claude 도 내려가는지 본다.
`CHIISPACE_TEST_SCREENSHOT=1` 이면 카드가 뜬 자리를 자체 창에서 찍는다.
통로 해석은 `scripts/claude-stream.test.mjs` 의 단위 검증이다.

터미널 없는 Codex 칸은 `CHIISPACE_TEST_EXE`·`CHIISPACE_TEST_REAL_CODEX`로
`node --test scripts/codex-stream-view.test.mjs`를 실행한다. 설치된 Codex와 격리 `CODEX_HOME`·로컬 Responses 서버로
두 칸 격리·한글 여러 줄·실시간 답변·실행 허락과 취소·선택지·중단·모델 변경·`/status` 후 대화·이름과 ID 복원·
`/new`·미전송 빈 칸 재시작·실패한 초안 복구·프로세스 종료를 확인한다. 질문 프로토콜을 시험하기 위해 격리 설정에만
`default_mode_request_user_input`을 켠다. 제품은 이 기능이나 샌드박스를 강제로 바꾸지 않는다.
`CHIISPACE_TEST_CODEX_PATH=inherited`로 npm/Node 경로도 확인하며, `CHIISPACE_TEST_SCREENSHOT=1`은 테스트 창만 캡처한다.
상태 해석·복원 경계 단위 테스트는 `scripts/codex-stream.test.mjs`다. 유료 모델·사용자 인증을 가져오지 않는다.
이 검증은 격리 설정에만 `multi_agent`를 켜서 실제 자식을 만들고 진행 줄, 부모 완료 뒤 유지, 자식 완료 뒤 걷기,
상세 이력과 완료 후 다시 보기, Esc의 본 대화 중단 방지도 본다. 0.164.0에서 채취한 합성 이벤트는
`scripts/fixtures/codex-collab-0.164.json`에 있다. 제품은 사용자 feature 설정을 바꾸지 않는다.
MCP·스킬 조회는 격리된 서버·스킬을 실제로 읽고, `/diff`는 tracked·untracked 변경을 함께 보이며 모델 요청이 없는지 본다.
`/init`·`/recap`은 새 대화를 만들지 않고 같은 대화에 요청하는지, `/agents`는 고른 자식의 상세를 여는지 확인한다.
명령·조회 표시와 공용 목록은 `codex-commands`·`palette` 단위 검증, Git의 staged·unstaged·untracked와 외부 diff 차단은 Rust 검증이다.

새 대화 목록은 `CHIISPACE_TEST_EXE`·`CHIISPACE_TEST_REAL_CLAUDE`(있으면 `CHIISPACE_TEST_REAL_CODEX`)로
`node --test scripts/contacts.test.mjs`를 실행한다. 목록을 눌러 새 탭에서 실제 claude·codex 가 켜지는지,
그 폴더의 터미널 없는 칸과 대화 ID로 저장되는지, Esc 가 목록만 닫는지, 셸만 고르면 아무것도 안 치는지 본다.

칸 이름은 같은 `CHIISPACE_TEST_EXE`로 `node --test scripts/pane-titles.test.mjs`를 실행한다.
별도 세션과 실제 PTY의 제목 출력으로 헤더·옆 목록·연결 도구의 일치, 저장 후 재시작,
숨긴 탭, 기본 제목 덮어쓰기 방지, 수동 이름 우선·해제, 닫힌 칸 정리를 검증한다.
사용자 세션을 수정하거나 모델을 호출하지 않는다.

Rust의 `pty_stream` 검증은 화면 소비를 일부러 지연시켜 64청크 구독 한도를 넘긴다.
이때 칸을 종료하지 않고 재연결하는지, 이후 입력과 실제 셸 종료도 처리하는지 확인한다.
`scripts/pty-stream.test.mjs`는 제품의 복구 바이트로 xterm의 끊긴 VT·UTF-8 상태를 복구하고
조회 응답 중복 차단이 유지되는지 검증한다.

GUI 를 사람 손 없이 확인하는 손잡이가 앱 안에 들어 있다. env 가 있을 때만 깨어난다.

```powershell
$env:CHIISPACE_ROOT      = "C:/path/to/repo"                  # 폴더를 연 채로 띄운다
$env:CHIISPACE_AUTOKEYS  = "C-S-d,C-S-t,C-="                  # 단축키를 순서대로 쏜다
$env:CHIISPACE_AUTOSEND  = "dir /w"                           # 이 문자열 + Enter 를 주입
$env:CHIISPACE_AUTOMOUSE = ".seam.vert@180,0"                 # 요소 중앙을 눌러 끌고 놓는다
$env:CHIISPACE_PROBE     = "document.querySelectorAll('.pane').length"
$env:CHIISPACE_STATE     = "$env:TEMP\probe-state.json"     # 세션을 이 파일로 읽고 쓴다
scripts\shot.ps1 -Exe src-tauri\target\release\chiispace.exe -Out shot.png
```

- `AUTOKEYS` 는 진짜 `KeyboardEvent` 를 쏜다. 단축키 핸들러부터 그 뒤(배치 트리 · 새 PTY ·
  리사이즈)까지 제품 경로를 그대로 탄다.
- `AUTOSEND` 는 `term.input()` 을 부른다. 사용자가 키를 친 것과 **같은 경로**
  (`onData` → `pty_write`)라 배선 전체가 검증된다.
- `AUTOMOUSE` 는 `sel@dx,dy` 로 끌고 놓는다(`0,0` 이면 클릭). 중간 지점을 한 번 거쳐
  mousemove 를 두 번 보내므로 드래그 도중에만 나는 버그도 잡힌다. 경계선·목록처럼 키보드로
  못 만드는 경로가 여기에 걸린다.
- `STATE` 는 탭·배치·복원 명령을 그 파일에서 읽고 그 파일에 쓴다. **복원을 검증할 때는
  반드시 준다** — 안 주면 꾸며 넣은 값이 사용자가 실제로 쓰는 세션 파일에 눌러앉는다.
  없는 대화 id 가 그렇게 들어가 그 칸이 켤 때마다 빈 새 대화로 뜬 적이 있다.
- `PROBE` 는 JS 표현식의 결과를 화면 아래 오버레이에 찍는다. 릴리스 웹뷰에는 콘솔이 없어서
  스크린샷이나 격리 테스트의 로컬 수집기로 결과를 받는다.
  `window.__restore`(복원할 때 무엇을 치기로 했는지)를 여기로 들여다본다.

**OS 로 키를 쏘는 방식(SendKeys 류)은 쓰지 않는다.** 포커스가 다른 창에 있으면 엉뚱한 앱에
타이핑된다. 실제로 한 번 새어 나갔다. 마우스도 같은 이유로 OS 커서를 움직이지 않는다.

`scripts/shot.ps1` 이 넘어가는 함정 셋(전부 실제로 밟았다):

- 디버그 빌드는 콘솔 서브시스템이라 창을 **둘** 만든다. `MainWindowHandle` 이 콘솔 쪽을
  집으므로 제목으로 골라야 한다.
- `EnumWindows` 콜백을 인라인 람다로 넘기면 열거 도중 GC 되어 결과가 0개로 나온다.
- `SetProcessDPIAware()` 를 안 부르면 125% 배율에서 `GetWindowRect` 가 가상화된 좌표를 줘
  창의 80%만 찍힌다. 멀쩡한 레이아웃을 깨진 것으로 오진하게 된다.

창을 거둘 때는 `CloseMainWindow()` 를 먼저 청한다. 곧바로 죽이면 PTY 가 한꺼번에 무너지며 그
부고가 웹뷰에 닿아 배치가 지워지고, 그 빈 배치가 세션 파일에 저장된다.

## 엔진을 같이 고칠 때

`src-tauri/Cargo.toml` 아래쪽 `[patch]` 블록의 주석을 풀면 git 대신 옆 폴더의 kasaterm 작업
트리를 쓴다. 엔진 rev 를 박아 둔 이유는 upstream `main` 이 활발히 움직이기 때문이다 — 말없이
바뀌어 깨지는 것보다 의도적으로 올리는 편이 낫다.

주의: 로컬 kasaterm 클론의 `main` 은 upstream 과 크게 갈라져 있다. 엔진 API·LFS·테마를
확인할 때 로컬 파일을 보면 **없는 것처럼 보인다**. `git show origin/main:<경로>` 로 봐야
한다(Git Bash 에서는 `MSYS_NO_PATHCONV=1` 을 붙인다).

## 아직 안 되는 것

- **네이티브 팀 연동** — 실행별 MCP와 빈 입력창 전달 대기열은 연결됐다. 에이전트 자동 생성,
  Claude 팀 인박스·SendMessage 연결, 재시작을 넘는 작업 예약은 아직 없다
- **앱 동시 기동** — 두 프로세스를 정확히 동시에 띄우는 검증에서 한쪽 초기화 타임아웃이
  관찰됐다. 순차 기동한 두 앱의 연결 격리는 통과하며 동시 기동 문제의 원인은 미진단이다
- **캐릭터 그림** — 자리와 배정은 다 됐고 20명 중 12명이 들어왔다. 남은 묘사는
  `ui/assets/faces/PROMPTS.md` 에 있다. 최후순위이며 사용자가 요청할 때만 작업한다
- 창 분리(undock) · 설정 화면 · 테마 전환 · 터미널 내 검색
- 원본 그림이 1254px 이라 exe 가 22MB 다. 256px 로 줄이면 대부분이 빠진다

## 이름

`kasaterm` 의 엔진을 빌려 쓴다는 뜻으로 `chiispace` 였다가, 치이카와(ちいかわ) 쪽을 가져와
`chiispace` 가 됐다. `kasa` 는 傘(우산), `chii` 는 "なんか小さくてかわいいやつ"의 앞 두
글자다.

## 라이선스

코드는 MIT. `kasa-pty` 는 kasaterm 것(MIT). Quicksand · 주아는 OFL
(`ui/assets/OFL-Quicksand.txt`, `ui/assets/OFL-Jua.txt`).

`ui/assets/faces/` 의 그림은 치이카와 캐릭터를 본뜬 것이라 **원저작권은 나가노(ナガノ)에게
있다.** 개인적으로 쓰려고 만든 것이고 배포·상업적 사용을 염두에 두지 않았다. 이 레포를
공개로 돌릴 생각이면 그 폴더부터 정리해야 한다.
