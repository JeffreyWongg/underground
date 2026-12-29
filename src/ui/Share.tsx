// "Picture" saves the city as it looks now, "Clip" records the day playing back. Both leave labels
// out; a picture can be saved again with them. Says where the file went and shows it in the Finder.

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { saveClip } from "../app/data/clip";
import type { CityStore } from "../app/data/cityStore";
import { savePicture } from "../app/data/picture";
import type { Rewind } from "../app/data/rewind";

const SHOW_MS = 12_000;

interface Said {
  text: string;
  path?: string;
  /** Offer the same picture with labels. */
  more?: boolean;
}

export function Share({ store, rewind, labelsShown }: { store: CityStore; rewind: Rewind; labelsShown: boolean }) {
  const [said, setSaid] = useState<Said | null>(null);
  const [busy, setBusy] = useState<"picture" | "clip" | null>(null);
  useEffect(() => {
    if (!said) return;
    const id = window.setTimeout(() => setSaid(null), SHOW_MS);
    return () => clearTimeout(id);
  }, [said]);

  const run = async (what: "picture" | "clip", save: () => Promise<string | null>, more: boolean) => {
    setSaid(null);
    setBusy(what);
    try {
      const path = await save();
      setSaid(path ? { text: `Saved in Pictures, Underground: ${path.split("/").pop()}`, path, more } : { text: "Stopped, so no clip was saved." });
    } catch (e) {
      setSaid({ text: `Couldn't save the ${what}: ${e instanceof Error ? e.message : e}.` });
    } finally {
      setBusy(null);
    }
  };
  const picture = (labels: boolean) => run("picture", () => savePicture(labels), !labels);

  return (
    <>
      <button disabled={busy != null} onClick={() => picture(false)}>
        Picture
      </button>
      <button disabled={busy != null} onClick={() => run("clip", () => saveClip(store, rewind), false)}>
        Clip
      </button>
      {busy === "clip" && (
        <div className="picture-said" role="status">
          Recording your day, up to 20 seconds. Keep this window in view.
          <button onClick={() => rewind.pause()}>Stop</button>
        </div>
      )}
      {said && (
        <div className="picture-said" role="status">
          {said.text}
          {said.path && <button onClick={() => invoke("show_in_finder", { path: said.path }).catch((e) => setSaid({ text: `Couldn't open the Finder: ${e}.` }))}>Show in Finder</button>}
          {said.more && labelsShown && <button onClick={() => picture(true)}>Save one with labels</button>}
        </div>
      )}
    </>
  );
}
