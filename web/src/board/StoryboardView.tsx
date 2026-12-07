import { ArrowLeft, ArrowRight, Crosshair, FileDown, ImagePlus, ImageOff, Pencil, PenLine, Trash } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import type { Doc } from "yjs";
import { framePdfImage, storyboardPdf, type StoryboardScene } from "../export/storyboardPdf";
import type { PdfImage } from "../export/pdf";
import { useApp } from "../ui/app/context";
import { plural } from "../ui/app/format";
import { Button, IconButton, Spinner } from "../ui/components/Button";
import { useToast } from "../ui/components/Toast";
import { errorMessage } from "../ui/useAsync";
import { useDocVersion } from "../story/useDocVersion";
import type { SceneBreakdown } from "../production/breakdown";
import { addFrame, framesByShot, moveFrame, removeFrame, setFrameCaption, setFrameImage, type Frame } from "./frames";
import { prepareImage, useImage, type ProjectImages } from "./images";
import { shotList, type Shot } from "./shots";
import { SketchPad } from "./SketchPad";

const pdfFilter = { name: "PDF document", extensions: ["pdf"] };

export interface StoryboardViewProps {
  doc: Doc;
  title: string;
  scenes: SceneBreakdown[];
  /** elementKeys for the same screenplay. */
  keys: string[];
  editable: boolean;
  /** The project's images; undefined where they can't be stored (a server without image storage). */
  images: ProjectImages | undefined;
  onReveal: (element: number) => void;
  /** Goes to the shot list, where shots are planned. */
  onShowShots: () => void;
}

/** What the sketch pad is drawing: a new frame for a shot, or over an existing frame. */
type Drawing = { shot: Shot & { number: string }; frame?: Frame; base?: Blob };

/** Every shot's frames, scene by scene: drawn here, or pictures added from files. */
export function StoryboardView({ doc, title, scenes, keys, editable, images, onReveal, onShowShots }: StoryboardViewProps) {
  useDocVersion(doc);
  const { platform } = useApp();
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const [drawing, setDrawing] = useState<Drawing>();
  const [busyShot, setBusyShot] = useState<string>();
  const list = shotList(doc, scenes, keys);
  const frames = framesByShot(doc);
  const shown = list.scenes.filter((s) => s.shots.length > 0);
  const frameCount = shown.reduce((n, s) => n + s.shots.reduce((m, shot) => m + (frames.get(shot.id)?.length ?? 0), 0), 0);
  const canEdit = editable && !!images;

  const addFiles = async (shot: Shot, files: File[]) => {
    if (!images) return;
    const pictures = files.filter((f) => f.type.startsWith("image/") || f.type === "");
    if (pictures.length === 0) return toast.error("Only pictures can be added", "Choose a PNG, JPEG or other image file.");
    setBusyShot(shot.id);
    let added = 0;
    try {
      for (const file of pictures) {
        const hash = await images.add(await prepareImage(file));
        addFrame(doc, shot.id, hash);
        added++;
      }
    } catch (e) {
      toast.error(added > 0 ? `Added ${plural(added, "picture")}; the rest could not be` : "The picture could not be added", errorMessage(e));
    } finally {
      setBusyShot(undefined);
    }
  };

  const openDrawing = async (shot: Shot & { number: string }, frame?: Frame) => {
    if (!images) return;
    if (!frame) return setDrawing({ shot });
    try {
      setDrawing({ shot, frame, base: await images.blob(frame.image) });
    } catch (e) {
      toast.error("The frame's picture could not be opened", errorMessage(e));
    }
  };

  const saveDrawing = async (blob: Blob) => {
    if (!images || !drawing) return;
    const hash = await images.add(blob);
    if (drawing.frame) setFrameImage(doc, drawing.frame.id, hash);
    else addFrame(doc, drawing.shot.id, hash);
  };

  const exportPdf = async () => {
    if (!images) return;
    setExporting(true);
    try {
      // Each picture is prepared once, however many frames use it.
      const prepared = new Map<string, Promise<PdfImage | undefined>>();
      const picture = (hash: string) => {
        if (!prepared.has(hash)) prepared.set(hash, images.blob(hash).then(framePdfImage).catch(() => undefined));
        return prepared.get(hash)!;
      };
      const board: StoryboardScene[] = await Promise.all(shown.map(async ({ scene, shots }) => ({
        number: scene.number,
        heading: scene.heading,
        shots: await Promise.all(shots.map(async (shot) => ({
          number: shot.number,
          framing: [shot.size, shot.angle, shot.movement, shot.lens].filter(Boolean).join(" · "),
          description: shot.description,
          frames: await Promise.all((frames.get(shot.id) ?? []).map(async (f) => ({ image: await picture(f.image), caption: f.caption }))),
        }))),
      })));
      const missing = [...prepared.values()].length - (await Promise.all(prepared.values())).filter(Boolean).length;
      const name = `${title} - storyboard.pdf`;
      if (await platform.saveTextFile(name, pdfFilter, storyboardPdf(title, board))) {
        if (missing > 0) toast.error(`Exported, without ${plural(missing, "picture")}`, "Those frames couldn't be loaded and print as empty boxes.");
        else toast.success("Exported", name);
      }
    } catch (e) {
      toast.error("The storyboard could not be exported", errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="storyboard">
      <div className="shots-toolbar">
        <span className="shots-summary">{plural(frameCount, "frame")} · {plural(list.total, "shot")}</span>
        <Button size="sm" icon={FileDown} busy={exporting} disabled={!images || frameCount === 0} onClick={() => void exportPdf()}>Export PDF</Button>
      </div>

      {!images && (
        <p className="storyboard-notice" role="status">
          <ImageOff size={15} aria-hidden />
          This server doesn’t store pictures, so storyboards can’t have frames here. Ask whoever runs it to set up image storage.
        </p>
      )}
      {scenes.length > 0 && shown.length === 0 && (
        <div className="scenes-empty">
          <p>Storyboards are drawn shot by shot. Plan the shots first.</p>
          <Button size="sm" onClick={onShowShots}>Go to the shot list</Button>
        </div>
      )}
      {scenes.length === 0 && <p className="scenes-empty">Storyboards are drawn shot by shot. Add a scene heading to start.</p>}

      {shown.map(({ scene, key, shots }) => (
        <section key={key || scene.element} className="board-scene" aria-label={`Scene ${scene.number}`}>
          <header className="shot-scene-head">
            <span className="shot-scene-number">{scene.number}</span>
            <h2>{scene.heading}</h2>
            <IconButton icon={Crosshair} size="sm" label={`Go to scene ${scene.number}`} onClick={() => onReveal(scene.element)} />
          </header>
          {shots.map((shot) => (
            <ShotFrames key={shot.id} doc={doc} shot={shot} frames={frames.get(shot.id) ?? []} images={images} editable={canEdit}
              busy={busyShot === shot.id} onAddFiles={(files) => void addFiles(shot, files)}
              onDraw={(frame) => void openDrawing(shot, frame)} />
          ))}
        </section>
      ))}

      <SketchPad open={!!drawing} onOpenChange={(open) => !open && setDrawing(undefined)} base={drawing?.base}
        title={drawing ? `${drawing.frame ? "Draw over a frame of" : "Draw a frame for"} shot ${drawing.shot.number}` : "Draw"}
        onSave={saveDrawing} />
    </div>
  );
}

interface ShotFramesProps {
  doc: Doc;
  shot: Shot & { number: string };
  frames: Frame[];
  images: ProjectImages | undefined;
  editable: boolean;
  busy: boolean;
  onAddFiles: (files: File[]) => void;
  onDraw: (frame?: Frame) => void;
}

function ShotFrames({ doc, shot, frames, images, editable, busy, onAddFiles, onDraw }: ShotFramesProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const framing = [shot.size, shot.angle, shot.movement, shot.lens].filter(Boolean).join(" · ");

  const onDragOver = (e: DragEvent) => {
    if (!editable || !e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDropping(true);
  };
  const onDrop = (e: DragEvent) => {
    setDropping(false);
    if (!editable || e.dataTransfer.files.length === 0) return;
    e.preventDefault();
    onAddFiles([...e.dataTransfer.files]);
  };

  return (
    <div className="board-shot" data-dropping={dropping || undefined} onDragOver={onDragOver} onDragLeave={() => setDropping(false)} onDrop={onDrop}
      aria-label={`Shot ${shot.number}`} role="group">
      <div className="board-shot-head">
        <span className="shot-number">{shot.number}</span>
        {framing && <span className="board-shot-framing">{framing}</span>}
        <span className="board-shot-description">{shot.description}</span>
      </div>
      <div className="board-frames">
        {images && frames.map((frame, i) => (
          <FrameCard key={frame.id} doc={doc} frame={frame} images={images} label={`Shot ${shot.number}, frame ${i + 1}`}
            short={`frame ${i + 1} of shot ${shot.number}`} editable={editable}
            first={i === 0} last={i === frames.length - 1} onDraw={() => onDraw(frame)} />
        ))}
        {editable && (
          <div className="board-add">
            {busy ? <Spinner label="Adding pictures" /> : (
              <>
                <Button size="sm" icon={PenLine} onClick={() => onDraw()}>Draw</Button>
                <Button size="sm" icon={ImagePlus} onClick={() => fileInput.current?.click()}>Add picture</Button>
                <span className="board-add-hint">or drop pictures here</span>
              </>
            )}
            <input ref={fileInput} type="file" accept="image/*" multiple hidden
              onChange={(e) => { onAddFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
          </div>
        )}
        {!editable && frames.length === 0 && <p className="board-empty">No frames yet.</p>}
      </div>
    </div>
  );
}

interface FrameCardProps {
  doc: Doc;
  frame: Frame;
  images: ProjectImages;
  label: string;
  /** The frame named within a sentence: "frame 2 of shot 12A". */
  short: string;
  editable: boolean;
  first: boolean;
  last: boolean;
  onDraw: () => void;
}

function FrameCard({ doc, frame, images, label, short, editable, first, last, onDraw }: FrameCardProps) {
  const image = useImage(images, frame.image);
  return (
    <figure className="board-frame" aria-label={label}>
      <div className="board-frame-picture" data-status={image.status}>
        {image.status === "ready" && <img src={image.url} alt={frame.caption || label} draggable={false} />}
        {image.status === "loading" && <Spinner label="Loading the picture" />}
        {image.status === "missing" && <span>This picture hasn’t reached this copy yet.</span>}
        {image.status === "failed" && <span>The picture couldn’t be loaded.</span>}
      </div>
      <figcaption>
        <input className="input" value={frame.caption} disabled={!editable} maxLength={300} aria-label={`${label}: caption`}
          placeholder={editable ? "Caption" : undefined} onChange={(e) => setFrameCaption(doc, frame.id, e.target.value)} />
        {editable && (
          <div className="board-frame-actions">
            <IconButton icon={ArrowLeft} size="sm" label={`Move ${short} earlier`} disabled={first} onClick={() => moveFrame(doc, frame.id, -1)} />
            <IconButton icon={ArrowRight} size="sm" label={`Move ${short} later`} disabled={last} onClick={() => moveFrame(doc, frame.id, 1)} />
            <IconButton icon={Pencil} size="sm" label={`Draw over ${short}`} disabled={image.status !== "ready"} onClick={onDraw} />
            <IconButton icon={Trash} size="sm" label={`Delete ${short}`} onClick={() => removeFrame(doc, frame.id)} />
          </div>
        )}
      </figcaption>
    </figure>
  );
}
