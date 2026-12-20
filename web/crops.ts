import { api } from './session.ts'

// Each ballot screen owns its own decoded images. Keep only the current
// pair and its small lookahead. No service worker, disk or cross-user cache.
type Item = { url?: string; image?: HTMLImageElement; pending?: Promise<string> }
export class Crops {
  private images = new Map<string, Item>()
  constructor(inline?: Record<string, string>) {
    for (const [id, bytes] of Object.entries(inline || {}))
      this.images.set(id, { url: 'data:image/webp;base64,' + bytes })
  }
  ready(id: string, context = false) {
    return this.images.get(id + (context ? '-context' : ''))?.url
  }
  load(shot: string, context = false): Promise<string> {
    const id = shot + (context ? '-context' : '')
    const prior = this.images.get(id)
    if (prior?.url) return Promise.resolve(prior.url)
    if (prior?.pending) return prior.pending
    const slot: Item = {}
    this.images.set(id, slot)
    slot.pending = (async () => {
      const res = await api('photo/' + shot + (context ? '/context' : '/crop'))
      const blob = await res.blob()
      if (this.images.get(id) !== slot) throw Error('Released image.')
      const url = URL.createObjectURL(blob)
      try {
        const image = new Image()
        image.src = url
        slot.image = image
        await image.decode()
        if (this.images.get(id) !== slot) throw Error('Released image.')
        slot.url = url
        return url
      } catch (e) {
        URL.revokeObjectURL(url)
        throw e
      }
    })().catch((e) => {
      if (this.images.get(id) === slot) this.images.delete(id)
      throw e
    })
    return slot.pending
  }
  discard(shot: string, context = false) {
    const id = shot + (context ? '-context' : '')
    const item = this.images.get(id)
    if (item?.url?.startsWith('blob:')) URL.revokeObjectURL(item.url)
    this.images.delete(id)
  }
  keep(ids: string[]) {
    for (const id of this.images.keys()) if (!ids.includes(id.replace(/-context$/, ''))) this.discard(id)
  }
  warm(ids: string[], scenes = true) {
    for (const id of ids) {
      void this.load(id).catch(() => {})
      if (scenes) void this.load(id, true).catch(() => {})
    }
  }
}
