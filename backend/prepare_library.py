"""
Turns data/library.parquet into the runtime artifacts (run at Render build time, and
automatically on first local start):

    data/library.sqlite   song text (title/artist/album) with indexes + full-text search.
                          Strings live on disk, so 750k songs fit in Render's 512 MB RAM.
    data/arrays.npz       numeric features as compact numpy arrays (row i == sqlite rowid i+1)
    data/genre_tree.joblib  the decision tree (entropy / information gain) trained to predict genre
    data/model_info.json  accuracy etc. for the UI
"""
import json
import os
import sqlite3
import time
import zlib

import duckdb
import joblib
import numpy as np
from sklearn.model_selection import train_test_split
from sklearn.tree import DecisionTreeClassifier

from textnorm import norm_artist, norm_title

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
PARQUET = os.path.join(DATA, "library.parquet")
SQLITE = os.path.join(DATA, "library.sqlite")
ARRAYS = os.path.join(DATA, "arrays.npz")
TREE = os.path.join(DATA, "genre_tree.joblib")
INFO = os.path.join(DATA, "model_info.json")
VERSION = 3  # bump to force a rebuild

# (key, label, low text, high text, emoji, quiz question)
SLIDERS = [
    ("energy", "Energy", "Calm", "Intense", "⚡", "How much energy do you need right now?"),
    ("valence", "Mood", "Melancholy", "Euphoric", "🌤️", "What's the mood — sad, happy, or somewhere between?"),
    ("danceability", "Danceability", "Still", "Groovy", "💃", "How much do you want to move?"),
    ("tempo", "Speed", "Slow", "Fast", "🏃", "Slow burn or fast-paced?"),
    ("acousticness", "Acoustic", "Electronic", "Acoustic", "🎸", "Electronic production or acoustic instruments?"),
    ("instrumentalness", "Instrumental", "Vocals", "Instrumental", "🎻", "Singing, or mostly instrumental?"),
    ("speechiness", "Lyricism", "Melodic", "Wordy / Rap", "🎤", "Melodic hooks or lots of words?"),
    ("year", "Era", "Classics", "Brand new", "📅", "Throwbacks or brand-new releases?"),
    ("popularity", "Popularity", "Hidden gems", "Mainstream", "🔥", "Chart-toppers or hidden gems?"),
]
FEATURES = [s[0] for s in SLIDERS]
TREE_FEATURES = FEATURES[:-1]  # genre tree: audio features + era, not popularity


def title_hash(titles):
    return np.array([zlib.crc32(t.encode()) for t in titles], dtype=np.uint32)


def is_fresh():
    if not all(os.path.exists(p) for p in (SQLITE, ARRAYS, TREE, INFO)):
        return False
    info = json.load(open(INFO))
    return info.get("version") == VERSION and info.get("source_mtime") == os.path.getmtime(PARQUET)


def build():
    t0 = time.time()
    df = duckdb.sql(f"SELECT * FROM '{PARQUET}'").df()
    n = len(df)
    print(f"[prepare] {n:,} songs loaded")
    for f in FEATURES:
        df[f] = df[f].astype(float) if f in df else np.nan
    df["year"] = df["release_year"].astype(float)
    for f in FEATURES:  # fill missing values with the median (or 0.5 if the column is empty)
        df[f] = df[f].fillna(df[f].median() if df[f].notna().any() else 0.5)

    # percentile normalisation -> every feature uniform on [0, 1]
    X = np.column_stack([df[f].rank(pct=True, method="average").to_numpy() for f in FEATURES]).astype(np.float32)
    quantiles = {f: [round(float(v), 1) for v in np.quantile(df[f], np.linspace(0, 1, 101))] for f in ("tempo", "year")}

    df["norm_title"] = df["track_name"].astype(str).map(norm_title)
    df["norm_artist"] = df["artist_name"].astype(str).map(norm_artist)
    artist_code = df["artist_id"].astype("category").cat.codes.to_numpy().astype(np.int32)
    album_code = df["album_id"].astype("category").cat.codes.to_numpy().astype(np.int32)
    genres = sorted(g for g in df["genre"].dropna().unique() if g != "other")
    gmap = {g: i for i, g in enumerate(genres)}
    genre_code = df["genre"].map(gmap).fillna(-1).to_numpy().astype(np.int16)

    # ------------------------------------------------ decision tree on genre
    nt = len(TREE_FEATURES)
    lab = genre_code >= 0
    Xtr, Xte, ytr, yte = train_test_split(X[lab][:, :nt], genre_code[lab], test_size=0.2,
                                          random_state=42, stratify=genre_code[lab])
    tree = DecisionTreeClassifier(criterion="entropy", max_depth=16,
                                  min_samples_leaf=max(20, n // 15000), random_state=42)
    tree.fit(Xtr, ytr)
    proba = tree.predict_proba(Xte)
    cls = tree.classes_
    top3 = cls[np.argsort(-proba, axis=1)[:, :3]]
    majority = np.bincount(ytr).max() / len(ytr)

    # node membership without a huge sparse matrix: number leaves in DFS order, then every node
    # owns a contiguous range [start, end) of that order. Song i is in node k iff
    # start[k] <= leaf_pos[i] < end[k].
    t = tree.tree_
    start = np.zeros(t.node_count, np.int32)
    end = np.zeros(t.node_count, np.int32)
    leaf_rank = {}
    counter = 0

    def dfs(node):
        nonlocal counter
        start[node] = counter
        if t.children_left[node] == -1:
            leaf_rank[node] = counter
            counter += 1
        else:
            dfs(t.children_left[node])
            dfs(t.children_right[node])
        end[node] = counter

    import sys
    sys.setrecursionlimit(10000)
    dfs(0)
    leaves = tree.apply(X[:, :nt])
    leaf_pos = np.array([leaf_rank[l] for l in leaves], dtype=np.int32)

    info = {
        "version": VERSION,
        "source_mtime": os.path.getmtime(PARQUET),
        "songs": int(n),
        "genres": len(genres),
        "has_years": bool(df["release_year"].notna().any()),
        "year_range": [int(df["year"].min()), int(df["year"].max())] if df["release_year"].notna().any() else None,
        "tree_depth": int(tree.get_depth()),
        "tree_leaves": int(tree.get_n_leaves()),
        "tree_accuracy": round(float((cls[proba.argmax(1)] == yte).mean()), 3),
        "tree_top3_accuracy": round(float(np.mean([yte[i] in top3[i] for i in range(len(yte))])), 3),
        "majority_baseline": round(float(majority), 3),
        "feature_importance": {lbl: round(float(v), 3) for (k, lbl, *_), v in
                               sorted(zip(SLIDERS[:nt], tree.feature_importances_), key=lambda p: -p[1])},
    }

    # ------------------------------------------------ sqlite (strings on disk)
    if os.path.exists(SQLITE):
        os.remove(SQLITE)
    con = sqlite3.connect(SQLITE)
    con.execute("""CREATE TABLE songs (id INTEGER PRIMARY KEY, track_id TEXT, title TEXT, artist TEXT,
                   album TEXT, genre TEXT, subgenre TEXT, norm_title TEXT, norm_artist TEXT)""")
    rows = zip(range(n), df["track_id"], df["track_name"], df["artist_name"], df["album_name"].fillna(""),
               df["genre"].fillna(""), df["subgenre"].fillna(""), df["norm_title"], df["norm_artist"])
    con.executemany("INSERT INTO songs VALUES (?,?,?,?,?,?,?,?,?)", rows)
    con.execute("CREATE INDEX ix_tid ON songs(track_id)")
    con.execute("CREATE INDEX ix_title ON songs(norm_title)")
    try:
        con.execute("CREATE VIRTUAL TABLE fts USING fts5(title, artist, content='songs', content_rowid='id')")
        con.execute("INSERT INTO fts(rowid, title, artist) SELECT id, title, artist FROM songs")
        info["fts"] = True
    except sqlite3.OperationalError:
        info["fts"] = False
    con.commit()
    con.close()

    np.savez(ARRAYS, X=X, year=df["year"].to_numpy().astype(np.float32),
             tempo=df["tempo"].to_numpy().astype(np.float32), artist=artist_code, album=album_code,
             genre=genre_code, leaf_pos=leaf_pos, title_hash=title_hash(df["norm_title"]),
             node_start=start, node_end=end)
    joblib.dump(tree, TREE, compress=3)
    json.dump({**info, "genre_names": genres, "quantiles": quantiles}, open(INFO, "w"))
    print(f"[prepare] done in {time.time() - t0:.0f}s — tree acc {info['tree_accuracy']}, "
          f"top-3 {info['tree_top3_accuracy']}, majority baseline {info['majority_baseline']}")


def ensure():
    if not is_fresh():
        build()


if __name__ == "__main__":
    build()
