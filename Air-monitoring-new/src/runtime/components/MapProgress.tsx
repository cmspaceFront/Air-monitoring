/** @jsx jsx */
import React, { useRef, useState, useCallback, useEffect } from 'react';
import { jsx } from 'jimu-core';
import './MapProgress.css';

interface MapProgressProps {
  progress: number;
  onProgressChange?: (value: number) => void;
  onPlayPause?: () => void;
  windEnabled?: boolean;
}

const MapProgress = ({ progress, onProgressChange, onPlayPause, windEnabled = false }: MapProgressProps) => {
  const [isDragging, setIsDragging] = useState(false);
  const [hasMoved, setHasMoved] = useState(false);
  const [buttonLeft, setButtonLeft] = useState(0);
  const justFinishedDragging = useRef(false);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const playButtonRef = useRef<HTMLButtonElement>(null);

  const updateProgress = useCallback((e: MouseEvent | React.MouseEvent<HTMLElement>) => {
    if (!progressBarRef.current) return;

    const rect = progressBarRef.current.getBoundingClientRect();
    const buttonWidth = 32;
    const buttonHalfWidth = buttonWidth / 2;

    const x = e.clientX - rect.left;

    const minX = buttonHalfWidth;
    const maxX = rect.width - buttonHalfWidth;
    const clampedX = Math.max(minX, Math.min(maxX, x));

    setButtonLeft(clampedX);

    const percentage = ((clampedX - buttonHalfWidth) / (rect.width - buttonWidth)) * 100;
    const finalPercentage = Math.max(0, Math.min(100, percentage));

    if (onProgressChange) {
      onProgressChange(Math.round(finalPercentage * 100) / 100);
    }
  }, [onProgressChange]);

  // Update button position when progress changes externally (only when not dragging)
  useEffect(() => {
    if (!progressBarRef.current || isDragging || justFinishedDragging.current) {
      // Reset the flag after a short delay
      if (justFinishedDragging.current) {
        setTimeout(() => {
          justFinishedDragging.current = false;
        }, 50);
      }
      return;
    }

    const rect = progressBarRef.current.getBoundingClientRect();
    const buttonWidth = 32;
    const buttonHalfWidth = buttonWidth / 2;

    // Calculate button position from percentage
    // Button center should be at progress% of the bar width
    const buttonCenter = (progress / 100) * rect.width;

    // Only update if the calculated position is significantly different from current
    // This prevents unnecessary updates and position jumps
    const currentCenter = buttonLeft;
    const diff = Math.abs(buttonCenter - currentCenter);
    if (diff > 0.5) { // Only update if difference is more than 0.5px
      setButtonLeft(buttonCenter);
    }
  }, [progress, isDragging, buttonLeft]);

  const handleBarMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    // Check if click is on play button
    if (playButtonRef.current && (e.target === playButtonRef.current || playButtonRef.current.contains(e.target as Node))) {
      return; // Let button handle it
    }
    e.preventDefault();
    setIsDragging(true);
    setHasMoved(false);
    updateProgress(e);
  }, [updateProgress]);

  const handlePlayButtonMouseDown = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
    setHasMoved(false);
    // Update progress immediately when clicking on button
    updateProgress(e);
  }, [updateProgress]);

  const handlePlayButtonClick = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    // Only trigger play/pause if we didn't drag (no mouse movement)
    if (!hasMoved && onPlayPause) {
      onPlayPause();
    }
  }, [hasMoved, onPlayPause]);

  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (isDragging && progressBarRef.current) {
      e.preventDefault();
      setHasMoved(true);
      updateProgress(e);
    }
  }, [isDragging, updateProgress]);

  const handleMouseUp = useCallback(() => {
    if (isDragging) {
      // Mark that we just finished dragging to prevent position recalculation
      justFinishedDragging.current = true;

      // Final update to ensure progress is synced
      if (progressBarRef.current && onProgressChange) {
        const rect = progressBarRef.current.getBoundingClientRect();
        const buttonWidth = 32;
        const buttonHalfWidth = buttonWidth / 2;
        const currentCenter = buttonLeft;
        const percentage = ((currentCenter - buttonHalfWidth) / (rect.width - buttonWidth)) * 100;
        const finalPercentage = Math.max(0, Math.min(100, percentage));
        onProgressChange(Math.round(finalPercentage * 100) / 100);
      }
    }
    setIsDragging(false);
    // Reset hasMoved after a short delay to allow click event to fire
    setTimeout(() => {
      setHasMoved(false);
    }, 100);
  }, [isDragging, buttonLeft, onProgressChange]);

  // Add event listeners for mouse move and up
  useEffect(() => {
    if (isDragging) {
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
      return () => {
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };
    }
  }, [isDragging, handleMouseMove, handleMouseUp]);

  return (
    <div
      className={`map-progress-wrapper ${windEnabled ? 'has-wind-below' : ''}`}
    >
      <div className="map-progress">
        <div
          ref={progressBarRef}
          className="progress-bar"
          onMouseDown={handleBarMouseDown}
        >
          <div
            className="progress-fill"
            style={{
              width: `${progress}%`,
              transition: isDragging ? 'none' : 'width 0.1s ease-out'
            }}
          >
            {progress >= 35 && (
              <span className="progress-text">{Math.round(progress)}%</span>
            )}
          </div>
          {progress < 35 && (
            <span
              className="progress-text progress-text-right"
              style={{ left: `calc(${progress}% + 50px)` }}
            >
              {Math.round(progress)}%
            </span>
          )}
        </div>
        <button
          ref={playButtonRef}
          className="play-btn"
          style={{
            left: `${buttonLeft}px`,
            transition: isDragging ? 'none' : 'left 0.1s ease-out'
          }}
          onMouseDown={handlePlayButtonMouseDown}
          onClick={handlePlayButtonClick}
        >
          <div className="play-btn-indicator" />
          <div className="play-btn-indicator play-btn-indicator-second" />
        </button>
      </div>
    </div>
  );
};

export default MapProgress;









