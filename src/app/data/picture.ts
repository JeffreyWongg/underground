// A picture of the city to share: the drawing and the app's name. Labels only when asked for, and
// never the name of a process: only neighbourhoods, parts and companies have labels here.

import { invoke, isTauri } from "@tauri-apps/api/core";
import { nextFrame } from "../../world/camera/picture";

const css = (el: Element, name: string) => getComputedStyle(el).getPropertyValue(name).trim();

/** Draws the labels where the page has them, with their pointers. */
function drawLabels(x: CanvasRenderingContext2D, page: HTMLElement) {
  const root = document.documentElement;
  const ink = css(root, "--ink");
  const paper = css(root, "--paper");
  const type = css(root, "--type");
  const box = page.getBoundingClientRect();
  const seen = (el: Element) => getComputedStyle(el).visibility !== "hidden" && getComputedStyle(el).display !== "none";
  x.strokeStyle = x.fillStyle = ink;
  x.lineWidth = 1.2;
  for (const p of page.querySelectorAll("svg path")) if (seen(p)) x.stroke(new Path2D(p.getAttribute("d") ?? ""));
  for (const c of page.querySelectorAll("svg circle")) {
    if (!seen(c)) continue;
    x.beginPath();
    x.arc(Number(c.getAttribute("cx")), Number(c.getAttribute("cy")), 2.6, 0, Math.PI * 2);
    x.fill();
  }
  x.textBaseline = "middle";
  x.lineJoin = "round";
  for (const el of page.querySelectorAll<HTMLElement>(".label-note b, .label-note span, .label-cloud")) {
    if (!seen(el)) continue;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    x.font = `${s.fontWeight} ${s.fontSize} ${type}`;
    // Lined up as on the page: towards the pointer on the left, in the middle over the drawing.
    const side = el.closest<HTMLElement>(".label-note")?.dataset.side;
    x.textAlign = side === "left" ? "right" : side === "over" ? "center" : "left";
    const left = (side === "left" ? r.right : side === "over" ? (r.left + r.right) / 2 : r.left) - box.left;
    const middle = r.top - box.top + r.height / 2;
    x.strokeStyle = paper;
    x.lineWidth = 4;
    x.strokeText(el.textContent ?? "", left, middle);
    x.fillStyle = s.color;
    x.fillText(el.textContent ?? "", left, middle);
  }
}

export async function drawPicture(labels: boolean): Promise<HTMLCanvasElement> {
  const canvas = await nextFrame();
  const page = document.querySelector<HTMLElement>(".labels");
  const x = canvas.getContext("2d")!;
  const scale = canvas.width / (document.querySelector("main canvas")?.clientWidth || canvas.width);
  x.scale(scale, scale);
  if (labels && page) drawLabels(x, page);
  x.textAlign = "left";
  x.textBaseline = "alphabetic";
  x.fillStyle = css(document.documentElement, "--ink");
  x.font = `700 28px ${css(document.documentElement, "--type")}`;
  x.fillText("underground", 24, 42);
  return canvas;
}

/** Saves a picture and says where it went. In a plain browser there's nowhere to save it. */
export async function savePicture(labels: boolean): Promise<string> {
  const url = (await drawPicture(labels)).toDataURL("image/png");
  if (!isTauri()) throw new Error("pictures are saved by the app, not the browser");
  const { path } = await invoke<{ path: string }>("save_screenshot", { png_base64: url.slice(url.indexOf(",") + 1), labels });
  return path;
}
