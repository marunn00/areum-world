import React from "react";

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || "알 수 없는 화면 오류" };
  }

  componentDidCatch(error: Error) {
    console.warn("[ErrorBoundary]", error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="app-shell" style={{ padding: 20 }}>
        <section className="card" role="alert">
          <h1 className="card-h" style={{ fontSize: 18 }}>화면을 여는 중 잠깐 문제가 생겼어요</h1>
          <p className="sub-text">기기 안에 저장된 분리배출 기록과 우리 집 일정은 그대로 안전하게 남아 있어요.</p>
          <p className="tiny">{this.state.message}</p>
          <div className="row" style={{ marginTop: 10 }}>
            <button type="button" className="btn pri sp" onClick={() => window.location.reload()}>
              화면 다시 열기
            </button>
            <button
              type="button"
              className="btn sp"
              onClick={() => this.setState({ hasError: false, message: "" })}
            >
              이전 화면으로 돌아가기
            </button>
          </div>
        </section>
      </div>
    );
  }
}
