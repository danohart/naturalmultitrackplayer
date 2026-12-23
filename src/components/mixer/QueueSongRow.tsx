// src/components/mixer/QueueSongRow.tsx
'use client';

import { Song } from '@/lib/types';
import { useDownloadStore } from '@/store/useDownloadStore';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

interface QueueSongRowProps {
  song: Song;
  index: number;
  isActive: boolean;
  onClick: () => void;
  disabled?: boolean;
  isDraggable?: boolean;
  isEditMode?: boolean;
  onRemove?: () => void;
}

export default function QueueSongRow({
  song,
  index,
  isActive,
  onClick,
  disabled = false,
  isDraggable = true,
  isEditMode = false,
  onRemove,
}: QueueSongRowProps) {
  const cacheStatus = useDownloadStore((state) => state.cacheStatus[song.id]);
  const progress = useDownloadStore((state) => state.progress[song.id]);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: song.id,
    disabled: !isDraggable || disabled || isEditMode,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  // Cache status badge
  const renderCacheBadge = () => {
    if (cacheStatus === 'cached') {
      return (
        <span className="text-emerald-300 text-xs" title="Downloaded">
          ✓ Downloaded
        </span>
      );
    }

    if (cacheStatus === 'downloading') {
      return (
        <span className="text-gray-light text-xs" title={`Downloading ${progress}%`}>
          {progress}%
        </span>
      );
    }

    if (cacheStatus === 'error') {
      return (
        <span className="text-red-300 text-xs" title="Download failed">
          Failed
        </span>
      );
    }

    // not-cached or undefined
    return (
      <span className="text-gray-light text-xs" title="Not downloaded">
        Not downloaded · {song.total_size_mb.toFixed(1)} MB
      </span>
    );
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...(isEditMode ? {} : listeners)}
      className={`select-none flex items-center gap-2 ${isDragging ? 'z-50' : ''}`}
    >
      {/* Remove button (edit mode only) */}
      {isEditMode && (
        <button
          onClick={onRemove}
          className="flex-shrink-0 w-11 h-11 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center transition-colors"
          aria-label={`Remove ${song.song_name} from setlist`}
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      )}

      <button
        onClick={isEditMode ? undefined : onClick}
        disabled={disabled && !isEditMode}
        aria-current={isActive ? 'true' : undefined}
        className={`flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-left disabled:opacity-50 ${
          isActive && !isEditMode
            ? 'bg-secondary/10 text-secondary ring-1 ring-inset ring-secondary/60'
            : 'text-white hover:bg-white/5'
        }`}
      >
        <span className="text-sm tabular-nums">{index + 1}</span>
        <span className="flex min-w-0 flex-col">
          <span className="text-sm font-semibold [overflow-wrap:anywhere]">{song.song_name}</span>
          {!isEditMode && renderCacheBadge()}
        </span>
      </button>
    </div>
  );
}
