// Payslips do not print leave balances (2026-11-04, operator).
//
// WHY THIS FILE EXISTS: hrDrawPayslip used to end with a "LEAVE BALANCES <year>" block — one line per paid
// leave type, "16 of 16 days left · taken 0". The operator asked for it gone from every payslip, for every
// company. The data still arrives: hrCurRows(), hrEmpPayslipDownload() and both React routes attach
// `e.leaveBal`, and hr_payroll_data / hr_my_payslips still send it. So the only thing keeping the block off
// the page is the drawer ignoring it, and that is what this pins — by DRAWING a payslip, not by reading
// the source, so a block re-added under any spelling fails here.

import { assert, assertEquals } from "jsr:@std/assert@1";

const docs = await Deno.readTextFile(new URL("../hr-docs.js", import.meta.url));
// deno-lint-ignore no-explicit-any
const m: any = { exports: {} };
new Function("module", docs)(m);
const { hrDrawPayslip, hrEmpView } = m.exports;

// hrDrawPayslip reads these two as globals (hr-docs.js's header says so).
// deno-lint-ignore no-explicit-any
const g = globalThis as any;
g.HR_EMPLOYER = { reg_no: "202301034534 (1528457-X)", address: "2A, Lorong Impian Indah 14" };
g.HR_COMPANY = "YUAN CHUAN TANG CTG4U SDN. BHD.";

// A jsPDF stand-in that records every string drawn and accepts every other call.
function recordingDoc() {
  const texts: string[] = [];
  const doc = new Proxy({}, {
    get(_t, k) {
      if (k === "texts") return texts;
      if (k === "text") return (s: unknown) => { texts.push(Array.isArray(s) ? s.join("\n") : String(s)); };
      if (k === "splitTextToSize") return (s: string) => [s];
      return () => {};
    },
  });
  return doc as { texts: string[] };
}

const NOV = { month: 11, year: 2026, label: "November 2026" };
const LEAVE = [
  { type: "Annual", code: "AL", entitled: 16, taken: 0, remaining: 16 },
  { type: "Emergency", code: "EL", entitled: 3, taken: 0, remaining: 3 },
  { type: "Hospitalisation", code: "HL", entitled: 60, taken: 0, remaining: 60 },
  { type: "Medical", code: "MC", entitled: 22, taken: 0, remaining: 22 },
  { type: "Maternity", code: "ML", entitled: 98, taken: 0, remaining: 98 },
  { type: "Paternity", code: "PL", entitled: 7, taken: 0, remaining: 7 },
];
const P = {
  gross: 2800, epfEe: 308, socsoEe: 13.75, lindung: 20.65, eisEe: 5.5, pcb: 0, net: 2452.1,
  epfEr: 364, socsoEr: 48.15, eisEr: 5.5, employerCost: 3217.65,
  _meta: { epfEeRate: 0.11, epfErRate: 0.13, socsoCat: 1 },
};

function draw(leaveBal: unknown) {
  const e = hrEmpView({ emp_no: "E027", name: "CHAN YU KANG", ic_no: "991202-14-5487", basic_salary: 2800 });
  e.leaveBal = leaveBal;
  const doc = recordingDoc();
  hrDrawPayslip(doc, e, P, NOV, {});
  return doc.texts;
}

Deno.test("a payslip handed leave balances prints none of them", () => {
  const texts = draw(LEAVE);
  const hits = texts.filter((t) => /leave balance|days left|taken \d/i.test(t) || LEAVE.some((b) => t === b.type));
  assertEquals(hits, [], "leave balances reached the payslip:\n  " + hits.join("\n  "));
});

Deno.test("the stub really records the payslip — the test above is not vacuous", () => {
  const texts = draw(LEAVE);
  for (const want of ["CHAN YU KANG", "NET PAY", "RM 2,452.10", "Total employer cost", "This is a computer-generated payslip and does not require a signature."]) {
    assert(texts.includes(want), `expected "${want}" on the payslip; drew:\n  ${texts.join("\n  ")}`);
  }
});

Deno.test("leave balances change nothing else on the page", () => {
  assertEquals(draw(LEAVE), draw([]));
});
