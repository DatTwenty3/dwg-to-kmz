'use client';
// Map next to the Thông tư 16 check: the geodatabase on Google satellite (same MapView as the main map).
// All classes of the geodatabase in view are drawn; the selected class is drawn on top at full strength and the
// rest dimmed. Clicking a feature shows its attributes and selects its class in the tree.
import dynamic from 'next/dynamic';
import { useEffect, useMemo, useState } from 'react';
import { robustBBox } from '@/lib/cad/normalize/bbox';
import type { CadDocument, CadEntity, Vec2 } from '@/lib/cad/types';
import { basemapPaper, buildLayers, DEFAULT_BASEMAP_ID, DEFAULT_FONT_FAMILY, documentBounds } from '@/lib/map';
import EntityPopup from './EntityPopup';
import { IconSpinner } from './icons';
import { loadTextFont } from './mapFont';
import type { MapPick } from './MapView';

const MapView = dynamic(() => import('./MapView'), {
  ssr: false,
  loading: () => <div className="ui-skeleton h-full w-full" aria-busy />,
});

const SEP = ' · ';

/** One place of an issue: features of the class in view (OBJECTID) and/or a spot (lng/lat). `token` changes per request. */
export interface MapPlace {
  token: number;
  ids: number[];
  at?: [number, number];
  /** Metres across the place (open land), for the zoom. */
  size?: number;
}

export default function GdbMap({
  doc,
  gdbName,
  focusClass,
  onSelectClass,
  place = null,
  loading,
  error,
  insetLeft = 0,
  insetRight = 0,
  insetBottom = 0,
  insetTop = 0,
}: {
  /** WGS84 document of every uploaded geodatabase (layers "<gdb> · <class>" when several). */
  doc: CadDocument | null;
  /** Geodatabase shown (its tab), e.g. "HienTrang.gdb". */
  gdbName: string;
  /** Class to bring forward and zoom to (real class name); null = the whole geodatabase. */
  focusClass: string | null;
  onSelectClass: (className: string) => void;
  /** Zoom to this place of `focusClass` and mark it. */
  place?: MapPlace | null;
  loading: boolean;
  error?: string | null;
  /** Widths (px) covered by the page's floating panels over the map. */
  insetLeft?: number;
  insetRight?: number;
  insetBottom?: number;
  insetTop?: number;
}) {
  const [basemapId, setBasemapId] = useState(DEFAULT_BASEMAP_ID);
  const [font, setFont] = useState({ family: DEFAULT_FONT_FAMILY, ready: false });
  const [picked, setPicked] = useState<{ pick: MapPick | null; token: number | null }>({ pick: null, token: null });
  const token = place?.token ?? null;
  const setPick = (pick: MapPick | null) => setPicked({ pick, token });
  useEffect(() => {
    let alive = true;
    loadTextFont().then((family) => alive && setFont({ family, ready: true }));
    return () => {
      alive = false;
    };
  }, []);

  const base = gdbName.replace(/\.gdb$/i, '');
  const multi = !!doc?.layers.some((l) => l.name.includes(SEP));
  const classOf = (layer: string) => (layer.includes(SEP) ? layer.slice(layer.indexOf(SEP) + SEP.length) : layer);
  const own = useMemo(
    () => new Set((doc?.layers ?? []).map((l) => l.name).filter((n) => (multi ? n.startsWith(base + SEP) : true))),
    [doc, multi, base],
  );
  const focusLayer = focusClass ? [...own].find((n) => classOf(n).toLowerCase() === focusClass.toLowerCase()) ?? null : null;

  // The objects of the place asked for, and its spot as a point of its own.
  const marked = useMemo(() => {
    if (!doc || !place || !focusLayer) return null;
    const want = new Set(place.ids.map((id) => `${focusLayer}#${id}`));
    // The smallest first: of two areas lying on each other it is the one that shows where.
    const size = (e: CadEntity) => {
      const [[x0, y0], [x1, y1]] = robustBBox([e]);
      return Math.max(x1 - x0, y1 - y0);
    };
    const entities = doc.entities.filter((e) => e.handle && want.has(e.handle)).sort((a, b) => size(a) - size(b));
    const spot: CadDocument | null = place.at
      ? { ...doc, layers: [{ name: '@', color: '#f59e0b', visible: true }], entities: [{ kind: 'point', layer: '@', color: '#f59e0b', position: place.at, handle: '@' }] }
      : null;
    return { entities, handles: [...want], spot };
  }, [doc, place, focusLayer]);
  // What was clicked since; else the first object of the place.
  const pick: MapPick | null = useMemo(() => {
    if (picked.token === token) return picked.pick;
    const e = marked?.entities[0];
    if (!e) return null;
    const box = robustBBox([e]);
    return { ref: { entity: e, layer: e.layer }, fileId: null, lngLat: [(box[0][0] + box[1][0]) / 2, (box[0][1] + box[1][1]) / 2] };
  }, [picked, token, marked]);

  const layers = useMemo(() => {
    if (!doc) return [];
    const opts = { fontFamily: font.family, showText: font.ready, highlightHandle: marked && picked.token !== token ? marked.handles : pick?.ref.entity.handle, paper: basemapPaper(basemapId) };
    // A class is selected: only its objects are drawn, the other classes are hidden until it is deselected.
    const main = buildLayers(doc, { ...opts, visibleLayers: focusLayer ? new Set([focusLayer]) : own, idPrefix: 'all:' });
    return marked?.spot ? [...main, ...buildLayers(marked.spot, { ...opts, highlightHandle: '@', visibleLayers: new Set(['@']), idPrefix: 'spot:' })] : main;
  }, [doc, own, focusLayer, font, pick, basemapId, marked, picked.token, token]);

  // Zoom to the geodatabase, then to the selected class (`seq` changes with what is in view → MapView refits).
  const fit = useMemo(() => {
    if (!doc) return undefined;
    if (place && marked && (marked.entities.length || place.at)) {
      // The spot when there is one (a gap on a 60 km boundary), else the objects.
      const [[x0, y0], [x1, y1]] = place.at ? [place.at, place.at] : robustBBox(marked.entities.slice(0, 1));
      const pad = Math.max(place.at ? Math.max(0.0002, (place.size ?? 0) / 180_000) : 0.0004, 0.4 * Math.max(x1 - x0, y1 - y0));
      return { bounds: [[x0 - pad, y0 - pad], [x1 + pad, y1 + pad]] as [Vec2, Vec2], seq: 7919 * (place.token + 1) };
    }
    const keep = focusLayer ? new Set([focusLayer]) : own;
    const entities = doc.entities.filter((e) => keep.has(e.layer));
    // documentBounds reads doc.bbox: recompute it for the subset in view.
    const bounds = entities.length ? documentBounds({ ...doc, entities, bbox: robustBBox(entities) }) : null;
    const key = `${doc.entities.length}|${base}|${focusLayer ?? ''}`;
    let seq = 0;
    for (let i = 0; i < key.length; i++) seq = (seq * 31 + key.charCodeAt(i)) | 0;
    return bounds ? { bounds: bounds as [Vec2, Vec2], seq } : undefined;
  }, [doc, own, focusLayer, base, place, marked]);

  const popup = pick
    ? { lngLat: pick.lngLat, content: <EntityPopup pick={pick.ref} onClose={() => setPick(null)} /> }
    : null;

  return (
    <div className="relative h-full w-full bg-zinc-200" style={{ '--map-il': `${insetLeft}px`, '--map-ir': `${insetRight}px`, '--map-it': `${insetTop}px` } as React.CSSProperties}>
      <MapView
        insetLeft={insetLeft}
        insetRight={insetRight}
        insetTop={insetTop}
        insetBottom={insetBottom}
        basemapId={basemapId}
        onBasemapChange={setBasemapId}
        layers={layers}
        fit={fit}
        fontFamily={font.family}
        loading={loading}
        popup={popup}
        compact
        onPick={(p) => {
          setPick(p);
          if (p) onSelectClass(classOf(p.ref.layer));
        }}
      />
      {(loading || error || (doc && own.size === 0)) && (
        <div className="pointer-events-none absolute left-[calc(var(--map-il,0px)+0.75rem)] right-[calc(var(--map-ir,0px)+0.75rem)] top-[calc(var(--map-it,0px)+3.5rem)] z-10 flex justify-center">
          <span className="ui-floating flex items-center gap-2 px-3 py-1.5 text-[12.5px] text-zinc-700">
            {loading && <IconSpinner width={14} height={14} className="text-blue-600" />}
            {loading ? 'Đang vẽ geodatabase lên bản đồ…' : error ? `Không vẽ được: ${error}` : 'Geodatabase này không có đối tượng có hình học.'}
          </span>
        </div>
      )}
    </div>
  );
}
