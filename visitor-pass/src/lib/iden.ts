// Talking to IDEN: discovery, the token endpoint, ID token validation, and the
// admin API called with the signed-in administrator's own access token.

import { createRemoteJWKSet, decodeJwt, decodeProtectedHeader, jwtVerify, type JWTPayload } from "jose";
import { timingSafeEqual } from "node:crypto";
import { ADMIN_SCOPES, CLIENT_ID, CLIENT_SECRET, ISSUER } from "./config";
import { now, type Admin } from "./session";

/** IDEN could not be reached, or answered in a way we refuse to trust. */
export class ProviderError extends Error {}

/** IDEN refused a token request. */
export class OAuthFailure extends Error {
  constructor(
    public error: string,
    public description = "",
  ) {
    super(description ? `${error}: ${description}` : error);
  }
}

/** The ID token failed a check. */
export class InvalidToken extends Error {}

/** An admin API call failed. */
export class AdminApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** The administrator's sign-in can no longer be used: sign in again. */
export class SignInExpired extends Error {}

export type Claims = JWTPayload & Record<string, any>;

// Asymmetric only: a symmetric algorithm would let anyone holding the public
// key — everyone — forge a token.
const SAFE_ALGORITHMS = ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "EdDSA"];

export type Metadata = Record<string, string> & { id_token_signing_alg_values_supported: string[] };

// Shared across route bundles, like the sessions.
const cache = globalThis as typeof globalThis & {
  visitorPassMetadata?: { value: Metadata; at: number };
  visitorPassJwks?: { uri: string; keys: ReturnType<typeof createRemoteJWKSet> };
};

function call(url: string, init: RequestInit = {}) {
  return fetch(url, { ...init, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(10_000) });
}

/** The discovery document, cached for five minutes. */
export async function metadata(): Promise<Metadata> {
  if (cache.visitorPassMetadata && Date.now() - cache.visitorPassMetadata.at < 300_000) {
    return cache.visitorPassMetadata.value;
  }
  let value: Metadata;
  try {
    const response = await call(`${ISSUER}/.well-known/openid-configuration`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    value = await response.json();
  } catch (error) {
    throw new ProviderError(`Could not read IDEN's discovery document: ${(error as Error).message}`);
  }
  // OIDC Discovery Section 4.3: the document must name the issuer we trust.
  if (value.issuer !== ISSUER) {
    throw new ProviderError(`Discovery says the issuer is "${value.issuer}", but IDEN_ISSUER is "${ISSUER}".`);
  }
  cache.visitorPassMetadata = { value, at: Date.now() };
  return value;
}

function jwks(uri: string) {
  if (cache.visitorPassJwks?.uri !== uri) cache.visitorPassJwks = { uri, keys: createRemoteJWKSet(new URL(uri)) };
  return cache.visitorPassJwks.keys;
}

/** client_secret_basic. RFC 6749 Section 2.3.1 form-encodes both halves first. */
async function clientPost(endpoint: string, data: Record<string, string>) {
  const pair = `${encodeURIComponent(CLIENT_ID)}:${encodeURIComponent(CLIENT_SECRET)}`;
  return call(endpoint, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(pair).toString("base64")}` },
    body: new URLSearchParams(data),
  });
}

export async function tokenRequest(data: Record<string, string>): Promise<Record<string, string>> {
  const meta = await metadata();
  const response = await clientPost(meta.token_endpoint, data);
  const text = await response.text();
  let body: Record<string, string> = {};
  try {
    body = JSON.parse(text);
  } catch {}
  if (response.status !== 200) {
    throw new OAuthFailure(body.error ?? `http_${response.status}`, body.error_description ?? text.slice(0, 300));
  }
  return body;
}

/** Revoke a token at IDEN. Best effort: a failure leaves it to expire. */
export async function revoke(token: string, hint: "refresh_token" | "access_token") {
  try {
    const meta = await metadata();
    if (meta.revocation_endpoint) await clientPost(meta.revocation_endpoint, { token, token_type_hint: hint });
  } catch {}
}

/** Every check OIDC Core Section 3.1.3.7 asks of a client. */
export async function verifyIdToken(raw: string, nonce: string): Promise<Claims> {
  const meta = await metadata();
  try {
    const header = decodeProtectedHeader(raw);
    // An access or logout token is signed by the same key; refuse them by kind.
    const typ = String(header.typ ?? "JWT").toLowerCase();
    if (typ === "at+jwt" || typ === "logout+jwt") throw new InvalidToken(`Not an ID token (typ ${header.typ}).`);
    const { payload } = await jwtVerify<Claims>(raw, jwks(meta.jwks_uri), {
      algorithms: meta.id_token_signing_alg_values_supported.filter((a) => SAFE_ALGORITHMS.includes(a)),
      audience: CLIENT_ID,
      issuer: ISSUER,
      clockTolerance: 30,
      requiredClaims: ["iss", "sub", "aud", "exp", "iat", "nonce"],
    });
    if (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== CLIENT_ID) {
      throw new InvalidToken("azp does not name this client.");
    }
    const got = Buffer.from(String(payload.nonce));
    const sent = Buffer.from(nonce);
    if (got.length !== sent.length || !timingSafeEqual(got, sent)) {
      throw new InvalidToken("nonce does not match the one we sent.");
    }
    return payload;
  } catch (error) {
    throw error instanceof InvalidToken ? error : new InvalidToken((error as Error).message);
  }
}

const BACKCHANNEL_LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";

// jti -> exp of logout tokens already accepted, so a captured one cannot be replayed.
const seenLogoutTokens = ((
  globalThis as typeof globalThis & { visitorPassLogoutJtis?: Map<string, number> }
).visitorPassLogoutJtis ??= new Map<string, number>());

/** Every check OpenID Connect Back-Channel Logout 1.0 Section 2.6 asks of a client. */
export async function verifyLogoutToken(raw: string): Promise<Claims> {
  const meta = await metadata();
  try {
    const header = decodeProtectedHeader(raw);
    // Explicit typing (Section 2.4): IDEN always sends it, so require it.
    if (String(header.typ ?? "").toLowerCase() !== "logout+jwt") {
      throw new InvalidToken(`Not a logout token (typ ${header.typ}).`);
    }
    const { payload } = await jwtVerify<Claims>(raw, jwks(meta.jwks_uri), {
      algorithms: meta.id_token_signing_alg_values_supported.filter((a) => SAFE_ALGORITHMS.includes(a)),
      audience: CLIENT_ID,
      issuer: ISSUER,
      clockTolerance: 30,
      maxTokenAge: "5m",
      requiredClaims: ["iss", "aud", "iat", "exp", "jti", "events"],
    });
    const events = payload.events;
    if (typeof events !== "object" || events === null || typeof events[BACKCHANNEL_LOGOUT_EVENT] !== "object") {
      throw new InvalidToken("events does not name the back-channel logout event.");
    }
    if (!payload.sid && !payload.sub) throw new InvalidToken("Neither sid nor sub is present.");
    // Without this, a logout token could pass as an ID token.
    if ("nonce" in payload) throw new InvalidToken("A logout token must not carry a nonce.");

    const nowSeconds = Date.now() / 1000;
    for (const [jti, exp] of seenLogoutTokens) if (exp < nowSeconds - 60) seenLogoutTokens.delete(jti);
    if (seenLogoutTokens.has(payload.jti!)) throw new InvalidToken("This logout token was already used.");
    seenLogoutTokens.set(payload.jti!, payload.exp!);
    return payload;
  } catch (error) {
    throw error instanceof InvalidToken ? error : new InvalidToken((error as Error).message);
  }
}

/**
 * The scopes an access token carries, read without verifying it: it came
 * straight from IDEN's token endpoint over our own connection, and IDEN checks
 * it again on every admin call. This only decides what to show.
 */
export function grantedScopes(accessToken: string): Set<string> {
  try {
    return new Set(String(decodeJwt(accessToken).scope ?? "").split(" ").filter(Boolean));
  } catch {
    return new Set();
  }
}

export function missingAdminScopes(accessToken: string): string[] {
  const granted = grantedScopes(accessToken);
  return ADMIN_SCOPES.filter((s) => !granted.has(s));
}

/** The administrator's access token, refreshed first if it is about to expire. */
async function freshAccessToken(admin: Admin): Promise<string> {
  if (admin.accessExpiresAt - now() > 30) return admin.accessToken;
  if (!admin.refreshToken) throw new SignInExpired("Your sign-in expired. Sign in again.");
  let tokens;
  try {
    tokens = await tokenRequest({ grant_type: "refresh_token", refresh_token: admin.refreshToken });
  } catch (error) {
    if (error instanceof OAuthFailure) throw new SignInExpired("Your sign-in ended at IDEN. Sign in again.");
    throw error;
  }
  // Refresh tokens rotate: the old one is spent.
  admin.accessToken = tokens.access_token;
  admin.accessExpiresAt = now() + Number(tokens.expires_in ?? 600);
  if (tokens.refresh_token) admin.refreshToken = tokens.refresh_token;
  if (missingAdminScopes(admin.accessToken).length) {
    throw new SignInExpired("Your administrator permissions changed. Sign in again.");
  }
  return admin.accessToken;
}

/** A call to IDEN's admin API, as the administrator. */
export async function adminApi<T>(admin: Admin, method: string, path: string, body?: unknown): Promise<T> {
  const token = await freshAccessToken(admin);
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await call(`${ISSUER}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    throw new ProviderError(`Could not reach IDEN: ${(error as Error).message}`);
  }
  const text = await response.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {}
  if (response.status === 401) throw new SignInExpired("IDEN no longer accepts your sign-in. Sign in again.");
  if (!response.ok) {
    // IDEN's admin API answers {code, message}; a framework error, {detail}.
    const code = String(parsed?.code ?? `http_${response.status}`);
    const detail = parsed?.message ?? parsed?.detail ?? text.slice(0, 300);
    const message = typeof detail === "string" ? detail : JSON.stringify(detail);
    throw new AdminApiError(response.status, code, `${method} ${path} → ${response.status} ${code}: ${message}`);
  }
  return parsed as T;
}
