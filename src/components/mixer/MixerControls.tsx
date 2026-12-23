// src/components/mixer/MixerControls.tsx
'use client';

import { Track } from '@/lib/types';

interface MixerControlsProps {
  tracks: Track[];
  trackStates: Record<string, { volume: number; muted: boolean; solo: boolean }>;
  onVolumeChange: (trackFilename: string, volume: number) => void;
  onMuteToggle: (trackFilename: string) => void;
  onSoloToggle: (trackFilename: string) => void;
  disabled: boolean;
}

export default function MixerControls({
  tracks,
  trackStates,
  onVolumeChange,
  onMuteToggle,
  onSoloToggle,
  disabled,
}: MixerControlsProps) {
  const renderTrack = (track: Track) => {
    const state = trackStates[track.converted_filename] || { volume: 1, muted: false, solo: false };
    const volumePercent = Math.round(state.volume * 100);

    return (
      <div
        key={track.converted_filename}
        className="flex min-w-0 flex-col items-center gap-2 rounded-xl border border-white/10 bg-primary px-1.5 py-2"
      >
        <h3 className="flex min-h-10 items-center text-center text-sm font-semibold leading-tight [overflow-wrap:anywhere]">
          {track.display_name}
        </h3>
        <div className="relative flex w-full flex-1 justify-center rounded-lg focus-within:ring-2 focus-within:ring-white">
          <div className="relative w-5 overflow-hidden rounded-full bg-[#0d172d]">
            <div
              className={`absolute bottom-0 w-full rounded-full ${state.muted ? 'bg-rose-400' : 'bg-secondary'}`}
              style={{ height: `${volumePercent}%` }}
          />
          </div>
          <div
            className="pointer-events-none absolute w-11 rounded border border-black/20 bg-white py-2 shadow-md"
            style={{ bottom: `calc(${volumePercent}% - ${volumePercent * 0.2}px)` }}
          >
            <div className="mx-auto h-0.5 w-6 bg-primary" />
          </div>
          <input
            aria-label={`${track.display_name} volume`}
            aria-valuetext={`${volumePercent}%`}
            type="range"
            min="0"
            max="100"
            value={volumePercent}
            onChange={(e) => onVolumeChange(track.converted_filename, parseInt(e.target.value) / 100)}
            disabled={disabled}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
            style={{ writingMode: 'vertical-lr', direction: 'rtl' } as React.CSSProperties}
          />
        </div>
        <span className="text-sm font-medium tabular-nums text-gray-light">{volumePercent}%</span>
        <div className="grid w-full grid-cols-2 gap-1">
          <button
            aria-label={`Mute ${track.display_name}`}
            aria-pressed={state.muted}
            onClick={() => onMuteToggle(track.converted_filename)}
            disabled={disabled}
            className="min-h-11 rounded-md bg-white/10 text-xs font-semibold aria-pressed:bg-red-700 disabled:opacity-50"
          >
            Mute
          </button>
          <button
            aria-label={`Solo ${track.display_name}`}
            aria-pressed={state.solo}
            onClick={() => onSoloToggle(track.converted_filename)}
            disabled={disabled}
            className="min-h-11 rounded-md bg-white/10 text-xs font-semibold aria-pressed:bg-secondary aria-pressed:text-primary disabled:opacity-50"
          >
            Solo
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="grid h-full min-h-0 auto-rows-[minmax(240px,1fr)] grid-cols-2 gap-2 overflow-y-auto p-2 min-[640px]:grid-cols-3 min-[760px]:grid-cols-4 min-[980px]:grid-cols-6">
      {tracks.map(renderTrack)}
    </div>
  );
}
