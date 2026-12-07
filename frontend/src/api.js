async function call(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`)
  return data
}

export const api = {
  meta: () => call('/api/meta'),
  recommend: (body) => call('/api/recommend', { method: 'POST', body }),
  recommendProfile: (body) => call('/api/recommend/profile', { method: 'POST', body }),
  refine: (body) => call('/api/recommend/refine', { method: 'POST', body }),
  personal: (feedback) => call('/api/personal', { method: 'POST', body: { feedback } }),
  search: (q) => call(`/api/search?q=${encodeURIComponent(q)}`),
  art: (id) => call(`/api/art/${id}`),
  importText: (text) => call('/api/import/text', { method: 'POST', body: { text } }),
  importLink: (url) => call('/api/import/link', { method: 'POST', body: { url } }),
}
