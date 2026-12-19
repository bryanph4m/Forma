import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { env, httpAction } from "./_generated/server";
import { REDIRECT_PATH } from "./auth";
import { clientCredentials, encryptTokens, TOKEN_URL, type TokenResponse } from "./hevy";

const http = httpRouter();

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(message: string, status = 200) {
  const back = env.APP_URL ? `<p><a href="${escape(env.APP_URL)}">Back to Forma</a></p>` : "";
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<title>Forma</title><body style="font:17px/1.5 system-ui;padding:2rem;max-width:32rem;margin:auto">` +
      `<p>${escape(message)}</p>${back}</body>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}

http.route({
  path: REDIRECT_PATH,
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const params = new URL(req.url).searchParams;
    const state = params.get("state");
    const code = params.get("code");

    // The state must match a live pending login, once. Checked before anything else.
    const sessionHash = state ? await ctx.runMutation(internal.auth.takePending, { state }) : null;
    if (!sessionHash) return page("This sign-in link expired or was already used. Go back to Forma and tap Connect again.", 400);
    if (!code) return page("Hevy wasn't connected. Go back to Forma if you want to try again.");

    const res = await fetch(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "authorization_code", code, ...clientCredentials() }),
    });
    if (!res.ok) {
      console.error(`Hevy code exchange failed: ${res.status}`); // never log the body: it holds tokens
      return page("Hevy didn't accept the sign-in. Go back to Forma and try again.", 502);
    }
    const t = (await res.json()) as TokenResponse;
    await ctx.runMutation(internal.auth.complete, {
      sessionHash,
      hevyUserId: t.user_id,
      username: t.username,
      ...(await encryptTokens(t)),
    });
    return page(`Connected to Hevy as ${t.username}. Close this page and go back to Forma.`);
  }),
});

export default http;
