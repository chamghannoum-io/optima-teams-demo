"""End-to-end smoke test of the OPTIMA v2 team model against io-optima-dev.

Every check is a real GraphQL call through the gateway, so it exercises the schema, the service
layer and the actual MySQL schema - the three things the mocked unit tests cannot see. The team
it creates is named ZZ-SMOKE-* and is deleted at the end unless --keep is passed.

Run:  python tools/dev-smoke.py [--keep]
Needs: /tmp/tok_rcm from dev-login.py
"""

import json
import pathlib
import sys
import time
import urllib.error
import urllib.request

GRAPHQL = "https://api.opt-dev.iohealth.com/gateway/graphql"
TOKEN = pathlib.Path("/tmp/tok_rcm")

passed, failed = [], []


def call(query, variables=None):
    body = json.dumps({"query": query, "variables": variables or {}}).encode()
    request = urllib.request.Request(
        GRAPHQL,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + TOKEN.read_text(encoding="utf-8").strip(),
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        return {"errors": [{"message": f"HTTP {error.code}"}]}


def check(name, condition, detail=""):
    (passed if condition else failed).append(name)
    print(f"  {'PASS' if condition else 'FAIL'}  {name}" + (f"   {detail}" if detail else ""))


CREATE = """
mutation C($input: OptimaTeamInput!) {
  optimaTeamCreate(input: $input) {
    id name dailyLimit dailyVisitLimit uniformCapacity allowExceedCapacity equalShare
    capacity visitCapacity
    criteria { dimension operator values locked }
    groups { id name criteria { dimension operator values locked } }
  }
}
"""

READ = """
query R($id: ID!) {
  optimaTeam(id: $id) {
    id name active dailyLimit dailyVisitLimit uniformCapacity allowExceedCapacity equalShare
    capacity visitCapacity
    criteria { dimension operator values locked }
    groups { id name criteria { dimension operator values locked } }
    memberCapacities { userId dailyLimit dailyVisitLimit }
  }
}
"""

UPDATE = """
mutation U($id: ID!, $input: OptimaTeamInput!) {
  optimaTeamUpdate(id: $id, input: $input) {
    id name active dailyLimit dailyVisitLimit equalShare
    criteria { dimension } groups { id name }
  }
}
"""


def main():
    keep = "--keep" in sys.argv
    if not TOKEN.exists():
        print("no token - run tools/dev-login.py first")
        return 1

    stamp = time.strftime("%H%M%S")
    name = f"ZZ-SMOKE-{stamp}"

    print("\n1. Create a Medical Coding OP team (criteria + locked clauses + groups + both limits)")
    created = call(
        CREATE,
        {
            "input": {
                "name": name,
                "description": "OPTIMA v2 smoke test. Safe to delete.",
                "active": True,
                "branchIds": ["20"],
                "criteria": [
                    {"dimension": "FACILITY", "operator": "IN", "values": ["20"], "locked": True},
                    {
                        "dimension": "WORK_ITEM_TYPE",
                        "operator": "IN",
                        "values": ["CLAIM_VALIDATION"],
                        "locked": True,
                    },
                ],
                "groups": [
                    {
                        "name": "High volume payer",
                        "criteria": [
                            {"dimension": "PAYER", "operator": "IN", "values": ["DAMAN"]},
                            # Restates a LOCKED team dimension: the server must strip it.
                            {
                                "dimension": "FACILITY",
                                "operator": "IN",
                                "values": ["99"],
                                "locked": True,
                            },
                        ],
                    },
                    {"name": "Everything else", "criteria": []},
                ],
                "dailyLimit": 250,
                "dailyVisitLimit": 180,
                "uniformCapacity": True,
                "allowExceedCapacity": False,
                "equalShare": False,
            }
        },
    )
    if created.get("errors"):
        print("  FAIL  create:", created["errors"][0].get("message")[:200])
        return 1
    team = created["data"]["optimaTeamCreate"]
    team_id = team["id"]
    print(f"  created id={team_id}")

    check("create returns the bill limit", team["dailyLimit"] == 250, str(team["dailyLimit"]))
    check("create returns the visit limit", team["dailyVisitLimit"] == 180, str(team["dailyVisitLimit"]))
    check("team keeps 2 criteria", len(team["criteria"] or []) == 2)
    check("team keeps 2 groups", len(team["groups"] or []) == 2, "THE BUG THAT BROKE DEV")

    print("\n2. Read it back (persistence, not just the write response)")
    read = call(READ, {"id": team_id})
    if read.get("errors"):
        print("  FAIL  read:", read["errors"][0].get("message")[:200])
        return 1
    stored = read["data"]["optimaTeam"]
    check("reads back 2 criteria", len(stored["criteria"] or []) == 2)
    check("reads back 2 groups", len(stored["groups"] or []) == 2)
    check(
        "team clauses stay locked",
        all(c["locked"] for c in stored["criteria"] or []),
    )

    high = next((g for g in stored["groups"] or [] if g["name"] == "High volume payer"), None)
    group_dims = [c["dimension"] for c in (high or {}).get("criteria") or []]
    check(
        "a group cannot restate a LOCKED team dimension",
        "FACILITY" not in group_dims,
        f"group criteria = {group_dims}",
    )
    check("the group keeps its own clause", "PAYER" in group_dims)

    print("\n3. Derived capacity (0 members, so no total to add up)")
    check("capacity is null, not 0", stored["capacity"] is None, str(stored["capacity"]))
    check("visitCapacity is null, not 0", stored["visitCapacity"] is None, str(stored["visitCapacity"]))

    print("\n4. REGRESSION: saving with only name+active must not demand a capacity")
    toggled = call(UPDATE, {"id": team_id, "input": {"name": name, "active": False}})
    ok = not toggled.get("errors")
    check(
        "name+active save succeeds",
        ok,
        "" if ok else toggled["errors"][0].get("message")[:140],
    )
    if ok:
        after = call(READ, {"id": team_id})["data"]["optimaTeam"]
        check("the limit survived that save", after["dailyLimit"] == 250, str(after["dailyLimit"]))
        check("criteria survived that save", len(after["criteria"] or []) == 2)
        check("groups survived that save", len(after["groups"] or []) == 2)

    print("\n5. Equal share: the limits stop applying")
    equal = call(
        UPDATE,
        {"id": team_id, "input": {"name": name, "equalShare": True, "dailyLimit": None}},
    )
    check(
        "equal share accepted without a limit",
        not equal.get("errors"),
        "" if not equal.get("errors") else equal["errors"][0].get("message")[:140],
    )

    print("\n6. Validation: a non-equal-share team must carry a limit")
    bad = call(
        UPDATE,
        {"id": team_id, "input": {"name": name, "equalShare": False, "dailyLimit": None}},
    )
    rejected = bool(bad.get("errors"))
    check(
        "a team with neither is rejected",
        rejected,
        bad["errors"][0].get("message")[:90] if rejected else "ACCEPTED - validation missing",
    )

    if not keep:
        print("\n7. Clean up")
        gone = call("mutation D($id: ID!) { optimaTeamDelete(id: $id) }", {"id": team_id})
        check("deleted", not gone.get("errors"),
              "" if not gone.get("errors") else gone["errors"][0].get("message")[:120])
    else:
        print(f"\n7. Kept team {team_id} ({name})")

    print(f"\n{'=' * 60}\n{len(passed)} passed, {len(failed)} failed")
    for name in failed:
        print("  FAILED:", name)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
