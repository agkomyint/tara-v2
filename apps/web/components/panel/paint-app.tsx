"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Eraser, ImagePlus, MessageSquarePlus, Pencil, Trash2, Undo2 } from "lucide-react";

import { UploadButton } from "@/components/panel/upload-button";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { dataBlob, shrink, sizeWithin, toPicture, type Picture } from "@/lib/pictures";
import { usePanelStore } from "@/stores/panel-store";

// Paint, not interface colours: they are the same in light and dark.
const PAPER = "#ffffff";
const PAINTS = [["Black", "#111111"], ["Red", "#e5484d"], ["Orange", "#f76b15"], ["Yellow", "#ffc53d"], ["Green", "#30a46c"], ["Blue", "#0090ff"], ["Violet", "#8e4ec6"], ["White", PAPER]] as const;
const SIZES = [["Fine", 4], ["Medium", 12], ["Thick", 32]] as const;
const BLANK = { width: 1200, height: 900 };
const UNDOS = 15;

const contextOf = (canvas: HTMLCanvasElement) => canvas.getContext("2d", { willReadFrequently: true });

/** Keeps what is on the canvas, so the next change can be undone. */
function remembered(canvas: HTMLCanvasElement | null, history: RefObject<ImageData[]>) {
  const draw = canvas && contextOf(canvas);
  if (!draw) return;
  history.current = [...history.current.slice(1 - UNDOS), draw.getImageData(0, 0, draw.canvas.width, draw.canvas.height)];
}

function blank(canvas: HTMLCanvasElement | null, width: number, height: number) {
  if (!canvas) return;
  canvas.width = width;
  canvas.height = height;
  const draw = contextOf(canvas);
  if (!draw) return;
  draw.fillStyle = PAPER;
  draw.fillRect(0, 0, width, height);
}

export function PaintApp({ onAdd }: { onAdd: (picture: Picture) => string | null }) {
  const painting = usePanelStore((state) => state.painting);
  const setPainting = usePanelStore((state) => state.setPainting);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** What the canvas shows, so only a picture from outside is drawn again. */
  const shown = useRef<string | null | undefined>(undefined);
  const history = useRef<ImageData[]>([]);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [color, setColor] = useState<string>(PAINTS[0][1]);
  const [size, setSize] = useState<number>(SIZES[1][1]);
  const [erasing, setErasing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const context = () => (canvas.current ? contextOf(canvas.current) : null);
  const remember = () => remembered(canvas.current, history);
  const keep = () => {
    if (!canvas.current) return;
    const url = canvas.current.toDataURL("image/png");
    shown.current = url;
    setPainting(url);
  };
  useEffect(() => {
    if (painting === shown.current) return;
    if (!painting) {
      blank(canvas.current, BLANK.width, BLANK.height);
      shown.current = painting;
      return;
    }
    let stale = false;
    const image = new Image();
    image.onload = () => {
      if (stale) return;
      // A picture opened over a drawing can be undone.
      if (shown.current !== undefined) remembered(canvas.current, history);
      const fit = sizeWithin(image.naturalWidth, image.naturalHeight, 1600);
      blank(canvas.current, fit.width, fit.height);
      canvas.current?.getContext("2d")?.drawImage(image, 0, 0, fit.width, fit.height);
      shown.current = painting;
    };
    image.src = painting;
    return () => {
      stale = true;
    };
  }, [painting]);

  const point = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: ((event.clientX - box.left) / box.width) * event.currentTarget.width, y: ((event.clientY - box.top) / box.height) * event.currentTarget.height };
  };
  const stroke = (to: { x: number; y: number }) => {
    const draw = context();
    const from = last.current;
    if (!draw || !from) return;
    draw.strokeStyle = erasing ? PAPER : color;
    // The same line looks the same on a small picture and a large one.
    draw.lineWidth = (size * (erasing ? 3 : 1) * Math.max(draw.canvas.width, draw.canvas.height)) / BLANK.width;
    draw.lineCap = "round";
    draw.lineJoin = "round";
    draw.beginPath();
    draw.moveTo(from.x, from.y);
    draw.lineTo(to.x, to.y);
    draw.stroke();
    last.current = to;
  };
  const end = () => {
    if (!last.current) return;
    last.current = null;
    keep();
  };

  const undo = () => {
    const back = history.current.pop();
    if (!back || !canvas.current) return;
    canvas.current.width = back.width;
    canvas.current.height = back.height;
    context()?.putImageData(back, 0, 0);
    keep();
  };
  const open = async (files: File[]) => {
    try {
      setPainting(await shrink(files[0]!));
      setProblem(null);
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : "That picture could not be read.");
    }
  };
  const add = async () => {
    if (!canvas.current) return;
    try {
      const picture = await toPicture(await dataBlob(canvas.current.toDataURL("image/png")), "Drawing");
      setProblem(onAdd(picture));
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : "The drawing could not be added.");
    }
  };

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-2">
      <div className="flex items-center gap-1" role="group" aria-label="Tool">
        <Button type="button" size="icon-sm" variant={erasing ? "ghost" : "secondary"} aria-label="Pen" title="Pen" aria-pressed={!erasing} onClick={() => setErasing(false)}><Pencil aria-hidden="true" /></Button>
        <Button type="button" size="icon-sm" variant={erasing ? "secondary" : "ghost"} aria-label="Eraser" title="Eraser" aria-pressed={erasing} onClick={() => setErasing(true)}><Eraser aria-hidden="true" /></Button>
      </div>
      <div className="flex items-center gap-1.5" role="group" aria-label="Colour">
        {PAINTS.map(([name, value]) => <button
          key={value}
          type="button"
          aria-label={name}
          title={name}
          aria-pressed={!erasing && color === value}
          onClick={() => { setColor(value); setErasing(false); }}
          style={{ backgroundColor: value }}
          className={`size-5 rounded-full border border-border outline-none focus-visible:ring-2 focus-visible:ring-ring ${!erasing && color === value ? "ring-2 ring-ring ring-offset-2 ring-offset-background" : ""}`}
        />)}
      </div>
      <div className="flex items-center gap-1" role="group" aria-label="Line size">
        {SIZES.map(([name, value], at) => <Button key={name} type="button" size="icon-sm" variant={size === value ? "secondary" : "ghost"} aria-label={name} title={name} aria-pressed={size === value} onClick={() => setSize(value)}>
          <span className="rounded-full bg-foreground" style={{ width: 4 + at * 4, height: 4 + at * 4 }} aria-hidden="true" />
        </Button>)}
      </div>
    </div>
    <ScrollArea className="flex-1">
      <div className="p-3">
        <canvas
          ref={canvas}
          aria-label="Drawing"
          className="block h-auto w-full cursor-crosshair touch-none rounded-lg border border-border"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            remember();
            last.current = point(event);
            stroke(last.current);
          }}
          onPointerMove={(event) => { if (last.current) stroke(point(event)); }}
          onPointerUp={end}
          onPointerCancel={end}
        />
      </div>
    </ScrollArea>
    {problem ? <p role="status" className="px-3 pb-1 text-sm text-muted-foreground">{problem}</p> : null}
    <div className="flex flex-wrap items-center gap-1.5 border-t border-border p-2">
      <UploadButton multiple={false} onFiles={(files) => void open(files)} variant="outline" size="sm"><ImagePlus aria-hidden="true" />Upload</UploadButton>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Undo" title="Undo" onClick={undo}><Undo2 aria-hidden="true" /></Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Clear" title="Clear" onClick={() => { remember(); blank(canvas.current, BLANK.width, BLANK.height); keep(); }}><Trash2 aria-hidden="true" /></Button>
      <Button type="button" variant="accent" size="sm" className="ml-auto" onClick={() => void add()}><MessageSquarePlus aria-hidden="true" />Add to chat</Button>
    </div>
  </div>;
}
