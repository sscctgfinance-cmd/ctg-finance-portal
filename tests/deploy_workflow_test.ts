// The portal deploy must not stop to ask for confirmation (2026-12-08).
//
// WHY THIS FILE EXISTS: the workflow installs the Supabase CLI at `latest`. A newer CLI asks
// "Confirmation required: Deploy 1 Function" and, with no terminal to answer, prints "Nothing was
// changed" and exits 1. All three retries failed that way and the merged fix never reached production.
// Every `supabase ... deploy` the workflow runs therefore carries --yes.

import { assert } from "jsr:@std/assert@1";

const wf = await Deno.readTextFile(new URL("../.github/workflows/deploy-supabase-portal.yml", import.meta.url));

Deno.test("every supabase deploy command in the portal workflow passes --yes", () => {
  const deploys = wf.split("\n").filter((l) => /^\s*[^#]*\bsupabase\b.*\bdeploy\b/.test(l) && !/^\s*#/.test(l) && !/echo/.test(l));
  assert(deploys.length > 0, "no `supabase ... deploy` line found — has the workflow changed shape?");
  for (const l of deploys) assert(/\s--yes\b/.test(l), "missing --yes: " + l.trim());
});
