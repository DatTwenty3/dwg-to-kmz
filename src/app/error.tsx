'use client';
import { useEffect } from 'react';
import ErrorScreen from '@/components/ErrorScreen';

export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <ErrorScreen
      title="Trang gặp lỗi"
      text="Bấm Thử lại. Nếu vẫn lỗi, hãy chép thông tin lỗi và gửi cho người quản lý trang; file của bạn vẫn ở trên máy, không bị thay đổi."
      error={error}
      retry={retry}
    />
  );
}
