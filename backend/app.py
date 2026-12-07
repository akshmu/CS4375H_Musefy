import os
import time

from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))

from flask import Flask, jsonify, request, send_from_directory  # noqa: E402

import importers as imp  # noqa: E402
from recommender import SLIDERS, Recommender  # noqa: E402

DIST = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "frontend", "dist"))

app = Flask(__name__, static_folder=None)

t0 = time.time()
rec = Recommender()
print(f"[muse.fy] {rec.n:,} songs ready in {time.time() - t0:.1f}s")


def bad(msg, code=400):
    return jsonify({"error": msg}), code


def body():
    return request.get_json(force=True, silent=True) or {}


def clamp_count(b, default):
    return max(1, min(int(b.get("count", default)), 40))


# ----------------------------------------------------------------------- core API
@app.get("/api/health")
def health():
    return {"ok": True, "songs": rec.n}


@app.get("/api/meta")
def meta():
    return {
        "sliders": [{"key": k, "label": l, "low": lo, "high": hi, "emoji": e, "question": q}
                    for k, l, lo, hi, e, q in SLIDERS],
        "genres": rec.genres,
        "model": rec.model_info,
        "quantiles": rec.quantiles,
        "integrations": {"youtube": bool(imp.youtube_key())},
    }


@app.post("/api/recommend")
def recommend():
    b = body()
    return rec.recommend(
        features=b.get("features", {}), weights=b.get("weights", {}), genres=b.get("genres") or None,
        profile_ids=b.get("profile_ids") or [], profile_weight=float(b.get("profile_weight", 0)),
        count=clamp_count(b, 20), feedback=b.get("feedback"),
    )


@app.post("/api/recommend/profile")
def recommend_profile():
    b = body()
    try:
        return rec.recommend_from_profile(b.get("profile_ids") or [], count=clamp_count(b, 20), feedback=b.get("feedback"))
    except ValueError as e:
        return bad(str(e))


@app.post("/api/recommend/refine")
def recommend_refine():
    b = body()
    return rec.refine(
        liked_ids=b.get("liked_ids") or [], disliked_ids=b.get("disliked_ids") or [],
        shown_ids=b.get("shown_ids") or [], features=b.get("features") or None, weights=b.get("weights") or {},
        genres=b.get("genres") or None, profile_ids=b.get("profile_ids") or [],
        profile_weight=float(b.get("profile_weight", 0)), count=clamp_count(b, 10), feedback=b.get("feedback"),
    )


@app.post("/api/personal")
def personal():
    _, info = rec.personal(body().get("feedback"))
    return info


@app.get("/api/search")
def search():
    return {"results": rec.search(request.args.get("q", ""))}


@app.get("/api/art/<track_id>")
def art(track_id):
    return {"url": imp.spotify_art(track_id)}


# ----------------------------------------------------------------------- imports (no logins)
@app.post("/api/import/text")
def import_text():
    text = body().get("text", "")
    if not text.strip():
        return bad("Paste some songs first.")
    return imp.resolve_pairs(rec, imp.parse_text(text)[:1000])


@app.post("/api/import/link")
def import_link():
    url = body().get("url", "")
    try:
        items = imp.youtube_playlist_items(url) if "youtu" in url else imp.spotify_link_items(url)
    except ValueError as e:
        return bad(str(e))
    return imp.resolve_pairs(rec, items)


# ----------------------------------------------------------------------- frontend
@app.get("/", defaults={"path": ""})
@app.get("/<path:path>")
def frontend(path):
    if path.startswith("api/"):
        return bad("Not found", 404)
    if path and os.path.exists(os.path.join(DIST, path)):
        return send_from_directory(DIST, path)
    if os.path.exists(os.path.join(DIST, "index.html")):
        return send_from_directory(DIST, "index.html")
    return "Frontend not built. Run `npm run build` in /frontend, or use the Vite dev server on :5173.", 200


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", 5000)), debug=False)
