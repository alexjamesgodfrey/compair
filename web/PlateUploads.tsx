import { useRef, useState } from 'react'
import { ArrowUpTrayIcon, ComputerDesktopIcon } from '@heroicons/react/16/solid'
import { validatePhoto } from '../src/publishing.ts'
import { ErrorLine, Modal, useAction, when } from './common.tsx'
import { call } from './session.ts'
import type { Profile } from './common.tsx'
import './publishing.css'

type Review = {
  label: string
  region: string
  credit: string | null
  uploaded?: string | null
  reactions?: { emoji: string }[]
  crop: string
  scene: string
  redacted: string
}

export function PlateUploads({ me, changed }: { me: Profile; changed: (value: Profile) => void }) {
  const [code, setCode] = useState('')
  const [note, notify] = useState('')
  const [review, select] = useState<Review>()
  const [verified, agree] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const { busy, run, error, setError } = useAction()
  const expires = me.publisher?.expires
  const connected = expires && expires > Date.now()
  function link(connect: boolean) {
    void run(async () => {
      notify('')
      const publisher = await call<{ expires: number | null }>(
        'publisher/' + (connect ? 'connect' : 'disconnect'),
        connect ? { code: code.trim() } : {}
      )
      changed({ ...me, publisher })
      setCode('')
      notify(connect ? 'Computer connected.' : 'Computer disconnected.')
    })
  }
  function inspect(item: File) {
    void run(async () => {
      notify('')
      if (item.size >= 1600000 || !item.name.endsWith('.compair'))
        throw Error('Choose a .compair review file.')
      let data
      try {
        data = JSON.parse(await item.text())
        await validatePhoto(data, me.year)
        await Promise.all(
          [data.crop, data.scene, data.redacted].map(async (b) => {
            const image = new Image()
            image.src = 'data:image/webp;base64,' + b
            await image.decode()
          })
        )
      } catch {
        throw Error('Choose a valid review file for this competition.')
      }
      agree(false)
      select(data)
    })
  }
  function publish() {
    if (!verified || !review) return
    void run(async () => {
      const result = await call<{ added: boolean }>('publisher/add', review)
      notify(result.added ? 'Plate added to voting.' : 'This plate was already published.')
      select(undefined)
    })
  }
  return (
    <details className="publisher">
      <summary>Plate uploads</summary>
      <div className="uploadSection">
        <input
          type="file"
          ref={file}
          hidden
          accept=".compair"
          aria-label="Prepared plate"
          onChange={(e) => {
            const item = e.target.files?.[0]
            e.target.value = ''
            if (item) inspect(item)
          }}
        />
        <button type="button" className="secondary" disabled={busy} onClick={() => file.current?.click()}>
          <ArrowUpTrayIcon />
          Review a .compair file
        </button>
        {connected ? (
          <div className="linkedDevice">
            <span>
              <ComputerDesktopIcon />
              Connected until {when(expires)}
            </span>
            <button className="link" disabled={busy} onClick={() => link(false)}>
              Disconnect computer
            </button>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              link(true)
            }}
          >
            <label>
              Pairing code
              <input
                placeholder="PAIR-…"
                value={code}
                required
                pattern="PAIR-[a-f0-9]{64}"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                onChange={(e) => {
                  setCode(e.target.value.trim())
                  setError('')
                }}
              />
            </label>
            <p>
              Run <code>npm run plates:connect</code> on your own computer. Only paste its code here. This
              allows new plates for up to 24 hours.
            </p>
            <button className="secondary" disabled={busy || !code}>
              Connect computer
            </button>
          </form>
        )}
        <span role="status">{note}</span>
        {!review && <ErrorLine message={error} />}
      </div>
      {review && (
        <Modal
          title="Review plate"
          close={() => {
            if (!busy) {
              select(undefined)
              setError('')
            }
          }}
        >
          <div className="publishReview">
            <div className="publishCaption">
              <strong>{review.label}</strong>
              <span>
                {review.region || 'Region unknown'} · {review.credit ?? me.alias}
              </span>
            </div>
            {(review.uploaded || !!review.reactions?.length) && (
              <p className="sub">
                {review.uploaded && when(Date.parse(review.uploaded))}{' '}
                {review.reactions?.map((r) => r.emoji).join(' ')}
              </p>
            )}
            <div className="publishPreviews">
              {(
                [
                  ['scene', 'Group photo'],
                  ['redacted', 'Redacted photo'],
                  ['crop', 'Plate close-up'],
                ] as const
              ).map(([key, title]) => (
                <figure key={key}>
                  <img src={'data:image/webp;base64,' + review[key]} alt={title} />
                  <figcaption>{title}</figcaption>
                </figure>
              ))}
            </div>
            <label className="check">
              <input type="checkbox" checked={verified} onChange={(e) => agree(e.target.checked)} />I checked
              the photos, credit and redaction.
            </label>
            <ErrorLine message={error} />
            <button className="primary" disabled={!verified || busy} onClick={publish}>
              {busy ? 'Publishing…' : 'Publish plate'}
            </button>
          </div>
        </Modal>
      )}
    </details>
  )
}
