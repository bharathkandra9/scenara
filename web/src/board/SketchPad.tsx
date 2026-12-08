import { Eraser, PenLine, Redo2, Trash2, Undo2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { Button, IconButton } from "../ui/components/Button";
import { Dialog } from "../ui/components/Dialog";
import { modKey } from "../ui/components/Kbd";

// A sketch pad for storyboard frames: a 16:9 page, a pen and an eraser.
//
// Ink is drawn on its own layer above the picture it starts from (a frame
// being drawn over), so the eraser takes ink away and never the picture.
// Saving flattens the two onto white.

/** The drawing's size in pixels: 16:9, sharp enough to print a frame large. */
export const sketchWidth = 1600;
export const sketchHeight = 900;

const inks = [
  { color: "#1d1d1f", label: "Black" },
  { color: "#8e8e93", label: "Grey" },
  { color: "#d0312d", label: "Red" },
  { color: "#1e64c8", label: "Blue" },
] as const;
const sizes = [
  { width: 3, label: "Fine" },
  { width: 8, label: "Medium" },
  { width: 20, label: "Broad" },
] as const;

type Tool = "pen" | "eraser";
type Line = { kind: "line"; tool: Tool; color: string; points: { x: number; y: number; width: number }[] };

/**
 * What has been drawn, kept as strokes rather than pixels so undo costs
 * little: undoing redraws the strokes that remain.
 */
type Stroke = Line | { kind: "clear" };

function drawSegment(ctx: CanvasRenderingContext2D, line: Line, i: number) {
  const to = line.points[i]!;
  const from = line.points[i - 1] ?? { ...to, x: to.x - 0.01 }; // a dot for a tap
  ctx.globalCompositeOperation = line.tool === "eraser" ? "destination-out" : "source-over";
  ctx.strokeStyle = line.color;
  ctx.lineWidth = to.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
}

function redraw(ctx: CanvasRenderingContext2D, strokes: Stroke[]) {
  ctx.clearRect(0, 0, sketchWidth, sketchHeight);
  const start = strokes.findLastIndex((s) => s.kind === "clear") + 1;
  for (const stroke of strokes.slice(start)) {
    if (stroke.kind === "line") stroke.points.forEach((_, i) => drawSegment(ctx, stroke, i));
  }
}

export interface SketchPadProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The picture to draw over, if any. */
  base?: Blob | undefined;
  title: string;
  /** Called with the finished drawing; the pad closes once it resolves. */
  onSave: (drawing: Blob) => Promise<void>;
}

export function SketchPad({ open, onOpenChange, base, title, onSave }: SketchPadProps) {
  const baseRef = useRef<HTMLCanvasElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Tool>("pen");
  const [ink, setInk] = useState<string>(inks[0].color);
  const [size, setSize] = useState<number>(sizes[1].width);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [baseKind, setBaseKind] = useState<"none" | "png" | "jpeg">("none");
  /** Asking whether to throw the drawing away, after Cancel, Close or Escape. */
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const history = useRef<{ strokes: Stroke[]; redo: Stroke[] }>({ strokes: [], redo: [] });
  const [, setVersion] = useState(0); // redraws the undo and redo buttons
  /** The line being drawn, and the pointer drawing it. */
  const current = useRef<{ line: Line; pointer: number } | null>(null);

  const inkContext = () => inkRef.current?.getContext("2d") ?? null;

  // A fresh page each time the pad opens, with the picture under it.
  useEffect(() => {
    if (!open) return;
    history.current = { strokes: [], redo: [] };
    current.current = null;
    setVersion((v) => v + 1);
    setError(undefined);
    setBaseKind("none");
    setConfirmingDiscard(false);
    let cancelled = false;
    // The canvases mount with the dialog's content; wait a frame for them.
    const frame = requestAnimationFrame(() => {
      const baseCtx = baseRef.current?.getContext("2d");
      inkContext()?.clearRect(0, 0, sketchWidth, sketchHeight);
      if (!baseCtx) return;
      baseCtx.fillStyle = "#fff";
      baseCtx.fillRect(0, 0, sketchWidth, sketchHeight);
      if (!base) return;
      void createImageBitmap(base).then(
        (bitmap) => {
          if (cancelled) return bitmap.close();
          // Fit the picture inside the page, centred, as the frame shows it.
          const scale = Math.min(sketchWidth / bitmap.width, sketchHeight / bitmap.height);
          const w = bitmap.width * scale;
          const h = bitmap.height * scale;
          baseCtx.drawImage(bitmap, (sketchWidth - w) / 2, (sketchHeight - h) / 2, w, h);
          bitmap.close();
          setBaseKind(base.type === "image/jpeg" ? "jpeg" : "png");
        },
        () => !cancelled && setError("The picture to draw over could not be shown."),
      );
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [open, base]);

  const commit = (stroke: Stroke) => {
    history.current.strokes.push(stroke);
    history.current.redo = [];
    setVersion((v) => v + 1);
  };

  const step = useCallback((direction: "undo" | "redo") => {
    const ctx = inkContext();
    const h = history.current;
    if (!ctx || current.current) return;
    const moved = direction === "undo" ? h.strokes.pop() : h.redo.pop();
    if (!moved) return;
    (direction === "undo" ? h.redo : h.strokes).push(moved);
    redraw(ctx, h.strokes);
    setVersion((v) => v + 1);
  }, []);

  const clear = () => {
    const ctx = inkContext();
    if (!ctx) return;
    commit({ kind: "clear" });
    redraw(ctx, history.current.strokes);
  };

  /** A position on the page in drawing pixels. */
  const toPage = (canvas: HTMLCanvasElement, clientX: number, clientY: number) => {
    const rect = canvas.getBoundingClientRect();
    return { x: ((clientX - rect.left) / rect.width) * sketchWidth, y: ((clientY - rect.top) / rect.height) * sketchHeight };
  };

  const lineWidth = (e: PointerEvent<HTMLCanvasElement>, kind: Tool) => {
    const width = kind === "eraser" ? size * 3 : size;
    // A pen's pressure shapes the line; a mouse or finger reports a fixed 0.5.
    return e.pointerType === "pen" && e.pressure > 0 ? width * (0.4 + e.pressure * 1.2) : width;
  };

  const extend = (e: PointerEvent<HTMLCanvasElement>, at: { x: number; y: number }) => {
    const ctx = inkContext();
    const drawing = current.current;
    if (!ctx || !drawing) return;
    drawing.line.points.push({ ...at, width: lineWidth(e, drawing.line.tool) });
    drawSegment(ctx, drawing.line, drawing.line.points.length - 1);
  };

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || current.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const line: Line = { kind: "line", tool, color: ink, points: [] };
    current.current = { line, pointer: e.pointerId };
    commit(line);
    extend(e, toPage(e.currentTarget, e.clientX, e.clientY));
  };

  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (current.current?.pointer !== e.pointerId) return;
    // Coalesced events keep fast strokes smooth.
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
    if (events.length === 0) return extend(e, toPage(e.currentTarget, e.clientX, e.clientY));
    for (const c of events) extend(e, toPage(e.currentTarget, c.clientX, c.clientY));
  };

  const onPointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
    if (current.current?.pointer === e.pointerId) current.current = null;
  };

  // Keys are heard from the whole window while the pad is open: clicking
  // the page leaves focus on the dialog, not inside the pad.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => onKeyDown(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onKeyDown = (e: globalThis.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      step(e.shiftKey ? "redo" : "undo");
    } else if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      step("redo");
    } else if (!mod && !e.altKey) {
      if (e.key === "b" || e.key === "p") setTool("pen");
      if (e.key === "e") setTool("eraser");
    }
  };

  const save = async () => {
    const baseCanvas = baseRef.current;
    const inkCanvas = inkRef.current;
    if (!baseCanvas || !inkCanvas) return;
    setSaving(true);
    setError(undefined);
    try {
      const out = document.createElement("canvas");
      out.width = sketchWidth;
      out.height = sketchHeight;
      const ctx = out.getContext("2d");
      if (!ctx) throw new Error("The drawing could not be saved.");
      ctx.drawImage(baseCanvas, 0, 0);
      ctx.drawImage(inkCanvas, 0, 0);
      // Line drawings stay crisp as PNG; drawing over a photo stays a JPEG.
      const blob = await new Promise<Blob | null>((resolve) =>
        baseKind === "jpeg" ? out.toBlob(resolve, "image/jpeg", 0.9) : out.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("The drawing could not be saved.");
      await onSave(blob);
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The drawing could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const { strokes, redo } = history.current;
  const blank = strokes.length === 0 || strokes.at(-1)?.kind === "clear";
  // Drawing over a picture that hasn't loaded (or can't) would save the
  // page without it, replacing the frame's picture.
  const baseMissing = base !== undefined && baseKind === "none";
  const close = () => {
    if (saving) return;
    if (strokes.length > 0) setConfirmingDiscard(true);
    else onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())} title={title} className="sketch-dialog"
      keepOpenOnOutsideClick
      footer={confirmingDiscard ? (
        <>
          <p className="sketch-confirm" role="alert">Discard this drawing?</p>
          <Button variant="ghost" onClick={() => setConfirmingDiscard(false)}>Keep drawing</Button>
          <Button variant="danger" onClick={() => onOpenChange(false)}>Discard</Button>
        </>
      ) : (
        <>
          {error && <p className="sketch-error" role="alert">{error}</p>}
          <Button variant="ghost" onClick={close} disabled={saving}>Cancel</Button>
          <Button variant="primary" busy={saving} disabled={baseMissing} onClick={() => void save()}>Save frame</Button>
        </>
      )}>
      <div className="sketch">
        <div className="sketch-tools" role="toolbar" aria-label="Drawing tools">
          <div className="segmented" role="radiogroup" aria-label="Tool">
            <button type="button" role="radio" aria-checked={tool === "pen"} data-state={tool === "pen" ? "on" : "off"} onClick={() => setTool("pen")}>
              <PenLine size={13} aria-hidden />Pen
            </button>
            <button type="button" role="radio" aria-checked={tool === "eraser"} data-state={tool === "eraser" ? "on" : "off"} onClick={() => setTool("eraser")}>
              <Eraser size={13} aria-hidden />Eraser
            </button>
          </div>
          <div className="sketch-swatches" role="radiogroup" aria-label="Ink">
            {inks.map((i) => (
              <button key={i.color} type="button" role="radio" aria-checked={ink === i.color} aria-label={i.label} className="sketch-swatch"
                style={{ background: i.color }} onClick={() => { setInk(i.color); setTool("pen"); }} />
            ))}
          </div>
          <div className="sketch-sizes" role="radiogroup" aria-label="Line">
            {sizes.map((s) => (
              <button key={s.width} type="button" role="radio" aria-checked={size === s.width} aria-label={s.label} className="sketch-size" onClick={() => setSize(s.width)}>
                <span style={{ width: Math.min(18, s.width + 2), height: Math.min(18, s.width + 2) }} aria-hidden />
              </button>
            ))}
          </div>
          <span className="sketch-spacer" />
          <IconButton icon={Undo2} size="sm" label="Undo" keys={[modKey, "Z"]} disabled={strokes.length === 0} onClick={() => step("undo")} />
          <IconButton icon={Redo2} size="sm" label="Redo" keys={[modKey, "⇧", "Z"]} disabled={redo.length === 0} onClick={() => step("redo")} />
          <IconButton icon={Trash2} size="sm" label="Clear the drawing" disabled={blank} onClick={clear} />
        </div>
        <div className="sketch-page" data-tool={tool}>
          <canvas ref={baseRef} width={sketchWidth} height={sketchHeight} aria-hidden />
          <canvas ref={inkRef} width={sketchWidth} height={sketchHeight} role="img" aria-label="Drawing"
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} />
        </div>
        <p className="sketch-hint">Draw with a mouse, a finger or a pen. <kbd>B</kbd> pen · <kbd>E</kbd> eraser · {modKey}+Z undo</p>
      </div>
    </Dialog>
  );
}
