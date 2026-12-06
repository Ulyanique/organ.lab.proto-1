import { Component, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** Last-resort error UI: keeps a renderer crash from blanking the whole app. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error): void {
    console.error(error);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-4 bg-[#050505] px-6 text-center text-[#cfcfcf]">
          <p className="text-[11px] tracking-[0.3em] text-white">ЧТО-ТО ПОШЛО НЕ ТАК</p>
          <p className="max-w-md text-[11px] leading-relaxed text-[#8a8a8a]">
            {this.state.error.message}
          </p>
          <button className="tbtn" onClick={this.handleReload}>
            ПЕРЕЗАГРУЗИТЬ
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
