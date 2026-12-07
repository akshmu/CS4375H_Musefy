import re

_paren = re.compile(r"[\(\[].*?[\)\]]")
_feat = re.compile(r"\b(feat\.?|ft\.?|featuring|with)\b.*$")
_nonalnum = re.compile(r"[^\w]+")


def norm_title(s: str) -> str:
    s = str(s).lower()
    s = _paren.sub(" ", s)
    s = s.split(" - ")[0]  # "Song - Remastered 2011" -> "Song"
    s = _feat.sub(" ", s)
    return _nonalnum.sub(" ", s).replace("_", " ").strip()


def norm_artist(s: str) -> str:
    return _nonalnum.sub(" ", str(s).lower()).replace("_", " ").strip()
