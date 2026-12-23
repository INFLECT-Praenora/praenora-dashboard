import { useEffect } from "react";
import { positions } from "../state/cursor";
import { useFocus, useStore } from "../state/store";

const SPEEDS = [1, 2, 4, 10, 25, 100];

/** Replay controls: pause, step, scrub, play at a speed (positions per second), follow live. */
export function PlaybackBar() {
  const summary = useStore((s) => s.summary);
  const live = useStore((s) => s.live);
  const reconnecting = useStore((s) => s.reconnecting);
  const cursor = useStore((s) => s.cursor);
  const { setPos, stepBy, play, pause, followLive, setSpeed } = useStore();
  const focus = useFocus();
  const count = summary ? positions(summary).length : 0;

  useEffect(() => {
    if (cursor.mode !== "playing") return;
    const timer = setInterval(() => {
      const { cursor: c, summary: s, live: isLive } = useStore.getState();
      const last = s ? positions(s).length - 1 : 0;
      if (c.pos >= last) {
        if (isLive) useStore.getState().followLive();
        else useStore.getState().pause();
        return;
      }
      useStore.setState({ cursor: { ...c, pos: c.pos + 1 } });
    }, 1000 / cursor.speed);
    return () => clearInterval(timer);
  }, [cursor.mode, cursor.speed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (e.key === " ") {
        if (target.closest("button, summary, a")) return; // Space presses it
        e.preventDefault();
        if (useStore.getState().cursor.mode === "playing") pause();
        else play();
      } else if (e.key === "ArrowRight") stepBy(e.shiftKey ? 10 : 1);
      else if (e.key === "ArrowLeft") stepBy(e.shiftKey ? -10 : -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [play, pause, stepBy]);

  const notice = reconnecting && (
    <span className="reconnecting" title="the connection to the server dropped; its data is not updated meanwhile">
      reconnecting…
    </span>
  );
  if (!summary) return <div className="playback muted">{notice || "no run selected"}</div>;
  const playing = cursor.mode === "playing";
  return (
    <div className="playback">
      <button title="first" onClick={() => setPos(0)} disabled={!count}>⏮</button>
      <button title="step back (←)" onClick={() => stepBy(-1)} disabled={!count}>◀</button>
      <button title="play / pause (space)" className="primary" onClick={playing ? pause : play} disabled={!count}>
        {playing ? "⏸" : "▶"}
      </button>
      <button title="step forward (→)" onClick={() => stepBy(1)} disabled={!count}>▶|</button>
      <button title="last" onClick={() => setPos(count - 1)} disabled={!count}>⏭</button>
      <input
        type="range"
        min={0}
        max={Math.max(0, count - 1)}
        value={Math.min(cursor.pos, Math.max(0, count - 1))}
        onChange={(e) => setPos(Number(e.target.value))}
        disabled={!count}
      />
      <select value={cursor.speed} onChange={(e) => setSpeed(Number(e.target.value))} title="steps per second">
        {SPEEDS.map((s) => <option key={s} value={s}>{s}/s</option>)}
      </select>
      {live && (
        <button className={cursor.mode === "live" ? "live on" : "live"} onClick={followLive} title="follow the run as it executes">
          ● live
        </button>
      )}
      <span className="position">
        {cursor.mode === "live" && live ? "live" : cursor.mode} · tick {focus.tick ?? "–"} · {focus.step ?? "–"}
        <span className="muted"> ({count ? Math.min(cursor.pos, count - 1) + 1 : 0}/{count})</span>
      </span>
      {notice}
    </div>
  );
}
