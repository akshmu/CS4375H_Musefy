"""Smoke test of every endpoint: python test_smoke.py"""
from app import app

c = app.test_client()
m = c.get("/api/meta").get_json()
print("model:", {k: v for k, v in m["model"].items() if k != "feature_importance"})

F = {"energy": 0.9, "danceability": 0.85, "valence": 0.8, "tempo": 0.7, "acousticness": 0.1,
     "instrumentalness": 0.2, "speechiness": 0.4, "year": 0.8, "popularity": 0.8}
r = c.post("/api/recommend", json={"features": F}).get_json()
for s in r["stages"]:
    print(f"  {s['count']:>8,}  {s['label']}")
assert len(r["results"]) == 20
for s in r["results"][:5]:
    print(f"  {s['match']:5}%  {s['title']} - {s['artist']} [{s['genre']}] {s['year']}")

ids = [s["id"] for s in r["results"]]
fb = {"liked": ids[:3], "skipped": ids[3:]}
f = c.post("/api/recommend/refine", json={"features": F, "liked_ids": ids[:3], "disliked_ids": ids[3:],
                                         "shown_ids": ids, "count": 17, "feedback": fb}).get_json()
assert len(f["results"]) == 17 and not {s["id"] for s in f["results"]} & set(ids)
print("refine ok; personal tree:", f["personal"])

imp = c.post("/api/import/text", json={"text": "Blinding Lights - The Weeknd\nCreep - Radiohead\nMr. Brightside - The Killers\nnot a real song xyz"}).get_json()
print("import:", [s["title"] for s in imp["matched"]], "unmatched:", imp["unmatched"])
p = c.post("/api/recommend/profile", json={"profile_ids": [s["id"] for s in imp["matched"]], "feedback": fb}).get_json()
print("for you:", [s["title"] for s in p["results"][:6]], p["taste_genres"][:3])
print("search:", [s["title"] for s in c.get("/api/search?q=radiohead").get_json()["results"]][:5])
link = c.post("/api/import/link", json={"url": "https://open.spotify.com/playlist/37i9dQZF1DX5Ejj0EkURtP"}).get_json()
print("spotify link:", len(link.get("matched", [])), "matched,", link.get("unmatched_count"), "unmatched", link.get("error", ""))
print("ALL OK")
