/** @jsx jsx */
import { jsx } from 'jimu-core'
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import './DownloadToast.css'

export type DownloadToastKind = 'success' | 'error'

export interface DownloadToastProps {
  kind: DownloadToastKind
  filename?: string
  title: string
  subtitle?: string
  onDismiss: () => void
  /** ms */
  autoHideMs?: number
}

const DownloadToast = ({
  kind,
  filename,
  title,
  subtitle,
  onDismiss,
  autoHideMs = 6200,
}: DownloadToastProps) => {
  useEffect(() => {
    const t = window.setTimeout(onDismiss, autoHideMs)
    return () => window.clearTimeout(t)
  }, [onDismiss, autoHideMs])

  const mount = typeof document !== 'undefined' ? document.body : null
  if (!mount) return null

  return createPortal(
    <div
      className={`download-toast download-toast--${kind}`}
      role="status"
      aria-live="polite"
    >
      <button type="button" className="download-toast-close" onClick={onDismiss} aria-label="×">
        ×
      </button>
      <div className="download-toast-icon" aria-hidden>
        {kind === 'success' ? (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
            <path d="M8 12l3 3 5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
            <path d="M9 9l6 6M15 9l-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        )}
      </div>
      <div className="download-toast-text">
        <div className="download-toast-title">{title}</div>
        {filename ? <div className="download-toast-filename">{filename}</div> : null}
        {subtitle ? <div className="download-toast-sub">{subtitle}</div> : null}
      </div>
    </div>,
    mount
  )
}

export default DownloadToast
