/** 낮·밤 화면 색. 규칙은 chiiOS 홈(home/static/app.js 의 theme())과 같다 — 자동이면 저녁 7시부터 아침 7시까지 밤이고,
 *  고른 값은 같은 이름(`chii-theme`)으로 저장한다. 두 화면을 나란히 켜 두므로 한쪽만 밤이 되면 눈에 걸린다.
 *
 *  chiiOS 에 없는 "시스템"을 하나 더 둔다. chiiOS 홈은 늘 켜 두는 화면이라 방이 어두워지는 시각을 따르지만,
 *  치이스페는 Windows 다크 모드와 같이 바꾸고 싶을 때가 있어서다. 기본은 chiiOS 와 같은 자동(시각)이다.
 *
 *  React 를 들이지 않는다 — 첫 그림 전에 불러야 밝은 판이 한 번 번쩍이지 않고, 단위 검증도 node 로 바로 돈다. */

export type ThemeMode = "auto" | "day" | "night" | "system";
export type Shade = "day" | "night";

export const KEY = "chii-theme";
/** 다른 부품(터미널 팔레트·단추)이 낮밤이 바뀐 것을 알도록 문서에 쏘는 이벤트 */
export const EVENT = "chii-theme";

export const MODES: Record<ThemeMode, { label: string; tip: string }> = {
  auto: { label: "자동", tip: "자동: 저녁 7시부터 아침 7시까지 밤. 누르면 낮으로" },
  day: { label: "낮", tip: "늘 낮. 누르면 밤으로" },
  night: { label: "밤", tip: "늘 밤. 누르면 시스템 따르기로" },
  system: { label: "시스템", tip: "Windows 의 밝게·어둡게를 따른다. 누르면 자동으로" },
};
export const NEXT: Record<ThemeMode, ThemeMode> = { auto: "day", day: "night", night: "system", system: "auto" };

export function readMode(raw: string | null | undefined): ThemeMode {
  return raw && Object.prototype.hasOwnProperty.call(MODES, raw) ? (raw as ThemeMode) : "auto";
}

export function shadeOf(mode: ThemeMode, hour: number, systemDark: boolean): Shade {
  if (mode === "day") return "day";
  if (mode === "night") return "night";
  if (mode === "system") return systemDark ? "night" : "day";
  return hour >= 19 || hour < 7 ? "night" : "day";
}

/** 바탕색. 폰 홈 화면 앱의 상태줄 색(theme-color)을 같이 맞춘다. chiiOS 와 같은 값이다. */
export const BAR: Record<Shade, string> = { day: "#fbf5ea", night: "#1b1612" };

function stored(): ThemeMode {
  try {
    return readMode(localStorage.getItem(KEY));
  } catch {
    return "auto";
  }
}

const darkQuery = () => (typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null);

export function currentMode(): ThemeMode {
  return stored();
}

export function currentShade(): Shade {
  return document.documentElement.dataset.theme === "night" ? "night" : "day";
}

/** 저장된 값으로 지금 낮밤을 정해 문서에 건다. 바뀌었을 때만 이벤트를 쏜다. */
export function applyTheme(): Shade {
  const shade = shadeOf(stored(), new Date().getHours(), !!darkQuery()?.matches);
  const root = document.documentElement;
  if (root.dataset.theme !== shade) {
    root.dataset.theme = shade;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BAR[shade]);
    document.dispatchEvent(new CustomEvent(EVENT, { detail: shade }));
  }
  return shade;
}

export function setMode(mode: ThemeMode) {
  try {
    localStorage.setItem(KEY, mode);
  } catch {}
  applyTheme();
  // 모드만 바뀌고 낮밤은 그대로일 때도 단추 글자는 바뀌어야 한다
  document.dispatchEvent(new CustomEvent(EVENT, { detail: currentShade() }));
}

let started = false;
/** 앱이 그리기 전에 한 번 부른다. 자동은 시각이 넘어가는 것을, 시스템은 Windows 설정이 바뀌는 것을 따라간다. */
export function startTheme() {
  applyTheme();
  if (started) return;
  started = true;
  // 1분마다 보면 7시 정각에서 늦어도 1분 안에 넘어간다
  setInterval(applyTheme, 60_000);
  darkQuery()?.addEventListener("change", applyTheme);
  // 다른 창(폰 화면 탭 등)에서 고른 값도 따라간다
  addEventListener("storage", (e) => {
    if (e.key === KEY) applyTheme();
  });
}
