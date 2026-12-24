'use client';
import { landTable, type LandBalance } from '@/lib/gdb/landBalance';
import { IconAlert, IconDownload, IconX } from './icons';
import { useDialog } from './useDialog';

/** "Cơ cấu sử dụng đất": hectares per land use, existing against planned. */
export default function LandDialog({ balance, onCsv, onClose }: { balance: LandBalance; onCsv: () => void; onClose: () => void }) {
  const box = useDialog(true, onClose);
  const t = landTable(balance);
  const cell = (i: number) => (i ? 'py-1 pl-3 text-right tabular-nums whitespace-nowrap' : 'py-1');
  return (
    <div ref={box} className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/30 p-4 backdrop-blur-[2px]" role="dialog" aria-modal aria-label="Cơ cấu sử dụng đất">
      <div className="ui-floating ui-pop-in flex max-h-[85dvh] w-full max-w-3xl flex-col p-5">
        <div className="flex items-center gap-3">
          <h2 className="text-[16px] font-semibold text-zinc-900">Cơ cấu sử dụng đất</h2>
          <button className="ui-btn ml-auto" onClick={onCsv}>
            <IconDownload width={15} height={15} /> CSV
          </button>
          <button className="ui-btn-ghost rounded-md p-1.5" onClick={onClose} aria-label="Đóng">
            <IconX width={16} height={16} />
          </button>
        </div>
        <div className="ui-scroll mt-3 min-h-0 overflow-auto">
          <table className="w-full text-[12.5px] text-zinc-800">
            <thead className="sticky top-0 bg-white text-left text-[11.5px] text-zinc-500">
              <tr>
                {t.head.map((h, i) => (
                  <th key={i} className={`${cell(i)} font-normal`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {t.body.map((r, k) => (
                <tr key={r[0]} className={`border-t border-zinc-100 ${t.flags[k] ? 'bg-amber-50' : ''}`}>
                  {r.map((v, i) => (
                    <td key={i} className={cell(i)}>
                      {v}
                      {i === 0 && t.flags[k] && (
                        <span className="mt-0.5 flex items-center gap-1 text-[11.5px] text-amber-800">
                          <IconAlert width={12} height={12} className="shrink-0" /> {t.flags[k]}
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              {t.foot.map((r, k) => (
                <tr key={r[0]} className={`border-t border-zinc-200 ${k ? 'text-zinc-500' : 'font-semibold text-zinc-900'}`}>
                  {r.map((v, i) => (
                    <td key={i} className={cell(i)}>
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
