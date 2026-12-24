// Licences: LEDAT-GIS sends GPL-3.0 code (LibreDWG) to the browser, so the page must say where its source is — the
// source of the very version running.
import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Giấy phép · LEDAT-GIS' };

const REPO = 'https://github.com/DatTwenty3/dwg-to-kmz';

const PARTS: [name: string, licence: string, href: string, note?: string][] = [
  ['LibreDWG (libredwg-web)', 'GPL-3.0', 'https://github.com/mlightcad/libredwg-web', 'đọc DWG; bản chạy ở đây hạ bộ nhớ khởi động, xem scripts/libredwg-memory.mjs'],
  ['GDAL (gdal3.js)', 'LGPL-2.1 trở lên', 'https://github.com/bugra9/gdal3.js', 'ghi File Geodatabase'],
  ['sql.js', 'MIT', 'https://github.com/sql-js/sql.js'],
  ['MapLibre GL JS', 'BSD-3-Clause', 'https://github.com/maplibre/maplibre-gl-js'],
  ['deck.gl', 'MIT', 'https://github.com/visgl/deck.gl'],
  ['proj4js', 'MIT', 'https://github.com/proj4js/proj4js'],
  ['polygon-clipping', 'MIT', 'https://github.com/mfogel/polygon-clipping', 'có sửa, xem src/lib/vendor'],
  ['dxf-parser', 'MIT', 'https://github.com/gdsestimating/dxf-parser'],
  ['@tarikjabiri/dxf', 'MIT', 'https://github.com/dxfjs/writer'],
  ['JSZip', 'MIT hoặc GPL-3.0', 'https://github.com/Stuk/jszip'],
  ['jsPDF, jsPDF-AutoTable', 'MIT', 'https://github.com/parallax/jsPDF'],
  ['Next.js, React', 'MIT', 'https://github.com/vercel/next.js'],
  ['Phông Be Vietnam Pro, Montserrat, Roboto', 'SIL OFL 1.1', 'https://openfontlicense.org'],
];

const link = 'font-medium text-blue-700 underline-offset-2 hover:underline';

export default function Page() {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA;
  return (
    <main className="mx-auto w-full max-w-2xl px-5 py-12 text-sm leading-relaxed text-zinc-700">
      <Link href="/" className="text-[13px] text-zinc-500 hover:text-zinc-900">
        ← LEDAT-GIS
      </Link>
      <h1 className="mt-4 text-3xl font-bold tracking-[-0.03em] text-zinc-900">Giấy phép và mã nguồn</h1>
      <p className="mt-4">
        LEDAT-GIS là phần mềm tự do theo giấy phép{' '}
        <a className={link} href={`${REPO}/blob/main/LICENSE`}>
          GNU GPL 3.0
        </a>
        , không kèm bảo hành. Mã nguồn của bản đang chạy:{' '}
        <a className={link} href={sha ? `${REPO}/tree/${sha}` : REPO}>
          {sha ? `GitHub, bản ${sha.slice(0, 7)}` : 'GitHub'}
        </a>
        .
      </p>
      <h2 className="mt-8 text-base font-semibold text-zinc-900">Phần mềm và phông chữ dùng trong trang</h2>
      <ul className="mt-3 divide-y divide-zinc-100">
        {PARTS.map(([name, licence, href, note]) => (
          <li key={name} className="flex flex-wrap items-baseline gap-x-3 py-2">
            <a className={link} href={href}>
              {name}
            </a>
            <span className="text-zinc-500">{licence}</span>
            {note && <span className="w-full text-[12.5px] text-zinc-500">{note}</span>}
          </li>
        ))}
      </ul>
      <h2 className="mt-8 text-base font-semibold text-zinc-900">Dữ liệu bản đồ</h2>
      <p className="mt-2">Ảnh nền © Google, © Esri. Tìm địa danh © những người đóng góp OpenStreetMap.</p>
    </main>
  );
}
