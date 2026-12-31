import { useEffect } from 'react'

import { useSession } from './api'
import { useLook } from './store'

/** Used until a company chooses its own colour. */
export const USUAL = '#2F6BFF'
const NAME = 'Staff Management System'

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const hex = (c: number[]) => `#${c.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`
const light = (c: number[]) => {
  const [r, g, b] = c.map((n) => (n / 255 <= 0.04045 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: number[], b: number[]) => {
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}
/** The same colour, lighter or darker, until it can be read on this ground. */
function readable(color: number[], ground: number[]) {
  const to = light(ground) < 0.2 ? 255 : 0
  let c = color
  for (let i = 0; i < 20 && contrast(c, ground) < 4.5; i++) c = c.map((n) => n + (to - n) * 0.1)
  return c
}

export function paintBrand(accent: string) {
  const root = document.documentElement
  const c = rgb(/^#[0-9a-f]{6}$/i.test(accent) ? accent : USUAL)
  const dark = root.dataset.theme === 'dark'
  root.style.setProperty('--sun', hex(c))
  root.style.setProperty('--on-sun', contrast(c, [255, 255, 255]) >= contrast(c, [16, 20, 29]) * 0.8 ? '#ffffff' : '#10141d')
  root.style.setProperty('--sun-lit', hex(readable(c, dark ? [35, 43, 59] : [255, 255, 255])))
}

/** Name, colour and icon of the company whose people are signed in. */
export function useBrand() {
  const user = useSession((s) => s.user)
  const look = useLook((s) => s.look)
  useEffect(() => {
    paintBrand(user?.company_accent ?? '')
    document.title = user?.company_name || NAME
    document.querySelector<HTMLLinkElement>('link[rel=icon]')!.href = user?.company_logo || '/icon.svg'
  }, [user?.company_accent, user?.company_name, user?.company_logo, look])
}

/** A logo as a small PNG, and the colour that is most of it, apart from white, grey and black. */
export async function readLogo(file: File): Promise<{ logo: string; accent: string }> {
  const image = await createImageBitmap(file)
  const part = Math.min(1, 512 / Math.max(image.width, image.height))
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(image.width * part)), height: Math.max(1, Math.round(image.height * part)) })
  const pen = canvas.getContext('2d')!
  pen.drawImage(image, 0, 0, canvas.width, canvas.height)
  const { data } = pen.getImageData(0, 0, canvas.width, canvas.height)
  const kinds = new Map<number, [number, number, number, number]>()
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = data.subarray(i, i + 4)
    const top = Math.max(r, g, b), low = Math.min(r, g, b)
    if (a < 200 || top - low < 90) continue
    const hue = top === r ? ((g - b) / (top - low) + 6) % 6 : top === g ? (b - r) / (top - low) + 2 : (r - g) / (top - low) + 4
    const kind = Math.round(hue * 3) % 18
    const [n, x, y, z] = kinds.get(kind) ?? [0, 0, 0, 0]
    kinds.set(kind, [n + 1, x + r, y + g, z + b])
  }
  const most = [...kinds.values()].sort((a, b) => b[0] - a[0])[0]
  return { logo: canvas.toDataURL('image/png'), accent: most ? hex(most.slice(1).map((n) => n / most[0])) : '' }
}
