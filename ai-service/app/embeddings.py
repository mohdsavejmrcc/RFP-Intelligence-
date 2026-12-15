from __future__ import annotations

import asyncio
from typing import List

import httpx


_NOMIC_PREFIX = {"query": "search_query: ", "document": "search_document: "}
_EMBED_CONCURRENCY = 16


def apply_task_prefix(text: str, embedding_model: str, task: str | None) -> str:
    """nomic-embed-text is trained with task prefixes; without them cosine is compressed."""
    if not task or "nomic" not in (embedding_model or "").lower():
        return text
    prefix = _NOMIC_PREFIX.get(task, "")
    if not prefix or text.startswith(prefix):
        return text
    return prefix + text


async def _embed_one(
    client: httpx.AsyncClient,
    ollama_base_url: str,
    embedding_model: str,
    text: str,
) -> List[float]:
    payload = {"model": embedding_model, "prompt": text}
    res = await client.post(f"{ollama_base_url.rstrip('/')}/api/embeddings", json=payload)
    if res.status_code == 404:
        res = await client.post(
            f"{ollama_base_url.rstrip('/')}/api/embed",
            json={"model": embedding_model, "input": text},
        )
    res.raise_for_status()
    data = res.json()
    if "embedding" in data:
        return data["embedding"]
    if "embeddings" in data and data["embeddings"]:
        return data["embeddings"][0]
    raise RuntimeError(f"Unexpected embedding response: {data}")


async def embed_texts(
    texts: List[str],
    ollama_base_url: str,
    embedding_model: str,
    task: str | None = None,
) -> List[List[float]]:
    if not texts:
        return []

    prepared = [apply_task_prefix(t, embedding_model, task) for t in texts]
    vectors: List[List[float] | None] = [None] * len(prepared)
    sem = asyncio.Semaphore(_EMBED_CONCURRENCY)

    async with httpx.AsyncClient(timeout=60.0) as client:

        async def _run(idx: int, text: str) -> None:
            async with sem:
                try:
                    vectors[idx] = await _embed_one(
                        client, ollama_base_url, embedding_model, text
                    )
                except Exception as exc:
                    raise RuntimeError(
                        f"Embedding failed via Ollama ({embedding_model}): {exc}"
                    ) from exc

        await asyncio.gather(*[_run(i, t) for i, t in enumerate(prepared)])

    return [v for v in vectors if v is not None]


def fallback_hash_embedding(text: str, dims: int = 384) -> List[float]:
    """Deterministic local fallback when Ollama embeddings are unavailable.

    Uses hashed character n-grams so similar wording still gets non-zero cosine,
    unlike pure document-hash vectors.
    """
    import math
    import re

    values = [0.0] * dims
    norm_text = re.sub(r"\s+", " ", (text or "").lower()).strip()
    if not norm_text:
        values[0] = 1.0
        return values

    grams: List[str] = []
    padded = f"  {norm_text}  "
    for n in (3, 4, 5):
        for i in range(max(0, len(padded) - n + 1)):
            grams.append(padded[i : i + n])
    for tok in re.findall(r"[a-z0-9]{3,}", norm_text):
        grams.append(f"#{tok}")

    for g in grams:
        h = 2166136261
        for ch in g:
            h ^= ord(ch)
            h = (h * 16777619) & 0xFFFFFFFF
        idx = h % dims
        sign = 1.0 if ((h >> 31) & 1) == 0 else -1.0
        values[idx] += sign

    norm = math.sqrt(sum(v * v for v in values)) or 1.0
    return [v / norm for v in values]


async def embed_texts_with_fallback(
    texts: List[str],
    ollama_base_url: str,
    embedding_model: str,
    allow_fallback: bool = True,
    task: str | None = None,
) -> tuple[List[List[float]], str]:
    try:
        vectors = await embed_texts(texts, ollama_base_url, embedding_model, task=task)
        return vectors, "ollama"
    except Exception:
        if not allow_fallback:
            raise
        return [fallback_hash_embedding(t) for t in texts], "hash_fallback"
