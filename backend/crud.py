from sqlalchemy.orm import Session
from sqlalchemy import or_, desc, func, case
from sqlalchemy.exc import SQLAlchemyError
from typing import Optional, List, Dict, Any, Tuple

try:
    from backend.models import Transaction
    from backend.schemas import (
        TransactionCreate,
        TransactionUpdate,
        DEFAULT_PAGE_LIMIT,
        MAX_PAGE_LIMIT,
        validate_and_round_amount,
        validate_date_range,
    )
except ImportError:
    from models import Transaction
    from schemas import (
        TransactionCreate,
        TransactionUpdate,
        DEFAULT_PAGE_LIMIT,
        MAX_PAGE_LIMIT,
        validate_and_round_amount,
        validate_date_range,
    )


DEFAULT_CATEGORIES = [
    "Salary",
    "Freelance",
    "Investment",
    "Food & Dining",
    "Groceries",
    "Housing & Rent",
    "Utilities",
    "Transportation",
    "Shopping",
    "Entertainment",
    "Healthcare",
    "Education",
    "Personal Care",
    "Travel",
    "Other"
]

DEFAULT_CATEGORY_MAP: Dict[str, str] = {cat.lower(): cat for cat in DEFAULT_CATEGORIES}
VALID_TRANSACTION_TYPES = ("income", "expense")


def _escape_like_pattern(value: str, escape_char: str = "\\") -> str:
    """Escape SQL LIKE/ILIKE wildcard characters (\\, %, _) for literal matching."""
    return (
        value.replace(escape_char, escape_char + escape_char)
        .replace("%", escape_char + "%")
        .replace("_", escape_char + "_")
    )


def _resolve_category_label(
    raw_category: str,
    custom_labels: Dict[str, str],
) -> Tuple[str, str]:
    """
    Resolve (canonical_key, display_label) case-insensitively.
    Default categories keep their canonical DEFAULT_CATEGORIES casing;
    custom categories retain the first-seen trimmed label.
    """
    cleaned = raw_category.strip()
    key = cleaned.lower()
    if key in DEFAULT_CATEGORY_MAP:
        return key, DEFAULT_CATEGORY_MAP[key]
    if key not in custom_labels:
        custom_labels[key] = cleaned
    return key, custom_labels[key]


def _apply_date_range_filters(
    query,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
):
    """Apply inclusive YYYY-MM-DD start_date and end_date filters to a SQLAlchemy query."""
    if start_date is not None:
        query = query.filter(Transaction.date >= start_date)
    if end_date is not None:
        query = query.filter(Transaction.date <= end_date)
    return query


def _validate_pagination(limit: Optional[int], offset: int) -> None:
    """Validate pagination bounds defensively for both API and direct CRUD callers."""
    if isinstance(offset, bool) or not isinstance(offset, int) or offset < 0:
        raise ValueError("Offset must be a non-negative integer")
    if limit is not None and (
        isinstance(limit, bool) or not isinstance(limit, int) or limit < 1 or limit > MAX_PAGE_LIMIT
    ):
        raise ValueError(f"Limit must be between 1 and {MAX_PAGE_LIMIT}")


def _build_filtered_transactions_query(
    db: Session,
    search: Optional[str] = None,
    type: Optional[str] = None,
    category: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
):
    """Validate filter parameters and return the filtered Transaction SQLAlchemy query."""
    if type is not None and type not in VALID_TRANSACTION_TYPES:
        raise ValueError("Transaction type filter must be 'income' or 'expense'")

    clean_start, clean_end = validate_date_range(start_date, end_date)

    query = db.query(Transaction)

    cleaned_search = search.strip() if search else ""
    if cleaned_search:
        escaped_search = _escape_like_pattern(cleaned_search)
        search_pattern = f"%{escaped_search}%"
        query = query.filter(
            or_(
                Transaction.title.ilike(search_pattern, escape="\\"),
                Transaction.category.ilike(search_pattern, escape="\\"),
                Transaction.description.ilike(search_pattern, escape="\\"),
            )
        )

    if type is not None:
        query = query.filter(Transaction.type == type)

    cleaned_category = category.strip() if category else ""
    if cleaned_category:
        escaped_category = _escape_like_pattern(cleaned_category)
        query = query.filter(Transaction.category.ilike(escaped_category, escape="\\"))

    return _apply_date_range_filters(query, clean_start, clean_end)


def get_transactions(
    db: Session,
    search: Optional[str] = None,
    type: Optional[str] = None,
    category: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    limit: Optional[int] = None,
    offset: int = 0
) -> List[Transaction]:
    _validate_pagination(limit=limit, offset=offset)

    query = _build_filtered_transactions_query(
        db=db,
        search=search,
        type=type,
        category=category,
        start_date=start_date,
        end_date=end_date,
    )
    query = query.order_by(desc(Transaction.date), desc(Transaction.id))

    if offset > 0:
        query = query.offset(offset)
    if limit is not None:
        query = query.limit(limit)

    return query.all()


def get_transactions_paginated(
    db: Session,
    search: Optional[str] = None,
    type: Optional[str] = None,
    category: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    limit: int = DEFAULT_PAGE_LIMIT,
    offset: int = 0,
) -> Dict[str, Any]:
    """Return a bounded slice of transactions with SQL-computed total count and pagination metadata."""
    if limit is None:
        raise ValueError(f"Limit must be between 1 and {MAX_PAGE_LIMIT}")
    _validate_pagination(limit=limit, offset=offset)

    base_query = _build_filtered_transactions_query(
        db=db,
        search=search,
        type=type,
        category=category,
        start_date=start_date,
        end_date=end_date,
    )
    total = int(base_query.with_entities(func.count(Transaction.id)).scalar() or 0)

    if total == 0 or offset >= total:
        items: List[Transaction] = []
    else:
        items_query = base_query.order_by(desc(Transaction.date), desc(Transaction.id))
        if offset > 0:
            items_query = items_query.offset(offset)
        items = items_query.limit(limit).all()

    return {
        "items": items,
        "total": total,
        "limit": limit,
        "offset": offset,
        "has_more": (offset + len(items)) < total,
    }


def _commit_with_rollback(db: Session) -> None:
    """Commit the current transaction and roll back cleanly on database error."""
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise


def get_transaction(db: Session, transaction_id: int) -> Optional[Transaction]:
    return db.query(Transaction).filter(Transaction.id == transaction_id).first()


def create_transaction(db: Session, transaction: TransactionCreate) -> Transaction:
    db_transaction = Transaction(
        title=transaction.title,
        amount=validate_and_round_amount(float(transaction.amount)),
        type=transaction.type,
        category=transaction.category,
        date=transaction.date,
        description=transaction.description
    )
    db.add(db_transaction)
    _commit_with_rollback(db)
    db.refresh(db_transaction)
    return db_transaction


def update_transaction(
    db: Session,
    transaction_id: int,
    transaction_update: TransactionUpdate
) -> Optional[Transaction]:
    db_transaction = get_transaction(db, transaction_id)
    if not db_transaction:
        return None

    update_data = transaction_update.model_dump(exclude_unset=True)
    if "amount" in update_data and update_data["amount"] is not None:
        update_data["amount"] = validate_and_round_amount(float(update_data["amount"]))

    non_nullable_fields = {"title", "amount", "type", "category", "date"}
    for field, value in update_data.items():
        if field in non_nullable_fields and value is None:
            continue
        setattr(db_transaction, field, value)

    _commit_with_rollback(db)
    db.refresh(db_transaction)
    return db_transaction


def delete_transaction(db: Session, transaction_id: int) -> bool:
    db_transaction = get_transaction(db, transaction_id)
    if not db_transaction:
        return False

    db.delete(db_transaction)
    _commit_with_rollback(db)
    return True


def get_summary(
    db: Session,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> Dict[str, Any]:
    clean_start, clean_end = validate_date_range(start_date, end_date)

    totals_query = db.query(
        func.coalesce(
            func.sum(case((Transaction.type == "income", Transaction.amount), else_=0.0)),
            0.0,
        ).label("total_income"),
        func.coalesce(
            func.sum(case((Transaction.type == "expense", Transaction.amount), else_=0.0)),
            0.0,
        ).label("total_expenses"),
        func.count(Transaction.id).label("transaction_count"),
        func.coalesce(
            func.sum(case((Transaction.type == "income", 1), else_=0)),
            0,
        ).label("income_count"),
        func.coalesce(
            func.sum(case((Transaction.type == "expense", 1), else_=0)),
            0,
        ).label("expense_count"),
    )
    totals_row = _apply_date_range_filters(totals_query, clean_start, clean_end).one()

    total_income = round(float(totals_row.total_income), 2)
    total_expenses = round(float(totals_row.total_expenses), 2)
    balance = round(total_income - total_expenses, 2)
    transaction_count = int(totals_row.transaction_count)
    income_count = int(totals_row.income_count)
    expense_count = int(totals_row.expense_count)

    category_breakdown: List[Dict[str, Any]] = []
    if expense_count > 0:
        normalized_category_expr = func.lower(func.trim(Transaction.category))
        expense_groups_query = db.query(
            normalized_category_expr.label("cat_key"),
            func.sum(Transaction.amount).label("amount"),
            func.count(Transaction.id).label("count"),
        ).filter(Transaction.type == "expense")
        expense_groups = (
            _apply_date_range_filters(expense_groups_query, clean_start, clean_end)
            .group_by(normalized_category_expr)
            .all()
        )

        custom_keys = [
            row.cat_key
            for row in expense_groups
            if row.cat_key and row.cat_key not in DEFAULT_CATEGORY_MAP
        ]
        custom_labels: Dict[str, str] = {}
        if custom_keys:
            min_id_query = db.query(func.min(Transaction.id).label("min_id")).filter(
                normalized_category_expr.in_(custom_keys)
            )
            min_id_subq = (
                _apply_date_range_filters(min_id_query, clean_start, clean_end)
                .group_by(normalized_category_expr)
                .subquery()
            )
            label_rows = (
                db.query(Transaction.category)
                .join(min_id_subq, Transaction.id == min_id_subq.c.min_id)
                .order_by(Transaction.id.asc())
                .all()
            )
            for (raw_category,) in label_rows:
                if raw_category and raw_category.strip():
                    _resolve_category_label(raw_category, custom_labels)

        for row in expense_groups:
            if not row.cat_key:
                continue
            _, cat_label = _resolve_category_label(row.cat_key, custom_labels)
            cat_amount = round(float(row.amount or 0.0), 2)
            percentage = (
                round((cat_amount / total_expenses * 100), 1)
                if total_expenses > 0
                else 0.0
            )
            category_breakdown.append({
                "category": cat_label,
                "amount": cat_amount,
                "percentage": percentage,
                "count": int(row.count),
                "type": "expense",
            })

        # Sort categories by highest spend first with deterministic label tie-breaker
        category_breakdown.sort(key=lambda x: (-x["amount"], x["category"].lower()))

    return {
        "total_income": total_income,
        "total_expenses": total_expenses,
        "balance": balance,
        "transaction_count": transaction_count,
        "income_count": income_count,
        "expense_count": expense_count,
        "category_breakdown": category_breakdown,
    }


def get_categories(db: Session) -> List[str]:
    normalized_category_expr = func.lower(func.trim(Transaction.category))
    default_keys = tuple(DEFAULT_CATEGORY_MAP.keys())

    min_id_subq = (
        db.query(func.min(Transaction.id).label("min_id"))
        .filter(
            Transaction.category.isnot(None),
            func.trim(Transaction.category) != "",
            ~normalized_category_expr.in_(default_keys),
        )
        .group_by(normalized_category_expr)
        .subquery()
    )
    label_rows = (
        db.query(Transaction.category)
        .join(min_id_subq, Transaction.id == min_id_subq.c.min_id)
        .order_by(Transaction.id.asc())
        .all()
    )

    custom_labels: Dict[str, str] = {}
    for (raw_category,) in label_rows:
        if raw_category and raw_category.strip():
            _resolve_category_label(raw_category, custom_labels)

    return list(DEFAULT_CATEGORIES) + sorted(custom_labels.values(), key=str.lower)
