/** 답 말풍선 끝의 글로 된 질문에서 고를 것을 꺼낸다.
 *
 *  질문 도구(Claude `AskUserQuestion`·Codex `request_user_input`)로 온 질문은 통로가 카드로 준다. 그런데 Codex 는
 *  기본 모드에서 질문 도구가 없고(plan 모드 전용), Claude 도 자주 "1. … 2. … 어느 쪽?" 처럼 글로 묻는다. 그때는
 *  입력바에 번호를 손으로 쳐야 했다. 여기서는 그런 끝맺음만 골라 단추로 만든다.
 *
 *  잘못 붙은 단추는 눌리면 엉뚱한 말이 간다. 그래서 좁게 잡는다 — 목록이 말 끝에 있고, 그 바로 앞이나 뒤에
 *  묻는 줄이 있을 때만이다. 작업 보고의 변경 목록처럼 묻지 않는 목록에는 붙이지 않는다. React 없음, 단위 검증. */

export type ReplyChoice = { key: string; label: string; desc?: string; send: string };
export type ReplyChoices = { question: string; options: ReplyChoice[] };

const NUMBERED = /^\s*(?:\(?(\d{1,2})[.)]|\(?([A-Za-z])[.)]|([①-⑨]))\s+(.+)$/;
const BULLET = /^\s*[-*•]\s+(.+)$/;
const CIRCLED = "①②③④⑤⑥⑦⑧⑨";
const CHOOSING = /어느|어떤|어떻게|뭘로|무엇으로|중에|중 |고르|골라|선택|번으로|번이|할까|갈까|할래|갈래|which|prefer|choose|pick|option|\bor\b/i;

/** 묻는 줄인가. 물음표가 없어도 "할까"·"정해 줘"처럼 끝나는 한국어 물음을 받는다. */
export function asks(line: string): boolean {
  const t = plain(line).replace(/[\s.:)*_~]+$/, "");
  if (!t) return false;
  if (/[?？]$/.test(t)) return true;
  return /(까|래|할지|을지|를지|인지|나요|니|골라\s*줘|정해\s*줘|알려\s*줘|말해\s*줘)$/.test(t);
}

function plain(s: string): string {
  return s.replace(/\*\*|__|`/g, "").trim();
}

function option(key: string, body: string): ReplyChoice {
  const text = plain(body);
  // "이름 — 설명", "이름: 설명" 이면 단추에는 이름을 크게, 설명을 작게. 보낼 말은 줄 전체다 —
  // 이름만 보내면 비슷한 이름의 선택지끼리 헷갈린다.
  const m = text.match(/^(.{1,40}?)\s*(?:\s[—–-]\s|:\s|：\s?)\s*(.+)$/);
  const label = m ? m[1].trim() : text;
  const desc = m ? m[2].trim() : undefined;
  return { key, label, desc, send: key ? `${key}. ${text}` : text };
}

export function replyChoices(text: string): ReplyChoices | null {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+$/, ""));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return null;

  // 목록 뒤에는 묻는 줄이 둘까지 올 수 있다("어느 쪽으로 갈까?").
  let end = lines.length;
  const tail: string[] = [];
  while (end > 0 && tail.length < 3) {
    const l = lines[end - 1];
    if (NUMBERED.test(l) || BULLET.test(l)) break;
    // 마지막 선택지 밑의 들여쓴 풀이 줄은 묻는 줄로 세지 않는다.
    if (l.trim() && !/^\s{2,}\S/.test(l)) tail.unshift(l);
    end--;
  }
  if (tail.length > 2 || (tail.length && !tail.some(asks))) return null;

  // 목록을 위로 훑는다. 같은 종류의 머리표만 잇고, 선택지 밑의 들여쓴 풀이 줄은 건너뛴다.
  const picked: { key: string; body: string }[] = [];
  let kind: "num" | "alpha" | "circle" | "bullet" | null = null;
  let i = end - 1;
  for (; i >= 0; i--) {
    const l = lines[i];
    if (!l.trim()) {
      if (picked.length) break;
      continue;
    }
    const n = l.match(NUMBERED);
    const b = n ? null : l.match(BULLET);
    const k = n ? (n[1] ? "num" : n[2] ? "alpha" : "circle") : b ? "bullet" : null;
    if (!k) {
      if (/^\s{2,}\S/.test(l)) continue;
      break;
    }
    if (kind && k !== kind) break;
    kind = k;
    const key = n ? (n[1] ?? n[2] ?? String(CIRCLED.indexOf(n[3]) + 1)) : "";
    picked.unshift({ key, body: n ? n[4] : b![1] });
  }
  if (picked.length < 2 || picked.length > 6) return null;

  // 목록 바로 앞의 말 — 빈 줄은 건너뛰고 한 줄만 본다.
  let j = i;
  while (j >= 0 && !lines[j].trim()) j--;
  const lead = j >= 0 ? lines[j] : "";
  const leadAsks = asks(lead) || (/[:：]\s*$/.test(plain(lead)) && asks(plain(lead).replace(/[:：]\s*$/, "")));
  // 앞 줄이 묻지 않으면 뒤의 물음이 고르라는 말이어야 한다. "고친 것: 1. 2. … 더 할 거 있어?" 는 보고 뒤의 인사다.
  if (!leadAsks && !tail.some((l) => asks(l) && CHOOSING.test(plain(l)))) return null;
  // 글머리표 목록은 작업 보고에도 흔하다. 바로 앞 줄이 물을 때만 선택지로 본다.
  if (kind === "bullet" && !leadAsks) return null;
  // 번호는 1(또는 a)부터 차례여야 한다. 중간부터 잘린 목록은 다른 무언가다.
  if (kind === "num" && picked.some((p, idx) => Number(p.key) !== idx + 1)) return null;
  if (kind === "alpha" && picked.some((p, idx) => p.key.toLowerCase().charCodeAt(0) !== 97 + idx)) return null;

  const options = picked.map((p) => option(p.key, p.body));
  if (options.some((o) => !o.label || o.send.length > 400)) return null;
  const question = plain([...tail].reverse().find(asks) ?? lead);
  return { question, options };
}
