import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight, BookOpen, Car, CloudRain, Disc3, Dumbbell, Flame, Footprints, Gauge, Guitar, History, Link,
  ListMusic, MicVocal, PartyPopper, Piano, RotateCcw, Search, SlidersHorizontal, Sparkles, Sun, X, Zap,
} from 'lucide-react'
import { api } from './api'
import {Narrowing, ResultsGrid, TasteTree } from './components'

const TOTAL = 20
const ICONS = {
  energy: Zap, valence: Sun, danceability: Footprints, tempo: Gauge, acousticness: Guitar,
  instrumentalness: Piano, speechiness: MicVocal, year: History, popularity: Flame,
}
const PRESETS = [
  ['Party', PartyPopper, { energy: 0.9, danceability: 0.9, valence: 0.85, tempo: 0.7, acousticness: 0.1, instrumentalness: 0.2, speechiness: 0.5, year: 0.8, popularity: 0.85 }],
  ['Study', BookOpen, { energy: 0.25, danceability: 0.4, valence: 0.45, tempo: 0.4, acousticness: 0.75, instrumentalness: 0.9, speechiness: 0.15, year: 0.6, popularity: 0.4 }],
  ['Wallow', CloudRain, { energy: 0.2, danceability: 0.3, valence: 0.1, tempo: 0.3, acousticness: 0.8, instrumentalness: 0.3, speechiness: 0.3, year: 0.6, popularity: 0.6 }],
  ['Workout', Dumbbell, { energy: 0.95, danceability: 0.75, valence: 0.6, tempo: 0.85, acousticness: 0.05, instrumentalness: 0.3, speechiness: 0.6, year: 0.8, popularity: 0.75 }],
  ['Karaoke', Car, { energy: 0.7, danceability: 0.65, valence: 0.8, tempo: 0.6, acousticness: 0.4, instrumentalness: 0.2, speechiness: 0.3, year: 0.4, popularity: 0.85 }],
]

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

// every heart / skip ever made -> training data for the personal decision tree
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

  useEffect(() => { api.meta().then(setMeta).catch((e) => setErr(`Can't reach the server: ${e.message}`)) }, [])

  return (
    <>
      <div className="app">
        <header>
          <a className="logo" href="/" aria-label="Muse.fy home">
            <span className="icon-tile" style={{ width: 44, height: 44, borderRadius: 10 }}><Disc3 size={24} strokeWidth={2.2} /></span>
            <span>muse<span className="dot">.</span>fy</span>
          </a>
          <nav className="tabs" aria-label="Sections">
            <button className={tab === 'mixer' ? 'on' : ''} onClick={() => setTab('mixer')}><SlidersHorizontal size={16} /> Mixer</button>
            <button className={tab === 'foryou' ? 'on' : ''} onClick={() => setTab('foryou')}>
              <Sparkles size={16} /> For you {profile.songs.length > 0 && <span className="badge">{profile.songs.length}</span>}
            </button>
          </nav>
        </header>
        {err && <div className="error" role="alert">{err}<button aria-label="Dismiss" onClick={() => setErr('')}><X size={18} /></button></div>}
        {!meta ? (
          <div className="center kicker muted">{err ? '' : 'Queuing...'}</div>
        ) : (
          <main>
            {/* tabs stay mounted so switching keeps results and slider settings */}
            <div hidden={tab !== 'mixer'}><Mixer meta={meta} profile={profile} feedback={feedback} setErr={setErr} /></div>
            <div hidden={tab !== 'foryou'}>
              <div className="for-you-layout">
                <ForYou meta={meta} profile={profile} feedback={feedback} setErr={setErr} />
                <ProfileTools meta={meta} profile={profile} setErr={setErr} />
              </div>
            </div>
          </main>
        )}
      </div>
    </>
  )
}

/* ---------------- results state: first run, hearts, swap ---------------- */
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
      if (!d.results?.length) throw new Error('No new songs matched — loosen a slider or drop a genre.')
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
    </>
  )
}

/* ---------------- shared slider bits ---------------- */
function useDisplay(meta) {
  return (key, v) => {
    const q = meta.quantiles?.[key]
    if (key === 'year' && meta.model.has_years && q) return `${Math.round(q[Math.round(v * 100)])}`
    if (key === 'tempo' && q) return `${Math.round(q[Math.round(v * 100)])} bpm`
    return `${Math.round(v * 100)}`
  }
}

function Range({ value, onChange, ...rest }) {
  return <input type="range" min="0" max="1" step="0.01" value={value}
                style={{ '--pct': `${value * 100}%` }} onChange={(e) => onChange(+e.target.value)} {...rest} />
}

function GenrePicker({ genres, value, onChange }) {
  return (
    <div className="chips">
      {genres.map((g) => (
        <button key={g} className={`chip pick ${value.includes(g) ? 'on' : ''}`} aria-pressed={value.includes(g)}
                onClick={() => onChange(value.includes(g) ? value.filter((x) => x !== g) : [...value, g])}>{g}</button>
      ))}
      {value.length > 0 && <button className="link-btn" onClick={() => onChange([])}>clear</button>}
    </div>
  )
}

function ProfileBlend({ profile, on, setOn, blend, setBlend }) {
  return (
    <div>
      <label className="row small" style={{ fontWeight: 600 }}>
        <input type="checkbox" checked={on} disabled={!profile.songs.length} onChange={(e) => setOn(e.target.checked)} />
        Lean toward my profile {profile.songs.length ? `(${profile.songs.length} songs)` : '— add songs in For you'}
      </label>
      {on && profile.songs.length > 0 && (
        <div className="slider" style={{ marginTop: '.6rem' }}>
          <div className="head small">Profile weight <span className="val">{Math.round(blend * 100)}%</span></div>
          <input type="range" min="0.05" max="0.8" step="0.05" value={blend} style={{ '--pct': `${((blend - 0.05) / 0.75) * 100}%` }}
                 onChange={(e) => setBlend(+e.target.value)} />
        </div>
      )}
    </div>
  )
}

/* ---------------- Mixer: compact all-sliders panel ---------------- */
function Mixer({ meta, profile, feedback, setErr }) {
  const init = Object.fromEntries(meta.sliders.map((s) => [s.key, 0.5]))
  const [values, setValues] = useState(init)
  const [ignored, setIgnored] = useState({})
  const [genres, setGenres] = useState([])
  const [blend, setBlend] = useState(0.3)
  const [useBlend, setUseBlend] = useState(profile.songs.length > 0)
  const r = useRun(setErr, feedback)

  const submit = () => {
    const body = {
      features: values,
      weights: Object.fromEntries(meta.sliders.map((s) => [s.key, ignored[s.key] ? 0 : 1])),
      genres,
      profile_ids: useBlend ? profile.songs.map((s) => s.id) : [],
      profile_weight: useBlend ? blend : 0,
    }
    r.run(api.recommend, body)
  }
  const shared = { meta, values, setValues, ignored, setIgnored, genres, setGenres, profile, useBlend, setUseBlend, blend, setBlend, submit, busy: r.phase === 'loading' }

  if (r.phase === 'animating') return <Narrowing stages={r.data.stages} onDone={r.finish} />
  return (
    <>
      <Panel {...shared} hasResults={r.results.length > 0} init={init} />
      <Results r={r} profile={profile} meta={meta} />
    </>
  )
}

function Panel({ meta, values, setValues, ignored, setIgnored, genres, setGenres, profile, useBlend, setUseBlend, blend, setBlend, submit, busy, hasResults, init }) {
  const show = useDisplay(meta)
  return (
    <div className="mixer">
      <section className="panel">
        <div className="row-between">
          <div>
            <h2>{hasResults ? 'Adjust your mix' : 'Set your sliders'}</h2>
          </div>
          <button className="btn sm square" onClick={() => { setValues(init); setIgnored({}) }}><RotateCcw size={14} /> Reset</button>
        </div>
        <div className="sliders">
          {meta.sliders.map((s) => {
            const Icon = ICONS[s.key] || Disc3
            return (
              <div key={s.key} className={`slider ${ignored[s.key] ? 'off' : ''}`}>
                <div className="head"><Icon size={16} /> {s.label} <span className="val">{ignored[s.key] ? 'any' : show(s.key, values[s.key])}</span></div>
                <Range value={values[s.key]} disabled={ignored[s.key]} aria-label={s.label} onChange={(v) => setValues({ ...values, [s.key]: v })} />
                <div className="ends">
                  <span>{s.low}</span>
                  <label className="ignore"><input type="checkbox" checked={!!ignored[s.key]}
                    onChange={(e) => setIgnored({ ...ignored, [s.key]: e.target.checked })} /> any</label>
                  <span>{s.high}</span>
                </div>
              </div>
            )
          })}
        </div>
        <button className="btn primary big" disabled={busy} onClick={submit}>
          {busy ? 'Finding…' : hasResults ? 'Rerun with these sliders' : `Find my ${TOTAL} songs`} <ArrowRight size={18} />
        </button>
      </section>
      <aside className="side">
        <section className="panel">
          <div className="kicker">Moods</div>
          <div className="chips" style={{ marginTop: '.6rem' }}>
            {PRESETS.map(([name, Icon, v]) => <button key={name} className="chip pick" onClick={() => setValues(v)}><Icon size={14} /> {name}</button>)}
          </div>
        </section>
        <section className="panel">
          <div className="kicker">Genres</div>
          <div style={{ marginTop: '.6rem' }}><GenrePicker genres={meta.genres} value={genres} onChange={setGenres} /></div>
        </section>
        <section className="panel"><ProfileBlend profile={profile} on={useBlend} setOn={setUseBlend} blend={blend} setBlend={setBlend} /></section>
      </aside>
    </div>
  )
}

/* ---------------- For you ---------------- */
function ForYou({ meta, profile, feedback, setErr }) {
  const r = useRun(setErr, feedback)
  const hasProfile = profile.songs.length > 0
  return (
    <div className="for-you-main">
      {hasProfile ? (
        <section className="panel row-between for-you-header">
          <div style={{ maxWidth: 620 }}>
            <div className="kicker muted">From your {profile.songs.length} profile songs</div>
            <h2>Recommendations just for you.</h2>
            <p className="small muted">Neighbours of each of your songs, re-ranked by your taste genres and your personal tree.</p>
          </div>
          <button className="btn primary big" disabled={r.phase === 'loading'}
                  onClick={() => r.run(api.recommendProfile, { profile_ids: profile.songs.map((s) => s.id) })}>
            {r.phase === 'loading' ? 'Finding…' : r.results.length ? 'Start fresh' : `Get ${TOTAL} picks`} <ArrowRight size={18} />
          </button>
        </section>
      ) : (
        <section className="panel empty for-you-header">
          <span className="icon-tile dark"><ListMusic size={26} /></span>
          <div>
            <h2>Build your profile.</h2>
            <p className="muted">Import a public Spotify playlist or search for songs to get recommendations here.</p>
          </div>
        </section>
      )}
      <ProfileSummary profile={profile} feedback={feedback} />
      <div className="for-you-results">
        {r.phase === 'animating'
          ? <Narrowing stages={r.data.stages} onDone={r.finish} />
          : <Results r={r} profile={profile} meta={meta} />}
      </div>
    </div>
  )
}

function ProfileSummary({ profile, feedback }) {
  const [taste, setTaste] = useState(null)
  const [showAll, setShowAll] = useState(false)
  const list = showAll ? profile.songs : profile.songs.slice(0, 8)

  useEffect(() => { api.personal(feedback.fb).then(setTaste).catch(() => {}) }, [feedback.fb])

  return (
    <div className="profile-summary">
      <section className="panel">
        <div className="row-between">
          <h3>Your music · {profile.songs.length} songs</h3>
          {profile.songs.length > 0 && <button className="link-btn" onClick={profile.clear}>Remove all</button>}
        </div>
        {profile.songs.length === 0 ? <p className="small muted">Nothing yet — import a playlist or search above.</p> : (
          <div className="list">
            {list.map((s) => (
              <div key={s.id} className="list-row">
                <span><b>{s.title}</b> <span className="muted">— {s.artist}</span> {s.genre && s.genre !== 'other' && <span className="chip">{s.genre}</span>}</span>
                <button className="link-btn" aria-label={`Remove ${s.title}`} onClick={() => profile.remove(s.id)}><X size={14} /></button>
              </div>
            ))}
          </div>
        )}
        {profile.songs.length > 8 && (
          <button className="link-btn" style={{ marginTop: '.5rem' }} onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show fewer' : `Show all ${profile.songs.length}`}
          </button>
        )}
      </section>
      <div className="profile-taste">
        <TasteTree info={taste} onReset={feedback.reset} />
      </div>
    </div>
  )
}

/* ---------------- music import and search sidebar ---------------- */
function ProfileTools({ meta, profile, setErr }) {
  const [url, setUrl] = useState('')
  const [q, setQ] = useState('')
  const [hits, setHits] = useState([])
  const [report, setReport] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return }
    const t = setTimeout(() => api.search(q).then((r) => setHits(r.results)).catch(() => {}), 250)
    return () => clearTimeout(t)
  }, [q])

  const importPlaylist = async () => {
    setBusy(true); setErr('')
    try { const r = await api.importLink(url); profile.add(r.matched); setReport(r) } catch (e) { setErr(e.message) }
    setBusy(false)
  }

  return (
    <aside className="music-sidebar">
        <section className="panel">
          <div className="row"><span className="icon-tile"><Link size={24} /></span><h3>Import a playlist</h3></div>
          <p className="small muted">(public Spotify playlists only)</p>
          <input placeholder="https://open.spotify.com/playlist/…" value={url} onChange={(e) => setUrl(e.target.value)} />
          <div><button className="btn primary" disabled={busy || !url} onClick={importPlaylist}>
            {busy ? 'Importing…' : 'Import playlist'}</button></div>
        </section>

        {report && (
          <div className="notice small">
            Added <b>{report.matched.length}</b> songs.
            {report.unmatched_count > 0 && <> {report.unmatched_count} aren't in the library (e.g. {report.unmatched.slice(0, 3).join('; ')}).</>}
          </div>
        )}

        <section className="panel">
          <div className="row"><Search size={18} /><h3>Search {meta.model.songs.toLocaleString()} songs</h3></div>
          <input style={{ marginTop: '.7rem' }} placeholder="Song or artist" value={q} onChange={(e) => setQ(e.target.value)} />
          {hits.length > 0 && (
            <div className="list">
              {hits.map((s) => (
                <div key={s.id} className="list-row">
                  <span><b>{s.title}</b> <span className="muted">— {s.artist}{s.year ? ` · ${s.year}` : ''}</span></span>
                  {profile.ids.has(s.id) ? <span className="kicker muted">added</span>
                    : <button className="btn sm" onClick={() => profile.add([s])}>Add</button>}
                </div>
              ))}
            </div>
          )}
        </section>
    </aside>
  )
}
