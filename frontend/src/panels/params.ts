import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useRef, useState } from "react";

/** A panel's settings, kept in its dockview parameters so saved layouts carry them. A patch may be
 * computed from the latest settings. */
export function usePanelParams<P extends object>(props: IDockviewPanelProps<P>, defaults: P) {
  const [params, setParams] = useState<P>(() => ({ ...defaults, ...(props.params ?? {}) }));
  // The latest settings, so that dockview is told outside a state updater (which React may run
  // while rendering, and twice in StrictMode).
  const latest = useRef(params);
  const update = useCallback(
    (patch: Partial<P> | ((prev: P) => Partial<P>)) => {
      const next = { ...latest.current, ...(typeof patch === "function" ? patch(latest.current) : patch) };
      latest.current = next;
      setParams(next);
      props.api.updateParameters(next);
    },
    [props.api],
  );
  return [params, update] as const;
}
