import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Keeps one broken component from taking the screen with it.
 *
 * The viewer is the realistic case: a GLB that three.js chokes on, a lost WebGL
 * context. Without this the operator loses the file table, the validation list
 * and the publish button along with the preview — everything they need in
 * order to understand what is wrong with the file.
 */
export class ErrorBoundary extends Component<
  { children: ReactNode; label: string },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[${this.props.label}]`, error, info.componentStack);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="panel panel-failed">
        <strong>{this.props.label} не отобразился</strong>
        <p className="muted small">{error.message}</p>
        <button type="button" className="secondary" onClick={() => this.setState({ error: null })}>
          Попробовать снова
        </button>
      </div>
    );
  }
}
