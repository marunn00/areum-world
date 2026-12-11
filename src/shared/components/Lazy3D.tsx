import React, { Suspense } from "react";

/** 3D 엔진(three.js)은 3D 장면이 처음 화면에 나올 때만 내려받는다. */
export function lazy3D<P extends object>(loader: () => Promise<React.ComponentType<P>>, minHeight = 280): React.FC<P> {
  const Lazy = React.lazy(() => loader().then((C) => ({ default: C })));
  const Wrapped: React.FC<P> = (props) => (
    <Suspense
      fallback={
        <div className="stage-loading" role="status" style={{ minHeight }}>
          3D 장면을 준비하고 있어요…
        </div>
      }
    >
      {React.createElement(Lazy as React.ComponentType<P>, props)}
    </Suspense>
  );
  return Wrapped;
}
