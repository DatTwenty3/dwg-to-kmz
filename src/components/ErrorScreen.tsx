'use client';
// What the user sees when a page breaks or does not exist: in Vietnamese, with a way on. Nothing is sent anywhere;
// the details are only copied when the user asks.
import Link from 'next/link';
import { useState } from 'react';
import { Logo } from './icons';

export default function ErrorScreen({ title, text, error, retry }: { title: string; text: string; error?: unknown; retry?: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const e = error instanceof Error ? error : null;
    const lines = [
      `LEDAT-GIS · ${window.location.pathname} · ${new Date().toISOString()}`,
      e ? `${e.name}: ${e.message}` : String(error),
      (e as { digest?: string } | null)?.digest ? `digest ${(e as { digest?: string }).digest}` : '',
      e?.stack ?? '',
      navigator.userAgent,
    ];
    try {
      await navigator.clipboard.writeText(lines.filter(Boolean).join('\n'));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-white px-5 text-center">
      <Logo width={44} height={44} />
      <h1 className="mt-5 text-2xl font-bold tracking-[-0.02em] text-zinc-900">{title}</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-zinc-600">{text}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {retry && (
          <button className="ui-btn-primary" onClick={retry}>
            Thử lại
          </button>
        )}
        <Link href="/" className="ui-btn">
          Về trang chủ
        </Link>
        {error !== undefined && (
          <button className="ui-btn-ghost" onClick={copy}>
            {copied ? 'Đã chép' : 'Chép thông tin lỗi'}
          </button>
        )}
      </div>
    </main>
  );
}
