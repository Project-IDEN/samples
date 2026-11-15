// Creating, listing and retiring visitor accounts through IDEN's admin API.
//
// A visitor's username carries the day it was made for — visitor-20261115-k7f3
// — so "is this account past its day?" needs no database: the name says.

import { randomInt } from "node:crypto";
import QRCode from "qrcode";
import { APP_URL, VISITOR_GROUP, VISITOR_TIMEZONE } from "./config";
import { AdminApiError, adminApi } from "./iden";
import type { Admin, Pass } from "./session";
import { WORDS } from "./words";

type Named = { id: string; name: string };
type User = {
  id: string;
  email: string;
  username: string;
  displayName: string | null;
  isActive: boolean;
  groups: Named[];
  lastLoginAt: string | null;
  createdAt: string;
};
type Page<T> = { items: T[]; meta: { total: number; limit: number; offset: number } };

const NAME = /^visitor-(\d{8})-[a-z0-9]{4}$/;
const SUFFIX_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l/i

/** Today's date where the booth is, as YYYYMMDD. */
export function today(): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: VISITOR_TIMEZONE }).format(new Date()).replaceAll("-", "");
}

/** The day a visitor account was made for, or null if it is not one of ours. */
export function dayOf(username: string): string | null {
  return NAME.exec(username)?.[1] ?? null;
}

function pick(alphabet: string | readonly string[], n: number) {
  return Array.from({ length: n }, () => alphabet[randomInt(alphabet.length)]).join("");
}

/**
 * Two words and two digits: maple-otter-42. Easy to remember between the screen
 * and the phone; about 22 bits. Enough for an account that lives one day behind
 * IDEN's limit of 8 wrong passwords per account every 15 minutes: at most 768
 * guesses, about a 1-in-7,700 chance.
 */
export function readablePassword() {
  const words = Array.from({ length: 2 }, () => WORDS[randomInt(WORDS.length)]);
  return `${words.join("-")}-${randomInt(10, 100)}`;
}

/** Where a visitor's phone goes from the QR code. The email is a hint, not a secret. */
export function visitorLink(email: string) {
  return `${APP_URL}/go?${new URLSearchParams({ hint: email })}`;
}

// Group ids by name, so each pass costs one call, not two.
const groupCache = globalThis as typeof globalThis & { visitorGroup?: { id: string; at: number } };

export async function visitorGroupId(admin: Admin): Promise<string> {
  const cached = groupCache.visitorGroup;
  if (cached && Date.now() - cached.at < 300_000) return cached.id;
  // Groups are few; one page of 200 holds them all in any organization this serves.
  const page = await adminApi<Page<Named>>(admin, "GET", "/admin/groups?limit=200");
  const group = page.items.find((g) => g.name === VISITOR_GROUP);
  if (!group) {
    throw new Error(
      `There is no "${VISITOR_GROUP}" group in IDEN. Create it under Administration → Groups, with no roles.`,
    );
  }
  groupCache.visitorGroup = { id: group.id, at: Date.now() };
  return group.id;
}

/** Create one visitor and the pass that goes on the administrator's screen. */
export async function createVisitor(admin: Admin): Promise<Pass> {
  const groupId = await visitorGroupId(admin);
  const day = today();
  for (let attempt = 0; ; attempt++) {
    const suffix = pick(SUFFIX_ALPHABET, 4);
    const username = `visitor-${day}-${suffix}`;
    const password = readablePassword();
    let user: User;
    try {
      user = await adminApi<User>(admin, "POST", "/admin/users", {
        emailLocalPart: username,
        username,
        displayName: `Visitor ${suffix.toUpperCase()}`,
        password,
        groupIds: [groupId],
      });
    } catch (error) {
      // A suffix collision: 31^4 names a day make it rare, never fatal.
      const taken = error instanceof AdminApiError && error.status === 409;
      if (taken && attempt < 4) continue;
      throw error;
    }
    const link = visitorLink(user.email);
    const qrSvg = await QRCode.toString(link, { type: "svg", errorCorrectionLevel: "M", margin: 1 });
    return {
      username: user.username,
      email: user.email,
      displayName: user.displayName ?? username,
      password,
      link,
      qrSvg,
      at: Date.now() / 1000,
    };
  }
}

/** Every active visitor account, oldest first. */
export async function activeVisitors(admin: Admin): Promise<User[]> {
  const groupId = await visitorGroupId(admin);
  const users: User[] = [];
  for (let offset = 0; ; offset += 200) {
    const query = new URLSearchParams({ groupId, isActive: "true", search: "visitor-", limit: "200", offset: String(offset) });
    const page = await adminApi<Page<User>>(admin, "GET", `/admin/users?${query}`);
    users.push(...page.items);
    if (page.items.length < 200 || users.length >= page.meta.total) break;
  }
  // Both the group and the name pattern: an account an administrator named
  // visitor-something by hand, or added to the group, is not ours to retire.
  return users
    .filter((u) => dayOf(u.username) && u.groups.some((g) => g.id === groupId))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Deactivate visitor accounts: those from before today, or every one with
 * `all`. Deactivated rather than deleted, so the audit log still names them;
 * IDEN refuses sign-in and refresh for an inactive account.
 */
export async function retireVisitors(admin: Admin, { all = false } = {}): Promise<number> {
  const day = today();
  const stale = (await activeVisitors(admin)).filter((u) => all || dayOf(u.username)! < day);
  for (const user of stale) {
    await adminApi(admin, "PATCH", `/admin/users/${user.id}`, { isActive: false });
  }
  return stale.length;
}

export type { User as Visitor };
