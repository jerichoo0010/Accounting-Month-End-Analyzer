
import React, { useCallback, useEffect, useState } from 'react';
import { Calculator, Settings, Home } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSession } from '@/components/session-provider';

export type View =
  | { kind: 'home' }
  | { kind: 'session'; sessionId: string; tab: SessionTab }
  | { kind: 'settings' };

export type SessionTab = 'documents' | 'journal-entries' | 'open-items' | 'financial-statements';

interface ShellContextValue {
  view: View;
  goHome: () => void;
  openSession: (sessionId: string, tab?: SessionTab) => void;
  setTab: (tab: SessionTab) => void;
  openSettings: () => void;
}

// Provider and consumers must share one context even when Vite reloads only this module.
const globalKey = '__closeflowShellContext' as const;
const contexts = globalThis as unknown as Record<string, React.Context<ShellContextValue | null>>;
const ShellContext = contexts[globalKey] ??
  (contexts[globalKey] = React.createContext<ShellContextValue | null>(null));

export function useAppNavigation(): ShellContextValue {
  const ctx = React.useContext(ShellContext);
  if (!ctx) throw new Error('useAppNavigation must be used within AppShell');
  return ctx;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [view, setView] = useState<View>({ kind: 'home' });
  const { loaded } = useSession();

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0 });
    }
  }, [view]);

  const goHome = useCallback(() => setView({ kind: 'home' }), []);
  const openSession = useCallback(
    (sessionId: string, tab: SessionTab = 'documents') =>
      setView({ kind: 'session', sessionId, tab }),
    [],
  );
  const setTab = useCallback(
    (tab: SessionTab) =>
      setView((prev) =>
        prev.kind === 'session' ? { ...prev, tab } : prev,
      ),
    [],
  );
  const openSettings = useCallback(() => setView({ kind: 'settings' }), []);

  const value: ShellContextValue = {
    view,
    goHome,
    openSession,
    setTab,
    openSettings,
  };

  const showHomeButton = view.kind !== 'home';

  return (
    <ShellContext.Provider value={value}>
      <div className="flex min-h-screen flex-col bg-background">
        {/* Top bar */}
        <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-border bg-card px-4 shadow-sm no-print sm:px-6">
          <div className="flex items-center gap-3">
            {showHomeButton && (
              <button
                onClick={goHome}
                className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Home className="h-4 w-4" />
                <span className="hidden sm:inline">Home</span>
              </button>
            )}
            <button
              onClick={goHome}
              className="flex items-center gap-2"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white shadow-sm">
                <Calculator className="h-4.5 w-4.5" />
              </div>
              <div className="flex flex-col leading-tight">
                <span className="text-sm font-semibold text-foreground">
                  CloseFlow AI
                </span>
                <span className="hidden text-[10px] text-muted-foreground sm:block">
                  Month-End Close
                </span>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={cn(
                'hidden text-xs text-muted-foreground sm:block',
                !loaded && 'animate-pulse',
              )}
            >
              {!loaded
                ? 'Loading…'
                : view.kind === 'session'
                  ? 'Session workspace'
                  : view.kind === 'settings'
                    ? 'Settings'
                    : 'Home'}
            </span>
            <button
              onClick={openSettings}
              className={cn(
                'flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
                view.kind === 'settings' && 'bg-muted text-foreground',
              )}
              aria-label="Settings"
            >
              <Settings className="h-4.5 w-4.5" />
            </button>
          </div>
        </header>

        {/* Main content */}
        <main className="flex-1">
          <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            {children}
          </div>
        </main>
      </div>
    </ShellContext.Provider>
  );
}
