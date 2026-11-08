
import React, { useEffect } from 'react';
import {
  FileText,
  BookOpen,
  AlertCircle,
  FileBarChart,
  ArrowLeft,
  Building2,
  Calendar,
  Hash,
  ChevronRight,
} from 'lucide-react';
import { useSession } from '@/components/session-provider';
import { useAppNavigation, type SessionTab } from '@/components/app-shell';
import { SessionStatusBadge } from '@/components/status-badges';
import { EmptyState } from '@/components/empty-state';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { DocumentsTab } from '@/components/pages/documents-tab';
import { JournalEntriesTab } from '@/components/pages/journal-entries-tab';
import { OpenItemsTab } from '@/components/pages/open-items-tab';
import { FinancialStatementsTab } from '@/components/pages/financial-statements-tab';

const TABS: { key: SessionTab; label: string; icon: React.ElementType }[] = [
  { key: 'documents', label: 'Documents', icon: FileText },
  { key: 'journal-entries', label: 'Journal Entries', icon: BookOpen },
  { key: 'open-items', label: 'Open Items', icon: AlertCircle },
  { key: 'financial-statements', label: 'Financial Statements', icon: FileBarChart },
];

export function SessionWorkspace({
  sessionId,
  tab,
}: {
  sessionId: string;
  tab: SessionTab;
}) {
  const { sessions, selectSession } = useSession();
  const { goHome, setTab } = useAppNavigation();

  const session = sessions.find((s) => s.id === sessionId) ?? null;

  // Keep the active session id in sync so context hooks resolve it.
  useEffect(() => {
    selectSession(sessionId);
  }, [sessionId, selectSession]);

  if (!session) {
    return (
      <EmptyState
        icon={AlertCircle}
        title="Session not found"
        description="This close session may have been deleted. Return to the home page to select another session."
        action={
          <Button onClick={goHome}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Home
          </Button>
        }
      />
    );
  }

  const hasResult = !!session.result;
  const isProcessing = session.status === 'Processing';

  return (
    <div className="space-y-6">
      {/* Session header */}
      <div className="flex flex-col gap-4 border-b border-border pb-5">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={goHome}>
            <ArrowLeft className="mr-1.5 h-4 w-4" />
            Back to Home
          </Button>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Building2 className="h-5 w-5 text-muted-foreground" />
              <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                {session.companyName}
              </h1>
              <SessionStatusBadge status={session.status} />
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5" />
                {session.accountingPeriod}
              </span>
              <span className="flex items-center gap-1.5 font-mono text-xs">
                <Hash className="h-3 w-3" />
                {session.id.slice(0, 8)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Workflow tabs */}
      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as SessionTab)}
      >
        <TabsList className="flex h-auto w-full flex-wrap justify-start">
          {TABS.map((t) => {
            const Icon = t.icon;
            const isActive = tab === t.key;
            return (
              <TabsTrigger
                key={t.key}
                value={t.key}
                className={cn('flex items-center gap-2 py-2')}
              >
                <Icon className="h-4 w-4" />
                <span className="hidden sm:inline">{t.label}</span>
                <span className="sm:hidden">{t.label.split(' ')[0]}</span>
                {t.key === 'journal-entries' && hasResult && (
                  <span className="ml-1 rounded-full bg-blue-100 px-1.5 text-xs font-medium text-blue-700">
                    {session.result!.proposedJournalEntries.length}
                  </span>
                )}
                {t.key === 'open-items' && hasResult && (
                  <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-xs font-medium text-amber-700">
                    {session.result!.flaggedItems.filter(
                      (f) => f.status === 'Open' || f.status === 'Reopened',
                    ).length}
                  </span>
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>

        <TabsContent value="documents" className="mt-6">
          <DocumentsTab session={session} />
        </TabsContent>

        <TabsContent value="journal-entries" className="mt-6">
          {isProcessing ? (
            <EmptyState
              icon={BookOpen}
              title="Analysis in progress"
              description="Journal entries will appear here once the AI returns its results."
            />
          ) : !hasResult ? (
            <EmptyState
              icon={BookOpen}
              title="No analysis yet"
              description="Upload and analyze your documents first to generate proposed adjusting journal entries."
              action={
                <Button onClick={() => setTab('documents')}>
                  <FileText className="mr-2 h-4 w-4" />
                  Go to Documents
                </Button>
              }
            />
          ) : (
            <JournalEntriesTab session={session} />
          )}
        </TabsContent>

        <TabsContent value="open-items" className="mt-6">
          {isProcessing ? (
            <EmptyState
              icon={AlertCircle}
              title="Analysis in progress"
              description="Flagged items will appear here once the AI returns its results."
            />
          ) : !hasResult ? (
            <EmptyState
              icon={AlertCircle}
              title="No analysis yet"
              description="Upload and analyze your documents first to see flagged accounting items."
              action={
                <Button onClick={() => setTab('documents')}>
                  <FileText className="mr-2 h-4 w-4" />
                  Go to Documents
                </Button>
              }
            />
          ) : (
            <OpenItemsTab session={session} />
          )}
        </TabsContent>

        <TabsContent value="financial-statements" className="mt-6">
          {isProcessing ? (
            <EmptyState
              icon={FileBarChart}
              title="Analysis in progress"
              description="Financial statements will be available once the AI returns trial balance data."
            />
          ) : !hasResult ? (
            <EmptyState
              icon={FileBarChart}
              title="No analysis yet"
              description="Upload and analyze your documents first to generate financial statements."
              action={
                <Button onClick={() => setTab('documents')}>
                  <FileText className="mr-2 h-4 w-4" />
                  Go to Documents
                </Button>
              }
            />
          ) : (
            <FinancialStatementsTab session={session} />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
