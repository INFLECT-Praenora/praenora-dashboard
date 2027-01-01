import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useState } from "react";

export type DockApis = Pick<IDockviewPanelProps, "api" | "containerApi">;

export interface Enlarge {
  /** Whether the panel's group has the whole window: with all its panels, whichever took it. */
  on: boolean;
  /** Only panels in the grid can have it. */
  inGrid: boolean;
  set: (on: boolean) => void;
}

/** The whole window for a panel. */
export function useEnlarge({ api, containerApi }: DockApis): Enlarge {
  const [on, setOn] = useState(() => api.isMaximized());
  const [inGrid, setInGrid] = useState(() => api.location.type === "grid");
  const set = useCallback((next: boolean) => {
    if (next) api.maximize();
    else if (api.isMaximized()) api.exitMaximized();
    setOn(next);
  }, [api]);
  useEffect(() => {
    const heard = [
      containerApi.onDidMaximizedGroupChange(() => setOn(api.isMaximized())),
      api.onDidLocationChange(({ location }) => setInGrid(location.type === "grid")),
    ];
    return () => heard.forEach((h) => h.dispose());
  }, [api, containerApi]);
  return { on, inGrid, set };
}
