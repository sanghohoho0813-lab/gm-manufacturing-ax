'use client';

import { Component, type ReactNode } from 'react';

/**
 * Screen-level error boundary: a rendering error in one screen shows a recoverable message
 * instead of blanking the whole app. Input drafts are kept in local storage.
 */
export class ScreenBoundary extends Component<{ children: ReactNode; resetKey?: string; recipeHidden?: boolean }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    // (6회차 회귀 발견) LIVE: a role that is not given recipes (영업·구매) cannot run recipe-based calculations in the
    // browser. Say so plainly — never a "something broke" message, never numbers computed without the recipe.
    // (re-review) only where the recipe really is withheld (LIVE + a role without it) — anywhere else the same error
    // is a real bug and keeps the plain error message
    if (this.props.recipeHidden && (this.state.error as { code?: string }).code === 'FORMULATION_EMPTY') {
      return (
        <div role="alert" className="rounded-2xl border border-line bg-surface p-6" data-testid="recipe-hidden-notice">
          <div className="text-[1rem] font-bold text-ink">이 역할에는 배합 정보가 공개되지 않아 이 화면을 계산하지 않습니다</div>
          <p className="mt-1 text-[0.86rem] text-ink-2">생산 일정·출하 위험·재발주·생산 가능 수량·원가는 배합(원료 비율)이 있어야 계산됩니다. 배합은 대표·관리자·연구원·생산·품질만 볼 수 있어, 영업·구매 역할의 운영 모드 화면에서는 숫자를 만들지 않고 이 안내를 보여 줍니다(0이나 추정값으로 채우지 않음).</p>
          <p className="mt-2 text-[0.8rem] text-muted">요청·견적(견적 원가 분석은 서버가 계산) 화면은 그대로 사용할 수 있습니다. 이 화면의 계산이 필요하면 대표·관리자에게 확인해 주세요.</p>
        </div>
      );
    }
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
