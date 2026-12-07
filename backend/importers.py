"""Turning a user's music into library songs - no logins or paid accounts needed.

- Pasted text / CSV exports (Exportify, TuneMyMusic, Soundiiz) -> any platform
- Public Spotify playlist/album links -> Spotify's public embed page (first 100 tracks)
- Public YouTube / YouTube Music playlist links -> YouTube Data API v3 (free API key)
- Album art -> Spotify's public oEmbed endpoint (no key)
"""
from __future__ import annotations

import csv
import io
import json
import os
import re
from functools import lru_cache

import requests

SPOTIFY_ID = re.compile(r"(?:spotify:track:|open\.spotify\.com/(?:intl-[a-z]+/)?track/)([A-Za-z0-9]{22})")
SPOTIFY_LIST = re.compile(r"(?:spotify:(playlist|album):|open\.spotify\.com/(?:intl-[a-z]+/)?(?:embed/)?(playlist|album)/)([A-Za-z0-9]{22})")
YT_PLAYLIST = re.compile(r"[?&]list=([A-Za-z0-9_-]+)")
SEPARATORS = [" - ", " – ", " — ", " by ", "\t"]
_noise = re.compile(r"(?i)[\(\[](official|lyric|audio|video|visuali[sz]er|hd|4k|mv|m/v)[^\)\]]*[\)\]]")
UA = {"User-Agent": "Mozilla/5.0 (Muse.fy class project)"}


def resolve_pairs(rec, items):
    """items: list of (title, artist, spotify_id|None) -> matched library songs + unmatched strings."""
    rows, unmatched, seen = [], [], set()
    for title, artist, tid in items:
        row = rec.match(title, artist, tid)
        if row is None and artist and not tid:
            row = rec.match(artist, title)  # maybe "Artist - Song"
        if row is None and tid and title:
            row = rec.match(title, artist)
        if row is None:
            unmatched.append(f"{title} — {artist}".strip(" —"))
        elif row not in seen:
            seen.add(row)
            rows.append(row)
    return {"matched": rec.songs(rows), "unmatched": unmatched[:50], "unmatched_count": len(unmatched)}


def parse_text(text: str):
    """CSV exports, Spotify track links, or one 'Song - Artist' per line."""
    text = text.strip()
    first = text.splitlines()[0].lower() if text else ""
    if "," in first and any(k in first for k in ("track name", "title", "track uri", "song", "name")):
        reader = csv.DictReader(io.StringIO(text))
        cols = {c.lower().strip(): c for c in reader.fieldnames or []}

        def pick(*names):
            for n in names:
                for low, orig in cols.items():
                    if low == n or low.startswith(n):
                        return orig
            return None

        tcol = pick("track name", "title", "song", "name", "track")
        acol = pick("artist name", "artist", "artists")
        ucol = pick("track uri", "spotify - id", "spotify id", "uri", "track id")
        items = []
        for r in reader:
            tid = None
            if ucol and r.get(ucol):
                m = SPOTIFY_ID.search(r[ucol])
                tid = m.group(1) if m else (r[ucol].strip() if re.fullmatch(r"[A-Za-z0-9]{22}", r[ucol].strip()) else None)
            items.append((r.get(tcol, "") if tcol else "", (r.get(acol, "") if acol else "").split(",")[0], tid))
        return items

    items = []
    for line in text.splitlines():
        line = line.strip().lstrip("0123456789.) ").strip()
        if not line:
            continue
        m = SPOTIFY_ID.search(line)
        if m:
            items.append(("", "", m.group(1)))
            continue
        line = _noise.sub("", line).strip()
        for sep in SEPARATORS:
            if sep in line:
                a, b = line.split(sep, 1)
                items.append((a.strip(), b.strip(), None))
                break
        else:
            items.append((line, "", None))
    return items


# ----------------------------------------------------------------------------- Spotify (no login)
def spotify_link_items(url):
    """Public playlist/album -> tracks, read from Spotify's public embed page (the embeddable player).
    No account, API key or Premium needed. Spotify only includes the first 100 tracks there."""
    m = SPOTIFY_LIST.search(url or "")
    if not m:
        raise ValueError("That doesn't look like a Spotify playlist or album link.")
    kind, pid = (m.group(1) or m.group(2)), m.group(3)
    r = requests.get(f"https://open.spotify.com/embed/{kind}/{pid}", timeout=15, headers=UA)
    if r.status_code != 200:
        raise ValueError(f"Spotify returned {r.status_code} for that {kind}. Is it public?")
    page = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', r.text, re.S)
    try:
        tracks = json.loads(page.group(1))["props"]["pageProps"]["state"]["data"]["entity"]["trackList"]
    except Exception:
        raise ValueError("Couldn't read that link from Spotify - use the Paste / CSV import instead.")
    items = []
    for t in tracks:
        tid = (t.get("uri") or "").split(":")[-1] or None
        artist = (t.get("subtitle") or "").replace("\xa0", " ").split(",")[0].strip()
        items.append((t.get("title", ""), artist, tid))
    return items


@lru_cache(maxsize=8192)
def spotify_art(track_id):
    """Album art via Spotify's public oEmbed endpoint (no key needed)."""
    try:
        r = requests.get("https://open.spotify.com/oembed", timeout=8, headers=UA,
                         params={"url": f"https://open.spotify.com/track/{track_id}"})
        if r.ok:
            return r.json().get("thumbnail_url")
    except requests.RequestException:
        pass
    return None


# ----------------------------------------------------------------------------- YouTube
def youtube_key():
    return os.environ.get("YOUTUBE_API_KEY", "")


def youtube_playlist_items(url):
    m = YT_PLAYLIST.search(url or "")
    if not m:
        raise ValueError("That doesn't look like a YouTube / YouTube Music playlist link (it needs ?list=...).")
    if not youtube_key():
        raise ValueError("YOUTUBE_API_KEY isn't set on the server. Use the Paste / CSV import instead.")
    items, token = [], None
    while len(items) < 500:
        params = {"part": "snippet", "maxResults": 50, "playlistId": m.group(1), "key": youtube_key()}
        if token:
            params["pageToken"] = token
        r = requests.get("https://www.googleapis.com/youtube/v3/playlistItems", params=params, timeout=15)
        if r.status_code != 200:
            raise ValueError(f"YouTube refused the playlist ({r.status_code}). Is it public or unlisted?")
        j = r.json()
        for it in j.get("items", []):
            sn = it["snippet"]
            title = _noise.sub("", sn.get("title", "")).strip()
            channel = (sn.get("videoOwnerChannelTitle") or "").replace(" - Topic", "").replace("VEVO", "").strip()
            if " - " in title:
                a, b = title.split(" - ", 1)
                items.append((b.strip(), a.strip(), None))  # usually "Artist - Song"
            else:
                items.append((title, channel, None))
        token = j.get("nextPageToken")
        if not token:
            break
    return items
