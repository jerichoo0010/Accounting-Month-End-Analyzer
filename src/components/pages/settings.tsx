
import React, { useEffect, useState } from 'react';
import {
  Save,
  Webhook,
  DollarSign,
  Database,
  CheckCircle2,
  Loader2,
  AlertCircle,
  Download,
  Upload,
  Trash2,
  ArrowLeft,
} from 'lucide-react';
import { useSession } from '@/components/session-provider';
import { useAppNavigation } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { AppSettings } from '@/lib/types';

const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD'];

const TIMEOUT_PRESETS = [
  { ms: 120000, label: '2 min' },
  { ms: 300000, label: '5 min' },
  { ms: 600000, label: '10 min' },
  { ms: 900000, label: '15 min' },
];

function formatTimeout(ms: number) {
  const minutes = ms / 60000;
  if (!Number.isFinite(minutes) || minutes <= 0) return '—';
  return minutes < 1
    ? `${Math.round(ms / 1000)} seconds`
    : `${Number.isInteger(minutes) ? minutes : minutes.toFixed(1)} minutes`;
}

export function SettingsPage() {
  const { settings, saveSettings, exportData, clearAll, importData } = useSession();
  const { goHome } = useAppNavigation();
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [clearOpen, setClearOpen] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const handleSave = async () => {
    setSaving(true);
    await saveSettings(draft);
    setSaving(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  const handleImport = async (file: File) => {
    setImportError(null);
    try {
      const text = await file.text();
      await importData(text);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import file.');
    }
  };

  const analyzePlaceholder = draft.analyzeWebhookUrl.includes('YOUR-N8N-DOMAIN');
  const resolvePlaceholder = draft.resolveWebhookUrl.includes('YOUR-N8N-DOMAIN');

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-border pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={goHome}>
            <ArrowLeft className="mr-1.5 h-4 w-4" />
            Home
          </Button>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              Settings
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Configure n8n webhooks, currency display, and local data.
            </p>
          </div>
        </div>
        <Button onClick={handleSave} disabled={saving}>
          {saving ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : saved ? (
            <CheckCircle2 className="mr-2 h-4 w-4 text-emerald-500" />
          ) : (
            <Save className="mr-2 h-4 w-4" />
          )}
          {saved ? 'Saved' : 'Save Settings'}
        </Button>
      </div>

      {importError && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertCircle className="h-4 w-4" />
          {importError}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Webhook settings */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Webhook className="h-5 w-5 text-blue-600" />
              n8n Webhooks
            </CardTitle>
            <CardDescription>
              URLs for the AI analysis and item resolution workflows.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="analyze">Analyze Packet Webhook</Label>
              <Input
                id="analyze"
                value={draft.analyzeWebhookUrl}
                onChange={(e) =>
                  setDraft({ ...draft, analyzeWebhookUrl: e.target.value })
                }
                className={analyzePlaceholder ? 'border-amber-300' : ''}
                placeholder="https://your-n8n-domain/webhook/month-end-analyze-packet"
              />
              <p className="text-xs text-muted-foreground">
                Receives uploaded files and returns trial balance, entries, and flagged items.
              </p>
              {analyzePlaceholder && (
                <p className="flex items-center gap-1.5 text-xs text-amber-700">
                  <AlertCircle className="h-3.5 w-3.5" />
                  Still using the placeholder URL — update before running analysis.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="resolve">Resolve Item Webhook</Label>
              <Input
                id="resolve"
                value={draft.resolveWebhookUrl}
                onChange={(e) =>
                  setDraft({ ...draft, resolveWebhookUrl: e.target.value })
                }
                className={resolvePlaceholder ? 'border-amber-300' : ''}
                placeholder="https://your-n8n-domain/webhook/month-end-resolve-item"
              />
              <p className="text-xs text-muted-foreground">
                Optional. Used for AI follow-up on flagged items. Manual resolution works without it.
              </p>
            </div>
            <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-3">
              <Label htmlFor="timeout">Request Timeout (ms)</Label>
              <Input
                id="timeout"
                type="number"
                min={10000}
                step={1000}
                value={draft.requestTimeoutMs}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    requestTimeoutMs: Number(e.target.value) || 120000,
                  })
                }
              />
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {TIMEOUT_PRESETS.map((preset) => (
                  <Button
                    key={preset.ms}
                    type="button"
                    size="sm"
                    variant={draft.requestTimeoutMs === preset.ms ? 'secondary' : 'outline'}
                    className="h-7 px-2.5 text-xs"
                    onClick={() =>
                      setDraft({ ...draft, requestTimeoutMs: preset.ms })
                    }
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                How long to wait for the webhook before timing out — currently{' '}
                <span className="font-medium text-foreground">
                  {formatTimeout(draft.requestTimeoutMs)}
                </span>
                . Raise this if your n8n workflow takes longer than that to finish.
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Currency + data */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <DollarSign className="h-5 w-5 text-emerald-600" />
                Currency Display
              </CardTitle>
              <CardDescription>
                Symbol used when formatting financial values.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-1.5">
                <Label>Currency</Label>
                <Select
                  value={draft.currency}
                  onValueChange={(v) => setDraft({ ...draft, currency: v })}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CURRENCIES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Database className="h-5 w-5 text-indigo-600" />
                Local Data Management
              </CardTitle>
              <CardDescription>
                All data is stored in your browser. Export to back up or transfer.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Button
                variant="outline"
                className="w-full justify-start"
                onClick={() => exportData()}
              >
                <Download className="mr-2 h-4 w-4" />
                Export all data as JSON
              </Button>
              <label>
                <input
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleImport(f);
                    e.target.value = '';
                  }}
                />
                <span className="inline-flex h-9 w-full cursor-pointer items-center justify-start rounded-md border border-input bg-background px-3 text-sm font-medium ring-offset-background transition-colors hover:bg-accent hover:text-accent-foreground">
                  <Upload className="mr-2 h-4 w-4" />
                  Import data from JSON
                </span>
              </label>
              <Button
                variant="outline"
                className="w-full justify-start border-red-300 text-red-700 hover:bg-red-50"
                onClick={() => setClearOpen(true)}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Clear all local data
              </Button>
              <p className="text-xs text-muted-foreground">
                Sessions can also be deleted individually from the home page.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>

      <div className="rounded-lg border border-blue-200 bg-blue-50/40 px-4 py-3 text-sm text-blue-800">
        <p className="font-medium">No authentication tokens are stored in the app.</p>
        <p className="mt-0.5 text-blue-700">
          If your n8n webhooks require authentication, configure it within n8n itself
          or include credentials in the webhook URL path. Do not put private keys in
          these fields.
        </p>
      </div>

      {clearOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg border border-border bg-card p-6 shadow-lg">
            <h3 className="text-lg font-semibold text-foreground">Clear all local data?</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              This removes every session, document, and saved setting from this browser.
              Consider exporting first. This cannot be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setClearOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={async () => {
                  await clearAll();
                  setClearOpen(false);
                  goHome();
                }}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Clear Everything
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
