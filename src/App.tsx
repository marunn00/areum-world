import React from "react";
import { MotionConfig } from "framer-motion";
import { AppDataProvider } from "./core/useAppData";
import { AppShell } from "./app/AppShell";

export const App: React.FC = () => {
  return (
    <MotionConfig reducedMotion="user">
      <AppDataProvider>
        <AppShell />
      </AppDataProvider>
    </MotionConfig>
  );
};

export default App;


