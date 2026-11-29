'use client';

import { Component, type ReactNode } from 'react';

/**
 * Screen-level error boundary: a rendering error in one screen shows a recoverable message
 * instead of blanking the whole app. Input drafts are kept in local storage.
 */
export class ScreenBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="rounded-2xl border border-danger/30 bg-danger/5 p-6">
        <div className="text-[1rem] font-bold text-ink">이 화면을 표시하는 중 문제가 생겼습니다</div>
        <p className="mt-1 text-[0.86rem] text-ink-2">입력 중이던 내용은 임시 보관되어 있습니다. 다시 시도하거나 다른 메뉴로 이동해 주세요.</p>
        <p className="mt-1 text-[0.74rem] text-muted">{this.state.error.message}</p>
        <button className="mt-3 rounded-xl bg-primary px-4 py-2 text-[0.86rem] font-bold text-on-primary" onClick={() => this.setState({ error: null })}>다시 시도</button>
      </div>
    );
  }
}
