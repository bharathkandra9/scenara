import { useState, type FormEvent } from "react";
import type { ApiClient, Role } from "../api/client";
import { errorMessage, useAsync } from "./useAsync";

export const roleLabels: Record<Role, string> = { viewer: "Can view", editor: "Can edit", owner: "Owner" };
const roles: Role[] = ["viewer", "editor", "owner"];

export interface MembersPanelProps {
  api: ApiClient;
  projectId: string;
  /** The caller's role: only owners can change membership. */
  role: Role;
  /** The caller's user ID, so they can leave the project. */
  userId: string;
  onLeft: () => void;
}

/** Who can see and edit a project, and, for owners, the controls to change it. */
export function MembersPanel({ api, projectId, role, userId, onLeft }: MembersPanelProps) {
  const [members, reload] = useAsync(() => api.listMembers(projectId), [api, projectId]);
  const [email, setEmail] = useState("");
  const [newRole, setNewRole] = useState<Role>("editor");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const isOwner = role === "owner";

  const run = async (action: () => Promise<unknown>) => {
    setError(undefined);
    setBusy(true);
    try {
      await action();
      reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (email.trim() === "") return;
    void run(async () => {
      await api.setMember(projectId, email.trim(), newRole);
      setEmail("");
    });
  };

  return (
    <section className="members" aria-labelledby="members-heading">
      <h2 id="members-heading">People</h2>
      {members.status === "loading" && <p className="muted">Loading…</p>}
      {members.status === "failed" && <p className="error" role="alert">{errorMessage(members.error)}</p>}
      {members.status === "ready" && (
        <ul className="items">
          {members.value.map((m) => (
            <li key={m.userId}>
              <span className="member-name">
                <span className="item-title">{m.name}</span> <span className="muted">{m.email}</span>
              </span>
              {isOwner ? (
                <select
                  aria-label={`Role for ${m.email}`}
                  value={m.role}
                  disabled={busy}
                  onChange={(e) => void run(() => api.setMember(projectId, m.email, e.target.value as Role))}
                >
                  {roles.map((r) => <option key={r} value={r}>{roleLabels[r]}</option>)}
                </select>
              ) : (
                <span className="muted">{roleLabels[m.role]}</span>
              )}
              {m.userId === userId ? (
                <button className="subtle" disabled={busy} onClick={() => void run(async () => {
                  await api.removeMember(projectId, m.userId);
                  onLeft();
                })}>Leave</button>
              ) : (
                isOwner && <button className="subtle" disabled={busy} onClick={() => void run(() => api.removeMember(projectId, m.userId))}>Remove</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {isOwner && (
        <form className="title-form" onSubmit={add}>
          <input type="email" aria-label="Email address to share with" placeholder="Email address" value={email} onChange={(e) => setEmail(e.target.value)} />
          <select aria-label="Role" value={newRole} onChange={(e) => setNewRole(e.target.value as Role)}>
            {roles.map((r) => <option key={r} value={r}>{roleLabels[r]}</option>)}
          </select>
          <button type="submit" disabled={busy || email.trim() === ""}>Share</button>
        </form>
      )}
      {isOwner && <p className="muted">People need to have signed in once before you can share with them.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
