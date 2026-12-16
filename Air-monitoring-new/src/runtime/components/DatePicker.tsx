/** @jsx jsx */
import { React, jsx } from 'jimu-core'
import { useState, useRef, useEffect, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { useLocale } from '../hooks/useLocale'
import './DatePicker.css'

const MENU_MIN_WIDTH_PX = 252
const MENU_EST_HEIGHT_PX = 360
const VIEW_MARGIN_PX = 8
const PORTAL_MENU_Z = 2147483647

function computeFixedMenuStyle(
  rect: DOMRect,
  _openSide: boolean,
  view?: Window
): React.CSSProperties {
  const menuWidth = Math.max(rect.width, MENU_MIN_WIDTH_PX)
  const vw = view != null ? view.innerWidth : typeof window !== 'undefined' ? window.innerWidth : 1200
  const vh = view != null ? view.innerHeight : typeof window !== 'undefined' ? window.innerHeight : 800

  // Always open BELOW the button.
  // Only flip above if there is virtually no room below (< 120px) AND plenty of room above.
  const spaceBelow = vh - rect.bottom - VIEW_MARGIN_PX
  const spaceAbove = rect.top - VIEW_MARGIN_PX
  let top: number
  if (spaceBelow < 120 && spaceAbove > spaceBelow) {
    // Genuinely too close to the bottom — open above so the calendar stays near the button
    top = rect.top - MENU_EST_HEIGHT_PX - 8
    // Clamp above so it doesn't go off the top of the screen
    top = Math.max(VIEW_MARGIN_PX, top)
  } else {
    // Default: open below the button (may be partially off-screen on very short viewports, that's OK)
    top = rect.bottom + 8
  }

  // Horizontal: align to button left, clamp to viewport
  let left = rect.left
  if (left + menuWidth > vw - VIEW_MARGIN_PX) {
    left = vw - menuWidth - VIEW_MARGIN_PX
  }
  left = Math.max(VIEW_MARGIN_PX, left)

  return {
    position: 'fixed',
    top: `${top}px`,
    left: `${left}px`,
    width: `${menuWidth}px`,
    zIndex: PORTAL_MENU_Z,
  }
}

export interface DatePickerProps {
  selectedDate: string
  onDateChange: (date: string) => void
  availableDates?: string[]
  lastDate?: string | null
  hideDataIndicators?: boolean
  /** @deprecated controlled mode – use closeKey for external close instead */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  disabled?: boolean
  /** Increment this value from outside to force-close the calendar (uncontrolled-friendly) */
  closeKey?: number
  /** Прогрев растра при наведении на день — ускоряет клик */
  onPrefetchDate?: (date: string) => void
}

const DatePicker = ({ selectedDate, onDateChange, availableDates = [], lastDate, hideDataIndicators = false, open: controlledOpen, onOpenChange, disabled = false, closeKey, onPrefetchDate }: DatePickerProps) => {
  const { t, locale } = useLocale()
  const [internalOpen, setInternalOpen] = useState(false)
  const isControlled = controlledOpen !== undefined
  const isOpen = isControlled ? controlledOpen : internalOpen
  const setIsOpen = (value: boolean) => {
    if (isControlled) {
      onOpenChange?.(value)
    } else {
      setInternalOpen(value)
      onOpenChange?.(value) // always notify parent, even in uncontrolled mode
    }
  }
  const [currentMonth, setCurrentMonth] = useState(() => {
    if (selectedDate) {
      const parts = selectedDate.split('-').map(Number)
      if (parts.length === 3 && parts[0] && parts[1]) {
        return new Date(parts[0], parts[1] - 1)
      }
    }
    return new Date()
  })
  const [buttonRect, setButtonRect] = useState<DOMRect | null>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  // When selectedDate changes from outside (e.g. lastDate arrives), navigate calendar there
  // No isOpen guard: if lastDate arrives while the calendar is open, still navigate to the right month
  useEffect(() => {
    if (selectedDate) {
      const parts = selectedDate.split('-').map(Number)
      if (parts.length === 3 && parts[0] && parts[1]) {
        setCurrentMonth(new Date(parts[0], parts[1] - 1))
      }
    }
  }, [selectedDate]) // eslint-disable-line react-hooks/exhaustive-deps

  // External close signal: increment closeKey to force-close the calendar
  const closeKeyRef = useRef(closeKey ?? 0)
  useEffect(() => {
    const k = closeKey ?? 0
    if (k > closeKeyRef.current) {
      closeKeyRef.current = k
      setInternalOpen(false)
      onOpenChange?.(false) // sync parent CSS class tracking
    }
  }, [closeKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const formatDisplayDate = (dateStr: string): string => {
    if (!dateStr) return t('datePicker.selectDate')

    // Парсим дату вручную чтобы избежать проблем с часовым поясом
    const [year, month, day] = dateStr.split('-').map(Number)

    // Получаем название месяца на текущем языке
    const monthNames: { [key: string]: string[] } = {
      ru: ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'],
      en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
      'uz-Latn': ['yan', 'fev', 'mar', 'apr', 'may', 'iyun', 'iyul', 'avg', 'sen', 'okt', 'noya', 'dek'],
      'uz-Cyrl': ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']
    }

    const monthName = monthNames[locale]?.[month - 1] || monthNames.ru[month - 1]
    return `${day} ${monthName} ${year}`
  }

  const getDaysInMonth = (date: Date) => {
    const year = date.getFullYear()
    const month = date.getMonth()
    const firstDay = new Date(year, month, 1)
    const lastDay = new Date(year, month + 1, 0)
    const daysInMonth = lastDay.getDate()
    const startingDayOfWeek = firstDay.getDay()

    const days = []

    // Пустые клетки до начала месяца
    for (let i = 0; i < (startingDayOfWeek === 0 ? 6 : startingDayOfWeek - 1); i++) {
      days.push(null)
    }

    // Дни месяца
    for (let day = 1; day <= daysInMonth; day++) {
      days.push(day)
    }

    return days
  }

  const handlePrevMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1))
  }

  const handleNextMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1))
  }

  const handleDayHover = (day: number) => {
    if (!onPrefetchDate || !day) return
    const year = currentMonth.getFullYear()
    const month = currentMonth.getMonth() + 1
    const dateString = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    onPrefetchDate(dateString)
  }

  const handleDayClick = (day: number, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault()
      e.stopPropagation()
    }
    const year = currentMonth.getFullYear()
    const month = currentMonth.getMonth() + 1 // +1 потому что getMonth() возвращает 0-11
    const dateString = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    onPrefetchDate?.(dateString)
    onDateChange(dateString)
    setIsOpen(false)
  }

  const isDateAvailable = (day: number): boolean => {
    if (day === null) return false

    const year = currentMonth.getFullYear()
    const month = currentMonth.getMonth() + 1 // +1 потому что getMonth() возвращает 0-11
    const selectedDate = new Date(year, month - 1, day)
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    // Все даты до сегодняшнего дня доступны для выбора
    // Не проверяем наличие данных - это только для цветовой индикации
    return selectedDate <= today
  }

  const hasDataForDate = (day: number): boolean | null => {
    if (day === null) return false
    const year = currentMonth.getFullYear()
    const month = currentMonth.getMonth() + 1
    const dateString = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`

    // Проверяем что дата не в будущем
    const checkDate = new Date(year, month - 1, day)
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    if (checkDate > today) {
      return false // Будущие даты не имеют данных
    }

    // Если используется lastDate (новый API /api/lastdate)
    if (lastDate) {
      // Парсим lastDate
      const [lastYear, lastMonth, lastDay] = lastDate.split('-').map(Number)
      const lastDateObj = new Date(lastYear, lastMonth - 1, lastDay)
      lastDateObj.setHours(0, 0, 0, 0)
      
      // Все даты до lastDate включительно имеют данные
      return checkDate <= lastDateObj
    }

    // Если список доступных дат еще не загружен, не показываем индикацию "нет данных"
    if (availableDates.length === 0) {
      return null // null означает, что статус данных неизвестен (еще загружается)
    }

    // Если есть список доступных дат, проверяем есть ли данные
    return availableDates.includes(dateString)
  }

  const isDateSelected = (day: number): boolean => {
    if (!selectedDate) return false
    const year = currentMonth.getFullYear()
    const month = currentMonth.getMonth() + 1 // +1 потому что getMonth() возвращает 0-11
    const dateString = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    return dateString === selectedDate
  }

  // Локализованное название месяца
  const getMonthName = (): string => {
    const monthNames: { [key: string]: string[] } = {
      ru: ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'],
      en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
      'uz-Latn': ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'],
      'uz-Cyrl': ['январ', 'феврал', 'март', 'апрел', 'май', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр']
    }

    const month = monthNames[locale]?.[currentMonth.getMonth()] || monthNames.ru[currentMonth.getMonth()]
    const year = currentMonth.getFullYear()
    return `${month} ${year}`
  }

  // Локализованные дни недели
  const weekDays = [
    t('datePicker.weekdays.mon'),
    t('datePicker.weekdays.tue'),
    t('datePicker.weekdays.wed'),
    t('datePicker.weekdays.thu'),
    t('datePicker.weekdays.fri'),
    t('datePicker.weekdays.sat'),
    t('datePicker.weekdays.sun')
  ]

  const monthName = getMonthName()
  const days = getDaysInMonth(currentMonth)

  const updateMenuPosition = () => {
    if (!dropdownRef.current) return
    const button = dropdownRef.current.querySelector('.date-picker-button')
    if (!button) return
    const rect = button.getBoundingClientRect()
    // Always open below the button — computeFixedMenuStyle flips above if off-screen
    setButtonRect(rect)
  }

  useLayoutEffect(() => {
    if (!isOpen) {
      setButtonRect(null)
      return
    }
    // Use rAF so position is captured after all parent re-renders settle
    // (parent re-render from onOpenChange can shift the button before first layout pass)
    let raf = requestAnimationFrame(() => {
      updateMenuPosition()
    })
    const win = dropdownRef.current?.ownerDocument?.defaultView ?? window
    const onResize = () => updateMenuPosition()
    win.addEventListener('resize', onResize)
    let resizeObserver: ResizeObserver | null = null
    const el = dropdownRef.current?.closest('.map-section') ?? dropdownRef.current
    if (el && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(onResize)
      resizeObserver.observe(el)
    }
    return () => {
      cancelAnimationFrame(raf)
      win.removeEventListener('resize', onResize)
      resizeObserver?.disconnect()
    }
  }, [isOpen, currentMonth])

  const portalMount =
    typeof document !== 'undefined'
      ? (dropdownRef.current?.ownerDocument?.body ?? document.body)
      : null

  const layoutView = dropdownRef.current?.ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : undefined)

  return (
    <div className="date-picker-wrapper" ref={dropdownRef}>
      <button
        type="button"
        className={`date-picker-button ${isOpen ? 'open' : ''} ${disabled ? 'disabled' : ''}`}
        onClick={(e) => {
          e.stopPropagation()
          if (!disabled) setIsOpen(!isOpen)
        }}
        onMouseDown={(e) => {
          e.stopPropagation()
        }}
        aria-label={t('datePicker.selectDate')}
        title={t('datePicker.selectDate')}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        disabled={disabled}
      >
        <div className="date-picker-button-content">
          <svg className="date-picker-icon" width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <rect x="3" y="4" width="14" height="13" rx="2" stroke="currentColor" strokeWidth="1.5" fill="none"/>
            <path d="M3 8H17" stroke="currentColor" strokeWidth="1.5"/>
            <path d="M7 2V5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            <path d="M13 2V5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
          </svg>
          <span className="date-picker-label">{formatDisplayDate(selectedDate)}</span>
        </div>
        <svg
          className={`date-picker-chevron ${isOpen ? 'open' : ''}`}
          width="12"
          height="8"
          viewBox="0 0 12 8"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M1 1.5L6 6.5L11 1.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {isOpen && (
        <div>
          <div className="date-picker-backdrop" aria-hidden />
        </div>
      )}

      {isOpen && buttonRect && portalMount
        ? createPortal(
          <div
            className="date-picker-menu date-picker-menu--portal"
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            style={computeFixedMenuStyle(
              buttonRect,
              false,
              layoutView
            )}
          >
            <div className="calendar-header">
              <button
                type="button"
                className="calendar-nav-btn"
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  handlePrevMonth()
                }}
                title={t('datePicker.prevMonth')}
                aria-label={t('datePicker.prevMonth')}
              >
                <svg width="8" height="12" viewBox="0 0 8 12" fill="none" aria-hidden="true">
                  <path d="M6.5 1L1.5 6L6.5 11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </button>
              <span className="calendar-month-year">{monthName}</span>
              <button
                type="button"
                className="calendar-nav-btn"
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  handleNextMonth()
                }}
                title={t('datePicker.nextMonth')}
                aria-label={t('datePicker.nextMonth')}
              >
                <svg width="8" height="12" viewBox="0 0 8 12" fill="none" aria-hidden="true">
                  <path d="M1.5 1L6.5 6L1.5 11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </button>
              <button
                type="button"
                className="calendar-close-btn"
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setIsOpen(false)
                }}
                title={t('buttons.close')}
                aria-label={t('buttons.close')}
              >
                <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15 5L5 15M5 5L15 15" />
                </svg>
              </button>
            </div>

            <div className="calendar-weekdays">
              {weekDays.map((day) => (
                <div key={day} className="calendar-weekday">
                  {day}
                </div>
              ))}
            </div>

            <div className="calendar-days">
              {days.map((day, index) => {
                const hasData = hasDataForDate(day)
                const isAvailable = isDateAvailable(day)
                const isSelected = day && isDateSelected(day)
                const isPastOrToday = day !== null && isAvailable

                return (
                  <button
                    key={index}
                    type="button"
                    className={`calendar-day ${day === null ? 'empty' : ''} ${
                      isSelected ? 'selected' : ''
                    } ${day && !isAvailable ? 'disabled' : ''} ${
                      !hideDataIndicators && day && hasData && isPastOrToday ? 'has-data' : ''
                    } ${!hideDataIndicators && day && !hasData && isPastOrToday ? 'no-data' : ''}`}
                    onMouseEnter={() => {
                      if (day && isAvailable) handleDayHover(day)
                    }}
                    onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      if (day && isAvailable) {
                        handleDayClick(day, e)
                      }
                    }}
                    disabled={!day || !isAvailable}
                  >
                    {day}
                  </button>
                )
              })}
            </div>
          </div>,
          portalMount
        )
        : null}
    </div>
  )
}

export default DatePicker

