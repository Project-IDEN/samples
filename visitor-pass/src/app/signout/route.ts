import { NextResponse } from "next/server";
import { CLIENT_ID, POST_LOGOUT_REDIRECT_URI } from "@/lib/config";
import { metadata, revoke } from "@/lib/iden";
import { action, backHome, errorMessage } from "@/lib/session";

/**
 * Forget the administrator here, revoke the refresh token, then end the IDEN
 * session too — the booth is a shared screen.
 *
 * A GET redirect rather than a POST form: IDEN's session cookie is
 * SameSite=Lax, which a browser only sends cross-site on a top-level GET.
 */
export const POST = action(async (session) => {
  const admin = session.admin;
  session.admin = null;
  session.pass = null;
  session.pending = {};
  if (admin?.refreshToken) await revoke(admin.refreshToken, "refresh_token");
  let meta;
  try {
    meta = await metadata();
  } catch (error) {
    return backHome(session, "error", `Signed out here, but not of IDEN: ${errorMessage(error)}`);
  }
  const params = new URLSearchParams({ client_id: CLIENT_ID, post_logout_redirect_uri: POST_LOGOUT_REDIRECT_URI });
  if (admin?.idToken) params.set("id_token_hint", admin.idToken);
  session.flash = ["ok", "Signed out of visitor pass and of IDEN."];
  return NextResponse.redirect(`${meta.end_session_endpoint}?${params}`, 303);
});
