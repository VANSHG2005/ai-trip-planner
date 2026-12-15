export async function readPlannerResponse(response, onProgress) {
  if (!response.headers.get('content-type')?.includes('application/x-ndjson')) {
    const data = await response.json()
    if (!response.ok || data.error) throw new Error(data.error || 'Planning failed.')
    return data.result
  }
  const reader = response.body.getReader(),
    decoder = new TextDecoder()
  let buffer = '',
    result
  function consume(line) {
    if (!line.trim()) return
    const event = JSON.parse(line)
    if (event.error) throw new Error(event.error)
    if (event.stage) onProgress?.(event.stage)
    if (event.result) result = event.result
  }
  try {
    while (true) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split('\n')
      buffer = lines.pop()
      lines.forEach(consume)
      if (done) break
    }
    consume(buffer)
  } finally {
    reader.releaseLock()
  }
  if (!result)
    throw new Error('The connection closed before the trip was confirmed. Retry to check its status.')
  return result
}
