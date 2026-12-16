/** @jsx jsx */
import { jsx } from 'jimu-core'
import { useState, useRef, useEffect, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { useLocale } from '../hooks/useLocale'
import tickCheckIcon from '../assets/Tick & Check.svg'
import './CustomDropdown.css'

interface CustomDropdownProps {
  value: string
  options: Array<{ value: string, label: string, icon?: React.ReactNode }>
  onChange: (value: string) => void
  placeholder?: string
  icon?: React.ReactNode
  selectedColor?: string
  align?: 'left' | 'right'
  tooltipText?: string
  allowDeselect?: boolean
}

const CustomDropdown = ({
  value,
  options,
  onChange,
  placeholder,
  icon,
  selectedColor,
  align = 'left',
  tooltipText,
  allowDeselect = false
}: CustomDropdownProps) => {
  const { t } = useLocale()
  const [isOpen, setIsOpen] = useState(false)
  const [showTooltip, setShowTooltip] = useState(false)
  const [tooltipPosition, setTooltipPosition] = useState<{ top: number, left: number } | null>(null)
  const [dropdownPosition, setDropdownPosition] = useState<{ top: number, left?: number, right?: number, width: number } | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const tooltipTimeoutRef = useRef<NodeJS.Timeout | null>(null)

  const selectedOption = options.find(opt => opt.value === value)
  const defaultPlaceholder = placeholder || t('selectPlaceholder')
  // When allowDeselect and value is empty — show placeholder. Otherwise fall back to first option label (e.g. month selector).
  const displayLabel = allowDeselect && !value
    ? (placeholder || t('selectGas'))
    : (selectedOption ? selectedOption.label : (options[0]?.label ?? defaultPlaceholder))

  useEffect(() => {
    if (isOpen && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect()
      const minWidth = Math.max(
        rect.width,
        ...options.map(opt => {
          const textWidth = opt.label.length * 8
          return textWidth + 80
        })
      )
      const nextPos: { top: number, left?: number, right?: number, width: number } = align === 'right'
        ? {
            top: rect.top,
            left: rect.right + 8,
            width: Math.max(rect.width, minWidth)
          }
        : {
            top: rect.bottom + 8,
            left: rect.left,
            width: Math.max(rect.width, minWidth)
          }
      setDropdownPosition((prev) => {
        if (
          prev &&
          prev.top === nextPos.top &&
          prev.left === nextPos.left &&
          prev.right === nextPos.right &&
          prev.width === nextPos.width
        ) {
          return prev
        }
        return nextPos
      })
    } else {
      setDropdownPosition(null)
    }
  }, [isOpen, options, align])

  useEffect(() => {
    if (!isOpen) return

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        buttonRef.current &&
        !buttonRef.current.contains(target) &&
        menuRef.current &&
        !menuRef.current.contains(target)
      ) {
        setIsOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside, true)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside, true)
    }
  }, [isOpen])

  useEffect(() => {
    if (isOpen) {
      setShowTooltip(false)
      if (tooltipTimeoutRef.current) {
        clearTimeout(tooltipTimeoutRef.current)
        tooltipTimeoutRef.current = null
      }
    }
  }, [isOpen])

  /** При открытии — выбранный пункт в центре. Только один раз, иначе ререндер карты сбрасывает scroll. */
  const didCenterOnOpenRef = useRef(false)
  useLayoutEffect(() => {
    if (!isOpen) {
      didCenterOnOpenRef.current = false
      return
    }
    if (didCenterOnOpenRef.current || !menuRef.current || !value) return

    const menu = menuRef.current
    const selectedEl = menu.querySelector('.custom-dropdown-item.selected') as HTMLElement | null
    if (!selectedEl) return

    const targetScroll =
      selectedEl.offsetTop -
      menu.clientHeight / 2 +
      selectedEl.offsetHeight / 2
    menu.scrollTop = Math.max(
      0,
      Math.min(targetScroll, menu.scrollHeight - menu.clientHeight),
    )
    didCenterOnOpenRef.current = true
  }, [isOpen, value, dropdownPosition])

  const handleSelect = (optionValue: string, e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    if (allowDeselect && value === optionValue) {
      onChange('')
    } else {
      onChange(optionValue)
    }
    setIsOpen(false)
  }

  const handleMouseEnter = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!tooltipText || tooltipText.trim() === '' || isOpen) return

    if (tooltipTimeoutRef.current) {
      clearTimeout(tooltipTimeoutRef.current)
      tooltipTimeoutRef.current = null
    }

    const rect = e.currentTarget.getBoundingClientRect()
    const position = {
      top: rect.top + rect.height / 2,
      left: rect.right + 8
    }
    setTooltipPosition(position)

    tooltipTimeoutRef.current = setTimeout(() => {
      if (!isOpen && tooltipText && tooltipText.trim() !== '' && buttonRef.current) {
        setShowTooltip(true)
      }
    }, 250)
  }

  const handleMouseLeave = () => {
    if (tooltipTimeoutRef.current) {
      clearTimeout(tooltipTimeoutRef.current)
      tooltipTimeoutRef.current = null
    }
    setShowTooltip(false)
  }

  useEffect(() => {
    return () => {
      if (tooltipTimeoutRef.current) {
        clearTimeout(tooltipTimeoutRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!showTooltip || !buttonRef.current || !tooltipText) return

    const updateTooltipPosition = () => {
      if (buttonRef.current) {
        const rect = buttonRef.current.getBoundingClientRect()
        setTooltipPosition({
          top: rect.top + rect.height / 2,
          left: rect.right + 8
        })
      }
    }

    window.addEventListener('scroll', updateTooltipPosition, true)
    window.addEventListener('resize', updateTooltipPosition)

    return () => {
      window.removeEventListener('scroll', updateTooltipPosition, true)
      window.removeEventListener('resize', updateTooltipPosition)
    }
  }, [showTooltip, tooltipText])

  return (
    <div className="custom-dropdown-wrapper" ref={containerRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`custom-dropdown-button ${isOpen ? 'open' : ''}`}
        onClick={() => {
          setIsOpen(!isOpen)
        }}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        aria-label={tooltipText || defaultPlaceholder}
        title={tooltipText || defaultPlaceholder}
      >
        <div className="custom-dropdown-button-content">
          {icon && (
            <span
              className="custom-dropdown-icon-left"
              style={allowDeselect && !value ? { opacity: 0.4, transition: 'opacity 0.2s' } : { transition: 'opacity 0.2s' }}
            >
              {icon}
            </span>
          )}
          <span className="custom-dropdown-label">
            {displayLabel}
          </span>
        </div>
        <svg
          className={`custom-dropdown-chevron ${isOpen ? 'open' : ''}`}
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <path
            d="M4 6L8 10L12 6"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {showTooltip && tooltipText && tooltipText.trim() !== '' && tooltipPosition && createPortal(
        <div
          ref={tooltipRef}
          className="custom-dropdown-tooltip"
          style={{
            position: 'fixed',
            top: `${tooltipPosition.top}px`,
            left: `${tooltipPosition.left}px`,
            transform: 'translateY(-50%)',
            pointerEvents: 'auto'
          }}
          onMouseEnter={() => {
            if (tooltipTimeoutRef.current) {
              clearTimeout(tooltipTimeoutRef.current)
              tooltipTimeoutRef.current = null
            }
            setShowTooltip(true)
          }}
          onMouseLeave={() => {
            setShowTooltip(false)
          }}
        >
          <div className="custom-dropdown-tooltip-content">
            {tooltipText}
          </div>
          <div className="custom-dropdown-tooltip-arrow"></div>
        </div>,
        document.body
      )}

      {isOpen && dropdownPosition && createPortal(
        <div
          className="custom-dropdown-backdrop"
          onClick={() => {
            setIsOpen(false)
          }}
        >
          <div
            ref={menuRef}
            className="custom-dropdown-menu"
            style={{
              position: 'fixed',
              top: `${dropdownPosition.top}px`,
              ...(dropdownPosition.left !== undefined ? { left: `${dropdownPosition.left}px` } : {}),
              ...(dropdownPosition.right !== undefined ? { right: `${dropdownPosition.right}px` } : {}),
              width: `${dropdownPosition.width}px`
            }}
            role="listbox"
            onClick={(e) => {
              e.stopPropagation()
            }}
            onMouseDown={(e) => {
              e.stopPropagation()
            }}
            onWheel={(e) => {
              e.stopPropagation()
            }}
          >
            {options.map((option) => {
              const isSelected = value === option.value
              const darkenColor = (hex: string, factor: number) => {
                const num = parseInt(hex.replace('#', ''), 16)
                const r = Math.max(0, Math.floor((num >> 16) * (1 - factor)))
                const g = Math.max(0, Math.floor(((num >> 8) & 0x00FF) * (1 - factor)))
                const b = Math.max(0, Math.floor((num & 0x0000FF) * (1 - factor)))
                return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`
              }

              return (
                <div
                  key={option.value}
                  className={`custom-dropdown-item ${isSelected ? 'selected' : ''}`}
                  style={isSelected && selectedColor
                    ? {
                        background: selectedColor,
                        color: '#ffffff'
                      }
                    : undefined}
                  onMouseEnter={(e) => {
                    if (isSelected && selectedColor) {
                      e.currentTarget.style.background = darkenColor(selectedColor, 0.1)
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (isSelected && selectedColor) {
                      e.currentTarget.style.background = selectedColor
                    }
                  }}
                  onClick={(e) => {
                    handleSelect(option.value, e)
                  }}
                  role="option"
                  aria-selected={isSelected}
                >
                  {option.icon && <span className="custom-dropdown-item-icon">{option.icon}</span>}
                  <span className="custom-dropdown-item-label">{option.label}</span>
                  {value === option.value && (
                    <img
                      src={tickCheckIcon}
                      alt={t('buttons.selected')}
                      className="custom-dropdown-check-icon"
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

export default CustomDropdown