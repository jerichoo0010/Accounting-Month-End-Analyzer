// Core domain types for CloseFlow AI

/** Money is stored internally as integer cents to avoid floating-point errors. */
export type Cents = number;

export type AccountType =
  | 'asset'
  | 'liability'
  | 'equity'
  | 'revenue'
  | 'expense'
  | 'contra_revenue'
  | 'contra_asset'
  | 'contra_equity';

export type NormalBalance = 'debit' | 'credit';

export type JournalEntryStatus =
  | 'Proposed'
  | 'Needs Review'
  | 'Approved'
  | 'Rejected';

export type SessionStatus =
  | 'Draft'
  | 'Processing'
  | 'Awaiting Review'
  | 'In Review'
  | 'Finalized'
  | 'Failed';

export type FlaggedItemStatus = 'Open' | 'Resolved' | 'Reopened';

export type FinancialStatementType =
  | 'monthly_income'
  | 'ytd_income'
  | 'balance_sheet'
  | 'cash_flow'
  | 'trailing_twelve_months';

export interface SourceReference {
  /** Type of source - a PDF document, a workbook cell, etc. */
  kind: 'pdf' | 'workbook' | 'manual' | 'assumption';
  /** Human label for the source document or workbook. */
  documentLabel?: string;
  /** Uploaded document id, if from an uploaded file. */
  documentId?: string;
  /** Worksheet name within the workbook. */
  worksheet?: string;
  /** Cell or range reference, e.g. "B12" or "C3:D10". */
  cellRange?: string;
  /** Page number for PDF references (1-indexed). */
  page?: number;
  /** Extracted or displayed value at the reference. */
  extractedValue?: string;
  /** Free-form note describing how the figure was derived. */
  note?: string;
}

export interface UploadedDocument {
  id: string;
  closeSessionId: string;
  /** Slot the document was uploaded into. */
  category:
    | 'month_end_workbook'
    | 'supporting_documents'
    | 'previous_financial_statements'
    | 'additional';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Raw file bytes, stored in IndexedDB. */
  blob: Blob;
  uploadedAt: string;
}

export interface TrialBalanceAccount {
  accountId?: string;
  debit?: number;
  credit?: number;
  /** Explicit units of preserved source debit/credit columns. */
  sourceBalancesUnit?: 'USD' | 'cents';
  includesCurrentPeriodEarnings?: boolean;
  id: string;
  accountNumber: string;
  accountName: string;
  accountType: AccountType;
  normalBalance: NormalBalance;
  /** Unadjusted trial balance amount in cents. */
  unadjustedBalance: Cents;
  /** Whether the unadjusted balance is naturally a debit (true) or credit (false). */
  isDebitNormal: boolean;
  /** Optional grouping for statement presentation. */
  subgroup?: string;
}

export interface JournalEntryLine {
  id: string;
  /** Account id from the trial balance. */
  accountId: string;
  accountNumber: string;
  accountName: string;
  /** Debit amount in cents, 0 if a credit line. */
  debit: Cents;
  /** Credit amount in cents, 0 if a debit line. */
  credit: Cents;
  sourceReference?: SourceReference;
  /** True if the line is an AI assumption with no supporting source. */
  isAssumption?: boolean;
}

export interface JournalEntry {
  id: string;
  closeSessionId: string;
  entryNumber: string;
  date: string;
  description: string;
  status: JournalEntryStatus;
  /** Display label for the supporting document. */
  supportingDocument?: string;
  /** Top-level source reference for the entry. */
  sourceReference?: SourceReference;
  /** AI-generated explanation for the entry. */
  aiExplanation?: string;
  /** Effect on net income in cents (calculated). */
  netIncomeImpact: Cents;
  lines: JournalEntryLine[];
  createdAt: string;
  updatedAt: string;
  /** True if this entry was manually created by the accountant. */
  isManual?: boolean;
  /** n8n candidate id, used to link flagged items via relatedCandidateId. */
  candidateId?: string;
  /** Review status as sent by n8n. */
  reviewStatus?: string;
  /** True when n8n marked the entry as blocked from approval. */
  approvalBlocked?: boolean;
  approvalBlockReasons?: string[];
  /** Totals and proposed net income effect from n8n, in cents. */
  totalDebit?: Cents;
  totalCredit?: Cents;
  proposedNetIncomeEffect?: Cents;
  /** Explicit upstream candidate relationships supplied by the source. */
  dependsOnCandidateIds?: string[];
}

export interface AnswerOption {
  label: string;
  /** Suggested classification / account treatment. */
  accountNumber?: string;
  accountName?: string;
}

export interface FlaggedItem {
  id: string;
  closeSessionId: string;
  title: string;
  description: string;
  /** Amount in cents, if applicable. */
  amount: Cents | null;
  reasonFlagged: string;
  sourceReference?: SourceReference;
  suggestedTreatment?: string;
  answerOptions: AnswerOption[];
  accountantResponse: string | null;
  selectedOptionLabel: string | null;
  status: FlaggedItemStatus;
  notes: string;
  /** Ids of journal entries linked to this item. */
  linkedJournalEntryIds: string[];
  updatedAt: string;
  /** n8n item id. */
  itemId?: string;
  question?: string;
  sourceText?: string;
  /** n8n candidate id of the journal entry this item relates to. */
  relatedCandidateId?: string;
  /** True when this item must be resolved before the related entry can be approved. */
  blocksApproval?: boolean;
  /** Explicit accountant status decision, retained across ingestion retries and repairs. */
  statusDecision?: { status: FlaggedItemStatus; timestamp: string; user: string };
  resolutionHistory?: ItemStatusAudit[];
  dependsOnItemIds?: string[];
  dependsOnCandidateIds?: string[];
  reopeningReason?: string;
}

export interface ItemStatusAudit {
  id: string;
  previousStatus: FlaggedItemStatus;
  newStatus: FlaggedItemStatus;
  accountantResponse: string | null;
  userId: string;
  timestamp: string;
  supportingEvidence: string[];
  reason?: string;
  verification?: { verifiedAt: string; evidence: string[]; dependencyIds: string[] };
}

export interface BeginningBalances {
  /** Map of account id -> beginning balance in cents. */
  accounts: Record<string, Cents>;
  /** Period label for the beginning balances (e.g. "August 2026"). */
  periodLabel?: string;
  /** Notes about source or missing data. */
  notes?: string;
}

export interface ComparativeFinancialData {
  /** Prior-year monthly income statement, keyed by account id, in cents. */
  priorYearMonthly?: Record<string, Cents>;
  /** Prior-year YTD income statement, keyed by account id, in cents. */
  priorYearYTD?: Record<string, Cents>;
  /** Prior-year balance sheet ending balances, keyed by account id, in cents. */
  priorYearBalanceSheet?: Record<string, Cents>;
  /** Prior-year beginning cash in cents. */
  priorYearBeginningCash?: Cents;
  /** Period labels. */
  monthlyLabel?: string;
  ytdLabel?: string;
  balanceSheetLabel?: string;
  /** Warnings about missing comparatives. */
  warnings?: string[];
}

export interface SourceDocumentRecord {
  id: string;
  closeSessionId: string;
  label: string;
  documentId?: string;
  kind: 'pdf' | 'workbook' | 'manual';
  worksheet?: string;
  cellRange?: string;
  page?: number;
  extractedValue?: string;
  note?: string;
}

export interface ProcessingResult {
  currency?: string;
  sourceChecks?: ReportSourceChecks;
  /** Whether trial balance income/expense activity is monthly or cumulative year-to-date, as stated by the source. */
  trialBalancePeriodBasis?: 'monthly' | 'ytd';
  closeSessionId: string;
  status: 'success' | 'partial' | 'failed';
  companyName: string;
  accountingPeriod: string;
  trialBalanceAccounts: TrialBalanceAccount[];
  proposedJournalEntries: JournalEntry[];
  flaggedItems: FlaggedItem[];
  comparativeFinancialData: ComparativeFinancialData;
  beginningBalances: BeginningBalances;
  sourceDocuments: SourceDocumentRecord[];
  extractionWarnings: string[];
  processingErrors: string[];
  receivedAt: string;
  /** Original n8n payload (dollars), kept so the result can be re-mapped safely. */
  rawResponse?: Record<string, unknown>;
  /** Mapping version; results without it were stored before dollar->cent conversion. */
  normalizedVersion?: number;
  /** Explicit source units; version-2 legacy records use cents when omitted. */
  moneyUnit?: 'USD' | 'cents';
  reportFormat?: { incomeStatementTitle?: string; balanceSheetTitle?: string; accountMappings?: Record<string, ReportAccountMapping> };
  approvalBlockers?: string[];
}

export interface CloseSession {
  reportConfiguration?: ReportConfiguration;
  id: string;
  companyName: string;
  accountingPeriod: string;
  status: SessionStatus;
  createdAt: string;
  updatedAt: string;
  /** Processing result, present once the webhook returns. */
  result?: ProcessingResult;
  /** Ids of uploaded documents stored separately. */
  documentIds: string[];
  /** Processing error message, if any. */
  lastError?: string;
  /** True when the session has been finalized by the accountant. */
  finalized?: boolean;
  /** History of edits made to journal entries. */
  editHistory: EditRecord[];
}

export interface EditRecord {
  id: string;
  timestamp: string;
  action: string;
  target: string;
  details: string;
  user: string;
  itemStatusAudit?: ItemStatusAudit;
}

export interface FinancialStatement {
  currency?: string;
  scenarioLabel?: string;
  reportTitle?: string;
  reportingPeriod?: string;
  currentColumnLabel?: string;
  priorColumnLabel?: string;
  id: string;
  closeSessionId: string;
  type: FinancialStatementType;
  periodLabel: string;
  generatedAt: string;
  sections: FinancialStatementSection[];
  isBalanced: boolean;
  warnings: string[];
  isDraft: boolean;
}

export interface FinancialStatementSection {
  title: string;
  lines: FinancialStatementLine[];
  subtotal?: FinancialStatementLine;
}

export interface FinancialStatementLine {
  priorYearPercentOfRevenue?: number;
  label: string;
  amount: Cents;
  /** Prior-year comparative amount in cents, if available. */
  priorYearAmount?: Cents;
  /** Percent of revenue, if applicable. */
  percentOfRevenue?: number;
  isTotal?: boolean;
  isSubtotal?: boolean;
  indent?: number;
  /** Indicates the value is unavailable / missing. */
  unavailable?: boolean;
}

export interface AppSettings {
  companyReportMappings?: Record<string, Record<string, ReportAccountMapping>>;
  analyzeWebhookUrl: string;
  resolveWebhookUrl: string;
  currency: string;
  /** Request timeout in milliseconds. */
  requestTimeoutMs: number;
}

/** Report-only configuration never changes the underlying chart or postings. */
export interface ReportAccountMapping {
  incomeGroup?: 'operating' | 'other';
  balanceGroup?: 'current_asset' | 'fixed_asset' | 'other_asset' | 'current_liability' | 'long_term_liability';
  equityGroup?: 'capital' | 'retained' | 'earnings';
}
export interface ReportConfiguration {
  basis?: 'monthly' | 'ytd';
  accountMappings?: Record<string, ReportAccountMapping>;
  confirmedBy: string;
  confirmedAt: string;
}
/** Original extracted statement figures, not AI-computed differences. Amounts use explicit units. */
export interface ReportSourceChecks {
  moneyUnit: 'major' | 'cents';
  tolerance?: number;
  banks?: { id: string; label: string; beginningBalance?: number | string; deposits?: number | string; withdrawals?: number | string; reportedEndingBalance?: number | string; accountingPeriod: string; currency?: string }[];
  invoices?: { id: string; label: string; statedTotal?: number | string; lineItems: { amount?: number | string }[]; postingStatus?: 'posted' | 'unposted' | 'unknown'; currency?: string }[];
}

export interface ResolveItemRequest {
  closeSessionId: string;
  flaggedItemId: string;
  accountantResponse: string;
  relevantSourceData: SourceReference | null;
  currentJournalEntries: JournalEntry[];
  trialBalanceAccounts: TrialBalanceAccount[];
}

export interface ResolveItemResponse {
  explanation: string;
  recommendedChanges: string[];
  proposedJournalEntries: JournalEntry[];
  remainingQuestions: string[];
}

export interface DatabaseSnapshot {
  version: number;
  exportedAt: string;
  sessions: CloseSession[];
  documents: UploadedDocument[];
  settings: AppSettings;
}
