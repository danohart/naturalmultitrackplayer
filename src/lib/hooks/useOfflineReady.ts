'use client';

import { useEffect, useState } from 'react';

// Audio in IndexedDB alone is insufficient for a cold launch.
export function useOfflineReady(setlistId: string | undefined, verified: boolean) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('caches' in window)) return;
    let cancelled = false;
    async function check() {
      await navigator.serviceWorker.ready;
      const options = { ignoreSearch: true };
      const home = await caches.match('/', options);
      const mixer = await caches.match('/mixer', options);
      if (!cancelled) setReady(Boolean(home?.ok && mixer?.ok && navigator.serviceWorker.controller));
    }
    const update = () => check().catch(() => setReady(false));
    update();
    navigator.serviceWorker.addEventListener('controllerchange', update);
    window.addEventListener('pageshow', update);
    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener('controllerchange', update);
      window.removeEventListener('pageshow', update);
    };
  }, []);
  // Remember this exact list before displaying the confirmation. All its
  // tracks may already be on disk because another list uses the same songs.
  const [prepared, setPrepared] = useState<string>();
  useEffect(() => {
    if (!ready || !verified || !setlistId) {
      setPrepared(undefined);
      return;
    }
    try {
      localStorage.setItem('preparedSetlist', setlistId);
      setPrepared(setlistId);
    } catch {
      setPrepared(undefined);
    }
  }, [setlistId, verified, ready]);

  return Boolean(ready && verified && setlistId && prepared === setlistId);
}
