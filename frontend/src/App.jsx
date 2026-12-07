import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api'
import { Insights, Narrowing, ResultsGrid, TasteTree } from './components'

const TOTAL = 20
const PRESETS = {
  '🎉 Party': { energy: 0.9, danceability: 0.9, valence: 0.85, tempo: 0.7, acousticness: 0.1, instrumentalness: 0.2, speechiness: 0.5, year: 0.8, popularity: 0.85 },
  '📚 Study': { energy: 0.25, danceability: 0.4, valence: 0.45, tempo: 0.4, acousticness: 0.75, instrumentalness: 0.9, speechiness: 0.15, year: 0.6, popularity: 0.4 },
  '🌧️ Sad hours': { energy: 0.2, danceability: 0.3, valence: 0.1, tempo: 0.3, acousticness: 0.8, instrumentalness: 0.3, speechiness: 0.3, year: 0.6, popularity: 0.6 },
  '🏋️ Workout': { energy: 0.95, danceability: 0.75, valence: 0.6, tempo: 0.85, acousticness: 0.05, instrumentalness: 0.3, speechiness: 0.6, year: 0.8, popularity: 0.75 },
  '🚗 Road trip': { energy: 0.7, danceability: 0.65, valence: 0.8, tempo: 0.6, acousticness: 0.4, instrumentalness: 0.2, speechiness: 0.3, year: 0.4, popularity: 0.85 },
}

/* ---------------- persisted state ---------------- */
function useStored(key, init) {
  const [v, setV] = useState(() => { try { return JSON.parse(localStorage.getItem(key)) ?? init } catch { return init } })
  useEffect(() => localStorage.setItem(key, JSON.stringify(v)), [key, v])
  return [v, setV]
}

function useProfile() {
  const [songs, setSongs] = useStored('musefy_profile', [])
  const ids = useMemo(() => new Set(songs.map((s) => s.id)), [songs])
  const add = (list) => setSongs((cur) => {
    const have = new Set(cur.map((s) => s.id))
    return [...cur, ...list.filter((s) => !have.has(s.id))]
  })
  return { songs, ids, add, remove: (id) => setSongs((c) => c.filter((s) => s.id !== id)), clear: () => setSongs([]) }
}

// every ♥ / skip the user has ever made -> training data for their personal decision tree
function useFeedback() {
  const [fb, setFb] = useStored('musefy_feedback', { liked: [], skipped: [] })
  const record = (liked, skipped) => setFb((cur) => {
    const L = new Set(liked), S = new Set(skipped)
    return {
      liked: [...cur.liked.filter((i) => !S.has(i) && !L.has(i)), ...liked].slice(-300),
      skipped: [...cur.skipped.filter((i) => !L.has(i) && !S.has(i)), ...skipped].slice(-300),
    }
  })
  return { fb, record, reset: () => setFb({ liked: [], skipped: [] }) }
}

/* ---------------- app shell ---------------- */
export default function App() {
  const [meta, setMeta] = useState(null)
  const [tab, setTab] = useState('mixer')
  const [err, setErr] = useState('')
  const profile = useProfile()
  const feedback = useFeedback()

  useEffect(() => { api.meta().then(setMeta).catch((e) => setErr(`Can't reach the backend: ${e.message}`)) }, [])

  return (
    <div className="app">
      <header>
        <div className="logo">Muse<span>.fy</span></div>
        <nav>
          <button className={tab === 'mixer' ? 'on' : ''} onClick={() => setTab('mixer')}>🎚️ Mood Mixer</button>
          <button className={tab === 'foryou' ? 'on' : ''} onClick={() => setTab('foryou')}>✨ For You</button>
          <button className={tab === 'profile' ? 'on' : ''} onClick={() => setTab('profile')}>
            🎧 My Music {profile.songs.length > 0 && <span className="badge">{profile.songs.length}</span>}
          </button>
        </nav>
      </header>
      {err && <div className="error" onClick={() => setErr('')}>{err} <small>(click to dismiss)</small></div>}
      {!meta ? (
        <div className="center muted">{err ? '' : 'Waking up the song library…'}</div>
      ) : (
        <main>
          {/* tabs stay mounted so switching doesn't lose results or quiz progress */}
          <div hidden={tab !== 'mixer'}><Mixer meta={meta} profile={profile} feedback={feedback} setErr={setErr} /></div>
          <div hidden={tab !== 'foryou'}><ForYou meta={meta} profile={profile} feedback={feedback} setErr={setErr} goProfile={() => setTab('profile')} /></div>
          <div hidden={tab !== 'profile'}><Profile meta={meta} profile={profile} feedback={feedback} setErr={setErr} /></div>
        </main>
      )}
      <footer className="muted small">
        CS 4375 · decision trees + k-nearest neighbours · {meta ? `${meta.model.songs.toLocaleString()} songs` : ''}
      </footer>
    </div>
  )
}

/* ---------------- results state: first run, ♥ toggles, regenerate ---------------- */
function useRun(setErr, feedback) {
  const [phase, setPhase] = useState('idle') // idle | loading | animating | done
  const [data, setData] = useState(null)
  const [results, setResults] = useState([])
  const [liked, setLiked] = useState(new Set())
  const [shown, setShown] = useState(new Set())
  const [skipped, setSkipped] = useState(new Set())
  const [base, setBase] = useState(null)
  const [round, setRound] = useState(0)

  const go = async (fn, after) => {
    setPhase('loading'); setErr('')
    try {
      const d = await fn()
      if (!d.results?.length) throw new Error('No new songs matched — try loosening the sliders or genres.')
      after(d); setData(d); setRound((n) => n + 1); setPhase('animating')
    } catch (e) { setErr(e.message); setPhase(results.length ? 'done' : 'idle') }
  }
  const run = (fn, body) => go(() => fn({ ...body, count: TOTAL, feedback: feedback.fb }), (d) => {
    setResults(d.results); setLiked(new Set()); setSkipped(new Set())
    setShown(new Set(d.results.map((s) => s.id))); setBase(body)
  })
  const regenerate = () => {
    const kept = results.filter((s) => liked.has(s.id)).map((s) => ({ ...s, kept: true }))
    const nowSkipped = results.filter((s) => !liked.has(s.id)).map((s) => s.id)
    const skip = new Set([...skipped, ...nowSkipped])
    // the personal tree learns from this round's choices before the request is made
    const fb = {
      liked: [...feedback.fb.liked.filter((i) => !nowSkipped.includes(i) && !liked.has(i)), ...liked].slice(-300),
      skipped: [...feedback.fb.skipped.filter((i) => !liked.has(i)), ...nowSkipped].slice(-300),
    }
    feedback.record([...liked], nowSkipped)
    go(() => api.refine({
      ...base, liked_ids: [...liked], disliked_ids: [...skip].slice(-100), shown_ids: [...shown],
      count: TOTAL - kept.length, feedback: fb,
    }), (d) => {
      setResults([...kept, ...d.results]); setSkipped(skip)
      setShown(new Set([...shown, ...d.results.map((s) => s.id)]))
    })
  }
  const toggle = (id) => setLiked((cur) => { const n = new Set(cur); n.has(id) ? n.delete(id) : n.add(id); return n })
  return { phase, data, results, liked, round, run, regenerate, toggle, finish: () => setPhase('done') }
}

function Results({ r, profile, meta }) {
  if (!r.results.length || r.phase === 'idle' || r.phase === 'animating') return null
  return (
    <>
      <ResultsGrid results={r.results} onAdd={(s) => profile.add([s])} profileIds={profile.ids}
                   liked={r.liked} onToggle={r.toggle} onRegenerate={r.regenerate}
                   busy={r.phase === 'loading'} round={r.round} total={TOTAL} />
      <Insights data={r.data} model={meta.model} />
    </>
  )
}

/* ---------------- shared slider bits ---------------- */
function useDisplay(meta) {
  return (key, v) => {
    const q = meta.quantiles?.[key]
    if (key === 'year' && meta.model.has_years && q) return `≈ ${Math.round(q[Math.round(v * 100)])}`
    if (key === 'tempo' && q) return `≈ ${Math.round(q[Math.round(v * 100)])} BPM`
    return Math.round(v * 100)
  }
}

function GenrePicker({ genres, value, onChange }) {
  return (
    <div className="chips genre-picker">
      {genres.map((g) => (
        <button key={g} className={`chip pick ${value.includes(g) ? 'on' : ''}`}
                onClick={() => onChange(value.includes(g) ? value.filter((x) => x !== g) : [...value, g])}>{g}</button>
      ))}
      {value.length > 0 && <button className="link-btn" onClick={() => onChange([])}>clear</button>}
    </div>
  )
}

function ProfileBlend({ profile, on, setOn, blend, setBlend }) {
  return (
    <div>
      <label className="row small">
        <input type="checkbox" checked={on} disabled={!profile.songs.length} onChange={(e) => setOn(e.target.checked)} />
        Tailor to my music profile {profile.songs.length ? `(${profile.songs.length} songs)` : '(add songs in My Music)'}
      </label>
      {on && profile.songs.length > 0 && (
        <div className="slider">
          <div className="row-between small"><span>Profile influence</span><span className="val">{Math.round(blend * 100)}%</span></div>
          <input type="range" min="0.05" max="0.8" step="0.05" value={blend} onChange={(e) => setBlend(+e.target.value)} />
        </div>
      )}
    </div>
  )
}

/* ---------------- Mood Mixer: quiz on first visit, compact panel afterwards ---------------- */
function Mixer({ meta, profile, feedback, setErr }) {
  const init = Object.fromEntries(meta.sliders.map((s) => [s.key, 0.5]))
  const [values, setValues] = useState(init)
  const [ignored, setIgnored] = useState({})
  const [genres, setGenres] = useState([])
  const [blend, setBlend] = useState(0.3)
  const [useBlend, setUseBlend] = useState(profile.songs.length > 0)
  const [mode, setMode] = useState('quiz') // quiz (fresh page load) | panel (after generating, or skipped)
  const r = useRun(setErr, feedback)

  const submit = () => {
    const body = {
      features: values,
      weights: Object.fromEntries(meta.sliders.map((s) => [s.key, ignored[s.key] ? 0 : 1])),
      genres,
      profile_ids: useBlend ? profile.songs.map((s) => s.id) : [],
      profile_weight: useBlend ? blend : 0,
    }
    setMode('panel')
    r.run(api.recommend, body)
  }
  const shared = { meta, values, setValues, ignored, setIgnored, genres, setGenres, profile, useBlend, setUseBlend, blend, setBlend, submit, busy: r.phase === 'loading' }

  if (r.phase === 'animating') return <Narrowing stages={r.data.stages} onDone={r.finish} />
  return (
    <>
      {mode === 'quiz'
        ? <Quiz {...shared} onSkip={() => setMode('panel')} onPreset={(p) => setValues(PRESETS[p])} />
        : <Panel {...shared} hasResults={r.results.length > 0} init={init} />}
      <Results r={r} profile={profile} meta={meta} />
    </>
  )
}

function Quiz({ meta, values, setValues, ignored, setIgnored, genres, setGenres, profile, useBlend, setUseBlend, blend, setBlend, submit, busy, onSkip, onPreset }) {
  const n = meta.sliders.length
  const [answered, setAnswered] = useState(new Set())
  const refs = useRef([])
  const show = useDisplay(meta)
  const goTo = (i) => setTimeout(() => refs.current[i]?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 350)
  const answer = (i, skip = false) => {
    setIgnored((g) => ({ ...g, [meta.sliders[i].key]: skip }))
    setAnswered((a) => new Set(a).add(i))
    goTo(i + 1)
  }
  const current = Math.min(answered.size === 0 ? 0 : Math.max(...answered) + 1, n)

  return (
    <div className="quiz">
      <div className="quiz-progress">
        <div className="bar"><div style={{ width: `${(answered.size / n) * 100}%` }} /></div>
        <span className="small muted">{answered.size}/{n}</span>
        <button className="link-btn small" onClick={onSkip}>Show all sliders at once</button>
      </div>

      <section className="q-card intro" ref={(el) => (refs.current[-1] = el)}>
        <div className="q-emoji">🎧</div>
        <h1>Let's find your sound</h1>
        <p className="muted">{n} quick questions — drag each slider, and we'll scroll you to the next one.</p>
        <div className="row wrap center-row">
          <button className="primary" onClick={() => goTo(0)}>Start ↓</button>
          <button className="ghost" onClick={onSkip}>Skip the quiz — show all sliders</button>
        </div>
        <p className="small muted">…or start from a vibe:</p>
        <div className="row wrap center-row">
          {Object.keys(PRESETS).map((p) => (
            <button key={p} className="ghost small-btn" onClick={() => { onPreset(p); setAnswered(new Set(meta.sliders.map((_, i) => i))); goTo(n) }}>{p}</button>
          ))}
        </div>
      </section>

      {meta.sliders.map((s, i) => (
        <section key={s.key} ref={(el) => (refs.current[i] = el)}
                 className={`q-card ${i > current ? 'ahead' : ''} ${answered.has(i) ? 'done' : ''}`}>
          <div className="q-num">{i + 1} / {n} {answered.has(i) && '✓'}</div>
          <div className="q-emoji">{s.emoji}</div>
          <h2>{s.question}</h2>
          <div className="q-value">{ignored[s.key] ? "doesn't matter" : show(s.key, values[s.key])}</div>
          <input type="range" min="0" max="1" step="0.01" value={values[s.key]} className="big-range"
                 onChange={(e) => { setValues({ ...values, [s.key]: +e.target.value }); if (ignored[s.key]) setIgnored({ ...ignored, [s.key]: false }) }}
                 onPointerUp={() => answer(i)} onKeyUp={(e) => e.key === 'Enter' && answer(i)} />
          <div className="row-between small muted q-ends"><span>{s.low}</span><span>{s.high}</span></div>
          <div className="row center-row">
            <button className="ghost" onClick={() => answer(i)}>Next ↓</button>
            <button className="link-btn" onClick={() => answer(i, true)}>Doesn't matter</button>
          </div>
        </section>
      ))}

      <section className={`q-card ${current < n ? 'ahead' : ''}`} ref={(el) => (refs.current[n] = el)}>
        <div className="q-emoji">🎯</div>
        <h2>Any genres in mind? <span className="muted small">(optional)</span></h2>
        <GenrePicker genres={meta.genres} value={genres} onChange={setGenres} />
        <ProfileBlend profile={profile} on={useBlend} setOn={setUseBlend} blend={blend} setBlend={setBlend} />
        <button className="primary big" disabled={busy} onClick={submit}>{busy ? 'Thinking…' : `Find my ${TOTAL} songs →`}</button>
      </section>
    </div>
  )
}

function Panel({ meta, values, setValues, ignored, setIgnored, genres, setGenres, profile, useBlend, setUseBlend, blend, setBlend, submit, busy, hasResults, init }) {
  const show = useDisplay(meta)
  return (
    <section className="panel">
      <div className="row-between">
        <h2>{hasResults ? 'Adjust your mix' : 'How are you feeling?'}</h2>
        <div className="row wrap">
          {Object.keys(PRESETS).map((p) => <button key={p} className="ghost small-btn" onClick={() => setValues(PRESETS[p])}>{p}</button>)}
          <button className="ghost small-btn" onClick={() => { setValues(init); setIgnored({}) }}>Reset</button>
        </div>
      </div>
      <div className="sliders">
        {meta.sliders.map((s) => (
          <div key={s.key} className={`slider ${ignored[s.key] ? 'off' : ''}`}>
            <div className="row-between">
              <label>{s.emoji} {s.label}</label>
              <span className="val">{ignored[s.key] ? 'any' : show(s.key, values[s.key])}</span>
            </div>
            <input type="range" min="0" max="1" step="0.01" value={values[s.key]} disabled={ignored[s.key]}
                   onChange={(e) => setValues({ ...values, [s.key]: +e.target.value })} />
            <div className="row-between tiny muted">
              <span>{s.low}</span>
              <label className="ignore"><input type="checkbox" checked={!!ignored[s.key]}
                onChange={(e) => setIgnored({ ...ignored, [s.key]: e.target.checked })} /> doesn't matter</label>
              <span>{s.high}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="options">
        <div>
          <label className="muted small">Genres (optional)</label>
          <GenrePicker genres={meta.genres} value={genres} onChange={setGenres} />
        </div>
        <ProfileBlend profile={profile} on={useBlend} setOn={setUseBlend} blend={blend} setBlend={setBlend} />
      </div>
      <button className="primary" disabled={busy} onClick={submit}>
        {busy ? 'Thinking…' : hasResults ? `Start over with these sliders →` : `Find my ${TOTAL} songs →`}
      </button>
    </section>
  )
}

/* ---------------- For You ---------------- */
function ForYou({ meta, profile, feedback, setErr, goProfile }) {
  const r = useRun(setErr, feedback)
  if (!profile.songs.length) {
    return (
      <section className="panel center">
        <h2>Recommendations from your music</h2>
        <p className="muted">Import a playlist or add a few favourite songs first.</p>
        <button className="primary" onClick={goProfile}>Set up My Music →</button>
      </section>
    )
  }
  if (r.phase === 'animating') return <Narrowing stages={r.data.stages} onDone={r.finish} />
  return (
    <>
      <section className="panel">
        <div className="row-between">
          <div>
            <h2>For You</h2>
            <p className="muted small">From the {profile.songs.length} songs in your profile: item-based k-NN, re-ranked by the genre tree's read of your taste and by your personal taste tree.</p>
          </div>
          <button className="primary" disabled={r.phase === 'loading'}
                  onClick={() => r.run(api.recommendProfile, { profile_ids: profile.songs.map((s) => s.id) })}>
            {r.phase === 'loading' ? 'Thinking…' : r.results.length ? 'Start over' : 'Get my picks →'}
          </button>
        </div>
      </section>
      <Results r={r} profile={profile} meta={meta} />
    </>
  )
}

/* ---------------- My Music ---------------- */
function Profile({ meta, profile, feedback, setErr }) {
  const [text, setText] = useState('')
  const [url, setUrl] = useState('')
  const [q, setQ] = useState('')
  const [hits, setHits] = useState([])
  const [report, setReport] = useState(null)
  const [busy, setBusy] = useState(false)
  const [taste, setTaste] = useState(null)

  useEffect(() => { api.personal(feedback.fb).then(setTaste).catch(() => {}) }, [feedback.fb])
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return }
    const t = setTimeout(() => api.search(q).then((r) => setHits(r.results)).catch(() => {}), 250)
    return () => clearTimeout(t)
  }, [q])

  const doImport = async (fn) => {
    setBusy(true); setErr('')
    try { const r = await fn(); profile.add(r.matched); setReport(r) } catch (e) { setErr(e.message) }
    setBusy(false)
  }

  return (
    <>
      <section className="panel two-col">
        <div>
          <h3>Import a playlist link</h3>
          <p className="muted small">
            A public <b>Spotify</b> playlist or album (no login, first 100 songs)
            {meta.integrations.youtube ? <>, or a public <b>YouTube / YouTube Music</b> playlist.</> : '.'}
          </p>
          <input placeholder="https://open.spotify.com/playlist/…" value={url} onChange={(e) => setUrl(e.target.value)} />
          <button className="primary" disabled={busy || !url} onClick={() => doImport(() => api.importLink(url))}>
            {busy ? 'Importing…' : 'Import link'}
          </button>
        </div>
        <div>
          <h3>Paste songs or upload a CSV</h3>
          <p className="muted small">
            One <code>Song - Artist</code> per line, or a CSV export. For Apple Music, Amazon Music or private playlists,
            export with <a href="https://www.tunemymusic.com" target="_blank" rel="noreferrer">TuneMyMusic</a> (free) → "Export to file".
          </p>
          <textarea rows={4} placeholder={'Blinding Lights - The Weeknd\nCreep - Radiohead'} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row">
            <button className="primary" disabled={busy || !text.trim()} onClick={() => doImport(() => api.importText(text))}>Import</button>
            <label className="ghost button">Upload CSV/TXT
              <input type="file" accept=".csv,.txt" hidden onChange={async (e) => {
                const f = e.target.files?.[0]; if (f) { const t = await f.text(); setText(t); doImport(() => api.importText(t)) }
              }} />
            </label>
          </div>
        </div>
      </section>

      {report && (
        <div className="panel small">
          Matched <b>{report.matched.length}</b> songs to the library.
          {report.unmatched_count > 0 && <> {report.unmatched_count} weren't in it (e.g. {report.unmatched.slice(0, 3).join('; ')}).</>}
        </div>
      )}

      <section className="panel">
        <h3>Search the library & add favourites</h3>
        <input placeholder="Search a song or artist…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="list">
          {hits.map((s) => (
            <div key={s.id} className="list-row">
              <span><b>{s.title}</b> <span className="muted">— {s.artist}{s.year ? ` · ${s.year}` : ''}</span></span>
              {profile.ids.has(s.id) ? <span className="muted small">added</span>
                : <button className="link-btn" onClick={() => profile.add([s])}>+ Add</button>}
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <TasteTree info={taste} onReset={feedback.reset} />
      </section>

      <section className="panel">
        <div className="row-between">
          <h3>Your profile · {profile.songs.length} songs</h3>
          {profile.songs.length > 0 && <button className="link-btn" onClick={profile.clear}>Clear all</button>}
        </div>
        <div className="list">
          {profile.songs.map((s) => (
            <div key={s.id} className="list-row">
              <span><b>{s.title}</b> <span className="muted">— {s.artist}</span> {s.genre && <span className="chip">{s.genre}</span>}</span>
              <button className="link-btn" onClick={() => profile.remove(s.id)}>remove</button>
            </div>
          ))}
        </div>
      </section>
    </>
  )
}
