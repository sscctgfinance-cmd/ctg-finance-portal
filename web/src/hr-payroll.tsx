// HR OS · Payroll — the React half of the strangler's ninth screen.
//
// The legacy original is `hrPayroll()` at hros.html:4057, with `hrGridInit()` at :3709,
// `hrGridRowCompute()` at :3727, `hrGridAll()` at :3749, `hrGCell()`/`hrGPcbCell()` at :3768/:3781,
// `hrDedCell()`/`hrDedPanel()` at :3791/:3794, `hrPaySumHtml()` at :3819, `hrPayHub()` at :3993,
// `hrGRowMenuBtn()`/`hrGRowMenuPanel()` at :4243/:4267 and `hrGridStateHtml()` at :4300. All of it is
// STILL THERE and still shipping; nothing was deleted. Both screens are reachable side by side
// (`hros.html#tab=payroll` and `/hr/payroll/`).
//
// PURE FUNCTION OF ITS PROPS — no fetch, no localStorage, no window, no clock read. That is what lets
// tests/hr-payroll.parity.test.tsx render it with `renderToStaticMarkup` and diff the result against
// tests/golden/hr.payroll.html. The loading, the session, the period, the checklist ticks (which are
// localStorage) and every export live in app/hr/payroll/page.tsx, on the other side of that line.
//
// ── The statutory engine is IMPORTED, never re-expressed ────────────────────────────────────────────
// `gridRowCompute()` below is `hrGridRowCompute()` moved across verbatim, and the money comes out of
// `hrCompute` in payroll.js — the same function `hros.html` calls as a classic script, pinned by
// tests/statutory_test.ts and tests/engine_parity_test.ts. Not one rate, table row or rounding step is
// re-typed here. A wrong statutory figure over-deducts from every employee at once and silently, and
// the backend recompute would then 409 the whole company's finalise with `recompute_mismatch`.
//
// The employee-field WHITELIST inside `gridRowCompute()` carries the same warning the legacy one does:
// it must hold every field `hrCompute` reads, or the two engines disagree. It is copied field for field
// from hros.html:3732 — do not prune it.
//
// ── Two derivations that are lifted OUT of the component, for the reason CLAUDE.md gives ────────────
// `dueInfo()` and `gridState()` read a clock in the legacy code (`new Date()` for "28 days left", and
// `toLocaleDateString` for the saved-at stamp). A component that read the clock itself would render
// something different tomorrow and start failing on its own. Both are exported as pure functions of a
// Date they are HANDED: the route hands them the real one, the test hands them the harness's fixed
// instant. That keeps the derivation under test — a shifted due date diffs — instead of hiding it.
//
// ── NOT covered by the golden ───────────────────────────────────────────────────────────────────────
// The golden is one state: data loaded, nothing typed, no run, every panel closed. So the loading /
// error / no-rates / no-employees panels, the FINALISED (locked) grid, the skipped-employee rows, the
// deduction panel and the row menu are all mirrored from the legacy source but NOT reached by the
// parity test. They are here rather than dropped because leaving them out would wire "⋯", "Deduct" and
// the finalise flow to nothing — see CLAUDE.md, "a branch the golden does not hold is not covered".
//
// The four heavyweight panels the legacy screen also owns — ⚙️ Rates, 🏢 Company, 🆔 Statutory numbers
// and 🧾 TP1 reliefs — are all migrated now. NONE of them is in a golden: each returns '' while closed
// and every golden was captured closed, so they are mirrored from the legacy source and pinned by
// assertion in this screen's own test. What still hands off to hros.html is the FILE builders (the bank
// and statutory uploads, the payslip PDF, the Xero journal, the ZIP pack) — those are blocked on open
// captain decisions and are deliberately not here.
//
// Each of the three record editors keeps the legacy's element ids (`rt_*`, `emp_*`, `si_*`) and keeps
// its inputs UNCONTROLLED, because the legacy reads its form back out of the DOM at save time and the
// ids ARE the contract — see CLAUDE.md, "Where the legacy reads a control back out of the DOM". What
// each one POSTS is a pure function in this file (`ratesBody`, `employerBody`, `statIdsBody`), pinned
// by the test: no golden sees a request body, and these three write the employer record printed on
// every payslip, the group-wide statutory rates, and the member numbers the KWSP/PERKESO/CP39 files
// are blocked on.

import type { CSSProperties, FocusEvent, ReactNode } from 'react';

import { mytYMD } from '../../myt.js';
import { hrCompute } from '../../payroll.js';

/* ───────────────────────────── the state this screen is a view of ───────────────────────────── */

/** `HR_MONTHS` — hros.html:1445. */
export const HR_MONTHS = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** `HR_DED_TYPES` — hros.html:3789. */
export const HR_DED_TYPES = ['Salary advance', 'Loan repayment', 'PTPTN', 'Zakat', 'CP38 (LHDN)', 'Insurance', 'Uniform / equipment', 'Staff welfare', 'Union / society', 'Other deduction'];

/** One itemised deduction — hros.html:3716. */
export interface Deduction { label: string; amount: number }

/** One employee row of `hr_payroll_data.employees`, as this screen reads it. */
export interface PayEmployee {
  id: string;
  emp_no?: string | null;
  name?: string | null;
  basic_salary?: number | null;
  fixed_allowance?: number | null;
  /** 2026-11-02: monthly travel allowance — not statutory wages; PCB-exempt to RM6,000 a year. */
  travel_allowance?: number | null;
  pay_type?: string | null;
  hourly_rate?: number | null;
  daily_rate?: number | null;
  status?: string | null;
  resign_date?: string | null;
  resident?: boolean;
  [k: string]: unknown;
}

/** One row of `hr_payroll_data.adjustments`. */
export interface PayAdjustment {
  employee_id?: string; kind?: string; label?: string | null; amount?: number | null;
  /** v225: whether this earning is statutory wages. Absent on pre-split rows and read as `true`. */
  epf_subject?: boolean | null;
}

/** The finalise/save state the backend keeps for the month — `hr_payroll_data.run`. */
export interface PayRun {
  id?: string;
  status?: string | null;
  entries_saved_at?: string | null;
  finalised_at?: string | null;
}

/** `HR.pay.data` — the `hr_payroll_data` payload, as this screen reads it. */
export interface PayData {
  employees?: PayEmployee[];
  adjustments?: PayAdjustment[];
  attendance?: Record<string, { hours?: number; days?: number }>;
  ytd?: Record<string, unknown>;
  rates?: unknown;
  run?: PayRun | null;
  /** hr_payroll_data (hr.ts:1751), keyed by employee id — leave balances; hrDrawPayslip no longer prints them (2026-11-04). */
  leaveBalances?: Record<string, unknown[]>;
}

/** One entry of `HR.pay.grid` — hros.html:3721. */
export interface GridRow {
  basic: number;
  allow: number;
  bonus: number;
  ot: number;
  allowance: number;
  /** v225: the NON-statutory half of the ad-hoc allowance — it reaches gross and attracts no
      EPF / SOCSO / EIS. Split from `allowance` because one bucket cannot answer both. */
  allowanceNs: number;
  /** 2026-11-02: travel allowance — the profile figure, or this period's `travel_set`. */
  travel?: number;
  deductions: Deduction[];
  unpaid: number;
  pcbSet: number | null;
  /** `lindung_set` — a typed LINDUNG 24 for this period (hros.html hrGLinCell). */
  linSet?: number | null;
  skip: boolean;
  _att: { hours?: number; days?: number };
  _autoBasic: number | null;
  _payType: string;
}

/** What `hrCompute` returns, for the fields this screen renders. */
export interface PayQuote {
  gross: number; epfEe: number; epfEr: number; socsoEe: number; socsoEr: number;
  eisEe: number; eisEr: number; lindung: number; pcb: number; net: number; employerCost: number;
  _meta?: { epfEeRate?: number; socsoCat?: number; senior?: boolean };
}

/** One rendered grid row — `hrGridAll()`'s `{e,p,d}` (hros.html:3757). */
export interface PayRow { e: PayEmployee; p: PayQuote; d: Record<string, unknown> }

/** One row of the DELTA `hr_payroll_grid_save` posts — `hrGridSave()`, hros.html:4308. */
export interface SaveAdjustment {
  employee_id: string; kind: string; amount: number; epf_subject: boolean; label?: string;
}

/** One finalise row — `hrFinalise()`'s per-employee statutory figures, hros.html:4365. */
export interface FinaliseRow {
  employeeId: string; gross: number; epfEe: number; epfEr: number; socsoEe: number; socsoEr: number;
  eisEe: number; eisEr: number; lindung: number; pcb: number; net: number; employerCost: number;
}

/**
 * `hrGridSave()`'s diff — hros.html:4305-4317. A DELTA: only cells that differ from the employee's base
 * record become rows. This is the stored shape `hr_payroll_finalise` recomputes from, so it must stay
 * byte-for-byte the legacy's (the captain's decision — one stored shape, one basis for recompute).
 * Iterates ALL employees, not the skip-filtered `gridAll` set, because `skip` is itself a delta kind.
 */
export function gridSaveAdjustments(data: PayData, grid: Record<string, GridRow>): SaveAdjustment[] {
  const out: SaveAdjustment[] = [];
  (data.employees || []).forEach((e) => {
    const g = grid[e.id];
    if (!g) return;
    const mb = Number(e.basic_salary || 0), ma = Number(e.fixed_allowance || 0);
    if (Number(g.basic) !== mb) out.push({ employee_id: e.id, kind: 'basic_set', amount: Number(g.basic) || 0, epf_subject: true });
    if (Number(g.allow) !== ma) out.push({ employee_id: e.id, kind: 'allow_set', amount: Number(g.allow) || 0, epf_subject: true });
    // 2026-11-02: hrGridSave() — the profile's travel figure, overridden for this month only when it differs.
    if ((Number(g.travel) || 0) !== (Number(e.travel_allowance) || 0)) out.push({ employee_id: e.id, kind: 'travel_set', amount: Number(g.travel) || 0, epf_subject: false });
    if (Number(g.bonus)) out.push({ employee_id: e.id, kind: 'bonus', amount: Number(g.bonus), epf_subject: true });
    if (Number(g.ot)) out.push({ employee_id: e.id, kind: 'ot', amount: Number(g.ot), epf_subject: true });
    if (Number(g.allowance)) out.push({ employee_id: e.id, kind: 'allowance', amount: Number(g.allowance), epf_subject: true });
    (g.deductions || []).forEach((x) => { if (Number(x.amount)) out.push({ employee_id: e.id, kind: 'deduction', label: x.label || 'Other deduction', amount: Number(x.amount), epf_subject: false }); });
    if (Number(g.unpaid)) out.push({ employee_id: e.id, kind: 'unpaid_leave', amount: Number(g.unpaid), epf_subject: false });
    if (g.pcbSet != null) out.push({ employee_id: e.id, kind: 'pcb_set', amount: Number(g.pcbSet) || 0, epf_subject: false });
    if (linOn(g)) out.push({ employee_id: e.id, kind: 'lindung_set', amount: Number(g.linSet) || 0, epf_subject: false });
    if (g.skip) out.push({ employee_id: e.id, kind: 'skip', amount: 0, epf_subject: false });
  });
  return out;
}

/**
 * `hrFinalise()`'s rows — hros.html:4365. One entry per computed (skip-filtered) grid row, carrying the
 * eleven statutory figures the server recompute is checked against. Fed `gridAll().rows`, which is the
 * legacy's `HR.pay._rows`.
 */
export function finaliseRows(rows: PayRow[]): FinaliseRow[] {
  return rows.map((r) => {
    const q = r.p;
    return {
      employeeId: r.e.id, gross: q.gross, epfEe: q.epfEe, epfEr: q.epfEr, socsoEe: q.socsoEe,
      socsoEr: q.socsoEr, eisEe: q.eisEe, eisEr: q.eisEr, lindung: q.lindung, pcb: q.pcb,
      net: q.net, employerCost: q.employerCost,
    };
  });
}

export interface PayTotals {
  gross: number; epfEe: number; epfEr: number; socsoEe: number; socsoEr: number;
  eisEe: number; eisEr: number; lindung: number; pcb: number; net: number; cost: number;
}

/** The five checklist keys — hros.html:3995. */
export type HubKey = 'salary' | 'epf' | 'perkeso' | 'pcb' | 'xero';
export const HUB_KEYS: HubKey[] = ['salary', 'epf', 'perkeso', 'pcb', 'xero'];

/** `hrUobCfg()` — hros.html:3829. */
export interface UobCfg { acct?: string; cd?: string }

/* ─────────────────────────────────── the pure derivations ─────────────────────────────────── */

/**
 * `hrGridInit()` — hros.html:3709, moved across unchanged.
 *
 * Not part of the render: the route calls it once per period and keeps the result in state, so the
 * component stays a pure function of props. Exported so the parity test can build the grid the same
 * way the app does instead of hand-writing one.
 */
export function gridInit(data: PayData): Record<string, GridRow> {
  const emps = data.employees || [], adjs = data.adjustments || [];
  const grid: Record<string, GridRow> = {};
  emps.forEach((e) => {
    const mine = adjs.filter((a) => a.employee_id === e.id);
    const sumK = (k: string) => mine.filter((a) => a.kind === k).reduce((s, a) => s + Number(a.amount || 0), 0);
    // v225: same kind, split by whether it is statutory wages. `epf_subject` is undefined on rows
    // written before the split, and an undefined there meant EPF-subject — hence `!== false`, not `=== true`.
    const sumKe = (k: string, stat: boolean) => mine
      .filter((a) => a.kind === k && ((a.epf_subject !== false) === stat))
      .reduce((s, a) => s + Number(a.amount || 0), 0);
    const setK = (k: string) => { const f = mine.filter((a) => a.kind === k); return f.length ? Number(f[f.length - 1].amount) : null; };
    const bset = setK('basic_set'), aset = setK('allow_set'), tset = setK('travel_set');
    const deds = mine.filter((a) => a.kind === 'deduction').map((a) => ({ label: a.label || 'Other deduction', amount: Number(a.amount) || 0 }));
    // Part-timers (hourly/daily): auto-fill Basic from this month's clocked hours × rate unless the
    // admin set a manual basic override. Monthly staff keep their fixed basic_salary.
    const att = (data.attendance || {})[e.id] || {};
    let autoBasic: number | null = null;
    if (e.pay_type === 'hourly') autoBasic = Math.round((Number(att.hours) || 0) * (Number(e.hourly_rate) || 0) * 100) / 100;
    else if (e.pay_type === 'daily') autoBasic = Math.round((Number(att.days) || 0) * (Number(e.daily_rate) || 0) * 100) / 100;
    const baseVal = bset != null ? bset : (autoBasic != null ? autoBasic : Number(e.basic_salary || 0));
    grid[e.id] = {
      basic: baseVal, allow: aset != null ? aset : Number(e.fixed_allowance || 0),
      travel: tset != null ? tset : Number(e.travel_allowance || 0),
      bonus: sumK('bonus'), ot: sumK('ot'),
      allowance: sumKe('allowance', true), allowanceNs: sumKe('allowance', false), deductions: deds,
      unpaid: sumK('unpaid_leave'), pcbSet: setK('pcb_set'), linSet: setK('lindung_set'),
      skip: mine.some((a) => a.kind === 'skip'),
      _att: att, _autoBasic: autoBasic, _payType: String(e.pay_type || 'monthly'),
    };
  });
  return grid;
}

/** `hrDedTot()` — hros.html:3790. */
export function dedTot(g: Partial<GridRow> | undefined): number {
  return ((g && g.deductions) || []).reduce((s, x) => s + (Number(x.amount) || 0), 0);
}

/**
 * `hrGridRowCompute()` — hros.html:3727, moved across unchanged, INCLUDING the field whitelist and the
 * warning attached to it. The maths itself is `hrCompute` from payroll.js.
 */
export function gridRowCompute(
  e: PayEmployee, g: Partial<GridRow>, rates: unknown,
  period: { month: number; year: number }, ytd?: unknown,
): PayQuote {
  // ⚠️ This whitelist must carry EVERY employee field hrCompute reads. The backend recompute uses the
  // REAL employee row, so anything dropped here makes the two engines disagree and 409s the entire
  // company's payroll. citizen_status was missing once (v182) and was latent only because every member
  // of staff happened to be a citizen. tests/engine_parity_test.ts derives the required list from
  // hrCompute's own source, so the next field added to the engine fails the build instead of payroll.
  const synth = {
    basic_salary: Number(g.basic) || 0, fixed_allowance: Number(g.allow) || 0, travel_allowance: Number(g.travel) || 0,
    epf_eligible: e.epf_eligible, socso_eligible: e.socso_eligible, eis_eligible: e.eis_eligible,
    resident: e.resident, date_of_birth: e.date_of_birth, epf_ee_rate: e.epf_ee_rate,
    epf_er_rate: e.epf_er_rate, socso_category: e.socso_category, marital_status: e.marital_status,
    spouse_working: e.spouse_working, num_children: e.num_children, citizen_status: e.citizen_status,
    lindung24: e.lindung24,
    join_date: e.join_date, resign_date: e.resign_date,   // v155: needed for MTD service-month annualisation
  };
  const adj: Record<string, unknown>[] = [];
  if (Number(g.bonus)) adj.push({ kind: 'bonus', amount: Number(g.bonus), epf_subject: true });
  if (Number(g.ot)) adj.push({ kind: 'ot', amount: Number(g.ot), epf_subject: true });
  if (Number(g.allowance)) adj.push({ kind: 'allowance', amount: Number(g.allowance), epf_subject: true });
  if (Number(g.allowanceNs)) adj.push({ kind: 'allowance', amount: Number(g.allowanceNs), epf_subject: false });
  const dt = dedTot(g); if (dt) adj.push({ kind: 'deduction', amount: dt, epf_subject: false });
  if (Number(g.unpaid)) adj.push({ kind: 'unpaid_leave', amount: Number(g.unpaid), epf_subject: false });
  // v195: blank = let the engine compute. 0 is a REAL override (some staff genuinely have nil MTD), so
  // this must test for null/'' — not falsiness.
  if (g.pcbSet != null && (g.pcbSet as unknown) !== '') adj.push({ kind: 'pcb_set', amount: Number(g.pcbSet) || 0, epf_subject: false });
  if (linOn(g)) adj.push({ kind: 'lindung_set', amount: Number(g.linSet) || 0, epf_subject: false });
  return hrCompute(synth, rates, adj, period, (ytd as Record<string, unknown> | undefined)) as PayQuote;
}

/**
 * `hrGridAll()` — hros.html:3749, moved across unchanged.
 *
 * v205: `skip` takes somebody out of THIS month's run without touching their record. Skipped rows are
 * dropped here and drawn separately by the component, so an exclusion is visible rather than silent.
 */
export function gridAll(
  data: PayData, grid: Record<string, GridRow>, period: { month: number; year: number },
): { rows: PayRow[]; tot: PayTotals } {
  const emps = (data.employees || []).filter((e) => !((grid[e.id] || ({} as GridRow)).skip));
  const rows: PayRow[] = [];
  const tot: PayTotals = { gross: 0, epfEe: 0, epfEr: 0, socsoEe: 0, socsoEr: 0, eisEe: 0, eisEr: 0, lindung: 0, pcb: 0, net: 0, cost: 0 };
  emps.forEach((e) => {
    const g = grid[e.id] || ({} as GridRow);
    const q = gridRowCompute(e, g, data.rates, period, (data.ytd || {})[e.id]);
    const eff = Object.assign({}, e, { basic_salary: Number(g.basic) || 0, fixed_allowance: Number(g.allow) || 0, travel_allowance: Number(g.travel) || 0 });
    const d = {
      basic: Number(g.basic) || 0, allow: Number(g.allow) || 0, travel: Number(g.travel) || 0, bonus: Number(g.bonus) || 0,
      ot: Number(g.ot) || 0, allowance: Number(g.allowance) || 0,
      allowanceNs: Number(g.allowanceNs) || 0,
      deductions: (g.deductions || []).slice(), deduction: dedTot(g), unpaid: Number(g.unpaid) || 0,
    };
    rows.push({ e: eff, p: q, d });
    tot.gross += q.gross; tot.epfEe += q.epfEe; tot.epfEr += q.epfEr;
    tot.socsoEe += q.socsoEe; tot.socsoEr += q.socsoEr; tot.eisEe += q.eisEe; tot.eisEr += q.eisEr;
    tot.lindung += (q.lindung || 0); tot.pcb += q.pcb; tot.net += q.net; tot.cost += q.employerCost;
  });
  return { rows, tot };
}

/**
 * `hrDueInfo()` — hros.html:3831, with the clock read turned into an argument.
 *
 * The legacy body calls `new Date()` for "28 days left". Handed the date instead, so the same instant
 * the golden was captured under can be handed to the test and the real one to the route.
 */
export function dueInfo(month: number, year: number, now: Date): { txt: string; col: string } {
  const due = new Date(year, month, 15);
  // v224: "today" is MALAYSIAN — the EPF/SOCSO deadline is a Malaysian date, and the machine's zone made
  // the countdown a day out west of Greenwich. `due` stays a LOCAL midnight and so does `t`, so the
  // subtraction is still a whole number of days in every zone. hros.html:3831.
  const my = mytYMD(now)!;
  const t = new Date(my.year, my.month - 1, my.day);
  const days = Math.round((due.getTime() - t.getTime()) / 86400000);
  const nm = month === 12 ? 1 : month + 1, ny = month === 12 ? year + 1 : year;
  const col = days < 0 ? 'var(--coral-soft)' : (days <= 7 ? 'var(--amber)' : 'var(--muted)');
  return {
    txt: 'due 15 ' + HR_MONTHS[nm] + ' ' + ny + (days < 0 ? (' · OVERDUE ' + (-days) + 'd') : (' · ' + days + ' day' + (days === 1 ? '' : 's') + ' left')),
    col,
  };
}

export interface GridStateChip { text: string; cls: string; tip: string }

/**
 * `hrGridStateHtml()` — hros.html:4300, returning the three values rather than a string.
 *
 * Its `fmt()` is `toLocaleDateString`/`toLocaleTimeString`, which is why this is not inside the
 * component: the goldens were captured under tests/render_harness.ts's UTC override, and vitest runs in
 * the machine's zone. The golden's state (`run === null`, nothing typed) reaches none of the formatted
 * branches, but a later screen state would, so the formatting stays somewhere a test can pin it.
 */
export function gridState(run: PayRun | null | undefined, dirty: boolean): GridStateChip {
  const fin = !!run && run.status === 'finalised';
  const fmt = (t: string | null | undefined) => {
    if (!t) return '';
    const d = new Date(t);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' ' +
      d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  };
  if (dirty) return { text: '● Unsaved changes', cls: 'pill-amber', tip: 'These figures are only in this browser. Save entries to keep them.' };
  if (fin && run) {
    // Entries edited after the payslips were written: the payslips no longer match the entries.
    const stale = !!run.entries_saved_at && !!run.finalised_at && (new Date(run.entries_saved_at) > new Date(run.finalised_at));
    if (stale) {
      return {
        text: '⚠ Edited after finalising', cls: 'pill-amber',
        tip: 'Entries were saved at ' + fmt(run.entries_saved_at) + ', after this month was finalised at ' +
          fmt(run.finalised_at) + '. The payslips still show the OLD figures — re-finalise to update them.',
      };
    }
    return { text: '✓ Finalised' + (run.finalised_at ? (' · ' + fmt(run.finalised_at)) : ''), cls: 'pill-green', tip: 'Payslips are written for this month.' };
  }
  if (run && run.entries_saved_at) return { text: 'Draft saved · ' + fmt(run.entries_saved_at), cls: 'pill-blue', tip: 'Entries are saved. Nothing is final until you finalise.' };
  return { text: 'Draft — not saved yet', cls: '', tip: 'Nothing has been saved for this month yet.' };
}

/* ───────────────────────────────────────── the component ───────────────────────────────────────── */

/**
 * `M()` — hros.html:1268. The parameter is widened to match the legacy, which is called with nulls
 * all through hros.html: the body already coerces (`Number(n) || 0`), so narrowing the type only
 * pushed a second `Number(x) || 0` onto every caller reading a nullable column.
 */
function M(n: number | null | undefined): string {
  return 'RM ' + (Number(n) || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/* ─────────────── ⚙️ Rates / 🏢 Company / 🆔 Statutory numbers — the three record editors ─────────────── */

/** `hr_statutory_rates.rates` — `cfg` at hros.html:4035, and what `hrCompute` reads. */
export interface RatesCfg {
  epf?: { eeRate?: number | null; erRateLow?: number | null; erRateHigh?: number | null; threshold?: number | null; erSenior?: number | null; eeSenior?: number | null };
  socso?: { eeRate?: number | null; erRate?: number | null; erRate2?: number | null; ceiling?: number | null };
  eis?: { eeRate?: number | null; erRate?: number | null; ceiling?: number | null };
  reliefPersonal?: number | null;
  reliefSpouse?: number | null;
  reliefChild?: number | null;
  reliefEpfMax?: number | null;
  [k: string]: unknown;
}

/** `HR_EMP_EDIT` — hros.html:4083. The working copy of `hr_employer_info` while the panel is open. */
export interface EmployerEdit {
  name: string;
  reg_no: string;
  doc_code: string;
  employer_no: string;
  epf_employer_no: string;
  socso_employer_no: string;
  address: string;
  phone: string;
  email: string;
  /** A data URI, or null for "no logo". `null` is what CLEARS it server-side (hr.ts:2768). */
  logo: string | null;
}

/** One row of `HR_STATIDS.rows` — hros.html:3891. The four field names are the POST's contract. */
export interface StatIdRow {
  id: string;
  emp_no: string;
  name: string;
  ic: string;
  epfNo: string;
  socsoNo: string;
  taxNo: string;
}

/** Which of a stat-ids row's four numbers a cell edits. */
export type StatIdField = 'ic' | 'epfNo' | 'socsoNo' | 'taxNo';

/** `HR_STATIDS` — hros.html:3885. `null` is the panel CLOSED, which is every golden's state. */
export interface StatIdsState { loading?: boolean; rows: StatIdRow[] | null }

/** `HR_TP1_CATS` — hros.html:3839. The relief categories LHDN's TP1 form lists. */
export const HR_TP1_CATS: [string, string][] = [
  ['lifestyle', 'Lifestyle'], ['medical', 'Medical (self/spouse/child)'], ['education', 'Education fees (self)'],
  ['insurance_life', 'Life insurance / takaful'], ['insurance_medical', 'Medical & education insurance'],
  ['sspn', 'SSPN net deposit'], ['childcare', 'Childcare / kindergarten fees'], ['disabled_person', 'Disabled individual'],
  ['disabled_spouse', 'Disabled spouse'], ['parent_medical', 'Parent medical / care'], ['donation', 'Approved donation'],
  ['other', 'Other declared relief'],
];

/** One declared relief line — `HR_TP1.lines`, hros.html:3843. */
export interface Tp1Line { category: string; amount: number; note: string }

/** `HR_TP1` — hros.html:3843. `null` is the panel CLOSED, which is every golden's state. */
export interface Tp1State {
  year: number;
  empId: string | null;
  lines: Tp1Line[];
  effMonth: number;
  note: string;
  loading?: boolean;
  /** `HR.pay.data.employees` — the picker's options. Everyone, including anyone skipped this month. */
  employees: PayEmployee[];
}

/** One member of the ZIP `hrSubmitAll()` builds — `HR.submitPack.items`, hros.html:4675. */
export interface SubmitPackItem {
  key: HubKey;
  label: string;
  file: { name: string; count: number; total: number };
}

/** `HR.submitPack` — hros.html:4675. `null` until Submit all has run, which is every golden's state. */
export interface SubmitPack { per: string; items: SubmitPackItem[] }

/** One row of `hr_payroll_runs_list` — the process list, hros.html's `hrRunsPanel()`. */
export interface PayrollRun {
  period_month: number;
  period_year: number;
  status?: string | null;
  employees?: number | null;
  gross?: number | null; net?: number | null;
  epf?: number | null; socso?: number | null; eis?: number | null; pcb?: number | null;
  entries_saved_at?: string | null;
  finalised_at?: string | null;
  posted_at?: string | null;
  xero_journal_id?: string | null;
}

/** The grid cells `hrGCell()` draws — hros.html:4081. */
export type CellField = 'basic' | 'allow' | 'bonus' | 'ot' | 'allowance' | 'allowanceNs' | 'travel' | 'unpaid';

/** The raw-csv exports — hros.html:4053. */
export type StatFile = 'epf' | 'socso' | 'eis' | 'pcb';

export interface HrPayrollProps {
  /** `hrCompanyName()` — hros.html:4445. Chrome, so it is passed in rather than resolved here. */
  companyName: string;
  month: number;
  year: number;
  /** `HR.pay.grid` — the typed figures. */
  grid: Record<string, GridRow>;
  /** `hrGridAll()`'s output. */
  rows: PayRow[];
  tot: PayTotals;
  /** Employees `hrGridAll()` dropped because they are skipped this month — hros.html:4086. */
  skipped: PayEmployee[];
  /** `hrGridLocked()` — hros.html:3766. A finalised month with the editor closed. */
  locked: boolean;
  /** `!!p.data.run && p.data.run.status === 'finalised'` — hros.html:4076. */
  finalised: boolean;
  /** `p.data.run.id` — what `hrPostXero()` posts against, once the month is finalised. */
  runId?: string | null;
  /** `hrGridStateHtml()`'s chip — hros.html:4300. */
  state: GridStateChip;
  /** v231: HR.pay.dirty. Drives which of Save / Finalise is the primary button — see the wrapper below. */
  dirty?: boolean;
  /** `hrHubGet()` — hros.html:3827. localStorage, so it is read by the route. */
  ticks: Partial<Record<HubKey, boolean>>;
  /** `hrUobCfg()` — hros.html:3829. localStorage, so it is read by the route. */
  uob: UobCfg;
  /** `hrDueInfo()`'s output — hros.html:3831. */
  due: { txt: string; col: string };
  /** `HR_VIEWER` — hros.html:1374. A viewer sees the figures and none of the write controls. */
  viewer?: boolean;
  /** `HR.pay.dedEmp` — whose deduction panel is open, if any. */
  dedEmp?: string | null;
  /** `HR.pay.rowMenu` — whose ⋯ menu is open, if any. */
  rowMenu?: string | null;
  /** `todayLocalISO()` — the default in the row menu's resign-date field. */
  today?: string;
  /** `HR_TP1` — hros.html:3843. `null` when the panel is closed. */
  tp1?: Tp1State | null;
  /** `HR.pay.showRates ? HR.pay.data.rates : null` — hros.html:4098. `null` is the panel closed. */
  rates?: RatesCfg | null;
  /** `HR.pay.showEmployer ? HR_EMP_EDIT : null` — hros.html:4099. `null` is the panel closed. */
  employer?: EmployerEdit | null;
  /** The company record is fetched when the panel opens (the legacy already holds it in `HR.data`). */
  employerLoading?: boolean;
  /** `HR_STATIDS` — hros.html:3885. `null` is the panel closed. */
  statIds?: StatIdsState | null;
  /** In-flight flags for the three saves — `hrOnce()` (hros.html:4167), which React does inline. */
  savingRates?: boolean;
  savingEmployer?: boolean;
  savingStatIds?: boolean;
  /** `HR.submitPack` — hros.html:4675. `null` until Submit all has built the ZIP. */
  submitPack?: SubmitPack | null;
  /** `HR.pay.runs` — `hr_payroll_runs_list`. `null` while the read is in flight; `[]` renders nothing. */
  runs?: PayrollRun[] | null;
  /** `HR.pay.runsOpen` — hros.html's `hrRunsPanel()`. The golden was captured collapsed. */
  runsOpen?: boolean;

  onPickPeriod: () => void;
  onRunsToggle: () => void;
  onRunOpen: (month: number, year: number) => void;
  onRatesToggle: () => void;
  onRatesSave: () => void;
  onEmployerToggle: () => void;
  onEmployerLogoPick: (f: File | null) => void;
  onEmployerLogoClear: () => void;
  onEmployerSave: () => void;
  onStatIdsOpen: () => void;
  onStatIdsClose: () => void;
  onStatIdsCell: (id: string, field: StatIdField, v: string) => void;
  onStatIdsSave: () => void;
  onGridSave: () => void;
  onFinalise: () => void;
  onEditFinalised: () => void;
  onRowMenu: (empId: string) => void;
  onCell: (empId: string, field: CellField, v: string) => void;
  onPcbCell: (empId: string, v: string) => void;
  onPcbAuto: (empId: string) => void;
  /** `hrGridLinCell()` / `hrGridLinAuto()` — the LINDUNG 24 override, PCB's twin. */
  onLinCell?: (empId: string, v: string) => void;
  onLinAuto?: (empId: string) => void;
  onDedOpen: (empId: string) => void;
  onDedAdd: (empId: string, label?: string) => void;
  onDedDel: (empId: string, i: number) => void;
  onDedLabel: (empId: string, i: number, v: string) => void;
  onDedAmt: (empId: string, i: number, v: string) => void;
  onSkip: (empId: string, on: boolean) => void;
  onResign: (empId: string) => void;
  onEmpDelete: (empId: string) => void;
  onSubmitAll: () => void;
  onUobSave: () => void;
  onExpBank: (bank: string) => void;
  onExpGiro: () => void;
  onExpKwsp: () => void;
  onExpAssist: () => void;
  onExpCp39: () => void;
  onPostXero: (runId: string) => void;
  onExpSummary: () => void;
  onExpPayslips: () => void;
  onEmailAll: () => void;
  onExpStatutory: (f: StatFile) => void;
  onHubTick: (k: HubKey, on: boolean) => void;
  onTp1Open?: () => void;
  onTp1Close?: () => void;
  onTp1Pick?: (empId: string) => void;
  onTp1Line?: (i: number, field: keyof Tp1Line, v: string) => void;
  onTp1Add?: () => void;
  onTp1Del?: (i: number) => void;
  onTp1EffMonth?: (m: string) => void;
  onTp1Note?: (v: string) => void;
  onTp1Save?: () => void;
}

/* The inline styles, verbatim from the legacy strings. Property ORDER is preserved — React serialises a
 * style object in insertion order, and the golden holds the legacy order. */

const PERIOD_SELECT: CSSProperties = {
  padding: '7px', background: 'var(--panel-2)', border: '1px solid var(--border)',
  borderRadius: '6px', color: 'var(--text)',
};
const CELL: CSSProperties = {
  width: '74px', padding: '4px 6px', background: 'var(--panel-2)', border: '1px solid var(--border)',
  borderRadius: '5px', color: 'var(--text)', fontSize: '11.5px', textAlign: 'right',
};
const CELL_LOCKED: CSSProperties = { ...CELL, opacity: '.6', cursor: 'not-allowed' };
const ROW_MENU_BTN = (on: boolean): CSSProperties => ({
  background: 'none', border: 'none', color: on ? 'var(--coral)' : 'var(--muted)',
  cursor: 'pointer', fontSize: '14px', lineHeight: '1', padding: '0 2px',
});
const GRP_TH: CSSProperties = {
  textAlign: 'center', borderBottom: '1px solid var(--border)', paddingBottom: '3px',
};
const HUB_SEC: CSSProperties = {
  display: 'grid', gridTemplateColumns: 'minmax(200px,1.1fr) minmax(240px,1.7fr) auto', gap: '10px',
  alignItems: 'start', padding: '12px 2px', borderBottom: '1px solid var(--border)',
};
const HUB_BTNS: CSSProperties = { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' };
const HUB_PATH: CSSProperties = { fontSize: '10.5px', marginTop: '5px', lineHeight: '1.55' };
const HUB_CHECK_LABEL: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', color: 'var(--muted)',
  cursor: 'pointer', whiteSpace: 'nowrap',
};
const UOB_INPUT: CSSProperties = {
  padding: '6px 8px', background: 'var(--panel-2)', border: '1px solid var(--border)',
  borderRadius: '6px', color: 'var(--text)', fontSize: '12px',
};

const MON = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * `dt()` inside `hrRunsPanel()` — a BARE `toLocaleDateString`, no locale and no `timeZone`, mirrored
 * rather than improved. Adding `Asia/Kuala_Lumpur` here is the finding `finance.calendar` records: it
 * passes every output assertion on this fleet (UTC+8) while making the two renderers disagree about
 * what day a payroll run was saved. These are INSTANTS being displayed — the BARE kind in
 * web/tests/timezone-audit.test.tsx.
 */
function runDate(sv?: string | null) {
  if (!sv) return <span className="muted">—</span>;
  const d = new Date(sv);
  if (isNaN(d.getTime())) return <span className="muted">—</span>;
  return <>{d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: '2-digit' })}</>;
}

/**
 * `hrRunsPanel()` — the process list AutoCount opens on. The month picker above could only answer
 * "show me this month"; a month saved but never finalised looked exactly like a month nobody had
 * touched. `runs === null` is the in-flight read and renders NOTHING, which is what the legacy does
 * — the route kicks the load and repaints.
 *
 * Two states, and only the COLLAPSED one is in `tests/golden/hr.payroll.html`. The expanded table is
 * its own surface (`hr.payroll_runs`), so it is mirrored here from the legacy source and diffed
 * there rather than by this screen's parity test.
 */
function RunsPanel({ p }: { p: HrPayrollProps }) {
  const runs = p.runs;
  if (runs === null || runs === undefined) return null;
  if (!runs.length) return null;
  const fin = runs.filter((r) => r.status === 'finalised').length;
  const draft = runs.length - fin;
  const hd = (
    <div className="panel-hd" style={{ cursor: 'pointer' }} onClick={() => p.onRunsToggle()}>
      <h3>📋 All payroll runs</h3>
      <span className="muted" style={{ fontSize: '11.5px' }}>
        {runs.length + ' run' + (runs.length === 1 ? '' : 's') + ' · ' + fin + ' finalised'}
        {draft ? <> · <span style={{ color: 'var(--amber)' }}>{draft + ' draft'}</span></> : null}
        {' '}<span style={{ opacity: '.6' }}>{p.runsOpen ? '▲' : '▼'}</span>
      </span>
    </div>
  );
  if (!p.runsOpen) return <div className="panel" style={{ marginBottom: '14px' }}>{hd}</div>;
  return (
    <div className="panel" style={{ marginBottom: '14px' }}>
      {hd}
      <div className="tbl-wrap">
        <table className="bigtable" style={{ fontSize: '12px' }}>
          <thead>
            <tr>
              <th>Period</th><th className="amt">Staff</th><th>Status</th>
              <th className="amt">Gross</th><th className="amt">Net pay</th>
              <th className="amt" title="Employee + employer">EPF</th>
              <th className="amt" title="Employee + employer + LINDUNG 24">SOCSO</th>
              <th className="amt" title="Employee + employer">EIS</th><th className="amt">PCB</th>
              <th>Saved</th><th>Finalised</th><th>Posted</th><th></th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => {
              const cur = Number(r.period_month) === Number(p.month) && Number(r.period_year) === Number(p.year);
              return (
                <tr key={r.period_year + '-' + r.period_month} style={cur ? { background: 'var(--panel-2)' } : undefined}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <b>{MON[Number(r.period_month) || 0] + ' ' + String(r.period_year)}</b>
                    {cur ? <> <span className="muted" style={{ fontSize: '10px' }}>· open</span></> : null}
                  </td>
                  <td className="amt">{r.employees || 0}</td>
                  <td>{r.status === 'finalised'
                    ? <span className="pill pill-green" style={{ fontSize: '10px' }}>✓ Finalised</span>
                    : <span className="pill pill-amber" style={{ fontSize: '10px' }}>● Draft</span>}</td>
                  <td className="amt">{M(r.gross)}</td>
                  <td className="amt" style={{ fontWeight: '700', color: 'var(--green-soft)' }}>{M(r.net)}</td>
                  <td className="amt">{M(r.epf)}</td>
                  <td className="amt">{M(r.socso)}</td>
                  <td className="amt">{M(r.eis)}</td>
                  <td className="amt">{M(r.pcb)}</td>
                  <td className="muted" style={{ fontSize: '11px' }}>{runDate(r.entries_saved_at)}</td>
                  <td className="muted" style={{ fontSize: '11px' }}>{runDate(r.finalised_at)}</td>
                  <td className="muted" style={{ fontSize: '11px' }}>{r.xero_journal_id ? runDate(r.posted_at) : <span className="muted">—</span>}</td>
                  <td><button className="btn xs" onClick={() => p.onRunOpen(Number(r.period_month), Number(r.period_year))}>Open</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** `onfocus="this.select()"` — hros.html:3768. The browser selecting the field's own text. */
const selectAll = (e: FocusEvent<HTMLInputElement>) => e.target.select?.();

const val = (e: { target: EventTarget }) => (e.target as HTMLInputElement).value;

export default function HrPayroll(p: HrPayrollProps) {
  const rw = <T,>(node: T): T | null => (p.viewer ? null : node);   // `hrRW()` — hros.html:1374
  const period = HR_MONTHS[p.month] + ' ' + p.year;
  const years = [p.year - 1, p.year, p.year + 1];

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-eyebrow">Payroll</div>
          <h2 className="page-title">Payroll</h2>
          <div className="page-sub">Run monthly payroll, statutory files &amp; payslips</div>
        </div>
        <div className="page-meta">
          <span className="page-chip"><span className="dot"></span>{p.companyName}</span>
        </div>
      </div>

      {/* the period picker — hros.html:4059. The two selects carry no handler in the legacy screen
          either: `hrPickPeriod()` reads them by id when Load is clicked. */}
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap' }}>
        <select id="hr_pm" defaultValue={String(p.month)} style={PERIOD_SELECT}>
          {HR_MONTHS.slice(1).map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
        </select>
        <select id="hr_py" defaultValue={String(p.year)} style={PERIOD_SELECT}>
          {years.map((y) => <option key={y} value={String(y)}>{y}</option>)}
        </select>
        <button className="btn sm" onClick={() => p.onPickPeriod()}>Load</button>
      </div>

      {/* `return picker+hrRunsPanel()+employerPanel+ratesPanel+table+…` — hros.html:4204, in that
          order. The runs panel comes FIRST: it is the process list an operator picks a month from,
          so putting it under the two record editors would bury the thing the screen opens for. */}
      <RunsPanel p={p} />
      <EmployerPanel p={p} />
      <RatesPanel p={p} />

      {/* the grid — hros.html:4105 */}
      <div className="panel">
        <div className="panel-hd">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {'Payroll grid — ' + period}
            <span id="hr_paystate" className={'pill ' + p.state.cls} style={{ fontSize: '10px', fontWeight: '600' }} title={p.state.tip}>{p.state.text}</span>
          </h3>
          <span style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {rw(<button className="btn sm" onClick={() => p.onEmployerToggle()} title="Company details + logo (printed on payslips, forms, year-end)">🏢 Company</button>)}
            <button className="btn sm" onClick={() => p.onRatesToggle()} title="View / edit statutory rates">⚙️ Rates</button>
            {/* v181: once finalised the grid is READ-ONLY until the operator deliberately unlocks it.
                v231: the `hr_payact` wrapper is the legacy's repaint target — hrGridStatePaint() writes
                the buttons into it in place, because a full hrRender() while typing would tear down the
                cell being edited. React re-renders anyway and needs no such hook, but the id is part of
                the markup the golden holds, so it is mirrored. */}
            <span id="hr_payact">{p.locked
              ? rw(<button className="btn sm" onClick={() => p.onEditFinalised()} title="Payslips are already written for this month. Unlock to change the entries; you must re-finalise afterwards for the payslips to match.">✏️ Edit entries</button>)
              // v231: while there are UNSAVED changes the primary (coral) button used to be Finalise —
              // the one action guaranteed to refuse, because it stops on `dirty`. The emphasis now
              // follows the action that can succeed, and Finalise says why in its tooltip.
              : p.dirty
                ? rw(<>
                    <button className="btn p sm" onClick={() => p.onGridSave()}>💾 Save entries</button>
                    <button className="btn sm" onClick={() => p.onFinalise()} title="Save your entries first — the figures on screen are not stored yet.">{p.finalised ? 'Re-finalise' : 'Finalise payroll'}</button>
                  </>)
                : rw(<>
                    <button className="btn sm" onClick={() => p.onGridSave()}>💾 Save entries</button>
                    <button className="btn p sm" onClick={() => p.onFinalise()}>{p.finalised ? 'Re-finalise' : 'Finalise payroll'}</button>
                  </>)}</span>
          </span>
        </div>
        {p.locked
          ? <div className="muted" style={{ fontSize: '11.5px', padding: '0 2px 8px', color: 'var(--amber)' }}>This month is finalised — payslips are written, so the entries are locked. Click <b>✏️ Edit entries</b> to change them, then re-finalise so the payslips match.</div>
          : null}
        <div className="muted" style={{ fontSize: '11px', padding: '0 2px 8px' }}>Type in any white cell — Gross / EPF / SOCSO / EIS / PCB / Net recalculate live using the Malaysian statutory tables. Basic, Allow &amp; Travel allow pre-fill from each profile. <b>Allow</b> is statutory wages (EPF / SOCSO / EIS, fully taxed); <b>Travel allow</b> is not — no EPF / SOCSO / EIS, and only the part above RM6,000 a year is taxed. Bonus / OT / Extra allow are EPF-subject earnings; <b>Unpaid</b> lowers the wage (so it reduces statutory too); <b>Deduct</b> reduces net only. <b>PCB is editable</b> — it calculates from the MTD tables, and typing over it pins the real figure for this month (turns amber; ↺ goes back to auto). Each employee&#39;s EPF rate / SOCSO category / age rules come from their profile.</div>
        <div className="tbl-wrap">
          <table className="bigtable pay-grid" style={{ fontSize: '12px' }}>
            <thead>
              <tr style={{ fontSize: '10px', textTransform: 'uppercase', letterSpacing: '.03em' }}>
                <th></th>
                <th colSpan={7} className="muted" style={GRP_TH}>Earnings (RM)</th>
                <th colSpan={2} className="muted" style={GRP_TH}>Deductions (RM)</th>
                <th colSpan={7} className="muted" style={{ textAlign: 'center', borderBottom: '1px solid var(--coral-soft)', paddingBottom: '3px', color: 'var(--coral)' }}>Statutory · auto-calculated</th>
              </tr>
              <tr>
                <th>Employee</th>
                <th className="amt">Basic</th>
                <th className="amt" title="Fixed allowance — pre-filled from the employee profile. It IS statutory wages: EPF, SOCSO and EIS are charged on it, and it is fully taxable for PCB.">Allow<div style={{ fontSize: '9px', fontWeight: '400', textTransform: 'none', letterSpacing: '0', color: 'var(--muted)' }}>EPF · SOCSO · PCB</div></th>
                <th className="amt">Bonus</th>
                <th className="amt">OT</th>
                <th className="amt" title="Ad-hoc allowance that IS statutory wages — EPF, SOCSO and EIS are charged on it.">Extra allow<div style={{ fontSize: '9px', fontWeight: '400', textTransform: 'none', letterSpacing: '0', color: 'var(--muted)' }}>EPF · SOCSO · PCB</div></th>
                <th className="amt" title="Ad-hoc allowance that is NOT statutory wages: it reaches gross pay, but no EPF, SOCSO or EIS. Reimbursed claims are the usual case. NOTE: it is currently left out of the PCB base too — correct for a reimbursement, but NOT for commission, which LHDN taxes. Put taxable commission in Extra allow until the two flags are separated.">Non-EPF allow<div style={{ fontSize: '9px', fontWeight: '400', textTransform: 'none', letterSpacing: '0', color: 'var(--muted)' }}>No EPF/SOCSO/PCB</div></th>
                <th className="amt" title="Travel allowance — pre-filled from the employee profile; type over it for this month only. No EPF, SOCSO or EIS. PCB: the first RM6,000 a year is exempt (LHDN, official-duty travel / petrol / toll); only the excess is taxed.">Travel allow<div style={{ fontSize: '9px', fontWeight: '400', textTransform: 'none', letterSpacing: '0', color: 'var(--muted)' }}>No EPF/SOCSO · PCB-free ≤ RM6k/yr</div></th>
                <th className="amt">Deduct</th>
                <th className="amt">Unpaid</th>
                <th className="amt">Gross</th>
                <th className="amt">EPF</th>
                <th className="amt">SOCSO</th>
                <th className="amt">EIS</th>
                <th className="amt" title="PERKESO LINDUNG 24 Jam (SKBBK) — employee-only, since 1 Jun 2026. Type over it to set the real figure for this month">LIND24 <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>✎</span></th>
                <th className="amt" title="Calculated from the MTD tables — type over it to set the real figure for this month">PCB <span style={{ fontWeight: '400', textTransform: 'none', letterSpacing: '0' }}>✎</span></th>
                <th className="amt">Net</th>
              </tr>
            </thead>
            <tbody>
              {p.rows.map((r) => <GridTr key={r.e.id} p={p} r={r} />)}
              {/* Skipped staff are out of `rows`, so they get their own greyed rows — hros.html:4087.
                  An exclusion you cannot see is one you forget you made. NOT in the golden. */}
              {p.skipped.map((e) => (
                <tr key={e.id} style={{ opacity: '.55' }}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: '6px' }}>
                      <RowMenuBtn p={p} id={e.id} />
                      <span><b>{e.emp_no}</b> {e.name}<div style={{ fontSize: '9.5px', marginTop: '1px', color: 'var(--amber)' }}>Skipped — no payslip this month</div></span>
                    </span>
                  </td>
                  <td colSpan={15} className="muted" style={{ fontSize: '11px' }}>Not in this run. {rw(<button className="btn xs" onClick={() => p.onSkip(e.id, false)}>Include</button>)}</td>
                </tr>
              ))}
              <tr style={{ fontWeight: '700', borderTop: '2px solid var(--border)' }}>
                <td>{'Total (' + p.rows.length + (p.skipped.length ? (' · ' + p.skipped.length + ' skipped') : '') + ')'}</td>
                <td colSpan={9} className="muted" style={{ fontSize: '11px', fontWeight: '400', textAlign: 'right' }}>variable items →</td>
                <td className="amt" id="t_g">{M(p.tot.gross)}</td>
                <td className="amt" id="t_epf">{M(p.tot.epfEe)}</td>
                <td className="amt" id="t_soc">{M(p.tot.socsoEe)}</td>
                <td className="amt" id="t_eis">{M(p.tot.eisEe)}</td>
                <td className="amt" id="t_lin">{M(p.tot.lindung)}</td>
                <td className="amt" id="t_pcb">{M(p.tot.pcb)}</td>
                <td className="amt" style={{ color: 'var(--green-soft)' }} id="t_net">{M(p.tot.net)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* `hrPaySumHtml()` — hros.html:3819. v196: PERKESO is billed the Second-Schedule contribution AND
          LINDUNG 24 together; leaving lindung out understates what has to be paid over. */}
      <div id="hr_paysum" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: '10px', marginTop: '14px' }}>
        {([
          ['EPF (KWSP) payable', p.tot.epfEe + p.tot.epfEr],
          ['SOCSO (PERKESO) payable', p.tot.socsoEe + p.tot.lindung + p.tot.socsoEr],
          ['EIS payable', p.tot.eisEe + p.tot.eisEr],
          ['PCB (LHDN) payable', p.tot.pcb],
          ['Employer total cost', p.tot.cost],
        ] as [string, number][]).map(([label, amt]) => (
          <div key={label} className="panel" style={{ padding: '12px', margin: '0' }}>
            <div className="muted" style={{ fontSize: '11px' }}>{label}</div>
            <div style={{ fontSize: '16px', fontWeight: '700', marginTop: '2px' }}>{M(amt)}</div>
          </div>
        ))}
      </div>

      <PayHub p={p} period={period} />

      {/* NOT in the golden: both panels are closed when it is captured. */}
      {p.dedEmp ? <DedPanel p={p} empId={p.dedEmp} /> : null}
      {p.rowMenu ? <RowMenuPanel p={p} empId={p.rowMenu} /> : null}
    </>
  );
}

/** `hrGRowMenuBtn()` — hros.html:4243. */
function RowMenuBtn({ p, id }: { p: HrPayrollProps; id: string }) {
  if (p.locked) return null;
  return (
    <button onClick={() => p.onRowMenu(id)} title="Skip this month, mark resigned, or delete" style={ROW_MENU_BTN(p.rowMenu === id)}>⋯</button>
  );
}

/** `hrGCell()` — hros.html:3768. */
function Cell({ p, id, field }: { p: HrPayrollProps; id: string; field: CellField }) {
  const g = p.grid[id] || ({} as GridRow);
  return (
    <input
      type="number" step="0.01" value={Number(g[field]) || 0} disabled={p.locked || undefined}
      onInput={(e) => p.onCell(id, field, val(e))} onFocus={selectAll}
      style={p.locked ? CELL_LOCKED : CELL}
    />
  );
}

/**
 * `hrGPcbCell()` — hros.html:3781.
 *
 * v195: PCB is the one statutory figure the operator sometimes has to type in — a mid-year go-live will
 * not reconcile from first principles. Blank = computed; any entry is stored as a `pcb_set` adjustment
 * so the server recomputes to exactly the same number.
 * v205: this shipped showing the calculated figure as a PLACEHOLDER, which renders grey and clipped —
 * the one editable statutory column looked disabled. It shows a real value now.
 */
function PcbCell({ p, id, computed }: { p: HrPayrollProps; id: string; computed: number }) {
  const g = p.grid[id] || ({} as GridRow);
  const ov = pcbOn(g);
  const shown = (ov ? Number(g.pcbSet) : Number(computed) || 0).toFixed(2);
  const style: CSSProperties = {
    width: '92px', padding: '4px 6px', background: 'var(--panel-2)',
    border: '1px solid ' + (ov ? 'var(--amber)' : 'var(--border)'), borderRadius: '5px',
    color: ov ? 'var(--amber)' : 'var(--text)', fontSize: '11.5px', textAlign: 'right',
    fontWeight: ov ? '700' : '400',
    ...(p.locked ? { opacity: '.6', cursor: 'not-allowed' } : null),
  };
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', justifyContent: 'flex-end' }}>
      <input
        type="number" step="0.01" min="0" id={'pcb_' + id} value={shown} disabled={p.locked || undefined}
        onInput={(e) => p.onPcbCell(id, val(e))} onFocus={selectAll}
        title={ov ? 'Manual PCB for this month. ↺ goes back to the calculated figure.' : 'Calculated from the MTD tables. Type over it to set the real figure for this month.'}
        style={style}
      />
      {p.locked ? null : (
        <button
          id={'pcbu_' + id} onClick={() => p.onPcbAuto(id)} title="Back to the calculated figure"
          style={{ background: 'none', border: 'none', color: 'var(--amber)', cursor: 'pointer', fontSize: '12px', padding: '0 1px', lineHeight: '1', display: ov ? 'inline' : 'none' }}
        >↺</button>
      )}
    </span>
  );
}

/** `hrGLinCell()` — hros.html. The LINDUNG 24 override; same rules as PcbCell. */
function LinCell({ p, id, computed }: { p: HrPayrollProps; id: string; computed: number }) {
  const g = p.grid[id] || ({} as GridRow);
  const ov = linOn(g);
  const shown = (ov ? Number(g.linSet) : Number(computed) || 0).toFixed(2);
  const style: CSSProperties = {
    width: '76px', padding: '4px 6px', background: 'var(--panel-2)',
    border: '1px solid ' + (ov ? 'var(--amber)' : 'var(--border)'), borderRadius: '5px',
    color: ov ? 'var(--amber)' : 'var(--text)', fontSize: '11.5px', textAlign: 'right',
    fontWeight: ov ? '700' : '400',
    ...(p.locked ? { opacity: '.6', cursor: 'not-allowed' } : null),
  };
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', justifyContent: 'flex-end' }}>
      <input
        type="number" step="0.01" min="0" id={'lin_' + id} value={shown} disabled={p.locked || undefined}
        onInput={(e) => p.onLinCell && p.onLinCell(id, val(e))} onFocus={selectAll}
        title={ov ? 'Manual LINDUNG 24 for this month. ↺ goes back to the calculated figure.' : 'Calculated from the LINDUNG 24 table. Type over it to set the real figure for this month.'}
        style={style}
      />
      {p.locked ? null : (
        <button
          id={'linu_' + id} onClick={() => p.onLinAuto && p.onLinAuto(id)} title="Back to the calculated figure"
          style={{ background: 'none', border: 'none', color: 'var(--amber)', cursor: 'pointer', fontSize: '12px', padding: '0 1px', lineHeight: '1', display: ov ? 'inline' : 'none' }}
        >↺</button>
      )}
    </span>
  );
}

/** `hrGridLinOn()` — hros.html. Empty = calculated; anything else, including 0, is the real figure. */
export function linOn(g: Partial<GridRow> | undefined): boolean {
  return !!g && g.linSet != null && (g.linSet as unknown) !== '';
}

/** `hrGridPcbOn()` — hros.html:4228. */
export function pcbOn(g: Partial<GridRow> | undefined): boolean {
  return !!g && g.pcbSet != null && (g.pcbSet as unknown) !== '';
}

/** One employee row of the grid — hros.html:4078. */
function GridTr({ p, r }: { p: HrPayrollProps; r: PayRow }) {
  const e = r.e, q = r.p, id = e.id, mt = q._meta || {};
  const g = p.grid[id] || ({} as GridRow);
  const n = (g.deductions || []).filter((x) => Number(x.amount)).length;
  const dedOpen = p.dedEmp === id;
  const amt = (cellId: string, v: number, style?: CSSProperties) => (
    <td className="amt" style={style} id={cellId}>{M(v)}</td>
  );
  return (
    <tr>
      <td style={{ whiteSpace: 'nowrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: '6px' }}>
          <RowMenuBtn p={p} id={id} />
          <span>
            <b>{e.emp_no}</b> {e.name}
            <div className="muted" style={{ fontSize: '9.5px', marginTop: '1px' }}>
              {'EPF ' + Math.round((mt.epfEeRate || 0) * 1000) / 10 + '% · SOC C' + (mt.socsoCat || 1)}
              {mt.senior ? <> · <span style={{ color: 'var(--amber)' }}>60+</span></> : null}
              {e.resident === false ? <> · <span style={{ color: 'var(--amber)' }}>non-res</span></> : null}
            </div>
          </span>
        </span>
      </td>
      <td><Cell p={p} id={id} field="basic" /></td>
      <td><Cell p={p} id={id} field="allow" /></td>
      <td><Cell p={p} id={id} field="bonus" /></td>
      <td><Cell p={p} id={id} field="ot" /></td>
      <td><Cell p={p} id={id} field="allowance" /></td>
      <td><Cell p={p} id={id} field="allowanceNs" /></td>
      <td><Cell p={p} id={id} field="travel" /></td>
      {/* `hrDedCell()` — hros.html:3791 */}
      <td>
        <button className="btn xs" id={'ded_' + id} onClick={() => p.onDedOpen(id)} title="Itemise deductions" style={dedOpen ? { minWidth: '74px', borderColor: 'var(--coral)' } : { minWidth: '74px' }}>
          {M(dedTot(g)) + (n ? (' · ' + n) : '') + ' ▾'}
        </button>
      </td>
      <td><Cell p={p} id={id} field="unpaid" /></td>
      {amt('g_' + id, q.gross)}
      {amt('epf_' + id, q.epfEe)}
      {amt('soc_' + id, q.socsoEe)}
      {amt('eis_' + id, q.eisEe)}
      <td className="amt"><LinCell p={p} id={id} computed={q.lindung} /></td>
      <td className="amt"><PcbCell p={p} id={id} computed={q.pcb} /></td>
      {amt('net_' + id, q.net, { fontWeight: '700', color: 'var(--green-soft)' })}
    </tr>
  );
}

/* ─────────────────────────── 💸 Payment & Statutory Hub — hros.html:3993 ─────────────────────────── */

function HubTick({ p, k }: { p: HrPayrollProps; k: HubKey }) {
  return (
    <label style={HUB_CHECK_LABEL}>
      <input type="checkbox" checked={!!p.ticks[k]} onChange={(e) => p.onHubTick(k, e.target.checked)} style={{ accentColor: 'var(--green-soft)' }} /> Done
    </label>
  );
}

function HubSection(
  { p, icon, title, amt, due, btns, path, k }:
  { p: HrPayrollProps; icon: string; title: string; amt: ReactNode; due: ReactNode; btns: ReactNode; path: ReactNode; k: HubKey },
) {
  return (
    <div style={HUB_SEC}>
      <div>
        <div style={{ fontWeight: '700', fontSize: '13px' }}>{icon + ' ' + title}</div>
        <div style={{ fontSize: '15px', fontWeight: '750', marginTop: '2px' }}>{amt}</div>
        {due ? <div style={{ marginTop: '2px' }}>{due}</div> : null}
      </div>
      <div>
        <div style={HUB_BTNS}>{btns}</div>
        <div className="muted" style={HUB_PATH}>{path}</div>
      </div>
      <div style={{ paddingTop: '4px' }}><HubTick p={p} k={k} /></div>
    </div>
  );
}

function PayHub({ p, period }: { p: HrPayrollProps; period: string }) {
  const tot = p.tot;
  const done = HUB_KEYS.filter((k) => p.ticks[k]).length;
  const dd = <span style={{ fontSize: '10.5px', color: p.due.col }}>{p.due.txt}</span>;
  return (
    <>
    {/* `hrPayHub()` returns `hrStatIdsPanel()+hrTp1Panel()+<the hub panel>` — hros.html:4031, so both
        panels sit ABOVE the hub, not inside it, and in that order. Both return '' when closed, which is
        why no golden holds either. */}
    <StatIdsPanel p={p} />
    <Tp1Panel p={p} />
    <div className="panel" style={{ marginTop: '14px' }}>
      <div className="panel-hd">
        <h3>💸 Payment &amp; Statutory Hub — {period}</h3>
        <span className={'pill ' + (done >= 5 ? 'pill-green' : 'pill-draft')} style={{ fontSize: '10.5px' }}>{done + '/5 done'}</span>
      </div>

      {/* One-click bar: generate ALL statutory + salary files in a single ZIP, then guide the upload. */}
      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', background: 'linear-gradient(180deg,rgba(226,96,75,.16),rgba(226,96,75,.05))', border: '1px solid rgba(226,96,75,.4)', borderRadius: '11px', padding: '12px 14px', marginBottom: '12px' }}>
        <button className="btn p" onClick={() => p.onSubmitAll()} style={{ fontSize: '14px' }}>📤 Submit all — generate every file</button>
        <button className="btn" onClick={() => p.onStatIdsOpen()} style={{ fontSize: '13px' }}>🆔 Statutory numbers</button>
        <button className="btn" onClick={() => p.onTp1Open && p.onTp1Open()} style={{ fontSize: '13px' }}>🧾 TP1 reliefs</button>
        <span className="muted" style={{ fontSize: '11.5px', flex: '1', minWidth: '160px' }}>One click builds the UOB salary + EPF + SOCSO/EIS + PCB files into a single ZIP, then shows exactly where to upload each. {p.finalised ? null : <b style={{ color: 'var(--amber)' }}>Finalise payroll first for authoritative figures.</b>}</span>
      </div>

      <PackTracker p={p} />

      <HubSection
        p={p} icon="🏦" title="Salaries — UOB Infinity" k="salary"
        amt={<>{M(tot.net)} <span className="muted" style={{ fontSize: '10px' }}>net pay</span></>}
        due={<span className="muted" style={{ fontSize: '10.5px' }}>pay on your payday</span>}
        btns={<>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'end', width: '100%', marginBottom: '6px' }}>
            <div>
              <label className="muted" style={{ fontSize: '10px' }}>UOB debit account</label>
              <br />
              <input id="hr_uob_acct" defaultValue={p.uob.acct || ''} placeholder="company UOB account no" style={{ ...UOB_INPUT, width: '180px' }} />
            </div>
            <div>
              <label className="muted" style={{ fontSize: '10px' }}>Crediting date</label>
              <br />
              <input id="hr_uob_cd" type="date" defaultValue={p.uob.cd || ''} style={UOB_INPUT} />
            </div>
            <button className="btn xs" onClick={() => p.onUobSave()}>Save</button>
          </div>
          <button className="btn xs p" onClick={() => p.onExpBank('uob')}>⬇ UOB Infinity salary file</button>
          <button className="btn xs" onClick={() => p.onExpBank('maybank')}>Maybank M2E</button>
          <button className="btn xs" onClick={() => p.onExpGiro()}>Generic IBG CSV</button>
        </>}
        path={<>UOB Infinity → <b>Pay &amp; Transfer → Bulk Transactions → Upload Bulk Files</b> → file type <b>“IBG Payroll with Payment Advice (Employee)”</b>. First upload needs UOB’s one-time test-file certification. If your Infinity requires their fixed-width UFF template, get the spec sheet from your UOB RM — it can be encoded exactly.</>}
      />
      <HubSection
        p={p} icon="🏛️" title="EPF — KWSP" k="epf"
        amt={<>{M(tot.epfEe + tot.epfEr)} <span className="muted" style={{ fontSize: '10px' }}>{'EE ' + M(tot.epfEe) + ' + ER ' + M(tot.epfEr)}</span></>}
        due={dd}
        btns={<button className="btn xs p" onClick={() => p.onExpKwsp()}>⬇ KWSP i-Akaun file</button>}
        path={<>Upload + pay at <b>i-Akaun (Majikan)</b>, or in UOB Infinity → Upload Bulk Files → file type <b>“EPF Payment (Employee)”</b>.</>}
      />
      <HubSection
        p={p} icon="🏛️" title="SOCSO + EIS — PERKESO" k="perkeso"
        /* v196: LINDUNG is payable to PERKESO too. */
        amt={<>{M(tot.socsoEe + tot.lindung + tot.socsoEr + tot.eisEe + tot.eisEr)} <span className="muted" style={{ fontSize: '10px' }}>{'SOCSO ' + M(tot.socsoEe + tot.socsoEr) + (tot.lindung ? (' · LINDUNG 24 ' + M(tot.lindung)) : '') + ' · EIS ' + M(tot.eisEe + tot.eisEr)}</span></>}
        due={dd}
        btns={<button className="btn xs p" onClick={() => p.onExpAssist()}>⬇ PERKESO ASSIST file</button>}
        path={<>Upload + pay at the <b>ASSIST portal</b>, or in UOB Infinity → <b>Services → Send to UOB</b> → “SOCSO Monthly Contribution” / “EIS Contribution”.</>}
      />
      <HubSection
        p={p} icon="🏛️" title="PCB — LHDN" k="pcb"
        amt={M(tot.pcb)} due={dd}
        btns={<button className="btn xs p" onClick={() => p.onExpCp39()}>⬇ CP39 / e-PCB file</button>}
        path={<>Upload at <b>e-PCB / e-Data PCB</b> and pay by FPX there. ⚠ UOB Infinity does <b>not</b> accept PCB files — LHDN portal only.</>}
      />
      <HubSection
        p={p} icon="📒" title="Xero — payroll journal" k="xero"
        amt={<span className="muted" style={{ fontSize: '12px' }}>wages + statutory liabilities</span>}
        due={''}
        btns={p.finalised && p.runId
          ? <button className="btn xs p" onClick={() => p.onPostXero(p.runId as string)}>📥 Post DRAFT journal</button>
          : <button className="btn xs" disabled style={{ opacity: '.5', cursor: 'not-allowed' }} title="Finalise payroll first">Finalise payroll first</button>}
        path={<>Posts a <b>DRAFT</b> manual journal to Xero — you review &amp; approve it inside Xero.</>}
      />

      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', marginTop: '10px' }}>
        <span className="muted" style={{ fontSize: '11px', fontWeight: '600' }}>📄 Documents</span>
        <button className="btn xs" onClick={() => p.onExpSummary()}>Payroll Summary (Excel)</button>
        <button className="btn xs" onClick={() => p.onExpPayslips()}>Payslips PDF</button>
        <button className="btn xs" onClick={() => p.onEmailAll()}>✉️ Email payslips</button>
        <span className="muted" style={{ fontSize: '10.5px' }}>· raw csv:</span>
        <button className="btn xs" onClick={() => p.onExpStatutory('epf')}>EPF</button>
        <button className="btn xs" onClick={() => p.onExpStatutory('socso')}>SOCSO</button>
        <button className="btn xs" onClick={() => p.onExpStatutory('eis')}>EIS</button>
        <button className="btn xs" onClick={() => p.onExpStatutory('pcb')}>PCB</button>
      </div>
      <div className="muted" style={{ fontSize: '10.5px', marginTop: '8px', lineHeight: '1.5' }}>Checklist ticks save per company + month (this browser). Statutory amounts are system-computed estimates — verify against the official portal figure before paying, and do a one-time test upload for each file type.</div>
    </div>
    </>
  );
}

/** The upload destination each pack member goes to — hros.html:4013. */
const PACK_PATH: Partial<Record<HubKey, React.ReactNode>> = {
  salary: <>UOB Infinity → Pay &amp; Transfer → Bulk Transactions → Upload Bulk Files → “IBG Payroll with Payment Advice”</>,
  epf: <>KWSP i-Akaun (Majikan) → Contribution → Upload</>,
  perkeso: <>PERKESO ASSIST → Monthly Contribution → Upload</>,
  pcb: <>LHDN e-PCB / e-Data PCB → Upload CP39 → pay by FPX</>,
};

/**
 * `HR.submitPack`'s generated-file list — hros.html:4010.
 *
 * NOT IN THE GOLDEN: `HR.submitPack` is null until Submit all has run, and `hrPickPeriod()` resets it
 * (hros.html:4375), so no captured surface can hold it. Asserted in this screen's own test instead.
 *
 * It lists ONLY the files that were actually built. v157's rule (hros.html:4664) is that a generator
 * which BLOCKS returns `{error}` and is excluded from `items` — the pack used to report "✓ generated"
 * for four files while shipping three, with the salary file the likeliest to vanish. So the count in
 * the heading is `items.length` and nothing here may pad it back out to the four it tried.
 */
function PackTracker({ p }: { p: HrPayrollProps }) {
  const pack = p.submitPack;
  if (!pack) return null;
  return (
    <div style={{ background: 'var(--ok-soft,rgba(34,197,94,.08))', border: '1px solid var(--green-soft)', borderRadius: '10px', padding: '11px 13px', marginBottom: '12px' }}>
      <div style={{ fontSize: '12.5px', fontWeight: '700', color: 'var(--green-soft)', marginBottom: '4px' }}>{'✓ Submission pack generated — ' + pack.per + ' (' + pack.items.length + ' files in the ZIP)'}</div>
      <div className="muted" style={{ fontSize: '11px', marginBottom: '6px' }}>Upload each file at its portal below, then tick it. Files are also individually downloadable from each row further down.</div>
      {pack.items.map((it) => (
        <div key={it.key} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 0', borderBottom: '1px solid var(--border)', fontSize: '12px' }}>
          <span style={{ flex: 'none', fontFamily: 'monospace', background: 'var(--panel-2)', border: '1px solid var(--border)', borderRadius: '5px', padding: '2px 7px', fontSize: '10.5px' }}>{it.file.name}</span>
          <span style={{ flex: '1', minWidth: '120px' }}>
            <b>{it.label}</b>{' · ' + it.file.count + ' staff · ' + M(it.file.total)}
            <div className="muted" style={{ fontSize: '10.5px', marginTop: '1px' }}>→ {PACK_PATH[it.key]}</div>
          </span>
          <HubTick p={p} k={it.key} />
        </div>
      ))}
    </div>
  );
}

/**
 * `hrTp1Panel()` — hros.html:3879.
 *
 * NOT IN THE GOLDEN (`HR_TP1.open` is false until the button is pressed), so it is mirrored from the
 * legacy source and asserted in this screen's own test.
 *
 * What this panel changes is PCB: LHDN obliges the employer to take a declared relief into account when
 * computing MTD, so a line saved here moves what is deducted from that employee's pay from
 * `effective_month` onward — which is why `onTp1Save` reloads the month. Everything is UNCONTROLLED
 * except what the legacy holds in `HR_TP1`, and the running total is a `<b id="tp1_total">` the legacy
 * updates imperatively (hros.html:3866); here it is simply re-rendered, which is the same number.
 */
function Tp1Panel({ p }: { p: HrPayrollProps }) {
  const t = p.tp1;
  if (!t) return null;   // `if(!HR_TP1.open) return '';`
  const total = t.lines.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  return (
    <div className="panel" style={{ marginTop: '14px', borderColor: 'var(--coral-soft)' }}>
      <div className="panel-hd">
        <h3>{'TP1 relief declarations -- ' + t.year}</h3>
        <button className="btn sm" onClick={() => p.onTp1Close && p.onTp1Close()}>Close</button>
      </div>
      <div className="muted" style={{ fontSize: '11.5px', padding: '0 2px 10px', lineHeight: '1.6' }}>
        What the employee declared to you on their <b>TP1</b>. LHDN obliges the employer to take these into account when computing MTD -- without them the employee over-pays PCB all year and only gets it back on assessment. Keep the signed form on file.
      </div>
      <div style={{ marginBottom: '12px' }}>
        <select value={t.empId || ''} onChange={(e) => p.onTp1Pick && p.onTp1Pick(e.target.value)} style={{ minWidth: '280px', padding: '6px 8px', fontSize: '12.5px', borderRadius: '6px' }}>
          <option value="">-- pick an employee --</option>
          {t.employees.map((e) => <option key={e.id} value={e.id}>{(e.emp_no || '') + ' ' + (e.name || '')}</option>)}
        </select>
      </div>
      {t.loading ? <div className="muted" style={{ padding: '16px', textAlign: 'center' }}>Loading...</div> : t.empId ? (
        <>
          <div className="tbl-wrap" style={{ overflowX: 'auto' }}>
            <table className="bigtable" style={{ minWidth: '620px' }}>
              <thead><tr><th style={{ minWidth: '220px' }}>Relief</th><th style={{ minWidth: '120px' }}>Amount (RM)</th><th>Reference</th><th></th></tr></thead>
              <tbody>
                {t.lines.map((l, i) => (
                  <tr key={i}>
                    <td>
                      <select value={l.category} onChange={(e) => p.onTp1Line && p.onTp1Line(i, 'category', e.target.value)} style={TP1_CELL}>
                        {HR_TP1_CATS.map((c) => <option key={c[0]} value={c[0]}>{c[1]}</option>)}
                      </select>
                    </td>
                    <td><input type="number" step="0.01" min="0" value={String(Number(l.amount) || 0)} onChange={(e) => p.onTp1Line && p.onTp1Line(i, 'amount', e.target.value)} style={TP1_CELL} /></td>
                    <td><input value={l.note || ''} placeholder="reference / receipt" onChange={(e) => p.onTp1Line && p.onTp1Line(i, 'note', e.target.value)} style={TP1_CELL} /></td>
                    <td style={{ width: '34px' }}><button className="btn xs" onClick={() => p.onTp1Del && p.onTp1Del(i)} title="Remove">x</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginTop: '10px' }}>
            <button className="btn sm" onClick={() => p.onTp1Add && p.onTp1Add()}>+ Add relief</button>
            <span className="muted" style={{ fontSize: '12px' }}>Applies from</span>
            <select value={String(t.effMonth)} onChange={(e) => p.onTp1EffMonth && p.onTp1EffMonth(e.target.value)} style={{ padding: '5px 7px', fontSize: '12px', borderRadius: '6px' }}>
              {HR_MONTHS.slice(1).map((mo, i) => <option key={mo} value={i + 1}>{mo}</option>)}
            </select>
            <span style={{ marginLeft: 'auto', fontSize: '13px' }}>Total declared: <b id="tp1_total">{M(total)}</b></span>
          </div>
          <div style={{ marginTop: '10px' }}>
            <input value={t.note || ''} placeholder="Note (e.g. TP1 dated 05/01/2026, filed)" onChange={(e) => p.onTp1Note && p.onTp1Note(e.target.value)} style={{ width: '100%', padding: '6px 8px', fontSize: '12px', borderRadius: '6px' }} />
          </div>
          <div style={{ marginTop: '12px' }}><button className="btn p sm" onClick={() => p.onTp1Save && p.onTp1Save()}>Save TP1</button></div>
        </>
      ) : null}
    </div>
  );
}

const TP1_CELL: CSSProperties = { width: '100%', padding: '5px 7px', fontSize: '12px', borderRadius: '6px' };

/**
 * `hrTp1Save()`'s POST body — hros.html:3870. Split out of the route for the same reason
 * `profileBody()` was: no golden sees a request, and this one changes what LHDN is paid for that person
 * every month from `effective_month`.
 *
 * Two things it must keep doing. A line with a ZERO (or negative) amount is DROPPED, not sent — the
 * panel always shows at least one blank row, so sending it would file a relief of RM0 as a declaration.
 * And there is no tenant in the body: `hr_tp1_save` resolves the employee's company itself, so a body
 * that carried one would be a way to aim it elsewhere.
 */
export function tp1Body(t: Tp1State): { error: string } | Record<string, unknown> {
  if (!t.empId) return { error: 'Pick an employee first' };
  return {
    api: 'hr_tp1_save',
    employee_id: t.empId,
    year: t.year,
    items: t.lines.filter((l) => Number(l.amount) > 0),
    effective_month: t.effMonth,
    note: t.note,
  };
}


/* ══════════════ ⚙️ Rates · 🏢 Company · 🆔 Statutory numbers — hros.html:4139 / :4085 / :3922 ══════════════
 *
 * THREE RECORD EDITORS, none of them in a golden. `hrRatesPanel()` / `hrEmployerPanel()` render only on
 * `HR.pay.showRates` / `HR.pay.showEmployer`, and `hrStatIdsPanel()` returns '' unless `HR_STATIDS.open`
 * — all three false in every captured surface. So they are mirrored from the legacy source and pinned by
 * assertion in this screen's own test, the same treatment `Tp1Panel` above gets.
 *
 * WHAT THEY WRITE, and why the POST bodies are pure functions down the file rather than route code:
 *   ⚙️ Rates   — ONE group-wide row (`hr_statutory_rates` id 1). Every company's EPF/SOCSO/EIS/PCB comes
 *                out of it, and the server refuses a partial payload rather than let a missing ceiling
 *                leak NaN into every payslip (hr.ts:2745).
 *   🏢 Company — the employer record printed on every payslip, the reimbursement form and the year-end
 *                EA / Form E / CP8D, INCLUDING the logo.
 *   🆔 Numbers — the EPF / SOCSO / TIN member numbers the KWSP, PERKESO and CP39 files are BLOCKED on.
 *
 * Every input is UNCONTROLLED and keeps its legacy id (`rt_*`, `emp_*`, `si_*`), because that is how the
 * legacy reads each form back at save time and the route does the same — see CLAUDE.md.
 */

const RT_INPUT: CSSProperties = {
  width: '100%', padding: '6px 8px', background: 'var(--panel-2)', border: '1px solid var(--border)',
  borderRadius: '6px', color: 'var(--text)', fontSize: '12px', textAlign: 'right',
};

/**
 * The reference-only cells. `numRO()` (hros.html:4143) builds them by string-replacing `<input` with
 * `<input disabled title=… style="opacity:.6;cursor:not-allowed"`, which leaves TWO `style=` attributes
 * on one element — so the browser keeps the FIRST and the width / padding / right-align in `RT_INPUT`
 * have never reached the DOM. Same finding as `ln()` (hros.html:4837) and `whtDocHtml()`; React cannot
 * emit a duplicate attribute at all, so this mirrors the DOM the legacy actually has. Reported, not
 * fixed: restoring the dropped style is a visible change to a live screen.
 */
const RT_INPUT_RO: CSSProperties = { opacity: '.6', cursor: 'not-allowed' };

/** `row()` — hros.html:4145. */
function RtRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: '8px', alignItems: 'center', padding: '4px 0' }}>
      <span className="muted" style={{ fontSize: '12px' }}>{label}</span>
      {children}
    </div>
  );
}

/** `f()` / `pct()` — hros.html:4140-4141. A decimal rate is SHOWN as a percentage: 0.11 → 11. */
const rtF = (v: number | null | undefined): string => (v == null ? '' : String(v));
export const rtPct = (v: number | null | undefined): string =>
  (v == null ? '' : String(Math.round(Number(v) * 100000) / 1000));

/** `num()` — hros.html:4142. */
function RtNum({ id, value, ro }: { id: string; value: string; ro?: boolean }) {
  return <input id={id} type="number" step="any" defaultValue={value} placeholder=""
    disabled={ro || undefined} title={ro ? 'Table-driven — not editable' : undefined}
    style={ro ? RT_INPUT_RO : RT_INPUT} />;
}

/** `hrRatesPanel()` — hros.html:4139. NOT IN THE GOLDEN. */
function RatesPanel({ p }: { p: HrPayrollProps }) {
  const cfg = p.rates;
  if (!cfg) return null;
  const e = cfg.epf || {}, s = cfg.socso || {}, i = cfg.eis || {};
  return (
    <div className="panel" style={{ maxWidth: '760px', borderColor: 'var(--coral-soft)', marginBottom: '14px' }}>
      <div className="panel-hd">
        <h3>⚙️ Statutory rates &amp; reliefs</h3>
        <button className="btn sm" onClick={() => p.onRatesToggle()}>✕ Close</button>
      </div>
      <div className="muted" style={{ fontSize: '11px', padding: '0 2px 10px' }}>These drive every payroll calculation group-wide. Rates are entered as <b>percentages</b> (e.g. 11), ceilings/reliefs as <b>RM</b>. Update here whenever KWSP / PERKESO / LHDN revise the rates — no code change needed.</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px' }}>
        <div>
          <div className="muted" style={{ fontSize: '11px', fontWeight: '600', textTransform: 'uppercase', marginBottom: '4px' }}>EPF (KWSP)</div>
          <RtRow label="Employee %"><RtNum id="rt_epf_ee" value={rtPct(e.eeRate)} /></RtRow>
          <RtRow label="Employer % (wage ≤ threshold)"><RtNum id="rt_epf_erlow" value={rtPct(e.erRateLow)} /></RtRow>
          <RtRow label={'Employer % (wage > threshold)'}><RtNum id="rt_epf_erhigh" value={rtPct(e.erRateHigh)} /></RtRow>
          <RtRow label="Threshold (RM)"><RtNum id="rt_epf_thr" value={rtF(e.threshold)} /></RtRow>
          <RtRow label="Employer % (age 60+)"><RtNum id="rt_epf_ersen" value={rtPct(e.erSenior)} /></RtRow>
        </div>
        <div>
          <div className="muted" style={{ fontSize: '11px', fontWeight: '600', textTransform: 'uppercase', marginBottom: '4px' }}>SOCSO (PERKESO) &amp; EIS <span style={{ textTransform: 'none', fontWeight: '400', opacity: '.85' }}>— reference only</span></div>
          <div className="muted" style={{ fontSize: '10.5px', lineHeight: '1.5', margin: '-2px 0 8px', padding: '6px 8px', borderLeft: '2px solid var(--coral-soft)', background: 'rgba(255,255,255,.03)' }}>SOCSO &amp; EIS are taken from the official PERKESO contribution <b>tables</b> (RM100 bands to the RM6,000 ceiling), not from a percentage. These figures are shown for reference and <b>changing them has no effect</b> — a table revision needs a code update.</div>
          <RtRow label="SOCSO EE % (Cat 1)"><RtNum id="rt_soc_ee" value={rtPct(s.eeRate)} ro /></RtRow>
          <RtRow label="SOCSO ER % (Cat 1)"><RtNum id="rt_soc_er" value={rtPct(s.erRate)} ro /></RtRow>
          <RtRow label="SOCSO ER % (Cat 2, 60+)"><RtNum id="rt_soc_er2" value={rtPct(s.erRate2)} ro /></RtRow>
          <RtRow label="SOCSO ceiling (RM)"><RtNum id="rt_soc_ceil" value={rtF(s.ceiling)} ro /></RtRow>
          <RtRow label="EIS EE/ER % (each)"><RtNum id="rt_eis" value={rtPct(i.eeRate)} ro /></RtRow>
          <RtRow label="EIS ceiling (RM)"><RtNum id="rt_eis_ceil" value={rtF(i.ceiling)} ro /></RtRow>
        </div>
      </div>
      <div className="muted" style={{ fontSize: '11px', fontWeight: '600', textTransform: 'uppercase', margin: '14px 0 4px' }}>PCB reliefs (annual, RM)</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '12px' }}>
        <RtRow label="Personal"><RtNum id="rt_r_pers" value={rtF(cfg.reliefPersonal)} /></RtRow>
        <RtRow label="Spouse"><RtNum id="rt_r_sp" value={rtF(cfg.reliefSpouse)} /></RtRow>
        <RtRow label="Per child"><RtNum id="rt_r_ch" value={rtF(cfg.reliefChild)} /></RtRow>
        <RtRow label="EPF/life cap"><RtNum id="rt_r_epf" value={rtF(cfg.reliefEpfMax)} /></RtRow>
      </div>
      <div style={{ marginTop: '14px' }}>
        <button className="btn p sm" onClick={() => p.onRatesSave()} disabled={p.savingRates || undefined}>{p.savingRates ? 'Saving…' : 'Save rates'}</button>
        {' '}
        <span className="muted" style={{ fontSize: '11px' }}>Applies immediately to the grid.</span>
      </div>
    </div>
  );
}

/**
 * `hrRatesSave()`'s POST body — hros.html:4172. Split out of the route because no golden sees a request
 * and this one moves every employee's statutory deduction in every company at once.
 *
 * Three things it must keep doing, all of them the legacy's own:
 *  · a percentage box is DIVIDED BY 100 (`p2`), a ceiling/relief is taken as typed (`n`), and an EMPTY
 *    box is `null` — which the server then refuses as an incomplete payload rather than storing NaN.
 *  · it starts from the CURRENT rates object (v157). This used to replace the row wholesale, so any key
 *    the panel does not render — `epf.eeSenior` was hand-carried for exactly that reason — was destroyed
 *    on the next rate edit.
 *  · the six SOCSO/EIS boxes are read back even though they are disabled: a disabled input still has a
 *    value, so the round-trip preserves the reference figures instead of nulling them.
 *
 * There is NO tenant. `hr_statutory_rates` is one row for the whole group (hr.ts:2737), and the server
 * demands a full-scope admin because of it.
 */
export function ratesBody(v: Record<string, string>, cur: RatesCfg): Record<string, unknown> {
  const g = (id: string) => (v[id] == null ? '' : String(v[id]));
  const p2 = (id: string) => { const x = g(id); return x === '' ? null : Number(x) / 100; };
  const n = (id: string) => { const x = g(id); return x === '' ? null : Number(x); };
  const rates = Object.assign({}, cur, {
    epf: { eeRate: p2('rt_epf_ee'), erRateLow: p2('rt_epf_erlow'), erRateHigh: p2('rt_epf_erhigh'), threshold: n('rt_epf_thr'), erSenior: p2('rt_epf_ersen'), eeSenior: (cur.epf && cur.epf.eeSenior != null ? cur.epf.eeSenior : 0) },
    socso: { eeRate: p2('rt_soc_ee'), erRate: p2('rt_soc_er'), erRate2: p2('rt_soc_er2'), ceiling: n('rt_soc_ceil') },
    eis: { eeRate: p2('rt_eis'), erRate: p2('rt_eis'), ceiling: n('rt_eis_ceil') },
    reliefPersonal: n('rt_r_pers'), reliefSpouse: n('rt_r_sp'), reliefChild: n('rt_r_ch'), reliefEpfMax: n('rt_r_epf'),
  });
  return { api: 'hr_rates_save', rates };
}

/** The eleven ids `ratesBody()` reads, so the route collects exactly this set out of the DOM. */
export const RATES_INPUT_IDS = [
  'rt_epf_ee', 'rt_epf_erlow', 'rt_epf_erhigh', 'rt_epf_thr', 'rt_epf_ersen',
  'rt_soc_ee', 'rt_soc_er', 'rt_soc_er2', 'rt_soc_ceil', 'rt_eis', 'rt_eis_ceil',
  'rt_r_pers', 'rt_r_sp', 'rt_r_ch', 'rt_r_epf',
] as const;

/* ─────────────────────────────────── 🏢 Company details ─────────────────────────────────── */

const EMP_INPUT: CSSProperties = {
  width: '100%', padding: '8px 10px', background: 'var(--panel-2)', border: '1px solid var(--border)',
  borderRadius: '8px', color: 'var(--text)', fontSize: '13px',
};

/** The nine text fields — the ids `hrEmployerSyncInputs()` (hros.html:4110) reads the form back by. */
export const EMPLOYER_TEXT_FIELDS = [
  'name', 'reg_no', 'doc_code', 'employer_no', 'epf_employer_no', 'socso_employer_no', 'phone', 'email', 'address',
] as const;

/**
 * `hrEmployerToggle()`'s working copy — hros.html:4084. The company NAME falls back to the selected
 * company's own name, so a company with no `hr_employer_info` row yet opens with something sensible in
 * the box rather than blank.
 */
export function employerInit(e: Partial<EmployerEdit> | null | undefined, companyName: string): EmployerEdit {
  const v = e || {};
  return {
    name: v.name || companyName, reg_no: v.reg_no || '', doc_code: v.doc_code || '',
    employer_no: v.employer_no || '', epf_employer_no: v.epf_employer_no || '',
    socso_employer_no: v.socso_employer_no || '', address: v.address || '',
    phone: v.phone || '', email: v.email || '', logo: v.logo || null,
  };
}

/**
 * The claim-number example under the Company code box — hros.html:4098.
 *
 * NO CLOCK. The legacy builds it from `new Date().getFullYear()` + `getMonth()`, i.e. the MACHINE's
 * zone; this takes the MYT date the route already hands the screen (`today`) and slices the month out
 * of it, so the component reads no clock and the answer is Malaysian, which v224 made the rule. That is
 * a divergence from hros.html in the first eight hours of the 1st of a month for an operator west of
 * Greenwich, in an EXAMPLE string — reported in the PR; hros.html is not touched here.
 */
export function claimNumberSample(code: string, todayISO: string): string {
  const t = String(todayISO || '');
  return String(code || 'IPC').toUpperCase() + '-' + t.slice(0, 4) + t.slice(5, 7) + '-0001';
}

/** `hrEmployerPanel()` — hros.html:4085. NOT IN THE GOLDEN. */
function EmployerPanel({ p }: { p: HrPayrollProps }) {
  const e = p.employer;
  if (p.employerLoading) {
    return (
      <div className="panel" style={{ maxWidth: '720px', borderColor: 'var(--coral-soft)', marginBottom: '14px' }}>
        <div className="panel-hd"><h3>🏢 Company details — {p.companyName}</h3></div>
        <div className="muted" style={{ padding: '18px', textAlign: 'center' }}>Loading company details…</div>
      </div>
    );
  }
  if (!e) return null;
  const g = (label: ReactNode, el: ReactNode) => (
    <div><label className="muted" style={{ fontSize: '11px', display: 'block', marginBottom: '3px' }}>{label}</label>{el}</div>
  );
  const inp = (id: string, val: string, ph?: string) =>
    <input id={'emp_' + id} defaultValue={val == null ? '' : val} placeholder={ph || ''} style={EMP_INPUT} />;
  return (
    <div className="panel" style={{ maxWidth: '720px', borderColor: 'var(--coral-soft)', marginBottom: '14px' }}>
      <div className="panel-hd">
        <h3>🏢 Company details — {p.companyName}</h3>
        <button className="btn sm" onClick={() => p.onEmployerToggle()}>✕ Close</button>
      </div>
      <div className="muted" style={{ fontSize: '11px', marginBottom: '12px' }}>These print on <b>payslips</b>, the <b>reimbursement form</b>, and the <b>year-end (EA / Form E / CP8D)</b>. Set once per company.</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '14px' }}>
        {g('Company name', inp('name', e.name, 'e.g. I PROCARE MALAYSIA SDN BHD'))}
        {g('SSM registration no', inp('reg_no', e.reg_no, 'e.g. 201901000123 (1234567-A)'))}
        {g(<>Company code <span style={{ opacity: '.7' }}>— prefixes claim numbers</span></>, <>
          {inp('doc_code', e.doc_code, 'e.g. IPC')}
          <div className="muted" style={{ fontSize: '10.5px', marginTop: '3px' }}>Claims are numbered <b>{claimNumberSample(e.doc_code, p.today || '')}</b>, restarting each month. 2–6 letters/digits, unique per company. Changing it only affects new claims.</div>
        </>)}
        {g('LHDN employer no (E)', inp('employer_no', e.employer_no, 'E 1234567890'))}
        {g('EPF employer no', inp('epf_employer_no', e.epf_employer_no))}
        {g('SOCSO employer no', inp('socso_employer_no', e.socso_employer_no))}
        {g('Phone', inp('phone', e.phone, 'e.g. 03-1234 5678'))}
        {g('Email', inp('email', e.email, 'hr@company.com'))}
      </div>
      {g('Address', <textarea id="emp_address" rows={2} defaultValue={e.address || ''} placeholder="Business address" style={{ ...EMP_INPUT, resize: 'vertical' }} />)}
      <div style={{ marginTop: '14px' }}>
        <label className="muted" style={{ fontSize: '11px', display: 'block', marginBottom: '5px' }}>Company logo</label>
        {e.logo
          ? <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <img src={e.logo} alt="" style={{ maxHeight: '60px', maxWidth: '180px', border: '1px solid var(--border)', borderRadius: '6px', background: '#fff', padding: '4px' }} />
              <button className="btn xs d" onClick={() => p.onEmployerLogoClear()}>Remove logo</button>
            </div>
          : <div className="muted" style={{ fontSize: '12px' }}>No logo set.</div>}
        <div style={{ marginTop: '8px' }}>
          <input type="file" id="emp_logo_file" accept="image/png,image/jpeg" style={{ fontSize: '12px' }}
            onChange={(ev) => p.onEmployerLogoPick((ev.target as HTMLInputElement).files?.[0] || null)} />
          <span className="muted" style={{ fontSize: '10.5px', marginLeft: '6px' }}>PNG/JPG · shown top-left on documents · auto-resized</span>
        </div>
      </div>
      <div style={{ marginTop: '16px' }}>
        <button className="btn p sm" onClick={() => p.onEmployerSave()} disabled={p.savingEmployer || undefined}>{p.savingEmployer ? 'Saving…' : '💾 Save company details'}</button>
      </div>
    </div>
  );
}

/**
 * `hrEmployerSave()`'s POST body — hros.html:4128. Split out for the same reason `profileBody()` was:
 * no golden sees a request, and this one sets the employer name, E-number and LOGO printed on every
 * payslip and every EA form.
 *
 * The two validations are the LEGACY's, not stricter ones. A blank name is refused. A company code is
 * upper-cased and stripped to A-Z0-9, and then must be 2–6 characters — but a code that strips to
 * EMPTY is sent as an empty string, which the server reads as "keep the current one" (hr.ts:2774), so
 * a blank box never blocks saving the rest of the form and never resets claim numbering.
 *
 * `logo` is sent as it stands: a data URI to set one, `null` to CLEAR it (hr.ts:2768 distinguishes the
 * two, and `undefined` would mean "leave it alone" — which is not what the Remove button means).
 */
export function employerBody(e: EmployerEdit, tenant: string | null): { error: string } | Record<string, unknown> {
  if (!String(e.name || '').trim()) return { error: 'Company name is required' };
  const dc = String(e.doc_code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (dc && (dc.length < 2 || dc.length > 6)) return { error: 'Company code must be 2–6 letters or digits (e.g. IPC), or leave it blank to keep the current one' };
  return { api: 'hr_employer_save', tenant, employer: { ...e, doc_code: dc } };
}

/* ── the logo, split the way `hrSigBind()`'s pad was: the device code in the route, the rules here ──
 *
 * `hrEmployerLogoPick()` — hros.html:4113. Four numbers decide what is stored, and every one of them is
 * the legacy's: refuse a FILE over 4 MB before reading it; scale the image down to at most 260px wide
 * (never up); re-encode as PNG, and if that data URI is over 380,000 characters try JPEG at quality
 * 0.85; refuse if it is still over. The server's own cap is 400,000 (hr.ts:2769), so the client's is
 * deliberately the tighter of the two and the operator is told before the request rather than after it.
 */

export const LOGO_MAX_FILE_BYTES = 4 * 1024 * 1024;
export const LOGO_MAX_WIDTH = 260;
export const LOGO_MAX_DATA_URI = 380000;
export const LOGO_JPEG_QUALITY = 0.85;

/** The refusal for the FILE, before any decoding — hros.html:4114. `null` means "go ahead". */
export function logoFileRefusal(f: { size: number } | null | undefined): string | null {
  if (!f) return null;                                     // no file picked: the legacy just returns
  if (f.size > LOGO_MAX_FILE_BYTES) return 'Image too large — pick one under 4 MB';
  return null;
}

/** The resize — hros.html:4118. `Math.min(1, …)` is what stops a small logo being blown up. */
export function logoScale(w: number, h: number): { w: number; h: number } {
  const sc = Math.min(1, LOGO_MAX_WIDTH / w);
  return { w: Math.round(w * sc), h: Math.round(h * sc) };
}

/** The refusal for the ENCODED image — hros.html:4123. */
export function logoDataRefusal(dataUri: string): string | null {
  return dataUri.length > LOGO_MAX_DATA_URI ? 'Logo still too large after resize — try a simpler image' : null;
}

/* ───────────────────────────────── 🆔 Statutory numbers ───────────────────────────────── */

/** `hrStatIdsOpen()`'s mapping — hros.html:3891. The four field names ARE the save contract. */
export function statIdsRows(employees: Record<string, unknown>[]): StatIdRow[] {
  return (employees || []).map((e) => ({
    id: String(e.id), emp_no: String(e.emp_no || ''), name: String(e.name || ''),
    ic: String(e.ic_no || ''), epfNo: String(e.epf_no || ''),
    socsoNo: String(e.socso_no || ''), taxNo: String(e.tax_no || ''),
  }));
}

/** `hrStatIdsSummary()` — hros.html:3904. How many rows have each number, out of how many. */
export const STAT_ID_COLS: [StatIdField, string][] = [['ic', 'IC'], ['epfNo', 'EPF'], ['socsoNo', 'SOCSO'], ['taxNo', 'TIN']];

/**
 * `hrStatIdsSave()`'s POST body — hros.html:3913. The rows go up as they stand; the server pins every
 * id to this company before writing (hr.ts:2853) and treats an absent field as "leave it alone".
 */
export function statIdsBody(tenant: string | null, rows: StatIdRow[]): { error: string } | Record<string, unknown> {
  if (!rows || !rows.length) return { error: 'Nothing to save' };
  return { api: 'hr_stat_ids_save', tenant, rows };
}

/** `hrStatIdsPanel()` — hros.html:3922. NOT IN THE GOLDEN. */
function StatIdsPanel({ p }: { p: HrPayrollProps }) {
  const st = p.statIds;
  if (!st) return null;
  if (st.loading || !st.rows) {
    return (
      <div className="panel" style={{ marginTop: '14px' }}>
        <div className="panel-hd"><h3>🆔 Statutory numbers</h3></div>
        <div className="muted" style={{ padding: '18px', textAlign: 'center' }}>Loading employees…</div>
      </div>
    );
  }
  const rows = st.rows;
  const save = <button className="btn p sm" onClick={() => p.onStatIdsSave()} disabled={p.savingStatIds || undefined}>{p.savingStatIds ? 'Saving…' : 'Save all'}</button>;
  const inp = (r: StatIdRow, field: StatIdField, ph: string) => {
    const v = String(r[field] || '');
    const bad = !v.trim();
    const style: CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '5px 7px', fontSize: '12px', borderRadius: '6px' };
    if (bad) style.borderColor = 'var(--danger,#e2604b)';
    return <input id={'si_' + field + '_' + r.id} defaultValue={v} placeholder={ph}
      onChange={(ev) => p.onStatIdsCell(r.id, field, (ev.target as HTMLInputElement).value)} style={style} />;
  };
  return (
    <div className="panel" style={{ marginTop: '14px', borderColor: 'var(--coral-soft)' }}>
      <div className="panel-hd">
        <h3>🆔 Statutory numbers — {p.companyName}</h3>
        <div style={{ display: 'flex', gap: '8px' }}>
          {save}
          <button className="btn sm" onClick={() => p.onStatIdsClose()}>✕ Close</button>
        </div>
      </div>
      <div className="muted" style={{ fontSize: '11.5px', padding: '0 2px 8px', lineHeight: '1.6' }}>KWSP, PERKESO and LHDN CP39 files are <b>blocked</b> until these are filled in — an empty member number used to be exported as <code>000000000000</code>, which the portal accepts but can never allocate to the member. Tab across the row; changes save together.</div>
      <div id="si_summary" style={{ fontSize: '12px', padding: '6px 2px 10px' }}>
        {STAT_ID_COLS.map(([f, label]) => {
          const miss = rows.filter((r) => !String(r[f] || '').trim()).length;
          return <span key={f} style={{ marginRight: '14px' }}>{label + ': '}<b style={{ color: miss ? 'var(--danger,#e2604b)' : 'var(--ok,#3fb984)' }}>{(rows.length - miss) + '/' + rows.length}</b></span>;
        })}
      </div>
      <div className="tbl-wrap" style={{ overflowX: 'auto' }}>
        <table className="bigtable" style={{ minWidth: '820px' }}>
          <thead><tr>
            <th style={{ minWidth: '200px' }}>Employee</th>
            <th style={{ minWidth: '140px' }}>IC (New)</th>
            <th style={{ minWidth: '140px' }}>EPF member no</th>
            <th style={{ minWidth: '130px' }}>SOCSO no</th>
            <th style={{ minWidth: '150px' }}>TIN (income tax)</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={{ whiteSpace: 'nowrap' }}><b>{r.emp_no}</b> <span className="muted">{r.name}</span></td>
                <td>{inp(r, 'ic', 'IC (no dashes ok)')}</td>
                <td>{inp(r, 'epfNo', 'EPF member no')}</td>
                <td>{inp(r, 'socsoNo', 'SOCSO no')}</td>
                <td>{inp(r, 'taxNo', 'TIN / income-tax no')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ marginTop: '12px', display: 'flex', gap: '8px', alignItems: 'center' }}>
        {save}
        <span className="muted" style={{ fontSize: '11px' }}>Blank fields are outlined in red. Leave a field blank if the employee genuinely has none — that file will stay blocked for them.</span>
      </div>
    </div>
  );
}

/* ───────────────────── the two panels the golden does not reach — hros.html:3794/:4267 ───────────────────── */

/** `hrDedPanel()` — hros.html:3794. NOT covered by the parity test: `dedEmp` is null in the golden. */
function DedPanel({ p, empId }: { p: HrPayrollProps; empId: string }) {
  const e = p.rows.map((r) => r.e).concat(p.skipped).find((x) => x.id === empId);
  if (!e) return null;
  const g = p.grid[empId] || ({} as GridRow);
  const deds = g.deductions || [];
  const dis = p.locked || undefined;
  const dsty: CSSProperties = p.locked ? { opacity: '.6', cursor: 'not-allowed' } : {};
  const box: CSSProperties = { padding: '6px 8px', background: 'var(--panel-2)', border: '1px solid var(--border)', borderRadius: '6px', color: 'var(--text)', fontSize: '12px' };
  return (
    <div className="panel" id="hr_dedpanel" style={{ maxWidth: '560px', marginTop: '14px', borderColor: 'var(--coral-soft)' }}>
      <div className="panel-hd">
        <h3>{'Deductions — ' + e.name + ' · ' + HR_MONTHS[p.month] + ' ' + p.year}</h3>
        <button className="btn sm" onClick={() => p.onDedOpen(empId)}>✕ Close</button>
      </div>
      <datalist id="hr_dedtypes">{HR_DED_TYPES.map((t) => <option key={t} value={t}></option>)}</datalist>
      {deds.length
        ? deds.map((x, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 130px 34px', gap: '6px', alignItems: 'center', marginBottom: '6px' }}>
              <input value={x.label || ''} disabled={dis} onInput={(ev) => p.onDedLabel(empId, i, val(ev))} placeholder="Deduction name" list="hr_dedtypes" style={{ ...box, ...dsty }} />
              <input type="number" step="0.01" value={Number(x.amount) || 0} disabled={dis} onInput={(ev) => p.onDedAmt(empId, i, val(ev))} onFocus={selectAll} placeholder="RM" style={{ ...box, textAlign: 'right', ...dsty }} />
              <button className="btn xs" disabled={dis} onClick={() => p.onDedDel(empId, i)} title="Remove">✕</button>
            </div>
          ))
        : <div className="muted" style={{ fontSize: '12px', padding: '4px 0 8px' }}>No deductions yet — add advances, loans, PTPTN, zakat, CP38, etc.</div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px', flexWrap: 'wrap' }}>
        <button className="btn p sm" disabled={dis} onClick={() => p.onDedAdd(empId)}>+ Add deduction</button>
        <select
          disabled={dis} value=""
          onChange={(ev) => { if (ev.target.value) p.onDedAdd(empId, ev.target.value); }}
          style={{ padding: '7px', background: 'var(--panel-2)', border: '1px solid var(--border)', borderRadius: '6px', color: 'var(--text)', fontSize: '12px' }}
        >
          <option value="">Quick add…</option>
          {HR_DED_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <span id="hr_dedtotal" style={{ marginLeft: 'auto', fontWeight: '700' }}>{'Total: ' + M(dedTot(g))}</span>
      </div>
      <div className="muted" style={{ fontSize: '11px', marginTop: '8px' }}>These reduce net pay only (not EPF/SOCSO/EIS/PCB) and appear as separate lines on the payslip. Zakat &amp; CP38 have tax effects — confirm with your tax agent.</div>
    </div>
  );
}

/** `hrGRowMenuPanel()` — hros.html:4267. NOT covered by the parity test: `rowMenu` is null in the golden. */
function RowMenuPanel({ p, empId }: { p: HrPayrollProps; empId: string }) {
  const e = p.rows.map((r) => r.e).concat(p.skipped).find((x) => x.id === empId);
  if (!e) return null;
  const g = p.grid[empId] || ({} as GridRow);
  const gone = String(e.status || '') === 'resigned' || !!e.resign_date;   // `hrIsResigned()` — hros.html
  const rw = <T,>(node: T): T | null => (p.viewer ? null : node);
  const Box = ({ t, children }: { t: string; children: ReactNode }) => (
    <div style={{ background: 'var(--panel-2)', border: '1px solid var(--border)', borderRadius: '9px', padding: '10px 12px' }}>
      <div style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--muted)', marginBottom: '6px' }}>{t}</div>
      {children}
    </div>
  );
  return (
    <div className="panel" id="hr_rowmenu" style={{ maxWidth: '720px', marginTop: '14px', borderColor: 'var(--coral-soft)' }}>
      <div className="panel-hd">
        <h3>{(e.emp_no || '') + ' ' + (e.name || '')}</h3>
        <button className="btn sm" onClick={() => p.onRowMenu(empId)}>✕ Close</button>
      </div>
      <div style={{ display: 'grid', gap: '10px' }}>
        <Box t="This month only">
          <div className="muted" style={{ fontSize: '11.5px', marginBottom: '7px' }}>{'Keeps everything, just leaves them out of ' + HR_MONTHS[p.month] + ' ' + p.year + ' — no payslip, no bank line, out of every statutory total. Reversible.'}</div>
          {g.skip
            ? rw(<button className="btn sm" onClick={() => p.onSkip(empId, false)}>↩ Put back in this month</button>)
            : rw(<button className="btn sm" onClick={() => p.onSkip(empId, true)}>⊘ Skip this month</button>)}
        </Box>
        <Box t="They have left">
          {gone
            ? <div style={{ fontSize: '12px', color: 'var(--amber)' }}>{'Already marked resigned' + (e.resign_date ? (' on ' + e.resign_date) : '') + '.'}</div>
            : <>
                <div className="muted" style={{ fontSize: '11.5px', marginBottom: '7px' }}>Drops them out of every future payroll. History, payslips and the EA form are all kept.</div>
                <div style={{ display: 'flex', gap: '7px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <label className="muted" style={{ fontSize: '11px' }}>Last working day</label>
                  <input type="date" id="hr_rm_resign" defaultValue={p.today || ''} style={{ padding: '6px 8px', background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: '6px', color: 'var(--text)', fontSize: '12px' }} />
                  {rw(<button className="btn sm" onClick={() => p.onResign(empId)}>🚪 Mark resigned</button>)}
                </div>
              </>}
        </Box>
        <Box t="Delete permanently">
          {gone
            ? <>
                <div className="muted" style={{ fontSize: '11.5px', marginBottom: '7px' }}>Erases the profile and their leave / claim / attendance records. If they have payslips this year you still need the EA form, so that needs a second confirmation.</div>
                {rw(<button className="btn sm d" onClick={() => p.onEmpDelete(empId)}>{'🗑 Delete ' + (e.name || '')}</button>)}
              </>
            : <div className="muted" style={{ fontSize: '11.5px' }}>Only a resigned employee can be deleted — mark them resigned first. That is deliberate: deleting someone who was paid this year destroys the EA / Form E source data.</div>}
        </Box>
      </div>
    </div>
  );
}
