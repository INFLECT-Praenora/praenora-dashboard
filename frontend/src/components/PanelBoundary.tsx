import type { IDockviewPanelProps } from "dockview-react";
import { Component, type FunctionComponent, type ReactNode } from "react";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Panel = FunctionComponent<IDockviewPanelProps<any>>;

/** Keeps a panel's failure to that panel: the last layout is opened again at every start. */
class PanelBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    return (
      <div className="panel">
        <div className="report bad">This panel failed: {error}</div>
        <button onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    );
  }
}

export function withBoundary(Panel: Panel): Panel {
  return (props) => (
    <PanelBoundary>
      <Panel {...props} />
    </PanelBoundary>
  );
}
