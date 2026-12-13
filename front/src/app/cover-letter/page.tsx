'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

// The builder area lives at /cover-letters; keep the old singular path working
// by redirecting rather than duplicating the UI.
export default function CoverLetterRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/cover-letters');
  }, [router]);
  return null;
}
