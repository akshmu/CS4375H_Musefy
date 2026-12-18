import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronDown, Copy, Disc3, Download, Heart, Plus, RefreshCw } from 'lucide-react'
import { api } from './api'

/* ---------------- receipt: the library narrowing down, stage by stage ---------------- */
export function Narrowing({ stages, onDone }) {
  const [step, setStep] = useState(0)
  const [shown, setShown] = useState(stages[0]?.count ?? 0)

  useEffect(() => {
    if (step >= stages.length) {
      const t = setTimeout(onDone, 450)
      return () => clearTimeout(t)
    }
    const from = step === 0 ? stages[0].count : stages[step - 1].count
    const to = stages[step].count
    const start = performance.now()
    let raf
    const tick = (now) => {
      const p = Math.min(1, (now - start) / 480)
      setShown(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3))))
      if (p < 1) raf = requestAnimationFrame(tick)
      else setTimeout(() => setStep((s) => s + 1), 140)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [step]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="receipt-wrap">
      <div className="receipt clickable" onClick={onDone} title="Click to skip">
        <div className="row-between kicker"><span>Muse.fy · narrowing</span><span>{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div>
        <div className="count">{shown.toLocaleString()}</div>
        <div className="kicker muted">songs still in the running</div>
        <ol>
          {stages.map((s, i) => (
            <li key={i} className={i < step ? 'done' : i === step ? 'active' : ''}>
              <span>{s.label}</span><span className="lead" /><b>{i <= step ? s.count.toLocaleString() : '—'}</b>
            </li>
          ))}
        </ol>
        <div className="foot"><span>Click to skip</span><span>Thank you for listening</span></div>
      </div>
    </div>
  )
}

/* ---------------- song card (taped polaroid) ---------------- */
export function SongCard({ song, rank, onAdd, inProfile, liked, onToggle }) {
  const [art, setArt] = useState(null)
  useEffect(() => {
    let live = true
    api.art(song.id).then((r) => live && setArt(r.url)).catch(() => {})
    return () => { live = false }
  }, [song.id])
  const q = encodeURIComponent(`${song.title} ${song.artist.split(',')[0]}`)
  const top = Object.entries(song.attributes).filter(([k]) => k !== 'Popularity').slice(0, 8)
  return (
    <article className={`card ${liked ? 'liked' : ''}`}>
      <div className={`art ${onToggle ? 'clickable' : ''}`} style={art ? { backgroundImage: `url(${art})` } : undefined}
           onClick={onToggle ? () => onToggle(song.id) : undefined}>
        {!art && <Disc3 size={64} strokeWidth={1.25} />}
        {rank != null && <span className="rank">{String(rank).padStart(2, '0')}</span>}
        {onToggle && (
          <button className={`heart ${liked ? 'on' : ''}`} aria-pressed={!!liked}
                  aria-label={liked ? `Unlike ${song.title}` : `Like ${song.title}`}
                  onClick={(e) => { e.stopPropagation(); onToggle(song.id) }}>
            <Heart size={20} strokeWidth={2.4} fill={liked ? '#141414' : 'none'} />
          </button>
        )}
        {song.match != null && <span className="match">{Math.round(song.match)}% match</span>}
        {song.kept && <span className="kept">KEPT</span>}
      </div>
      <div className="card-body">
        <div className="title" title={song.title}>{song.title}</div>
        <div className="artist ellipsis" title={song.artist}>{song.artist}</div>
        {song.because && <div className="because ellipsis" title={song.because}>
          {song.because.startsWith('same artist') ? song.because : `because you like ${song.because}`}</div>}
        <div className="chips">
          {song.genre && song.genre !== 'other' && <span className="chip">{song.genre}</span>}
          {song.year && <span className="chip">{song.year}</span>}
          <span className="chip">{song.tempo_bpm} bpm</span>
        </div>
        <div className="bars">
          {top.map(([k, v]) => (
            <div key={k} className="bar-row" title={`${k}: higher than ${Math.round(v * 100)}% of songs`}>
              <span className="ellipsis">{k}</span>
              <div className="bar"><div style={{ width: `${v * 100}%` }} /></div>
            </div>
          ))}
        </div>
        <div className="links">
          <a href={`https://open.spotify.com/track/${song.id}`} target="_blank" rel="noreferrer">Spotify</a>
          <a href={`https://music.youtube.com/search?q=${q}`} target="_blank" rel="noreferrer">YouTube</a>
          <a href={`https://music.apple.com/us/search?term=${q}`} target="_blank" rel="noreferrer">Apple</a>
          {onAdd && !inProfile && <button className="link-btn add" onClick={() => onAdd(song)}><Plus size={12} /> profile</button>}
        </div>
      </div>
    </article>
  )
}

export function ResultsGrid({ results, onAdd, profileIds, liked, onToggle, onRegenerate, busy, round, total = 20 }) {
  const top = useRef(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => { top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [round])
  const nLiked = liked?.size || 0
  const exportList = nLiked ? results.filter((s) => liked.has(s.id)) : results
  const asText = exportList.map((s) => `${s.title} - ${s.artist.split(',')[0]}`).join('\n')
  const csv = 'Track Name,Artist Name(s),Track URI\n' + exportList
    .map((s) => `"${s.title.replace(/"/g, '""')}","${s.artist.replace(/"/g, '""')}",spotify:track:${s.id}`).join('\n')
  const what = nLiked ? `${nLiked} liked` : `all ${results.length}`
  return (
    <section>
      <div className="results-head" ref={top}>
        <div>
          <div className="kicker muted">Round {round} · {results.length} songs</div>
          <h2>Your {results.length} songs</h2>
        </div>
        <div className="row wrap">
          <button className="btn sm" onClick={() => { navigator.clipboard.writeText(asText); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>
            {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : `Copy ${what}`}
          </button>
          <a className="btn sm" download="musefy_playlist.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`}>
            <Download size={15} /> CSV for TuneMyMusic
          </a>
        </div>
      </div>
      {onRegenerate && (
        <div className="regen">
          <span>Heart the songs you like. <b>{nLiked}</b> stay, <b>{total - nLiked}</b> get swapped for new picks like them.</span>
          <button className="btn primary" disabled={busy || nLiked >= total} onClick={onRegenerate}>
            <RefreshCw size={16} className={busy ? 'spin' : ''} /> {busy ? 'Finding…' : `Keep ${nLiked}, swap ${total - nLiked}`}
          </button>
        </div>
      )}
      <div className="grid">
        {results.map((s, i) => (
          <SongCard key={s.id} song={s} rank={i + 1} onAdd={onAdd} inProfile={profileIds?.has(s.id)}
                    liked={liked?.has(s.id)} onToggle={onToggle} />
        ))}
      </div>
    </section>
  )
}

/* ---------------- lab notes: how the model decided ---------------- */
export function Insights({ data, model }) {
  if (!data) return null
  const genres = data.taste_genres || data.predicted_genres
  return (
    <details className="notes">
      <summary>How these were picked <ChevronDown size={20} /></summary>
      {data.tree_path?.length > 0 && (
        <div className="note">
          <div><div className="kicker">01 · Decision tree</div><p className="small muted">Entropy splits your sliders followed to narrow the library.</p></div>
          <div className="path">
            {data.tree_path.map((p, i) => (
              <span key={i} className="row">
                {i > 0 && <ArrowRight size={14} className="arrow" />}
                <span className="node">{p.feature} {p.op === '<=' ? '≤' : '>'} {p.pretty}</span>
              </span>
            ))}
          </div>
        </div>
      )}
      {genres && (
        <div className="note">
          <div><div className="kicker">02 · Genre guess</div><p className="small muted">{data.taste_genres ? 'Genres the tree assigns to your profile.' : 'Genres the tree predicts for these sliders.'}</p></div>
          <div className="chips">{genres.map((g) => <span key={g.genre} className="chip">{g.genre} · {Math.round(g.score * 100)}%</span>)}</div>
        </div>
      )}
      {data.feedback && (
        <div className="note">
          <div><div className="kicker">03 · Your feedback</div><p className="small muted">Rocchio relevance feedback.</p></div>
          <p className="small">
            Target = 0.35 × sliders + 0.65 × mean(kept) + 0.2 × (kept − skipped). Bonuses for the same artist, album and genre
            ({data.feedback.genres.join(', ') || 'none'}){data.feedback.median_year ? `, and release years near ${Math.round(data.feedback.median_year)}` : ''}.
            Kept {data.feedback.kept}, skipped {data.feedback.skipped}.
          </p>
        </div>
      )}
      <div className="note">
        <div><div className="kicker">04 · k-nearest neighbours</div><p className="small muted">Ranks what the tree kept.</p></div>
        <p className="small">
          Each song is a point in 9 dimensions (percentiles of every slider). Weighted Euclidean distance finds the closest ones;
          match % = 1 − distance ÷ max distance. Two songs per artist at most.
        </p>
      </div>
      {data.personal && (
        <div className="note">
          <div><div className="kicker">05 · Personal tree</div><p className="small muted">Learns from your hearts and skips.</p></div>
          <TasteTree info={data.personal} compact />
        </div>
      )}
      {model && (
        <div className="note">
          <div><div className="kicker">Model card</div></div>
          <p className="small muted">
            {model.songs.toLocaleString()} songs · {model.genres} genres · depth {model.tree_depth}, {model.tree_leaves.toLocaleString()} leaves ·
            test accuracy {(model.tree_accuracy * 100).toFixed(1)}% (top-3 {(model.tree_top3_accuracy * 100).toFixed(1)}%) vs{' '}
            {(model.majority_baseline * 100).toFixed(1)}% for always guessing the most common genre.
          </p>
        </div>
      )}
    </details>
  )
}

/* ---------------- personal taste tree, in a thought cloud ---------------- */
export function TasteTree({ info, onReset, compact }) {
  if (!info) return null
  const body = !info.active ? (
    <p className="small">{info.liked} hearts and {info.skipped} skips so far. It starts learning after 2 of each — heart a few songs and swap once.</p>
  ) : (
    <>
      <p className="small">
        Trained on your {info.liked} hearts and {info.skipped} skips, it agrees with {Math.round(info.fit * 100)}% of them.
        {info.top_features?.length > 0 && <> You care most about <b>{info.top_features.join(', ').toLowerCase()}</b>.</>}
      </p>
      {info.rules.length === 0
        ? <p className="small muted">No single "you'll like this" pattern yet — keep rating.</p>
        : <ul className="rules">
            {info.rules.map((r, i) => (
              <li key={i}>If {r.if.join(' and ').toLowerCase()} → you heart it <span className="chip">{r.likes}/{r.total}</span></li>
            ))}
          </ul>}
    </>
  )
  if (compact) return <div>{body}</div>
  return (
    <div>
      <div className="cloud">
        <div className="who">Your taste tree says</div>
        {body}
      </div>
      {onReset && (info.liked > 0 || info.skipped > 0) && <button className="link-btn" onClick={onReset}>Forget my hearts and skips</button>}
    </div>
  )
}
