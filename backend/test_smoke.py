"""Smoke test of every endpoint: python test_smoke.py"""
from app import app
from textnorm import norm_title

assert norm_title("Die with a Smile") == "die with a smile"
assert norm_title("Song feat. Artist") == "song"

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
assert not any("Steered away" in s["label"] for s in f["stages"])
print("refine ok; personal tree:", f["personal"])

profile_songs = c.get("/api/search?q=radiohead").get_json()["results"]
assert profile_songs
p = c.post("/api/recommend/profile", json={"profile_ids": [s["id"] for s in profile_songs[:3]], "feedback": fb}).get_json()
print("for you:", [s["title"] for s in p["results"][:6]], p["taste_genres"][:3])
print("search:", [s["title"] for s in c.get("/api/search?q=radiohead").get_json()["results"]][:5])
assert c.post("/api/import/text", json={"text": "Creep - Radiohead"}).status_code >= 400
link = c.post("/api/import/link", json={"url": "https://open.spotify.com/playlist/37i9dQZF1DX5Ejj0EkURtP"}).get_json()
print("spotify link:", len(link.get("matched", [])), "matched,", link.get("unmatched_count"), "unmatched", link.get("error", ""))
for url in (
    "https://www.youtube.com/playlist?list=PL123",
    "https://open.spotify.com/album/37i9dQZF1DX5Ejj0EkURtP",
):
    response = c.post("/api/import/link", json={"url": url})
    assert response.status_code == 400
    assert "public Spotify playlist" in response.get_json()["error"]
print("ALL OK")
