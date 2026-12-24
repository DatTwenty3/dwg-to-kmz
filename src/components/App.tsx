'use client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { CadDocument, CadEntity, CrsOptions, LayerStyle, Vec2 } from '@/lib/cad/types';
import { applyLayerStyles, isEmptyStyle, type LayerStyles } from '@/lib/cad/style';
import { mergeDocuments, type MergePart } from '@/lib/cad/merge';
import {
  entityWithPaths,
  gripKey,
  groupGrips,
  gripsOfShape,
  movedPaths,
  objectOwner,
  parseOwner,
  pathsWithInsert,
  pathsWithout,
  shapeOfEntity,
  shapeOfSketch,
  sketchOwner,
  type GripShape,
} from '@/lib/cad/grips';
import { pointInRing } from '@/lib/dwg2gdb/geometry';
import {
  applyEdits,
  applyRemoved,
  changeSelection,
  EMPTY_SELECTION,
  parseHandle,
  SELECTED_LAYER,
  selectionCount,
  selectionOverlay,
  type MapSelection,
} from '@/lib/cad/selection';
import { sweepIndexes } from '@/lib/cad/sweep';
import {
  nextSketchName,
  parseSketchJson,
  SKETCH_DEFAULT_COLOR,
  SKETCH_DEFAULT_FILL,
  sketchToDocument,
  uniqueName,
  type SketchFeature,
  type SketchKind,
} from '@/lib/cad/sketch';
import { buildVn2000, checkLocation, getProvince, sketchDxfZone, suggestCrs, VN2000_ZONES } from '@/lib/geo';
import { decodeSharedMap, sharePayloadOf, type SharedMap } from '@/lib/cad/share';
import {
  basemapPaper,
  buildLayers,
  createFileLayerCache,
  DEFAULT_BASEMAP_ID,
  DEFAULT_FONT_FAMILY,
  documentBounds,
  guessProvinceFromText,
  moveById,
  nextTagColor,
  orderFileLayers,
  shownBounds,
  unionBounds,
  type FileRender,
} from '@/lib/map';
import { CadPipeline } from '@/lib/pipeline';
import { loadTextFont } from './mapFont';
import CrsPanel from './CrsPanel';
import CrsStep from './CrsStep';
import { DEFAULT_FORM, crsFromForm, formFromCrs, sameBaseCrs, type CrsForm } from './crsForm';
import EntityPopup from './EntityPopup';
import ExportPanel, { baseName, buildExport, download } from './ExportPanel';
import { filesFromDrop } from './dropFiles';
import { clearMapHandoff, peekMapHandoff } from './handoff';
import { ACCEPTED_EXT, ACCEPTED_HINT } from './FileDropzone';
import FileList, { type FileRowData } from './FileList';
import BrandLoader from './BrandLoader';
import Landing from './Landing';
import LayerPanel from './LayerPanel';
import MapPanel, { type PanelTab } from './MapPanel';
import type { MapPick } from './MapView';
import { createOpenFile, drawingCrsLabel, type OpenFile } from './openFile';
import ChoiceDialog, { type Choice } from './ChoiceDialog';
import ShareDialog from './ShareDialog';
import { toast, Toaster } from './toast';
import { useIsPhone } from './useIsPhone';
import SearchBox, { type GoTarget } from './SearchBox';
import SketchPanel from './SketchPanel';
import { SelectBar, SelectToolButton, type SelectMode } from './SelectTools';
import { IconAlert, IconFolderOpen, IconPanel, IconPen, IconPlus, IconSave, IconSpinner, IconUpload, Logo } from './icons';
import { findText } from '@/lib/cad/find';
import { readSession, SESSION_EXT, SessionError, writeSession, type Session, type SessionFile } from '@/lib/cad/session';

const MapView = dynamic(() => import('./MapView'), {
  ssr: false,
  loading: () => (
    <div className="ui-skeleton relative h-full w-full" aria-busy>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="ui-floating flex items-center gap-2 px-4 py-2 text-xs font-medium text-zinc-600">
          <IconSpinner className="text-blue-600" />
          Đang tải bản đồ…
        </span>
      </div>
    </div>
  ),
});

/** landing → (CAD) crs → map; KML/KMZ sources go straight to the map. */
type Stage = 'landing' | 'crs' | 'map';

/** Width of the floating panel plus margins, so fitBounds keeps the drawing clear of it. */
const PANEL_INSET = 400;

/** Default DXF target for KML/KMZ sources: VN-2000, the province's central meridian, 3° zone, metres. */
function targetFormFor(provinceId: string): CrsForm {
  return {
    ...DEFAULT_FORM,
    mode: 'vn2000',
    lon0: getProvince(provinceId)?.lon0 ?? 105,
    zone: 3,
  };
}

const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);


/** Pseudo file id of the sketch layer (deck layer-id prefix, pick routing). */
const SKETCH_ID = 'sketch';
const SKETCH_STORAGE_KEY = 'ledat-gis:sketches:v1';

const META_STORAGE_KEY = 'ledat-gis:map-meta:v1';
const DEFAULT_MAP_TITLE = 'Bản đồ chưa đặt tên';

function loadMeta(): { title: string; description: string } {
  try {
    const m = JSON.parse(window.localStorage.getItem(META_STORAGE_KEY) ?? 'null') as { title?: unknown; description?: unknown } | null;
    return {
      title: typeof m?.title === 'string' && m.title.trim() ? m.title : DEFAULT_MAP_TITLE,
      description: typeof m?.description === 'string' ? m.description : '',
    };
  } catch {
    return { title: DEFAULT_MAP_TITLE, description: '' };
  }
}

/** The page was opened from a shared link (`#m=…`). */
const openedFromShare = () => typeof window !== 'undefined' && sharePayloadOf(window.location.hash) !== null;

const NO_KEYS: ReadonlySet<string> = new Set();

/** File-system friendly name from a map title. */
const fileSafe = (t: string) => t.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'ban-do';

/** Address of the map tool (the home page "/" is the brand page with all the tools). */
const MAP_PATH = '/ban-do';
const NEW_MAP_HASH = '#moi';

function loadSketches(): SketchFeature[] {
  try {
    return parseSketchJson(window.localStorage.getItem(SKETCH_STORAGE_KEY));
  } catch {
    return [];
  }
}

/** A folder without a geodatabase was dropped: its drawings are for the other tool. */
const NO_FILE_IN_FOLDER = 'Không có file mở được trong phần vừa thả. Bản đồ nhận từng file bản vẽ hoặc thư mục .gdb; cả thư mục bản vẽ quy hoạch thì mở ở Bóc tách DWG.';
const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * `sharedPayload`: set by the short-link page /s/<id> — the stored map's payload (as in `#m=`), or null when the
 * link does not exist. Left undefined on the normal page. `sharedDown`: the store did not answer, the link may exist.
 */
export default function App({ sharedPayload, sharedDown }: { sharedPayload?: string | null; sharedDown?: boolean } = {}) {
  const fromShare = openedFromShare() || typeof sharedPayload === 'string';
  const pipelineRef = useRef<CadPipeline | null>(null);
  const transformSeq = useRef(new Map<string, number>());
  const openFilesRef = useRef<(list: File[]) => Promise<void>>(async () => {});
  const idSeq = useRef(0);
  // Source of truth for async code (state is a render snapshot of it).
  const filesRef = useRef<OpenFile[]>([]);
  const activeIdRef = useRef<string | null>(null);
  const [files, setFiles] = useState<OpenFile[]>([]);
  const [activeId, setActiveIdState] = useState<string | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [basemapId, setBasemapId] = useState(DEFAULT_BASEMAP_ID);
  const [fit, setFit] = useState<{ bounds: [Vec2, Vec2]; seq: number }>();
  const [pick, setPick] = useState<MapPick | null>(null);
  const [font, setFont] = useState<{ family: string; ready: boolean }>({
    family: DEFAULT_FONT_FAMILY,
    ready: false,
  });
  // The map opens full-screen; the panel stays behind the "Bảng điều khiển" button until asked for.
  const [sidebarOpen, setSidebarOpen] = useState(false);
  /** Phones: the panel is a bottom sheet (MapPanel); it gets out of the way while drawing / editing on the map. */
  const isPhone = useIsPhone();
  /** Search result marker. */
  const [pin, setPin] = useState<{ lngLat: Vec2; label: string } | null>(null);
  const [dragDepth, setDragDepth] = useState(0);
  // Safety net for the drag overlay: any drop, a drag that leaves the window, or a cancelled drag (Esc) resets it.
  useEffect(() => {
    const reset = () => setDragDepth(0);
    const onLeave = (e: DragEvent) => {
      if (!e.relatedTarget) reset();
    };
    window.addEventListener('drop', reset, true);
    window.addEventListener('dragend', reset, true);
    window.addEventListener('dragleave', onLeave, true);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('drop', reset, true);
      window.removeEventListener('dragend', reset, true);
      window.removeEventListener('dragleave', onLeave, true);
      window.removeEventListener('blur', reset);
    };
  }, []);
  const [stage, setStage] = useState<Stage>('landing');
  const stageRef = useRef(stage);
  useEffect(() => {
    stageRef.current = stage;
  }, [stage]);
  // On the map page the panel is often collapsed, so errors also pop up as a toast.
  useEffect(() => {
    if (globalError && stageRef.current === 'map') toast.error(globalError);
  }, [globalError]);
  const [focusTab, setFocusTab] = useState<{ tab: PanelTab; seq: number }>();
  const [layerCache] = useState(() => createFileLayerCache());
  // ---- sketches (user drawings) ----
  // Restored from this browser after mount (effect below): the start page already shows them ("Tiếp tục …"), so
  // reading storage while rendering would not match the server's HTML (hydration error).
  // A shared link starts empty and is filled by the decoder below (local sketches stay untouched in storage).
  // `sharedView`: the map on screen is someone else's (a shared link, or a .ldg session opened in place of the
  // map) — it is never written to this device's storage until "Lưu vào máy này". `sharedKind` says which.
  const [sharedView, setSharedView] = useState(fromShare);
  const [sharedKind, setSharedKind] = useState<'link' | 'session'>('link');
  const [sketches, setSketches] = useState<SketchFeature[]>([]);
  const [mapMeta, setMapMeta] = useState({ title: DEFAULT_MAP_TITLE, description: '' });
  /** This device's own map has been read from storage (nothing is written back before that). */
  const [restored, setRestored] = useState(false);
  const [shareMap, setShareMap] = useState<SharedMap | null>(null);
  /** Decision dialog ("Tạo bản đồ mới" over an existing map, opening a .ldg session…). */
  const [choice, setChoice] = useState<{
    title: string;
    description: ReactNode;
    choices: Choice[];
    hint?: ReactNode;
  } | null>(null);
  const [sessionBusy, setSessionBusy] = useState<'saving' | 'opening' | null>(null);
  const sketchesRef = useRef(sketches);
  /** Session (.ldg) actions, defined further down; refs so earlier callbacks (handleFile) can use them. */
  const openSessionRef = useRef<(file: File) => Promise<void>>(async () => {});
  const saveSessionRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    sketchesRef.current = sketches;
  }, [sketches]);
  /** VN-2000 zone chosen for the DXF of a sketch-only map ('' = the province under the sketches). */
  const [dxfZoneKey, setDxfZoneKey] = useState('');
  const [sketchShown, setSketchShown] = useState(true);
  const [sketchOpacity, setSketchOpacity] = useState(1);
  const [sketchSel, setSketchSel] = useState<string | null>(null);
  const [drawTool, setDrawTool] = useState<SketchKind | null>(null);
  // Sketch undo / redo stacks (see recordSketches below).
  const historyRef = useRef<{
    past: SketchFeature[][];
    future: SketchFeature[][];
    key?: string;
    at: number;
  }>({ past: [], future: [], at: 0 });
  // What Hoàn tác / Làm lại steps through: one entry per user action, each made of one or more operations — a
  // sketch change (the step of `historyRef`) or objects deleted from an opened file. A deletion that takes sketches
  // and file objects together is one entry, so one Ctrl+Z puts both back.
  type Op =
    | { t: 's' }
    | { t: 'r'; fileId: string; indexes: number[]; doc: CadDocument | null }
    | { t: 'e'; fileId: string; doc: CadDocument | null; prev: ReadonlyMap<number, CadEntity>; next: ReadonlyMap<number, CadEntity> };
  const opsRef = useRef<{ past: Op[][]; future: Op[][]; batch: Op[] | null }>({ past: [], future: [], batch: null });
  const [historyState, setHistoryState] = useState({
    canUndo: false,
    canRedo: false,
  });
  const syncHistory = useCallback(() => {
    const o = opsRef.current;
    setHistoryState({
      canUndo: o.past.length > 0,
      canRedo: o.future.length > 0,
    });
  }, []);
  /** Records an operation as a new undo step (or part of the batch being built). */
  const pushOp = useCallback((op: Op) => {
    const o = opsRef.current;
    if (o.batch) o.batch.push(op);
    else {
      o.past.push([op]);
      if (o.past.length > 100) o.past.shift();
    }
    o.future = [];
  }, []);
  /** Operations done inside `fn` form one undo step. */
  const batchOps = useCallback(
    (fn: () => void) => {
      const o = opsRef.current;
      o.batch = [];
      try {
        fn();
      } finally {
        const b = o.batch;
        o.batch = null;
        if (b.length) {
          o.past.push(b);
          if (o.past.length > 100) o.past.shift();
        }
      }
      syncHistory();
    },
    [syncHistory],
  );
  /** Another map was loaded: its changes start a fresh history. */
  const resetHistory = useCallback(() => {
    historyRef.current = { past: [], future: [], at: 0 };
    opsRef.current = { past: [], future: [], batch: null };
    syncHistory();
  }, [syncHistory]);
  // ---- selecting / deleting objects on the map ("Chọn") ----
  const [selMode, setSelMode] = useState<SelectMode>('off');
  const [selection, setSelection] = useState<MapSelection>(EMPTY_SELECTION);
  /** What a box sweep selects: whole objects, or the vertices of the objects already selected. */
  const [sweepTarget, setSweepTarget] = useState<'object' | 'vertex'>('object');
  /** Selected vertices (grip keys); they belong to one selection and are dropped when the selection changes. */
  const [gripState, setGripState] = useState<{ for: MapSelection; keys: ReadonlySet<string> }>({ for: EMPTY_SELECTION, keys: new Set() });
  const selectionRef = useRef(selection);
  useEffect(() => {
    selectionRef.current = selection;
  }, [selection]);
  const [nextColor, setNextColor] = useState(SKETCH_DEFAULT_COLOR);
  useEffect(() => {
    if (!fromShare) {
      const own = loadSketches();
      sketchesRef.current = own;
      // Reading browser storage is only possible after mount (see above): the one place state is set from an effect.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSketches(own);
      setMapMeta(loadMeta());
    }
    setRestored(true);
    // Once, on mount: a shared link starts empty and is filled by the decoder below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (sharedView || !restored) return; // viewing someone's link: never overwrite this device's own map
    try {
      window.localStorage.setItem(SKETCH_STORAGE_KEY, JSON.stringify(sketches));
      window.localStorage.setItem(META_STORAGE_KEY, JSON.stringify(mapMeta));
    } catch {
      /* storage full / disabled: sketches still live for this session */
    }
  }, [sketches, mapMeta, sharedView, restored]);
  // Per file: the document with the moved vertices, styled (`out`, index = position in doc.entities) and the same without the deleted objects
  // (`shown`, what is drawn and exported) — rebuilt only when the document, the styles or the deletions change.
  const [styledCache] = useState(
    () =>
      new Map<
        string,
        { doc: CadDocument; styles: LayerStyles; edited: ReadonlyMap<number, CadEntity>; out: CadDocument; removed?: ReadonlySet<number>; shown?: CadDocument }
      >(),
  );

  const commitFiles = useCallback((next: OpenFile[]) => {
    filesRef.current = next;
    setFiles(next);
  }, []);
  const patch = useCallback(
    (id: string, p: Partial<OpenFile>) => {
      if (!filesRef.current.some((f) => f.id === id)) return;
      commitFiles(filesRef.current.map((f) => (f.id === id ? { ...f, ...p } : f)));
    },
    [commitFiles],
  );
  const setActive = useCallback((id: string | null) => {
    activeIdRef.current = id;
    setActiveIdState(id);
  }, []);
  const requestFit = useCallback((bounds: [Vec2, Vec2] | null) => {
    if (bounds) setFit((f) => ({ bounds, seq: (f?.seq ?? 0) + 1 }));
  }, []);

  /** Page change wrapped in a View Transition (cross-fade + hero morph) where the browser supports it. */
  const go = useCallback((next: Stage) => {
    // The map tool's start is always plain MAP_PATH: leaving a shared map (/s/<id>, ?t=…#m=…) must not keep its
    // link in the address bar. (A shared map still on screen stays non-persisted: `sharedView` is unchanged.)
    if (next === 'landing' && (window.location.pathname !== MAP_PATH || window.location.search || window.location.hash)) {
      try {
        window.history.replaceState(null, '', MAP_PATH);
      } catch {
        /* ignore */
      }
    }
    type VT = {
      ready: Promise<unknown>;
      finished: Promise<unknown>;
      updateCallbackDone: Promise<unknown>;
    };
    const d = document as Document & {
      startViewTransition?: (cb: () => void) => VT;
    };
    if (!d.startViewTransition || document.visibilityState !== 'visible') {
      setStage(next);
      return;
    }
    const vt = d.startViewTransition(() => flushSync(() => setStage(next)));
    // The browser may skip the animation (e.g. tab not rendering); the page still changes — ignore the rejection.
    const ignore = () => {};
    vt.ready.catch(ignore);
    vt.finished.catch(ignore);
    vt.updateCallbackDone.catch(ignore);
  }, []);

  const pipeline = useCallback(() => (pipelineRef.current ??= new CadPipeline()), []);
  useEffect(() => () => pipelineRef.current?.dispose(), []);

  useEffect(() => {
    let alive = true;
    loadTextFont().then((family) => alive && setFont({ family, ready: true }));
    return () => {
      alive = false;
    };
  }, []);

  const af = files.find((f) => f.id === activeId) ?? files[0] ?? null;
  const rawDoc = af?.rawDoc ?? null;
  const doc = af?.doc ?? null;
  const provinceId = af?.provinceId ?? '';
  const activeCrs = af?.activeCrs ?? null;
  const form = af?.form ?? DEFAULT_FORM;

  // ---- transform -------------------------------------------------------------------------------

  const runTransform = useCallback(
    async (id: string, crs: CrsOptions) => {
      const seq = (transformSeq.current.get(id) ?? 0) + 1;
      transformSeq.current.set(id, seq);
      patch(id, { status: 'transforming', error: null });
      const t0 = performance.now();
      const out = await pipeline().transform(crs, id);
      if (transformSeq.current.get(id) !== seq) return null;
      return { out, ms: performance.now() - t0 };
    },
    [patch, pipeline],
  );

  const commitTransform = useCallback(
    (
      id: string,
      crs: CrsOptions,
      res: { out: CadDocument; ms: number },
      opts: {
        fit: boolean;
        provinceId: string;
        syncForm?: boolean;
        note?: string;
      },
    ) => {
      const cur = filesRef.current.find((f) => f.id === id);
      if (!cur) return;
      patch(id, {
        doc: res.out,
        removed: new Set(),
        edited: new Map(),
        activeCrs: crs,
        form: opts.syncForm === false ? cur.form : formFromCrs(crs),
        check: checkLocation(res.out, opts.provinceId || undefined),
        timing: { ...cur.timing, transform: res.ms },
        status: 'ready',
        error: null,
        needsConfirm: !!opts.note,
        crsNote: opts.note ?? null,
      });
      setPick(null);
      setSelection(EMPTY_SELECTION); // a new document: the selected indexes mean other objects now
      if (opts.fit) requestFit(documentBounds(res.out));
      if (opts.note) setFocusTab((t) => ({ tab: 'crs', seq: (t?.seq ?? 0) + 1 }));
    },
    [patch, requestFit],
  );

  const applyCrs = useCallback(
    async (
      id: string,
      crs: CrsOptions,
      opts: {
        fit: boolean;
        provinceId: string;
        syncForm?: boolean;
        note?: string;
      },
    ) => {
      try {
        const res = await runTransform(id, crs);
        if (res) commitTransform(id, crs, res, opts);
      } catch (err) {
        patch(id, {
          error: `Lỗi chuyển tọa độ: ${errMsg(err)}`,
          status: 'error',
        });
      }
    },
    [runTransform, commitTransform, patch],
  );

  const autoApply = useCallback(
    async (id: string, raw: CadDocument, prov: string) => {
      const list = suggestCrs(raw, prov || undefined);
      if (list.length > 0) await applyCrs(id, list[0].crs, { fit: true, provinceId: prov });
      else
        patch(id, {
          status: 'ready',
          error: 'Không đoán được hệ tọa độ — hãy thiết lập thủ công.',
        });
    },
    [applyCrs, patch],
  );

  /** A CAD file added on top of others: reuse the active file's CRS when it lands in Vietnam / the same province. */
  const addCad = useCallback(
    async (id: string, raw: CadDocument, prov: string, base: OpenFile | undefined) => {
      const baseCrs = base && !base.rawDoc?.crs ? base.activeCrs : null;
      try {
        if (baseCrs && base) {
          const res = await runTransform(id, baseCrs);
          if (!res) return;
          if (checkLocation(res.out, prov || undefined).ok) {
            commitTransform(id, baseCrs, res, {
              fit: true,
              provinceId: prov,
              note: `Dùng hệ tọa độ của "${base.fileName}" (vị trí hợp lý).`,
            });
            return;
          }
        }
        const list = suggestCrs(raw, prov || undefined);
        if (list.length > 0) {
          await applyCrs(id, list[0].crs, {
            fit: true,
            provinceId: prov,
            note: `${baseCrs && base ? `Hệ tọa độ của "${base.fileName}" không khớp vị trí file này. ` : ''}Tự đoán: ${list[0].label}.`,
          });
        } else
          patch(id, {
            status: 'ready',
            error: 'Không đoán được hệ tọa độ — hãy thiết lập thủ công.',
          });
      } catch (err) {
        patch(id, {
          error: `Lỗi chuyển tọa độ: ${errMsg(err)}`,
          status: 'error',
        });
      }
    },
    [runTransform, commitTransform, applyCrs, patch],
  );

  // ---- open / add / remove ----------------------------------------------------------------------

  const dropFileResources = useCallback(
    (id: string) => {
      void pipeline()
        .release(id)
        .catch(() => {});
      layerCache.drop(id);
      styledCache.delete(id);
      transformSeq.current.delete(id);
    },
    [pipeline, layerCache, styledCache],
  );

  /** `replace`: the first file (landing / CRS step) discards everything open; otherwise the file is stacked on top. */
  const handleFile = useCallback(
    async (file: File, opts: { replace?: boolean; provOverride?: string } = {}) => {
      if (file.name.toLowerCase().endsWith(SESSION_EXT)) {
        void openSessionRef.current(file);
        return;
      }
      if (!ACCEPTED_EXT.test(file.name)) {
        setGlobalError(ACCEPTED_HINT);
        return;
      }
      setGlobalError(null);
      const replace = !!opts.replace;
      const prev = filesRef.current;
      const base = replace ? undefined : (prev.find((f) => f.id === activeIdRef.current) ?? prev[0]);
      const id = `f${++idSeq.current}`;
      if (replace) prev.forEach((f) => dropFileResources(f.id));
      const entry = {
        ...createOpenFile(id, file.name, nextTagColor(replace ? [] : prev.map((f) => f.tag))),
        source: file,
      };
      commitFiles(replace ? [entry] : [entry, ...prev]);
      setActive(id);
      setPick(null);
      // A freshly opened drawing starts on its layers (not on a tab left over from an earlier map).
      if (replace) setFocusTab((t) => ({ tab: 'layers', seq: (t?.seq ?? 0) + 1 }));
      // A drawing opened from the home page with no sketches around starts new work: drop the old map name
      // (it would otherwise name this drawing's exports and session).
      if (replace && sketchesRef.current.length === 0) setMapMeta({ title: DEFAULT_MAP_TITLE, description: '' });
      const t0 = performance.now();
      try {
        const raw = await pipeline().parse(file, (stage, percent) => patch(id, { progress: { stage, percent } }), id);
        if (!filesRef.current.some((f) => f.id === id)) {
          dropFileResources(id); // removed while parsing
          return;
        }
        let prov = opts.provOverride ?? (replace ? (prev.find((f) => f.id === activeIdRef.current)?.provinceId ?? '') : (base?.provinceId ?? ''));
        let guess = null;
        if (!prov) {
          // No province chosen: every KTT lands in *some* province, so read it from the drawing's text.
          guess = guessProvinceFromText(raw);
          if (guess) prov = guess.id;
        }
        patch(id, {
          rawDoc: raw,
          visible: new Set(raw.layers.filter((l) => l.visible).map((l) => l.name)),
          timing: { parse: performance.now() - t0 },
          provinceId: prov,
          provinceGuess: guess,
          progress: null,
          status: 'transforming',
          ...(raw.crs ? { form: targetFormFor(prov) } : {}),
        });
        if (raw.crs) {
          // KML/KMZ: already WGS84 → show as is; the form becomes the DXF target CRS.
          const p = applyCrs(id, { proj4: raw.crs, swapXY: false, unitScale: 1 }, { fit: true, provinceId: prov, syncForm: false });
          if (replace) go('map');
          await p;
        } else if (replace) {
          const p = autoApply(id, raw, prov);
          go('crs');
          await p;
        } else await addCad(id, raw, prov, base);
      } catch (err) {
        patch(id, {
          error: `Không đọc được bản vẽ: ${errMsg(err)}`,
          status: 'error',
          progress: null,
        });
      }
    },
    [pipeline, patch, commitFiles, setActive, dropFileResources, applyCrs, autoApply, addCad, go],
  );

  const addFiles = useCallback(
    async (list: File[]) => {
      for (const f of list) await handleFile(f);
    },
    [handleFile],
  );

  const removeFile = useCallback(
    (id: string) => {
      const rest = filesRef.current.filter((f) => f.id !== id);
      commitFiles(rest);
      dropFileResources(id);
      if (activeIdRef.current === id) setActive(rest[0]?.id ?? null);
      setPick((p) => (p?.fileId === id ? null : p));
      setSelection((sel) => (sel.files.has(id) ? changeSelection(sel, { files: new Map([[id, [...(sel.files.get(id) ?? [])]]]) }, false) : sel));
      if (rest.length === 0 && sketchesRef.current.length === 0) go('landing');
    },
    [commitFiles, dropFileResources, setActive, go],
  );

  // Dev/verification convenience: /?sample=/samples/x.dwg[&province=can-tho][&add=/samples/y.kmz,...] loads same-origin files.
  const sampleLoaded = useRef(false);
  useEffect(() => {
    if (sampleLoaded.current) return;
    sampleLoaded.current = true;
    const params = new URLSearchParams(window.location.search);
    const sample = params.get('sample');
    if (!sample || !sample.startsWith('/') || sample.startsWith('//')) return;
    const prov = params.get('province') ?? undefined;
    const adds = (params.get('add') ?? '').split(',').filter((u) => u.startsWith('/') && !u.startsWith('//'));
    const load = async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new File([await res.arrayBuffer()], decodeURIComponent(url.split('/').pop() || 'sample.dwg'));
    };
    (async () => {
      try {
        await handleFile(await load(sample), {
          replace: true,
          provOverride: prov,
        });
        for (const u of adds) {
          if (filesRef.current[0]?.status === 'error') break;
          go('map');
          await handleFile(await load(u));
        }
      } catch (err) {
        setGlobalError(`Không tải được file mẫu: ${errMsg(err)}`);
      }
    })();
  }, [handleFile, go]);

  // Files dropped on the home page (it takes one drop for every tool) arrive here through the hand-off slot.
  const handoffTaken = useRef(false);
  useEffect(() => {
    // Deferred a tick: in development React mounts, unmounts and mounts again, and the first mount's worker is gone.
    const t = setTimeout(() => {
      if (handoffTaken.current) return;
      const files = peekMapHandoff();
      if (!files?.length) return;
      handoffTaken.current = true;
      clearMapHandoff();
      void openFilesRef.current(files);
    });
    return () => clearTimeout(t);
  }, [handleFile, go]);

  /** Files opened from the first screen: the first one replaces what is there, the others are laid over it. */
  const openFiles = async (list: File[]) => {
    if (!list.length) return setGlobalError(NO_FILE_IN_FOLDER);
    const [first, ...rest] = list;
    await handleFile(first, { replace: true });
    for (const f of rest) {
      if (filesRef.current[0]?.status === 'error') break;
      go('map');
      await handleFile(f);
    }
  };
  useEffect(() => {
    openFilesRef.current = openFiles;
  });

  // Shared map links: #m=… holds the whole map (decoded locally, nothing fetched); a short link /s/<id> hands
  // the stored payload in as a prop.
  const sharedPayloadRef = useRef(sharedPayload);
  const sharedDownRef = useRef(sharedDown);
  useEffect(() => {
    const openShared = async () => {
      const fromProp = sharedPayloadRef.current;
      sharedPayloadRef.current = undefined; // only on first load; later hash changes come from the URL
      if (fromProp === null && sharedDownRef.current) {
        // The address stays: loading the page again is the way to try once more.
        setGlobalError('Máy chủ giữ link chia sẻ đang bận nên chưa mở được bản đồ. Hãy tải lại trang sau ít phút — link vẫn còn dùng được.');
        return;
      }
      if (fromProp === null) {
        // (State already started from this device's own map: `fromShare` is false for a missing link.)
        setGlobalError(
          'Không tìm thấy bản đồ của link chia sẻ này — link có thể sai, hoặc đã hết hạn vì 7 ngày liền không ai mở. Hãy nhờ người gửi chia sẻ lại.',
        );
        window.history.replaceState(null, '', MAP_PATH);
        return;
      }
      const payload = sharePayloadOf(window.location.hash) ?? fromProp ?? null;
      if (payload === null) return;
      const m = await decodeSharedMap(payload);
      if (!m) {
        setGlobalError('Link chia sẻ bị hỏng hoặc không đầy đủ (có thể đã bị cắt khi gửi). Hãy nhờ người gửi chép lại link.');
        // Opened straight from a broken link: fall back to this device's own map. While another shared map is
        // on screen, keep the shared (non-persisting) mode so it never overwrites the local one.
        if (sketchesRef.current.length === 0) {
          const own = loadSketches();
          sketchesRef.current = own;
          setSketches(own);
          setMapMeta(loadMeta());
          setSharedView(false);
        }
        return;
      }
      setSharedView(true);
      setSharedKind('link');
      resetHistory();
      sketchesRef.current = m.features;
      setSketches(m.features);
      setMapMeta({ title: m.title, description: m.description ?? '' });
      if (m.basemap) setBasemapId(m.basemap);
      setSketchShown(true);
      setSketchSel(null);
      go('map');
      requestFit(sketchToDocument(m.features).bbox);
      setFocusTab((t) => ({ tab: 'draw', seq: (t?.seq ?? 0) + 1 }));
    };
    void openShared();
    window.addEventListener('hashchange', openShared);
    return () => window.removeEventListener('hashchange', openShared);
  }, [go, requestFit, resetHistory]);

  // Tab title on the map page: the selected drawing's name while a drawing is open; the map name only for
  // sketch-only maps (new map, shared map). A map name left over from earlier work must not label a new drawing.
  const activeFileName = files.find((f) => f.id === activeId)?.fileName ?? files[0]?.fileName;
  useEffect(() => {
    document.title =
      stage !== 'map' ? 'LEDAT-GIS' : activeFileName ? `${activeFileName} · LEDAT-GIS` : `${mapMeta.title} · LEDAT-GIS`;
  }, [stage, activeFileName, mapMeta.title]);

  /** "Tạo bản đồ mới": a fresh, unnamed map. The map saved on this device is replaced (after confirming). */
  const openBlankMap = () => {
    // While a shared link is shown, the device's own map is still in storage, untouched — that is what is at stake.
    const own = sharedView ? loadSketches() : sketches;
    if (own.length > 0) {
      const title = sharedView ? loadMeta().title : mapMeta.title;
      setChoice({
        title: 'Tạo bản đồ mới?',
        description: (
          <>
            Máy này đang lưu bản đồ <b className="font-semibold text-zinc-800">“{title}”</b> với {own.length} nét vẽ. Mỗi máy lưu một bản đồ — tạo mới
            sẽ thay thế bản đồ này.
          </>
        ),
        choices: [
          {
            key: 'continue',
            tone: 'primary',
            icon: <IconPen width={16} height={16} />,
            title: 'Tiếp tục vẽ',
            subtitle: `Mở lại “${title}” để vẽ tiếp`,
            onSelect: continueOwnMap,
          },
          {
            key: 'overwrite',
            tone: 'danger',
            icon: <IconPlus width={16} height={16} />,
            title: 'Ghi đè — tạo bản đồ mới',
            subtitle: `Xóa ${own.length} nét vẽ hiện có và bắt đầu từ bản đồ trống`,
            onSelect: startBlankMap,
          },
        ],
        hint: 'Muốn giữ bản cũ? Lưu phiên làm việc (.ldg) hoặc xuất KMZ trước khi ghi đè.',
      });
      return;
    }
    startBlankMap();
  };

  const startBlankMap = () => {
    if (sharedView) leaveSharedMap();
    resetHistory();
    sketchesRef.current = [];
    setSketches([]);
    setMapMeta({ title: DEFAULT_MAP_TITLE, description: '' });
    setSketchSel(null);
    setSketchShown(true);
    go('map');
    setFocusTab((t) => ({ tab: 'draw', seq: (t?.seq ?? 0) + 1 }));
  };

  /** "Tiếp tục vẽ": back to the map saved on this device (leaving a shared link that may be on screen). */
  const continueOwnMap = () => {
    if (sharedView) {
      const own = loadSketches();
      leaveSharedMap();
      resetHistory();
      sketchesRef.current = own;
      setSketches(own);
      setMapMeta(loadMeta());
      setSketchSel(null);
    }
    setSketchShown(true);
    go('map');
    requestFit(sketchToDocument(sketchesRef.current).bbox);
    setFocusTab((t) => ({ tab: 'draw', seq: (t?.seq ?? 0) + 1 }));
  };

  /** Back to persisting (the shared map is replaced or left); the link is dropped from the address bar. */
  const leaveSharedMap = () => {
    setSharedView(false);
    try {
      window.history.replaceState(null, '', MAP_PATH); // drops /s/<id>, ?t= and #m= of the link
    } catch {
      /* ignore */
    }
  };
  /** "Lưu vào máy này": the shared map / session on screen becomes this device's own map, persisted from now on. */
  const keepSharedMap = () => {
    if (sharedView) toast.success('Bản đồ đã được lưu vào máy này.');
    leaveSharedMap();
  };

  // The home page link "Vẽ bản đồ mới" opens /ban-do#moi: straight to a new map (asking first if one is saved).
  const openBlankMapRef = useRef(openBlankMap);
  useEffect(() => {
    openBlankMapRef.current = openBlankMap;
  });
  useEffect(() => {
    const check = () => {
      if (window.location.hash !== NEW_MAP_HASH) return;
      window.history.replaceState(null, '', MAP_PATH);
      openBlankMapRef.current();
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, []);

  // ---- active-file actions ------------------------------------------------------------------------

  /** Province picked from the list: VN-2000 with that (former) province's KTT, 3° zone, keeping units / axis swap. */
  const onPickUnit = (id: string, lon0: number) => {
    if (!af) return;
    patch(af.id, { provinceId: id, provinceGuess: null });
    if (rawDoc?.crs) {
      // KML/KMZ: this only sets the DXF target CRS.
      patch(af.id, { form: { ...targetFormFor(id), lon0 } });
      if (doc) patch(af.id, { check: checkLocation(doc, id || undefined) });
    } else if (rawDoc) {
      const crs: CrsOptions = {
        proj4: buildVn2000(lon0, 3),
        swapXY: activeCrs?.swapXY ?? false,
        unitScale: activeCrs?.unitScale ?? 1,
      };
      void applyCrs(af.id, crs, { fit: true, provinceId: id });
    }
  };

  const onApplyForm = () => {
    if (!af) return;
    const crs = crsFromForm(form);
    if (!crs.proj4) return;
    // Only a fine offset changed → keep the view so the user can compare with the imagery.
    void applyCrs(af.id, crs, {
      fit: !sameBaseCrs(crs, activeCrs),
      provinceId,
    });
  };

  const { counts, kinds } = useMemo(() => {
    const m = new Map<string, number>();
    const k = new Map<string, { line: boolean; fill: boolean }>();
    for (const e of rawDoc?.entities ?? []) {
      m.set(e.layer, (m.get(e.layer) ?? 0) + 1);
      let f = k.get(e.layer);
      if (!f) k.set(e.layer, (f = { line: false, fill: false }));
      if (e.kind === 'polyline' || e.kind === 'table') f.line = true;
      else if (e.kind === 'polygon') f.fill = true;
    }
    return { counts: m, kinds: k };
  }, [rawDoc]);

  /** Patch (or clear, with null) the style of several layers at once. Styles outlive CRS changes and visibility toggles. */
  const onStyle = useCallback(
    (names: string[], patchStyle: LayerStyle | null) => {
      const id = activeIdRef.current ?? filesRef.current[0]?.id;
      const cur = filesRef.current.find((f) => f.id === id);
      if (!cur) return;
      const next = { ...cur.styles };
      for (const n of names) {
        if (patchStyle === null) delete next[n];
        else {
          const merged = { ...cur.styles[n], ...patchStyle };
          if (isEmptyStyle(merged)) delete next[n];
          else next[n] = merged;
        }
      }
      patch(cur.id, { styles: next });
    },
    [patch],
  );
  const setVisible = useCallback(
    (v: Set<string>) => {
      const id = activeIdRef.current ?? filesRef.current[0]?.id;
      if (id) patch(id, { visible: v });
    },
    [patch],
  );

  // ---- sketch actions -----------------------------------------------------------------------------

  // ---- sketch history (Hoàn tác / Làm lại) ----
  // Every sketch change goes through recordSketches; loading another map (shared link, session, new map) resets
  // the history. Rapid repeats of the same change (a slider, typing a label) merge into one step.
  const recordSketches = useCallback(
    (next: SketchFeature[], key?: string) => {
      const h = historyRef.current;
      const now = Date.now();
      if (!(key && h.key === key && now - h.at < 1200)) {
        h.past.push(sketchesRef.current);
        if (h.past.length > 100) h.past.shift();
        pushOp({ t: 's' });
      }
      h.future = [];
      opsRef.current.future = [];
      h.key = key;
      h.at = now;
      sketchesRef.current = next;
      setSketches(next);
      syncHistory();
    },
    [syncHistory, pushOp],
  );
  /** One step of the sketch history (the sketches part of an undo / redo). */
  const stepSketches = useCallback(
    (dir: 'undo' | 'redo') => {
      const h = historyRef.current;
      const from = dir === 'undo' ? h.past : h.future;
      const to = dir === 'undo' ? h.future : h.past;
      const next = from.pop();
      if (!next) return;
      to.push(sketchesRef.current);
      h.key = undefined;
      sketchesRef.current = next;
      setSketches(next);
      setSketchShown(true);
      setSketchSel((s) => (s && next.some((f) => f.id === s) ? s : null));
    },
    [],
  );
  /** Objects of an opened file deleted (add) or put back; deleted ones also leave the selection. */
  const applyRemoval = useCallback(
    (fileId: string, indexes: readonly number[], add: boolean) => {
      const f = filesRef.current.find((x) => x.id === fileId);
      if (!f) return;
      const next = new Set(f.removed);
      for (const i of indexes) {
        if (add) next.add(i);
        else next.delete(i);
      }
      patch(fileId, { removed: next });
      if (add) setSelection((sel) => changeSelection(sel, { files: new Map([[fileId, indexes]]) }, false));
    },
    [patch],
  );
  const stepHistory = useCallback(
    (dir: 'undo' | 'redo') => {
      const o = opsRef.current;
      const entry = (dir === 'undo' ? o.past : o.future).pop();
      if (!entry) return;
      (dir === 'undo' ? o.future : o.past).push(entry);
      // Undo walks the operations backwards.
      for (const op of dir === 'undo' ? [...entry].reverse() : entry) {
        if (op.t === 's') stepSketches(dir);
        // A file transformed again has a new document: its old deletions / moves cannot be replayed.
        else if (filesRef.current.find((f) => f.id === op.fileId)?.doc !== op.doc) continue;
        else if (op.t === 'r') applyRemoval(op.fileId, op.indexes, dir === 'redo');
        else patch(op.fileId, { edited: dir === 'redo' ? op.next : op.prev });
      }
      syncHistory();
    },
    [stepSketches, applyRemoval, patch, syncHistory],
  );
  const undoSketch = useCallback(() => stepHistory('undo'), [stepHistory]);
  const redoSketch = useCallback(() => stepHistory('redo'), [stepHistory]);
  const historyApi = useMemo(() => ({ ...historyState, undo: undoSketch, redo: redoSketch }), [historyState, undoSketch, redoSketch]);
  // Ctrl/⌘+Z, Ctrl+Y / Ctrl+Shift+Z on the map page (not while typing, not while placing vertices: there
  // Backspace removes the last vertex).
  const drawToolRef = useRef(drawTool);
  useEffect(() => {
    drawToolRef.current = drawTool;
  });
  useEffect(() => {
    if (stage !== 'map') return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (drawToolRef.current) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoSketch();
      } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
        e.preventDefault();
        redoSketch();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stage, undoSketch, redoSketch]);

  const commitSketch = useCallback(
    (kind: SketchKind, points: Vec2[]) => {
      const list = sketchesRef.current;
      const f: SketchFeature = {
        id: `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        kind,
        name: nextSketchName(
          kind,
          list.map((x) => x.name),
        ),
        points,
        // Thicker than drawing lines by default so sketches stand out on imagery.
        style: {
          color: nextColor,
          ...(kind === 'line' ? { width: 3 } : kind === 'polygon' ? { width: 2, fillOpacity: SKETCH_DEFAULT_FILL } : {}),
        },
      };
      recordSketches([...list, f]);
      setSketchSel(f.id);
      setSketchShown(true);
      setFocusTab((t) => ({ tab: 'draw', seq: (t?.seq ?? 0) + 1 }));
    },
    [nextColor, recordSketches],
  );
  const updateSketch = useCallback(
    (id: string, p: Partial<SketchFeature>) => {
      const list = sketchesRef.current;
      recordSketches(
        list.map((f) => {
          if (f.id !== id) return f;
          const next = { ...f, ...p };
          if (p.name !== undefined)
            next.name = uniqueName(
              p.name,
              list.map((x) => x.name),
              f.name,
            );
          return next;
        }),
        // Same field of the same sketch changed again shortly after (slider, typing): one undo step.
        `${id}:${Object.keys(p).sort().join(',')}`,
      );
    },
    [recordSketches],
  );
  const removeSketch = useCallback(
    (id: string) => {
      recordSketches(sketchesRef.current.filter((f) => f.id !== id));
      setSketchSel((s) => (s === id ? null : s));
    },
    [recordSketches],
  );
  const zoomToSketch = useCallback(
    (id: string) => {
      const f = sketches.find((x) => x.id === id);
      if (!f) return;
      const xs = f.points.map((q) => q[0]);
      const ys = f.points.map((q) => q[1]);
      // Pad single points / tiny features so the map does not zoom in to the max.
      const pad = 0.0008;
      requestFit([
        [Math.min(...xs) - pad, Math.min(...ys) - pad],
        [Math.max(...xs) + pad, Math.max(...ys) + pad],
      ]);
    },
    [sketches, requestFit],
  );
  const sketchDoc = useMemo(() => sketchToDocument(sketches), [sketches]);
  const sketchVisible = useMemo(() => new Set(sketchDoc.layers.map((l) => l.name)), [sketchDoc]);

  // ---- selecting objects on the map (sketches and the objects of opened files) ----
  // Drawing a shape owns the map's clicks, so the selection mode is off while a draw tool is active.
  const selModeNow: SelectMode = drawTool ? 'off' : selMode;
  const selModeRef = useRef(selModeNow);
  useEffect(() => {
    selModeRef.current = selModeNow;
  }, [selModeNow]);
  const selCounts = selectionCount(selection);
  const sweepTargetRef = useRef(sweepTarget);
  const selGripKeysRef = useRef<ReadonlySet<string>>(NO_KEYS);
  const gripShapesRef = useRef<GripShape[]>([]);
  useEffect(() => {
    sweepTargetRef.current = sweepTarget;
  }, [sweepTarget]);
  const gripKeysRef = useRef<ReadonlySet<string>>(NO_KEYS);

  /** Map clicks: while selecting they pick objects; else a sketch is selected in the "Vẽ" tab, anything else opens the popup. */
  const onMapPick = useCallback((p: MapPick | null) => {
    if (selModeRef.current !== 'off') {
      if (!p) return;
      // A click on the amber highlight of an object already selected says which object it is.
      const h = parseHandle(p.ref.entity.handle);
      let items: { sketches?: string[]; files?: Map<string, number[]> } | null = null;
      if (h && 'sketch' in h) items = { sketches: [h.sketch] };
      else if (h) items = { files: new Map([[h.fileId, [h.index]]]) };
      else if (p.fileId === SKETCH_ID) items = p.ref.entity.handle ? { sketches: [p.ref.entity.handle] } : null;
      else if (p.fileId) {
        const i = styledCache.get(p.fileId)?.out.entities.indexOf(p.ref.entity) ?? -1;
        if (i >= 0) items = { files: new Map([[p.fileId, [i]]]) };
      }
      if (items) setSelection((sel) => changeSelection(sel, items));
      return;
    }
    if (p?.fileId === SKETCH_ID) setSketchSel(p.ref.entity.handle ?? null);
    setPick(p);
  }, [styledCache]);

  /** The selection box: objects of the shown files (visible layers, not deleted) and sketches caught by it are added. */
  const onSweep = useCallback(
    (ring: Vec2[], crossing: boolean) => {
      if (sweepTargetRef.current === 'vertex') {
        // Vertices of the selected objects inside the box.
        const found = new Set(selGripKeysRef.current);
        for (const s of gripShapesRef.current)
          for (const g of gripsOfShape(s)) if (pointInRing(g.p, ring)) found.add(g.key);
        setGripState({ for: selectionRef.current, keys: found });
        return;
      }
      const files = new Map<string, number[]>();
      for (const f of filesRef.current) {
        const styled = styledCache.get(f.id)?.out;
        if (!f.shown || !f.doc || !styled) continue;
        const hit = sweepIndexes(styled.entities, ring, crossing, (e, i) => f.visible.has(e.layer) && !f.removed.has(i));
        if (hit.length) files.set(f.id, hit);
      }
      const sketchIds = new Set<string>();
      if (sketchShown) {
        const doc = sketchToDocument(sketchesRef.current);
        for (const i of sweepIndexes(doc.entities, ring, crossing)) {
          const id = doc.entities[i].handle;
          if (id) sketchIds.add(id);
        }
      }
      setSelection((sel) => changeSelection(sel, { sketches: [...sketchIds], files }, true));
    },
    [styledCache, sketchShown],
  );

  /** Deletes the selection: sketches and file objects together are one undo step. */
  const deleteSelection = useCallback(() => {
    const sel = selectionRef.current;
    const n = selectionCount(sel);
    if (!n.total) return;
    batchOps(() => {
      if (sel.sketches.size) recordSketches(sketchesRef.current.filter((f) => !sel.sketches.has(f.id)));
      for (const [fileId, set] of sel.files) {
        const indexes = [...set];
        pushOp({ t: 'r', fileId, indexes, doc: filesRef.current.find((f) => f.id === fileId)?.doc ?? null });
        applyRemoval(fileId, indexes, true);
      }
    });
    setSelection(EMPTY_SELECTION);
    setSketchSel((cur) => (cur && sel.sketches.has(cur) ? null : cur));
    toast.info(`Đã xóa ${n.total.toLocaleString('vi-VN')} đối tượng — Ctrl+Z để hoàn tác.`);
  }, [batchOps, recordSketches, pushOp, applyRemoval]);


  // ---- vertices ("grips") of the selected objects ----
  const MAX_GRIPS = 4000;
  const gripData = useMemo(() => {
    const shapes: GripShape[] = [];
    let count = 0;
    let capped = false;
    for (const f of sketches) {
      if (!selection.sketches.has(f.id)) continue;
      const sh = shapeOfSketch(f);
      count += sh.paths.reduce((t, pth) => t + pth.length, 0);
      shapes.push(sh);
    }
    for (const [fileId, set] of selection.files) {
      // The geometry itself (moved vertices included), read from the state — not from the render cache, which is
      // rebuilt later in the same render.
      const file = files.find((f) => f.id === fileId);
      if (!file?.doc) continue;
      for (const i of set) {
        const e = file.edited.get(i) ?? file.doc.entities[i];
        const sh = e ? shapeOfEntity(objectOwner(fileId, i), e) : null;
        if (!sh) continue;
        count += sh.paths.reduce((t, pth) => t + pth.length, 0);
        shapes.push(sh);
      }
    }
    if (count > MAX_GRIPS) capped = true;
    return { shapes: capped ? [] : shapes, capped };
  }, [selection, sketches, files]);
  const gripKeys = gripState.for === selection ? gripState.keys : NO_KEYS;
  useEffect(() => {
    gripKeysRef.current = gripKeys;
    selGripKeysRef.current = gripKeys;
    gripShapesRef.current = gripData.shapes;
  }, [gripKeys, gripData]);

  /** Moves the vertices `keys` by `delta` (degrees): sketches and file objects together are one undo step. */
  const moveGrips = useCallback(
    (delta: Vec2, keys: ReadonlySet<string>) => {
      const byOwner = groupGrips(keys);
      batchOps(() => {
        const nextSketches = sketchesRef.current.map((f) => {
          const set = byOwner.get(sketchOwner(f.id));
          return set ? { ...f, points: movedPaths(shapeOfSketch(f), set, delta)[0] } : f;
        });
        if (nextSketches.some((f, i) => f !== sketchesRef.current[i])) recordSketches(nextSketches);
        const perFile = new Map<string, Map<number, CadEntity>>();
        for (const [owner, set] of byOwner) {
          const o = parseOwner(owner);
          if (!o || 'sketch' in o) continue;
          const file = filesRef.current.find((f) => f.id === o.fileId);
          const e = file?.edited.get(o.index) ?? file?.doc?.entities[o.index];
          const shape = e ? shapeOfEntity(owner, e) : null;
          if (!file || !e || !shape) continue;
          const m = perFile.get(o.fileId) ?? new Map<number, CadEntity>();
          m.set(o.index, entityWithPaths(e, movedPaths(shape, set, delta)));
          perFile.set(o.fileId, m);
        }
        for (const [fileId, changes] of perFile) {
          const file = filesRef.current.find((f) => f.id === fileId)!;
          const next = new Map(file.edited);
          for (const [i, e] of changes) next.set(i, e);
          pushOp({ t: 'e', fileId, doc: file.doc, prev: file.edited, next });
          patch(fileId, { edited: next });
        }
      });
    },
    [batchOps, recordSketches, pushOp, patch],
  );

  /** An edge handle was dragged: the vertex goes in there (a sketch or an object of a file), and is selected. */
  const insertGrip = useCallback(
    (owner: string, r: number, at: number, p: Vec2) => {
      const o = parseOwner(owner);
      if (!o) return;
      batchOps(() => {
        if ('sketch' in o) {
          const f = sketchesRef.current.find((x) => x.id === o.sketch);
          if (!f) return;
          const points = pathsWithInsert(shapeOfSketch(f), r, at, p)[0];
          recordSketches(sketchesRef.current.map((x) => (x === f ? { ...f, points } : x)));
          return;
        }
        const file = filesRef.current.find((x) => x.id === o.fileId);
        const e = file?.edited.get(o.index) ?? file?.doc?.entities[o.index];
        const shape = e ? shapeOfEntity(owner, e) : null;
        if (!file || !e || !shape) return;
        const next = new Map(file.edited);
        next.set(o.index, entityWithPaths(e, pathsWithInsert(shape, r, at, p)));
        pushOp({ t: 'e', fileId: o.fileId, doc: file.doc, prev: file.edited, next });
        patch(o.fileId, { edited: next });
      });
      setGripState({ for: selectionRef.current, keys: new Set([gripKey(owner, r, at)]) });
    },
    [batchOps, recordSketches, pushOp, patch],
  );

  /** Deletes the selected vertices (an outline keeps at least 3, a line 2). */
  const deleteGrips = useCallback(() => {
    const keys = gripKeys;
    if (!keys.size) return;
    const byOwner = groupGrips(keys);
    let removedCount = 0;
    let skipped = 0;
    batchOps(() => {
      const nextSketches = sketchesRef.current.map((f) => {
        const set = byOwner.get(sketchOwner(f.id));
        if (!set) return f;
        const paths = pathsWithout(shapeOfSketch(f), set);
        if (!paths) {
          skipped++;
          return f;
        }
        removedCount += set.size;
        return { ...f, points: paths[0] };
      });
      if (nextSketches.some((f, i) => f !== sketchesRef.current[i])) recordSketches(nextSketches);
      const perFile = new Map<string, Map<number, CadEntity>>();
      for (const [owner, set] of byOwner) {
        const o = parseOwner(owner);
        if (!o || 'sketch' in o) continue;
        const file = filesRef.current.find((f) => f.id === o.fileId);
        const e = file?.edited.get(o.index) ?? file?.doc?.entities[o.index];
        const shape = e ? shapeOfEntity(owner, e) : null;
        const paths = shape ? pathsWithout(shape, set) : null;
        if (!file || !e || !paths) {
          skipped++;
          continue;
        }
        removedCount += set.size;
        const m = perFile.get(o.fileId) ?? new Map<number, CadEntity>();
        m.set(o.index, entityWithPaths(e, paths));
        perFile.set(o.fileId, m);
      }
      for (const [fileId, changes] of perFile) {
        const file = filesRef.current.find((f) => f.id === fileId)!;
        const next = new Map(file.edited);
        for (const [i, e] of changes) next.set(i, e);
        pushOp({ t: 'e', fileId, doc: file.doc, prev: file.edited, next });
        patch(fileId, { edited: next });
      }
    });
    setGripState({ for: selection, keys: new Set() });
    if (removedCount) toast.info(`Đã xóa ${removedCount} đỉnh — Ctrl+Z để hoàn tác.`);
    else toast.error('Không xóa được: đường cần ít nhất 2 đỉnh, vùng ít nhất 3, điểm và chữ không có đỉnh để xóa.');
    if (removedCount && skipped) toast.info(`${skipped} đối tượng giữ nguyên vì sẽ thiếu đỉnh.`);
  }, [gripKeys, selection, batchOps, recordSketches, pushOp, patch]);
  const gripsConfig = useMemo(
    () =>
      gripData.shapes.length
        ? {
            shapes: gripData.shapes,
            selected: gripKeys,
            onSelect: (keys: Set<string>) => setGripState({ for: selectionRef.current, keys }),
            onMove: moveGrips,
            onInsert: insertGrip,
          }
        : null,
    [gripData, gripKeys, moveGrips, insertGrip],
  );

  // Delete / Esc while selecting (not while typing in a field).
  useEffect(() => {
    if (stage !== 'map' || selModeNow === 'off') return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        // Vertices selected: delete those; otherwise the objects.
        if (gripKeysRef.current.size) deleteGrips();
        else deleteSelection();
      } else if (e.key === 'Escape') {
        if (gripKeysRef.current.size) setGripState({ for: selectionRef.current, keys: new Set() });
        else if (selectionRef.current.sketches.size || selectionRef.current.files.size) setSelection(EMPTY_SELECTION);
        else setSelMode('off');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stage, selModeNow, deleteSelection, deleteGrips]);

  // ---- rendering ----------------------------------------------------------------------------------

  // Dragging a slider fires many updates: restyling runs at lower priority so the UI stays responsive.
  // Opacity / order / visibility come from the live list, documents + styles from the deferred one.
  const deferredFiles = useDeferredValue(files);
  const highlightFileId = pick?.fileId ?? null;
  const highlightHandle = pick?.ref.entity.handle;
  const renderList: FileRender[] = useMemo(() => {
    const byId = new Map(deferredFiles.map((f) => [f.id, f]));
    return files.map((f) => {
      const d = byId.get(f.id) ?? f;
      let styled: CadDocument | null = null;
      if (d.doc) {
        let hit = styledCache.get(f.id);
        if (!hit || hit.doc !== d.doc || hit.styles !== d.styles || hit.edited !== d.edited) {
          hit = { doc: d.doc, styles: d.styles, edited: d.edited, out: applyLayerStyles(applyEdits(d.doc, d.edited), d.styles) };
          styledCache.set(f.id, hit);
        }
        if (!hit.shown || hit.removed !== d.removed) {
          hit.removed = d.removed;
          hit.shown = applyRemoved(hit.out, d.removed);
        }
        styled = hit.shown;
      }
      return {
        id: f.id,
        doc: styled,
        visibleLayers: d.visible,
        opacity: f.opacity,
        shown: f.shown,
        highlightHandle: highlightFileId === f.id ? highlightHandle : undefined,
      };
    });
  }, [files, deferredFiles, highlightFileId, highlightHandle, styledCache]);

  const sketchRender: FileRender = useMemo(
    () => ({
      id: SKETCH_ID,
      doc: sketchDoc.layers.length ? sketchDoc : null,
      visibleLayers: sketchVisible,
      opacity: sketchOpacity,
      shown: sketchShown,
      highlightHandle: sketchSel ?? undefined,
    }),
    [sketchDoc, sketchVisible, sketchOpacity, sketchShown, sketchSel],
  );
  const baseLayers = useMemo(
    () =>
      orderFileLayers([sketchRender, ...renderList], (f) =>
        layerCache.get(f, { fontFamily: font.family, showText: font.ready, paper: basemapPaper(basemapId) }),
      ),
    [sketchRender, renderList, font, layerCache, basemapId],
  );
  // The selected objects, copied in amber on top of everything.
  const selectionLayers = useMemo(() => {
    if (!selection.sketches.size && !selection.files.size) return [];
    const docs = new Map<string, CadDocument>();
    for (const f of files) {
      const out = styledCache.get(f.id)?.out;
      if (out) docs.set(f.id, out);
    }
    const overlay = selectionOverlay(selection, docs, sketchDoc);
    return overlay
      ? buildLayers(overlay, {
          fontFamily: font.family,
          showText: font.ready,
          paper: basemapPaper(basemapId),
          visibleLayers: new Set([SELECTED_LAYER]),
          idPrefix: 'sel:',
        })
      : [];
  }, [selection, files, styledCache, sketchDoc, font, basemapId]);
  const layers = useMemo(() => (selectionLayers.length ? [...baseLayers, ...selectionLayers] : baseLayers), [baseLayers, selectionLayers]);

  /** Everything shown on the map as one document, for the "Gộp tất cả" export. */
  const mergedExport = useMemo(() => {
    const parts: MergePart[] = [];
    const used: string[] = [];
    for (const r of renderList) {
      const f = files.find((x) => x.id === r.id);
      if (!f || !r.doc || !r.shown) continue;
      const name = uniqueName(baseName(f.fileName), used);
      used.push(name);
      parts.push({ name, doc: r.doc, visibleLayers: r.visibleLayers });
    }
    const sketchCount = sketchShown ? sketchDoc.layers.length : 0;
    if (sketchCount) parts.push({ name: uniqueName('Nét vẽ', used), doc: sketchDoc });
    return {
      doc: parts.length ? mergeDocuments(parts) : null,
      files: parts.length - (sketchCount ? 1 : 0),
      sketches: sketchCount,
    };
  }, [renderList, files, sketchDoc, sketchShown]);
  const styledActive = renderList.find((r) => r.id === af?.id)?.doc ?? null;
  const styledRef = useRef(styledActive);
  useEffect(() => {
    styledRef.current = styledActive;
  }, [styledActive]);

  // Debug hook for automated verification (not in production builds).
  const docRef = useRef(doc);
  useEffect(() => {
    docRef.current = doc;
  }, [doc]);
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return;
    (window as unknown as Record<string, unknown>).__dwgApp = {
      getDoc: () => docRef.current,
      getFiles: () => filesRef.current,
      buildExport,
      setVisible: (names: string[]) => setVisible(new Set(names)),
      setStyle: (names: string[], p: LayerStyle | null) => onStyle(names, p),
      getStyledDoc: () => styledRef.current,
    };
  }, [setVisible, onStyle]);

  const popup = useMemo(() => {
    if (!pick) return null;
    const f = files.find((x) => x.id === pick.fileId);
    const sketch = pick.fileId === SKETCH_ID ? sketches.find((x) => x.id === pick.ref.entity.handle) : undefined;
    return {
      lngLat: pick.lngLat,
      content: (
        <EntityPopup
          pick={pick.ref}
          sketch={sketch}
          file={files.length > 1 && f ? { name: f.fileName, tag: f.tag } : undefined}
          onClose={() => setPick(null)}
        />
      ),
    };
  }, [pick, files, sketches]);

  const busyFile = files.find((f) => f.status === 'parsing' || f.status === 'transforming');
  const busy = !!busyFile;
  const afBusy = af ? af.status === 'parsing' || af.status === 'transforming' : false;
  const progress = busyFile?.progress ?? null;
  /** Source already in WGS84 (KML/KMZ): step 2 picks the DXF target CRS instead of the drawing CRS. */
  const isGeoSource = !!rawDoc?.crs;
  const sketchCenter: Vec2 = [(sketchDoc.bbox[0][0] + sketchDoc.bbox[1][0]) / 2, (sketchDoc.bbox[0][1] + sketchDoc.bbox[1][1]) / 2];
  // No drawing open: the DXF of the sketches uses the VN-2000 zone the user picked in the Xuất tab, else the one of
  // the (former) province under them — the same rule as the X/Y readouts, so the file matches the coordinates shown.
  const sketchZone = sketchDoc.layers.length ? sketchDxfZone(sketchCenter[0], sketchCenter[1], dxfZoneKey) : null;
  const dxfCrs = !af
    ? sketchZone
      ? { proj4: sketchZone.proj4, swapXY: false, unitScale: 1 }
      : null
    : isGeoSource
      ? crsFromForm(form).proj4
        ? crsFromForm(form)
        : null
      : activeCrs;
  // CRS of the X/Y readouts (status bar, point tool, search): the drawing's, or the DXF target for KML/KMZ and
  // sketch-only maps. Kept referentially stable (crsFromForm builds a new object every render).
  // No drawing open (new map, shared map): null → each point is read in VN-2000 of its own province instead.
  const readoutKey = af && dxfCrs ? JSON.stringify(dxfCrs) : '';
  const readoutCrs = useMemo(() => (readoutKey ? (JSON.parse(readoutKey) as CrsOptions) : null), [readoutKey]);

  /** File name for the session (.ldg): the selected drawing's name, or the map's name for a sketch-only map. */
  const workName = af ? baseName(af.fileName) : fileSafe(mapMeta.title.trim() || DEFAULT_MAP_TITLE);

  // ---- search ----
  const findOnMap = useCallback(
    (q: string) =>
      findText(
        q,
        files.filter((f) => f.shown && f.doc).map((f) => ({ name: f.fileName, doc: f.doc! })),
        sketchShown ? sketches : [],
      ),
    [files, sketches, sketchShown],
  );
  const goTo = (t: GoTarget) => {
    setPin({ lngLat: t.lngLat, label: t.label });
    if (isPhone) setSidebarOpen(false);
    const d = 0.0015; // ~170 m around a point
    requestFit(
      t.bounds ?? [
        [t.lngLat[0] - d, t.lngLat[1] - d],
        [t.lngLat[0] + d, t.lngLat[1] + d],
      ],
    );
    if (t.sketchId) {
      setSketchShown(true);
      setSketchSel(t.sketchId);
    }
  };

  const warnings = doc?.warnings ?? rawDoc?.warnings ?? [];
  const stats = rawDoc
    ? [
        `${rawDoc.entities.length.toLocaleString('vi-VN')} đối tượng`,
        `${rawDoc.layers.length} layer`,
        ...(af?.timing.parse ? [`đọc ${fmtMs(af.timing.parse)}`] : []),
      ]
    : undefined;

  const zoomToFile = (id: string) => {
    const d = filesRef.current.find((f) => f.id === id)?.doc;
    if (d) requestFit(documentBounds(d));
  };
  const zoomToDrawing = doc ? () => requestFit(documentBounds(doc)) : undefined;

  // Drop a file anywhere: on the map page files are ADDED on top; elsewhere the dropped file replaces the current one.
  const dropHandlers = {
    onDragEnter: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes('Files')) setDragDepth((d) => d + 1);
    },
    onDragLeave: () => setDragDepth((d) => Math.max(0, d - 1)),
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    // Capture phase: runs even when a child drop zone (Landing, CRS step) handles the drop and stops propagation.
    onDropCapture: () => setDragDepth(0),
    onDrop: async (e: React.DragEvent) => {
      e.preventDefault();
      setDragDepth(0);
      // Folders holding a File Geodatabase arrive zipped (filesFromDrop).
      const list = await filesFromDrop(e.dataTransfer);
      if (stage !== 'map') {
        if (!busy) void openFiles(list);
      } else if (list.length) void addFiles(list);
      else toast.error(NO_FILE_IN_FOLDER);
    },
  };

  const dragOverlay = dragDepth > 0 && (
    <div className="pointer-events-none fixed inset-3 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-blue-500 bg-blue-500/10 backdrop-blur-[2px]">
      <div className="ui-floating flex items-center gap-3 px-5 py-4 text-sm font-medium text-zinc-900">
        <IconUpload className="text-blue-600" width={20} height={20} />
        {stage === 'map' ? 'Thả để thêm file chồng lên bản đồ' : 'Thả để mở file'}
      </div>
    </div>
  );

  const crsPanel = (onStepPage: boolean) => (
    <CrsPanel
      provinceId={provinceId}
      hint={
        af?.provinceGuess
          ? `Tự nhận từ chữ trong bản vẽ (${af.provinceGuess.hits} chuỗi nhắc tới ${af.provinceGuess.name}). Đổi nếu chưa đúng.`
          : rawDoc && !provinceId
            ? 'Hãy chọn tỉnh: nhiều kinh tuyến trục đều cho vị trí hợp lệ.'
            : undefined
      }
      onPickUnit={onPickUnit}
      activeCrs={activeCrs}
      form={form}
      onFormChange={(f) => af && patch(af.id, { form: f })}
      onApplyForm={onApplyForm}
      onCheck={() => doc && af && patch(af.id, { check: checkLocation(doc, provinceId || undefined) })}
      onZoom={zoomToDrawing}
      showZoom={!onStepPage}
      target={isGeoSource}
      check={af?.check ?? null}
      busy={afBusy}
      disabled={!rawDoc}
    />
  );

  // ---- session files (.ldg) ---------------------------------------------------------------------
  // The whole working session in one file: open drawings (original bytes) with their CRS / layers / styles,
  // sketches, map name and basemap. Save it to continue later or send it to someone (src/lib/cad/session.ts).

  const saveSession = async () => {
    const ready = filesRef.current.filter((f) => f.source && f.rawDoc);
    if (ready.length === 0 && sketchesRef.current.length === 0) {
      setGlobalError('Chưa có gì để lưu — hãy mở bản vẽ hoặc vẽ thêm trước.');
      return;
    }
    setSessionBusy('saving');
    try {
      const files: SessionFile[] = await Promise.all(
        ready.map(async (f) => ({
          name: f.fileName,
          bytes: new Uint8Array(await f.source!.arrayBuffer()),
          crs: f.rawDoc?.crs ? null : f.activeCrs, // KML/KMZ are WGS84 already
          provinceId: f.provinceId,
          visible: [...f.visible],
          styles: f.styles,
          opacity: f.opacity,
          shown: f.shown,
        })),
      );
      const title = mapMeta.title.trim() || DEFAULT_MAP_TITLE;
      const blob = await writeSession({
        map: {
          title,
          description: mapMeta.description.trim() || undefined,
          basemap: basemapId,
          features: sketchesRef.current,
        },
        sketchLayer: { shown: sketchShown, opacity: sketchOpacity },
        files,
        active: Math.max(
          0,
          ready.findIndex((f) => f.id === activeIdRef.current),
        ),
        savedAt: new Date().toISOString(),
      });
      download(blob, `${workName}${SESSION_EXT}`);
      toast.success(`Đã lưu phiên làm việc “${workName}${SESSION_EXT}”`);
    } catch (err) {
      setGlobalError(`Không lưu được phiên làm việc: ${errMsg(err)}`);
    } finally {
      setSessionBusy(null);
    }
  };

  /** Re-opens one drawing of a session with its saved CRS, layers and styles (its entry is already listed). */
  const restoreFile = async (id: string, sf: SessionFile, file: File) => {
    try {
      const raw = await pipeline().parse(file, (stage, percent) => patch(id, { progress: { stage, percent } }), id);
      if (!filesRef.current.some((f) => f.id === id)) {
        dropFileResources(id);
        return;
      }
      const names = new Set(raw.layers.map((l) => l.name));
      patch(id, {
        rawDoc: raw,
        visible: new Set(sf.visible.filter((n) => names.has(n))),
        provinceId: sf.provinceId,
        progress: null,
        status: 'transforming',
        ...(raw.crs ? { form: targetFormFor(sf.provinceId) } : {}),
      });
      if (raw.crs) await applyCrs(id, { proj4: raw.crs, swapXY: false, unitScale: 1 }, { fit: false, provinceId: sf.provinceId, syncForm: false });
      else if (sf.crs) await applyCrs(id, sf.crs, { fit: false, provinceId: sf.provinceId });
      else await autoApply(id, raw, sf.provinceId);
    } catch (err) {
      patch(id, {
        error: `Không đọc được bản vẽ: ${errMsg(err)}`,
        status: 'error',
        progress: null,
      });
    }
  };

  const restoreSession = async (session: Session, mode: 'replace' | 'add') => {
    if (mode === 'replace') {
      filesRef.current.forEach((f) => dropFileResources(f.id));
      commitFiles([]);
      setActive(null);
      setPick(null);
      // A session is someone's saved work (often another person's): show it, but do not let it replace the map
      // saved on this device — that only happens with "Lưu vào máy này" (as for a shared link).
      setSharedView(true);
      setSharedKind('session');
      resetHistory();
      sketchesRef.current = session.map.features;
      setSketches(session.map.features);
      setMapMeta({
        title: session.map.title,
        description: session.map.description ?? '',
      });
      if (session.map.basemap) setBasemapId(session.map.basemap);
      setSketchShown(session.sketchLayer.shown);
      setSketchOpacity(session.sketchLayer.opacity);
    } else {
      const names = sketchesRef.current.map((f) => f.name);
      const added = session.map.features.map((f) => {
        const name = uniqueName(f.name, names);
        names.push(name);
        return {
          ...f,
          id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
          name,
        };
      });
      recordSketches([...sketchesRef.current, ...added]);
      if (added.length) setSketchShown(true);
    }
    setSketchSel(null);

    // All entries first (the list keeps the saved order: first = on top), then read them one by one.
    const jobs = [...session.files].reverse().map((sf) => {
      const id = `f${++idSeq.current}`;
      const file = new File([sf.bytes as BlobPart], sf.name);
      const entry: OpenFile = {
        ...createOpenFile(id, sf.name, nextTagColor(filesRef.current.map((f) => f.tag))),
        source: file,
        styles: sf.styles,
        opacity: sf.opacity,
        shown: sf.shown,
      };
      commitFiles([entry, ...filesRef.current]);
      return { id, sf, file };
    });
    const ids = jobs.map((j) => j.id).reverse();
    if (ids.length) setActive(ids[session.active] ?? ids[0]);
    go('map');
    setFocusTab((t) => ({
      tab: ids.length ? 'layers' : 'draw',
      seq: (t?.seq ?? 0) + 1,
    }));
    if (!ids.length) requestFit(sketchToDocument(sketchesRef.current).bbox);
    for (const j of jobs) await restoreFile(j.id, j.sf, j.file);
    const failed = jobs.filter((j) => filesRef.current.find((f) => f.id === j.id)?.status === 'error').length;
    if (failed) toast.error(`Mở phiên xong nhưng ${failed} bản vẽ bị lỗi — xem danh sách file.`);
    else toast.success(`Đã mở phiên “${session.map.title}”`);
    if (ids.length) {
      const sk = sketchToDocument(sketchesRef.current);
      requestFit(unionBounds([shownBounds(filesRef.current), sk.layers.length ? sk.bbox : null]));
    }
  };

  const openSession = async (file: File) => {
    setSessionBusy('opening');
    let session: Session;
    try {
      session = await readSession(file);
    } catch (err) {
      setGlobalError(err instanceof SessionError ? err.message : `Không mở được file .ldg: ${errMsg(err)}`);
      return;
    } finally {
      setSessionBusy(null);
    }
    setGlobalError(null);
    if (filesRef.current.length === 0 && sketchesRef.current.length === 0) {
      void restoreSession(session, 'replace');
      return;
    }
    const nFiles = session.files.length;
    const nSketches = session.map.features.length;
    const content = [nFiles ? `${nFiles} bản vẽ` : '', nSketches ? `${nSketches} nét vẽ` : ''].filter(Boolean).join(' và ') || 'không có nội dung';
    setChoice({
      title: `Mở phiên “${session.map.title}”?`,
      description: (
        <>
          Phiên làm việc gồm <b className="font-semibold text-zinc-800">{content}</b>
          {session.savedAt ? `, lưu lúc ${new Date(session.savedAt).toLocaleString('vi-VN')}` : ''}. Bản đồ đang mở có {filesRef.current.length} bản
          vẽ và {sketchesRef.current.length} nét vẽ.
        </>
      ),
      choices: [
        {
          key: 'add',
          tone: 'primary',
          icon: <IconPlus width={16} height={16} />,
          title: 'Thêm vào bản đồ hiện tại',
          subtitle: 'Giữ mọi thứ đang mở, thêm bản vẽ và nét vẽ của phiên',
          onSelect: () => void restoreSession(session, 'add'),
        },
        {
          key: 'replace',
          tone: 'danger',
          icon: <IconFolderOpen width={16} height={16} />,
          title: 'Thay thế bản đồ hiện tại',
          subtitle: 'Đóng bản vẽ đang mở, thay nét vẽ bằng của phiên',
          onSelect: () => void restoreSession(session, 'replace'),
        },
      ],
      hint: 'Muốn giữ bản đồ hiện tại? Lưu phiên làm việc (Ctrl+S) trước.',
    });
  };
  // handleFile (declared above) and the Ctrl+S shortcut reach the latest versions through these refs.
  useEffect(() => {
    openSessionRef.current = openSession;
    saveSessionRef.current = saveSession;
  });

  // Ctrl/⌘+S on the map page saves the session instead of the browser's "save page".
  useEffect(() => {
    if (stage !== 'map') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveSessionRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stage]);

  const choiceDialog = choice && (
    <ChoiceDialog
      title={choice.title}
      description={choice.description}
      hint={choice.hint}
      choices={choice.choices.map((c) => ({
        ...c,
        onSelect: () => {
          setChoice(null);
          c.onSelect();
        },
      }))}
      onClose={() => setChoice(null)}
    />
  );
  // Every wait (reading a file, projecting, opening / saving a session) shows the full-screen brand loader.
  const loader = (
    <BrandLoader
      show={busy || sessionBusy !== null}
      stage={
        sessionBusy
          ? sessionBusy === 'saving'
            ? 'Đang lưu phiên làm việc…'
            : 'Đang mở phiên làm việc…'
          : busyFile?.status === 'parsing'
            ? `${progress?.stage ?? 'Đang đọc'} ${busyFile.fileName}`
            : busyFile
              ? `Đang chuyển tọa độ ${busyFile.fileName}…`
              : null
      }
      percent={!sessionBusy && busyFile?.status === 'parsing' ? (progress?.percent ?? null) : null}
    />
  );

  // Landing and the CRS step share one <Landing> so the hero (and its animation) stays put.
  if (stage === 'landing' || stage === 'crs') {
    return (
      <div className="relative" {...dropHandlers}>
        <Landing
          onFiles={(list) => void openFiles(list)}
          busy={af?.status === 'parsing'}
          error={stage === 'landing' ? (globalError ?? af?.error ?? null) : null}
          resumeName={rawDoc ? af?.fileName : sketches.length ? mapMeta.title : undefined}
          onResume={
            rawDoc
              ? () => go(files.length > 1 || isGeoSource ? 'map' : 'crs')
              : sketches.length
                ? () => {
                    go('map');
                    requestFit(sketchToDocument(sketches).bbox);
                  }
                : undefined
          }
          onBlankMap={openBlankMap}
          panel={
            stage === 'crs' ? (
              <CrsStep
                fileName={af?.fileName}
                stats={stats}
                error={af?.error ?? globalError}
                busy={afBusy}
                canContinue={!!doc && af?.status === 'ready'}
                onBack={() => go('landing')}
                onContinue={() => {
                  requestFit(doc && documentBounds(doc));
                  go('map');
                }}
              >
                {crsPanel(true)}
              </CrsStep>
            ) : undefined
          }
        />
        {dragOverlay}
        {choiceDialog}
        {loader}
        <Toaster />
      </div>
    );
  }

  const rows: FileRowData[] = files.map((f) => ({
    id: f.id,
    name: f.fileName,
    tag: f.tag,
    status: f.status,
    progress: f.progress,
    shown: f.shown,
    opacity: f.opacity,
    needsConfirm: f.needsConfirm,
    subtitle:
      f.status === 'error'
        ? (f.error ?? 'Lỗi')
        : f.rawDoc
          ? `${f.rawDoc.entities.length.toLocaleString('vi-VN')} đối tượng · ${f.rawDoc.layers.length} layer`
          : undefined,
  }));

  const noFileHint = (text: string) => (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-xs leading-relaxed text-zinc-400">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-zinc-100 text-zinc-500">
        <IconUpload width={18} height={18} />
      </span>
      <p className="max-w-[16rem]">{text}</p>
      <p>
        Bấm <b className="font-medium text-zinc-600">+ Thêm file</b> ở trên hoặc kéo thả file vào bản đồ.
      </p>
    </div>
  );

  const filesSection = (
    <FileList
      rows={rows}
      activeId={af?.id ?? null}
      busy={busy}
      onSelect={setActive}
      onToggle={(id) => patch(id, { shown: !filesRef.current.find((f) => f.id === id)?.shown })}
      onOpacity={(id, v) => patch(id, { opacity: v })}
      onZoom={zoomToFile}
      onMove={(id, dir) => commitFiles(moveById(filesRef.current, id, dir))}
      onRemove={removeFile}
      onAdd={(list) => void addFiles(list)}
      onFitAll={() => requestFit(unionBounds([shownBounds(filesRef.current), sketchShown && sketchDoc.layers.length ? sketchDoc.bbox : null]))}
    />
  );

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-zinc-100" {...dropHandlers}>
      <div className="relative min-h-0 flex-1 overflow-hidden">
      <main className="absolute inset-0">
        <MapView
          basemapId={basemapId}
          onBasemapChange={setBasemapId}
          layers={layers}
          fit={fit}
          onPick={onMapPick}
          popup={popup}
          insetLeft={sidebarOpen && !isPhone ? PANEL_INSET : 0}
          // X/Y readouts: the drawing's CRS, or for KML/KMZ and sketch-only maps the VN-2000 target of the DXF export.
          drawingCrs={readoutCrs}
          drawingCrsLabel={drawingCrsLabel(readoutCrs)}
          pin={pin}
          fontFamily={font.family}
          loading={busy}
          drawTool={drawTool}
          onDrawToolChange={setDrawTool}
          onSketchCommit={commitSketch}
          grips={selModeNow !== 'off' ? gripsConfig : null}
          selectActive={selModeNow !== 'off'}
          onMeasureStart={() => setSelMode('off')}
          onBoxSelect={selModeNow !== 'off' ? onSweep : null}
          extraTools={
            <SelectToolButton
              active={selModeNow !== 'off'}
              onToggle={() => {
                if (selModeNow !== 'off') {
                  setSelMode('off');
                  setSelection(EMPTY_SELECTION);
                } else {
                  setDrawTool(null);
                  setPick(null);
                  setSelMode('on');
                  if (isPhone) setSidebarOpen(false);
                }
              }}
            />
          }
        />
      </main>

      {selModeNow !== 'off' && (
        <SelectBar
          counts={selCounts}
          onDelete={deleteSelection}
          onClearSelection={() => {
            if (gripKeys.size) setGripState({ for: selection, keys: new Set() });
            else setSelection(EMPTY_SELECTION);
          }}
          sweepTarget={sweepTarget}
          onSweepTarget={setSweepTarget}
          gripCount={gripKeys.size}
          gripsCapped={gripData.capped}
          onDone={() => {
            setSelMode('off');
            setSelection(EMPTY_SELECTION);
          }}
          history={historyApi}
          insetLeft={sidebarOpen && !isPhone ? PANEL_INSET : 0}
        />
      )}

      <MapPanel
        open={sidebarOpen}
        onCollapse={() => setSidebarOpen(false)}
        onHome={() => go('landing')}
        fileName={af?.fileName}
        stats={stats}
        busy={afBusy}
        progress={af?.progress ?? null}
        error={af?.error ?? globalError}
        filesSection={filesSection}
        focusTab={focusTab}
        warnings={warnings}
        layersTab={
          rawDoc && af ? (
            <LayerPanel
              key={af.id}
              layers={rawDoc.layers}
              counts={counts}
              kinds={kinds}
              visible={af.visible}
              onChange={setVisible}
              styles={af.styles}
              onStyle={onStyle}
            />
          ) : !af ? (
            noFileHint('Chưa mở bản vẽ nào — các layer của file DWG/DXF/KMZ sẽ hiện ở đây.')
          ) : (
            <div className="space-y-2 pt-1" aria-busy>
              {Array.from({ length: 7 }, (_, i) => (
                <div key={i} className="ui-skeleton h-8 rounded-lg" style={{ opacity: 1 - i * 0.1 }} />
              ))}
            </div>
          )
        }
        drawTab={
          <SketchPanel
            features={sketches}
            selectedId={sketchSel}
            onSelect={setSketchSel}
            tool={drawTool}
            onTool={(t) => {
              setDrawTool(t);
              if (t && isPhone) setSidebarOpen(false);
            }}
            nextColor={nextColor}
            onNextColor={setNextColor}
            onUpdate={updateSketch}
            onRemove={removeSketch}
            onClearAll={() => {
              recordSketches([]);
              setSketchSel(null);
              toast.info('Đã xóa tất cả nét vẽ — bấm Hoàn tác (Ctrl+Z) nếu lỡ tay.');
            }}
            onSelectOnMap={(id) => {
              // The sketch becomes the selection of the "Chọn" mode, where its vertices are edited on the map.
              setDrawTool(null);
              setSketchShown(true);
              setSketchSel(id);
              const f = sketchesRef.current.find((x) => x.id === id);
              if (f?.hidden) updateSketch(id, { hidden: false });
              setPick(null);
              setSelection(changeSelection(EMPTY_SELECTION, { sketches: [id] }));
              setSelMode('on');
              if (isPhone) setSidebarOpen(false);
            }}
            history={historyApi}
            shown={sketchShown}
            onToggleShown={() => setSketchShown((v) => !v)}
            opacity={sketchOpacity}
            onOpacity={setSketchOpacity}
            onZoom={zoomToSketch}
            title={mapMeta.title}
            description={mapMeta.description}
            onTitle={(title) => setMapMeta((m) => ({ ...m, title }))}
            onDescription={(description) => setMapMeta((m) => ({ ...m, description }))}
            onShare={() =>
              setShareMap({
                title: mapMeta.title.trim() || DEFAULT_MAP_TITLE,
                description: mapMeta.description.trim() || undefined,
                basemap: basemapId,
                features: sketches,
              })
            }
            sharedView={sharedView}
            onKeepShared={keepSharedMap}
            sharedKind={sharedKind}
          />
        }
        crsTab={
          !af ? (
            noFileHint(
              'Hệ tọa độ chỉ cần khi mở bản vẽ DWG/DXF. Nét vẽ trên bản đồ dùng tọa độ WGS84; khi xuất DXF sẽ tự đổi sang VN-2000 theo tỉnh.',
            )
          ) : (
            <>
              {af?.needsConfirm && (
                <div className="ui-pop-in mb-3 flex items-start gap-2.5 rounded-xl bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800">
                  <IconAlert className="mt-0.5 shrink-0" width={14} height={14} />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">File mới thêm — hãy xem lại hệ tọa độ.</p>
                    <p>{af.crsNote}</p>
                    <button className="ui-btn mt-2 !px-2.5 !py-1 !text-xs" onClick={() => patch(af.id, { needsConfirm: false })}>
                      Giữ nguyên
                    </button>
                  </div>
                </div>
              )}
              {isGeoSource && <p className="mb-3 text-xs text-zinc-500">Hệ tọa độ đích khi xuất DXF.</p>}
              {crsPanel(false)}
            </>
          )
        }
        onSaveSession={() => void saveSession()}
        savingSession={sessionBusy === 'saving'}
        exportTab={
          <>
            <div className="mb-4 flex items-start gap-3 rounded-xl bg-zinc-50 p-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-blue-600 shadow-sm ring-1 ring-zinc-900/5">
                <IconSave width={16} height={16} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-zinc-900">Phiên làm việc (.ldg)</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-500">
                  Lưu mọi bản vẽ đang mở cùng hệ tọa độ, layer, kiểu nét và nét vẽ vào một file — mở lại sau hoặc gửi cho người khác (kéo thả file
                  .ldg vào trang).
                </p>
                <button
                  className="ui-btn-primary mt-2 !px-3 !py-1.5 !text-xs"
                  onClick={() => void saveSession()}
                  disabled={sessionBusy !== null}
                  title="Ctrl+S"
                >
                  {sessionBusy === 'saving' ? <IconSpinner width={14} height={14} /> : <IconSave width={14} height={14} />}
                  Lưu phiên làm việc
                </button>
              </div>
            </div>
            {af && files.length > 1 && mergedExport.sketches === 0 && (
              <p className="mb-3 flex items-center gap-2 rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-600">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: af.tag }} />
                <span className="min-w-0 truncate">
                  Xuất file đang chọn: <b className="font-medium text-zinc-900">{af.fileName}</b>
                </span>
              </p>
            )}
            {!af && sketchZone && (
              <label className="mb-3 block">
                <span className="ui-label">Hệ tọa độ DXF</span>
                <select className="ui-input w-full" value={dxfZoneKey} onChange={(e) => setDxfZoneKey(e.target.value)} aria-label="Hệ tọa độ của file DXF">
                  <option value="">Tự động: {sketchZone.auto ? sketchZone.label : sketchDxfZone(sketchCenter[0], sketchCenter[1]).label}</option>
                  {VN2000_ZONES.map((z) => (
                    <option key={z.key} value={z.key}>
                      {z.label}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-[11px] leading-snug text-zinc-500">
                  VN-2000 {sketchZone.zone}°, KTT {sketchZone.lon0}°. Chọn đúng tỉnh của đồ án nếu nét vẽ nằm gần ranh giữa hai tỉnh.
                </span>
              </label>
            )}
            <ExportPanel
              key={`${af?.id}-${isGeoSource ? 'geo' : 'cad'}-${dxfZoneKey}`}
              doc={styledActive}
              sourceFileName={af?.fileName ?? fileSafe(mapMeta.title)}
              mergedName={!af && sketches.length ? fileSafe(mapMeta.title) : undefined}
              visible={af?.visible ?? new Set()}
              dxfCrs={dxfCrs}
              defaultFormat={isGeoSource ? 'dxf' : 'kmz'}
              merged={mergedExport}
            />
          </>
        }
      />

      {/* Top-left: panel button (when collapsed) + search. With the panel open the search moves right of it. */}
      <div
        className="absolute top-3 z-20 flex items-start gap-2 transition-[left] duration-300 ease-out"
        style={{
          left: sidebarOpen && !isPhone ? 'calc(min(384px, 100% - 24px) + 24px)' : 12,
        }}
      >
        {!sidebarOpen && (
          <>
            {/* The logo leads back to the home page (all the tools). */}
            <Link href="/" className="ui-floating flex h-10 w-10 shrink-0 items-center justify-center transition hover:bg-white" aria-label="Về trang chủ LEDAT-GIS" title="Trang chủ">
              <Logo width={24} height={24} />
            </Link>
            <button
              className="ui-floating flex h-10 shrink-0 items-center gap-2 px-2.5 text-sm font-medium text-zinc-900 transition hover:bg-white lg:pr-4"
              onClick={() => setSidebarOpen(true)}
              aria-label="Mở bảng điều khiển"
              title="Bảng điều khiển"
            >
              <IconPanel width={18} height={18} />
              {/* Phones: icon only, so the button stays clear of the basemap pill. */}
              <span className="hidden lg:inline">Bảng điều khiển</span>
            </button>
          </>
        )}
        <SearchBox drawingCrs={readoutCrs} find={findOnMap} onGo={goTo} onClear={() => setPin(null)} />
      </div>

      {dragOverlay}

      </div>

      {shareMap && <ShareDialog map={shareMap} onClose={() => setShareMap(null)} />}
      {choiceDialog}
      {loader}
      <Toaster />
    </div>
  );
}
