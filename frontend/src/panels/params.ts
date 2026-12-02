import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useState } from "react";

/** A panel's settings, kept in its dockview parameters so saved layouts carry them. */
export function usePanelParams<P extends object>(props: IDockviewPanelProps<P>, defaults: P) {
  const [params, setParams] = useState<P>({ ...defaults, ...(props.params ?? {}) });
  const update = useCallback(
    (patch: Partial<P>) => {
      setParams((prev) => {
        const next = { ...prev, ...patch };
        props.api.updateParameters(next);
        return next;
      });
    },
    [props.api],
  );
  return [params, update] as const;
}
