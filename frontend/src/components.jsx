import { useEffect, useRef, useState } from 'react'
import { api } from './api'

/* ---------------- loading screen: counts the library narrowing down stage by stage -------- */
export function Narrowing({ stages, onDone }) {
  const [step, setStep] = useState(0)
  const [shown, setShown] = useState(stages[0]?.count ?? 0)

  useEffect(() => {
    if (step >= stages.length) {
      const t = setTimeout(onDone, 350)
      return () => clearTimeout(t)
    }
    const from = step === 0 ? stages[0].count : stages[step - 1].count
    const to = stages[step].count
    const start = performance.now()
    const dur = 520
    let raf
    const tick = (now) => {
      const p = Math.min(1, (now - start) / dur)
      setShown(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3))))
      if (p < 1) raf = requestAnimationFrame(tick)
      else setTimeout(() => setStep((s) => s + 1), 140)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [step]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="narrowing" onClick={onDone} title="Click to skip">
      <div className="big-count">{shown.toLocaleString()}</div>
      <div className="muted">songs remaining</div>
      <ol className="stage-list">
        {stages.map((s, i) => (
          <li key={i} className={i < step ? 'done' : i === step ? 'active' : ''}>
            <span>{s.label}</span>
            <b>{i <= step ? s.count.toLocaleString() : '…'}</b>
          </li>
        ))}
      </ol>
      <div className="tiny muted">click to skip</div>
    </div>
  )
}

/* ---------------- song card ---------------- */
export function SongCard({ song, rank, onAdd, inProfile, liked, onToggle }) {
  const [art, setArt] = useState(null)
  useEffect(() => {
    let live = true
    api.art(song.id).then((r) => live && setArt(r.url)).catch(() => {})
    return () => { live = false }
  }, [song.id])
  const q = encodeURIComponent(`${song.title} ${song.artist.split(',')[0]}`)
  return (
    <div className={`card ${liked ? 'liked' : ''}`}>
      <div className="art" style={art ? { backgroundImage: `url(${art})` } : undefined}
           onClick={onToggle ? () => onToggle(song.id) : undefined}>
        {rank != null && <span className="rank">#{rank}</span>}
        {onToggle && (
          <button className={`heart ${liked ? 'on' : ''}`} title={liked ? 'Keep (click to unselect)' : 'I like this — keep it'}
                  onClick={(e) => { e.stopPropagation(); onToggle(song.id) }}>{liked ? '♥' : '♡'}</button>
        )}
        {song.kept && <span className="kept">kept</span>}
        {song.match != null && <span className="match">{Math.round(song.match)}% match</span>}
      </div>
      <div className="card-body">
        <div className="title" title={song.title}>{song.title}</div>
        <div className="artist" title={song.artist}>{song.artist}</div>
        {song.because && <div className="because" title={song.because}>
          {song.because.startsWith('same artist') ? song.because : `because you like ${song.because}`}</div>}
        <div className="chips">
          {song.genre && <span className="chip">{song.genre}</span>}
          {song.year && <span className="chip">{song.year}</span>}
          <span className="chip">{song.tempo_bpm} BPM</span>
        </div>
        {song.album && <div className="tiny muted ellipsis" title={song.album}>💿 {song.album}</div>}
        <div className="bars">
          {Object.entries(song.attributes).map(([k, v]) => (
            <div key={k} className="bar-row" title={`${k}: ${Math.round(v * 100)}th percentile`}>
              <span>{k}</span>
              <div className="bar"><div style={{ width: `${v * 100}%` }} /></div>
            </div>
          ))}
        </div>
        <div className="links">
          <a href={`https://open.spotify.com/track/${song.id}`} target="_blank" rel="noreferrer">Spotify</a>
          <a href={`https://music.youtube.com/search?q=${q}`} target="_blank" rel="noreferrer">YT Music</a>
          <a href={`https://music.apple.com/us/search?term=${q}`} target="_blank" rel="noreferrer">Apple</a>
          <a href={`https://music.amazon.com/search/${q}`} target="_blank" rel="noreferrer">Amazon</a>
          {onAdd && !inProfile && <button className="link-btn" onClick={() => onAdd(song)}>+ Profile</button>}
        </div>
      </div>
    </div>
  )
}

export function ResultsGrid({ results, onAdd, profileIds, liked, onToggle, onRegenerate, busy, round, total = 20 }) {
  const top = useRef(null)
  useEffect(() => { top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [round])
  const nLiked = liked?.size || 0
  const exportList = nLiked ? results.filter((s) => liked.has(s.id)) : results
  const asText = exportList.map((s) => `${s.title} - ${s.artist.split(',')[0]}`).join('\n')
  const csv = 'Track Name,Artist Name(s),Track URI\n' + exportList
    .map((s) => `"${s.title.replace(/"/g, '""')}","${s.artist.replace(/"/g, '""')}",spotify:track:${s.id}`).join('\n')
  const what = nLiked ? `${nLiked} liked` : 'all'
  return (
    <>
      <div className="row-between" ref={top}>
        <h2>Your {results.length} recommendations {round > 1 && <span className="muted small">· round {round}</span>}</h2>
        <div className="row">
          <button className="ghost" onClick={() => navigator.clipboard.writeText(asText)}>Copy {what}</button>
          <a className="ghost button" download="musefy_playlist.csv"
             href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`}>Download {what} (CSV)</a>
        </div>
      </div>
      {onRegenerate && (
        <div className="regen panel">
          <span>
            Tap ♡ on the songs you like. <b>{nLiked}</b> selected — they stay, and the other{' '}
            <b>{total - nLiked}</b> get replaced with new picks based on their sound, artists, albums, genres{' '}
            and years.
          </span>
          <button className="primary" disabled={busy || nLiked >= total} onClick={onRegenerate}>
            {busy ? 'Regenerating…' : `↻ Keep ${nLiked}, get ${total - nLiked} new`}
          </button>
        </div>
      )}
      <p className="muted small">
        Tip: the CSV imports into any service with <a href="https://www.tunemymusic.com" target="_blank" rel="noreferrer">TuneMyMusic</a> or Soundiiz.
      </p>
      <div className="grid">
        {results.map((s, i) => (
          <SongCard key={s.id} song={s} rank={i + 1} onAdd={onAdd} inProfile={profileIds?.has(s.id)}
                    liked={liked?.has(s.id)} onToggle={onToggle} />
        ))}
      </div>
    </>
  )
}

/* ---------------- "how the model decided" panel ---------------- */
export function Insights({ data, model }) {
  if (!data) return null
  return (
    <details className="panel insights" open>
      <summary>How the algorithms picked these</summary>
      {data.tree_path?.length > 0 && (
        <>
          <h4>Decision-tree path (entropy / information-gain splits)</h4>
          <div className="path">
            {data.tree_path.map((p, i) => (
              <span key={i} className="node">{p.feature} {p.op === '<=' ? '≤' : '>'} {p.pretty}</span>
            ))}
          </div>
        </>
      )}
      {(data.predicted_genres || data.taste_genres) && (
        <>
          <h4>{data.taste_genres ? 'Your taste genres (tree classifier)' : 'Genre the tree predicts for your sliders'}</h4>
          <div className="chips">
            {(data.taste_genres || data.predicted_genres).map((g) => (
              <span key={g.genre} className="chip">{g.genre} · {Math.round(g.score * 100)}%</span>
            ))}
          </div>
        </>
      )}
      {data.profile?.taste_genres && (
        <>
          <h4>Profile blend ({Math.round(data.profile.blend * 100)}%, {data.profile.songs_used} songs)</h4>
          <div className="chips">
            {data.profile.taste_genres.map((g) => <span key={g.genre} className="chip">{g.genre}</span>)}
          </div>
        </>
      )}
      {data.feedback && (
        <>
          <h4>Relevance feedback (Rocchio)</h4>
          <p className="small muted">
            Target = 0.35 · original + 0.65 · mean(kept songs) + 0.2 · (kept − skipped). Then decision-tree routing, k-NN,
            plus songs by artists you kept, re-ranked with bonuses for the same artist, album, genre
            ({data.feedback.genres.join(', ')}){data.feedback.median_year ? ` and release years near ${Math.round(data.feedback.median_year)}` : ''}.
            Kept {data.feedback.kept}, skipped {data.feedback.skipped}.
          </p>
        </>
      )}
      <TasteTree info={data.personal} />
      <h4>k-NN</h4>
      <p className="small muted">
        Songs are vectors of 9 percentile-normalised features (8 sounds + era/popularity). Inside the subset the tree selected, sklearn
        NearestNeighbors finds the closest songs by weighted Euclidean distance; match % = 1 − distance / max distance.
        At most 2 songs per artist are kept for variety.
      </p>
      {model && (
        <p className="small muted">
          Genre tree: {model.songs.toLocaleString()} songs · {model.genres} genres · depth {model.tree_depth}, {model.tree_leaves} leaves ·
          test accuracy {(model.tree_accuracy * 100).toFixed(1)}% (top-3 {(model.tree_top3_accuracy * 100).toFixed(1)}%)
          vs {(model.majority_baseline * 100).toFixed(1)}% for always guessing the most common genre.
        </p>
      )}
    </details>
  )
}

/* ---------------- personal taste tree (trained on this user's ♥ / skips) ---------------- */
export function TasteTree({ info, onReset }) {
  if (!info) return null
  return (
    <div className="taste-tree">
      <h4>Your personal taste tree</h4>
      {!info.active ? (
        <p className="small muted">
          {info.liked} ♥ · {info.skipped} skipped so far. {info.note}
        </p>
      ) : (
        <>
          <p className="small muted">
            A decision tree (depth {info.depth}, entropy) trained on your {info.liked} ♥ and {info.skipped} skipped songs. It fits{' '}
            {Math.round(info.fit * 100)}% of your clicks, and its score shifts every new recommendation.
            {info.top_features?.length > 0 && <> What matters most to you: <b>{info.top_features.join(', ')}</b>.</>}
          </p>
          {info.rules.length === 0 && <p className="small muted">No clear "you ♥ this" pattern yet. Keep rating songs and it'll find one.</p>}
          <ul className="rules">
            {info.rules.map((r, i) => (
              <li key={i}>
                <span className="muted">If </span>{r.if.join(' and ')} <span className="muted">→ you ♥ it</span>{' '}
                <span className="chip">{r.likes}/{r.total}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {onReset && (info.liked > 0 || info.skipped > 0) && <button className="link-btn" onClick={onReset}>Reset what it learned</button>}
    </div>
  )
}
