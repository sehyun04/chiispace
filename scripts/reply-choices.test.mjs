import assert from "node:assert/strict";
import test from "node:test";
import { asks, replyChoices } from "../ui/reply-choices.ts";

test("번호 목록 뒤에 묻는 줄이 있으면 선택지로 꺼낸다", () => {
  const r = replyChoices("두 길이 있다.\n\n1. **바로 고치기** — 지금 커밋에 넣는다\n2. 따로 두기: 다음 작업으로 미룬다\n\n어느 쪽으로 할까?");
  assert.equal(r.question, "어느 쪽으로 할까?");
  assert.deepEqual(r.options.map((o) => [o.key, o.label, o.desc]), [
    ["1", "바로 고치기", "지금 커밋에 넣는다"],
    ["2", "따로 두기", "다음 작업으로 미룬다"],
  ]);
  assert.equal(r.options[0].send, "1. 바로 고치기 — 지금 커밋에 넣는다", "보낼 말은 머리표까지 붙은 줄 전체");
});

test("묻는 줄이 목록 앞에 있어도 받는다 — 물음표 없는 한국어 물음도", () => {
  const r = replyChoices("어떤 방식으로 갈지 골라 줘:\n\nA) 서버에서 거르기\nB) 화면에서 거르기");
  assert.deepEqual(r.options.map((o) => o.send), ["A. 서버에서 거르기", "B. 화면에서 거르기"]);
  assert.ok(asks("이대로 배포할까"));
  assert.ok(asks("Which one do you prefer?"));
  assert.ok(!asks("세 가지를 고쳤다."));
});

test("글머리표는 바로 앞 줄이 물을 때만", () => {
  assert.ok(replyChoices("어느 걸 먼저 할까?\n- 테스트\n- 문서"));
  assert.equal(replyChoices("이렇게 고쳤다:\n- 테스트 추가\n- 문서 갱신\n\n더 할 거 있어?"), null, "작업 보고 목록 뒤의 막연한 물음");
});

test("묻지 않는 목록·말 가운데 목록·어긋난 번호에는 붙이지 않는다", () => {
  assert.equal(replyChoices("고친 것:\n1. 파서\n2. 화면\n3. 테스트"), null);
  assert.equal(replyChoices("고친 것:\n1. 파서\n2. 화면\n\n더 할 거 있어?"), null, "보고 뒤의 인사는 고르라는 말이 아니다");
  assert.equal(replyChoices("어느 쪽?\n1. 가\n2. 나\n\n그 다음에 이야기를 길게 이어 간다. 결론은 이렇다."), null);
  assert.equal(replyChoices("어느 쪽?\n2. 가\n3. 나"), null);
  assert.equal(replyChoices("어느 쪽?\n1. 하나만"), null);
  assert.equal(replyChoices(""), null);
});

test("선택지 밑 들여쓴 풀이 줄은 건너뛰고, 동그라미 번호도 받는다", () => {
  const r = replyChoices("고를 게 있어.\n\n1. 빠른 길\n   위험이 좀 있다\n2. 느린 길\n   안전하다\n\n어떻게 할래?");
  assert.deepEqual(r.options.map((o) => o.label), ["빠른 길", "느린 길"]);
  const c = replyChoices("어느 판으로?\n① 낮 판\n② 밤 판");
  assert.deepEqual(c.options.map((o) => o.send), ["1. 낮 판", "2. 밤 판"]);
});
