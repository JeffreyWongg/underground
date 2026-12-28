import { useEffect, useState } from "react";

/** Re-renders the component every `ms` (the store is plain data, not React state). */
export function useEvery(ms: number) {
  const [, setN] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
}
