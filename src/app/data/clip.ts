// A clip of the day to share: the timelapse, recorded as it plays. Only the drawing, the app's
// name and the time of day are in it, never labels or names of processes.

import { invoke, isTauri } from "@tauri-apps/api/core";
import { eachFrame } from "../../world/camera/picture";
import { clockLabel } from "../../ui/timelinePlan";
import type { CityStore } from "./cityStore";
import type { Rewind } from "./rewind";

const TYPES = ["video/mp4;codecs=avc1.640028", "video/mp4;codecs=avc1", "video/mp4"];
const MAX_WIDTH = 1920;
const FPS = 30;
const BITS_PER_S = 8_000_000;
/** How long the last moment stays. */
const HOLD_MS = 1200;

const even = (n: number) => Math.round(n / 2) * 2;

/** Plays the day from its start and records it. null when it was stopped on the way. */
export async function recordDay(store: CityStore, rewind: Rewind): Promise<Blob | null> {
  const mimeType = window.MediaRecorder && TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  if (!mimeType) throw new Error("this Mac's web view can't record video");
  await rewind.refresh();
  if (rewind.range.saved.length === 0) throw new Error("there's nothing saved to play yet");

  const canvas = document.createElement("canvas");
  const x = canvas.getContext("2d")!;
  const root = getComputedStyle(document.documentElement);
  const draw = (from: HTMLCanvasElement) => {
    if (!canvas.height) return;
    x.drawImage(from, 0, 0, canvas.width, canvas.height);
    const s = canvas.width / from.clientWidth;
    x.fillStyle = root.getPropertyValue("--ink").trim();
    const type = root.getPropertyValue("--type").trim();
    x.font = `700 ${28 * s}px ${type}`;
    x.fillText("underground", 24 * s, 42 * s);
    if (store.pastAt == null) return;
    x.font = `600 ${20 * s}px ${type}`;
    x.fillText(clockLabel(store.pastAt, Date.now()), 24 * s, 70 * s);
  };
  const view = document.querySelector<HTMLCanvasElement>("main canvas")!;
  const shrink = Math.min(1, MAX_WIDTH / view.width);
  canvas.width = even(view.width * shrink);
  canvas.height = even(view.height * shrink);

  // A window nobody can see isn't drawn, so there'd be nothing to record.
  let hidden = false;
  const onHide = () => {
    if (!document.hidden) return;
    hidden = true;
    rewind.pause();
  };
  document.addEventListener("visibilitychange", onHide);
  const stream = canvas.captureStream(FPS);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: BITS_PER_S });
  const parts: Blob[] = [];
  recorder.ondataavailable = (e) => parts.push(e.data);
  const stopped = new Promise<void>((r) => (recorder.onstop = () => r()));
  const off = eachFrame(draw);
  let whole = false;
  try {
    const playing = rewind.play(true);
    recorder.start(1000);
    whole = await playing;
    if (whole) await new Promise((r) => setTimeout(r, HOLD_MS));
  } finally {
    if (recorder.state !== "inactive") {
      recorder.stop();
      await stopped;
    }
    off();
    for (const t of stream.getTracks()) t.stop();
    document.removeEventListener("visibilitychange", onHide);
  }
  if (hidden) throw new Error("the window was hidden while recording");
  return whole ? new Blob(parts, { type: "video/mp4" }) : null;
}

const base64 = (b: Blob) =>
  new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",", 2)[1]);
    r.onerror = () => no(r.error);
    r.readAsDataURL(b);
  });

/** Records the day, saves it, comes back to now, and says where it went. */
export async function saveClip(store: CityStore, rewind: Rewind): Promise<string | null> {
  if (!isTauri()) throw new Error("clips are saved by the app, not the browser");
  const clip = await recordDay(store, rewind);
  if (!clip) return null;
  rewind.now();
  const { path } = await invoke<{ path: string }>("save_clip", { mp4_base64: await base64(clip), labels: false });
  return path;
}
