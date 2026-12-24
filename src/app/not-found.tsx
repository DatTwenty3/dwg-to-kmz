import type { Metadata } from 'next';
import ErrorScreen from '@/components/ErrorScreen';

export const metadata: Metadata = { title: 'Không có trang này · LEDAT-GIS' };

export default function NotFound() {
  return <ErrorScreen title="Không có trang này" text="Địa chỉ có thể đã đổi hoặc bị gõ sai." />;
}
