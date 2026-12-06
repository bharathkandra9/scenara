import { Clapperboard, LogIn, PenLine, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import type { Platform } from "../../platform";
import { Button } from "../components/Button";
import { Callout } from "../components/Feedback";
import { GoogleMark } from "../components/GoogleMark";
import { domainList, providerName, returnTo, signInNotice, type SignInInfo } from "./signIn";

/**
 * The front door of the hosted service. Signing in happens at the identity
 * provider; this page starts it, and explains how the last attempt ended.
 */
export interface SignInPageProps {
  platform: Platform;
  info: SignInInfo | undefined;
  /** Starts working in this browser, without an account. */
  onStartWithoutAccount: () => void;
}

export function SignInPage({ platform, info, onStartWithoutAccount }: SignInPageProps) {
  const [busy, setBusy] = useState(false);
  const notice = useMemo(() => signInNotice(new URLSearchParams(location.search), info), [info]);
  const google = info?.provider === "Google";
  const domains = info?.domains ?? [];

  const signIn = () => {
    setBusy(true);
    platform.signIn(returnTo(location));
  };

  return (
    <main className="auth-page">
      <section className="auth-panel">
        <div className="auth-card">
          <span className="brand">
            <span className="brand-mark"><Clapperboard size={15} aria-hidden /></span>
            SCENARA
          </span>

          <header>
            <h1>Write your screenplay</h1>
            <p>
              Sign in to keep your work in sync across devices and write together with others
              {domains.length > 0 ? <>, using your <strong>{domainList(domains)}</strong> {google ? "Google Workspace" : "work"} account</> : null}.
            </p>
          </header>

          {notice && (
            <Callout tone={notice.tone}>
              <strong className="callout-title">{notice.title}</strong>
              {notice.body}
            </Callout>
          )}

          {google ? (
            <button type="button" className="btn btn-lg btn-block btn-google" onClick={signIn} disabled={busy} aria-busy={busy || undefined}>
              <GoogleMark />
              {busy ? "Redirecting to Google…" : "Sign in with Google"}
            </button>
          ) : (
            <Button variant="primary" size="lg" icon={LogIn} block busy={busy} onClick={signIn}>
              Continue with {providerName(info)}
            </Button>
          )}

          <div className="auth-divider"><span>or</span></div>
          <Button size="lg" icon={PenLine} block onClick={onStartWithoutAccount}>Start without an account</Button>
          <p className="auth-note">Your work stays in this browser. Sign in any time to keep it in your account.</p>

          <footer className="auth-footer">
            <p><ShieldCheck size={14} aria-hidden /> Your password stays with {google ? "Google" : providerName(info)}; SCENARA never sees it.</p>
            {domains.length > 0 && <p>Trouble signing in? Contact your workspace administrator.</p>}
          </footer>
        </div>
      </section>
      <section className="auth-art" aria-hidden>
        <div className="sample-page">
          <p>FADE IN:</p>
          <p>INT. PROJECTION BOOTH - NIGHT</p>
          <p>Dust hangs in the beam. ANA (30s) threads the last reel by feel, eyes on the screen below.</p>
          <p className="c">ANA</p>
          <p className="d">Every film ends somewhere. This one ends with us.</p>
          <p>She throws the switch. Light floods the empty house.</p>
        </div>
      </section>
    </main>
  );
}
