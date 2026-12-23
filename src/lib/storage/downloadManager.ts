// src/lib/storage/downloadManager.ts

import { Song } from '@/lib/types';
import { db, hasValidTrack, isSongCached, saveTrack, validTracks } from '@/lib/storage/db';
import { useDownloadStore } from '@/store/useDownloadStore';

interface DownloadQueueItem {
  song: Song;
  onProgress?: (percent: number) => void;
  resolve: () => void;
  reject: (error: Error) => void;
}

class DownloadManager {
  private queue: DownloadQueueItem[] = [];
  private activeDownloads = 0;
  // Only one stem is fetched and decoded at a time, including on older tablets.
  private maxConcurrentDownloads = 1;
  private pending = new Map<number, Promise<void>>();

  /**
   * Download a single song with all its tracks
   */
  async downloadSong(
    song: Song,
    onProgress?: (percent: number) => void
  ): Promise<void> {
    const existing = this.pending.get(song.id);
    if (existing) return existing;
    const task = new Promise<void>((resolve, reject) => {
      this.queue.push({ song, onProgress, resolve, reject });
      this.processQueue();
    }).finally(() => this.pending.delete(song.id));
    this.pending.set(song.id, task);
    return task;
  }

  /**
   * Download multiple songs (adds to queue)
   */
  async downloadMultipleSongs(songs: Song[]): Promise<void> {
    const promises = songs.map((song) => this.downloadSong(song));
    const results = await Promise.allSettled(promises);
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  }

  /**
   * Check if a song is currently being downloaded
   */
  isDownloading(songId: number): boolean {
    const store = useDownloadStore.getState();
    return store.activeDownloads.has(songId);
  }

  /**
   * Get download progress for a song
   */
  getProgress(songId: number): number {
    const store = useDownloadStore.getState();
    return store.progress[songId] || 0;
  }

  /**
   * Cancel a download (removes from queue if not started)
   */
  cancelDownload(songId: number): void {
    const index = this.queue.findIndex((item) => item.song.id === songId);
    if (index !== -1) {
      const item = this.queue.splice(index, 1)[0];
      item.reject(new Error('Download cancelled'));

      const store = useDownloadStore.getState();
      store.removeActiveDownload(songId);
      store.setCacheStatus(songId, 'not-cached');
    }
  }

  private async processQueue(): Promise<void> {
    if (
      this.queue.length === 0 ||
      this.activeDownloads >= this.maxConcurrentDownloads
    ) {
      return;
    }

    const item = this.queue.shift();
    if (!item) return;

    this.activeDownloads++;
    const store = useDownloadStore.getState();

    try {
      store.addActiveDownload(item.song.id);
      store.setCacheStatus(item.song.id, 'downloading');
      store.setProgress(item.song.id, 0);

      await this.performDownload(item.song, item.onProgress);

      store.setCacheStatus(item.song.id, 'cached');
      store.setProgress(item.song.id, 100);
      item.resolve();
    } catch (error) {
      console.error(`Download failed for ${item.song.song_name}:`, error);

      // Retry once after 3 seconds
      await new Promise((resolve) => setTimeout(resolve, 3000));

      try {
        await this.performDownload(item.song, item.onProgress);
        store.setCacheStatus(item.song.id, 'cached');
        store.setProgress(item.song.id, 100);
        item.resolve();
      } catch (retryError) {
        store.setCacheStatus(item.song.id, 'error');
        item.reject(
          retryError instanceof Error
            ? retryError
            : new Error('Download failed after retry')
        );
      }
    } finally {
      store.removeActiveDownload(item.song.id);
      this.activeDownloads--;
      this.processQueue(); // Process next item in queue
    }
  }

  private async performDownload(
    song: Song,
    onProgress?: (percent: number) => void
  ): Promise<void> {
    if (!validTracks(song.tracks)) throw new Error('Incomplete track list');
    const store = useDownloadStore.getState();
    let completed = 0;
    for (const track of song.tracks) {
      if (!(await hasValidTrack(song.id, track))) {
        const response = await fetch(track.url, { cache: 'no-store', signal: AbortSignal.timeout(120000) });
        if (response.status !== 200) throw new Error('Incomplete download');
        const data = await response.arrayBuffer();
        await saveTrack(song.id, track, data);
      }
      const percent = Math.floor(++completed * 95 / song.tracks.length);
      onProgress?.(percent);
      store.setProgress(song.id, percent);
    }

    await db.cachedSongs.put({
      id: song.id,
      slug: song.slug,
      song_name: song.song_name,
      metadata: JSON.stringify(song),
      cached_at: new Date().toISOString(),
      total_size_mb: song.total_size_mb,
    });
    if (!(await isSongCached(song.id))) throw new Error('Could not verify saved audio');
    onProgress?.(100);
  }
}

export const downloadManager = new DownloadManager();
