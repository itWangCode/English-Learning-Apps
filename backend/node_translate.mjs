let input = ''
for await (const chunk of process.stdin) input += chunk

const payload = JSON.parse(input.replace(/^\uFEFF/, '') || '{}')
const texts = Array.isArray(payload.texts) ? payload.texts : []
const source = payload.source || 'auto'
const target = payload.target || 'zh-CN'
const output = new Array(texts.length).fill('')
let nextIndex = 0

async function translate(text) {
  const url = new URL('https://translate.googleapis.com/translate_a/single')
  Object.entries({ client: 'gtx', sl: source, tl: target, dt: 't', q: text }).forEach(([key, value]) => {
    url.searchParams.set(key, value)
  })
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!response.ok) return ''
  const data = await response.json()
  return (data[0] || []).map((part) => part?.[0] || '').join('').trim()
}

async function worker() {
  while (nextIndex < texts.length) {
    const index = nextIndex
    nextIndex += 1
    try {
      output[index] = await translate(String(texts[index]))
    } catch {
      output[index] = ''
    }
  }
}

await Promise.all(Array.from({ length: Math.min(4, texts.length) }, () => worker()))
process.stdout.write(JSON.stringify(output))
