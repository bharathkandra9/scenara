import { ArrowLeft, ChevronLeft, ChevronRight, FileDown } from "lucide-react";
import { Fragment, useState } from "react";
import type { Doc } from "yjs";
import { callSheetPdf } from "../export/callSheetPdf";
import { useApp } from "../ui/app/context";
import { plural } from "../ui/app/format";
import { Button, IconButton } from "../ui/components/Button";
import { useToast } from "../ui/components/Toast";
import { errorMessage } from "../ui/useAsync";
import { useDocVersion } from "../story/useDocVersion";
import { formatEighths, pagesLabel } from "./breakdown";
import {
  callSheet, setActor, setAddress, setCastCall, setContact, setDayDetail,
  type CallField, type ContactField, type DayField,
} from "./callsheet";
import { setDayDate, type ScheduledDay } from "./schedule";

const pdfFilter = { name: "PDF document", extensions: ["pdf"] };

export interface CallSheetViewProps {
  doc: Doc;
  /** The production's name, printed at the top. */
  title: string;
  days: ScheduledDay[];
  day: ScheduledDay;
  castNumbers: Map<string, number>;
  editable: boolean;
  onDay: (id: string) => void;
  onBack: () => void;
}

/** A long form of a YYYY-MM-DD date in the reader's language, or "" without one. */
export function dateLabel(date: string): string {
  if (!date) return "";
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

/** One shoot day's call sheet: filled in from the schedule, with the rest typed in. */
export function CallSheetView({ doc, title, days, day, castNumbers, editable, onDay, onBack }: CallSheetViewProps) {
  useDocVersion(doc);
  const { platform } = useApp();
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const sheet = callSheet(doc, title, day, days.length, castNumbers);
  const index = days.findIndex((d) => d.id === day.id);

  const input = (label: string, value: string, onChange: (v: string) => void, options: { placeholder?: string; wide?: boolean } = {}) => (
    <label className={options.wide ? "call-field wide" : "call-field"}>
      <span>{label}</span>
      <input className="input" value={value} disabled={!editable} placeholder={editable ? options.placeholder : undefined}
        maxLength={200} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
  const detail = (field: DayField, label: string, placeholder?: string) =>
    input(label, sheet.details[field], (v) => setDayDetail(doc, day.id, field, v), placeholder ? { placeholder } : {});
  const contactInput = (field: ContactField, label: string) => input(label, sheet.contacts[field], (v) => setContact(doc, field, v));
  const call = (character: string, field: CallField, value: string, label: string) => (
    <input className="input" value={value} disabled={!editable} aria-label={`${character}: ${label}`} maxLength={20}
      onChange={(e) => setCastCall(doc, day.id, character, field, e.target.value)} />
  );

  const exportPdf = async () => {
    setExporting(true);
    try {
      const name = `${title} - call sheet day ${day.number}.pdf`;
      if (await platform.saveTextFile(name, pdfFilter, callSheetPdf(sheet, dateLabel(day.date)))) toast.success("Exported", name);
    } catch (e) {
      toast.error("The call sheet could not be exported", errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="call-sheet-page">
      <div className="call-sheet-bar">
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={onBack}>Schedule</Button>
        <div className="call-sheet-nav">
          <IconButton icon={ChevronLeft} size="sm" label="Previous day" disabled={index <= 0} onClick={() => onDay(days[index - 1]!.id)} />
          <span>Day {day.number} of {days.length}</span>
          <IconButton icon={ChevronRight} size="sm" label="Next day" disabled={index >= days.length - 1} onClick={() => onDay(days[index + 1]!.id)} />
        </div>
        <Button size="sm" icon={FileDown} busy={exporting} onClick={() => void exportPdf()}>Export PDF</Button>
      </div>

      <article className="call-sheet" aria-label={`Call sheet, day ${day.number}`}>
        <header className="call-sheet-head">
          <div>
            <p className="story-kind">Call sheet</p>
            <h1>{title}</h1>
          </div>
          <label className="call-field">
            <span>Date</span>
            <input type="date" className="input" value={day.date} disabled={!editable} onChange={(e) => setDayDate(doc, day.id, e.target.value)} />
          </label>
        </header>

        <section className="call-times">
          {detail("crewCall", "Crew call", "06:30")}
          {detail("shootingCall", "Shooting call", "08:00")}
          {detail("wrap", "Estimated wrap", "19:00")}
          {detail("weather", "Weather", "Rain, 12°C, sunrise 06:41")}
        </section>

        <section>
          <h2>Contacts <small>The same on every call sheet</small></h2>
          <div className="call-grid">
            {contactInput("company", "Production company")}
            {contactInput("director", "Director")}
            {contactInput("producer", "Producer")}
            {contactInput("firstAd", "1st AD")}
            {contactInput("office", "Production office")}
          </div>
        </section>

        <section>
          <h2>Locations <small>Addresses are kept for every day at that location</small></h2>
          {sheet.locations.length === 0 && <p className="scenes-empty">No scenes on this day yet.</p>}
          <div className="call-grid">
            {sheet.locations.map((l) => (
              <Fragment key={l.name}>{input(l.name, l.address, (v) => setAddress(doc, l.name, v), { placeholder: "Address", wide: true })}</Fragment>
            ))}
            {detail("hospital", "Nearest hospital", "Name, address and phone")}
          </div>
        </section>

        <section>
          <h2>Scenes <small>{plural(sheet.scenes.length, "scene")} · {pagesLabel(sheet.eighths)}</small></h2>
          <table className="call-table">
            <thead><tr><th>Sc</th><th>Set</th><th>D/N</th><th>Pages</th><th>Cast</th></tr></thead>
            <tbody>
              {sheet.scenes.map((s) => (
                <tr key={s.element}>
                  <td>{s.number}</td>
                  <td>{s.heading}</td>
                  <td>{s.time || "—"}</td>
                  <td>{formatEighths(s.eighths)}</td>
                  <td>{s.cast.map((c) => castNumbers.get(c)).filter((n) => n !== undefined).sort((a, b) => a! - b!).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section>
          <h2>Cast <small>Who plays each part is kept for every day</small></h2>
          {sheet.cast.length === 0 && <p className="scenes-empty">No cast in this day’s scenes.</p>}
          {sheet.cast.length > 0 && (
            <table className="call-table">
              <thead><tr><th>#</th><th>Character</th><th>Played by</th><th>Pick-up</th><th>Makeup</th><th>On set</th></tr></thead>
              <tbody>
                {sheet.cast.map((c) => (
                  <tr key={c.character}>
                    <td>{c.number}</td>
                    <td>{c.character}</td>
                    <td><input className="input" value={c.actor} disabled={!editable} aria-label={`${c.character}: played by`} maxLength={100}
                      onChange={(e) => setActor(doc, c.character, e.target.value)} /></td>
                    <td>{call(c.character, "pickup", c.calls.pickup, "pick-up")}</td>
                    <td>{call(c.character, "makeup", c.calls.makeup, "makeup")}</td>
                    <td>{call(c.character, "set", c.calls.set, "on set")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section>
          <h2>Notes</h2>
          <textarea className="input call-notes" value={sheet.details.notes} disabled={!editable} maxLength={4000} aria-label="Notes"
            placeholder={editable ? "Parking, special equipment, safety, catering…" : undefined}
            onChange={(e) => setDayDetail(doc, day.id, "notes", e.target.value)} />
        </section>
      </article>
    </div>
  );
}
