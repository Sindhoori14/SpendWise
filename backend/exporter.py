import csv
import io
import json
from typing import Any, Dict, Iterable, List

EXPORT_COLUMNS = [
    "id",
    "title",
    "amount",
    "type",
    "category",
    "date",
    "description",
    "created_at",
]


def _transaction_to_dict(tx: Any) -> Dict[str, Any]:
    """Normalize a Transaction ORM object or dict into a serializable dictionary."""
    if isinstance(tx, dict):
        raw = tx
    else:
        raw = {
            "id": getattr(tx, "id", None),
            "title": getattr(tx, "title", ""),
            "amount": getattr(tx, "amount", 0.0),
            "type": getattr(tx, "type", ""),
            "category": getattr(tx, "category", ""),
            "date": getattr(tx, "date", ""),
            "description": getattr(tx, "description", None),
            "created_at": getattr(tx, "created_at", None),
        }

    created_at = raw.get("created_at")
    if hasattr(created_at, "isoformat"):
        created_at = created_at.isoformat()

    return {
        "id": raw.get("id"),
        "title": raw.get("title") or "",
        "amount": round(float(raw.get("amount") or 0.0), 2),
        "type": raw.get("type") or "",
        "category": raw.get("category") or "",
        "date": raw.get("date") or "",
        "description": raw.get("description") or "",
        "created_at": created_at or "",
    }


def serialize_transactions_csv(transactions: Iterable[Any]) -> io.StringIO:
    """Serialize transactions into a clean UTF-8 CSV StringIO stream."""
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=EXPORT_COLUMNS, lineterminator="\n")
    writer.writeheader()
    for tx in transactions:
        writer.writerow(_transaction_to_dict(tx))
    buffer.seek(0)
    return buffer


def serialize_transactions_json(transactions: Iterable[Any]) -> io.BytesIO:
    """Serialize transactions into a clean UTF-8 JSON BytesIO stream."""
    records: List[Dict[str, Any]] = [_transaction_to_dict(tx) for tx in transactions]
    payload = json.dumps(records, indent=2, ensure_ascii=False, allow_nan=False).encode("utf-8")
    buffer = io.BytesIO(payload)
    buffer.seek(0)
    return buffer
