import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { KEY, MODES, NEXT, readMode, shadeOf } from "../ui/theme-mode.ts";

test("자동은 chiiOS 홈과 같이 저녁 7시부터 아침 7시까지 밤", () => {
  assert.equal(shadeOf("auto", 6, false), "night");
  assert.equal(shadeOf("auto", 7, true), "day");
  assert.equal(shadeOf("auto", 18, true), "day");
  assert.equal(shadeOf("auto", 19, false), "night");
  assert.equal(shadeOf("auto", 0, false), "night");
});

test("시스템은 Windows 밝게·어둡게만 따르고 시각은 안 본다", () => {
  assert.equal(shadeOf("system", 12, true), "night");
  assert.equal(shadeOf("system", 23, false), "day");
});

test("낮·밤 고정은 시각과 시스템을 다 무시한다", () => {
  assert.equal(shadeOf("day", 23, true), "day");
  assert.equal(shadeOf("night", 12, false), "night");
});

test("저장 이름은 chiiOS 와 같고 모르는 값은 자동", () => {
  assert.equal(KEY, "chii-theme");
  assert.equal(readMode(null), "auto");
  assert.equal(readMode("dark"), "auto");
  assert.equal(readMode("toString"), "auto");
  assert.equal(readMode("system"), "system");
});

test("단추는 네 모드를 한 바퀴 돈다", () => {
  let m = "auto";
  const seen = [];
  for (let i = 0; i < 4; i++) {
    seen.push(m);
    m = NEXT[m];
  }
  assert.equal(m, "auto");
  assert.deepEqual(new Set(seen), new Set(Object.keys(MODES)));
});

test("밤 판이 낮 판의 색 변수를 빠짐없이 덮는다", () => {
  const css = fs.readFileSync(new URL("../ui/theme.css", import.meta.url), "utf8");
  const block = (sel) => {
    const at = css.indexOf(sel);
    assert.ok(at >= 0, sel);
    return css.slice(at, css.indexOf("}", at));
  };
  const names = (b) => new Set([...b.matchAll(/^\s*(--[\w-]+):\s*(#|rgba|var\(--(?:link|bad)\))/gm)].map((m) => m[1]));
  const day = names(block(":root {"));
  const night = names(block(':root[data-theme="night"]'));
  // 캐릭터 포인트색·흰 글자를 얹는 바탕·파스텔 위 글자는 일부러 낮 그대로 둔다
  const keep = new Set(["--blush", "--sky", "--lilac", "--sun", "--aqua", "--cocoa", "--me", "--on-pastel"]);
  const missing = [...day].filter((n) => !keep.has(n) && !night.has(n));
  assert.deepEqual(missing, []);
});
