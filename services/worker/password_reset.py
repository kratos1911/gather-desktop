"""Public recovery form. Supabase alone exchanges tokens and changes passwords."""
import base64
from hashlib import sha256
import json
import re


AUTH_ORIGIN = 'https://fatolholcjxpwocnpzws.supabase.co'
RESET_PATH = '/reset-password'

SCRIPT = r"""
(() => {
  const token = new URLSearchParams(location.hash.slice(1)).get("token_hash");
  history.replaceState(null, "", "/reset-password");
  const form = document.querySelector("form");
  const status = document.querySelector("#status");
  const password = document.querySelector("#password");
  const confirm = document.querySelector("#confirm");
  const button = form.querySelector("button");
  let session = null;
  const validToken = /^[A-Za-z0-9_-]{20,200}$/.test(token ?? "");
  form.hidden = !validToken;
  status.textContent = validToken
    ? "Choose a new password with at least 12 characters."
    : "This link is missing or invalid. Request a new reset link in Gather.";

  async function auth(path, method, body) {
    return fetch(AUTH + path, {
      method,
      headers: {
        apikey: KEY,
        "Content-Type": "application/json",
        ...(session ? { Authorization: "Bearer " + session } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(10000),
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!validToken || button.disabled || form.hidden) return;
    const value = password.value;
    if (value.length < 12 || value.length > 1024 || value !== confirm.value) {
      status.textContent = "Use at least 12 characters and make sure both passwords match.";
      return;
    }
    button.disabled = true;
    try {
      if (!session) {
        const response = await auth("/verify", "POST", { type: "recovery", token_hash: token });
        if (response.status === 400 || response.status === 401 || response.status === 403) {
          form.hidden = true;
          status.textContent = "This link has expired or was already used. Request a new reset link in Gather.";
          return;
        }
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!/^[A-Za-z0-9._-]{20,8192}$/.test(data.access_token ?? "")) throw new Error();
        session = data.access_token;
      }
      const response = await auth("/user", "PUT", { password: value });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          session = null;
          form.hidden = true;
          status.textContent = "This session has expired. Request a new reset link in Gather.";
        } else if (response.status === 400 || response.status === 422) {
          status.textContent = "Choose a different, stronger password and try again.";
        } else {
          throw new Error();
        }
        return;
      }
      form.hidden = true;
      status.textContent = "Password updated. Return to Gather and sign in with your new password.";
      void auth("/logout?scope=local", "POST").catch(() => {});
      session = null;
    } catch {
      status.textContent = "The reset could not finish. Try again or request a fresh link in Gather.";
    } finally {
      password.value = "";
      confirm.value = "";
      button.disabled = false;
    }
  });
})();
"""


async def serve_password_reset(scope, send, key):
    if (scope['method'] != 'GET' or scope.get('query_string')
            or not isinstance(key, str) or not re.fullmatch(r'sb_publishable_[A-Za-z0-9_-]{1,512}', key)):
        return False

    script = (f'const AUTH={json.dumps(AUTH_ORIGIN + "/auth/v1")};'
              f'const KEY={json.dumps(key)};' + SCRIPT).encode()
    script_hash = base64.b64encode(sha256(script).digest())
    csp = (b"default-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none';"
           b" style-src 'unsafe-inline'; connect-src " + AUTH_ORIGIN.encode()
           + b"; script-src 'sha256-" + script_hash + b"'")
    html = b"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Reset your Gather password</title><style>
body{margin:0;background:#11161d;color:#f4f4f1;font:17px/1.55 "Segoe UI",sans-serif}
main{max-width:32rem;margin:8vh auto;padding:1.5rem}h1{font-size:2rem;line-height:1.2}
p{color:#c4ced9}label,input{display:block}input,button{font:inherit;border-radius:.55rem}
input{box-sizing:border-box;width:100%;margin:.25rem 0 1rem;padding:.7rem;background:#1e2733;border:1px solid #8793a2;color:inherit}
button{padding:.7rem 1rem;border:0;background:#ffad96;color:#13171d;font-weight:600}
button:disabled{opacity:.65}button:focus-visible,input:focus-visible{outline:2px solid #ffad96;outline-offset:3px}
</style><main><h1>Reset your Gather password</h1>
<p id="status" role="status">Open the reset link sent to your email.</p>
<form hidden><label for="password">New password</label>
<input id="password" type="password" autocomplete="new-password" required minlength="12" maxlength="1024">
<label for="confirm">Confirm new password</label>
<input id="confirm" type="password" autocomplete="new-password" required minlength="12" maxlength="1024">
<button type="submit">Update password</button></form></main><script>""" + script + b"</script></html>"
    scope.get('gather.body_complete', lambda: None)()
    await send({'type':'http.response.start','status':200,'headers':[
        (b'content-type',b'text/html; charset=utf-8'),(b'cache-control',b'no-store'),
        (b'content-security-policy',csp),(b'referrer-policy',b'no-referrer'),
        (b'x-content-type-options',b'nosniff')]})
    await send({'type':'http.response.body','body':html})
    return True
