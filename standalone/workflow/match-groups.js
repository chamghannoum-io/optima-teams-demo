// v3 matching: routing rules are criteria, not hardcoded axes.
//
// A group accepts an item when every criterion on its effective rule admits it.
// When several accept, the NARROWEST wins, scored by how few values each
// dimension admits. See CRITERIA-CONTRACT.md for the normative semantics; the
// functions below mirror allocation-model.ts and must agree with it row for row.
//
// Dual input by design. Groups carrying `criteria` use them directly; groups
// still in the v2 shape (workItemTypes/departments/payers/...) are adapted into
// criteria first, so this node runs against today's T-0002 and against the
// updated gateway component without a flag day.

/* ── registry ──────────────────────────────────────────────────────────────
   Defaults mirror DIMENSIONS in allocation-model.ts. When T-0002 starts
   returning allocationDimensions, the payload wins and this becomes a
   fallback, which is what makes a new axis a row rather than an edit. */
/**
 * Aliases, normalised on both sides, carried by the dimension rather than by
 * the matcher. Derived from v1's 42-entry deptTagMap: 30 of those entries are
 * pure punctuation and case, which normalisation already handles, leaving
 * these 12 genuine synonyms. Dropping them was a silent regression from v1,
 * because normalisation cannot unify a misspelling with its correct spelling.
 *
 * "dermatology" maps to the misspelled "dermatalogy" deliberately: that is the
 * spelling the production team tags use, so it is the canonical one.
 */
const DEPARTMENT_ALIASES = {
  cardiologyservices: 'cardiology',
  dermatology: 'dermatalogy',
  nutrition: 'dieticiannutrition',
  dietician: 'dieticiannutrition',
  gihconcology: 'oncology',
  hematology: 'oncology',
  intensivecareuniticu: 'icu',
  dramrelshawarbineurosurgerycenter: 'neurosurgery',
  obstetricsgynaeivf: 'obstetricsgyneivf',
  optics: 'optimetry',
  pediatrics: 'pediatricsneonatology',
  podiatrics: 'podiatry',
};

/**
 * Facility aliases. A work item carries a health licence and one facility can
 * hold several, so every licence resolves onto the facility's name, which is
 * what a team's rule stores. The old three-letter site codes are here too, so
 * a team configured before the real list landed still matches.
 *
 * Generated from src/mocks/facilities.ts; registry-parity.test.mjs fails if
 * the two drift.
 */
const FACILITY_ALIASES = {
  '6927': 'sghsharjah',
  '7510': 'sghajman',
  dhaf0046775: 'saudigermanhospital',
  dxb: 'saudigermanhospital',
  mohf1000464: 'sghajman',
  ajm: 'sghajman',
  hf2026000943: 'sghsharjah',
  mohf1000150: 'sghsharjah',
  shj: 'sghsharjah',
  dhaf3518383: 'saudigermanclinicsjumeirah',
  dhaf7809244: 'saudigermanclinicsdamachills',
  dhaf0101003: 'saudigermanclinicsakoya',
  dhaf1988803: 'saudigermanclinicssouthvillage',
  dhaf7137145: 'saudigermanclinicssportscity',
  hf2026001388: 'alsuyoh',
  mohf1000908: 'alsuyoh',
  mohap1001672025: 'rakclinic',
  mohf1000945: 'rakclinic',
  rak: 'rakclinic',
};

const DEFAULT_DIMENSIONS = [
  { code: 'FACILITY',       itemField: 'facilityId',     matchMode: 'NORMALISED', sortOrder: 10,
    aliases: FACILITY_ALIASES },
  { code: 'WORK_ITEM_TYPE', itemField: 'workItemType',   matchMode: 'EXACT',      sortOrder: 20 },
  { code: 'ENCOUNTER_TYPE', itemField: 'encounterType',  matchMode: 'EXACT',      sortOrder: 30 },
  { code: 'DEPARTMENT',     itemField: 'department',     matchMode: 'NORMALISED', sortOrder: 40,
    aliases: DEPARTMENT_ALIASES },
  { code: 'PAYER',          itemField: 'payer',          matchMode: 'EXACT',      sortOrder: 50 },
  { code: 'CLAIM_STATUS',   itemField: 'claimStatus',    matchMode: 'EXACT',      sortOrder: 60 },
  // High cost. A group with this clause takes only the work above its
  // amount, which is why it needs no handler tag and no second mechanism.
  { code: 'ITEM_VALUE',     itemField: 'net',            matchMode: 'EXACT',      sortOrder: 70 },
];

/**
 * Read a tool's response from whichever branch actually ran.
 *
 * Every tool step is gated: with `fixtures` in the body the FX node runs and
 * the HTTP node does not, and referencing a node that did not execute returns
 * null or throws. Naming only the HTTP node meant fixture mode failed on the
 * first Code node that needed a tool response.
 */
const toolData = (live, fx) => {
  for (const name of [live, fx]) {
    try {
      const v = $(name)?.first?.();
      if (v && v.json) return v.json;
    } catch {
      // n8n throws when the node did not run on this branch; try the other.
    }
  }
  return {};
};

const ranked = $('Rank Items').first().json.items;
const raw = toolData('Step 1 - Get Teams', 'FX Step 1 - Get Teams');
const teams = raw.data?.optimaTeams ?? raw.optimaTeams ?? [];
const servedDimensions = raw.data?.allocationDimensions ?? raw.allocationDimensions;

/** GraphQL serves aliases as {from,to} rows; the matcher indexes a map. */
const asAliasMap = (a) =>
  Array.isArray(a) ? Object.fromEntries(a.map((r) => [r.from, r.to])) : (a ?? {});

/**
 * The served registry REPLACED these defaults, and that silently broke
 * matching the moment T-0002 started returning it.
 *
 * `allocationDimensions` describes the axis as a screen needs it - label,
 * level, offered, valueType, the pickable values. It does NOT say which field
 * on a work item carries that axis, nor how to compare it. So a served
 * FACILITY arrived with no `itemField`, the matcher read `item[undefined]`,
 * every IN clause failed its "value must be present" test, and the whole queue
 * fell through to whichever group had no clauses at all. Nothing errored: the
 * run reported matched == ranked and assigned nobody.
 *
 * So merge rather than replace. The server owns what the axis IS; this file
 * owns how to read it off a work item.
 */
const defaultByCode = Object.fromEntries(DEFAULT_DIMENSIONS.map((d) => [d.code, d]));

/**
 * Axes the SERVER offers under names DEFAULT_DIMENSIONS does not carry.
 *
 * The two registries disagree on the high-cost axis: the prototype calls it
 * ITEM_VALUE, OPTIMA calls it NET. `registry-parity.test.mjs` pins
 * DEFAULT_DIMENSIONS to the prototype, so the server's vocabulary belongs
 * here rather than in that list. Without this a NET clause arrives with no
 * itemField and rejects every item - high cost configured in the UI, stored
 * in the database, and matching nothing.
 *
 * RECEIVER, NETWORK and POLICY_GROUP are `offered: false` in Phase 1, but a
 * team saved before they were withdrawn still carries clauses on them, and a
 * clause that cannot be read is worse than one that can.
 */
const SERVER_ONLY_DIMENSIONS = {
  NET: { itemField: 'net', matchMode: 'EXACT', sortOrder: 70 },
  POLICY_GROUP: { itemField: 'policyGroup', matchMode: 'NORMALISED', sortOrder: 80 },
  NETWORK: { itemField: 'network', matchMode: 'NORMALISED', sortOrder: 90 },
  RECEIVER: { itemField: 'receiver', matchMode: 'NORMALISED', sortOrder: 100 },
};
const dimensions = (servedDimensions ?? DEFAULT_DIMENSIONS).map((d) => {
  const base = defaultByCode[d.code] ?? SERVER_ONLY_DIMENSIONS[d.code] ?? {};
  return {
    ...base,
    ...d,
    itemField: d.itemField ?? base.itemField,
    matchMode: d.matchMode ?? base.matchMode ?? 'EXACT',
    sortOrder: d.sortOrder ?? base.sortOrder ?? 999,
    aliases: asAliasMap(d.aliases ?? base.aliases),
  };
});

/**
 * An axis the server offers that this file cannot read off a work item would
 * reject everything, exactly as above. Say so loudly rather than routing by it
 * and quietly matching nothing.
 */
for (const d of dimensions) {
  if (!d.itemField) {
    console.log(`match-groups: dimension ${d.code} has no itemField - clauses on it cannot match`);
  }
}
const dimByCode = Object.fromEntries(dimensions.map((d) => [d.code, d]));

/* ── matcher, ported from allocation-model.ts ──────────────────────────── */

/** Lowercase alphanumerics. "E. N. T.", "e.n.t" and "ENT" all agree. */
const normKey = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Normalised comparison also drops a leading dimension-code prefix, because
 * three spellings of the same department are all live right now: v1 team tags
 * say "department-emergency", the v2 fixtures say "dental-and-maxillofacial",
 * and the work queue says "Emergency". Stripping the prefix makes all three
 * agree instead of forcing a data migration before anything matches.
 * Only stripped when something is left over, so a department actually named
 * after its dimension does not normalise away to nothing.
 */
function normValue(dim, v) {
  const k = normKey(v);
  const prefix = normKey(dim?.code);
  const stripped = prefix && k.startsWith(prefix) && k.length > prefix.length ? k.slice(prefix.length) : k;
  // Synonyms last, so an alias written either with or without the prefix
  // resolves the same way.
  return dim?.aliases?.[stripped] ?? stripped;
}

const keyFor = (dim, v) => (dim?.matchMode === 'NORMALISED' ? normValue(dim, v) : String(v ?? ''));

/**
 * Does one criterion admit this item?
 *
 * The asymmetry on a missing value is deliberate and is the one place this
 * differs from the v2 node: IN is a positive claim and needs evidence, so a
 * missing value rejects; NOT_IN is an exclusion and absence cannot prove
 * membership, so a missing value passes.
 */
function criterionAccepts(c, item) {
  if (c.operator === 'ANY') return true;
  const dim = dimByCode[c.dimension];
  if (!dim) return true;
  const rawVal = item[dim.itemField];
  const present = rawVal != null && String(rawVal) !== '';

  // GREATER_THAN is a positive claim about a number, so it follows IN: no
  // number on the item means it cannot be shown to be over the threshold, so
  // it falls to a group that is not filtering on value rather than silently
  // counting as cheap.
  //
  // GREATER_THAN_OR_EQUAL is the same claim with the boundary included, and is
  // what high cost writes: AA-US-002 reads "at or above the amount", and under
  // the strict operator a claim of exactly AED 3,000 fell out of the high-cost
  // group. Both are handled here because teams saved before the inclusive
  // operator existed still carry the strict one.
  if (c.operator === 'GREATER_THAN' || c.operator === 'GREATER_THAN_OR_EQUAL') {
    const n = Number(rawVal);
    const threshold = Number((c.values ?? [])[0]);
    if (!present || !Number.isFinite(n) || !Number.isFinite(threshold)) return false;
    return c.operator === 'GREATER_THAN' ? n > threshold : n >= threshold;
  }

  const set = new Set((c.values ?? []).map((v) => keyFor(dim, v)));

  if (c.operator === 'NOT_IN') return !present || !set.has(keyFor(dim, rawVal));
  if (!present) return false;
  return set.has(keyFor(dim, rawVal));
}

const criteriaAccept = (criteria, item) => (criteria ?? []).every((c) => criterionAccepts(c, item));

/** The first criterion that rejects, so "why was this not allocated" is answerable. */
function rejectingCriterion(criteria, item) {
  for (const c of criteria ?? []) if (!criterionAccepts(c, item)) return c;
  return null;
}

/**
 * How narrow a rule is. Constraining more dimensions always beats constraining
 * fewer, so the count leads; within that, naming one value beats naming six.
 */
/**
 * The team's capacity as OPTIMA now stores it (OPTIMA-5499 / AA-US-003): one daily limit counted
 * in bill numbers, plus a switch for whether work above it still goes out.
 *
 * Distribute still thinks in the v1 AUTH/CLAIM families, because that is what T-004's
 * assignment settings are keyed by and they remain the fallback. A v2 team has a single limit, so
 * it is published as the CLAIM rule - the Phase 1 teams are all claim teams. AUTH is left to the
 * T-004 fallback: nothing in the team model says anything about authorisations, and inventing a
 * limit for them here would cap a pre-authorisation team at the coding team's number.
 *
 * `team.capacities` is honoured first so a gateway still publishing the old shape keeps working.
 */
function capacityRulesOf(team) {
  if (Array.isArray(team.capacities) && team.capacities.length) return team.capacities;
  if (typeof team.dailyLimit !== 'number') return [];
  return [{
    family: 'CLAIM',
    limit: team.dailyLimit,
    // The second half of Medical Coding OP's capacity: up to 250 bill numbers
    // AND up to 180 visits, whichever is reached first (AA-US-003, AA-US-010).
    // Null means the team sets no visit limit, which is every team but coding.
    visitLimit: typeof team.dailyVisitLimit === 'number' ? team.dailyVisitLimit : null,
    allowExceed: team.allowExceedCapacity === true,
  }];
}

/**
 * One member's own limit, which replaces the team's while capacity is per member. OPTIMA keeps
 * these on the team as `memberCapacities`; the older shape carried `capacityOverride` on the
 * member row, and that is still read so a stale gateway keeps working.
 */
function memberCapOf(team, member) {
  const uid = String(member.id ?? member.userId);
  const own = (team.memberCapacities ?? []).find((c) => String(c.userId) === uid);
  if (own && typeof own.dailyLimit === 'number') return own.dailyLimit;
  return member.capacityOverride ?? null;
}

/**
 * The members of this team whose OWN facility is the one the item came from.
 *
 * "A member receives work from their own facility first. Only when their own
 * facility has no more eligible work is spare capacity used for other
 * facilities." (AA-US-007, and the same rule in 010, 012 and 013.)
 *
 * Resolved here rather than in Distribute because the comparison needs the
 * FACILITY dimension's own normalisation and alias table - a work item carries
 * a health licence and one facility can hold several, so a raw string compare
 * would say no to a member who does work there.
 *
 * `defaultBranch` is OPTIMA's own answer to "own facility"; `branches` is the
 * wider set a member may work and is deliberately NOT used, or every member of
 * a multi-branch vendor would own every facility.
 */
function ownFacilityMembersOf(team, group, item) {
  const dim = dimByCode.FACILITY;
  const key = (v) => keyFor(dim, v);
  const want = key(item.facilityId);
  if (!want) return [];
  const byId = Object.fromEntries(
    (team.members ?? []).map((m) => [String(m.userId ?? m.id), m]),
  );
  return availableMembers(group, team)
    .map((m) => String(m.id ?? m.userId))
    .filter((uid) => {
      const own = byId[uid]?.user?.defaultBranch?.healthLicense;
      return own != null && key(own) === want;
    });
}

/** The same, for the visit half of the limit. */
function memberVisitCapOf(team, member) {
  const uid = String(member.id ?? member.userId);
  const own = (team.memberCapacities ?? []).find((c) => String(c.userId) === uid);
  return own && typeof own.dailyVisitLimit === 'number' ? own.dailyVisitLimit : null;
}

function specificityOf(criteria) {
  let constrained = 0;
  let narrowness = 0;
  for (const c of criteria ?? []) {
    if (c.operator === 'ANY' || !(c.values ?? []).length) continue;
    constrained += 1;
    // The threshold operators carry one value and so score a full 100, which is what
    // sends an expensive claim to the high-cost group over the general one.
    narrowness += c.operator === 'NOT_IN' ? 1 : Math.floor(100 / c.values.length);
  }
  return constrained * 1000 + narrowness;
}

/**
 * A group inherits its team's rule and narrows it. Same dimension, group wins,
 * unless the team locked that dimension: a locked criterion applies to every
 * group as written and the group's own clause on it is ignored.
 *
 * Ignored rather than treated as a non-match, so locking a dimension on a team
 * whose groups were already configured on it narrows the run instead of
 * emptying it.
 */
function mergeCriteria(team = [], group = []) {
  const locked = new Set(team.filter((c) => c.locked).map((c) => c.dimension));
  const out = new Map();
  for (const c of team) out.set(c.dimension, c);
  for (const c of group) if (!locked.has(c.dimension)) out.set(c.dimension, c);
  return [...out.values()];
}

/* ── v2 shape adapter ──────────────────────────────────────────────────────
   Turns the legacy named fields into criteria so there is exactly one matcher
   rather than two code paths. Drops out entirely once T-0002 returns criteria. */
function criteriaFromLegacy(team, g) {
  const out = [];
  const push = (dimension, operator, values) => out.push({ dimension, operator, values });

  if ((g.workItemTypes ?? []).length) push('WORK_ITEM_TYPE', 'IN', g.workItemTypes);

  const scope = g.encounterScope ?? team.encounterScope;
  if (scope && scope !== 'BOTH') push('ENCOUNTER_TYPE', 'IN', [scope]);

  if (team.logicAxis === 'PAYER') {
    if (g.payerCatchAll) push('PAYER', 'ANY', []);
    else if ((g.payers ?? []).length) push('PAYER', 'IN', g.payers.map(String));
  } else if ((g.departments ?? []).length) {
    push('DEPARTMENT', 'IN', g.departments);
  }

  if ((g.claimStatuses ?? []).length) push('CLAIM_STATUS', 'IN', g.claimStatuses);
  return out;
}

/** The rule the matcher actually runs for this group. */
function effectiveCriteriaOf(team, g) {
  if ((g.effectiveCriteria ?? []).length) return g.effectiveCriteria;
  if ((g.criteria ?? []).length || (team.criteria ?? []).length) {
    return mergeCriteria(team.criteria, g.criteria);
  }
  return criteriaFromLegacy(team, g);
}

/**
 * Facility gate. A branch may carry several health licences since OPTIMA-4657,
 * so this is a membership test over a list, not an equality check.
 */
function servesFacility(team, item) {
  const branches = team.branches ?? [];
  if (!branches.length) return true;
  return branches.some((b) => {
    const licences = b.healthLicenses ?? (b.healthLicense != null ? [b.healthLicense] : []);
    return licences.some((l) => String(l) === String(item.facilityId));
  }) || String(team.branchId ?? '') === String(item.branchId);
}

/**
 * Members who can actually be given work tonight.
 *
 * Somebody on leave is still a member of the group, so they come back from
 * T-0002; they just cannot take anything. Filtering here rather than in
 * Distribute keeps them out of `userIds` too, so T-0003 and T-004 are not
 * asked for the capacity of people who are away.
 *
 * Absent field means available: an older T-0002 that does not select
 * unavailableToday must not silently empty every pool.
 */
const availableMembers = (g, team) => {
  // A group's roster arrives one of two ways. The prototype and the captured
  // fixtures carry `members[]` objects; the real OptimaTeamGroup serves
  // `memberIds` (raw ids) and its `members` are plain Users with no
  // unavailability on them. Selecting only `memberIds` therefore left this
  // returning [] - every group resolved to nobody, nothing was ever assigned,
  // and the run still reported success with matched == ranked.
  const roster = (g.members ?? []).length
    ? g.members
    : (g.memberIds ?? []).map((id) => ({ id: String(id) }));

  // Unavailability lives on the TEAM's member rows (OptimaTeamMember), never
  // on a group's. Look it up there when the group rows cannot carry it.
  const away = new Set(
    ((team && team.members) || [])
      .filter((m) => m.unavailableToday === true)
      .map((m) => String(m.userId ?? m.id)),
  );

  return roster.filter(
    (m) => m.unavailableToday !== true && !away.has(String(m.id ?? m.userId)),
  );
};

/* ── match ─────────────────────────────────────────────────────────────── */

const assignments = [];
const unmatched = [];
const memberIds = new Set();

for (const item of ranked) {
  const candidates = [];
  let nearest = null;

  for (const t of teams) {
    if (!servesFacility(t, item)) continue;
    for (const g of t.groups ?? []) {
      if (g.active === false) continue;
      const eff = effectiveCriteriaOf(t, g);
      if (criteriaAccept(eff, item)) {
        candidates.push({ team: t, group: g, eff, spec: specificityOf(eff) });
      } else if (!nearest) {
        const c = rejectingCriterion(eff, item);
        nearest = { group: g.name, dimension: c?.dimension ?? null };
      }
    }
  }

  if (!candidates.length) {
    unmatched.push({
      id: item.id,
      workItemType: item.workItemType,
      department: item.department,
      payer: item.payer,
      reason: nearest
        ? `No group accepts this item (nearest '${nearest.group}' rejected on ${nearest.dimension})`
        : 'No group accepts this item',
      rejectedOn: nearest?.dimension ?? null,
    });
    continue;
  }

  // Narrowest wins. Ties resolve on group id so a rerun of the same input
  // allocates the same way; array order is insertion order and is not stable.
  candidates.sort((a, b) => b.spec - a.spec || String(a.group.id).localeCompare(String(b.group.id)));
  const best = candidates[0];
  const members = availableMembers(best.group, best.team).map((m) => String(m.id ?? m.userId));
  members.forEach((m) => memberIds.add(m));

  assignments.push({
    ...item,
    teamId: best.team.id,
    teamName: best.team.name,
    groupId: best.group.id,
    groupName: best.group.name,
    groupMembers: members,
    // Total roster vs who can actually take work today. Distribute needs both
    // to tell "nobody is in this group" from "everybody in it is on leave",
    // which send a supervisor to two different places.
    groupRoster: ((best.group.members ?? []).length || (best.group.memberIds ?? []).length),
    // Capacity rides with the team that won, because it is the team's own
    // setting. Per-member overrides come along on the member rows.
    capacityRules: capacityRulesOf(best.team),
    uniformCapacity: best.team.uniformCapacity !== false,
    // The team shares the day's work out evenly and uses no limit at all (AA-US-003).
    equalShare: best.team.equalShare === true,
    memberCaps: Object.fromEntries(
      availableMembers(best.group, best.team).map((m) => [
        String(m.id ?? m.userId),
        memberCapOf(best.team, m),
      ]),
    ),
    // Who may take this item from their own facility. Distribute offers these
    // first and falls through to the rest only when none of them has room.
    ownFacilityMembers: ownFacilityMembersOf(best.team, best.group, item),
    memberVisitCaps: Object.fromEntries(
      availableMembers(best.group, best.team).map((m) => [
        String(m.id ?? m.userId),
        memberVisitCapOf(best.team, m),
      ]),
    ),
    // Every group that accepted, narrowest first, so Distribute can fall
    // through to the next one when the winner has no capacity left.
    groupFallbacks: candidates.slice(1).map((c) => {
      const ids = availableMembers(c.group, c.team).map((m) => String(m.id ?? m.userId));
      // Fallback members need capacity fetched too, or Distribute reads them
      // as zero and the fallback can never fire.
      ids.forEach((m) => memberIds.add(m));
      return { groupId: c.group.id, groupName: c.group.name, teamId: c.team.id, members: ids };
    }),
  });
}

return [{
  json: {
    assignments,
    unmatched,
    userIds: [...memberIds],
    teamId: assignments[0]?.teamId ?? null,
    workItemTypes: [...new Set(assignments.map((a) => a.workItemType))],
  },
}];
