// src/app/page.tsx
'use client';

import { QUEUE_ID } from '@/lib/storage/queue';

export default function Home() {
  function openMixer() {
    const id = localStorage.getItem('preparedSetlist');
    // Use the precached document, without a Next.js server component request.
    location.assign(id && id !== QUEUE_ID ? '/mixer?setlist=' + encodeURIComponent(id) : '/mixer');
  }

  return (
    <div className="min-h-screen bg-gray-light flex items-center justify-center">
      <div className="text-center">
        <h1 className="text-5xl font-bold text-primary mb-4">Natural Mixer</h1>
        <p className="text-gray-dark text-xl mb-8">Multi-track audio mixer for live performance</p>
        <button
          onClick={openMixer}
          className="bg-secondary hover:bg-secondary-bold text-primary px-8 py-4 rounded-lg text-xl font-semibold transition-colors"
        >
          Open Mixer →
        </button>
      </div>
    </div>
  );
}