import { act, renderHook } from "@testing-library/react";
import { StrictMode, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { describe, expect, it, vi } from "vitest";
import { usePanelParams } from "./params";

type Props = IDockviewPanelProps<{ n: number }>;

describe("usePanelParams", () => {
  it("gives dockview each update once, outside rendering", () => {
    const updateParameters = vi.fn();
    const props = { api: { updateParameters }, params: {} } as unknown as Props;
    const { result } = renderHook(
      () => {
        const [, setOther] = useState(0);
        return { setOther, update: usePanelParams(props, { n: 0 })[1] };
      },
      { wrapper: StrictMode },
    );

    // With another state update in the same batch, React runs state updaters while rendering.
    act(() => {
      result.current.setOther(1);
      result.current.update({ n: 1 });
    });

    expect(updateParameters).toHaveBeenCalledTimes(1);
    expect(updateParameters).toHaveBeenCalledWith({ n: 1 });
  });

  it("applies a patch computed from the latest parameters", () => {
    const updateParameters = vi.fn();
    const props = { api: { updateParameters }, params: {} } as unknown as Props;
    const { result } = renderHook(() => usePanelParams(props, { n: 0 }));

    act(() => {
      result.current[1]((p) => ({ n: p.n + 1 }));
      result.current[1]((p) => ({ n: p.n + 1 }));
    });

    expect(result.current[0].n).toBe(2);
    expect(updateParameters).toHaveBeenLastCalledWith({ n: 2 });
  });
});
