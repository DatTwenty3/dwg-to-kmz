'use client';
// "Chuẩn hóa TT16": asks for the two planning codes, runs src/workers/gdbNormalize.worker.ts (GDAL in the browser)
// and hands back HoSoGIS_chuanhoa_TT16_<ngày>.zip — the geodatabases rebuilt to Thông tư 16, geometries untouched —
// together with the check of the result.
import { useEffect, useRef, useState } from 'react';
import BrandLoader from './BrandLoader';
import type { SubmissionReport } from '@/lib/gdb/check';
import { noteLevel } from '@/lib/gdb/noteLevel';
import { unreadableText } from '@/lib/gdb/unreadable';
import { parseMaHoSo, parseMaThongTin } from '@/lib/gdb/tt16';
import type { NormalizeRequest, NormalizeResponse } from '@/workers/gdbNormalize.worker';
import { IconAlert, IconCheckCircle, IconDownload, IconSpinner, IconX, IconXCircle } from './icons';
import type { TwinConflict } from '@/lib/gdb/topologyCheck';
import { placeFromReport } from '@/lib/gdb/planPlace';
import ChangeTable from './ChangeTable';
import { useDialog } from './useDialog';
import NoteList from './NoteList';
import PlanningCodeFields, { PlaceField, startDownload, usePlanningCodes, usePlanPlace } from './PlanningCodes';

type Picked = { path: string; file: File };

const firstValid = (values: [string, number][], parse: (v: string) => unknown) => values.map(([v]) => v).find((v) => parse(v)) ?? '';

/** Main databases "Chuẩn hóa" creates (empty) when they were not uploaded; NenDiaHinh follows the Bộ Xây dựng template. */
const CREATABLE = new Set(['HienTrang', 'QuyHoach', 'MocGioi', 'NenDiaHinh']);

export default function GdbNormalizeDialog({
  rep,
  files,
  provinceCode,
  conflicts,
  onClose,
  onOpenResult,
}: {
  rep: SubmissionReport;
  /** The files picked for the check (folders / zips) — normalised again from the original bytes. */
  files: Picked[];
  provinceCode: string | null;
  /** Regions with two land uses; null while they are being looked for. */
  conflicts: TwinConflict[] | null;
  onClose: () => void;
  /** Load the normalised zip into the checker (re-check + map). */
  onOpenResult: (file: File) => void;
}) {
  const own = { maHoSoQH: firstValid(rep.maHoSo, parseMaHoSo), maThongTinQH: firstValid(rep.maThongTin, parseMaThongTin) };
  // Province of the samples: the chosen one, else the one of a valid code in the data, else Vĩnh Long (86).
  const sampleProvince = provinceCode ?? (parseMaHoSo(own.maHoSoQH)?.province || parseMaThongTin(own.maThongTinQH)?.province || '86');
  const codes = usePlanningCodes(own, sampleProvince);
  const { maHoSo, maTT } = codes;
  const place = usePlanPlace(placeFromReport(rep, provinceCode ?? parseMaHoSo(own.maHoSoQH)?.province ?? parseMaThongTin(own.maThongTinQH)?.province ?? null) ?? '');
  // Only offered when a main database is really missing from the upload.
  const missing = rep.missingDatabases.filter((m) => CREATABLE.has(m.name));
  const [createMissing, setCreateMissing] = useState(true);
  const [progress, setProgress] = useState<{ stage: string; done: number; total: number } | null>(null);
  const [result, setResult] = useState<Extract<NormalizeResponse, { type: 'done' }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);
  useEffect(() => () => workerRef.current?.terminate(), []);
  /** Object URL of the result zip, kept until the dialog closes (see startDownload). */
  const [zipUrl, setZipUrl] = useState<string | null>(null);
  useEffect(() => () => {
    if (zipUrl) URL.revokeObjectURL(zipUrl);
  }, [zipUrl]);

  /** Classes whose table cannot be read: they would be missing from the result, so the user has to agree. */
  const unreadable = rep.gdbs.flatMap((g) =>
    [...g.datasets.flatMap((d) => d.classes), ...g.rootClasses].flatMap((c) => (c.unreadable ? [{ db: g.fileName, cls: c.actualName ?? c.name, ...c.unreadable }] : [])),
  );
  const leftOver = result ? result.notes.filter((n) => noteLevel(n) === 'bad').length : 0;
  const [leaveOut, setLeaveOut] = useState(false);
  /** The user's choice between two land uses (twinKey → phanLoai); the fixed rule's where there is none. */
  const [keep, setKeep] = useState<Record<string, string>>({});

  const pHoSo = parseMaHoSo(maHoSo);
  const running = !!progress && !result && !error;
  const box = useDialog(true, running ? null : onClose);

  const start = () => {
    if (!pHoSo || !codes.valid) return;
    setError(null);
    setResult(null);
    setProgress({ stage: 'Bắt đầu', done: 0, total: 1 });
    // One worker per dialog: GDAL stays loaded for another run from the same dialog.
    const w = (workerRef.current ??= new Worker(new URL('../workers/gdbNormalize.worker.ts', import.meta.url), { type: 'module' }));
    w.onmessage = (ev: MessageEvent<NormalizeResponse>) => {
      const m = ev.data;
      if (m.type === 'progress') setProgress(m);
      else if (m.type === 'error') setError(m.message);
      else {
        setResult(m);
        const url = URL.createObjectURL(m.zip);
        setZipUrl(url);
        // Automatic download; if the browser blocks it (no user gesture), the "Tải HoSoGIS.zip" link below works.
        startDownload(url, m.fileName);
      }
    };
    w.onerror = () => {
      // A stopped worker never answers again: the next run starts a new one.
      w.terminate();
      workerRef.current = null;
      setError('Trình duyệt dừng việc chuẩn hóa (thiếu bộ nhớ?). Hãy đóng bớt tab rồi chạy lại.');
    };
    w.postMessage({
      files,
      options: { maHoSoQH: maHoSo.trim(), maThongTinQH: maTT.trim(), diaDiem: place.value.trim(), createMissingDatabases: missing.length > 0 && createMissing },
      databases: Object.fromEntries(rep.gdbs.map((g) => [g.dir, g.database])),
      keep,
      provinceCode: provinceCode ?? pHoSo.province,
    } satisfies NormalizeRequest);
  };

  /** Stops the run at once: the worker is ended (GDAL is loaded again next time), nothing has been written anywhere. */
  const stop = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    setProgress(null);
  };

  const after = result?.report;
  const afterErrors = after ? after.gdbs.reduce((t, g) => t + g.counts.errors, after.issues.filter((i) => i.level === 'error').length) : 0;
  const afterWarns = after ? after.gdbs.reduce((t, g) => t + g.counts.warnings, 0) : 0;

  return (
    <div ref={box} className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/30 p-4 backdrop-blur-[2px]" role="dialog" aria-modal aria-label="Chuẩn hóa TT16">
      <div className="ui-floating ui-pop-in flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden">
        <div className="flex items-start gap-3 border-b border-zinc-100 px-5 py-4">
          <div className="flex-1">
            <h2 className="text-[16px] font-semibold text-zinc-900">Chuẩn hóa theo Thông tư 16</h2>
            <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-500">
              Sửa {rep.gdbs.map((g) => g.fileName).join(', ')} cho đúng Thông tư 16/2025/TT-BXD và tải về <b className="font-medium text-zinc-700">HoSoGIS.zip</b>. Nhãn sai,
              trường trống và topology (hình trùng, chồng nhau, ra ngoài ranh, đầu đường hở) được sửa; chỗ không chắc được liệt kê để bạn xem. File gốc không bị thay đổi.
            </p>
          </div>
          {!running && (
            <button aria-label="Đóng" className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900" onClick={onClose}>
              <IconX width={16} height={16} />
            </button>
          )}
        </div>

        <div className="ui-scroll min-h-0 flex-1 overflow-y-auto px-5 py-4 text-[13px]">
          {!result && (
            <div className="space-y-4">
              {unreadable.length > 0 && (
                <div className="rounded-lg bg-red-50 px-3 py-2.5 text-[12.5px] text-red-800">
                  <p className="font-medium">{unreadable.length} lớp không đọc được trọn vẹn, phần dưới đây sẽ không có trong bản chuẩn hóa:</p>
                  <ul className="ui-scroll mt-1 max-h-32 space-y-0.5 overflow-y-auto">
                    {unreadable.map((u) => (
                      <li key={`${u.db}/${u.cls}`}>
                        {unreadableText(u)}
                      </li>
                    ))}
                  </ul>
                  <label className="mt-2 flex items-start gap-2 text-zinc-800">
                    <input type="checkbox" className="ui-check mt-0.5" checked={leaveOut} onChange={(e) => setLeaveOut(e.target.checked)} disabled={running} />
                    Bỏ phần này và vẫn chuẩn hóa phần còn lại
                  </label>
                </div>
              )}
              {!!conflicts?.length && (
                <div className="rounded-lg bg-amber-50 px-3 py-2.5 text-[12.5px] text-zinc-700">
                  <p className="font-medium text-amber-900">Vùng trùng khít nhưng khác loại — giữ loại nào?</p>
                  <ul className="ui-scroll mt-1.5 max-h-48 space-y-1.5 overflow-y-auto pr-1">
                    {conflicts.map((c) => (
                      <li key={c.key} className="space-y-1">
                        <span className="block text-zinc-500">
                          {c.db} / {c.cls} · {c.regions.toLocaleString('vi-VN')} chỗ · {(c.m2 / 1e4).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} ha
                        </span>
                        <select
                          className="ui-input w-full py-1 text-[12.5px]"
                          aria-label={`Loại giữ lại: ${c.kinds.join(' hoặc ')}`}
                          value={keep[c.key] ?? c.kinds[0]}
                          onChange={(e) => setKeep((k) => ({ ...k, [c.key]: e.target.value }))}
                          disabled={running}
                        >
                          {c.kinds.map((k, i) => (
                            <option key={k} value={k}>
                              Giữ {k || '(chưa ghi phanLoai)'}, bỏ {c.kinds[1 - i] || '(chưa ghi phanLoai)'}
                            </option>
                          ))}
                        </select>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <PlanningCodeFields codes={codes} provinceCode={provinceCode} disabled={running} />
              <PlaceField place={place} disabled={running} />
              {missing.length > 0 && (
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="ui-check mt-0.5" checked={createMissing} onChange={(e) => setCreateMissing(e.target.checked)} disabled={running} />
                  <span className="text-zinc-700">
                    Tạo thêm {missing.map((m) => `${m.name}.gdb`).join(', ')} còn thiếu{' '}
                    <span className="text-zinc-400">
                      (chỉ có cấu trúc, chưa có dữ liệu{missing.some((m) => m.name === 'NenDiaHinh') ? '; NenDiaHinh theo mẫu của Bộ Xây dựng' : ''})
                    </span>
                  </span>
                </label>
              )}
              <ul className="space-y-1 rounded-lg bg-zinc-50 px-3 py-2.5 text-[12.5px] text-zinc-600">
                <li>• Dựng theo mẫu cấu trúc dữ liệu của Bộ Xây dựng: đủ nhóm, lớp (lớp chưa có dữ liệu để rỗng), tên hiển thị và danh mục giá trị.</li>
                <li>• Mỗi lớp đúng các trường của mẫu (6 trường quy định + trường riêng của lớp), giữ giá trị trùng tên; xóa các trường dư.</li>
                <li>• Gán hai mã trên cho mọi đối tượng, tính lại maDoiTuong = mã hồ sơ-tên lớp-OBJECTID; điền trạng thái, loại / cấp độ quy hoạch, loại điều chỉnh theo mã thông tin.</li>
                <li>• Giữ lại .qgz, .gpkg và các tệp khác trong thư mục HoSoGIS.</li>
                <li>• Sửa tên lớp sai chữ hoa, chuyển lớp về đúng nhóm, đặt tên file chuẩn trong thư mục HoSoGIS.</li>
              </ul>
              {error && (
                <p className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-[12.5px] text-red-700">
                  <IconXCircle width={14} height={14} className="mt-0.5 shrink-0" />
                  {error}
                </p>
              )}
            </div>
          )}

          {result && after && (
            <div className="space-y-3">
              <div className={`flex items-center gap-2 rounded-lg px-3 py-2.5 font-medium ${afterErrors || leftOver || result.unreadable.length ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'}`}>
                {afterErrors || leftOver || result.unreadable.length ? <IconAlert width={16} height={16} /> : <IconCheckCircle width={16} height={16} />}
                {result.unreadable.length > 0
                  ? `Đã chuẩn hóa — ${result.unreadable.length} lớp thiếu dữ liệu không đọc được${afterErrors ? `, còn ${afterErrors} lỗi cần xử lý` : ''}`
                  : afterErrors
                  ? `Đã chuẩn hóa — còn ${afterErrors} lỗi cần xử lý thủ công`
                  : leftOver
                  ? `Đã chuẩn hóa — còn ${leftOver} việc chưa xử lý được`
                  : `Đã chuẩn hóa — đạt Thông tư 16${afterWarns ? ` (${afterWarns} mục cần xem lại)` : ''}`}
              </div>
              {result.unreadable.length > 0 && (
                <ul className="space-y-1 rounded-lg bg-red-50 px-3 py-2 text-[12.5px] text-red-800">
                  {result.unreadable.map((u) => (
                    <li key={`${u.db}/${u.cls}`} className="flex gap-2">
                      <IconXCircle width={13} height={13} className="mt-0.5 shrink-0" />
                      {unreadableText(u)} — không có trong bản chuẩn hóa
                    </li>
                  ))}
                </ul>
              )}
              {afterErrors > 0 && (
                <ul className="space-y-1 rounded-lg bg-zinc-50 px-3 py-2 text-[12.5px] text-zinc-700">
                  {[...after.issues, ...after.gdbs.flatMap((g) => g.issues)]
                    .filter((i) => i.level === 'error')
                    .slice(0, 6)
                    .map((i, k) => (
                      <li key={k} className="flex gap-2">
                        <IconXCircle width={13} height={13} className="mt-0.5 shrink-0 text-red-600" />
                        {i.text}
                      </li>
                    ))}
                  {after.gdbs.some((g) => g.counts.errors > g.issues.filter((i) => i.level === 'error').length) && (
                    <li className="text-zinc-500">Bấm “Xem bản chuẩn hóa trên trang” để xem chi tiết từng lớp.</li>
                  )}
                </ul>
              )}
              <p className="text-[12.5px] text-zinc-500">
                {result.outputs.map((o) => `${o}.gdb`).join(', ')} · {(result.zip.size / 1048576).toFixed(1)} MB · {(result.ms / 1000).toFixed(1)} s
              </p>
              {result.changes && <ChangeTable c={result.changes} />}
              <NoteList notes={result.notes} />
              {files.some((f) => /\.(aprx|ppkx|mxd|mpk)$/i.test(f.path)) && (
                <p className="text-[12px] text-zinc-400">
                  File .aprx / .ppkx / .mxd / .mpk được giữ nguyên bản gốc: mở lại trong ArcGIS và kiểm tra nguồn dữ liệu, ký hiệu theo các .gdb mới.
                </p>
              )}
            </div>
          )}

          {running && (
            <div className="mt-4" aria-live="polite">
              <div className="flex items-center gap-2 text-[12.5px] text-zinc-600">
                <IconSpinner width={14} height={14} className="text-blue-600" />
                <span className="truncate">{progress?.stage}</span>
                {progress && progress.total > 1 && (
                  <span className="ml-auto tabular-nums text-zinc-400">
                    {progress.done}/{progress.total}
                  </span>
                )}
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-100">
                <div
                  className="h-full rounded-full bg-zinc-900 transition-[width]"
                  style={{ width: `${progress && progress.total > 1 ? Math.max(4, (progress.done / progress.total) * 100) : 4}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-zinc-100 px-5 py-3">
          {result ? (
            <>
              {zipUrl && (
                // A real link: a click on it is a user gesture, so it downloads even when the automatic one was blocked.
                <a className="ui-btn" href={zipUrl} download={result.fileName}>
                  <IconDownload width={15} height={15} /> Tải {result.fileName} ({(result.zip.size / 1048576).toFixed(1)} MB)
                </a>
              )}
              <button className="ui-btn-primary" onClick={() => onOpenResult(new File([result.zip], result.fileName, { type: 'application/zip' }))}>
                Xem bản chuẩn hóa trên trang
              </button>
            </>
          ) : (
            <>
              <button className="ui-btn-ghost" onClick={onClose} disabled={running}>
                Hủy
              </button>
              <button className="ui-btn-primary" onClick={() => place.confirm() && start()} disabled={running || !codes.valid || (unreadable.length > 0 && !leaveOut)}>
                {running ? 'Đang chuẩn hóa…' : place.warned ? 'Vẫn chuẩn hóa, để trống' : 'Chuẩn hóa và tải về'}
              </button>
            </>
          )}
        </div>
      </div>
      <BrandLoader
        show={running}
        stage={progress?.stage ? `Chuẩn hóa TT16 · ${progress.stage}` : 'Đang chuẩn hóa theo Thông tư 16…'}
        percent={progress && progress.total > 1 ? (progress.done / progress.total) * 100 : null}
        onCancel={stop}
      />
    </div>
  );
}
