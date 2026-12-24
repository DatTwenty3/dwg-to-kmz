// Short share link: /s/<id> → the stored map, opened in the app; metadata gives chat apps the map's title.
import type { Metadata } from 'next';
import { cache } from 'react';
import App from '@/components/App';
import { cleanShareTitle } from '@/lib/cad/share';
import { loadShortLink as load } from '@/lib/server/shortLinks';
import { sharedMapMetadata } from '../../share-metadata';

type Props = { params: Promise<{ id: string }> };

// One Redis read per request, shared by generateMetadata and the page.
const loadShortLink = cache(load);

// Shared maps are for whoever has the link, not for search engines.
const NOINDEX: Metadata = { robots: { index: false, follow: false } };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const r = await loadShortLink((await params).id);
  if (r.state === 'found') return { ...sharedMapMetadata(cleanShareTitle(r.rec.t) ?? 'Bản đồ được chia sẻ'), ...NOINDEX };
  return { title: r.state === 'down' ? 'Bản đồ được chia sẻ · LEDAT-GIS' : 'Không tìm thấy bản đồ · LEDAT-GIS', ...NOINDEX };
}

export default async function SharedMapPage({ params }: Props) {
  const r = await loadShortLink((await params).id);
  return <App sharedPayload={r.state === 'found' ? r.rec.p : null} sharedDown={r.state === 'down'} />;
}
