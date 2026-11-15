// One server-rendered page. Every button is a plain HTML form posting to a
// route handler, so the administrator's tokens never reach the browser.

import { redirect } from "next/navigation";
import { CONSOLE_URL, ISSUER, VISITOR_GROUP, VISITOR_TIMEZONE } from "@/lib/config";
import { SignInExpired } from "@/lib/iden";
import { errorMessage, loadSession, type Pass } from "@/lib/session";
import { ensureSweeper, sweep } from "@/lib/sweeper";
import { activeVisitors, dayOf, today, type Visitor } from "@/lib/visitors";

const time = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("en-GB", { timeZone: VISITOR_TIMEZONE, hour: "2-digit", minute: "2-digit" }).format(
        new Date(iso),
      )
    : "—";

export default async function Page() {
  const session = await loadSession();
  if (!session) redirect("/session");

  let visitors: Visitor[] = [];
  let listError = "";
  if (session.admin) {
    ensureSweeper();
    try {
      await sweep(session.admin);
      visitors = await activeVisitors(session.admin);
    } catch (error) {
      if (error instanceof SignInExpired) {
        session.admin = null;
        session.pass = null;
        session.flash = ["error", error.message];
      } else {
        listError = errorMessage(error);
      }
    }
  }

  const flash = session.flash;
  session.flash = null;
  const { admin, pass, csrf } = session;
  const day = today();

  return (
    <>
      <header className="top">
        <h1>
          <img className="logo" src="/icon.svg" alt="" width={48} height={48} />
          <span className="mark">IDEN</span> Visitor pass
        </h1>
        {admin ? (
          <form method="post" action="/signout" className="who">
            <input type="hidden" name="csrf" value={csrf} />
            <span>
              Signed in as <b>{admin.name}</b>
            </span>
            <button className="btn small">Sign out</button>
          </form>
        ) : null}
      </header>

      {flash ? <div className={`banner ${flash[0]}`}>{flash[1]}</div> : null}

      <main className="layout">
        {!admin ? (
          <section className="card intro">
            <h2>Let a visitor try IDEN</h2>
            <p>
              Create a visitor account in one click. The visitor scans a QR code, types a short password, and
              lands in the IDEN console signed in as themselves.
            </p>
            <p className="muted">
              Only an IDEN administrator can create visitors. Visitor accounts join the{" "}
              <b>{VISITOR_GROUP}</b> group and are deactivated at the end of the day ({VISITOR_TIMEZONE}).
            </p>
            <form method="post" action="/signin">
              <input type="hidden" name="csrf" value={csrf} />
              <button className="btn primary big">Sign in as an administrator</button>
            </form>
          </section>
        ) : pass ? (
          <PassCard pass={pass} csrf={csrf} />
        ) : (
          <section className="card create">
            <h2>New visitor</h2>
            <p className="muted">
              Creates an account in the <b>{VISITOR_GROUP}</b> group and shows its QR code and password here, once.
            </p>
            <form method="post" action="/visitors">
              <input type="hidden" name="csrf" value={csrf} />
              <button className="btn primary big">Create a visitor</button>
            </form>
          </section>
        )}

        {admin ? (
          <section className="card">
            <h2>
              Active visitors <span className="tag">{visitors.length}</span>
            </h2>
            {listError ? <div className="banner error">{listError}</div> : null}
            {visitors.length ? (
              <table className="visitors">
                <thead>
                  <tr>
                    <th>Visitor</th>
                    <th>Created</th>
                    <th>Signed in</th>
                  </tr>
                </thead>
                <tbody>
                  {visitors.map((v) => (
                    <tr key={v.id}>
                      <td>
                        <b>{v.displayName ?? v.username}</b>
                        <br />
                        <code>{v.username}</code>
                        {dayOf(v.username) !== day ? <span className="tag warn">earlier day</span> : null}
                      </td>
                      <td>{time(v.createdAt)}</td>
                      <td>{v.lastLoginAt ? time(v.lastLoginAt) : <span className="muted">not yet</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="muted">None yet today.</p>
            )}
            <p className="muted small">
              Deactivated automatically after midnight ({VISITOR_TIMEZONE}). Deactivating keeps the account in the
              audit log; IDEN refuses its sign-in from then on.
            </p>
            {visitors.length ? (
              <form method="post" action="/visitors/revoke">
                <input type="hidden" name="csrf" value={csrf} />
                <button className="btn danger">Deactivate all visitors now</button>
              </form>
            ) : null}
          </section>
        ) : null}
      </main>

      <footer className="foot">
        Signs in at <code>{ISSUER}</code> · visitors land in <code>{CONSOLE_URL}</code>
      </footer>
    </>
  );
}

function PassCard({ pass, csrf }: { pass: Pass; csrf: string }) {
  const [words, digits] = [pass.password.split("-").slice(0, -1), pass.password.split("-").at(-1)];
  return (
    <section className="card pass">
      <h2>
        {pass.displayName} <span className="tag ok">ready</span>
      </h2>
      <div className="pass-body">
        {/* An SVG this server drew from its own link; nothing user-supplied. */}
        <div className="qr" aria-label="QR code for the visitor's sign-in" dangerouslySetInnerHTML={{ __html: pass.qrSvg }} />
        <ol className="steps">
          <li>
            <span className="label">1 · Scan</span>
            Point your phone's camera at the code. Your email is filled in for you.
          </li>
          <li>
            <span className="label">2 · Type this password</span>
            <span className="password">
              {words.map((w, i) => (
                <span key={i}>
                  {w}
                  <i>-</i>
                </span>
              ))}
              {digits}
            </span>
          </li>
          <li>
            <span className="label">3 · You're in</span>
            The IDEN console opens, signed in as <code>{pass.email}</code>.
          </li>
        </ol>
      </div>
      <form method="post" action="/pass/clear" className="done">
        <input type="hidden" name="csrf" value={csrf} />
        <button className="btn primary">Done — take it off the screen</button>
        <span className="muted small">The password is held only in this server's memory, and gone in 15 minutes.</span>
      </form>
    </section>
  );
}
