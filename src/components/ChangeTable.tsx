'use client';
import type { Comparison } from '@/lib/gdb/compare';

const nf = (v: number) => v.toLocaleString('vi-VN');
const n1 = (v: number) => v.toLocaleString('vi-VN', { maximumFractionDigits: 1, minimumFractionDigits: 1 });

/** Objects per class and hectares per land use, before → after the normalisation (only what changed). */
export default function ChangeTable({ c }: { c: Comparison }) {
  if (!c.classes.length && !c.land.length) return null;
  const cell = 'py-0.5 pl-3 text-right tabular-nums';
  // Land lost by more than a tenth deserves a look; so does a class losing that much of its area.
  const lost = (a: number, b: number) => (b < 0.9 * a ? 'text-amber-700 font-medium' : '');
  return (
    <details className="text-[12.5px] text-zinc-700" open={c.land.some((l) => l.after < 0.9 * l.before)}>
      <summary className="cursor-pointer text-zinc-500">
        Trước và sau: {c.classes.length} lớp{c.land.length > 0 && `, ${c.land.length} loại đất`} thay đổi
      </summary>
      <div className="ui-scroll mt-1.5 max-h-64 overflow-auto rounded-lg bg-zinc-50 px-3 py-2">
        {c.land.length > 0 && (
          <table className="mb-3 w-full">
            <thead className="text-left text-[11.5px] text-zinc-500">
              <tr>
                <th className="font-normal">Loại đất</th>
                <th className={`${cell} font-normal`}>Trước (ha)</th>
                <th className={`${cell} font-normal`}>Sau (ha)</th>
              </tr>
            </thead>
            <tbody>
              {c.land.map((l) => (
                <tr key={`${l.db}|${l.kind}`} title={l.was ? `Tên cũ: ${l.was}` : undefined}>
                  <td>
                    {l.kind || '(chưa ghi phanLoai)'} <span className="text-zinc-400">{l.db}</span>
                  </td>
                  <td className={cell}>{n1(l.before)}</td>
                  <td className={`${cell} ${lost(l.before, l.after)}`}>{n1(l.after)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {c.classes.length > 0 && (
          <table className="w-full">
            <thead className="text-left text-[11.5px] text-zinc-500">
              <tr>
                <th className="font-normal">Lớp</th>
                <th className={`${cell} font-normal`}>Đối tượng</th>
                <th className={`${cell} font-normal`}>ha / km</th>
              </tr>
            </thead>
            <tbody>
              {c.classes.map((k) => (
                <tr key={`${k.db}|${k.cls}`}>
                  <td className="break-all">
                    {k.cls} <span className="text-zinc-400">{k.db}</span>
                  </td>
                  <td className={`${cell} whitespace-nowrap`}>
                    {nf(k.before)} → {nf(k.after)}
                  </td>
                  <td className={`${cell} whitespace-nowrap ${k.sizeBefore !== null && k.sizeAfter !== null ? lost(k.sizeBefore, k.sizeAfter) : ''}`}>
                    {k.sizeBefore !== null && k.sizeAfter !== null ? `${n1(k.sizeBefore)} → ${n1(k.sizeAfter)}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-[11.5px] text-zinc-500">Loại đất: phần đất được phủ, chỗ vẽ chồng tính một lần. Lớp: hình trùng khít tính một lần.</p>
      </div>
    </details>
  );
}
