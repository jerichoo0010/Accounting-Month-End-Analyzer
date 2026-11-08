
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type {
  JournalEntryStatus,
  SessionStatus,
  FlaggedItemStatus,
} from '@/lib/types';

export function EntryStatusBadge({ status }: { status: JournalEntryStatus }) {
  const cls: Record<JournalEntryStatus, string> = {
    Proposed: 'bg-blue-50 text-blue-700 border-blue-200',
    'Needs Review': 'bg-amber-50 text-amber-700 border-amber-200',
    Approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    Rejected: 'bg-red-50 text-red-700 border-red-200',
  };
  return (
    <Badge variant="outline" className={cn('font-medium', cls[status])}>
      {status}
    </Badge>
  );
}

export function SessionStatusBadge({ status }: { status: SessionStatus }) {
  const cls: Record<SessionStatus, string> = {
    Draft: 'bg-slate-100 text-slate-600 border-slate-200',
    Processing: 'bg-blue-50 text-blue-700 border-blue-200',
    'Awaiting Review': 'bg-amber-50 text-amber-700 border-amber-200',
    'In Review': 'bg-indigo-50 text-indigo-700 border-indigo-200',
    Finalized: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    Failed: 'bg-red-50 text-red-700 border-red-200',
  };
  return (
    <Badge variant="outline" className={cn('font-medium', cls[status])}>
      {status === 'Processing' && (
        <span className="mr-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-blue-500" />
      )}
      {status}
    </Badge>
  );
}

export function FlaggedStatusBadge({ status }: { status: FlaggedItemStatus }) {
  const cls: Record<FlaggedItemStatus, string> = {
    Open: 'bg-amber-50 text-amber-700 border-amber-200',
    Resolved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    Reopened: 'bg-orange-50 text-orange-700 border-orange-200',
  };
  return (
    <Badge variant="outline" className={cn('font-medium', cls[status])}>
      {status}
    </Badge>
  );
}
