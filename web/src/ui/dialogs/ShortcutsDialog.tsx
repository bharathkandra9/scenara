import { elementTypes } from "../../engine";
import { elementLabels } from "../../editor/labels";
import { Dialog } from "../components/Dialog";
import { Kbd, modKey } from "../components/Kbd";

const groups: { title: string; rows: [string, string[]][] }[] = [
  {
    title: "Anywhere",
    rows: [
      ["Show keyboard shortcuts", ["?"]],
      ["Search projects or screenplays", ["/"]],
      ["New project or screenplay", ["N"]],
      ["Show or hide the sidebar", [modKey, "."]],
    ],
  },
  {
    title: "Writing",
    rows: [
      ["Next element", ["Enter"]],
      ["Change element type", ["Tab"]],
      ["Previous element type", ["Shift", "Tab"]],
      ["Line break within an element", ["Shift", "Enter"]],
      ["Show or hide scenes and characters", [modKey, "\\"]],
      ["Find and replace", [modKey, "F"]],
      ["Dual dialogue", [modKey, "D"]],
      ["Focus mode", [modKey, "Shift", "F"]],
      ...elementTypes.map((t, i): [string, string[]] => [elementLabels[t], [modKey, String(i + 1)]]),
    ],
  },
];

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Keyboard shortcuts" wide>
      <div className="shortcuts">
        {groups.map((g) => (
          <section key={g.title}>
            <span className="section-label">{g.title}</span>
            {g.rows.map(([label, keys]) => (
              <div key={label} className="shortcut-row">
                <span>{label}</span>
                <Kbd keys={keys} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </Dialog>
  );
}
