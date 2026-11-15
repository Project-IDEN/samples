// Sessions live in this process's memory, so run a single instance. A restart
// signs the administrator out and forgets the pass on screen; the visitor
// accounts themselves live in IDEN and are unaffected.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { APP_URL, PENDING_TTL, MAX_PENDING, SECURE } from "./config";

// Idle limit. A booth left signed in all day stays signed in while it is used.
const SESSION_TTL = 60 * 60;
// However busy, an administrator signs in again after this.
export const ADMIN_MAX_AGE = 12 * 60 * 60;
// The password on screen is forgotten after this, or when dismissed.
export const PASS_TTL = 15 * 60;
const MAX_SESSIONS = 1000;
export const COOKIE = SECURE ? "__Host-visitor-pass" : "visitor-pass";

export type Pending = {
  kind: "admin" | "visitor";
  verifier: string;
  nonce: string;
  at: number;
};

/** The signed-in administrator. Tokens never leave this process. */
export type Admin = {
  sub: string;
  // The IDEN session this sign-in belongs to, which a logout token names.
  sid?: string;
  name: string;
  accessToken: string;
  accessExpiresAt: number;
  refreshToken?: string;
  idToken: string;
  signedInAt: number;
};

/** The visitor just created, shown once on the administrator's screen. */
export type Pass = {
  username: string;
  email: string;
  displayName: string;
  password: string;
  link: string;
  qrSvg: string;
  at: number;
};

export type Session = {
  csrf: string;
  seen: number;
  pending: Record<string, Pending>; // state -> request
  admin: Admin | null;
  pass: Pass | null;
  flash: ["ok" | "error", string] | null;
};

// On globalThis: Next bundles each route separately, and they must share one map.
const g = globalThis as typeof globalThis & { visitorPassSessions?: Map<string, Session> };
export const SESSIONS = (g.visitorPassSessions ??= new Map<string, Session>());

export const now = () => Date.now() / 1000;
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

function expired(session: Session) {
  return now() - session.seen > SESSION_TTL;
}

export async function loadSession(): Promise<Session | null> {
  const sid = (await cookies()).get(COOKIE)?.value ?? "";
  const session = SESSIONS.get(sid);
  if (!session || expired(session)) return null;
  session.seen = now();
  if (session.admin && now() - session.admin.signedInAt > ADMIN_MAX_AGE) {
    session.admin = null;
    session.flash = ["error", "Your sign-in is more than 12 hours old. Sign in again."];
  }
  if (session.pass && now() - session.pass.at > PASS_TTL) session.pass = null;
  return session;
}

/** A fresh session, with its cookie set on `response`. */
export function newSession(response: NextResponse): Session {
  for (const [sid, s] of SESSIONS) if (expired(s)) SESSIONS.delete(sid);
  // Maps iterate in insertion order, so the first key is the oldest session.
  while (SESSIONS.size >= MAX_SESSIONS) SESSIONS.delete(SESSIONS.keys().next().value!);
  const sid = randomToken();
  const session: Session = { csrf: randomToken(), seen: now(), pending: {}, admin: null, pass: null, flash: null };
  SESSIONS.set(sid, session);
  response.cookies.set(COOKIE, sid, {
    maxAge: SESSION_TTL,
    path: "/",
    secure: SECURE,
    httpOnly: true,
    sameSite: "lax",
  });
  return session;
}

/** Remember an authorization request this browser is about to make. */
export function addPending(session: Session, state: string, pending: Pending) {
  const t = now();
  const recent = Object.entries(session.pending)
    .filter(([, p]) => t - p.at < PENDING_TTL)
    .sort(([, a], [, b]) => a.at - b.at)
    .slice(-(MAX_PENDING - 1));
  session.pending = Object.fromEntries(recent);
  session.pending[state] = pending;
}

/**
 * Back-channel logout: sign out every administrator whose IDEN session just
 * ended. With `sid`, only that session's sign-ins (and, if `sub` is given too,
 * only that person's); without it, everything `sub` signed in to. The pass on
 * screen goes too — a password must not outlive the sign-in that made it.
 *
 * Visitors are not here: visitor pass keeps nothing from their sign-in.
 */
export function endIdenSession({ sid, sub }: { sid?: string; sub?: string }): number {
  let ended = 0;
  for (const session of SESSIONS.values()) {
    const admin = session.admin;
    if (!admin) continue;
    const matches = sid ? admin.sid === sid && (!sub || admin.sub === sub) : admin.sub === sub;
    if (!matches) continue;
    session.admin = null;
    session.pass = null;
    session.flash = ["ok", "IDEN told visitor pass that your session ended, so you are signed out here too."];
    ended++;
  }
  return ended;
}

/** A 303 back to the page, optionally with a message to show once. */
export function backHome(session: Session | null, kind?: "ok" | "error", message = "") {
  if (session && kind) session.flash = [kind, message];
  return NextResponse.redirect(`${APP_URL}/`, 303);
}

/** Every POST: a live session, and a CSRF token proving the form is ours. */
export function action(handler: (session: Session, form: FormData) => Promise<Response>) {
  return async (request: Request) => {
    const form = await request.formData();
    const session = await loadSession();
    const csrf = Buffer.from(String(form.get("csrf") ?? ""));
    const expected = Buffer.from(session?.csrf ?? "");
    if (!session || csrf.length !== expected.length || !timingSafeEqual(csrf, expected)) {
      return new Response("Session expired. Reload the page.", { status: 403 });
    }
    return handler(session, form);
  };
}

/** A POST that only a signed-in administrator may make. */
export function adminAction(handler: (session: Session, admin: Admin, form: FormData) => Promise<Response>) {
  return action(async (session, form) => {
    if (!session.admin) return backHome(session, "error", "Sign in as an administrator first.");
    return handler(session, session.admin, form);
  });
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
