import type { DockviewPanelApi } from "dockview-react";
import { useEffect, useRef, useState } from "react";

/** Whether a panel can be seen: dockview keeps panels behind another tab mounted. */
export function useVisible(api: DockviewPanelApi): boolean {
  const [visible, setVisible] = useState(api.isVisible);
  useEffect(() => {
    setVisible(api.isVisible);
    const heard = api.onDidVisibilityChange((event) => setVisible(event.isVisible));
    return () => heard.dispose();
  }, [api]);
  return visible;
}

/** `value`, as it was when `on` last held. */
export function useHeld<T>(value: T, on: boolean): T {
  const held = useRef(value);
  if (on) held.current = value;
  return held.current;
}
