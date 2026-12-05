import { CloudCheck, CloudOff, Eye, LoaderCircle, Radio } from "lucide-react";
import type { SyncStatus } from "../../sync/documentSync";
import { Badge } from "../components/Feedback";
import { Tip } from "../components/Tooltip";

/** Whether the user's changes have reached the server. */
export function SaveState({ status, readOnly }: { status: SyncStatus; readOnly: boolean }) {
  if (readOnly) {
    return (
      <Tip label="You can read this screenplay but not change it">
        <span className="save-state"><Eye size={15} aria-hidden />View only</span>
      </Tip>
    );
  }
  const content = {
    loading: { icon: <LoaderCircle size={15} className="spinner" aria-hidden />, label: "Loading", hint: "Opening the screenplay", cls: "save-state" },
    saving: { icon: <LoaderCircle size={15} className="spinner" aria-hidden />, label: "Saving", hint: "Sending your latest changes", cls: "save-state" },
    saved: { icon: <CloudCheck size={15} aria-hidden />, label: "Saved", hint: "All changes are saved", cls: "save-state ok" },
    retrying: { icon: <CloudOff size={15} aria-hidden />, label: "Offline", hint: "Changes are kept here and will be saved when the connection returns", cls: "save-state warn" },
  }[status];
  return (
    <Tip label={content.hint}>
      <span className={content.cls} role="status" aria-live="polite">{content.icon}{content.label}</span>
    </Tip>
  );
}

/** Whether other people's edits are arriving as they happen. */
export function LiveState({ connected }: { connected: boolean }) {
  return (
    <Tip label={connected ? "Other people's edits appear as they type" : "Reconnecting. Edits from others will appear once connected."}>
      <span>
        <Badge tone={connected ? "success" : "warning"}>
          {connected ? <span className="dot pulse" /> : <Radio size={12} aria-hidden />}
          {connected ? "Live" : "Connecting"}
        </Badge>
      </span>
    </Tip>
  );
}
