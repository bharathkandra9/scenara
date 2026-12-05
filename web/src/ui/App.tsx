import { useState } from "react";
import type { ApiClient, Me } from "../api/client";
import type { Platform } from "../platform";
import { DocumentView } from "./DocumentView";
import { ProjectsView } from "./ProjectsView";
import { ProjectView } from "./ProjectView";
import { errorMessage, useAsync } from "./useAsync";

export type Route =
  | { view: "projects" }
  | { view: "project"; projectId: string }
  | { view: "document"; projectId: string; documentId: string };

export interface AppProps {
  api: ApiClient;
  platform: Platform;
}

export function App({ api, platform }: AppProps) {
  const [me] = useAsync(() => api.me(), [api]);
  if (me.status === "loading") return <main className="list-view"><p className="muted">Loading…</p></main>;
  if (me.status === "failed") {
    return (
      <main className="fatal">
        <h1>SCENARA cannot reach its server</h1>
        <p>{errorMessage(me.error)}</p>
      </main>
    );
  }
  if (me.value.accounts && !me.value.user) return <SignIn platform={platform} />;
  return <Workspace api={api} platform={platform} me={me.value} />;
}

function SignIn({ platform }: { platform: Platform }) {
  return (
    <main className="list-view">
      <header>
        <h1>SCENARA</h1>
        <p className="tagline">From the first idea to the final frame.</p>
      </header>
      <p>Sign in to see your projects and the ones shared with you.</p>
      <div className="actions">
        <button onClick={() => platform.signIn()}>Sign in</button>
      </div>
    </main>
  );
}

function Workspace({ api, platform, me }: AppProps & { me: Me }) {
  const [route, setRoute] = useState<Route>({ view: "projects" });
  const account = me.user && (
    <div className="account-bar">
      <span className="muted">Signed in as {me.user.name} ({me.user.email})</span>
      <button className="subtle" onClick={() => void platform.signOut()}>Sign out</button>
    </div>
  );
  let view;
  switch (route.view) {
    case "projects":
      view = <ProjectsView api={api} onOpen={(projectId) => setRoute({ view: "project", projectId })} />;
      break;
    case "project":
      view = (
        <ProjectView
          api={api}
          platform={platform}
          me={me}
          projectId={route.projectId}
          onBack={() => setRoute({ view: "projects" })}
          onOpen={(documentId) => setRoute({ view: "document", projectId: route.projectId, documentId })}
        />
      );
      break;
    case "document":
      view = (
        <DocumentView
          // A new key gives each document a fresh editor and sync session.
          key={route.documentId}
          api={api}
          platform={platform}
          live={me.live}
          documentId={route.documentId}
          onBack={() => setRoute({ view: "project", projectId: route.projectId })}
        />
      );
      break;
  }
  return <>{account}{view}</>;
}
