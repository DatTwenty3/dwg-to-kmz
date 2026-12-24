'use client';
import { sortNotes } from '@/lib/gdb/noteLevel';
import { IconAlert, IconCheckCircle } from './icons';

/** Notes of an export: what needs a look on top, what was simply done folded under one line. */
export default function NoteList({ notes }: { notes: readonly string[] }) {
  const all = sortNotes(notes);
  const open = all.filter((n) => n.level !== 'done');
  const done = all.filter((n) => n.level === 'done');
  return (
    <>
      {open.length > 0 && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-zinc-700">
          <p className="font-medium text-amber-900">{open.length} mục nên xem</p>
          <ul className="ui-scroll mt-1 max-h-56 space-y-1 overflow-y-auto">
            {open.map((n, k) => (
              <li key={k} className="flex gap-2">
                <IconAlert width={13} height={13} className={`mt-0.5 shrink-0 ${n.level === 'bad' ? 'text-red-600' : 'text-amber-600'}`} />
                {n.text}
              </li>
            ))}
          </ul>
        </div>
      )}
      {done.length > 0 && (
        <details className="text-[12.5px] text-zinc-700">
          <summary className="cursor-pointer text-zinc-500">Đã xử lý ({done.length})</summary>
          <ul className="mt-1 space-y-1">
            {done.map((n, k) => (
              <li key={k} className="flex gap-2">
                <IconCheckCircle width={13} height={13} className="mt-0.5 shrink-0 text-emerald-600" />
                {n.text}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
