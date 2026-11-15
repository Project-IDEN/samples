import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { CLIENT_ID, REDIRECT_URI } from "./config";
import { metadata } from "./iden";
import { addPending, now, randomToken, type Pending, type Session } from "./session";

/**
 * Send this browser to IDEN to sign in, remembering what it went for. Both
 * kinds of sign-in use the same client and the same callback; `kind` is how
 * the callback tells them apart.
 */
export async function startSignIn(
  session: Session,
  kind: Pending["kind"],
  scope: string,
  extra: Record<string, string> = {},
): Promise<NextResponse> {
  const meta = await metadata();
  const verifier = randomToken(64);
  const state = randomToken();
  const nonce = randomToken();
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    scope,
    state,
    nonce,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    ...extra,
  });
  addPending(session, state, { kind, verifier, nonce, at: now() });
  return NextResponse.redirect(`${meta.authorization_endpoint}?${params}`, 303);
}
