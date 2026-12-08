import { CalendarSync, FileDown, Plus, Trash, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Doc } from "yjs";
import { useApp } from "../ui/app/context";
import { plural } from "../ui/app/format";
import { Button, IconButton } from "../ui/components/Button";
import { Select } from "../ui/components/Select";
import { useToast } from "../ui/components/Toast";
import { errorMessage } from "../ui/useAsync";
import { useDocVersion } from "../story/useDocVersion";
import type { SceneBreakdown } from "./breakdown";
import {
  addAccount, addLine, budgetCsv, budgetSummary, contingency, currency, ensureAccounts, fillFromSchedule, formatMoney,
  parseNumber, removeAccount, removeLine, renameAccount, scheduleDays, sectionLabels, setContingency, setCurrency, setLine,
  type AccountTotal, type LineField,
} from "./budget";
import { actor } from "./callsheet";
import { stripboard } from "./schedule";

const csvFilter = { name: "CSV spreadsheet", extensions: ["csv"] };
const currencies = ["USD", "EUR", "GBP", "INR", "CAD", "AUD", "NZD", "JPY", "CHF", "SEK", "NOK", "DKK", "ZAR", "BRL", "MXN", "SGD", "HKD", "KRW", "CNY"];

export interface BudgetViewProps {
  doc: Doc;
  title: string;
  scenes: SceneBreakdown[];
  /** elementKeys for the same screenplay. */
  keys: string[];
  editable: boolean;
}

/** The production budget: a top sheet, then each account's lines. */
export function BudgetView({ doc, title, scenes, keys, editable }: BudgetViewProps) {
  useDocVersion(doc);
  const { platform } = useApp();
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    if (editable) ensureAccounts(doc);
  }, [doc, editable]);

  const summary = budgetSummary(doc);
  const code = currency(doc);
  const money = (cents: number) => formatMoney(cents, code);

  const fill = () => {
    const board = stripboard(doc, scenes, keys);
    if (board.days.every((d) => d.strips.length === 0)) {
      toast.show("info", "Nothing scheduled yet", "Put scenes into shoot days on the schedule, then fill the cast and locations from it.");
      return;
    }
    const { added, updated } = fillFromSchedule(doc, scheduleDays(board), (name) => {
      const who = actor(doc, name);
      return who ? `${who} (${name})` : name;
    });
    const done = [added > 0 && `added ${plural(added, "line")}`, updated > 0 && `updated ${plural(updated, "line")}`].filter(Boolean).join(", ");
    toast.success(
      done === "" ? "Already up to date" : done[0]!.toUpperCase() + done.slice(1),
      "Cast and locations are priced by the day. Add their rates.",
    );
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const name = `${title} - budget.csv`;
      if (await platform.saveTextFile(name, csvFilter, budgetCsv(summary, code))) toast.success("Exported", name);
    } catch (e) {
      toast.error("The budget could not be exported", errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  const empty = summary.sections.every((s) => s.accounts.length === 0);

  return (
    <div className="budget">
      <div className="budget-toolbar">
        <Select label="Currency" value={code} disabled={!editable} onChange={(c) => setCurrency(doc, c)}
          options={(currencies.includes(code) ? currencies : [code, ...currencies]).map((c) => ({ value: c, label: c }))} />
        {editable && <Button size="sm" icon={CalendarSync} onClick={fill}>Fill from the schedule</Button>}
        <Button size="sm" icon={FileDown} busy={exporting} onClick={() => void exportCsv()}>Export CSV</Button>
      </div>

      <section className="budget-top" aria-label="Top sheet">
        <h2>Top sheet</h2>
        <table className="budget-totals">
          <tbody>
            {summary.sections.map((s) => (
              <tr key={s.section}><th>{sectionLabels[s.section]}</th><td>{money(s.total)}</td></tr>
            ))}
            <tr className="budget-subtotal"><th>Subtotal</th><td>{money(summary.subtotal)}</td></tr>
            <tr>
              <th>
                <label className="budget-contingency">
                  Contingency
                  <input className="input" inputMode="decimal" value={contingency(doc)} disabled={!editable} aria-label="Contingency percent"
                    aria-invalid={Number.isNaN(parseNumber(contingency(doc))) || undefined} onChange={(e) => setContingency(doc, e.target.value)} />%
                </label>
              </th>
              <td>{money(summary.contingency)}</td>
            </tr>
            <tr className="budget-grand"><th>Total</th><td>{money(summary.total)}</td></tr>
          </tbody>
        </table>
        {summary.invalid > 0 && (
          <p className="budget-warning">{plural(summary.invalid, "line has", "lines have")} a number that can’t be read, left out of the totals. {summary.invalid === 1 ? "It’s" : "They’re"} marked below.</p>
        )}
      </section>

      {empty && !editable && <p className="scenes-empty">No budget yet.</p>}
      {summary.sections.map((s) => (
        <section key={s.section} className="budget-section" aria-label={sectionLabels[s.section]}>
          <header>
            <h2>{sectionLabels[s.section]}</h2>
            <span>{money(s.total)}</span>
          </header>
          {s.accounts.map((a) => (
            <AccountCard key={a.id || "unfiled"} doc={doc} account={a} money={money} editable={editable} />
          ))}
          {editable && (
            <Button size="sm" variant="ghost" icon={Plus} onClick={() => addAccount(doc, s.section, "New account")}>Add account</Button>
          )}
        </section>
      ))}
    </div>
  );
}

const columns: { field: LineField; label: string; numeric?: boolean }[] = [
  { field: "description", label: "Description" },
  { field: "amount", label: "Amount", numeric: true },
  { field: "unit", label: "Units" },
  { field: "x", label: "×", numeric: true },
  { field: "rate", label: "Rate", numeric: true },
];

function AccountCard({ doc, account, money, editable }: { doc: Doc; account: AccountTotal; money: (cents: number) => string; editable: boolean }) {
  const canEdit = editable && !account.unfiled;
  const empty = account.lines.length === 0;
  const addButton = canEdit && (
    <button type="button" className="budget-add-line" onClick={() => addLine(doc, account.id)}>
      <Plus size={13} aria-hidden />Add line
    </button>
  );
  // An empty account is one quiet row, so a fresh budget reads as a list, not a wall of cards.
  return (
    <div className="budget-account" data-empty={empty || undefined}>
      <div className="budget-account-head">
        {canEdit ? (
          <input className="budget-account-name" value={account.name} aria-label="Account name" maxLength={80}
            onChange={(e) => renameAccount(doc, account.id, e.target.value)} />
        ) : (
          <span className="budget-account-name">{account.name}</span>
        )}
        {empty && addButton}
        <span className="budget-account-total">{money(account.total)}</span>
        {canEdit && empty && (
          <IconButton icon={Trash} size="sm" label={`Remove ${account.name || "account"}`} onClick={() => removeAccount(doc, account.id)} />
        )}
      </div>
      {account.lines.length > 0 && (
        <table className="budget-lines">
          <thead>
            <tr>{columns.map((c) => <th key={c.field} data-numeric={c.numeric || undefined}>{c.label}</th>)}<th data-numeric>Total</th><th aria-label="Remove" /></tr>
          </thead>
          <tbody>
            {account.lines.map((l) => (
              <tr key={l.id} data-invalid={l.total === null || undefined}>
                {columns.map((c) => (
                  <td key={c.field} data-field={c.field}>
                    <input className="input" value={l[c.field]} disabled={!editable} inputMode={c.numeric ? "decimal" : undefined} maxLength={c.field === "description" ? 200 : 30}
                      aria-label={`${l.description || "Line"}: ${c.label === "×" ? "multiplier" : c.label.toLowerCase()}`}
                      aria-invalid={(c.numeric && Number.isNaN(parseNumber(l[c.field]))) || undefined}
                      onChange={(e) => setLine(doc, l.id, c.field, e.target.value)} />
                  </td>
                ))}
                <td className="budget-line-total">{l.total === null ? "—" : money(l.total)}</td>
                <td>{editable && <IconButton icon={X} size="sm" label={`Remove ${l.description || "line"}`} onClick={() => removeLine(doc, l.id)} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!empty && addButton}
    </div>
  );
}
