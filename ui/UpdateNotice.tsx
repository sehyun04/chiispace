import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

type Status = { ready: boolean; tag: string | null };

/** 켜 둔 사이 exe 자리에 새 판이 놓였으면 옆칸 맨 아래에 [다시 켜기]를 띄운다(update.rs). 데스크톱은 끄지 않고 절전만 해서
 *  받아 둔 새 판이 이 단추 없이는 영영 안 쓰였다. 저절로 다시 켜지 않는다 — 돌던 셸·빌드·대화 턴이 끊긴다. */
export function UpdateNotice() {
  const [st, setSt] = useState<Status | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    const look = () =>
      invoke<Status>("update_status")
        .then((s) => alive && setSt(s))
        .catch(() => {});
    look();
    // 업데이터는 30분마다 받아 오고 노트북 배포는 아무 때나라, 1분마다 보면 놓인 뒤 곧 뜬다
    const t = setInterval(look, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  if (!st?.ready) return null;
  const go = async () => {
    try {
      await invoke("update_relaunch");
      // 사람이 창을 닫을 때와 같은 길로 끈다 — 세션 저장·칸 거두기가 그대로 돈다. 다시 켜기는 도우미가 이 앱이 다 내려간 뒤에 한다
      await getCurrentWindow().close();
    } catch (e) {
      setErr(String(e));
    }
  };
  return (
    <button
      className="side-update"
      onClick={go}
      title={err || "끄고 새 판으로 다시 켠다. 칸은 다시 켤 때처럼 되살아나고, 돌던 셸·빌드는 끊긴다"}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
        <path d="M21 3v5h-5" />
      </svg>
      <span>{err ? "다시 켜기 실패 — 끄고 켜 줘" : `새 판${st.tag ? ` ${st.tag}` : ""} 받음 · 다시 켜기`}</span>
    </button>
  );
}
