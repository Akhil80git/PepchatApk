import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { formatAudioDuration } from '../lib/media';

interface AudioBubbleProps {
  src: string;
  durationSec?: number;
  isMine: boolean;
}

const SPEEDS = [1, 1.5, 2];

export const AudioBubble: React.FC<AudioBubbleProps> = ({ src, durationSec = 0, isMine }) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(durationSec);
  const [speedIdx, setSpeedIdx] = useState(0);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const onTime = () => setCurrent(el.currentTime || 0);
    const onLoaded = () => {
      if (isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
    };
    const onEnded = () => {
      setPlaying(false);
      setCurrent(0);
    };
    el.addEventListener('timeupdate', onTime);
    el.addEventListener('loadedmetadata', onLoaded);
    el.addEventListener('ended', onEnded);
    return () => {
      el.removeEventListener('timeupdate', onTime);
      el.removeEventListener('loadedmetadata', onLoaded);
      el.removeEventListener('ended', onEnded);
    };
  }, []);

  const togglePlay = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      try {
        el.playbackRate = SPEEDS[speedIdx];
        await el.play();
        setPlaying(true);
      } catch {
        setPlaying(false);
      }
    }
  };

  const cycleSpeed = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextIdx = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(nextIdx);
    if (audioRef.current) audioRef.current.playbackRate = SPEEDS[nextIdx];
  };

  const progress = duration > 0 ? Math.min(100, (current / duration) * 100) : 0;

  return (
    <div className="flex items-center gap-2.5 min-w-[210px] sm:min-w-[240px] py-1">
      <audio ref={audioRef} src={src} preload="metadata" />
      <button
        type="button"
        onClick={togglePlay}
        className={`h-9 w-9 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 ${
          isMine
            ? 'bg-white text-teal-700'
            : 'bg-teal-700 text-white'
        }`}
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
      >
        {playing ? (
          <Pause className="h-4 w-4 fill-current" />
        ) : (
          <Play className="h-4 w-4 fill-current ml-0.5" />
        )}
      </button>

      <div className="flex-1 min-w-0 space-y-1">
        <div
          className={`h-1.5 w-full rounded-full overflow-hidden ${
            isMine ? 'bg-teal-900/40' : 'bg-slate-200 dark:bg-slate-700'
          }`}
        >
          <div
            className={`h-full rounded-full transition-[width] duration-100 ${
              isMine ? 'bg-white' : 'bg-teal-600 dark:bg-teal-400'
            }`}
            style={{ width: `${progress}%` }}
          />
        </div>
        <div
          className={`flex items-center justify-between text-[10px] font-mono tabular-nums ${
            isMine ? 'text-teal-100' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <span>{formatAudioDuration(playing ? current : duration || durationSec)}</span>
          <button
            type="button"
            onClick={cycleSpeed}
            className={`px-1.5 py-0.2 rounded font-semibold ${
              isMine
                ? 'bg-teal-800/70 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {SPEEDS[speedIdx]}x
          </button>
        </div>
      </div>
    </div>
  );
};
