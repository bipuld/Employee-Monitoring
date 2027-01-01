/** Resize photos and convert them to JPEG before upload. */
export async function asPhoto(file: File) {
  const image = await createImageBitmap(file)
  const part = Math.min(1, 2000 / Math.max(image.width, image.height))
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(image.width * part), height: Math.round(image.height * part) })
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85))
  return blob && { blob, width: canvas.width, height: canvas.height }
}
