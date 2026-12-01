// Lifted verbatim from the n8n workflow's `Rank Items` node by
// build-neurix.mjs's companion extraction; kept as a file so it can be
// linted and diffed. The Neurix adapter supplies $ and $input.

// Flatten the queue and rank it. Ranking is UNCHANGED from v1:
//   auth   -> priority(1-3) + ageDays * 0.7
//   claims -> valueScore(1-3) + ageDays * 0.7, value scaled to the run's p95
const PRIORITY = { HIGH: 3, MEDIUM: 2, LOW: 1 };
const CLAIM_TYPES = ['CLAIM_VALIDATION','CLAIM_SUBMISSION','CLAIM_RESUBMISSION','RECONCILIATION'];
const now = new Date();

// Source systems label encounters with bed/ER codes; groups are configured OP/IP.
const ENCOUNTER = {
  NO_BED_NO_ER: 'OP', NO_BED_ER: 'OP', DAYCASE_BED_NO_ER: 'OP', DAYCASE_BED_ER: 'IP',
  INPATIENT_BED_NO_ER: 'IP', INPATIENT_BED_ER: 'IP', NATIONALS_SCREENING: 'OP',
  NEW_VISA_SCREENING: 'OP', RENEWAL_VISA_SCREENING: 'OP', HOME: 'OP',
  ASSISTED_LIVING_FACILITY: 'OP', MOBILE_UNIT: 'OP', AMBULANCE_AIR_OR_WATER: 'OP',
  TELEHEALTH: 'OP', OP: 'OP', IP: 'IP',
};
// Department names arrive spelled many ways; groups store a slug. Compare on a
// normalised key so "E. N. T.", "e.n.t." and "department-E.N.T" all agree.
const deptKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');


const entities = [];
for (const item of $input.all()) {
  const d = item.json.data?.assignmentUnassignedEntities ?? item.json.assignmentUnassignedEntities ?? [];
  for (const e of d) entities.push(e);
}

const nets = [];
for (const e of entities) {
  if (!CLAIM_TYPES.includes(e.workItemType)) continue;
  for (const w of (e.workItems || [])) nets.push(typeof w.net === 'number' ? w.net : 0);
}
nets.sort((a, b) => a - b);
let ceiling = 1;
if (nets.length >= 5) {
  const c = nets[Math.min(nets.length - 1, Math.floor(nets.length * 0.95))];
  if (c > 0) ceiling = c;
}
const valueScore = (net) =>
  1 + 2 * Math.max(0, Math.min(1, (typeof net === 'number' ? net : 0) / ceiling));

const items = [];
for (const e of entities) {
  const isClaim = CLAIM_TYPES.includes(e.workItemType);
  for (const w of (e.workItems || [])) {
    const start = w.startDate ? new Date(w.startDate) : now;
    const ageDays = Math.max(0, (now - start) / 86400000);
    const base = isClaim ? valueScore(w.net)
                         : (PRIORITY[String(w.priority || '').toUpperCase()] ?? 1);
    items.push({
      id: String(w.id),
      workItemType: e.workItemType,
      branchId: e.branchId,
      facilityId: e.facilityId,
      department: w.department ?? null,
      departmentKey: deptKey(w.department),
      payer: w.insurancePayer ?? null,
      claimStatus: w.claimStatus ?? null,
      // Routing values that T-0001 fetches and this node used to drop on the
      // floor. `net` was read for ranking and then thrown away, so a high-cost
      // clause read item[undefined], failed its presence test, and rejected
      // every item - the whole high-cost feature matched nothing, silently.
      // The other three are the axes the registry offers but Phase 1 hides.
      net: typeof w.net === 'number' ? w.net : null,
      policyGroup: w.insurancePolicyGroupCode ?? null,
      network: w.network ?? null,
      receiver: w.insuranceReceiver ?? null,
      visitId: w.visitId ?? null,
      encounterType: ENCOUNTER[String(w.encounterType || '').toUpperCase()] ?? null,
      encounterRaw: w.encounterType ?? null,
      priority: w.priority ?? null,
      ageDays: Math.round(ageDays * 10) / 10,
      rank: Math.round((base + ageDays * 0.7) * 100) / 100
    });
  }
}
items.sort((a, b) => b.rank - a.rank);
return [{ json: { items, branchIds: [...new Set(items.map(i => i.branchId).filter(Boolean))] } }];
