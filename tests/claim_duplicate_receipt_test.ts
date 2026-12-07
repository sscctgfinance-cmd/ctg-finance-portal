// "Duplicate receipt" means the same FILE on two claims (2026-12-08).
//
// WHY THIS FILE EXISTS: the check compared `receipt_hash`, and for a direct upload the browser sends
// 'sz_<bytes>' — so it was comparing file SIZES. A Jourish Meta-ads receipt was flagged against an unrelated
// ILADY bank PDF uploaded six weeks before that receipt existed. A warning that is often wrong gets
// approved past, which is how the real double claim gets through.

import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";

type Att = { claim_id: string; file_name: string; file_path: string | null; file_size: number; receipt_hash: string };
type World = { atts: Att[]; claims: { id: string; claim_no: string; status: string }[]; files: Record<string, string>; downloads: string[]; failAttachments?: boolean };

let world: World;

// Stubbed before the import: lib.ts builds its Supabase client when it loads.
const realFetch = globalThis.fetch, realEnv = Deno.env.get;
Deno.env.get = ((k: string) =>
  k === "SUPABASE_URL" ? "https://stub.supabase.co" : k === "SUPABASE_SERVICE_ROLE_KEY" ? "stub" : undefined) as typeof Deno.env.get;
globalThis.fetch = ((input: any) => {
  const u = new URL(String(typeof input === "string" ? input : input.url || input));
  const json = (x: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json" } }));
  const marker = "/storage/v1/object/hr-claim-receipts/";
  if (u.pathname.startsWith(marker)) {
    const path = decodeURIComponent(u.pathname.slice(marker.length));
    world.downloads.push(path);
    return path in world.files
      ? Promise.resolve(new Response(new TextEncoder().encode(world.files[path])))
      : json({ statusCode: "404", error: "not_found", message: "Object not found" }, 400);
  }
  const match = (row: any) => [...u.searchParams].every(([k, v]) => {
    if (k === "select" || k === "limit" || k === "order") return true;
    if (v.startsWith("eq.")) return String(row[k]) === v.slice(3);
    if (v.startsWith("neq.")) return String(row[k]) !== v.slice(4);
    if (v.startsWith("in.(")) return v.slice(4, -1).split(",").map((x) => x.replace(/"/g, "")).includes(String(row[k]));
    return true;
  });
  const table = u.pathname.split("/").pop();
  if (table === "hr_claim_attachments") return world.failAttachments ? json({ message: "boom" }, 500) : json(world.atts.filter(match));
  if (table === "hr_claim_requests" && u.searchParams.has("id")) return json(world.claims.filter(match));
  return json([]);
}) as typeof fetch;

// A URL, not a literal: like the other portal tests, so deno does not type-check the untyped server files.
const HR = new URL("../supabase/functions/portal/hr.ts", import.meta.url);
const mod = await import(HR.href);
const rcDuplicateReceipts: (claimId: string) => Promise<string[]> = mod.rcDuplicateReceipts;
const rcValidate: (claim: any, type: any, empId: any) => Promise<{ warnings: string[] }> = mod.rcValidate;
Deno.env.get = realEnv;
const stub = globalThis.fetch;
globalThis.fetch = realFetch;

async function run<T>(w: Partial<World>, fn: () => Promise<T>): Promise<T> {
  world = { atts: [], claims: [], files: {}, downloads: [], ...w };
  globalThis.fetch = stub;
  try { return await fn(); } finally { globalThis.fetch = realFetch; }
}

const att = (claim_id: string, file_path: string, file_size = 10): Att =>
  ({ claim_id, file_name: file_path, file_path, file_size, receipt_hash: "sz_" + file_size });
const pair = (theirs: string, status = "Paid"): Partial<World> => ({
  atts: [att("new", "meta.pdf"), att("old", "bank.pdf")],
  claims: [{ id: "old", claim_no: "IPC-202610-0030", status }],
  files: { "meta.pdf": "AAAAAAAAAA", "bank.pdf": theirs },
});

Deno.test("two different files of the same size are not a duplicate", async () => {
  assertEquals(await run(pair("BBBBBBBBBB"), () => rcDuplicateReceipts("new")), []);
});

Deno.test("the same file on another claim is flagged, naming the file and the claim", async () => {
  const w = await run(pair("AAAAAAAAAA"), () => rcDuplicateReceipts("new"));
  assertEquals(w.length, 1);
  assertStringIncludes(w[0], "Duplicate receipt");
  assertStringIncludes(w[0], "meta.pdf (on IPC-202610-0030)");
});

Deno.test("submitting still raises it — rcValidate calls the check", async () => {
  const { warnings } = await run(pair("AAAAAAAAAA"), () => rcValidate({ id: "new", amount: 1 }, null, null));
  assertEquals(warnings.filter((x: string) => x.startsWith("Duplicate receipt")).length, 1, warnings.join(" | "));
});

Deno.test("a receipt on a cancelled or rejected claim can be filed again", async () => {
  for (const status of ["Cancelled", "Rejected"]) {
    assertEquals(await run(pair("AAAAAAAAAA", status), () => rcDuplicateReceipts("new")), [], status);
  }
});

Deno.test("a same-size file that cannot be read is reported, never silently passed", async () => {
  const w = await run({ ...pair("x"), files: { "meta.pdf": "AAAAAAAAAA" } }, () => rcDuplicateReceipts("new"));
  assertEquals(w.length, 1);
  assertStringIncludes(w[0], "could not be compared");
  assertStringIncludes(w[0], "IPC-202610-0030");
});

Deno.test("a failed lookup says the check did not run", async () => {
  const w = await run({ failAttachments: true }, () => rcDuplicateReceipts("new"));
  assertStringIncludes(w.join(), "Could not check for duplicate receipts");
});

Deno.test("nothing is downloaded unless a size collides", async () => {
  await run({ ...pair("AAAAAAAAAA"), atts: [att("new", "meta.pdf", 10), att("old", "bank.pdf", 11)] }, async () => {
    assertEquals(await rcDuplicateReceipts("new"), []);
    assertEquals(world.downloads, []);
  });
});
