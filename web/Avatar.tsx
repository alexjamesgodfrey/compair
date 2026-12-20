import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowPathIcon, PhotoIcon } from '@heroicons/react/16/solid'
import type { Avatar as Picture } from '../src/avatar.ts'
import { call } from './session.ts'
import { ErrorLine, useAction } from './common.tsx'

const size = 96
const colors = [
  ['#fce0ae', '#b7361b'],
  ['#ffbba5', '#163862'],
  ['#d2e5fa', '#2659b1'],
  ['#ccede3', '#076a68'],
  ['#e6def8', '#6547a9'],
  ['#ffe2ed', '#ab2757'],
  ['#e6edbe', '#406237'],
  ['#f8ca8e', '#6f3d26'],
]

// An original racing helmet for members who haven't chosen a photo.
// The random seed is independent of the member's identity.
function Helmet({ seed }: { seed: string }) {
  const pick = (i: number) => parseInt(seed.slice(i * 2, i * 2 + 2), 16) || 0
  const [bg, paint] = colors[pick(0) % colors.length]
  const [stripe] = colors[(pick(0) + 1 + (pick(1) % 7)) % colors.length]
  const offset = (pick(2) % 11) - 5
  return (
    <svg className="avatar" viewBox="0 0 96 96" aria-hidden="true">
      <rect width="96" height="96" fill={bg} />
      <g transform={`rotate(${(pick(3) % 27) - 13} 48 48)`}>
        <path d="M12 56C12 29 25 13 48 13S84 29 84 56L80 74Q48 93 16 74Z" fill={paint} />
        {pick(4) % 3 === 0 ? (
          <path d="M40 14H55L61 45H35Z" fill={stripe} />
        ) : pick(4) % 3 === 1 ? (
          <path d="M37 16L42 44M59 16L54 44" fill="none" stroke={stripe} strokeWidth="5" />
        ) : (
          <path d="M19 34L48 23L77 34L81 43L48 33L15 43Z" fill={stripe} />
        )}
        <rect x="17" y="37" width="62" height="30" rx="14" fill="#10273c" stroke="#fff" strokeWidth="3" />
        <path
          d="M24 48Q26 43 34 43H47"
          fill="none"
          stroke="#bfdfed"
          strokeOpacity=".45"
          strokeLinecap="round"
          strokeWidth="3"
        />
        <g transform={`translate(${offset} 0)`} fill="#fff">
          <ellipse cx="39" cy="53" rx="3" ry="6" />
          {pick(5) % 5 === 0 ? (
            <path d="M53 54Q57 48 61 54" stroke="#fff" fill="none" strokeWidth="3.5" strokeLinecap="round" />
          ) : (
            <ellipse cx="57" cy="53" rx="3" ry="6" />
          )}
        </g>
        <path d="M39 74H57" stroke={stripe} strokeWidth="4" strokeLinecap="round" />
      </g>
    </svg>
  )
}

function Thumbnail({ pixels }: { pixels: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const ctx = ref.current!.getContext('2d')!
    const image = ctx.createImageData(size, size)
    const rgb = atob(pixels)
    for (let i = 0, j = 0; i < image.data.length; i += 4) {
      image.data[i] = rgb.charCodeAt(j++)
      image.data[i + 1] = rgb.charCodeAt(j++)
      image.data[i + 2] = rgb.charCodeAt(j++)
      image.data[i + 3] = 255
    }
    ctx.putImageData(image, 0, 0)
  }, [pixels])
  return <canvas ref={ref} className="avatar" width={size} height={size} aria-hidden="true" />
}

export function Avatar({ value }: { value: Picture }) {
  return value.pixels ? <Thumbnail pixels={value.pixels} /> : <Helmet seed={value.seed} />
}

export type Pictures = Record<string, Picture>

export function MemberName({
  name,
  picture,
  prefix = '',
  suffix = '',
}: {
  name: string
  picture?: Picture
  prefix?: string
  suffix?: string
}) {
  return (
    <span className="memberName">
      {picture?.seed ? <Avatar value={picture} /> : <Helmet seed="" />}
      <span>
        {prefix}
        {name}
        {suffix}
      </span>
    </span>
  )
}

async function thumbnail(file: File) {
  if (file.size > 20 * 1024 * 1024) throw Error('Choose a photo smaller than 20 MB.')
  if (!/^image\/(jpeg|png|webp|avif|heic|heif|gif)$/.test(file.type))
    throw Error('Choose a supported photo, such as a JPEG or PNG.')
  const source = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = source
    try {
      await img.decode()
    } catch {
      throw Error('This photo couldn’t be read. Try a JPEG or PNG.')
    }
    const { naturalWidth: w, naturalHeight: h } = img,
      side = Math.min(w, h)
    if (!side) throw Error('Choose a different photo.')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, size, size)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size)
    const { data } = ctx.getImageData(0, 0, size, size)
    let rgb = ''
    for (let i = 0; i < data.length; i += 4) rgb += String.fromCharCode(data[i], data[i + 1], data[i + 2])
    return btoa(rgb)
  } finally {
    URL.revokeObjectURL(source)
  }
}

export function AvatarEditor({
  value,
  name,
  changed,
  disabled,
  onBusy,
}: {
  value: Picture
  name: string
  changed: (v: Picture) => void
  disabled: boolean
  onBusy: (b: boolean) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const { busy, error, run } = useAction()
  const [notice, setNotice] = useState('')
  function save(file?: File) {
    if (disabled || busy) return
    void run(async () => {
      onBusy(true)
      setNotice('')
      try {
        const pixels = file ? await thumbnail(file) : null
        changed(await call<Picture>('avatar', { pixels }))
        setNotice('Avatar saved')
      } finally {
        onBusy(false)
      }
    })
  }
  return (
    <div className="avatarEditor">
      <div className="fixedName">
        <span className="sub">Display name</span>
        <strong>
          <MemberName name={name} picture={value} />
        </strong>
      </div>
      <div>
        <div className="avatarButtons">
          <input
            hidden
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,image/gif"
            aria-label="Avatar photo"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) save(file)
            }}
          />
          <button
            type="button"
            className="secondary"
            disabled={disabled || busy}
            onClick={() => input.current?.click()}
          >
            <PhotoIcon />
            {value.pixels ? 'Change photo' : 'Upload photo'}
          </button>
          <button type="button" className="link" disabled={disabled || busy} onClick={() => save()}>
            <ArrowPathIcon />
            {value.pixels ? 'Remove photo' : 'Shuffle'}
          </button>
        </div>
        <div role="status" className="sub">
          {busy ? 'Saving…' : notice || 'Only you and the original group see your photo.'}
        </div>
        <ErrorLine message={error} />
      </div>
    </div>
  )
}
