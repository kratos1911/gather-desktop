"""Bounded extractive summaries and tag suggestions from saved bookmark text."""
from collections import Counter
import re

STOP_WORDS = frozenset("""
    about above after again against almost also always among another around because before being
    below between both could does doing down each every first further have having here however
    into just many more most much must near only other over same some still such than that
    their them then there these they this those through under until upon very were what
    when where whether which while whom will with within without would your whose
""".split())
WORD = re.compile(r"[^\W\d_]+", re.UNICODE)
SENTENCE_BREAK = re.compile(r'(?<=[.!?…])\s+|(?<=[.!?…]["”’)])\s+')
SENTENCE_END = re.compile(r'[.!?…]["”’)]*$')
HASHTAG = re.compile(r"#[\w]{1,47}")
MAX_SUMMARY = 440
MAX_TAGS = 5


def terms(value):
    return [word for word in WORD.findall(value.casefold())
            if 4 <= len(word) <= 32 and word not in STOP_WORDS]


def bookmark_insights(text: str, *, public_caption: bool) -> dict | None:
    """Return original sentences in reading order. No model or network calls."""
    clean = HASHTAG.sub("", text[:16384]) if public_caption else text[:16384]
    lines = [" ".join(line.split()) for line in clean.splitlines()]
    sentences = list(dict.fromkeys(
        part for line in lines for part in SENTENCE_BREAK.split(line) if SENTENCE_END.search(part)
    ))[:160]
    if not sentences and public_caption:
        # Some captions use line breaks or omit sentence punctuation entirely.
        sentences = [line if len(line) <= MAX_SUMMARY else
                     line[:MAX_SUMMARY-1].rpartition(" ")[0] + "…" for line in lines[:160]]

    candidates = [(sentence, terms(sentence)) for sentence in sentences
                  if 24 <= len(sentence) <= MAX_SUMMARY]
    candidates = [(sentence, words) for sentence, words in candidates if len(words) >= 3]
    if not candidates:
        return None

    frequency = Counter(word for _, words in candidates for word in words)
    rank = sorted(range(len(candidates)), key=lambda index: (
        -sum(min(frequency[word], 6) for word in set(candidates[index][1]))
        / len(set(candidates[index][1])) ** 0.5,
        index,
    ))
    selected = []
    remaining = MAX_SUMMARY + 1
    for index in rank:
        cost = len(candidates[index][0]) + 1
        if cost <= remaining:
            selected.append(index)
            remaining -= cost
        if len(selected) == 2:
            break
    summary = " ".join(candidates[index][0] for index in sorted(selected))
    tags = [word for word, count in frequency.most_common()
            if count >= 2 or public_caption or len(candidates) < 3][:MAX_TAGS]
    return {"summary": summary, "suggested_tags": tags}
