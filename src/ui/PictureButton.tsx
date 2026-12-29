// "Picture": saves the city as it looks now, without labels, says where it went, and offers one
// with labels.

import { useEffect, useState } from "react";
import { savePicture } from "../app/data/picture";

const SHOW_MS = 9000;

export function PictureButton({ labelsShown }: { labelsShown: boolean }) {
  const [said, setSaid] = useState<{ text: string; more: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!said) return;
    const id = window.setTimeout(() => setSaid(null), SHOW_MS);
    return () => clearTimeout(id);
  }, [said]);
  const take = async (labels: boolean) => {
    setBusy(true);
    try {
      const path = await savePicture(labels);
      setSaid({ text: `Saved in Pictures, Underground: ${path.split("/").pop()}`, more: !labels });
    } catch (e) {
      setSaid({ text: `Couldn't save the picture: ${e instanceof Error ? e.message : e}`, more: false });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button disabled={busy} onClick={() => take(false)}>
        Picture
      </button>
      {said && (
        <div className="picture-said" role="status">
          {said.text}
          {said.more && labelsShown && <button onClick={() => take(true)}>Save one with labels</button>}
        </div>
      )}
    </>
  );
}
