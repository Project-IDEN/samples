import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { ADMIN_SCOPES, CONSOLE_URL, ERROR_HINTS, ISSUER, PENDING_TTL, REDIRECT_URI } from "@/lib/config";
import { InvalidToken, missingAdminScopes, OAuthFailure, revoke, tokenRequest, verifyIdToken } from "@/lib/iden";
import { backHome, errorMessage, loadSession, newSession, now, type Session } from "@/lib/session";
import { ensureSweeper, sweep } from "@/lib/sweeper";

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const state = query.get("state") ?? "";
  const session = await loadSession();
  const pending = session?.pending[state];
  if (session) delete session.pending[state];

  if (!session || !pending || now() - pending.at > PENDING_TTL) {
    // Not a response to a request this browser made — possibly an injected
    // code (login CSRF). Nothing is exchanged.
    const response = backHome(session);
    (session ?? newSession(response)).flash = ["error", "Unknown or expired sign-in. Nothing was exchanged; start again."];
    return response;
  }

  const fail = (message: string) => (pending.kind === "admin" ? backHome(session, "error", message) : visitorError(message));

  // RFC 9207: IDEN names itself on every response. A different (or missing)
  // issuer means the response came from somewhere we did not send the person.
  if (query.get("iss") !== ISSUER) return fail(`The sign-in answer came from "${query.get("iss")}", not ${ISSUER}.`);

  const error = query.get("error");
  if (error) {
    const description = query.get("error_description") ?? "";
    return fail([`IDEN said ${error}.`, description, ERROR_HINTS[error] ?? ""].filter(Boolean).join(" "));
  }

  let tokens: Record<string, string>;
  let claims;
  try {
    tokens = await tokenRequest({
      grant_type: "authorization_code",
      code: query.get("code") ?? "",
      redirect_uri: REDIRECT_URI,
      code_verifier: pending.verifier,
    });
    claims = await verifyIdToken(tokens.id_token ?? "", pending.nonce);
  } catch (error) {
    if (error instanceof OAuthFailure || error instanceof InvalidToken) return fail(`Sign-in failed: ${error.message}`);
    return fail(`Sign-in failed: ${errorMessage(error)}`);
  }

  return pending.kind === "admin" ? signedInAdmin(session, tokens, claims) : signedInVisitor(tokens);
}

/** An administrator, if the token says so. Anyone else is turned away with nothing kept. */
async function signedInAdmin(session: Session, tokens: Record<string, string>, claims: Record<string, any>) {
  const missing = missingAdminScopes(tokens.access_token ?? "");
  if (missing.length) {
    if (tokens.refresh_token) await revoke(tokens.refresh_token, "refresh_token");
    return backHome(
      session,
      "error",
      `${claims.name ?? claims.preferred_username ?? "That account"} cannot create visitors: IDEN did not grant ` +
        `${missing.join(", ")}. An account needs all of ${ADMIN_SCOPES.join(", ")}, and the visitor-pass client ` +
        `must list them as grantable scopes.`,
    );
  }
  session.admin = {
    sub: String(claims.sub),
    sid: typeof claims.sid === "string" ? claims.sid : undefined,
    name: String(claims.name ?? claims.preferred_username ?? claims.sub),
    accessToken: tokens.access_token,
    accessExpiresAt: now() + Number(tokens.expires_in ?? 600),
    refreshToken: tokens.refresh_token,
    idToken: tokens.id_token,
    signedInAt: now(),
  };
  session.pass = null;
  const retired = await sweep(session.admin);
  ensureSweeper();
  const note = retired ? ` ${retired} visitor account${retired === 1 ? "" : "s"} from earlier days deactivated.` : "";
  return backHome(session, "ok", `Signed in as ${session.admin.name}.${note}`);
}

/**
 * The visitor's password was right. Nothing from this sign-in is kept: what
 * mattered is the IDEN session it left in their browser, which the console's
 * own sign-in now finds.
 */
async function signedInVisitor(tokens: Record<string, string>) {
  if (tokens.refresh_token) await revoke(tokens.refresh_token, "refresh_token");
  return NextResponse.redirect(CONSOLE_URL, 303);
}

function visitorError(message: string) {
  return new Response(`${message}\n\nScan the QR code again, or ask at the booth.`, {
    status: 400,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
