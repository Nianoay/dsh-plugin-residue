/** Live check of the SSE route against the running host. */
const base = process.argv[2] ?? 'http://127.0.0.1:40215'
const controller = new AbortController()
const timer = setTimeout(() => controller.abort(), 5000)
try {
  const response = await fetch(`${base}/dsh-residue/api/stream`, { signal: controller.signal })
  console.log('status:', response.status)
  console.log('content-type:', response.headers.get('content-type'))
  const reader = response.body.getReader()
  const { value } = await reader.read()
  console.log('first frame:', JSON.stringify(new TextDecoder().decode(value)))
  await reader.cancel()
} catch (error) {
  console.error('stream check failed:', error.message)
  process.exitCode = 1
} finally {
  clearTimeout(timer)
}