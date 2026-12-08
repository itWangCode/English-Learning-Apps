const API_BASE = import.meta.env.VITE_API_URL || ''

async function request(path, options) {
  const response = await fetch(`${API_BASE}${path}`, options)
  if (!response.ok) {
    let message = '请求失败，请稍后重试'
    try {
      const body = await response.json()
      message = body.detail || message
    } catch {
      // Keep the generic message for non-JSON server errors.
    }
    throw new Error(message)
  }
  return response.json()
}

export const audioUrl = (jobId) => `${API_BASE}/api/jobs/${jobId}/audio`
export const subtitleUrl = (jobId, format = 'srt') => `${API_BASE}/api/jobs/${jobId}/subtitles/${format}`
export const packageUrl = (jobId) => `${API_BASE}/api/jobs/${jobId}/package`

export const api = {
  getCatalog: () => request('/api/catalog'),
  lookupWord: (word) => request(`/api/dictionary/${encodeURIComponent(word)}`),
  translate: (text) =>
    request('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    }),
  extractDocument: (file) => {
    const body = new FormData()
    body.append('file', file)
    return request('/api/documents/extract', { method: 'POST', body })
  },
  createTts: (payload) =>
    request('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  getSubtitles: async (jobId, format = 'srt') => {
    const response = await fetch(subtitleUrl(jobId, format))
    if (!response.ok) throw new Error('字幕时间轴读取失败')
    return response.text()
  },
  getJob: (jobId) => request(`/api/jobs/${jobId}`),
  cancelJob: (jobId) => request(`/api/jobs/${jobId}`, { method: 'DELETE' }),
}
