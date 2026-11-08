/**
 * Configurable, documented presentation rules for statement grouping.
 * Order of precedence: explicit source subgroup metadata, then these common-name rules.
 * Accounts no rule recognizes stay Unclassified and produce a review warning.
 * Loans/notes without maturity metadata are never assumed long-term.
 */
export type BalanceGroup = 'current_asset' | 'fixed_asset' | 'other_asset' | 'current_liability' | 'long_term_liability';
export type IncomeGroup = 'operating' | 'other';

const norm = (v: string | undefined) => (v ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');

export const subgroupRules: Record<BalanceGroup, string[]> = {
  current_asset: ['current', 'current_asset', 'current_assets'],
  fixed_asset: ['fixed', 'fixed_asset', 'fixed_assets', 'property_plant_equipment', 'ppe'],
  other_asset: ['other_asset', 'other_assets', 'non_current_asset', 'non_current_assets', 'intangible', 'intangible_assets'],
  current_liability: ['current', 'current_liability', 'current_liabilities'],
  long_term_liability: ['long_term', 'long_term_liability', 'long_term_liabilities', 'non_current_liability', 'non_current_liabilities'],
};

export const nameRules: { group: BalanceGroup; kind: 'asset' | 'liability'; pattern: RegExp }[] = [
  { group: 'current_asset', kind: 'asset', pattern: /\b(cash|checking|savings|bank|petty|receivables?|a\/r|inventory|prepaid|undeposited)\b/i },
  { group: 'fixed_asset', kind: 'asset', pattern: /\b(equipment|vehicles?|trucks?|machinery|furniture|fixtures|buildings?|land|leasehold|computers?)\b/i },
  { group: 'other_asset', kind: 'asset', pattern: /\b(security deposits?|goodwill|intangibles?)\b/i },
  { group: 'current_liability', kind: 'liability', pattern: /\b(payables?|a\/p|accrued|accruals?|payroll liabilit(y|ies)|withholding|sales tax|credit card|deferred revenue|unearned|customer deposits?)\b/i },
];

/** Loans/notes need explicit maturity metadata; a name alone is not reliable. */
const maturityDependent = /\b(loans?|notes? payable|line of credit|mortgage|lease liabilit(y|ies))\b/i;

export function balanceGroup(type: 'asset' | 'liability', subgroup: string | undefined, name: string): BalanceGroup | undefined {
  const s = norm(subgroup);
  for (const [group, values] of Object.entries(subgroupRules) as [BalanceGroup, string[]][]) {
    if (values.includes(s) && group.endsWith(type === 'asset' ? 'asset' : 'liability')) return group;
  }
  if (type === 'liability' && maturityDependent.test(name)) return undefined;
  return nameRules.find(r => r.kind === type && r.pattern.test(name))?.group;
}

const otherSubgroups = ['other_expense', 'other_expenses', 'other_income', 'non_operating', 'non_operating_expense', 'non_operating_income'];
const otherNames = /\b(interest|depreciation|amortization|gain|loss on|other income|other expense)\b/i;

export function incomeGroup(subgroup: string | undefined, name: string): IncomeGroup {
  const s = norm(subgroup);
  if (otherSubgroups.includes(s)) return 'other';
  if (s === 'operating' || s === 'operating_expense' || s === 'operating_expenses') return 'operating';
  return otherNames.test(name) ? 'other' : 'operating';
}

/** Messages describing successful checks are not exceptions and must not be shown as warnings. */
export function isSuccessfulCheck(message: string): boolean {
  const m = message.toLowerCase();
  if (/\b(not|no longer|mismatch|does not|doesn't|fail|failed|differen|discrepan|missing|unable)\b/.test(m)) return false;
  return /\b(matches|match(ed)?|reconciles|reconciled|balanced|passed|verified|successful(ly)?)\b/.test(m);
}

export type WarningCategory = 'review' | 'reconciliation' | 'data';
export function categorizeMessage(message: string): WarningCategory {
  const m = message.toLowerCase();
  if (/unable to verify|unconfirmed|period basis|incompatible|data unavailable/.test(m)) return 'data';
  if (/reconcil|difference|discrepan|out of balance|unbalanced|trial balance|bank/.test(m)) return 'reconciliation';
  if (/metadata|subgroup|unavailable|missing|incomplete|unsupported|source field|comparable|comparative|opening balances|period basis|classification/.test(m)) return 'data';
  return 'review';
}
