
import React, { useState } from 'react';
import {
  FilePlus2,
  Building2,
  Calendar,
  ChevronRight,
  Clock,
  AlertCircle,
  CheckCircle2,
  Trash2,
  Loader2,
} from 'lucide-react';
import { useSession } from '@/components/session-provider';
import { useAppNavigation } from '@/components/app-shell';
import { EmptyState } from '@/components/empty-state';
import { SessionStatusBadge } from '@/components/status-badges';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { CloseSession } from '@/lib/types';

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function MonthPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const [year, month] = value.split('-');
  return (
    <div className="flex items-center gap-2">
      <select
        className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
        value={month}
        onChange={(e) => onChange(`${year}-${e.target.value}`)}
      >
        {[
          'January', 'February', 'March', 'April', 'May', 'June',
          'July', 'August', 'September', 'October', 'November', 'December',
        ].map((m, i) => {
          const v = String(i + 1).padStart(2, '0');
          return (
            <option key={v} value={v}>{m}</option>
          );
        })}
      </select>
      <Input
        type="number"
        value={year}
        min={2000}
        max={2100}
        onChange={(e) => onChange(`${e.target.value}-${month}`)}
        className="w-24"
      />
    </div>
  );
}

function monthLabel(value: string): string {
  const [y, m] = value.split('-');
  const date = new Date(Number(y), Number(m) - 1, 1);
  return date.toLocaleString('en-US', { month: 'long', year: 'numeric' });
}

export function HomePage() {
  const { sessions, createSession, removeSession } = useSession();
  const { openSession } = useAppNavigation();
  const [newOpen, setNewOpen] = useState(false);
  const [companyName, setCompanyName] = useState('Greenline Landscape Co., LLC');
  const [period, setPeriod] = useState('2026-09');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const handleCreate = async () => {
    setError(null);
    if (!companyName.trim()) {
      setError('Company name is required.');
      return;
    }
    setCreating(true);
    try {
      const session = await createSession({
        companyName: companyName.trim(),
        accountingPeriod: monthLabel(period),
      });
      setNewOpen(false);
      openSession(session.id, 'documents');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create session.');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    await removeSession(deleteId);
    setDeleteId(null);
  };

  const pendingCount = sessions.reduce(
    (sum, s) =>
      sum +
      (s.result?.proposedJournalEntries.filter(
        (e) => e.status === 'Proposed' || e.status === 'Needs Review',
      ).length ?? 0),
    0,
  );
  const openItemsCount = sessions.reduce(
    (sum, s) =>
      sum +
      (s.result?.flaggedItems.filter(
        (f) => f.status === 'Open' || f.status === 'Reopened',
      ).length ?? 0),
    0,
  );

  return (
    <div className="space-y-6">
      {/* Hero header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            CloseFlow AI
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            AI-assisted month-end close for Greenline Landscape Co., LLC
          </p>
        </div>
        <Button size="lg" onClick={() => setNewOpen(true)}>
          <FilePlus2 className="mr-2 h-4 w-4" />
          New Month-End Close
        </Button>
      </div>

      {/* Stats */}
      {sessions.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Card>
            <CardContent className="p-4">
              <p className="text-2xl font-semibold tabular-nums">{sessions.length}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">Close Sessions</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-2xl font-semibold tabular-nums text-amber-600">
                {pendingCount}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">Entries Pending</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-2xl font-semibold tabular-nums text-orange-600">
                {openItemsCount}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">Open Items</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-2xl font-semibold tabular-nums text-emerald-600">
                {sessions.filter((s) => s.status === 'Finalized').length}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">Finalized</p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Sessions list */}
      {sessions.length === 0 ? (
        <EmptyState
          icon={FilePlus2}
          title="No close sessions yet"
          description="Start your first month-end close by creating a session. You'll upload documents and send them to AI for analysis."
          action={
            <Button onClick={() => setNewOpen(true)}>
              <FilePlus2 className="mr-2 h-4 w-4" />
              New Month-End Close
            </Button>
          }
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-6 py-3 font-medium">Company</th>
                    <th className="px-6 py-3 font-medium">Period</th>
                    <th className="px-6 py-3 font-medium">Status</th>
                    <th className="px-6 py-3 font-medium">Entries</th>
                    <th className="px-6 py-3 font-medium">Open Items</th>
                    <th className="px-6 py-3 font-medium">Created</th>
                    <th className="px-6 py-3 font-medium">Updated</th>
                    <th className="px-6 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sessions.map((s) => {
                    const entries = s.result?.proposedJournalEntries.length ?? 0;
                    const openItems =
                      s.result?.flaggedItems.filter(
                        (f) => f.status === 'Open' || f.status === 'Reopened',
                      ).length ?? 0;
                    return (
                      <tr
                        key={s.id}
                        className="cursor-pointer transition-colors hover:bg-muted/30"
                        onClick={() => openSession(s.id, 'documents')}
                      >
                        <td className="px-6 py-3">
                          <div className="flex items-center gap-2">
                            <Building2 className="h-4 w-4 text-muted-foreground" />
                            <span className="font-medium text-foreground">
                              {s.companyName}
                            </span>
                          </div>
                        </td>
                        <td className="px-6 py-3">
                          <div className="flex items-center gap-1.5 text-muted-foreground">
                            <Calendar className="h-3.5 w-3.5" />
                            {s.accountingPeriod}
                          </div>
                        </td>
                        <td className="px-6 py-3">
                          <SessionStatusBadge status={s.status} />
                        </td>
                        <td className="px-6 py-3 tabular-nums text-muted-foreground">
                          {entries}
                        </td>
                        <td className="px-6 py-3 tabular-nums text-muted-foreground">
                          {openItems}
                        </td>
                        <td className="px-6 py-3 text-muted-foreground">
                          {formatDate(s.createdAt)}
                        </td>
                        <td className="px-6 py-3 text-muted-foreground">
                          {formatDate(s.updatedAt)}
                        </td>
                        <td className="px-6 py-3 text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                openSession(s.id, 'documents');
                              }}
                            >
                              Open
                              <ChevronRight className="ml-1 h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-red-600 hover:bg-red-50 hover:text-red-700"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteId(s.id);
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* New close dialog */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New Month-End Close</DialogTitle>
            <DialogDescription>
              Create a new close session. You'll upload documents and run analysis inside the session workspace.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="company">Company Name</Label>
              <div className="relative">
                <Building2 className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="company"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="pl-9"
                  placeholder="Company name"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Accounting Period</Label>
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-muted-foreground" />
                <MonthPicker value={period} onChange={setPeriod} />
              </div>
              <p className="text-xs text-muted-foreground">
                Selected: {monthLabel(period)}
              </p>
            </div>
            {error && (
              <p className="flex items-center gap-1.5 text-sm text-red-600">
                <AlertCircle className="h-4 w-4" />
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleCreate} disabled={creating}>
              {creating ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <FilePlus2 className="mr-2 h-4 w-4" />
              )}
              Create Session
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirm */}
      <AlertDialog open={!!deleteId} onOpenChange={(o) => !o && setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this close session?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the session and all its uploaded documents,
              journal entries, and flagged items from this browser.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
