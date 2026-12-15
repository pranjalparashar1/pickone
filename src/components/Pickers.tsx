import { useEffect, useRef, useState } from 'react'
import { MODES } from '../modes'
import type { Mode } from '../types'
import { Icon } from './Icon'

// The mode buttons and the start year picker, shared by the start screen and an online room's lobby.

export function ModePicker({ modes, mode, onMode, disabled }: { modes: Mode[]; mode: Mode; onMode: (m: Mode) => void; disabled?: boolean }) {
  return (
    <div className="field mode-field">
      <div className={'modes' + (modes.length > 2 ? ' three' : '')} role="radiogroup" aria-label="Game mode">
        {modes.map((m) => (
          <button
            type="button"
            key={m}
            role="radio"
            aria-checked={mode === m}
            aria-describedby="mode-desc"
            className={'mode-btn mode-' + m + (mode === m ? ' on' : '')}
            disabled={disabled && mode !== m}
            onClick={() => !disabled && onMode(m)}
          >
            <Icon name={m === 'cult' ? 'disc' : m === 'h2h' ? 'play' : 'star'} size={18} />
            {MODES[m].name}
          </button>
        ))}
      </div>
      {/* the chosen mode's description stays on screen (pranjal's wording) */}
      <p id="mode-desc" key={mode} className="mode-desc" aria-live="polite">
        {MODES[mode].tip}
      </p>
    </div>
  )
}

export function YearPicker({ years, value, onChange, disabled, placeholder }: { years: number[]; value: number; onChange: (y: number) => void; disabled?: boolean; placeholder?: boolean }) {
  // The year grid opens in a popup over the screen, so the screen itself never grows or scrolls.
  const [open, setOpen] = useState(false)
  const dlg = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dlg.current
    if (!d) return
    if (open && !d.open) {
      d.showModal()
      d.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
    } else if (!open && d.open) d.close()
  }, [open])

  // placeholder: invisible but still taking its space, so a mode without a start year (head to head)
  // leaves every other line of the start screen exactly where it was.
  return (
    <div className={'field' + (placeholder ? ' keep-space' : '')} aria-hidden={placeholder || undefined} inert={placeholder || undefined}>
      <span className="label">Start year</span>
      <button
        type="button"
        className={'year-pick' + (open ? ' open' : '')}
        aria-expanded={open}
        aria-controls="year-grid"
        aria-haspopup="dialog"
        aria-label={`Start year ${value}`}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {value}
        {!disabled && <Icon name="chevron" size={18} />}
      </button>
      <dialog
        ref={dlg}
        id="year-grid"
        className="year-dlg"
        aria-label="Start year"
        onCancel={(e) => (e.preventDefault(), setOpen(false))}
        // a tap on the dimmed backdrop (the dialog element itself, outside its panel) closes it
        onClick={(e) => e.target === e.currentTarget && setOpen(false)}
      >
        <div className="year-panel">
          <div className="year-grid" role="radiogroup" aria-label="Start year">
            {years.map((y, i) => (
              <button
                type="button"
                key={y}
                role="radio"
                aria-checked={y === value}
                className={'year-chip' + (y === value ? ' on' : '')}
                // first year sits in its own column so every row starts on a round year
                style={i === 0 ? ({ '--c5': (y % 5) + 1 } as React.CSSProperties) : undefined}
                onClick={() => {
                  onChange(y)
                  setOpen(false)
                }}
              >
                {y}
              </button>
            ))}
          </div>
        </div>
      </dialog>
    </div>
  )
}
