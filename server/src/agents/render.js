import { parentPort, workerData } from 'node:worker_threads'
import { createCanvas, loadImage } from '@napi-rs/canvas'

async function prepare({ bytes, mime }) {
  if (mime === 'application/pdf') {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const task = getDocument({
      data: new Uint8Array(bytes),
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      maxImageSize: 12000000,
      stopAtErrors: true,
    })
    try {
      const doc = await task.promise
      if (doc.numPages !== 1) throw Error('Manual review only')
      const page = await doc.getPage(1)
      const view = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: 1280 / Math.max(view.width, view.height) })
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise
      return canvas.toBuffer('image/jpeg', 85)
    } finally {
      await task.destroy()
    }
  }
  const img = await loadImage(Buffer.from(bytes))
  const scale = Math.min(1, 1280 / Math.max(img.width, img.height))
  const canvas = createCanvas(Math.ceil(img.width * scale), Math.ceil(img.height * scale))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toBuffer('image/jpeg', 85)
}
prepare(workerData).then(
  (data) => parentPort.postMessage(data),
  () => parentPort.postMessage(null),
)
