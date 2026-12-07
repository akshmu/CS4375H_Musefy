# Muse.fy 🎧

A mood-based music recommender for CS 4375 (Hon). You answer a short quiz of 9 sliders and get **20 songs** picked from the **750,000 most popular tracks** in a 45-million-song Spotify dataset. ♥ the songs you like and regenerate: liked songs stay, the rest are replaced with new picks based on them, and a **personal decision tree** learns your taste from every ♥ and skip.

- **Frontend:** React 19 + Vite (`frontend/`)
- **Backend:** Flask + scikit-learn + SQLite (`backend/`)
- **Data:** the top 750k songs by popularity from *Embeat 45M Spotify Tracks* (GD-Studio, Hugging Face, CC BY-NC 4.0, non-commercial). Includes audio features, release year, artist, album and genre.
- **Hosting:** one free Render web service, which serves both the React app and the `/api` routes.

---

## The ML pipeline (for the demo)

| Step | What happens |
|---|---|
| **Preprocessing** | Each of the 9 features is converted to its **percentile rank** in [0,1]: energy, mood (valence), danceability, speed (tempo), acoustic, instrumental, lyricism (speechiness), era (release year), popularity. A slider at 80 means "more than 80% of the library". Missing values are filled with the median. |
| **Genre decision tree** | `DecisionTreeClassifier(criterion="entropy")` splits on **information gain**. It's trained on an 80/20 split to predict one of ~20 macro-genres from the audio features plus era. Test accuracy and a majority-class baseline are shown in the app. |
| **Narrowing** | Your slider vector is routed down the genre tree. The app goes as deep as it can while the node still holds ≥ 3,000 songs. Every split is a stage in the loading animation (e.g. "Acoustic ≤ 38% → 30,669 songs"). |
| **k-NN** | sklearn `NearestNeighbors` uses **weighted Euclidean distance** inside that subset. A "doesn't matter" slider gets weight 0. Match % = 1 − d / d_max. At most 2 songs per artist. |
| **Personal taste tree** | A small `DecisionTreeClassifier` (depth 3, entropy, balanced classes) is trained **on your own ♥ (label 1) and skipped (label 0) songs**, stored in your browser. Its P(like) re-ranks every recommendation. Its rules are shown in plain English, e.g. "If Lyricism > 50% and Danceability > 41% → you ♥ it". It switches on after ≥ 2 ♥ and ≥ 2 skips. |
| **Regenerate (relevance feedback)** | **Rocchio:** target = 0.35·sliders + 0.65·mean(kept) + 0.2·(mean(kept) − mean(skipped)). Then tree routing and k-NN, plus songs by the artists you kept. Candidates are re-ranked with bonuses: same artist +0.08, same genre +0.05, same album +0.03, similar era +0.04, plus the personal tree. Songs already shown never repeat. |
| **For You tab** | **Item-based k-NN** around each song in your profile, re-ranked by "taste genres" (the genre tree's predictions averaged over your songs) and by the personal tree. Each card says which of your songs it came from. |

The app's **"How the algorithms picked these"** panel shows the tree path, predicted genres, Rocchio details, the personal tree's rules and the model's accuracy for every result.

## What works without any paid account

| Feature | How | Needs |
|---|---|---|
| Mood quiz, 20 picks, ♥ + regenerate, personal tree | Built in | Nothing |
| Import a **public Spotify playlist or album link** | Reads Spotify's public embed page (first 100 songs) | Nothing |
| Import **Apple Music / Amazon / private playlists** | Export a CSV with [TuneMyMusic](https://www.tunemymusic.com) (free) → upload it | Nothing |
| Paste `Song - Artist` lines, search the library | Built in | Nothing |
| Import a **YouTube / YouTube Music playlist link** | YouTube Data API v3 | Free Google API key (optional) |
| Album art, links to Spotify / YT Music / Apple / Amazon | Spotify's public oEmbed + search links | Nothing |

**Removed** because they need Spotify Premium or a paid developer account: "Connect Spotify" login (top and recent tracks), Spotify Web API playlist reading, Apple Music API.

---

## Setup, step by step

### 1. Get the dataset (one time, on your computer, ~10 min)
The 45M dataset is "gated": Hugging Face makes you accept its terms (approval is automatic).

1. Create a free account at https://huggingface.co/join.
2. Open https://huggingface.co/datasets/GD-Studio/embeat_45m_spotify_tracks and click **"Agree and access repository"**.
3. Go to https://huggingface.co/settings/tokens → **Create new token**, choose type **Read**, and copy it (it starts with `hf_`).
4. In the project folder, copy `.env.example` to `.env` and paste the token: `HF_TOKEN=hf_...`
5. Build the library. It only downloads the columns and rows it needs, about a few hundred MB:
   ```powershell
   cd backend
   python -m venv .venv
   .venv\Scripts\pip install -r requirements.txt
   .venv\Scripts\python build_library.py
   ```
   This writes `backend/data/library.parquet` (~40–60 MB). That file gets committed to GitHub, so Render never needs the token.

### 2. Run it locally
```powershell
cd frontend; npm install; npm run build; cd ..
backend\.venv\Scripts\python backend\app.py
```
Open http://127.0.0.1:5000. The first start turns the parquet into SQLite, arrays and the trained tree (about 1–2 min), and later starts are quick. `backend\.venv\Scripts\python backend\test_smoke.py` tests every endpoint.

For hot-reload development, run `npm run dev` in `frontend/` and open http://127.0.0.1:5173. It forwards `/api` requests to Flask.

### 3. (Optional) YouTube playlist import: free API key
1. Go to https://console.cloud.google.com and create a project (no billing needed).
2. **APIs & Services → Library**, search **YouTube Data API v3**, and click **Enable**.
3. **APIs & Services → Credentials → Create credentials → API key**. Optionally restrict it to the YouTube Data API v3.
4. Add `YOUTUBE_API_KEY=...` to `.env` locally, and to Render's Environment settings (step 5).

The free quota is 10,000 units a day, and one import costs about 1 unit per 50 songs.

### 4. Put it on GitHub
1. Create an **empty** repository at https://github.com/new (no README or .gitignore), e.g. `musefy`.
2. In PowerShell, from the project folder:
   ```powershell
   git add -A
   git commit -m "Muse.fy: decision tree + kNN music recommender"
   git branch -M main
   git remote add origin https://github.com/<your-username>/musefy.git
   git push -u origin main
   ```
   If Git asks who you are, set your name and email once with `git config --global user.name "..."` and `git config --global user.email "..."`. If it asks you to sign in, a browser window opens.

   `.env` (your tokens) is ignored and won't be uploaded. Check with `git status` before committing.

### 5. Deploy on Render (free)
1. Sign up at https://render.com with **"Sign in with GitHub"** and allow it to access the `musefy` repo.
2. **New → Blueprint** → pick the repo. Render reads `render.yaml` and creates a web service called `musefy`. Click **Apply**.
3. If you have a YouTube key, open the service → **Environment** → set `YOUTUBE_API_KEY`.
4. Wait for the first build (~5 min: Python packages, preparing the 750k-song library, building the React app). Your site is then at `https://musefy-xxxx.onrender.com`.
5. Every `git push` to `main` redeploys automatically.

On the free tier the service sleeps after 15 min idle, and the first visit afterwards takes about 1 minute to wake up. **Open the site a few minutes before your demo.** It has 512 MB of RAM, and 750k songs fit because the text is stored in SQLite on disk.

### Demo checklist
1. Reload the page → the quiz. Answer 2–3 questions, then **"Show all sliders at once"**.
2. **Find my 20 songs** → the narrowing animation shows each decision-tree split (click to skip).
3. ♥ 3–4 songs → **Keep 4, get 16 new**. Do this twice, then open the insights panel to show the **personal taste tree** rules.
4. **My Music** → paste a public Spotify playlist link → **For You** → **Get my picks**.

## Files
| File | Purpose |
|---|---|
| `backend/build_library.py` | One-time: download the top-750k slice from Hugging Face and map micro-genres to macro-genres |
| `backend/prepare_library.py` | Build step: parquet → SQLite + numpy arrays + train the genre tree |
| `backend/recommender.py` | Decision-tree routing, k-NN, Rocchio feedback, personal tree, For You |
| `backend/importers.py` | Paste/CSV parsing, Spotify embed import, YouTube import, album art |
| `backend/app.py` | Flask API + serves the built React app |
| `frontend/src/App.jsx` | Quiz, sliders panel, tabs, ♥/regenerate state |
| `frontend/src/components.jsx` | Song cards, narrowing animation, insights, taste tree |
