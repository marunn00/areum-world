import React from "react";
import { MotionConfig } from "framer-motion";
import { AppDataProvider } from "./core/useAppData";
import { AppShell } from "./app/AppShell";
import { ErrorBoundary } from "./shared/components/ErrorBoundary";

export const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <AppDataProvider>
          <AppShell />
        </AppDataProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
};

export default App;


