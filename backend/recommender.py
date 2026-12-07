"""
Muse.fy recommendation engine.

Slider mode
  1. Library          ~750k most popular songs (percentile-normalised audio features + era + popularity)
  2. Genre filter     optional
  3. Decision tree    DecisionTreeClassifier(criterion="entropy") trained to predict a song's genre.
                      The slider vector is routed down the tree; we descend while the node still holds
                      >= MIN_POOL songs. Every split is a narrowing stage in the UI.
  4. k-NN             sklearn NearestNeighbors (weighted Euclidean) inside that subset.
  5. Personal tree    a small decision tree trained on THIS user's ♥ / skip clicks re-ranks the
                      k-NN candidates (supervised learning from feedback).

Regenerate (relevance feedback)
  Rocchio: target moves toward kept songs and away from skipped ones -> tree -> k-NN (+ songs by kept
  artists) -> re-rank with artist / album / genre / era bonuses + the personal tree.

For You (profile)
  item-based k-NN around each profile song, re-ranked by taste-genre affinity (genre tree) + personal tree.
"""
from __future__ import annotations

import json
import os
import sqlite3
import threading
from collections import defaultdict

import joblib
import numpy as np
from sklearn.neighbors import NearestNeighbors
from sklearn.tree import DecisionTreeClassifier

import prepare_library as prep
from textnorm import norm_artist, norm_title

SLIDERS = prep.SLIDERS
FEATURES = prep.FEATURES
NT = len(prep.TREE_FEATURES)
LABELS = {s[0]: s[1] for s in SLIDERS}
MIN_POOL = int(os.environ.get("MIN_POOL", 3000))
MAX_PER_ARTIST = 2
PERSONAL_WEIGHT = 0.15


class Recommender:
    def __init__(self):
        prep.ensure()
        a = np.load(prep.ARRAYS)
        self.X = a["X"]
        self.year, self.tempo = a["year"], a["tempo"]
        self.artist, self.album, self.genre = a["artist"], a["album"], a["genre"]
        self.leaf_pos, self.thash = a["leaf_pos"], a["title_hash"]
        self.node_start, self.node_end = a["node_start"], a["node_end"]
        self.n = len(self.X)
        self.tree = joblib.load(prep.TREE)
        info = json.load(open(prep.INFO))
        self.genres = info.pop("genre_names")
        self.quantiles = info.pop("quantiles")
        self.model_info = {**info, "min_pool": MIN_POOL}
        self.has_years = info.get("has_years", False)
        self.global_w = np.array([1, 1, 1, 0.6, 1, 0.8, 0.8, 0.7, 0.5], dtype=np.float32)
        self.global_nn = NearestNeighbors(n_neighbors=30, algorithm="kd_tree").fit(self.X * np.sqrt(self.global_w))
        self._local = threading.local()

    # ------------------------------------------------------------------ sqlite helpers
    def db(self):
        if not hasattr(self._local, "con"):
            self._local.con = sqlite3.connect(f"file:{prep.SQLITE}?mode=ro", uri=True, check_same_thread=False)
        return self._local.con

    def _q(self, sql, params=()):
        return self.db().execute(sql, params).fetchall()

    def rows_for_ids(self, ids):
        ids = [i for i in ids if isinstance(i, str)][:2000]
        found = {}
        for k in range(0, len(ids), 500):
            chunk = ids[k:k + 500]
            for rid, tid in self._q(f"SELECT id, track_id FROM songs WHERE track_id IN ({','.join('?' * len(chunk))})", chunk):
                found[tid] = rid
        return [found[i] for i in ids if i in found]

    def songs(self, rows, dists=None, max_dist=1.0, extra=None):
        rows = [int(r) for r in rows]
        if not rows:
            return []
        meta = {r[0]: r for r in self._q(
            f"SELECT id, track_id, title, artist, album, genre, subgenre FROM songs WHERE id IN ({','.join('?' * len(rows))})", rows)}
        out = []
        for n, r in enumerate(rows):
            _, tid, title, artist, album, genre, sub = meta[r]
            s = {
                "id": tid, "title": title, "artist": artist, "album": album, "genre": genre, "subgenre": sub,
                "year": int(self.year[r]) if self.has_years and np.isfinite(self.year[r]) else None,
                "tempo_bpm": round(float(self.tempo[r])),
                "attributes": {LABELS[f]: round(float(self.X[r, j]), 3) for j, f in enumerate(FEATURES)},
            }
            if dists is not None:
                s["match"] = max(0, round(100 * (1 - dists[n] / max_dist), 1))
            if extra and extra[n]:
                s.update(extra[n])
            out.append(s)
        return out

    def song(self, row):
        return self.songs([row])[0]

    # ------------------------------------------------------------------ small helpers
    def _vector(self, features, weights):
        x = np.clip(np.array([float(features.get(f, 0.5)) for f in FEATURES], np.float32), 0, 1)
        w = np.clip(np.array([float((weights or {}).get(f, 1.0)) for f in FEATURES], np.float32), 0, 3)
        if w.sum() == 0:
            w[:] = 1
        return x, w

    def _mask(self, genres):
        if not genres:
            return np.ones(self.n, bool)
        codes = [self.genres.index(g) for g in genres if g in self.genres]
        return np.isin(self.genre, codes)

    def pretty(self, feature, value):
        """Human-readable value for a percentile on a feature (years and BPM shown in real units)."""
        q = self.quantiles.get(feature)
        if feature == "year" and self.has_years:
            return str(int(q[int(round(value * 100))]))
        if feature == "tempo":
            return f"{int(q[int(round(value * 100))])} BPM"
        return f"{round(value * 100)}%"

    def taste_genres(self, rows, top=5):
        if not rows:
            return []
        p = self.tree.predict_proba(self.X[rows][:, :NT]).mean(axis=0)
        order = np.argsort(-p)[:top]
        return [{"genre": self.genres[int(self.tree.classes_[i])], "score": round(float(p[i]), 3)} for i in order]

    # ------------------------------------------------------------------ decision tree routing
    def _tree_route(self, x, w, mask, genres, stages):
        x_tree = np.where(w > 0, x, 0.5)[:NT].reshape(1, -1)  # ignored sliders -> median
        nodes = self.tree.decision_path(x_tree).indices
        t = self.tree.tree_
        min_pool = MIN_POOL if not genres else max(200, min(MIN_POOL, int(mask.sum() * 0.25)))
        chosen, path = mask, []
        for d, node in enumerate(nodes[:-1]):
            child = nodes[d + 1]
            members = mask & (self.leaf_pos >= self.node_start[child]) & (self.leaf_pos < self.node_end[child])
            cnt = int(members.sum())
            if cnt < min_pool:
                break
            f = FEATURES[t.feature[node]]
            thr = float(t.threshold[node])
            left = child == t.children_left[node]
            path.append({"feature": LABELS[f], "op": "<=" if left else ">", "threshold": round(thr, 3),
                         "pretty": self.pretty(f, thr)})
            stages.append({"label": f"Decision tree: {LABELS[f]} {'≤' if left else '>'} {self.pretty(f, thr)}", "count": cnt})
            chosen = members
        return np.flatnonzero(chosen), path, x_tree

    def _knn(self, pool, q, w, k):
        sw = np.sqrt(w)
        k = min(len(pool), k)
        nn = NearestNeighbors(n_neighbors=k, algorithm="brute").fit(self.X[pool] * sw)
        _, idx = nn.kneighbors([q * sw])
        return pool[idx[0]]

    # ------------------------------------------------------------------ personal taste tree (idea 3)
    def personal(self, feedback):
        liked = self.rows_for_ids((feedback or {}).get("liked", []))
        skipped = self.rows_for_ids((feedback or {}).get("skipped", []))
        info = {"liked": len(liked), "skipped": len(skipped), "active": False}
        if len(liked) < 2 or len(skipped) < 2:
            info["note"] = "Needs at least 2 ♥ and 2 skipped songs (regenerate once) to start learning."
            return None, info
        rows = np.array(liked + skipped)
        y = np.array([1] * len(liked) + [0] * len(skipped))
        model = DecisionTreeClassifier(criterion="entropy", max_depth=3, min_samples_leaf=2,
                                       class_weight="balanced", random_state=0).fit(self.X[rows], y)
        # readable rules: every leaf that predicts "like"
        t = model.tree_
        leaves = model.apply(self.X[rows])
        rules = []

        def walk(node, conds):
            if t.children_left[node] == -1:
                in_leaf = leaves == node
                likes, total = int(y[in_leaf].sum()), int(in_leaf.sum())
                if total and likes / total > 0.5:
                    rules.append({"if": conds or ["anything"], "likes": likes, "total": total})
                return
            f = FEATURES[t.feature[node]]
            v = self.pretty(f, float(t.threshold[node]))
            walk(t.children_left[node], conds + [f"{LABELS[f]} ≤ {v}"])
            walk(t.children_right[node], conds + [f"{LABELS[f]} > {v}"])

        walk(0, [])
        rules.sort(key=lambda r: -r["likes"])
        info.update(active=True, rules=rules[:4],
                    fit=round(float((model.predict(self.X[rows]) == y).mean()), 3),
                    depth=int(model.get_depth()),
                    top_features=[LABELS[FEATURES[i]] for i in np.argsort(-model.feature_importances_)[:3]
                                  if model.feature_importances_[i] > 0])
        return model, info

    def _p_like(self, model, rows):
        if model is None:
            return np.zeros(len(rows))
        p = model.predict_proba(self.X[rows])
        return p[:, list(model.classes_).index(1)] - 0.5

    # ------------------------------------------------------------------ pick with diversity rules
    def _pick(self, cands, score, dist, count, exclude_rows, max_dist, extra=None):
        ex_hash = set(self.thash[list(exclude_rows)].tolist()) if exclude_rows else set()
        picked, d_out, ex_out, per_artist, seen = [], [], [], defaultdict(int), set()
        for n in np.argsort(-score):
            c = int(cands[n])
            h = int(self.thash[c])
            if c in exclude_rows or h in ex_hash or h in seen:
                continue
            a = int(self.artist[c])
            if per_artist[a] >= MAX_PER_ARTIST:
                continue
            per_artist[a] += 1
            seen.add(h)
            picked.append(c)
            d_out.append(float(dist[n]))
            ex_out.append(extra[n] if extra else None)
            if len(picked) == count:
                break
        return self.songs(picked, d_out, max_dist, ex_out)

    # ------------------------------------------------------------------ slider mode
    def recommend(self, features, weights=None, genres=None, profile_ids=None, profile_weight=0.0,
                  count=20, feedback=None):
        x, w = self._vector(features, weights)
        stages = [{"label": "Song library", "count": self.n}]
        prows = self.rows_for_ids(profile_ids or [])
        profile_info = None
        if prows and profile_weight > 0:
            x = (1 - profile_weight) * x + profile_weight * self.X[prows].mean(axis=0)
            profile_info = {"songs_used": len(prows), "blend": profile_weight, "taste_genres": self.taste_genres(prows)}
            stages.append({"label": f"Blended with your profile ({int(profile_weight * 100)}%)", "count": self.n})
        mask = self._mask(genres)
        if genres:
            stages.append({"label": f"Genre filter ({', '.join(genres[:3])}{'…' if len(genres) > 3 else ''})",
                           "count": int(mask.sum())})
        pool, path, x_tree = self._tree_route(x, w, mask, genres, stages)

        cands = self._knn(pool, x, w, count * 10 + len(prows))
        stages.append({"label": "k-nearest neighbours (candidates)", "count": len(cands)})
        max_dist = float(np.sqrt(w.sum()))
        dist = np.sqrt((((self.X[cands] - x) ** 2) * w).sum(axis=1))
        model, pinfo = self.personal(feedback)
        score = 1 - dist / max_dist + PERSONAL_WEIGHT * self._p_like(model, cands)
        if model is not None:
            stages.append({"label": "Re-ranked by your personal taste tree", "count": len(cands)})
        results = self._pick(cands, score, dist, count, set(prows), max_dist)
        stages.append({"label": "Your picks", "count": len(results)})

        pred = self.tree.predict_proba(x_tree)[0]
        top = np.argsort(-pred)[:3]
        return {
            "results": results, "stages": stages, "tree_path": path, "profile": profile_info, "personal": pinfo,
            "predicted_genres": [{"genre": self.genres[int(self.tree.classes_[i])], "score": round(float(pred[i]), 3)} for i in top],
        }

    # ------------------------------------------------------------------ regenerate (relevance feedback)
    def refine(self, liked_ids, disliked_ids=(), shown_ids=(), features=None, weights=None, genres=None,
               profile_ids=None, profile_weight=0.0, count=10, feedback=None):
        L = self.rows_for_ids(liked_ids)
        D = self.rows_for_ids(disliked_ids)
        prows = self.rows_for_ids(profile_ids or [])
        stages = [{"label": "Song library", "count": self.n}]
        if features:
            x, w = self._vector(features, weights)
            if prows and profile_weight > 0:
                x = (1 - profile_weight) * x + profile_weight * self.X[prows].mean(axis=0)
        else:  # For You tab: base target = profile centroid
            w = np.ones(len(FEATURES), np.float32)
            base = prows or L
            x = self.X[base].mean(axis=0) if base else np.full(len(FEATURES), 0.5, np.float32)

        if L:
            liked_c = self.X[L].mean(axis=0)
            q = 0.35 * x + 0.65 * liked_c
            stages.append({"label": f"Steered toward your {len(L)} kept songs", "count": self.n})
            if D:
                q = q + 0.2 * (liked_c - self.X[D].mean(axis=0))
                stages.append({"label": f"Steered away from {len(D)} skipped songs", "count": self.n})
        else:
            q = x - (0.2 * (self.X[D].mean(axis=0) - x) if D else 0)
        q = np.clip(q, 0, 1).astype(np.float32)

        mask = self._mask(genres)
        if genres:
            stages.append({"label": "Genre filter", "count": int(mask.sum())})
        pool, path, _ = self._tree_route(q, w, mask, genres, stages)

        cands = set(self._knn(pool, q, w, 400).tolist())
        liked_art = set(self.artist[L].tolist())
        if liked_art:
            by_artist = np.flatnonzero(np.isin(self.artist, list(liked_art)) & mask)[:3000]
            cands.update(by_artist.tolist())
        stages.append({"label": "Candidates: k-NN + songs by artists you kept", "count": len(cands)})
        exclude = set(L) | set(D) | set(prows) | set(self.rows_for_ids(shown_ids))
        cands = np.array(sorted(c for c in cands if c not in exclude), dtype=np.int64)
        if len(cands) == 0:
            return {"results": [], "stages": stages, "tree_path": path}

        max_dist = float(np.sqrt(w.sum()))
        dist = np.sqrt((((self.X[cands] - q) ** 2) * w).sum(axis=1))
        disliked_art = set(self.artist[D].tolist()) - liked_art
        liked_alb = set(self.album[L].tolist())
        liked_gen = set(self.genre[L].tolist()) - {-1}
        ca, cal, cg = self.artist[cands], self.album[cands], self.genre[cands]
        same_artist = np.isin(ca, list(liked_art)) if liked_art else np.zeros(len(cands), bool)
        bonus = 0.08 * same_artist
        if disliked_art:
            bonus -= 0.05 * np.isin(ca, list(disliked_art))
        if liked_alb:
            bonus += 0.03 * np.isin(cal, list(liked_alb))
        if liked_gen:
            bonus += 0.05 * np.isin(cg, list(liked_gen))
        med_year = None
        if self.has_years and L:
            ly = self.year[L][np.isfinite(self.year[L])]
            if len(ly):
                med_year = float(np.median(ly))
                bonus += 0.04 * np.clip(1 - np.abs(self.year[cands] - med_year) / 10, 0, 1)
        model, pinfo = self.personal(feedback)
        score = 1 - dist / max_dist + bonus + PERSONAL_WEIGHT * self._p_like(model, cands)
        stages.append({"label": "Re-ranked: artist / album / genre / era" + (" + personal tree" if model else ""),
                       "count": len(cands)})

        # "because" = nearest kept song
        extra = None
        if L:
            near = np.argmin(((self.X[cands][:, None, :] - self.X[L][None, :, :]) ** 2).sum(axis=2), axis=1)
            names = {r: t for r, t in self._q(f"SELECT id, title || ' — ' || artist FROM songs WHERE id IN ({','.join('?' * len(L))})", L)}
            extra = [{"because": "same artist as a song you kept" if same_artist[n] else names[L[near[n]]]}
                     for n in range(len(cands))]
        results = self._pick(cands, score, dist, count, exclude, max_dist, extra)
        stages.append({"label": "New picks", "count": len(results)})
        return {
            "results": results, "stages": stages, "tree_path": path, "personal": pinfo,
            "feedback": {"kept": len(L), "skipped": len(D),
                         "genres": sorted(self.genres[g] for g in liked_gen), "median_year": med_year},
        }

    # ------------------------------------------------------------------ profile mode
    def recommend_from_profile(self, profile_ids, count=20, feedback=None, genre_boost=1.5):
        prows = self.rows_for_ids(profile_ids)[:200]
        if not prows:
            raise ValueError("None of your profile songs are in the library yet — import or add some first.")
        stages = [{"label": "Song library", "count": self.n},
                  {"label": "Your songs found in library", "count": len(prows)}]
        ng = len(self.genres)
        tree_taste = np.zeros(ng)
        tree_taste[self.tree.classes_.astype(int)] = self.tree.predict_proba(self.X[prows][:, :NT]).mean(axis=0)
        label_taste = np.bincount(self.genre[prows][self.genre[prows] >= 0], minlength=ng).astype(float)
        taste = 0.5 * tree_taste / (tree_taste.max() or 1) + 0.5 * label_taste / (label_taste.max() or 1)

        dist, idx = self.global_nn.kneighbors(self.X[prows] * np.sqrt(self.global_w))
        max_dist = float(np.sqrt(self.global_w.sum()))
        model, pinfo = self.personal(feedback)
        exclude = set(prows)
        ex_hash = set(self.thash[prows].tolist())
        queues, all_c = [], set()
        for seed, drow, irow in zip(prows, dist, idx):
            ok = [(d, int(j)) for d, j in zip(drow, irow) if int(j) not in exclude and int(self.thash[j]) not in ex_hash]
            if not ok:
                continue
            js = np.array([j for _, j in ok])
            ds = np.array([d for d, _ in ok])
            g = self.genre[js]
            aff = np.where(g >= 0, taste[np.maximum(g, 0)], 0)
            s = (1 - ds / max_dist) * (1 + genre_boost * aff) + PERSONAL_WEIGHT * self._p_like(model, js)
            order = np.argsort(-s)
            queues.append((seed, js[order], ds[order]))
            all_c.update(js.tolist())
        stages.append({"label": "k-NN neighbours of your songs", "count": len(all_c)})
        stages.append({"label": "Re-ranked by taste genres" + (" + personal tree" if model else ""),
                       "count": min(len(all_c), count * 5)})

        rng = np.random.default_rng()
        picked, dists, seeds, used, per_artist, pos = [], [], [], set(), defaultdict(int), [0] * len(queues)
        while len(picked) < count and any(pos[i] < len(queues[i][1]) for i in range(len(queues))):
            for i in rng.permutation(len(queues)):
                seed, js, ds = queues[i]
                while pos[i] < len(js):
                    j, d = int(js[pos[i]]), float(ds[pos[i]])
                    pos[i] += 1
                    h, a = int(self.thash[j]), int(self.artist[j])
                    if h in used or per_artist[a] >= MAX_PER_ARTIST:
                        continue
                    used.add(h)
                    per_artist[a] += 1
                    picked.append(j); dists.append(d); seeds.append(seed)
                    break
                if len(picked) == count:
                    break
        names = {r: t for r, t in self._q(f"SELECT id, title || ' — ' || artist FROM songs WHERE id IN ({','.join('?' * len(prows))})", prows)}
        results = self.songs(picked, dists, max_dist, [{"because": names[s]} for s in seeds])
        results.sort(key=lambda s: -s["match"])
        stages.append({"label": "Top picks for you", "count": len(results)})
        return {"results": results, "stages": stages, "taste_genres": self.taste_genres(prows), "personal": pinfo}

    # ------------------------------------------------------------------ matching / search
    def match(self, title, artist="", track_id=None):
        if track_id:
            r = self._q("SELECT id FROM songs WHERE track_id = ?", (track_id,))
            if r:
                return r[0][0]
        rows = self._q("SELECT id, norm_artist FROM songs WHERE norm_title = ? ORDER BY id LIMIT 40", (norm_title(title),))
        if not rows:
            return None
        if not artist:
            return rows[0][0]
        na = norm_artist(artist)
        for rid, da in rows:
            if na and (na in da or da in na):
                return rid
        first = na.split(" ")[0] if na else ""
        for rid, da in rows:
            if first and len(first) > 2 and first in da:
                return rid
        return None

    def search(self, q, limit=15):
        q = q.strip()
        if len(q) < 2:
            return []
        rows = []
        if self.model_info.get("fts"):
            toks = [t for t in norm_artist(q).split() if t]
            if toks:
                expr = " ".join(f'"{t}"*' for t in toks)
                try:
                    rows = [r[0] for r in self._q("SELECT rowid FROM fts WHERE fts MATCH ? ORDER BY rowid LIMIT ?", (expr, limit))]
                except sqlite3.OperationalError:
                    rows = []
        if not rows:
            like = f"%{q.lower()}%"
            rows = [r[0] for r in self._q("SELECT id FROM songs WHERE lower(title) LIKE ? OR lower(artist) LIKE ? ORDER BY id LIMIT ?",
                                          (like, like, limit))]
        return self.songs(rows)
