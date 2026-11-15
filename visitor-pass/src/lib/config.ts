// What the browser sees, what this server calls, and what `iss` must equal in
// every token.
export const ISSUER = trimSlash(process.env.IDEN_ISSUER || "http://localhost:8000");
export const CLIENT_ID = process.env.VISITOR_PASS_CLIENT_ID || "visitor-pass";
// Confidential only: this client can be granted admin scopes, so its code
// exchange must prove more than PKCE alone.
export const CLIENT_SECRET = process.env.VISITOR_PASS_CLIENT_SECRET || "";
export const APP_URL = trimSlash(process.env.VISITOR_PASS_URL || "http://localhost:5200");
// Where a visitor lands once signed in. The console starts its own sign-in,
// which finds the IDEN session the visitor just made and asks for nothing.
export const CONSOLE_URL = process.env.IDEN_CONSOLE_URL || `${ISSUER}/console/`;

// The group every visitor is created in. Give it no roles, or only harmless
// ones: it is everything a visitor can do.
export const VISITOR_GROUP = process.env.VISITOR_GROUP || "Visitors";
// "End of day" is midnight here. An IANA name, e.g. Asia/Bangkok.
export const VISITOR_TIMEZONE = process.env.VISITOR_TIMEZONE || "UTC";

export const REDIRECT_URI = `${APP_URL}/callback`;
export const POST_LOGOUT_REDIRECT_URI = `${APP_URL}/`;
export const SECURE = APP_URL.startsWith("https://");

// The administrator's sign-in asks for exactly what creating and retiring
// visitors needs. IDEN grants the intersection of this, the client's grantable
// scopes and the person's own permissions, so a non-administrator gets none of
// the admin scopes and is turned away at the callback.
export const ADMIN_SCOPES = ["admin:users:read", "admin:users:write", "admin:groups:read"];
// offline_access: a refresh token, held in this process's memory only, so the
// booth stays signed in for the day and the end-of-day sweep can run.
export const ADMIN_REQUEST_SCOPE = ["openid", "profile", "offline_access", ...ADMIN_SCOPES].join(" ");
// A visitor's sign-in proves the password and nothing else: no token from it
// is kept.
export const VISITOR_REQUEST_SCOPE = "openid";

// An authorization request is answered within ten minutes, or not at all.
export const PENDING_TTL = 10 * 60;
export const MAX_PENDING = 5;

// What each error returned to /callback means here, and what to try next.
export const ERROR_HINTS: Record<string, string> = {
  access_denied: "Sign-in was declined on the consent screen.",
  unauthorized_client:
    "The client is not allowed the authorization_code grant. Check its allowed grants in the IDEN dashboard.",
  invalid_scope: "IDEN refused the scopes. Check the client's grantable scopes in the IDEN dashboard.",
};

function trimSlash(url: string) {
  return url.replace(/\/+$/, "");
}
