// Spread each group's matched items across that group's members.
//
// Three rules, in order:
//   1. Highest-ranked item first.
//   2. To the least *utilised* eligible member, not the least loaded. A member
//      capped at 200 and one capped at 50 both sitting on 20 items are not
//      equally busy, and sorting on the raw count starves the bigger cap.
//   3. When the winning group has no capacity left, fall through to the next
//      narrowest group that also accepted the item, rather than stranding work
//      next to idle people. Match Groups supplies those in `groupFallbacks`.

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

const matched = $('Match Groups').first().json;
const kpiRaw = toolData('Step 2 - Assigned Counts', 'FX Step 2 - Assigned Counts');
const capRaw = toolData('Step 3 - Capacities', 'FX Step 3 - Capacities');

const counts = kpiRaw.data?.usersWorkTypeAssignedCounts ?? kpiRaw.usersWorkTypeAssignedCounts ?? [];
/**
 * Fallback only. Capacity is the team's own setting and now travels on the
 * assignment from T-0002, which is where the wizard writes it. T-004 stays
 * wired so a gateway that has not been updated still works, and because it is
 * the only source when a member's caps come from an assignment setting rather
 * than from the team.
 */
const caps = capRaw.data?.effectiveAssignmentSettings ?? capRaw.effectiveAssignmentSettings ?? [];

const AUTH = ['AUTHORIZATION_SUBMISSION', 'AUTHORIZATION_RESUBMISSION'];

const assignedBy = {};
for (const c of counts) {
  const uid = String(c.userId);
  assignedBy[uid] = (assignedBy[uid] ?? 0) + (c.assigned ?? 0);
}

/**
 * Capacities come back one row per (user, team) when teamId is null, so a
 * member of several teams appears more than once. Take the LOWEST cap: the
 * caps are per-team commitments and honouring the smallest is the only choice
 * that cannot overcommit someone. Keyed assignment would silently let row
 * order decide.
 */
const state = {};
for (const c of caps) {
  const uid = String(c.userId);
  const maxAuth = c.maxAuth ?? 0;
  const maxClaim = c.maxClaim ?? 0;
  if (!state[uid]) {
    state[uid] = { maxAuth, maxClaim, used: assignedBy[uid] ?? 0, visits: new Set(), teams: 1 };
  } else {
    state[uid].maxAuth = Math.min(state[uid].maxAuth, maxAuth);
    state[uid].maxClaim = Math.min(state[uid].maxClaim, maxClaim);
    state[uid].teams += 1;
  }
}

/** Which capacity family a work item type draws from. */
const familyOf = (wit) => (AUTH.includes(wit) ? 'AUTH' : 'CLAIM');

/**
 * The cap for one member on one work item type.
 *
 * The team's own rules win, because that is what an admin edited on the Rules
 * step: a per-member override first, then the team's limit for that family.
 * T-004 is consulted only when the team carried nothing, which is a gateway
 * that has not been updated yet.
 */
/**
 * Running total for one member. T-004 seeds it where it has a row, but a
 * member can now be capped entirely by the team, so the entry has to exist
 * whether or not an assignment setting was returned for them.
 */
const stateOf = (uid) => {
  if (!state[uid]) {
    state[uid] = { maxAuth: 0, maxClaim: 0, used: assignedBy[uid] ?? 0, visits: new Set(), teams: 0 };
  }
  return state[uid];
};

const capOf = (uid, wit, item) => {
  const family = familyOf(wit);
  if (item) {
    const override = (item.memberCaps ?? {})[String(uid)];
    if (item.uniformCapacity === false && typeof override === 'number') return override;
    const rule = (item.capacityRules ?? []).find((c) => c.family === family);
    if (rule && typeof rule.limit === 'number') return rule.limit;
  }
  const r = stateOf(uid);
  return family === 'AUTH' ? r.maxAuth : r.maxClaim;
};

/** Does this family keep allocating past the limit? Team setting, then T-004. */
const allowsExceed = (wit, item) =>
  ((item?.capacityRules ?? []).find((c) => c.family === familyOf(wit)) ?? {}).allowExceed === true;
const capLeft = (uid, wit, item) => Math.max(0, capOf(uid, wit, item) - stateOf(uid).used);

/**
 * The visit half of the limit (AA-US-003, AA-US-010).
 *
 * "Both limits apply: up to 180 visits and up to 250 bill numbers per coder,
 * whichever is reached first. If 150 visits already add up to 250 bills, the
 * coder gets those 150 visits only."
 *
 * Counted as DISTINCT visits, so the several bills of one visit cost a member
 * one visit, not several - which is the whole reason the limit is expressed in
 * visits as well as bills.
 */
const visitCapOf = (uid, item) => {
  if (!item) return null;
  const override = (item.memberVisitCaps ?? {})[String(uid)];
  if (item.uniformCapacity === false && typeof override === 'number') return override;
  const rule = (item.capacityRules ?? []).find((c) => c.family === familyOf(item.workItemType));
  return rule && typeof rule.visitLimit === 'number' ? rule.visitLimit : null;
};

/** Would taking this item put the member over their visit limit? */
const visitRoom = (uid, item) => {
  const cap = visitCapOf(uid, item);
  if (cap === null) return true;
  const seen = stateOf(uid).visits;
  // A visit already open with this member costs nothing more.
  if (item.visitId && seen.has(String(item.visitId))) return true;
  return seen.size < cap;
};

/**
 * The team shares the day's work out evenly and uses no limit (AA-US-003). Both Phase 1 submission
 * teams run this way, so it is not an edge case.
 */
const sharesEqually = (item) => item?.equalShare === true;

/**
 * Fraction of this member's cap already consumed. Unknown cap sorts last.
 *
 * On an equal-share team there is no cap to be a fraction of, so the raw count is the ordering:
 * always handing the next item to whoever holds fewest is what keeps the spread within one item.
 * Returning Infinity here instead - which is what an absent cap used to produce - made every member
 * compare equal, and the name tiebreak then sent the entire day to whoever sorted first.
 */
const utilisation = (uid, wit, item) => {
  if (sharesEqually(item)) return stateOf(uid).used;
  const cap = capOf(uid, wit, item);
  if (!cap) return Infinity;
  return stateOf(uid).used / cap;
};

/** Eligible members of one group, least utilised first. */
function poolFor(memberIds, wit, item) {
  return (memberIds ?? [])
    // An equal-share team has no limit to run out of, and a family set to keep allocating past its
    // limit never runs out either. Without the first of these, capLeft is 0 for an uncapped member,
    // the pool comes back empty and an equal-share team is allocated nothing at all.
    .filter(
      (uid) =>
        // The visit limit is never waived by equal share or by allowExceed: it
        // is a different count, and a team that shares equally still cannot
        // hand one coder more visits than the team allows.
        visitRoom(uid, item) &&
        (sharesEqually(item) || allowsExceed(wit, item) || capLeft(uid, wit, item) > 0),
    )
    .sort(
      (a, b) =>
        utilisation(a, wit, item) - utilisation(b, wit, item) ||
        String(a).localeCompare(String(b)),
    );
}

const perAssignee = {};
const overflow = [];
const fallbackUsed = [];

/**
 * Which member already holds each visit.
 *
 * "All bills under one visit are assigned to the same coder" (AA-US-010, and
 * AA-US-007's visit-level section). Splitting a visit across two coders is the
 * thing that rule exists to prevent, so once a visit is placed every later bill
 * on it follows - ahead of the pool, and without re-testing the bill limit,
 * because finishing a visit matters more than the ceiling it crosses. The
 * member's count still rises, so the excess is visible rather than hidden.
 */
const visitOwner = new Map();
const visitKept = [];
/** Items that went outside their own facility because nobody there had room. */
const crossFacility = [];

for (const item of matched.assignments) {
  // The winning group first, then every other group that accepted, narrowest
  // first. Identical to the old behaviour whenever the winner has room.
  const tiers = [
    { groupId: item.groupId, groupName: item.groupName, teamId: item.teamId, members: item.groupMembers },
    ...(item.groupFallbacks ?? []),
  ];

  let placed = null;

  // A visit already placed goes back to the same member, whichever tier they
  // were found in, so the visit stays whole.
  const visitKey = item.visitId ? String(item.visitId) : null;
  const owner = visitKey ? visitOwner.get(visitKey) : null;
  if (owner) {
    const tier = tiers.find((t) => (t.members ?? []).some((m) => String(m) === owner.uid)) ?? owner.tier;
    placed = { tier, uid: owner.uid, depth: owner.depth };
    visitKept.push({ id: item.id, visitId: visitKey, assigneeId: owner.uid });
  }

  if (!placed) {
    // Own facility first, then everyone else. Two passes rather than a sort
    // key, because the rule is a precedence and not a tie-break: a member from
    // the item's own facility takes it even when somebody elsewhere is less
    // loaded. Spare capacity goes to other facilities only once nobody from
    // the item's own facility can take it.
    const own = new Set((item.ownFacilityMembers ?? []).map(String));
    const passes = own.size ? [(uid) => own.has(String(uid)), () => true] : [() => true];

    outer: for (const admits of passes) {
      for (let i = 0; i < tiers.length; i += 1) {
        const pool = poolFor((tiers[i].members ?? []).filter(admits), item.workItemType, item);
        if (!pool.length) continue;
        placed = { tier: tiers[i], uid: pool[0], depth: i };
        if (!own.has(String(pool[0])) && own.size) crossFacility.push({ id: item.id, assigneeId: pool[0] });
        break outer;
      }
    }
  }

  if (!placed) {
    overflow.push({
      id: item.id,
      groupName: item.groupName,
      triedGroups: tiers.length,
      reason: (item.groupMembers ?? []).length
        ? `No capacity in ${tiers.length} accepting group(s)`
        : item.groupRoster
          ? `All ${item.groupRoster} member(s) of the group are unavailable today`
          : 'Group has no members',
    });
    continue;
  }

  const { tier, uid, depth } = placed;
  stateOf(uid).used += 1;
  if (visitKey) {
    stateOf(uid).visits.add(visitKey);
    if (!visitOwner.has(visitKey)) visitOwner.set(visitKey, { uid, tier, depth });
  }
  if (depth > 0) {
    fallbackUsed.push({ id: item.id, from: item.groupName, to: tier.groupName, depth });
  }

  const key = `${uid}|${item.workItemType}`;
  if (!perAssignee[key]) {
    perAssignee[key] = {
      assigneeId: uid,
      workItemType: item.workItemType,
      teamId: tier.teamId,
      groupName: tier.groupName,
      workItemIds: [],
    };
  }
  perAssignee[key].workItemIds.push(item.id);
}

const batches = Object.values(perAssignee);
const dryRun = $('extractInfo').first().json.dryRun;
const multiTeam = Object.values(state).filter((r) => r.teams > 1).length;

if (!batches.length) {
  return [{ json: {
    skipped: true,
    reason: 'No capacity anywhere',
    overflowCount: overflow.length,
    overflow,
    dryRun,
    workItemIds: [],
    assigneeId: null,
  } }];
}

return batches.map((b, i) => ({ json: {
  ...b,
  itemCount: b.workItemIds.length,
  overflowCount: overflow.length,
  fallbackCount: fallbackUsed.length,
  // Bills that followed their visit rather than the pool.
  visitKeptCount: visitKept.length,
  crossFacilityCount: crossFacility.length,
  multiTeamMembers: multiTeam,
  // The detail rides on the first batch only, so Summarise can report why work
  // was not placed without every batch repeating the same list. Previously
  // these were returned only when nothing at all could be assigned, so a run
  // that placed most of its work reported a count with no reasons behind it.
  overflow: i === 0 ? overflow : [],
  fallback: i === 0 ? fallbackUsed : [],
  dryRun,
} }));
