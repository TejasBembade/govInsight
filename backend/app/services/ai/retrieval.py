"""Page-aware overlapping chunks and cached TF-IDF retrieval; no vector server."""
import re
from functools import lru_cache
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
from ...models import Document


def chunks_for_pages(pages, size=1200, overlap=180):
    chunks = []
    for page, text in enumerate(pages, 1):
        text = re.sub(r'\s+', ' ', text).strip()
        for start in range(0, len(text), size - overlap):
            chunk = text[start:start + size].strip()
            if chunk:
                chunks.append({'page': page, 'text': chunk})
    return chunks


@lru_cache(maxsize=4)
def make_index(corpus):
    vectorizer = TfidfVectorizer(stop_words='english', sublinear_tf=True, max_features=30000)
    matrix = vectorizer.fit_transform(corpus)
    return vectorizer, matrix


def retrieve(db, question, mode='demo', limit=4):
    documents = db.query(Document).filter(Document.is_demo.is_(mode == 'demo')).all()
    chunks = [dict(chunk, name=doc.name, url=doc.source_url, document_id=doc.id) for doc in documents for chunk in doc.chunks_json]
    if not chunks:
        return []
    try:
        vectorizer, matrix = make_index(tuple(c['text'] for c in chunks))
        scores = cosine_similarity(vectorizer.transform([question]), matrix).ravel()
    except ValueError:
        return []
    return [dict(chunks[i], score=round(float(scores[i]), 4)) for i in scores.argsort()[::-1][:limit] if scores[i] >= 0.06]
