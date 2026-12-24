'use client';
// The root layout itself failed: this page brings its own document and styles.
import ErrorScreen from '@/components/ErrorScreen';
import './globals.css';

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="vi">
      <body>
        <title>Trang gặp lỗi · LEDAT-GIS</title>
        <ErrorScreen title="Trang gặp lỗi" text="Bấm Thử lại hoặc tải lại trang. File của bạn vẫn ở trên máy, không bị thay đổi." error={error} retry={retry} />
      </body>
    </html>
  );
}
