import { useState } from "react";
import type { ApiClient } from "../api/client";
import type { Platform } from "../platform";
import { DocumentView } from "./DocumentView";
import { ProjectsView } from "./ProjectsView";
import { ProjectView } from "./ProjectView";

export type Route =
  | { view: "projects" }
  | { view: "project"; projectId: string }
  | { view: "document"; projectId: string; documentId: string };

export interface AppProps {
  api: ApiClient;
  platform: Platform;
}

export function App({ api, platform }: AppProps) {
  const [route, setRoute] = useState<Route>({ view: "projects" });
  switch (route.view) {
    case "projects":
      return <ProjectsView api={api} onOpen={(projectId) => setRoute({ view: "project", projectId })} />;
    case "project":
      return (
        <ProjectView
          api={api}
          platform={platform}
          projectId={route.projectId}
          onBack={() => setRoute({ view: "projects" })}
          onOpen={(documentId) => setRoute({ view: "document", projectId: route.projectId, documentId })}
        />
      );
    case "document":
      return (
        <DocumentView
          // A new key gives each document a fresh editor and sync session.
          key={route.documentId}
          api={api}
          platform={platform}
          documentId={route.documentId}
          onBack={() => setRoute({ view: "project", projectId: route.projectId })}
        />
      );
  }
}
