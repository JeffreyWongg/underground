// Takes a picture of the drawing. The canvas only holds its image until the browser has shown it,
// so the copy is made inside the frame, right after everything is drawn.

import { useFrame } from "@react-three/fiber";

let waiting: Array<(c: HTMLCanvasElement) => void> = [];

/** The next frame, copied to a canvas of its own. */
export const nextFrame = () => new Promise<HTMLCanvasElement>((r) => waiting.push(r));

/** Inside the canvas, after the effects (which draw at priority 1). */
export function PictureTaker() {
  useFrame(({ gl }) => {
    if (!waiting.length) return;
    const from = gl.domElement;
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
