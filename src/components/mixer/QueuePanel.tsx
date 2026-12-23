// src/components/mixer/QueuePanel.tsx
'use client';

import { useState, useMemo, useEffect } from 'react';
import { HydratedSetlist } from '@/lib/types';
import { useDownloadStore } from '@/store/useDownloadStore';
import { downloadManager } from '@/lib/storage/downloadManager';
import { QUEUE_ID, reorderQueue, removeFromQueue } from '@/lib/storage/queue';
import QueueSongRow from './QueueSongRow';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';

interface QueuePanelProps {
  queue: HydratedSetlist | null;
  currentIndex: number;
  onSongSelect: (index: number) => void;
  onAddSongs?: () => void;
  onReorder?: () => void;
  isLoading?: boolean;
}

export default function QueuePanel({
  queue,
  currentIndex,
  onSongSelect,
  onAddSongs,
  onReorder,
  isLoading = false,
}: QueuePanelProps) {
  const [isDownloadingAll, setIsDownloadingAll] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);

  const cacheStatus = useDownloadStore((state) => state.cacheStatus);
  const checkMultipleCacheStatus = useDownloadStore(
    (state) => state.checkMultipleCacheStatus
  );

  // Check cache status when queue loads
  useEffect(() => {
    if (queue && queue.songs.length > 0) {
      const songIds = queue.songs.map((s) => s.id);
      checkMultipleCacheStatus(songIds);
    }
    // Exit edit mode when queue becomes empty
    if (queue && queue.songs.length === 0) {
      setIsEditMode(false);
    }
  }, [queue, checkMultipleCacheStatus]);

  // Configure drag sensors for desktop and touch devices
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(TouchSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const notDownloadedSongs = useMemo(
    () => queue?.songs.filter((song) => cacheStatus[song.id] !== 'cached') ?? [],
    [queue, cacheStatus]
  );

  // Handle drag end event
  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;

    if (!over || !queue || active.id === over.id) {
      return;
    }

    const oldIndex = queue.songs.findIndex((s) => s.id === active.id);
    const newIndex = queue.songs.findIndex((s) => s.id === over.id);

    if (oldIndex === -1 || newIndex === -1) {
      return;
    }

    // Reorder array
    const newSongs = [...queue.songs];
    const [movedSong] = newSongs.splice(oldIndex, 1);
    newSongs.splice(newIndex, 0, movedSong);

    const newSlugs = newSongs.map((s) => s.slug);

    try {
      await reorderQueue(newSlugs);
      onReorder?.();
    } catch (error) {
      console.error('Failed to reorder queue:', error);
    }
  };

  // Handle remove song from queue
  const handleRemove = async (songSlug: string) => {
    await removeFromQueue(songSlug);
    onReorder?.();
  };

  // Handle Download All
  const handleDownloadAll = async () => {
    if (notDownloadedSongs.length === 0) {
      return;
    }

    const totalSize = notDownloadedSongs.reduce(
      (sum, s) => sum + s.total_size_mb,
      0
    );

    const confirmed = confirm(
      `Download ${notDownloadedSongs.length} song(s) for offline use? (${totalSize.toFixed(1)} MB)`
    );

    if (!confirmed) {
      return;
    }

    setIsDownloadingAll(true);

    try {
      await downloadManager.downloadMultipleSongs(notDownloadedSongs);
      console.log('All songs downloaded successfully');
    } catch (error) {
      console.error('Download failed:', error);
      alert('Some downloads failed. Please try again.');
    } finally {
      setIsDownloadingAll(false);
    }
  };

  if (!queue) {
    return <p className="p-4 text-gray-light">No setlist loaded.</p>;
  }

  return (
    <div className="flex min-h-64 flex-1 flex-col border-t border-white/15">
      <div className="flex min-h-14 items-center gap-2 px-4">
        <h2 className="flex-1 truncate text-lg font-semibold">
          {queue.id === QUEUE_ID ? 'Setlist' : queue.name}
        </h2>
        {queue.songs.length > 0 && (
          <button
            onClick={() => setIsEditMode((v) => !v)}
            className="min-h-11 min-w-11 text-sm text-gray-light hover:text-white"
          >
            {isEditMode ? 'Done' : 'Edit'}
          </button>
        )}
        {onAddSongs && (
          <button
            onClick={onAddSongs}
            className="min-h-11 rounded-lg bg-secondary px-3 text-sm font-semibold text-primary"
          >
            + Add Songs
          </button>
        )}
      </div>
      {notDownloadedSongs.length > 0 && (
        <button
          onClick={handleDownloadAll}
          disabled={isDownloadingAll}
          className="mx-4 mb-2 min-h-11 rounded-lg border border-secondary/50 text-sm font-semibold text-secondary disabled:opacity-50"
        >
          {isDownloadingAll ? 'Downloading…' : 'Download Setlist'}
        </button>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-3">
        {queue.songs.length === 0 && (
          <p className="py-4 text-center text-sm text-gray-light">Your setlist is empty.</p>
        )}
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={queue.songs.map((s) => s.id)}
            strategy={verticalListSortingStrategy}
          >
            {queue.songs.map((song, index) => (
              <QueueSongRow
                key={song.id}
                song={song}
                index={index}
                isActive={index === currentIndex}
                onClick={() => onSongSelect(index)}
                disabled={isLoading && index !== currentIndex}
                isDraggable={!isLoading}
                isEditMode={isEditMode}
                onRemove={() => handleRemove(song.slug)}
              />
            ))}
          </SortableContext>
        </DndContext>
      </div>

      {/* Navigation buttons */}
      <div className="flex gap-2 px-4 py-3">
        <button
          onClick={() => onSongSelect(currentIndex - 1)}
          disabled={isLoading || currentIndex === 0}
          className="flex-1 min-h-11 bg-white/10 hover:bg-white/20 disabled:opacity-50 disabled:cursor-not-allowed text-white py-2 rounded-lg text-sm font-medium transition-colors"
        >
          Previous
        </button>
        <button
          onClick={() => onSongSelect(currentIndex + 1)}
          disabled={isLoading || currentIndex >= queue.songs.length - 1}
          className="flex-1 min-h-11 bg-white/10 hover:bg-white/20 disabled:opacity-50 disabled:cursor-not-allowed text-white py-2 rounded-lg text-sm font-medium transition-colors"
        >
          Next
        </button>
      </div>

      {/* Missing songs warning */}
      {queue.missingSlugs.length > 0 && (
        <div className="px-4 pb-4">
          <p className="text-xs text-yellow-500">
            {queue.missingSlugs.length} song
            {queue.missingSlugs.length !== 1 ? 's' : ''} unavailable
          </p>
        </div>
      )}
    </div>
  );
}
