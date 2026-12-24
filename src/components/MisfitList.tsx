'use client';
// Parcels whose land use does not fit the school, market, office… written in them (src/lib/dwg2gdb/misfit.ts), in one list: the
// user clicks one to see it on the map, gives the parcel another land use, or says it is right. Nothing changes by itself.
import { useMemo, useState } from 'react';
import { FACILITY_LABEL, landUsesFor, type FacilityKind, type Misfit } from '@/lib/dwg2gdb';
import { IconCheckCircle, IconUndo, IconX } from './icons';

export interface MisfitItem extends Misfit {
  drawingName: string;
}

const fmt = (n: number) => n.toLocaleString('vi-VN');
const size = (m2: number) => (m2 >= 10_000 ? `${(m2 / 10_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} ha` : `${fmt(Math.round(m2))} m²`);

export default function MisfitList({
  items,
  focusKey,
  onFocus,
  onChange,
  onKeep,
  kept,
  onUnkeep,
  onUndo,
  onClose,
}: {
  items: MisfitItem[];
  focusKey: string | null;
  onFocus: (item: MisfitItem) => void;
  onChange: (item: MisfitItem, landUse: string) => void;
  /** "Đúng rồi": the user looked, the land use is right. */
  onKeep: (item: MisfitItem) => void;
  /** Items said to be right. */
  kept: number;
  onUnkeep: () => void;
  /** Takes back the last change; null: nothing to take back. */
  onUndo: (() => void) | null;
  onClose: () => void;
}) {
  const wrong = useMemo(() => items.filter((i) => !i.big), [items]);
  const missing = useMemo(() => items.filter((i) => i.big), [items]);
  const [tab, setTab] = useState<'wrong' | 'missing'>(wrong.length || !missing.length ? 'wrong' : 'missing');
  const [kind, setKind] = useState<FacilityKind | ''>('');
  const list = tab === 'wrong' ? wrong : missing;
  const kinds = [...new Set(list.map((i) => i.kind))];
  const chosen = kind && kinds.includes(kind) ? kind : '';
  const shown = list.filter((i) => !chosen || i.kind === chosen);

  return (
    <section className="ui-floating ui-pop-in flex max-h-[min(34rem,calc(100vh-7rem))] w-full flex-col overflow-hidden" aria-label="Lô nghi sai loại">
      <header className="flex items-start gap-2 border-b border-zinc-100 p-2.5">
        <div className="min-w-0 flex-1">
          <h2 className="text-[13px] font-semibold text-zinc-900">Lô nghi sai loại</h2>
          <p className="mt-0.5 text-[11.5px] leading-snug text-zinc-500">
            {tab === 'wrong' ? 'Tên ghi ở lô không hợp với loại đất. Bấm để xem trên bản đồ; chưa lô nào bị đổi.' : 'Tên nằm trong vùng đất lớn, chưa thấy lô riêng cho công trình.'}
          </p>
        </div>
        {onUndo && (
          <button className="ui-icon-btn shrink-0" onClick={onUndo} aria-label="Hoàn tác" title="Hoàn tác thay đổi gần nhất">
            <IconUndo width={14} height={14} />
          </button>
        )}
        <button className="ui-icon-btn shrink-0" onClick={onClose} aria-label="Đóng danh sách" title="Đóng">
          <IconX width={15} height={15} />
        </button>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-2.5 py-2">
        <div className="ui-segment" role="group" aria-label="Loại nghi ngờ">
          <button className="whitespace-nowrap" aria-pressed={tab === 'wrong'} onClick={() => setTab('wrong')}>
            Sai loại ({fmt(wrong.length)})
          </button>
          <button className="whitespace-nowrap" aria-pressed={tab === 'missing'} onClick={() => setTab('missing')}>
            Thiếu lô riêng ({fmt(missing.length)})
          </button>
        </div>
        {kinds.length > 1 && (
          <select className="ui-input !w-auto !py-1 text-[12px]" value={chosen} onChange={(e) => setKind(e.target.value as FacilityKind | '')} aria-label="Lọc theo công trình">
            <option value="">Mọi công trình</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {FACILITY_LABEL[k]}
              </option>
            ))}
          </select>
        )}
      </div>

      <ul className="ui-scroll min-h-0 flex-1 divide-y divide-zinc-100 overflow-y-auto">
        {shown.length === 0 && (
          <li className="px-4 py-8 text-center text-[12.5px] text-zinc-500">
            <IconCheckCircle width={20} height={20} className="mx-auto mb-1.5 text-emerald-500" />
            Không còn lô nào cần xem.
          </li>
        )}
        {shown.map((it) => (
          <li key={it.key} className={`px-2.5 py-2 ${focusKey === it.key ? 'bg-amber-50' : 'hover:bg-zinc-50'}`}>
            <button className="block w-full min-w-0 text-left" onClick={() => onFocus(it)} title={`Xem trên bản đồ — ${it.drawingName}`}>
              <span className="block truncate text-[12.5px] font-medium text-zinc-900">{it.text}</span>
              <span className="block truncate text-[11.5px] text-zinc-600">
                {it.db === 'HienTrang' ? 'Hiện trạng' : 'Quy hoạch'} · đang là <b className="font-medium text-amber-800">{it.landUse}</b> · {size(it.area)}
              </span>
            </button>
            <div className="mt-1 flex items-center gap-2">
              {!it.big && (
                <select
                  className="ui-input min-w-0 flex-1 !py-1 text-[12px]"
                  value=""
                  onChange={(e) => e.target.value && onChange(it, e.target.value)}
                  aria-label={`Đổi loại đất của lô ${it.text}`}
                >
                  <option value="">Đổi loại đất thành…</option>
                  {landUsesFor(it.kind).map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              )}
              <button className="ui-btn-ghost shrink-0 !px-2 !py-1 !text-[12px]" onClick={() => onKeep(it)} title="Đã xem, giữ nguyên loại đất: bỏ khỏi danh sách">
                {it.big ? 'Đã xem' : 'Đúng rồi'}
              </button>
            </div>
          </li>
        ))}
      </ul>

      {kept > 0 && (
        <footer className="flex items-center gap-2 border-t border-zinc-100 px-2.5 py-1.5 text-[11.5px] text-zinc-600">
          <span className="flex-1">{fmt(kept)} lô đã xem, giữ nguyên</span>
          <button className="font-medium text-blue-600 hover:underline" onClick={onUnkeep}>
            Hiện lại
          </button>
        </footer>
      )}
    </section>
  );
}
