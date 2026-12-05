import { Clapperboard, LogIn } from "lucide-react";
import { useState } from "react";
import type { Platform } from "../../platform";
import { Button } from "../components/Button";
import { GoogleMark } from "../components/GoogleMark";

/** The front door of the hosted service. Sign-in itself happens at the identity provider. */
export function SignInPage({ platform, provider }: { platform: Platform; provider?: string | undefined }) {
  const [busy, setBusy] = useState(false);
  const signIn = () => {
    setBusy(true);
    platform.signIn();
  };
  const google = provider?.toLowerCase() === "google";
  return (
    <main className="auth-page">
      <section className="auth-panel">
        <div className="auth-card">
          <span className="brand">
            <span className="brand-mark"><Clapperboard size={15} aria-hidden /></span>
            SCENARA
          </span>
          <header>
            <h1>Write together, from the first idea to the final frame</h1>
            <p>Sign in to open your projects and the screenplays shared with you.</p>
          </header>
          {google ? (
            <button type="button" className="btn btn-lg btn-block btn-google" onClick={signIn} disabled={busy} aria-busy={busy || undefined}>
              <GoogleMark />
              Continue with Google
            </button>
          ) : (
            <Button variant="primary" size="lg" icon={LogIn} block busy={busy} onClick={signIn}>
              {provider ? `Continue with ${provider}` : "Continue with single sign-on"}
            </Button>
          )}
          <p className="auth-legal">
            You’ll sign in with your {google ? "Google" : "organisation’s"} account. SCENARA never sees your password.
          </p>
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
