import type { NextRequest } from "next/server";
import { VISITOR_REQUEST_SCOPE } from "@/lib/config";
import { startSignIn } from "@/lib/authorize";
import { backHome, loadSession, newSession } from "@/lib/session";

// The shape this app gives every visitor's address, and nothing else: the
// link cannot be used to put an arbitrary hint on IDEN's sign-in page.
const VISITOR_EMAIL = /^visitor-\d{8}-[a-z0-9]{4}@[a-z0-9.-]{1,200}$/;

/**
 * Where the QR code sends a visitor's phone. Public, because it creates
 * nothing: it only starts an ordinary sign-in with the email filled in. The
 * password, which the visitor reads off the administrator's screen, is what
 * signs them in.
 */
export async function GET(request: NextRequest) {
  const hint = request.nextUrl.searchParams.get("hint") ?? "";
  if (!VISITOR_EMAIL.test(hint)) return new Response("This is not a visitor pass link.", { status: 400 });

  let session = await loadSession();
  if (!session) {
    // A phone arriving for the first time: give it a session to hold the
    // sign-in's state, then start the sign-in from it.
    const bootstrap = backHome(null);
    session = newSession(bootstrap);
    const redirect = await startSignIn(session, "visitor", VISITOR_REQUEST_SCOPE, {
      login_hint: hint,
      prompt: "login",
    }).catch(() => null);
    if (!redirect) return new Response("IDEN cannot be reached right now. Try again in a moment.", { status: 502 });
    for (const cookie of bootstrap.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }
  // prompt=login: a phone may still hold somebody else's IDEN session — a
  // previous visitor's, or the administrator's own. This visitor signs in as
  // themselves, whatever the browser already has.
  return startSignIn(session, "visitor", VISITOR_REQUEST_SCOPE, { login_hint: hint, prompt: "login" }).catch(
    () => new Response("IDEN cannot be reached right now. Try again in a moment.", { status: 502 }),
  );
}
