from __future__ import annotations

import os
from typing import Any, Dict, List, Optional

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

_pool: ConnectionPool | None = None


def _database_url(explicit: Optional[str] = None) -> str:
    # Prefer explicit DATABASE_URL; ignore legacy qdrant URLs.
    url = (
        explicit
        or os.getenv("DATABASE_URL")
        or "postgres://rfp:rfp@127.0.0.1:5432/rfp_pointers"
    )
    if url.startswith("http://") or url.startswith("https://"):
        # Caller still passing old qdrant_url — fall back to env/default
        url = (
            os.getenv("DATABASE_URL")
            or "postgres://rfp:rfp@127.0.0.1:5432/rfp_pointers"
        )
    return url.replace("localhost", "127.0.0.1")


def get_client(database_url: str = "") -> ConnectionPool:
    """Return a shared Postgres connection pool (API-compatible name)."""
    global _pool
    url = _database_url(database_url or None)
    if _pool is None:
        _pool = ConnectionPool(conninfo=url, min_size=1, max_size=8, open=True)
    return _pool


def _vector_literal(values: List[float]) -> str:
    return "[" + ",".join(str(float(v)) for v in values) + "]"


def ensure_collection(
    client: ConnectionPool, collection: str, vector_size: int
) -> None:
    """Ensure document_chunks (or named) table exists with pgvector column."""
    table = collection or "document_chunks"
    # sanitize table name
    if not table.replace("_", "").isalnum():
        raise ValueError(f"Invalid collection/table name: {collection}")
    with client.connection() as conn:
        with conn.cursor() as cur:
            cur.execute("CREATE EXTENSION IF NOT EXISTS vector")
            cur.execute(
                f"""
                CREATE TABLE IF NOT EXISTS {table} (
                  id UUID PRIMARY KEY,
                  workspace_id TEXT,
                  document_id TEXT NOT NULL,
                  document_name TEXT,
                  document_version INTEGER,
                  chunk_id TEXT,
                  page_number INTEGER,
                  section_title TEXT,
                  category TEXT,
                  text TEXT,
                  embedding vector({int(vector_size)}),
                  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """
            )
            cur.execute(
                f"""
                CREATE INDEX IF NOT EXISTS {table}_document_id_idx
                ON {table} (document_id)
                """
            )
            cur.execute(
                f"""
                CREATE INDEX IF NOT EXISTS {table}_workspace_id_idx
                ON {table} (workspace_id)
                """
            )
        conn.commit()


def delete_by_document(
    client: ConnectionPool, collection: str, document_id: str
) -> int:
    table = collection or "document_chunks"
    with client.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"DELETE FROM {table} WHERE document_id = %s",
                (document_id,),
            )
            deleted = cur.rowcount or 0
        conn.commit()
    return deleted


def upsert_chunks(
    client: ConnectionPool,
    collection: str,
    vectors: List[List[float]],
    payloads: List[Dict[str, Any]],
    point_ids: List[str],
) -> int:
    if not vectors:
        return 0
    table = collection or "document_chunks"
    ensure_collection(client, table, len(vectors[0]))
    with client.connection() as conn:
        with conn.cursor() as cur:
            for i, vec in enumerate(vectors):
                payload = payloads[i] or {}
                cur.execute(
                    f"""
                    INSERT INTO {table} (
                      id, workspace_id, document_id, document_name, document_version,
                      chunk_id, page_number, section_title, category, text, embedding
                    ) VALUES (
                      %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::vector
                    )
                    ON CONFLICT (id) DO UPDATE SET
                      workspace_id = EXCLUDED.workspace_id,
                      document_id = EXCLUDED.document_id,
                      document_name = EXCLUDED.document_name,
                      document_version = EXCLUDED.document_version,
                      chunk_id = EXCLUDED.chunk_id,
                      page_number = EXCLUDED.page_number,
                      section_title = EXCLUDED.section_title,
                      category = EXCLUDED.category,
                      text = EXCLUDED.text,
                      embedding = EXCLUDED.embedding
                    """,
                    (
                        point_ids[i],
                        payload.get("workspace_id"),
                        payload.get("document_id"),
                        payload.get("document_name"),
                        payload.get("document_version"),
                        payload.get("chunk_id"),
                        payload.get("page_number"),
                        payload.get("section_title"),
                        payload.get("category"),
                        payload.get("text"),
                        _vector_literal(vec),
                    ),
                )
        conn.commit()
    return len(vectors)


def collection_stats(
    client: ConnectionPool, collection: str
) -> Dict[str, Any]:
    table = collection or "document_chunks"
    try:
        with client.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT EXISTS (
                      SELECT 1 FROM information_schema.tables
                      WHERE table_name = %s
                    )
                    """,
                    (table,),
                )
                exists = bool(cur.fetchone()[0])
                if not exists:
                    return {
                        "collection": table,
                        "points_count": 0,
                        "status": "missing",
                    }
                cur.execute(f"SELECT COUNT(*) FROM {table}")
                count = int(cur.fetchone()[0] or 0)
        return {
            "collection": table,
            "points_count": count,
            "status": "ok",
            "backend": "pgvector",
        }
    except Exception as exc:
        return {
            "collection": table,
            "points_count": 0,
            "status": f"error:{exc}",
            "backend": "pgvector",
        }


def search(
    client: ConnectionPool,
    collection: str,
    query_vector: List[float],
    workspace_id: Optional[str] = None,
    top_k: int = 8,
    score_threshold: Optional[float] = None,
    document_ids: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    table = collection or "document_chunks"
    ensure_collection(client, table, len(query_vector))
    vec = _vector_literal(query_vector)
    clauses = ["embedding IS NOT NULL"]
    filters: List[Any] = []
    if workspace_id:
        clauses.append("workspace_id = %s")
        filters.append(workspace_id)
    if document_ids:
        clauses.append("document_id = ANY(%s)")
        filters.append(list(document_ids))
    where = " AND ".join(clauses)
    sql = f"""
      SELECT id::text AS id,
             1 - (embedding <=> %s::vector) AS score,
             workspace_id, document_id, document_name, document_version,
             chunk_id, page_number, section_title, category, text
      FROM {table}
      WHERE {where}
      ORDER BY embedding <=> %s::vector
      LIMIT %s
    """
    with client.connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(sql, [vec, *filters, vec, int(top_k)])
            rows = cur.fetchall()

    results: List[Dict[str, Any]] = []
    for row in rows:
        score = float(row.get("score") or 0)
        if score_threshold is not None and score < score_threshold:
            continue
        results.append(
            {
                "id": row["id"],
                "score": score,
                "payload": {
                    "workspace_id": row.get("workspace_id"),
                    "document_id": row.get("document_id"),
                    "document_name": row.get("document_name"),
                    "document_version": row.get("document_version"),
                    "chunk_id": row.get("chunk_id"),
                    "page_number": row.get("page_number"),
                    "section_title": row.get("section_title"),
                    "category": row.get("category"),
                    "text": row.get("text"),
                },
            }
        )
    return results


def ping(database_url: str = "") -> bool:
    try:
        pool = get_client(database_url)
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
                cur.fetchone()
        return True
    except Exception:
        return False
