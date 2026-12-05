import { lazy, Suspense, useSyncExternalStore } from 'react';
import { isDeveloperMode, subscribeDevConsole } from '../lib/devConsole';
import { closeDevConsole, isDevConsoleOpen, subscribeDevConsolePanel } from '../lib/devConsolePanel';

// The panel is only downloaded for developer accounts
const DevConsolePanel = lazy(() => import('./DevConsolePanel'));

/** Mounted once: shows the developer console when openDevConsole() is called (Ajustes > Ayuda). */
export function DevConsoleRoot() {
  const developer = useSyncExternalStore(subscribeDevConsole, isDeveloperMode);
  const isOpen = useSyncExternalStore(subscribeDevConsolePanel, isDevConsoleOpen);
  if (!developer || !isOpen) return null;
  return (
    <Suspense fallback={null}>
      <DevConsolePanel onClose={closeDevConsole} />
    </Suspense>
  );
}
