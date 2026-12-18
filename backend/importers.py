"""Turning public Spotify playlists into library songs."""
from __future__ import annotations

import json
import re
from functools import lru_cache
from urllib.parse import urlparse

import requests

SPOTIFY_PLAYLIST_PATH = re.compile(r"/(?:intl-[a-z]+/)?(?:embed/)?playlist/([A-Za-z0-9]{22})/?")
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


# ----------------------------------------------------------------------------- Spotify (no login)
def spotify_link_items(url):
    """Read up to 100 tracks from a public Spotify playlist's embed page."""
    parsed = urlparse(url or "")
    m = SPOTIFY_PLAYLIST_PATH.fullmatch(parsed.path) if (
        parsed.scheme.lower() == "https" and parsed.hostname == "open.spotify.com"
    ) else None
    if not m:
        raise ValueError("Paste a public Spotify playlist link. Albums and other services aren't supported.")
    pid = m.group(1)
    try:
        r = requests.get(f"https://open.spotify.com/embed/playlist/{pid}", timeout=15, headers=UA)
    except requests.RequestException as e:
        raise ValueError("Couldn't connect to Spotify. Check your connection and try again.") from e
    if r.status_code != 200:
        raise ValueError(f"Spotify returned {r.status_code}. Make sure the playlist is public.")
    page = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', r.text, re.S)
    try:
        if not page:
            raise ValueError
        tracks = json.loads(page.group(1))["props"]["pageProps"]["state"]["data"]["entity"]["trackList"]
    except (AttributeError, KeyError, TypeError, json.JSONDecodeError, ValueError) as e:
        raise ValueError("Couldn't read that Spotify playlist. Make sure it is public and try again.") from e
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
