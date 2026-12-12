import {
  ChevronLeft,
  ChevronRight,
  Circle,
  Eraser,
  Palette,
  Pencil,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useBoards } from "../data/DataProvider";
import type { Point, Stroke } from "../data/types";
import { addDays, dateKey, fromDateKey, longDate } from "../lib/dates";
import { drawStroke, paintScaled } from "../lib/drawing";
import { appendStrokePoint, boundBoardStrokes, compactStroke, roundPoint } from "../lib/strokes";

const COLORS = ["#20252b", "#f05b52", "#f5a623", "#168b70", "#3478d4", "#894fc7"];
const STICKERS = ["⭐", "❤️", "😊", "🌈", "🦖", "🚀", "⚽", "🐾"];
type DrawingTool = "pen" | "eraser" | "sticker";

const BOARD_BACKGROUND = "#fffdf8";

export function WhiteboardApp() {
  const { boardDates, getBoard, saveBoard } = useBoards();
  const [selectedDate, setSelectedDate] = useState(dateKey(new Date()));
  const [strokes, setStrokes] = useState<Stroke[]>(() => getBoard(selectedDate));
  const [redoStack, setRedoStack] = useState<Stroke[]>([]);
  const [color, setColor] = useState(COLORS[0]);
  const [lineWidth, setLineWidth] = useState(5);
  const [tool, setTool] = useState<DrawingTool>("pen");
  const [sticker, setSticker] = useState(STICKERS[0]);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Finished strokes live on this offscreen layer. Moving a finger only draws
  // the new part of the live stroke on top, instead of the whole board.
  const layerRef = useRef<HTMLCanvasElement | null>(null);
  const layerStrokes = useRef<Stroke[] | null>(null);
  const activeStrokes = useRef(new Map<number, Stroke>());
  const drawnPoints = useRef(new Map<number, number>());
  const activeErasers = useRef(new Set<number>());
  const eraseDirty = useRef(false);
  const frame = useRef<number | undefined>(undefined);
  const eraseFrame = useRef<number | undefined>(undefined);
  const strokesRef = useRef(strokes);
  const selectedDateRef = useRef(selectedDate);
  const getBoardRef = useRef(getBoard);
  const saveBoardRef = useRef(saveBoard);
  getBoardRef.current = getBoard;
  useLayoutEffect(() => {
    saveBoardRef.current = saveBoard;
  }, [saveBoard]);

  // Only a new date loads a board. The provider rebuilds getBoard on every
  // save, so depending on it would wipe the redo stack straight after undo.
  useEffect(() => {
    const previousDate = selectedDateRef.current;
    if (eraseDirty.current && previousDate !== selectedDate) {
      eraseDirty.current = false;
      void saveBoardRef.current(previousDate, strokesRef.current);
    }
    selectedDateRef.current = selectedDate;
    activeStrokes.current.clear();
    drawnPoints.current.clear();
    activeErasers.current.clear();
    if (frame.current !== undefined) {
      window.cancelAnimationFrame(frame.current);
      frame.current = undefined;
    }
    if (eraseFrame.current !== undefined) {
      window.cancelAnimationFrame(eraseFrame.current);
      eraseFrame.current = undefined;
    }
    const next = getBoardRef.current(selectedDate);
    setStrokes(next);
    strokesRef.current = next;
    setRedoStack([]);
  }, [selectedDate]);

  const drawLiveStrokes = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    paintScaled(canvas, (context, width, height) => {
      for (const [contactId, stroke] of activeStrokes.current) {
        const from = drawnPoints.current.get(contactId) ?? 0;
        if (from >= stroke.points.length) continue;
        drawStroke(context, stroke, width, height, from);
        drawnPoints.current.set(contactId, stroke.points.length);
      }
    });
  }, []);

  const scheduleLiveDraw = useCallback(() => {
    frame.current ??= window.requestAnimationFrame(() => {
      frame.current = undefined;
      drawLiveStrokes();
    });
  }, [drawLiveStrokes]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const layer = layerRef.current ?? document.createElement("canvas");
    layerRef.current = layer;
    if (layer.width !== canvas.width) layer.width = canvas.width;
    if (layer.height !== canvas.height) layer.height = canvas.height;
    const layerContext = layer.getContext("2d");
    const context = canvas.getContext("2d");
    if (!layerContext || !context) return;
    layerContext.fillStyle = BOARD_BACKGROUND;
    layerContext.fillRect(0, 0, layer.width, layer.height);
    paintScaled(layer, (scaled, width, height) => {
      for (const stroke of strokesRef.current) drawStroke(scaled, stroke, width, height);
    });
    layerStrokes.current = strokesRef.current;
    context.drawImage(layer, 0, 0);
    // Strokes still being drawn are repainted in full on the fresh board.
    drawnPoints.current.clear();
    drawLiveStrokes();
  }, [drawLiveStrokes]);

  // Adds a finished stroke to the offscreen layer without repainting the board.
  const commitStroke = (stroke: Stroke, next: Stroke[], alsoOnScreen: boolean) => {
    const layer = layerRef.current;
    if (layer && layerStrokes.current === strokesRef.current) {
      paintScaled(layer, (context, width, height) => drawStroke(context, stroke, width, height));
      if (alsoOnScreen && canvasRef.current) {
        paintScaled(canvasRef.current, (context, width, height) => drawStroke(context, stroke, width, height));
      }
      layerStrokes.current = next;
    }
    strokesRef.current = next;
    setStrokes(next);
  };

  const resize = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.round(rect.width * window.devicePixelRatio);
    canvas.height = Math.round(rect.height * window.devicePixelRatio);
    redraw();
  }, [redraw]);

  useLayoutEffect(() => {
    resize();
    const observer = new ResizeObserver(resize);
    if (canvasRef.current) observer.observe(canvasRef.current);
    return () => observer.disconnect();
  }, [resize]);

  useEffect(() => {
    const flushPendingErase = () => {
      if (!eraseDirty.current) return;
      eraseDirty.current = false;
      void saveBoardRef.current(selectedDateRef.current, strokesRef.current);
    };
    window.addEventListener("pagehide", flushPendingErase, true);
    return () => {
      window.removeEventListener("pagehide", flushPendingErase, true);
      if (frame.current !== undefined) window.cancelAnimationFrame(frame.current);
      if (eraseFrame.current !== undefined) window.cancelAnimationFrame(eraseFrame.current);
      flushPendingErase();
      if (layerRef.current) {
        layerRef.current.width = 0;
        layerRef.current.height = 0;
        layerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    strokesRef.current = strokes;
    // Strokes added by commitStroke are already on the layer.
    if (layerStrokes.current !== strokes) redraw();
  }, [redraw, strokes]);

  const pointFromClient = (clientX: number, clientY: number): Point => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const startContact = (contactId: number, point: Point) => {
    if (tool === "sticker") {
      const stamp: Stroke = {
        id: crypto.randomUUID(),
        kind: "sticker",
        color,
        width: 72,
        points: [roundPoint(point)],
        sticker,
      };
      const appended = [...strokesRef.current, stamp];
      const next = boundBoardStrokes(appended);
      if (next === appended) {
        commitStroke(stamp, next, true);
      } else {
        strokesRef.current = next;
        setStrokes(next);
      }
      setRedoStack([]);
      void saveBoard(selectedDate, next);
      return;
    }
    if (tool === "eraser") {
      activeErasers.current.add(contactId);
      eraseAt(point);
      return;
    }
    activeStrokes.current.set(contactId, {
      id: crypto.randomUUID(),
      kind: "stroke",
      color,
      width: lineWidth,
      points: [roundPoint(point)],
    });
    drawnPoints.current.set(contactId, 0);
    setRedoStack([]);
    scheduleLiveDraw();
  };

  const continueContact = (contactId: number, point: Point) => {
    if (activeErasers.current.has(contactId)) {
      eraseAt(point);
      return;
    }
    const stroke = activeStrokes.current.get(contactId);
    if (!stroke) return;
    const outcome = appendStrokePoint(stroke, point);
    if (outcome === "ignored") return;
    if (outcome === "compacted") {
      // Repaint the board and active strokes from scratch so the thinned
      // polyline on screen matches what will be saved and replayed.
      if (frame.current !== undefined) {
        window.cancelAnimationFrame(frame.current);
        frame.current = undefined;
      }
      redraw();
      return;
    }
    scheduleLiveDraw();
  };

  const startDrawing = (event: React.PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    startContact(event.pointerId, pointFromClient(event.clientX, event.clientY));
  };

  const continueDrawing = (event: React.PointerEvent<HTMLCanvasElement>) => {
    continueContact(event.pointerId, pointFromClient(event.clientX, event.clientY));
  };

  const commitPendingErase = () => {
    if (eraseFrame.current !== undefined) {
      window.cancelAnimationFrame(eraseFrame.current);
      eraseFrame.current = undefined;
    }
    if (!eraseDirty.current) return false;
    eraseDirty.current = false;
    setStrokes(strokesRef.current);
    setRedoStack([]);
    return true;
  };

  const finishDrawing = async (pointerId: number) => {
    if (activeErasers.current.delete(pointerId)) {
      if (activeErasers.current.size === 0 && commitPendingErase()) {
        await saveBoard(selectedDate, strokesRef.current);
      }
      return;
    }
    const stroke = activeStrokes.current.get(pointerId);
    if (!stroke) return;
    // Put the last few points on screen before the stroke leaves the live set.
    drawLiveStrokes();
    activeStrokes.current.delete(pointerId);
    drawnPoints.current.delete(pointerId);
    const finished = compactStroke(stroke);
    const appended = [...strokesRef.current, finished];
    const next = boundBoardStrokes(appended);
    if (next === appended) {
      commitStroke(finished, next, false);
    } else {
      strokesRef.current = next;
      setStrokes(next);
    }
    await saveBoard(selectedDate, next);
  };

  const eraseAt = (point: Point) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const radius = 34;
    const isNear = (candidate: Point) => Math.hypot(
      (candidate.x - point.x) * rect.width,
      (candidate.y - point.y) * rect.height,
    ) <= radius;
    const next = strokesRef.current.filter((stroke) => !stroke.points.some(isNear));
    if (next.length === strokesRef.current.length) return;
    strokesRef.current = next;
    eraseDirty.current = true;
    eraseFrame.current ??= window.requestAnimationFrame(() => {
      eraseFrame.current = undefined;
      redraw();
    });
  };

  const undo = async () => {
    activeErasers.current.clear();
    const erased = commitPendingErase();
    const current = strokesRef.current;
    const removed = current.at(-1);
    if (!removed) {
      if (erased) await saveBoard(selectedDate, current);
      return;
    }
    const next = current.slice(0, -1);
    strokesRef.current = next;
    setRedoStack((stack) => [...stack, removed]);
    setStrokes(next);
    await saveBoard(selectedDate, next);
  };

  const redo = async () => {
    activeErasers.current.clear();
    const erased = commitPendingErase();
    if (erased) {
      // Erasing invalidates redo history; persist the erase and do not restore
      // from the pre-erase redo stack.
      await saveBoard(selectedDate, strokesRef.current);
      return;
    }
    const restored = redoStack.at(-1);
    if (!restored) return;
    const next = boundBoardStrokes([...strokesRef.current, restored]);
    strokesRef.current = next;
    setRedoStack((stack) => stack.slice(0, -1));
    setStrokes(next);
    await saveBoard(selectedDate, next);
  };

  const clear = async () => {
    activeErasers.current.clear();
    activeStrokes.current.clear();
    drawnPoints.current.clear();
    eraseDirty.current = false;
    if (eraseFrame.current !== undefined) {
      window.cancelAnimationFrame(eraseFrame.current);
      eraseFrame.current = undefined;
    }
    strokesRef.current = [];
    setStrokes([]);
    setRedoStack([]);
    setConfirmClear(false);
    await saveBoard(selectedDate, []);
  };

  const nearbyDates = Array.from({ length: 7 }, (_, index) =>
    dateKey(addDays(fromDateKey(selectedDate), index - 3)),
  );

  return (
    <section className="whiteboard-app">
      <header className="whiteboard-header">
        <div>
          <p className="eyebrow">Daily whiteboard</p>
          <h1>{longDate(selectedDate)}</h1>
        </div>
      </header>

      <div className="canvas-wrap">
        <canvas
          ref={canvasRef}
          aria-label={`Whiteboard for ${longDate(selectedDate)}`}
          onPointerDown={startDrawing}
          onPointerMove={continueDrawing}
          onPointerUp={(event) => void finishDrawing(event.pointerId)}
          onPointerCancel={(event) => void finishDrawing(event.pointerId)}
        />
        {strokes.length === 0 && <div className="canvas-hint">Draw something for today</div>}
        <div className="whiteboard-floating-controls">
          <div className="whiteboard-date-controls app-control-palette">
        <button className="icon-button" aria-label="Previous day" onClick={() => setSelectedDate(dateKey(addDays(fromDateKey(selectedDate), -1)))}>
          <ChevronLeft />
        </button>
        <div className="date-strip" aria-label="Nearby whiteboards">
          {nearbyDates.map((day) => (
            <button key={day} className={day === selectedDate ? "date-chip selected" : "date-chip"} onClick={() => setSelectedDate(day)}>
              <span>{fromDateKey(day).toLocaleDateString("en-AU", { weekday: "short" })}</span>
              <strong>{fromDateKey(day).getDate()}</strong>
              <i className={boardDates.includes(day) ? "has-drawing" : ""} />
            </button>
          ))}
        </div>
        <button className="icon-button" aria-label="Next day" onClick={() => setSelectedDate(dateKey(addDays(fromDateKey(selectedDate), 1)))}>
          <ChevronRight />
        </button>
        <label className="date-picker">
          <span>Choose date</span>
          <strong>{fromDateKey(selectedDate).toLocaleDateString("en-AU")}</strong>
          <input aria-label="Choose date" type="date" value={selectedDate} onChange={(event) => {
            // Clearing the picker gives "", which isn't a day (and would save a board under it).
            if (event.target.value) setSelectedDate(event.target.value);
          }} />
        </label>
          </div>

          <div className="drawing-tools app-control-palette">
        <div className="tool-menu-wrap">
          {toolsOpen && (
            <div className="whiteboard-tool-tray" role="menu" aria-label="Whiteboard tools">
              <div className="tool-mode-row">
                <button className={tool === "pen" ? "tray-tool selected" : "tray-tool"} onClick={() => { setTool("pen"); setToolsOpen(false); }}><Pencil /> Pen</button>
                <button className={tool === "eraser" ? "tray-tool selected" : "tray-tool"} onClick={() => { setTool("eraser"); setToolsOpen(false); }}><Eraser /> Eraser</button>
              </div>
              <p>Stickers</p>
              <div className="sticker-tools">
                {STICKERS.map((value) => (
                  <button key={value} className={tool === "sticker" && sticker === value ? "sticker-button selected" : "sticker-button"} onClick={() => { setSticker(value); setTool("sticker"); setToolsOpen(false); }} aria-label={`Use ${value} sticker`}>{value}</button>
                ))}
              </div>
            </div>
          )}
          <button className={toolsOpen ? "tool-button tools-button selected" : "tool-button tools-button"} aria-expanded={toolsOpen} onClick={() => setToolsOpen((open) => !open)}>
            <Palette /> Tools
          </button>
        </div>
        <div className="color-tools" aria-label="Pen colours">
          {COLORS.map((value) => (
            <button
              key={value}
              className={value === color ? "color-swatch selected" : "color-swatch"}
              style={{ "--swatch": value } as React.CSSProperties}
              onClick={() => setColor(value)}
              aria-label={`Use ${value}`}
            />
          ))}
        </div>
        <div className="width-tools">
          {[3, 5, 9].map((value) => (
            <button key={value} className={value === lineWidth ? "width-button selected" : "width-button"} onClick={() => setLineWidth(value)}>
              <Circle fill="currentColor" size={value + 5} />
            </button>
          ))}
        </div>
        <div className="history-tools">
          <button className="tool-button" onClick={() => void undo()} disabled={strokes.length === 0}><RotateCcw /> Undo</button>
          <button className="tool-button" onClick={() => void redo()} disabled={redoStack.length === 0}><RotateCcw className="flip-horizontal" /> Redo</button>
          <button className="tool-button danger-text" onClick={() => setConfirmClear(true)} disabled={strokes.length === 0}><Trash2 /> Clear</button>
        </div>
          </div>
        </div>
      </div>

      <ConfirmDialog open={confirmClear} title="Clear this whiteboard?" confirmLabel="Clear board" onCancel={() => setConfirmClear(false)} onConfirm={() => void clear()}>
        Everything drawn on {longDate(selectedDate)} will be removed.
      </ConfirmDialog>
    </section>
  );
}
