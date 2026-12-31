import { LoaderCircle, X, type LucideIcon } from 'lucide-react'
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref } from 'react'

import { usePerson } from '../lib/queries'

const TILES = ['amber', 'blue', 'green', 'rose', 'violet', 'teal']
const tile = (name: string) => TILES[[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TILES.length]
const letters = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase()

export function Face({ name, photo, size = 32, online }: { name: string; photo?: string; size?: number; online?: boolean }) {
  return (
    <span className={`face tile-${tile(name)}`} style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>
      {photo ? <img src={photo} alt="" /> : letters(name)}
      {online && <i className="face-on" />}
    </span>
  )
}
/** The face of a colleague, with the newest photo. */
export function Who({ id, name, size, dot }: { id?: number | null; name?: string; size?: number; dot?: boolean }) {
  const p = usePerson(id)
  return <Face name={p?.name ?? name ?? '?'} photo={p?.photo} size={size} online={dot && p?.online} />
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { kind?: 'main' | 'plain' | 'quiet' | 'bad'; busy?: boolean; icon?: LucideIcon; small?: boolean }
export function Button({ kind = 'plain', busy, icon: Icon, small, children, className = '', type = 'button', disabled, ...rest }: ButtonProps) {
  return (
    <button type={type} className={`btn btn-${kind} ${small ? 'btn-small' : ''} ${className}`} disabled={disabled || busy} {...rest}>
      {busy ? <LoaderCircle size={16} className="spin" /> : Icon && <Icon size={small ? 15 : 17} />}
      {children}
    </button>
  )
}
export function IconButton({ icon: Icon, label, size = 18, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; size?: number }) {
  return (
    <button type="button" className={`icon-btn ${className}`} aria-label={label} title={label} {...rest}>
      <Icon size={size} />
    </button>
  )
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {error ? <p className="field-error" role="alert">{error}</p> : hint && <p className="field-hint">{hint}</p>}
    </div>
  )
}
export function TextField({ label, hint, error, ref, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; error?: string; ref?: Ref<HTMLInputElement> }) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(id) => <input id={id} ref={ref} className="input" aria-invalid={!!error} {...rest} />}
    </Field>
  )
}

export function Pick<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; icon?: LucideIcon }[]; onChange: (v: T) => void }) {
  return (
    <div className="pick" role="radiogroup" aria-label={label}>
      {options.map(({ value: v, label: text, icon: Icon }) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {Icon && <Icon size={15} />}
          {text}
        </button>
      ))}
    </div>
  )
}
export function Switch({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="switch">
      <span>
        <b>{label}</b>
        {hint && <small>{hint}</small>}
      </span>
      <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden />
    </label>
  )
}

/** The browser's own dialog: it keeps the focus inside, closes with Escape and gives the focus back. */
export function Sheet({ title, onClose, children, side, wide }: { title: string; onClose: () => void; children: ReactNode; side?: boolean; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const box = ref.current
    if (box && !box.open) box.showModal()
    // The browser would choose the close button. In a form, one wants to start writing.
    box?.querySelector<HTMLElement>('.form :is(input, textarea, select):not([readonly])')?.focus()
    return () => box?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={side ? 'sheet sheet-side' : `sheet ${wide ? 'sheet-wide' : ''}`}
      aria-label={title}
      onCancel={(e) => {
        if (e.target !== ref.current) return
        e.preventDefault()
        onClose()
      }}
      onMouseDown={(e) => e.target === ref.current && onClose()}
    >
      <div className="sheet-in">
        <header>
          <h2>{title}</h2>
          <IconButton icon={X} label="Close" onClick={onClose} />
        </header>
        {children}
      </div>
    </dialog>
  )
}

export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon size={26} strokeWidth={1.7} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  )
}
export const Loading = () => (
  <div className="loading" role="status" aria-label="Loading">
    <LoaderCircle className="spin" size={22} />
  </div>
)
export function Trouble({ retry }: { retry: () => void }) {
  return (
    <div className="empty">
      <h3>This could not be loaded</h3>
      <p>Check that the server is running and that you are online.</p>
      <Button onClick={retry}>Try again</Button>
    </div>
  )
}

/** The mark of the product, for whoever has no logo yet: a person who has done it. */
export function Mark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden className="mark">
      <rect width="64" height="64" rx="19" fill="var(--sun)" />
      <circle cx="28" cy="19" r="7.5" fill="var(--on-sun)" />
      <path d="M15 38l12.5 12.5L50 28" fill="none" stroke="var(--on-sun)" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
/** On white, because most logos are drawn for paper. */
export const Logo = ({ src, size = 40 }: { src?: string; size?: number }) =>
  src ? <span className="logo" style={{ height: size, minWidth: size }}><img src={src} alt="" /></span> : <Mark size={size} />
