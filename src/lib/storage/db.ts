// src/lib/storage/db.ts

import Dexie, { Table } from 'dexie';
import { CachedTrack, SetlistData, Song, Track } from '../types';

// Queue ID constant
export const QUEUE_ID = '__GLOBAL_QUEUE__';

export interface CachedSong {
  id: number;
  slug: string;
  song_name: string;
  metadata: string; // JSON stringified song data
  cached_at: string;
  total_size_mb: number;
}

export class MixerDatabase extends Dexie {
  cachedTracks!: Table<CachedTrack & { id?: number }, number>;
  cachedSongs!: Table<CachedSong, number>;
  setlists!: Table<SetlistData, string>;

  constructor() {
    super('NaturalMixerDB');
    
    this.version(1).stores({
      cachedTracks: '++id, [songId+trackFilename], songId',
      cachedSongs: 'id, slug, cached_at',
      setlists: 'id, name, updated_at',
    });
  }
}

export const db = new MixerDatabase();

export function parseSong(record?: CachedSong): Song | undefined {
  if (!record) return;
  try {
    const song: Song = JSON.parse(record.metadata);
    if (song.id === record.id && song.slug === record.slug && validTracks(song.tracks)) return song;
  } catch {
    // Invalid metadata should not prevent opening the rest of a setlist.
  }
}

export function validTracks(tracks: Track[]): boolean {
  return Array.isArray(tracks) && tracks.length > 0 &&
    tracks.every(t => t?.converted_filename && t.url) &&
    new Set(tracks.map(t => t.converted_filename)).size === tracks.length;
}

async function fingerprint(data: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

let decoder: OfflineAudioContext | undefined;
async function verifyAudio(data: ArrayBuffer) {
  decoder ??= new OfflineAudioContext(1, 1, 44100);
  const audio = await decoder.decodeAudioData(data.slice(0));
  if (!audio.length) throw new Error('Empty audio file');
  return fingerprint(data);
}

// Keep the v1 schema. Replace any duplicate rows from interrupted older downloads.
export async function saveTrack(songId: number, track: Track, audioData: ArrayBuffer) {
  const digest = await verifyAudio(audioData);
  const trackFilename = track.converted_filename;
  await db.transaction('rw', db.cachedTracks, async () => {
    await db.cachedTracks.where('[songId+trackFilename]').equals([songId, trackFilename]).delete();
    await db.cachedTracks.add({
      songId, trackFilename, audioData, digest, source: track.url, cachedAt: new Date().toISOString(),
    });
  });
}

export async function hasValidTrack(songId: number, track: Track): Promise<boolean> {
  const row = await db.cachedTracks.where('[songId+trackFilename]')
    .equals([songId, track.converted_filename]).first();
  if (!row?.audioData?.byteLength || (row.source && row.source !== track.url)) return false;
  if (row.digest) return row.digest === await fingerprint(row.audioData);
  try {
    // Decode older downloads once without needing a network connection.
    const digest = await verifyAudio(row.audioData);
    if (row.id !== undefined) {
      await db.cachedTracks.update(row.id, { digest, source: track.url });
    }
    return true;
  } catch {
    return false;
  }
}

export async function isSongCached(songId: number): Promise<boolean> {
  const song = parseSong(await db.cachedSongs.get(songId));
  if (!song) return false;
  for (const track of song.tracks) {
    if (!(await hasValidTrack(songId, track))) return false;
  }
  return true;
}

/**
 * Get cached song metadata by ID
 */
export async function getCachedSong(songId: number): Promise<CachedSong | undefined> {
  return await db.cachedSongs.get(songId);
}

/**
 * Get cached song metadata by slug
 */
export async function getCachedSongBySlug(slug: string): Promise<CachedSong | undefined> {
  return await db.cachedSongs.where('slug').equals(slug).first();
}

/**
 * Get multiple cached songs by slugs (for offline queue loading)
 * Returns songs that are available in cache, and lists missing slugs
 */
export async function getCachedSongsBySlugs(slugs: string[]): Promise<{
  songs: Song[];
  missingSlugs: string[];
}> {
  const songs: Song[] = [];
  const missingSlugs: string[] = [];

  for (const slug of slugs) {
    const cachedSong = parseSong(await getCachedSongBySlug(slug));
    if (cachedSong) {
      songs.push(cachedSong);
    } else {
      missingSlugs.push(slug);
    }
  }

  return { songs, missingSlugs };
}

/**
 * Cache a complete song with all tracks
 */
export async function cacheSong(
  songId: number,
  slug: string,
  songName: string,
  metadata: any,
  tracks: Array<{ filename: string; url: string; size_mb: number }>
): Promise<void> {
  // Download and cache each track
  for (const track of tracks) {
    const response = await fetch(track.url);
    if (!response.ok) {
      throw new Error(`Failed to download ${track.filename}`);
    }
    
    const arrayBuffer = await response.arrayBuffer();
    
    // Store track in IndexedDB
    await db.cachedTracks.put({
      songId,
      trackFilename: track.filename,
      audioData: arrayBuffer,
      cachedAt: new Date().toISOString(),
    });
  }
  
  // Store song metadata
  await db.cachedSongs.put({
    id: songId,
    slug,
    song_name: songName,
    metadata: JSON.stringify(metadata),
    cached_at: new Date().toISOString(),
    total_size_mb: tracks.reduce((sum, t) => sum + t.size_mb, 0),
  });
}

/**
 * Get a cached track's audio data
 */
export async function getCachedTrack(
  songId: number,
  trackFilename: string
): Promise<ArrayBuffer | null> {
  const track = await db.cachedTracks
    .where('[songId+trackFilename]')
    .equals([songId, trackFilename])
    .first();
  
  return track ? track.audioData : null;
}

/**
 * Get all tracks for a cached song
 */
export async function getCachedSongTracks(songId: number): Promise<CachedTrack[]> {
  return await db.cachedTracks.where('songId').equals(songId).toArray();
}

/**
 * Delete a cached song and all its tracks
 */
export async function deleteCachedSong(songId: number): Promise<void> {
  await db.cachedTracks.where('songId').equals(songId).delete();
  await db.cachedSongs.delete(songId);
}

/**
 * Get total storage used (in MB)
 */
export async function getStorageUsed(): Promise<number> {
  const songs = await db.cachedSongs.toArray();
  return songs.reduce((sum, song) => sum + song.total_size_mb, 0);
}

/**
 * Clear all cached data
 */
export async function clearAllCache(): Promise<void> {
  await db.cachedTracks.clear();
  await db.cachedSongs.clear();
}

/**
 * Save a setlist
 */
export async function saveSetlist(setlist: SetlistData): Promise<void> {
  await db.setlists.put(setlist);
}

/**
 * Get all setlists
 */
export async function getSetlists(): Promise<SetlistData[]> {
  return await db.setlists.toArray();
}

/**
 * Get a single setlist by ID
 */
export async function getSetlist(id: string): Promise<SetlistData | undefined> {
  return await db.setlists.get(id);
}

/**
 * Delete a setlist
 */
export async function deleteSetlist(id: string): Promise<void> {
  await db.setlists.delete(id);
}

/**
 * Validate that all songs in a setlist are fully cached
 */
export async function validateSetlistCache(songIds: number[]): Promise<{
  allCached: boolean;
  cachedSongIds: number[];
  uncachedSongIds: number[];
}> {
  const cachedSongIds: number[] = [];
  const uncachedSongIds: number[] = [];

  for (const songId of songIds) {
    const cached = await isSongCached(songId);
    if (cached) {
      cachedSongIds.push(songId);
    } else {
      uncachedSongIds.push(songId);
    }
  }

  return {
    allCached: uncachedSongIds.length === 0,
    cachedSongIds,
    uncachedSongIds,
  };
}

/**
 * Check storage quota (for iPad storage warnings)
 *
 * CAPACITOR FUTURE: Use Filesystem.stat() to check device storage
 * instead of browser quota. Will need platform detection.
 */
export async function checkStorageQuota(): Promise<{
  available: number;
  used: number;
  quota: number;
  percentUsed: number;
} | null> {
  // Web browser check
  if (navigator.storage && navigator.storage.estimate) {
    const estimate = await navigator.storage.estimate();
    return {
      available: (estimate.quota || 0) - (estimate.usage || 0),
      used: estimate.usage || 0,
      quota: estimate.quota || 0,
      percentUsed: estimate.quota ? (estimate.usage! / estimate.quota) * 100 : 0,
    };
  }

  // TODO Capacitor: Use Filesystem.stat() for device storage
  // import { Filesystem } from '@capacitor/filesystem';
  // const stats = await Filesystem.stat({ ... });

  return null;
}
