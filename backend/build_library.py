"""
ONE-TIME, run on your own machine (not on Render):
    python build_library.py                 # top 750k songs from the 45M Hugging Face set
    python build_library.py --rows 500000   # smaller
    python build_library.py --from-csv data/spotify_tracks.csv   # stand-in from the old 114k CSV

Writes backend/data/library.parquet (~40-60 MB), which is committed to Git. Render then
turns it into a SQLite database + feature arrays at build time (prepare_library.py).

The 45M dataset ("Embeat 45M Spotify Tracks", GD-Studio, CC BY-NC 4.0) is gated on Hugging Face:
log in, open the dataset page, accept the terms, then put a read token in .env as HF_TOKEN=hf_...
It is sorted by popularity (desc), so the top N rows of the first file are the N most popular songs.
Only the needed columns of the needed row-groups are downloaded (a few hundred MB, not 9.5 GB).
"""
import argparse
import os
import time

import duckdb
from dotenv import load_dotenv

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "data", "library.parquet")
HF_FILE = "hf://datasets/GD-Studio/embeat_45m_spotify_tracks/data/train-00000-of-00003.parquet"

# Everynoise micro-genres -> ~20 macro genres (first matching rule wins, checked genre by genre).
GENRE_RULES = [
    ("k-pop", ["k-pop", "korean", "k-rap", "k-indie"]),
    ("j-pop / anime", ["j-pop", "anime", "japanese", "j-rock", "vocaloid", "j-rap", "city pop", "otacore"]),
    ("kids", ["children", "ninos", "infantil", "kinder", "barnmusik", "cartoon", "nursery"]),
    ("desi", ["desi", "bollywood", "filmi", "punjabi", "indian", "tamil", "telugu", "hindi", "kannada", "malayalam", "tollywood", "mollywood", "kollywood"]),
    ("latin", ["latin", "reggaeton", "urbano", "bachata", "salsa", "cumbia", "corrido", "mexican", "banda",
               "sierreno", "tropical", "sertanejo", "funk carioca", "brazilian", "mpb", "pagode", "forro",
               "spanish", "argentin", "colombian", "chilean", "puerto rican", "flamenco", "tango", "ranchera",
               "cuarteto", "grupera", "vallenato", "cubaton", "tierra caliente", "norteno", "mariachi"]),
    ("afrobeats", ["afro", "amapiano", "naija", "nigerian", "ghana", "south african", "bongo", "kenyan"]),
    ("hip-hop", ["hip hop", "rap", "trap", "drill", "grime", "boom bap", "phonk"]),
    ("r&b / soul", ["r&b", "soul", "motown", "funk", "quiet storm", "new jack swing", "disco"]),
    ("country", ["country", "bluegrass", "americana", "honky"]),
    ("metal", ["metal", "deathcore", "metalcore", "djent", "grindcore", "nu metal"]),
    ("punk / emo", ["punk", "emo", "post-hardcore", "screamo", "hardcore"]),
    ("christian", ["worship", "christian", "gospel", "ccm"]),
    ("jazz", ["jazz", "swing", "bossa nova", "bebop", "big band"]),
    ("classical / soundtrack", ["classical", "orchestra", "baroque", "opera", "soundtrack", "score", "compositional",
                                "choral", "movie tunes", "broadway", "video game", "epicore", "show tunes"]),
    ("blues", ["blues"]),
    ("reggae", ["reggae", "dancehall", "ska", "dub"]),
    ("rock", ["rock", "grunge", "shoegaze", "britpop", "post-punk", "psychedelic"]),
    ("indie / alt", ["indie", "alternative", "alt z", "bedroom", "dream pop", "slowcore", "art pop"]),
    ("electronic", ["edm", "house", "techno", "trance", "dubstep", "electro", "drum and bass", "dnb",
                    "big room", "hardstyle", "garage", "bass", "electronica", "idm", "breakbeat", "eurodance"]),
    ("folk / acoustic", ["folk", "singer-songwriter", "acoustic", "celtic"]),
    ("chill / ambient", ["lo-fi", "lofi", "chill", "ambient", "sleep", "study", "meditation", "new age", "rain", "hz",
                         "noise", "binaural", "lullaby", "environmental", "background", "healing", "piano cover"]),
    ("pop", ["pop", "boy band", "girl group", "teen", "europop", "schlager", "chanson", "adult standards",
             "sped up", "opm", "manele", "arabesk"]),
]


def macro_genre(genres: str):
    if not genres:
        return None
    for g in [x.strip().lower() for x in genres.split(",") if x.strip()]:
        for name, keys in GENRE_RULES:
            if any(k in g for k in keys):
                return name
    return "other"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rows", type=int, default=750_000)
    ap.add_argument("--from-csv", help="build a stand-in library from the old 114k Kaggle CSV")
    args = ap.parse_args()
    load_dotenv(os.path.join(HERE, "..", ".env"))
    con = duckdb.connect()
    t0 = time.time()

    if args.from_csv:
        src = f"""
            SELECT track_id, track_name, split_part(artists, ';', 1) AS artist_name,
                   md5(split_part(artists, ';', 1)) AS artist_id, album_name,
                   md5(split_part(artists, ';', 1) || album_name) AS album_id, NULL::INT AS release_year,
                   popularity::DOUBLE AS popularity, track_genre AS artist_genres, tempo, danceability, energy,
                   speechiness, acousticness, instrumentalness, valence
            FROM read_csv_auto('{args.from_csv}')"""
    else:
        token = os.environ.get("HF_TOKEN")
        if not token:
            raise SystemExit("Set HF_TOKEN=hf_... in the project .env first (see the README).")
        con.execute(f"CREATE SECRET hf (TYPE huggingface, TOKEN '{token}')")
        # over-fetch a bit: duplicates (same song on several releases) are removed below
        src = f"""
            SELECT track_id, track_name, artist_name, artist_id, album_name, album_id, release_year,
                   popularity, artist_genres, tempo, danceability, energy, speechiness, acousticness,
                   instrumentalness, valence
            FROM '{HF_FILE}' LIMIT {int(args.rows * 1.3)}"""

    print("Reading source…")
    df = con.sql(f"""
        WITH s AS ({src})
        SELECT * FROM s
        WHERE track_name IS NOT NULL AND artist_name IS NOT NULL AND energy IS NOT NULL
          AND coalesce(artist_genres, '') NOT ILIKE '%hoerspiel%' AND coalesce(artist_genres, '') NOT ILIKE '%audiobook%'
        QUALIFY row_number() OVER (PARTITION BY lower(trim(track_name)), lower(trim(artist_name))
                                   ORDER BY popularity DESC, release_year ASC) = 1
        ORDER BY popularity DESC
        LIMIT {args.rows}
    """).df()
    print(f"  {len(df):,} unique songs in {time.time() - t0:.0f}s")

    df.loc[(df["release_year"] < 1900) | (df["release_year"] > 2030), "release_year"] = None
    df["genre"] = df["artist_genres"].fillna("").map(macro_genre)
    df["subgenre"] = df["artist_genres"].fillna("").str.split(",").str[0].str.strip()
    df = df.drop(columns=["artist_genres"])
    print(df["genre"].value_counts(dropna=False).head(25).to_string())
    con.register("lib", df)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    con.execute(f"COPY lib TO '{OUT}' (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19)")
    print(f"Wrote {OUT}: {os.path.getsize(OUT) / 1e6:.1f} MB in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
