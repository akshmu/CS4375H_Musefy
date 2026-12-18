import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronDown, Copy, Disc3, Download, Heart, Plus, RefreshCw } from 'lucide-react'
import { api } from './api'

// receipt 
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
        <div className="count">{shown.toLocaleString()}</div>
        <div className="kicker muted">songs still in the running</div>
        <ol>
          {stages.map((s, i) => (
            <li key={i} className={i < step ? 'done' : i === step ? 'active' : ''}>
              <span>{s.label}</span><span className="lead" /><b>{i <= step ? s.count.toLocaleString() : '—'}</b>
            </li>
          ))}
        </ol>
        <div className="foot"><span>Click to skip</span></div>
      </div>
    </div>
  )
}

// song cards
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

// song results display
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
          <button className="btn primary" disabled={busy || nLiked >= total} onClick={onRegenerate}>
            <RefreshCw size={16} className={busy ? 'spin' : ''} /> {busy ? 'Finding…' : `Keep ${nLiked}, swap ${total - nLiked}`}
          </button>
          <button className="btn sm" onClick={() => { navigator.clipboard.writeText(asText); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>
            {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : `Copy ${what}`}
          </button>
        </div>
      </div>
      <div className="grid">
        {results.map((s, i) => (
          <SongCard key={s.id} song={s} rank={i + 1} onAdd={onAdd} inProfile={profileIds?.has(s.id)}
                    liked={liked?.has(s.id)} onToggle={onToggle} />
        ))}
      </div>
    </section>
  )
}

/* ---------------- personal taste tree, in a thought cloud ---------------- */
export function TasteTree({ info, onReset, compact }) {
  if (!info) return null
  const body = !info.active ? (
    <p className="small">{info.liked} hearts and {info.skipped} skips so far. Start learning after 2 of each — heart a few songs and swap once.</p>
  ) : (
    <>
      <p className="small">
        Trained on your {info.liked} hearts and {info.skipped} skips.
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
        <div className="who">Your taste</div>
        {body}
      </div>
      {onReset && (info.liked > 0 || info.skipped > 0) && <button className="link-btn" onClick={onReset}>Forget my hearts and skips</button>}
    </div>
  )
}
