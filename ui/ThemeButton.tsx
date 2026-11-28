import { useEffect, useState } from "react";
import { currentMode, EVENT, MODES, NEXT, setMode, type ThemeMode } from "./theme-mode";

// Lucide sun-moon · sun · moon · monitor. chiiOS 홈의 낮밤 단추와 같은 그림이다(시스템만 치이스페에 더 있다).
const ICONS: Record<ThemeMode, React.ReactNode> = {
  auto: (
    <>
      <path d="M12 8a2.83 2.83 0 0 0 4 4 4 4 0 1 1-4-4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.9 4.9 1.4 1.4" />
      <path d="m17.7 17.7 1.4 1.4" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.3 17.7-1.4 1.4" />
      <path d="m19.1 4.9-1.4 1.4" />
    </>
  ),
  day: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </>
  ),
  night: <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />,
  system: (
    <>
      <rect width="20" height="14" x="2" y="3" rx="2" />
      <path d="M8 21h8" />
      <path d="M12 17v4" />
    </>
  ),
};

/** 옆칸 맨 아래의 낮밤 단추. 누를 때마다 자동 → 낮 → 밤 → 시스템으로 돈다. */
export function ThemeButton() {
  const [mode, set] = useState<ThemeMode>(currentMode);
  useEffect(() => {
    const sync = () => set(currentMode());
    document.addEventListener(EVENT, sync);
    return () => document.removeEventListener(EVENT, sync);
  }, []);
  const m = MODES[mode];
  return (
    <button
      className="side-remote side-theme"
      onClick={() => setMode(NEXT[mode])}
      title={m.tip}
      aria-label={`화면 색 ${m.label}`}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {ICONS[mode]}
      </svg>
    </button>
  );
}
