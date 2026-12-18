# Muse.fy

Muse.fy recommends 20 songs from a library of 750,000 tracks based on what you’re in the mood for and which songs you like.

## Demo

With Python, Node.js, and npm installed, run these commands from the project root. The song library is included in `backend/data/library.parquet`, so you can skip the dataset download.

```sh
python -m pip install -r backend/requirements.txt
npm ci --prefix frontend
npm run build --prefix frontend
python backend/app.py
```

Open [localhost:5000](http://127.0.0.1:5000). The first launch takes a little longer while Muse.fy prepares the library and trains the genre tree.

1. Choose **Study** or **Workout** and click **Find my 20 songs**.
2. Heart two songs, then click **Keep 2, swap 18**. Your favorites stay in the list and help guide the next 18 picks.
3. Expand **How these were picked** to see which features influenced the results.
4. Open **For you**, add a few songs by searching for a title or artist, then click **Get 20 picks** to try recommendations based on your music profile.

## Features

- Fine-tune a preset with nine sliders, filter by genre, or ignore features you don’t care about.
- Import up to 100 songs from a public Spotify playlist without signing in.
- Adjust how much your music profile influences your slider results.
- Save your profile, likes, and skips in your browser.

## How recommendations work

- **Decision trees** narrow the library using patterns learned from genre labels. A separate tree learns from your likes and skips to rank songs for you.
- **K-nearest neighbors (k-NN)** finds songs closest to your settings using weighted Euclidean distance. **For you** uses a KD-tree to find neighbors of songs in your profile.
- **Rocchio feedback** blends your original settings with the average features of the songs you keep, so each round leans toward your favorites.

## Tech stack

| | Tools |
| --- | --- |
| Frontend | React, Vite, CSS |
| Backend | Python, Flask, SQLite |
| Machine learning and data | scikit-learn, NumPy, pandas, DuckDB |

The library uses the 750,000 most popular tracks from GD-Studio’s [Embeat 45M Spotify Tracks](https://huggingface.co/datasets/GD-Studio/embeat_45m_spotify_tracks) dataset (CC BY-NC 4.0).
