import { useState, type FormEvent } from "react";
import { ApiError, type Member, type Role } from "../../api/client";
import type { WorkspaceApi } from "../../api/workspace";
import { useApp } from "../app/context";
import { Avatar } from "../components/Avatar";
import { Button } from "../components/Button";
import { ConfirmDialog, Dialog } from "../components/Dialog";
import { Badge, Callout, LoadError, Skeleton } from "../components/Feedback";
import { Select, type SelectOption } from "../components/Select";
import { useToast } from "../components/Toast";
import { errorMessage, useAsync } from "../useAsync";

export const roleLabels: Record<Role, string> = { viewer: "Can view", editor: "Can edit", owner: "Owner" };

const roleOptions: SelectOption<Role>[] = [
  { value: "viewer", label: roleLabels.viewer, description: "Read only" },
  { value: "editor", label: roleLabels.editor, description: "Write screenplays" },
  { value: "owner", label: roleLabels.owner, description: "Manage people" },
];

type MemberAction = Role | "remove";

export interface ShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  projectTitle: string;
  role: Role;
  /** Called after the user removes themselves. */
  onLeft: () => void;
  /**
   * Where the project's members are kept, and who the user is there. The
   * app's own by default; on the desktop, the server a synced project is in.
   */
  remote?: { api: Pick<WorkspaceApi, "listMembers" | "setMember" | "removeMember">; userId: string };
}

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Who has access to a project. Owners invite people and change roles; anyone can leave. */
export function ShareDialog({ open, onOpenChange, projectId, projectTitle, role, onLeft, remote }: ShareDialogProps) {
  const app = useApp();
  const { refreshProjects } = app;
  const api = remote?.api ?? app.api;
  const toast = useToast();
  const [members, reload] = useAsync(() => (open ? api.listMembers(projectId) : Promise.resolve([] as Member[])), [api, projectId, open]);
  const [email, setEmail] = useState("");
  const [newRole, setNewRole] = useState<Role>("editor");
  const [inviteError, setInviteError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [removing, setRemoving] = useState<Member>();
  const isOwner = role === "owner";
  const userId = remote?.userId ?? app.me.user?.id;

  const invite = async (event: FormEvent) => {
    event.preventDefault();
    const address = email.trim();
    if (!emailPattern.test(address)) {
      setInviteError("Enter a valid email address.");
      return;
    }
    setBusy("invite");
    setInviteError(undefined);
    try {
      const member = await api.setMember(projectId, address, newRole);
      setEmail("");
      reload();
      toast.success(`Shared with ${member.name || member.email}`, roleLabels[member.role]);
    } catch (e) {
      setInviteError(
        e instanceof ApiError && e.code === "not_found"
          ? "No one with that email has signed in to SCENARA yet. Ask them to sign in once, then try again."
          : errorMessage(e),
      );
    } finally {
      setBusy(undefined);
    }
  };

  const change = async (member: Member, action: MemberAction) => {
    if (action === "remove" && removing?.userId !== member.userId) {
      setRemoving(member); // ask first; the confirmation calls back here
      return;
    }
    setBusy(member.userId);
    try {
      if (action === "remove") {
        await api.removeMember(projectId, member.userId);
        if (member.userId === userId) {
          toast.success(`You left ${projectTitle}`);
          refreshProjects();
          onOpenChange(false);
          onLeft();
          return;
        }
        toast.success(`Removed ${member.name || member.email}`);
      } else {
        await api.setMember(projectId, member.email, action);
      }
      reload();
    } catch (e) {
      toast.error("That change was not saved", errorMessage(e));
    } finally {
      setBusy(undefined);
    }
  };

  const memberControl = (m: Member) => {
    const self = m.userId === userId;
    if (isOwner) {
      const options: SelectOption<MemberAction>[] = [...roleOptions, { value: "remove", label: self ? "Leave project" : "Remove access" }];
      return <Select<MemberAction> label={`Access for ${m.email}`} value={m.role} options={options} variant="bare" disabled={busy !== undefined} onChange={(a) => void change(m, a)} />;
    }
    if (self) {
      return (
        <span style={{ display: "flex", gap: "var(--space-2)", alignItems: "center" }}>
          <Badge>{roleLabels[m.role]}</Badge>
          <Button size="sm" variant="ghost" busy={busy === m.userId} onClick={() => void change(m, "remove")}>Leave</Button>
        </span>
      );
    }
    return <Badge>{roleLabels[m.role]}</Badge>;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Share “${projectTitle}”`} description={isOwner ? "Invite people by the email they sign in with." : "People with access to this project."} wide>
      {isOwner && (
        <form className="field" onSubmit={invite} noValidate>
          <div className="invite-row">
            <input
              className="input"
              type="email"
              placeholder="name@company.com"
              aria-label="Email address to invite"
              autoFocus
              autoComplete="off"
              value={email}
              aria-invalid={inviteError ? true : undefined}
              onChange={(e) => {
                setEmail(e.target.value);
                setInviteError(undefined);
              }}
            />
            <Select<Role> label="Access for the new member" value={newRole} options={roleOptions} onChange={setNewRole} />
            <Button type="submit" variant="primary" busy={busy === "invite"} disabled={email.trim() === ""}>Invite</Button>
          </div>
          {inviteError && <span className="field-error" role="alert">{inviteError}</span>}
        </form>
      )}
      <div className="field">
        <span className="section-label">People with access</span>
        {members.status === "loading" && (
          <div style={{ display: "grid", gap: "var(--space-3)" }}>
            {[0, 1].map((i) => <div key={i} style={{ display: "flex", gap: "var(--space-3)", alignItems: "center" }}><Skeleton width="1.75rem" height="1.75rem" radius="999px" /><Skeleton width="50%" /></div>)}
          </div>
        )}
        {members.status === "failed" && <LoadError message={errorMessage(members.error)} onRetry={reload} />}
        {members.status === "ready" && (
          <ul className="member-list">
            {members.value.map((m) => (
              <li key={m.userId} className="member">
                <Avatar id={m.userId} name={m.name || m.email} />
                <span className="member-text">
                  <span className="member-name">{m.name || m.email}{m.userId === userId && <span className="subtle"> (you)</span>}</span>
                  <span className="member-email">{m.email}</span>
                </span>
                {memberControl(m)}
              </li>
            ))}
          </ul>
        )}
      </div>
      {!isOwner && <Callout>Only owners can invite people or change access.</Callout>}
      <ConfirmDialog
        open={removing !== undefined}
        onOpenChange={(o) => !o && setRemoving(undefined)}
        title={removing?.userId === userId ? `Leave “${projectTitle}”?` : `Remove ${removing?.name || removing?.email || ""}?`}
        description={removing?.userId === userId
          ? "You will lose access to this project and its screenplays until an owner invites you again."
          : "They will lose access to this project and its screenplays. You can invite them again later."}
        confirmLabel={removing?.userId === userId ? "Leave project" : "Remove access"}
        onConfirm={async () => {
          if (removing) await change(removing, "remove");
          setRemoving(undefined);
        }}
      />
    </Dialog>
  );
}
