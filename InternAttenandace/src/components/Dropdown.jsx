// A dropdown that matches the app's design (the browser's own <select> list can't be styled).
// Put this file AND Dropdown.css in src/components/.
//
// <Dropdown
//   value={value}                         // the selected option's value
//   onChange={(newValue) => ...}          // gets the VALUE, not an event
//   options={[{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta', disabled: true }]}
//   placeholder="Select…"                 // shown when value matches no option
//   id="my-field"                         // lets a <label htmlFor="my-field"> point at it
//   ariaLabel="Status"                    // when there is no visible label
//   variant="field" | "compact" | "pill" | "navy"
// />
//
// Keyboard: Enter / Space / ↓ opens, ↑ ↓ Home End move, Enter picks, Esc closes
// (and does NOT also close the popup it is inside), typing a letter jumps to a match.

import { useState, useEffect, useRef, useId } from 'react'
import './Dropdown.css'

function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}
function Check() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

export default function Dropdown({
  value, onChange, options, placeholder = 'Select…', id, ariaLabel,
  variant = 'field', disabled = false, className = '',
}) {
  const [open, setOpen]     = useState(false)
  const [active, setActive] = useState(-1)
  const [pos, setPos]       = useState(null)
  const wrapRef = useRef(null)
  const btnRef  = useRef(null)
  const menuRef = useRef(null)
  const typed   = useRef({ text: '', at: 0 })
  const listId  = useId()

  const selectedIdx = options.findIndex(o => o.value === value)
  const selected    = selectedIdx >= 0 ? options[selectedIdx] : null

  // Next option in a direction that isn't disabled (wraps around)
  const nextEnabled = (from, step) => {
    let i = from
    for (let n = 0; n < options.length; n++) {
      i = (i + step + options.length) % options.length
      if (!options[i].disabled) return i
    }
    return from
  }

  const openMenu = () => {
    if (disabled || !btnRef.current) return
    // The menu is fixed to the screen, so it is never clipped by a popup or a scrolling card.
    const r  = btnRef.current.getBoundingClientRect()
    const vh = window.innerHeight
    const vw = window.innerWidth
    const below = vh - r.bottom - 12
    const above = r.top - 12
    const want  = Math.min(280, options.length * 40 + 12)
    const up    = below < Math.min(want, 200) && above > below
    const width = Math.max(r.width, 180)
    setPos({
      left: Math.min(Math.max(8, r.left), Math.max(8, vw - width - 8)),
      minWidth: width,
      maxHeight: Math.max(120, Math.min(280, up ? above : below)),
      ...(up ? { bottom: vh - r.top + 6 } : { top: r.bottom + 6 }),
    })
    setActive(selectedIdx >= 0 ? selectedIdx : nextEnabled(-1, 1))
    setOpen(true)
  }

  const close = (refocus = true) => {
    setOpen(false)
    if (refocus) btnRef.current?.focus()
  }

  const choose = (i) => {
    const option = options[i]
    if (!option || option.disabled) return
    onChange(option.value)
    close()
  }

  // Close on an outside tap, on page scroll (outside the menu) and on resize
  useEffect(() => {
    if (!open) return
    const onPointer = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false) }
    const onScroll  = (e) => { if (menuRef.current && menuRef.current.contains(e.target)) return; setOpen(false) }
    const onResize  = () => setOpen(false)
    document.addEventListener('pointerdown', onPointer)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [open])

  // Keep the highlighted option visible inside the menu
  useEffect(() => {
    if (!open || active < 0 || !menuRef.current) return
    const menu = menuRef.current
    const el   = menu.children[active]
    if (!el) return
    if (el.offsetTop < menu.scrollTop) menu.scrollTop = el.offsetTop - 6
    else if (el.offsetTop + el.offsetHeight > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = el.offsetTop + el.offsetHeight - menu.clientHeight + 6
    }
  }, [open, active])

  const onKeyDown = (e) => {
    if (disabled) return
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); openMenu() }
      return
    }
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); setActive(a => nextEnabled(a, 1)); break
      case 'ArrowUp':   e.preventDefault(); setActive(a => nextEnabled(a, -1)); break
      case 'Home':      e.preventDefault(); setActive(nextEnabled(-1, 1)); break
      case 'End':       e.preventDefault(); setActive(nextEnabled(0, -1)); break
      case 'Enter':
      case ' ':         e.preventDefault(); choose(active); break
      case 'Escape':    e.preventDefault(); e.stopPropagation(); close(); break   // don't also close the popup behind
      case 'Tab':       setOpen(false); break
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const now = Date.now()
          typed.current.text = now - typed.current.at > 700 ? e.key.toLowerCase() : typed.current.text + e.key.toLowerCase()
          typed.current.at = now
          const t = typed.current.text
          const offset = t.length === 1 ? 1 : 0
          const hit = options
            .map((_, k) => (active + offset + k) % options.length)
            .find(k => !options[k].disabled && String(options[k].label).toLowerCase().startsWith(t))
          if (hit !== undefined) setActive(hit)
        }
    }
  }

  return (
    <div ref={wrapRef} className={`dd dd--${variant} ${open ? 'is-open' : ''} ${className}`}>
      <button
        ref={btnRef} id={id} type="button" className="dd-trigger"
        role="combobox" aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-label={ariaLabel} disabled={disabled}
        onClick={() => (open ? close(false) : openMenu())}
        onKeyDown={onKeyDown}
      >
        <span className={`dd-value ${selected ? '' : 'is-placeholder'}`}>{selected ? selected.label : placeholder}</span>
        <span className="dd-chev"><Chevron /></span>
      </button>

      {open && pos && (
        <ul ref={menuRef} id={listId} role="listbox" className="dd-menu" style={pos}>
          {options.map((o, i) => (
            <li
              key={String(o.value)} id={`${listId}-${i}`} role="option"
              aria-selected={i === selectedIdx} aria-disabled={o.disabled || undefined}
              className={`dd-opt ${i === active ? 'is-active' : ''} ${i === selectedIdx ? 'is-selected' : ''}`}
              onMouseEnter={() => { if (!o.disabled) setActive(i) }}
              onMouseDown={(e) => e.preventDefault()}   // keep keyboard focus on the button
              onClick={() => choose(i)}
            >
              <span className="dd-opt-label">{o.label}</span>
              {i === selectedIdx && <span className="dd-check"><Check /></span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
