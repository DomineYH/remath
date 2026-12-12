#!/usr/bin/env python3
"""Resolve the effective harness/model/effort for delegated roles (MODEL-1).

Usage:
  python3 .routing/resolve_models.py                      # all roles
  python3 .routing/resolve_models.py --role implementer   # one role
  python3 .routing/resolve_models.py --overrides req.json # apply request.prompt_overrides from a file
  python3 .routing/resolve_models.py --profile high_assurance
  python3 .routing/resolve_models.py --json               # machine-readable output
  python3 .routing/resolve_models.py --fallbacks          # also list each role's quota fallback chain (MODEL-6)
  python3 .routing/resolve_models.py --role implementer --exhausted codex
                                                          # codex is out of quota: which settings now?
  python3 .routing/resolve_models.py --role task-verifier --exhausted agy --author opencode:glm-5.3-flash

Precedence per field, independently (harness, model, effort):
  1. request.prompt_overrides.roles.<role>.<field>
  2. request.prompt_overrides.default.<field>
  3. models.profiles[active_profile].roles.<role>.<field>
  4. models.roles.<role>.<field>
  5. models.default.<field>
  6. request.runtime_defaults.<field>
A value is "missing" when the key is absent, null, empty or whitespace (MODEL-1).
The host session is never resolved (MODEL-4). The policy file does not carry settings (MODEL-5).

Quota fallback (MODEL-6): --exhausted HARNESS or HARNESS:MODEL (repeatable) marks a confirmed usage
limit; by adapters.<harness>.quota_scope (default harness) it covers the whole harness or one model.
If a role's resolved settings are exhausted, the first usable candidate of models.fallback.roles.<role>
becomes effective. Candidates are skipped when exhausted, when they fail static preflight, when they
equal the failed settings, or (task-verifier/advisor) when they match --author while another usable
candidate remains. Exit 1 if any role is BLOCKED (preflight, or no usable candidate left).
"""
import argparse
import json
import sys
from pathlib import Path

FIELDS = ("harness", "model", "effort")
RETIRED = {"coordinator", "final-verifier", "final_verifier", "host"}
INDEPENDENT_ROLES = {"task-verifier", "advisor"}  # ROLE-7: prefer a model other than the author's


def missing(v):
    return v is None or (isinstance(v, str) and v.strip() == "")


def resolve_role(role, models, overrides, runtime_defaults, profile):
    prof_roles = models.get("profiles", {}).get(profile, {}).get("roles", {})
    layers = [
        (f"prompt_overrides.roles.{role}", overrides.get("roles", {}).get(role, {})),
        ("prompt_overrides.default", overrides.get("default", {})),
        (f"models.profiles.{profile}.roles.{role}", prof_roles.get(role, {})),
        (f"models.roles.{role}", models.get("roles", {}).get(role, {})),
        ("models.default", models.get("default", {})),
        ("request.runtime_defaults", runtime_defaults),
    ]
    out = {}
    for f in FIELDS:
        out[f] = {"value": None, "source": None}
        for name, layer in layers:
            v = (layer or {}).get(f)
            if not missing(v):
                out[f] = {"value": v, "source": name}
                break
    return out


def preflight(role, resolved, models):
    """Static adapter check (MODEL-3). Returns list of problems."""
    problems = []
    h, e = resolved["harness"]["value"], resolved["effort"]["value"]
    if h and h in models.get("adapters", {}):
        efforts = models["adapters"][h].get("efforts", [])
        if e and e not in efforts:
            problems.append(f"effort '{e}' not in adapters.{h}.efforts {efforts} -> BLOCKED for {role} (MODEL-3)")
        allowed_models = models["adapters"][h].get("models")
        m = resolved["model"]["value"]
        if allowed_models and m and m not in allowed_models:
            problems.append(f"model '{m}' not in adapters.{h}.models -> BLOCKED for {role} (MODEL-3)")
    return problems


def parse_spec(spec):
    h, _, m = spec.partition(":")
    return h.strip(), (m.strip() or None)


def is_exhausted(cand, exhausted, models):
    """MODEL-6(b): a harness-scope adapter is exhausted as a whole by any signal on it."""
    for h, m in exhausted:
        if cand.get("harness") != h:
            continue
        scope = models.get("adapters", {}).get(h, {}).get("quota_scope", "harness")
        if m is None or scope == "harness" or cand.get("model") == m:
            return True
    return False


def fallback_plan(role, resolved, models, exhausted, author):
    """Return (effective settings or None, candidate list with status) for MODEL-6."""
    primary = {f: resolved[f]["value"] for f in FIELDS}
    chain = (models.get("fallback") or {}).get("roles", {}).get(role) or []
    primary_out = bool(exhausted) and is_exhausted(primary, exhausted, models)
    rows = []
    for c in chain:
        cand = {f: c.get(f) for f in FIELDS}
        if cand == primary:
            reason = "same_as_failed" if primary_out else "same_as_primary"
        elif is_exhausted(cand, exhausted, models):
            reason = "exhausted"
        elif preflight(role, {f: {"value": cand[f]} for f in FIELDS}, models):
            reason = "preflight"
        else:
            reason = None
        rows.append({"candidate": cand, "skip": reason})
    if author and role in INDEPENDENT_ROLES:
        usable = [r for r in rows if r["skip"] is None]
        same = [r for r in usable if (r["candidate"]["harness"], r["candidate"]["model"]) == author]
        if same and len(usable) > len(same):
            for r in same:
                r["skip"] = "author_independence"
    if not primary_out:
        return primary, rows
    for r in rows:
        if r["skip"] is None:
            return r["candidate"], rows
    return None, rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--routing-dir", default=None, help="directory holding models.json (default: this script's directory)")
    ap.add_argument("--role", help="resolve one role only")
    ap.add_argument("--overrides", help="JSON file containing a request or a prompt_overrides object")
    ap.add_argument("--profile", help="override models.active_profile for this resolution")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--fallbacks", action="store_true", help="list each role's quota fallback chain (MODEL-6)")
    ap.add_argument("--exhausted", action="append", default=[], metavar="HARNESS[:MODEL]",
                    help="confirmed usage/quota limit; repeatable (MODEL-6)")
    ap.add_argument("--author", metavar="HARNESS:MODEL",
                    help="settings that authored the work under review; task-verifier/advisor prefer others (ROLE-7)")
    a = ap.parse_args()
    exhausted = [parse_spec(s) for s in a.exhausted]
    author = parse_spec(a.author) if a.author else None
    if author and author[1] is None:
        print("ERROR: --author needs HARNESS:MODEL", file=sys.stderr)
        return 2

    rdir = Path(a.routing_dir) if a.routing_dir else Path(__file__).resolve().parent
    models = json.loads((rdir / "models.json").read_text(encoding="utf-8"))
    policy_path = rdir / "jev_task_routing.json"
    policy_roles = list(json.loads(policy_path.read_text(encoding="utf-8")).get("roles", {})) if policy_path.exists() else list(models["roles"])

    overrides, runtime_defaults = {}, {}
    if a.overrides:
        req = json.loads(Path(a.overrides).read_text(encoding="utf-8"))
        overrides = req.get("prompt_overrides", req) or {}
        runtime_defaults = req.get("runtime_defaults", {}) or {}
        bad = (set(overrides.get("roles", {})) & RETIRED) | (set(overrides.get("roles", {})) - set(policy_roles))
        if bad:
            print(f"ERROR: prompt_overrides name unregistered or retired role IDs {sorted(bad)} (MODEL-2/MODEL-4)", file=sys.stderr)
            return 2

    profile = a.profile or models.get("active_profile", "standard")
    if profile not in models.get("profiles", {}):
        print(f"ERROR: profile '{profile}' not defined in models.json", file=sys.stderr)
        return 2

    roles = [a.role] if a.role else policy_roles
    if a.role and a.role not in policy_roles:
        print(f"ERROR: unknown role '{a.role}'; registered: {policy_roles}", file=sys.stderr)
        return 2

    fb_cfg = models.get("fallback") or {}
    show_fb = a.fallbacks or bool(exhausted)
    result, blocked = {}, 0
    for r in roles:
        res = resolve_role(r, models, overrides, runtime_defaults, profile)
        probs = preflight(r, res, models)
        unresolved = [f for f in FIELDS if res[f]["value"] is None]
        info = {"resolved": res, "problems": probs, "unresolved_fields": unresolved}
        if show_fb:
            effective, rows = fallback_plan(r, res, models, exhausted, author)
            overridden = any((res[f]["source"] or "").startswith("prompt_overrides") for f in FIELDS)
            mode = fb_cfg.get("mode", "off") if fb_cfg else "off"
            info["fallback"] = {
                "mode": "ask" if overridden and mode == "auto" else mode,
                "candidates": rows,
                "effective": effective,
                "switched": effective is not None and effective != {f: res[f]["value"] for f in FIELDS},
            }
            if effective is None:
                probs.append("quota_exhausted: no usable fallback candidate -> BLOCKED (MODEL-6)")
            elif info["fallback"]["switched"] and info["fallback"]["mode"] == "off":
                probs.append("quota_exhausted: fallback mode is off -> BLOCKED (MODEL-6)")
        result[r] = info
        blocked += bool(probs)

    if a.json:
        print(json.dumps({"profile": profile, "roles": result}, indent=2))
    else:
        print(f"profile: {profile}")
        for r, info in result.items():
            res = info["resolved"]
            print(f"\n{r}")
            for f in FIELDS:
                v, src = res[f]["value"], res[f]["source"]
                print(f"  {f:8} = {v!s:20} <- {src or '(unset: omit argument, use verified launch default)'}")
            fb = info.get("fallback")
            if fb is not None:
                if not fb["candidates"]:
                    print("  fallback: none declared (quota exhaustion -> BLOCKED)")
                else:
                    print(f"  fallback (mode {fb['mode']}):")
                    for i, row in enumerate(fb["candidates"], 1):
                        c = row["candidate"]
                        tag = "usable" if row["skip"] is None else f"skip: {row['skip']}"
                        label = f"{c['harness']}/{c['model']}/{c['effort']}"
                        print(f"    {i}. {label:36} [{tag}]")
                if fb["switched"]:
                    e = fb["effective"]
                    verb = "relaunch on" if fb["mode"] == "auto" else ("ask the user; first usable" if fb["mode"] == "ask" else "mode off -> BLOCKED; first usable would be")
                    print(f"  => exhausted: {verb} {e['harness']}/{e['model']}/{e['effort']}")
            for p in info["problems"]:
                print(f"  !! {p}")
        print(f"\n{len(result)} role(s), {blocked} BLOCKED by static preflight" + (" or quota" if show_fb else ""))
    return 1 if blocked else 0


if __name__ == "__main__":
    sys.exit(main())
