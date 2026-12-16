// LanguageSelector.tsx
/** @jsx jsx */
import { jsx } from 'jimu-core'
import { useState, useEffect, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useLocale, getCurrentLocale, LOCALE_STORAGE_KEY } from '../hooks/useLocale'
import tickCheckIcon from '../assets/Tick & Check.svg'
import './LanguageSelector.css'

interface LanguageSelectorProps {
  selectedColor?: string
}

type LocaleValue = 'uz-Latn' | 'uz-Cyrl' | 'ru' | 'en'

const LOCALE_ITEMS: Array<{ value: LocaleValue; label: string }> = [
  { value: 'uz-Latn', label: 'UZ' },
  { value: 'uz-Cyrl', label: 'УЗ' },
  { value: 'ru', label: 'РУ' },
  { value: 'en', label: 'EN' }
]

function darkenHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '')
  const num = parseInt(clean, 16)
  const r = Math.max(0, Math.floor((num >> 16) * (1 - factor)))
  const g = Math.max(0, Math.floor(((num >> 8) & 0x00ff) * (1 - factor)))
  const b = Math.max(0, Math.floor((num & 0x0000ff) * (1 - factor)))
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`
}

const LanguageSelector = ({ selectedColor }: LanguageSelectorProps) => {
  const { locale, t } = useLocale()
  const [isOpen, setIsOpen] = useState(false)
  const [currentLocale, setCurrentLocale] = useState<string>(getCurrentLocale())

  const dropdownRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  const [dropdownPosition, setDropdownPosition] = useState<{
    top: number
    left?: number
    right?: number
  } | null>(null)

  const localeMap = useMemo(() => {
    const m = new Map<string, { value: string; label: string }>()
    LOCALE_ITEMS.forEach((it) => m.set(it.value, it))
    return m
  }, [])

  useEffect(() => {
    setCurrentLocale(locale)
  }, [locale])

  useEffect(() => {
    if (isOpen && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect()
      setDropdownPosition({
        top: rect.top,
        right: window.innerWidth - rect.left + 8
      })
    } else {
      setDropdownPosition(null)
    }
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(target) &&
        buttonRef.current &&
        !buttonRef.current.contains(target)
      ) {
        setIsOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside, true)
    return () => document.removeEventListener('mousedown', handleClickOutside, true)
  }, [isOpen])

  const handleLocaleChange = (nextLocale: string) => {
    localStorage.setItem(LOCALE_STORAGE_KEY, nextLocale)
    setCurrentLocale(nextLocale)
    setIsOpen(false)
    window.dispatchEvent(new Event('storage'))
  }

  const safeCurrentLabel = localeMap.get(currentLocale)?.label || 'РУ'

  const renderFlag = (loc: string) => {
    if (loc === 'uz-Latn' || loc === 'uz-Cyrl') {
      return (
        <svg
          className="language-flag-icon"
          width="20"
          height="20"
          viewBox="0 0 513 357.071"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          shapeRendering="geometricPrecision"
          textRendering="geometricPrecision"
          imageRendering="optimizeQuality"
          fillRule="evenodd"
          clipRule="evenodd"
          aria-hidden="true"
        >
          <path fill="#1EB53A" fillRule="nonzero" d="M28.477.32h456.044c15.488 0 28.159 12.672 28.159 28.16v300.111c0 15.488-12.671 28.16-28.159 28.16H28.477c-15.486 0-28.157-12.672-28.157-28.16V28.48C.32 12.992 12.991.32 28.477.32z" />
          <path fill="#0099B5" fillRule="nonzero" d="M512.68 178.536H.32V28.48C.32 12.992 12.991.32 28.477.32h456.044c15.488 0 28.159 12.672 28.159 28.16v150.056z" />
          <path fill="#CE1126" fillRule="nonzero" d="M.32 114.377h512.36v128.317H.32z" />
          <path fill="#fff" fillRule="nonzero" d="M.32 121.505h512.36v114.06H.32z" />
          <path
            fill="#fff"
            d="M96.068 14.574c2.429 0 4.81.206 7.129.596-20.218 3.398-35.644 20.998-35.644 42.177 0 21.178 15.426 38.778 35.644 42.176-2.319.39-4.7.596-7.129.596-23.607 0-42.772-19.165-42.772-42.772 0-23.608 19.165-42.773 42.772-42.773zm94.1 68.437l-1.921 5.91h-6.216l5.029 3.654-1.92 5.911 5.028-3.654 5.028 3.654-1.921-5.911 5.029-3.654h-6.216l-1.92-5.91zm-39.247-18.743l1.921-5.911-5.028-3.654h6.215l1.92-5.911 1.921 5.911h6.216l-5.029 3.654 1.92 5.911-5.028-3.654-5.028 3.654zm0 34.218l1.921-5.911-5.028-3.654h6.215l1.92-5.91 1.921 5.91h6.216l-5.029 3.654 1.92 5.911-5.028-3.654-5.028 3.654zm-34.217 0l1.92-5.911-5.028-3.654h6.216l1.919-5.91 1.921 5.91h6.216l-5.029 3.654 1.92 5.911-5.027-3.654-5.028 3.654z"
          />
          <path fill="#CCC" fillRule="nonzero" d="M28.48 0h456.04c7.833 0 14.953 3.204 20.115 8.365C509.796 13.527 513 20.647 513 28.479v300.112c0 7.832-3.204 14.953-8.365 20.115-5.162 5.161-12.282 8.365-20.115 8.365H28.48c-7.833 0-14.953-3.204-20.115-8.365C3.204 343.544.641 336.423.641 328.591V28.479c0-7.832 3.204-14.952 8.365-20.114C13.527 3.204 20.647 0 28.48 0zm456.04.641H28.48c-7.656 0-14.616 3.132-19.661 8.178C3.773 13.864.641 20.824.641 28.479v300.112c0 7.656 3.132 14.616 8.178 19.661 5.045 5.046 12.005 8.178 19.661 8.178h456.04c7.656 0 14.616-3.132 19.661-8.178 5.046-5.045 8.178-12.005 8.178-19.661V28.479c0-7.655-3.132-14.615-8.178-19.66C499.136 3.773 492.176.641 484.52.641z" />
        </svg>
      )
    }

    if (loc === 'en') {
      return (
        <svg
          className="language-flag-icon"
          width="20"
          height="20"
          viewBox="0 0 60 40"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <rect width="60" height="40" fill="#012169" />
          <path d="M0 0 L60 40 M60 0 L0 40" stroke="#FFFFFF" strokeWidth="8" />
          <path d="M0 0 L60 40 M60 0 L0 40" stroke="#C8102E" strokeWidth="4" />
          <path d="M30 0 V40 M0 20 H60" stroke="#FFFFFF" strokeWidth="12" />
          <path d="M30 0 V40 M0 20 H60" stroke="#C8102E" strokeWidth="6" />
        </svg>
      )
    }

    if (loc === 'ru') {
      return (
        <svg
          className="language-flag-icon"
          width="20"
          height="20"
          viewBox="0 0 55.32 38.52"
          xmlns="http://www.w3.org/2000/svg"
          xmlSpace="preserve"
          aria-hidden="true"
        >
          <style type="text/css">
            {`.st0{fill:#FFFFFF;} .st1{fill:#D52B1E;} .st2{fill:#0039A6;} .st3{fill:none;stroke:#CCCCCC;stroke-width:0.1199;stroke-miterlimit:2.6131;}`}
          </style>
          <g>
            <path className="st0" d="M3.09,0.06h49.13c1.67,0,3.03,1.36,3.03,3.03v16.17H0.06V3.09C0.06,1.42,1.42,0.06,3.09,0.06L3.09,0.06z" />
            <path className="st1" d="M0.06,19.26h55.2v16.17c0,1.67-1.36,3.03-3.03,3.03H3.09c-1.67,0-3.03-1.37-3.03-3.03V19.26L0.06,19.26z" />
            <polygon className="st2" points="0.06,12.86 55.26,12.86 55.26,25.66 0.06,25.66 0.06,12.86" />
            <path className="st3" d="M3.09,0.06h49.13c1.67,0,3.03,1.36,3.03,3.03v32.33c0,1.67-1.36,3.03-3.03,3.03H3.09 c-1.67,0-3.03-1.37-3.03-3.03V3.09C0.06,1.42,1.42,0.06,3.09,0.06L3.09,0.06z" />
          </g>
        </svg>
      )
    }

    return null
  }

  return (
    <div className="language-selector">
      <button
        ref={buttonRef}
        className={`language-dropdown-toggle ${isOpen ? 'open' : ''}`}
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        aria-haspopup="true"
        aria-label={t('buttons.languageSelector')}
        title={t('buttons.languageSelector')}
        type="button"
      >
        <div className="language-toggle-content">
          {renderFlag(currentLocale)}
          <span className="language-label">{safeCurrentLabel}</span>
        </div>
      </button>

      {isOpen &&
        dropdownPosition &&
        createPortal(
          <div
            className="language-dropdown-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsOpen(false)
            }}
          >
            <div
              ref={dropdownRef}
              className="language-dropdown-menu"
              style={{
                position: 'fixed',
                top: `${dropdownPosition.top}px`,
                ...(dropdownPosition.left !== undefined ? { left: `${dropdownPosition.left}px` } : {}),
                ...(dropdownPosition.right !== undefined ? { right: `${dropdownPosition.right}px` } : {})
              }}
              onClick={(e) => e.stopPropagation()}
              role="listbox"
              aria-label={t('buttons.languageSelector')}
            >
              {LOCALE_ITEMS.map((it) => {
                const isSelected = currentLocale === it.value

                return (
                  <div
                    key={it.value}
                    className={`language-dropdown-item ${isSelected ? 'selected' : ''}`}
                    style={
                      isSelected && selectedColor
                        ? { background: selectedColor, color: '#ffffff' }
                        : undefined
                    }
                    onMouseEnter={(e) => {
                      if (isSelected && selectedColor) {
                        e.currentTarget.style.background = darkenHex(selectedColor, 0.1)
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (isSelected && selectedColor) {
                        e.currentTarget.style.background = selectedColor
                      }
                    }}
                    onClick={() => handleLocaleChange(it.value)}
                    role="option"
                    aria-selected={isSelected}
                  >
                    <span className="language-dropdown-item-icon">{renderFlag(it.value)}</span>
                    <span className="language-dropdown-item-label">{it.label}</span>
                    {isSelected && (
                      <img
                        src={tickCheckIcon}
                        alt={t('buttons.selected')}
                        className="language-dropdown-check-icon"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                )
              })}
            </div>
          </div>,
          document.body
        )}
    </div>
  )
}

export default LanguageSelector
