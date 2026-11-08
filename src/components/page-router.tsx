
import { useAppNavigation } from '@/components/app-shell';
import { useSession } from '@/components/session-provider';
import { HomePage } from '@/components/pages/home';
import { SessionWorkspace } from '@/components/pages/session-workspace';
import { SettingsPage } from '@/components/pages/settings';

export function PageRouter() {
  const { view } = useAppNavigation();
  const { loaded } = useSession();

  if (!loaded) {
    return (
      <div className="flex h-[60vh] items-center justify-center">
        <div className="text-sm text-muted-foreground">Loading CloseFlow AI…</div>
      </div>
    );
  }

  switch (view.kind) {
    case 'home':
      return <HomePage />;
    case 'session':
      return <SessionWorkspace sessionId={view.sessionId} tab={view.tab} />;
    case 'settings':
      return <SettingsPage />;
  }
}
