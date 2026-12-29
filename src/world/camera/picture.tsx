// Takes a picture of the drawing. The canvas only holds its image until the browser has shown it,
// so the copy is made inside the frame, right after everything is drawn.

import { useFrame } from "@react-three/fiber";

const watching = new Set<(c: HTMLCanvasElement) => void>();

/** Hands over the canvas after every frame, until the returned function is called. */
export function eachFrame(f: (c: HTMLCanvasElement) => void) {
  watching.add(f);
  return () => void watching.delete(f);
}

let waiting: Array<(c: HTMLCanvasElement) => void> = [];

/** The next frame, copied to a canvas of its own. */
export const nextFrame = () => new Promise<HTMLCanvasElement>((r) => waiting.push(r));

/** Inside the canvas, after the effects (which draw at priority 1). */
export function PictureTaker() {
  useFrame(({ gl }) => {
    const from = gl.domElement;
    for (const f of watching) f(from);
    if (!waiting.length) return;
    const copy = document.createElement("canvas");
    copy.width = from.width;
    copy.height = from.height;
    copy.getContext("2d")!.drawImage(from, 0, 0);
    const all = waiting;
    waiting = [];
    for (const r of all) r(copy);
  }, 2);
  return null;
}
