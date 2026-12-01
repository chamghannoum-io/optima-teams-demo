"""Log the dev accounts in and leave their tokens in files, printing no secret.

The shell cannot source this .env: at least one password contains a character `.` treats as
syntax, so `$OPTIMA_RCM_PASSWORD` arrived empty and Keycloak answered "Invalid user credentials"
about a password it never saw. This reads the file as text, so nothing is interpreted.

Run:  python <this file>
Writes: /tmp/tok_rcm, /tmp/tok_coder   (plus /tmp/tok_<n>.exp with the expiry epoch)
"""

import json
import os
import pathlib
import time
import urllib.error
import urllib.request

ENV = pathlib.Path.home() / "Desktop" / "auto-allocate-optima" / ".env"
# The app does NOT use Keycloak's OIDC token endpoint. It posts JSON to a custom login API -
# see the provider bundle: `${baseUrl}/realms/${realm}/api` with appType "Vendor". A password
# grant against /protocol/openid-connect/token reaches a different validator and rejects a
# correct password, which is what sent this round in circles.
LOGIN_URL = "https://api.opt-dev.iohealth.com/auth/realms/prd-sehhati/api/login"
APP_TYPE = "Vendor"  # from https://provider.opt-dev.iohealth.com/config.js
ACCOUNTS = [("rcm", "OPTIMA_RCM"), ("coder", "OPTIMA_CODER")]


def read_env(path):
    """KEY=VALUE pairs, quotes stripped, everything else left exactly as written."""
    values = {}
    with open(path, encoding="utf-8") as handle:
        for raw in handle:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            values[key.strip()] = value
    return values


def login(username, password):
    body = json.dumps(
        {"username": username, "password": password, "appType": APP_TYPE}
    ).encode()
    request = urllib.request.Request(
        LOGIN_URL,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Accept": "*/*",
            "Origin": "https://provider.opt-dev.iohealth.com",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response), None
    except urllib.error.HTTPError as error:
        try:
            detail = json.load(error)
            return None, detail.get("error_description") or detail.get("error")
        except Exception:
            return None, f"HTTP {error.code}"
    except Exception as error:  # network, DNS, TLS
        return None, str(error)


def main():
    if not ENV.exists():
        print(f"no .env at {ENV}")
        return
    env = read_env(ENV)

    for name, prefix in ACCOUNTS:
        username = env.get(f"{prefix}_USERNAME")
        password = env.get(f"{prefix}_PASSWORD")
        if not username or not password:
            print(f"{name:6} SKIPPED - {prefix}_USERNAME/PASSWORD not in .env")
            continue

        # Keycloak looks up a username, and only falls back to email when the realm has
        # "login with email" on. .env holds an email, so try the local part too before
        # concluding the password is wrong - it is the same credential, spelled differently.
        candidates = [username]
        if "@" in username:
            candidates.append(username.split("@", 1)[0])

        token = error = None
        for candidate in candidates:
            token, error = login(candidate, password)
            if token:
                if candidate != username:
                    print(f"{name:6} note    - matched on username '{candidate}', not the email")
                username = candidate
                break

        if not token:
            # Length only: enough to tell "the file was misread" from "the password is wrong",
            # without putting any of it on screen.
            print(f"{name:6} FAILED  - {error}  (password read: {len(password)} chars)")
            continue

        # The custom API names its fields differently from OIDC; take whichever it returns.
        access = (
            token.get("access_token")
            or token.get("accessToken")
            or token.get("token")
            or token.get("id_token")
        )
        if not access:
            print(f"{name:6} FAILED  - logged in but no token field; keys: {sorted(token)}")
            continue
        expires = int(time.time()) + int(
            token.get("expires_in") or token.get("expiresIn") or 0
        )
        pathlib.Path(f"/tmp/tok_{name}").write_text(access, encoding="utf-8")
        pathlib.Path(f"/tmp/tok_{name}.exp").write_text(str(expires), encoding="utf-8")
        refresh = token.get("refresh_token") or token.get("refreshToken")
        if refresh:
            pathlib.Path(f"/tmp/tok_{name}.refresh").write_text(refresh, encoding="utf-8")
        print(
            f"{name:6} OK      - {username} -> /tmp/tok_{name}"
        )


if __name__ == "__main__":
    main()
