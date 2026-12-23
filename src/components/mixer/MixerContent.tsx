// src/components/mixer/MixerContent.tsx
'use client';

import { useState, useEffect, useCallback } from 'react';
import { Pause, Play, Square } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { resolveSetlist } from '@/lib/api/wordpress';
import { isSongCached, getSetlist } from '@/lib/storage/db';
import { getOrCreateQueue, QUEUE_ID } from '@/lib/storage/queue';
import { getAudioEngine } from '@/lib/audio/engine';
import { Song, HydratedSetlist } from '@/lib/types';
import MixerControls from '@/components/mixer/MixerControls';
import QueuePanel from '@/components/mixer/QueuePanel';
import AddSongsDrawer from '@/components/mixer/AddSongsDrawer';
import { useDownloadStore } from '@/store/useDownloadStore';

type LoadingState = 'idle' | 'checking-cache' | 'loading-audio' | 'ready' | 'error';

export default function MixerContent() {
  const searchParams = useSearchParams();
  const songSlug = searchParams.get('song');
  const setlistId = searchParams.get('setlist');
  const [revision, refresh] = useState(0);

  const [song, setSong] = useState<Song | null>(null);
  const [currentSetlist, setCurrentSetlist] = useState<HydratedSetlist | null>(null);
  const currentSetlistIndex = currentSetlist?.songs.findIndex(s => s.slug === song?.slug) ?? -1;
  const downloaded = useDownloadStore(state => song && state.cacheStatus[song.id] === 'cached');
  const [loadingState, setLoadingState] = useState<LoadingState>('checking-cache');
  const [loadingMessage, setLoadingMessage] = useState('Initializing...');
  const [error, setError] = useState<string | null>(null);

  const [showAddDrawer, setShowAddDrawer] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isStreaming, setIsStreaming] = useState(false);

  const [trackStates, setTrackStates] = useState<Record<string, { volume: number; muted: boolean; solo: boolean }>>({});

  useEffect(() => {
    let cancelled = false;
    async function openSetlist() {
      const saved = setlistId && await getSetlist(setlistId);
      const list = saved || await getOrCreateQueue();
      const result = await resolveSetlist(list.songSlugs, false);
      if (cancelled) return;
      setCurrentSetlist({ ...list, ...result });
      // Missing titles may need the network. Never wait for it to start a local song.
      if (result.missingSlugs.length && navigator.onLine) {
        resolveSetlist(list.songSlugs).then(full => {
          if (!cancelled) setCurrentSetlist({ ...list, ...full });
        }).catch(() => { /* Keep the available rows. */ });
      }
      if (revision) return; // Editing a list must not interrupt live audio.

      let first = result.songs.find(item => item.slug === songSlug);
      if (songSlug && !first) first = (await resolveSetlist([songSlug])).songs[0];
      if (!first) {
        for (const item of result.songs) {
          if (await isSongCached(item.id)) {
            first = item;
            break;
          }
        }
      }
      if (cancelled) return;
      if (first) setSong(first);
      else setLoadingState('idle');
    }

    openSetlist().catch(() => {
      if (cancelled) return;
      setLoadingState('error');
      setError('Could not open this setlist. Check device storage and reopen the app.');
    });
    return () => { cancelled = true; };
  }, [setlistId, songSlug, revision]);

  useEffect(() => {
    if (!song) return;
    const controller = new AbortController();
    const { signal } = controller;
    const engine = getAudioEngine();

    async function prepare(item: Song) {
      setError(null);
      setIsStreaming(false);
      setDuration(0);
      setLoadingState('checking-cache');
      setLoadingMessage('Checking download…');
      setTrackStates(Object.fromEntries(item.tracks.map(track => [
        track.converted_filename, { volume: 1, muted: false, solo: false },
      ])));
      const local = await isSongCached(item.id);
      if (signal.aborted) return;
      setLoadingState('loading-audio');
      setLoadingMessage('Preparing song…');
      if (local) {
        await engine.loadSong(item.id, item.tracks, signal);
      } else {
        if (!navigator.onLine) throw new Error('Offline');
        setIsStreaming(true);
        await engine.loadSongFromUrls(item.id, item.tracks, signal);
      }
      if (!signal.aborted) {
        setDuration(engine.getDuration());
        setLoadingState('ready');
      }
    }

    prepare(song).catch(() => {
      if (signal.aborted) return;
      setLoadingState('error');
      setIsStreaming(false);
      setError('This song could not load. Choose another song or reconnect and download the setlist.');
    });
    return () => {
      controller.abort();
      engine.stop();
    };
  }, [song]);

  useEffect(() => {
    if (!isPlaying) return;

    const interval = setInterval(() => {
      const engine = getAudioEngine();
      setCurrentTime(engine.getCurrentTime());
    }, 100);

    return () => clearInterval(interval);
  }, [isPlaying]);

  const handlePlay = useCallback(() => {
    const engine = getAudioEngine();
    engine.play();
    setIsPlaying(true);
  }, []);

  const handlePause = useCallback(() => {
    const engine = getAudioEngine();
    engine.pause();
    setIsPlaying(false);
  }, []);

  const handleStop = useCallback(() => {
    const engine = getAudioEngine();
    engine.stop();
    setIsPlaying(false);
    setCurrentTime(0);
  }, []);

  const handleBackToLibrary = useCallback(() => {
    const engine = getAudioEngine();
    engine.stop();
    setIsPlaying(false);
    setCurrentTime(0);
    location.assign('/library');
  }, []);

  const handleSeek = useCallback((time: number) => {
    const engine = getAudioEngine();
    engine.seek(time);
    setCurrentTime(time);
  }, []);

  const handleVolumeChange = useCallback((trackFilename: string, volume: number) => {
    const engine = getAudioEngine();
    engine.setTrackVolume(trackFilename, volume);

    setTrackStates((prev) => ({
      ...prev,
      [trackFilename]: { ...prev[trackFilename], volume },
    }));
  }, []);

  const handleMuteToggle = useCallback((trackFilename: string) => {
    const currentState = trackStates[trackFilename];
    const currentMuted = currentState?.muted || false;
    const newMuted = !currentMuted;

    const engine = getAudioEngine();
    const newStates = { ...trackStates };

    // If turning on mute, turn off solo for this track
    if (newMuted && currentState?.solo) {
      newStates[trackFilename] = {
        ...currentState,
        muted: true,
        solo: false,
      };
    } else {
      newStates[trackFilename] = {
        ...currentState,
        muted: newMuted,
      };
    }

    // Recalculate audio muting based on solo/mute states
    const soloedTracks = Object.entries(newStates).filter(([, s]) => s.solo);
    const hasSoloedTracks = soloedTracks.length > 0;

    Object.entries(newStates).forEach(([filename, state]) => {
      // Track is audio-muted if: manually muted OR (has soloed tracks AND this isn't one)
      const shouldMute = state.muted || (hasSoloedTracks && !state.solo);
      engine.setTrackMuted(filename, shouldMute);
    });

    setTrackStates(newStates);
  }, [trackStates]);

  const handleSoloToggle = useCallback((trackFilename: string) => {
    const currentState = trackStates[trackFilename];
    const currentSolo = currentState?.solo || false;
    const newSolo = !currentSolo;

    const engine = getAudioEngine();
    const newStates = { ...trackStates };

    // If turning on solo, turn off mute for this track
    if (newSolo && currentState?.muted) {
      newStates[trackFilename] = {
        ...currentState,
        solo: true,
        muted: false,
      };
    } else {
      newStates[trackFilename] = {
        ...currentState,
        solo: newSolo,
      };
    }

    // Recalculate audio muting based on solo/mute states
    const soloedTracks = Object.entries(newStates).filter(([, s]) => s.solo);
    const hasSoloedTracks = soloedTracks.length > 0;

    Object.entries(newStates).forEach(([filename, state]) => {
      // Track is audio-muted if: manually muted OR (has soloed tracks AND this isn't one)
      const shouldMute = state.muted || (hasSoloedTracks && !state.solo);
      engine.setTrackMuted(filename, shouldMute);
    });

    setTrackStates(newStates);
  }, [trackStates]);

  const handleReset = useCallback(() => {
    const engine = getAudioEngine();
    const newStates = { ...trackStates };

    Object.keys(newStates).forEach((filename) => {
      engine.setTrackVolume(filename, 1);
      engine.setTrackMuted(filename, false);
      newStates[filename] = {
        volume: 1,
        muted: false,
        solo: false,
      };
    });

    setTrackStates(newStates);
  }, [trackStates]);

  const handleSetlistSongSelect = useCallback((index: number) => {
    if (!currentSetlist || index < 0 || index >= currentSetlist.songs.length) return;

    // Stop current playback
    const engine = getAudioEngine();
    engine.stop();
    setIsPlaying(false);
    setCurrentTime(0);

    // No App Router request when switching songs during a service.
    setLoadingState('checking-cache');
    setSong({ ...currentSetlist.songs[index] });
  }, [currentSetlist]);

  const busy = loadingState === 'checking-cache' || loadingState === 'loading-audio';
  const isLoading = loadingState !== 'ready';

  return (
    <div className="h-dvh bg-[#0e1931] text-white flex flex-col min-[640px]:flex-row overflow-hidden">
      {/* Left Panel - Track Mixer */}
      <div className="flex-1 flex flex-col min-h-0 min-w-0 relative">
        {song && (
          <MixerControls
            tracks={song.tracks}
            trackStates={trackStates}
            onVolumeChange={handleVolumeChange}
            onMuteToggle={handleMuteToggle}
            onSoloToggle={handleSoloToggle}
            disabled={isLoading}
          />
        )}

        {isLoading && (
          <div role="status" className="absolute inset-0 bg-primary/90 flex items-center justify-center p-6 text-center">
            {busy ? loadingMessage : error || 'Choose a song or add songs to your setlist.'}
          </div>
        )}
      </div>

      {/* Song and playback controls */}
      <div className="relative flex h-[55%] min-h-0 flex-col overflow-y-auto border-l border-white/10 bg-[#152441] min-[640px]:h-full min-[640px]:w-[clamp(280px,31vw,370px)] min-[640px]:shrink-0">
        {/* Song Info */}
        <div className="px-4 py-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1 min-w-0">
              <h1 className="text-xl font-bold [overflow-wrap:anywhere] text-gray-lightest leading-tight">
                {song?.song_name || 'Natural Mixer'}
              </h1>
              {song && (
                <div className="text-sm text-gray-light mt-2 flex flex-wrap gap-x-3 gap-y-1">
                  {song.bpm && <span>{song.bpm} BPM</span>}
                  {song.key && <span>Key: {song.key}</span>}
                  {song.time_signature && <span>{song.time_signature}</span>}
                </div>
              )}
              {isStreaming && !downloaded && (
                <div className="text-xs text-yellow-500 mt-2 flex items-center gap-1">
                  Streaming · Internet required
                </div>
              )}
              {busy && (
                <div className="text-xs text-secondary mt-2 flex items-center gap-2">
                  <div className="w-3 h-3 border-2 border-secondary border-t-transparent rounded-full animate-spin"></div>
                  Loading track data...
                </div>
              )}
            </div>
            <button
              onClick={handleBackToLibrary}
              className="flex-shrink-0 p-3 rounded-lg bg-white/10 hover:bg-white/20 transition-colors"
              aria-label="Back to library"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Transport Controls */}
        <div className="px-4">
          {/* Progress Bar */}
          <div className="mb-2">
            <input
              disabled={isLoading}
              type="range"
              aria-label="Song position"
              min="0"
              max={duration || 100}
              value={currentTime}
              onChange={(e) => handleSeek(parseFloat(e.target.value))}
              className="block w-full h-11 cursor-pointer accent-secondary"
            />
            <div className="flex justify-between text-sm text-gray-light tabular-nums">
              <span>{formatTime(currentTime)}</span>
              <span>{formatTime(duration)}</span>
            </div>
          </div>

          <div className="grid grid-cols-[3fr_2fr] gap-2">
            <button
              onClick={isPlaying ? handlePause : handlePlay}
              disabled={isLoading}
              className={`flex min-h-14 items-center justify-center gap-2 rounded-lg text-lg font-bold disabled:opacity-50 ${isPlaying ? 'bg-red-700' : 'bg-emerald-400 text-primary'}`}
            >
              {isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <button
              onClick={handleStop}
              disabled={isLoading}
              className="flex items-center justify-center gap-2 rounded-lg bg-white/10 font-semibold disabled:opacity-50"
            >
              <Square size={18} fill="currentColor" />
              Stop
            </button>
          </div>
          <button
            onClick={handleReset}
            disabled={isLoading}
            className="mx-auto block min-h-11 px-4 text-sm font-medium text-gray-light hover:text-white disabled:opacity-50"
          >
            Reset Mixer
          </button>
        </div>

        {/* Queue Panel */}
        <QueuePanel
          queue={currentSetlist}
          currentIndex={currentSetlistIndex}
          onSongSelect={handleSetlistSongSelect}
          onAddSongs={currentSetlist?.id === QUEUE_ID ? () => setShowAddDrawer(true) : undefined}
          onReorder={() => refresh(value => value + 1)}
          isLoading={busy}
        />

        {/* Add Songs Drawer - overlays the right panel */}
        <AddSongsDrawer
          isOpen={showAddDrawer}
          onClose={() => setShowAddDrawer(false)}
          currentQueueSlugs={currentSetlist?.songs.map((s) => s.slug) ?? []}
          onSongAdded={() => refresh(value => value + 1)}
        />
      </div>
    </div>
  );
}

// Helper function for time formatting
function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
