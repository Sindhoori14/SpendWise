from sqlalchemy.orm import Session
from sqlalchemy import or_, desc, func, case
from sqlalchemy.exc import SQLAlchemyError
from typing import Optional, List, Dict, Any, Tuple

from datetime import date, timedelta
import calendar

try:
    from backend.models import Transaction, Budget, RecurringTransaction
    from backend.schemas import (
        TransactionCreate,
        TransactionUpdate,
        BudgetCreate,
        BudgetUpdate,
        RecurringTransactionCreate,
        RecurringTransactionUpdate,
        DEFAULT_PAGE_LIMIT,
        MAX_PAGE_LIMIT,
        validate_and_round_amount,
        validate_date_range,
        validate_iso_date,
        validate_month_year,
    )
except ImportError:
    from models import Transaction, Budget, RecurringTransaction
    from schemas import (
        TransactionCreate,
        TransactionUpdate,
        BudgetCreate,
        BudgetUpdate,
        RecurringTransactionCreate,
        RecurringTransactionUpdate,
        DEFAULT_PAGE_LIMIT,
        MAX_PAGE_LIMIT,
        validate_and_round_amount,
        validate_date_range,
        validate_iso_date,
        validate_month_year,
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


def _canonicalize_budget_category(raw_category: str) -> str:
    """Return canonical category casing for default categories, or trimmed input."""
    cleaned = raw_category.strip()
    return DEFAULT_CATEGORY_MAP.get(cleaned.lower(), cleaned)


def _compute_spent_by_month_category(
    db: Session,
    month_years: List[str],
) -> Dict[Tuple[str, str], float]:
    """Batch-aggregate expense totals keyed by (month_year, lower_category)."""
    if not month_years:
        return {}
    month_expr = func.substr(Transaction.date, 1, 7)
    cat_expr = func.lower(func.trim(Transaction.category))
    rows = (
        db.query(
            month_expr.label("month_year"),
            cat_expr.label("cat_key"),
            func.coalesce(func.sum(Transaction.amount), 0.0).label("spent"),
        )
        .filter(
            Transaction.type == "expense",
            month_expr.in_(set(month_years)),
        )
        .group_by(month_expr, cat_expr)
        .all()
    )
    return {
        (row.month_year, row.cat_key): round(float(row.spent or 0.0), 2)
        for row in rows
        if row.month_year and row.cat_key
    }


def _format_budget_response(
    budget: Budget,
    spent_map: Dict[Tuple[str, str], float],
) -> Dict[str, Any]:
    spent = spent_map.get((budget.month_year, budget.category.strip().lower()), 0.0)
    limit_val = round(float(budget.monthly_limit), 2)
    remaining = round(limit_val - spent, 2)
    utilization_percentage = round((spent / limit_val) * 100, 1) if limit_val > 0 else 0.0
    return {
        "id": budget.id,
        "category": budget.category,
        "monthly_limit": limit_val,
        "month_year": budget.month_year,
        "created_at": budget.created_at,
        "spent": spent,
        "remaining": remaining,
        "utilization_percentage": utilization_percentage,
    }


def get_budgets(db: Session, month_year: Optional[str] = None) -> List[Dict[str, Any]]:
    query = db.query(Budget)
    if month_year is not None:
        clean_month = validate_month_year(month_year)
        query = query.filter(Budget.month_year == clean_month)

    budgets = query.order_by(Budget.month_year.desc(), Budget.category.asc()).all()
    spent_map = _compute_spent_by_month_category(db, [b.month_year for b in budgets])
    return [_format_budget_response(b, spent_map) for b in budgets]


def get_budget(db: Session, budget_id: int) -> Optional[Budget]:
    return db.query(Budget).filter(Budget.id == budget_id).first()


def create_budget(db: Session, budget: BudgetCreate) -> Dict[str, Any]:
    data = budget.model_dump()
    data["category"] = _canonicalize_budget_category(data["category"])
    data["monthly_limit"] = validate_and_round_amount(float(data["monthly_limit"]))

    existing = (
        db.query(Budget)
        .filter(
            func.lower(func.trim(Budget.category)) == data["category"].lower(),
            Budget.month_year == data["month_year"],
        )
        .first()
    )
    if existing:
        raise ValueError(
            f"Budget for '{data['category']}' in {data['month_year']} already exists"
        )

    db_budget = Budget(**data)
    db.add(db_budget)
    _commit_with_rollback(db)
    db.refresh(db_budget)

    spent_map = _compute_spent_by_month_category(db, [db_budget.month_year])
    return _format_budget_response(db_budget, spent_map)


def update_budget(
    db: Session,
    budget_id: int,
    budget_update: BudgetUpdate,
) -> Optional[Dict[str, Any]]:
    db_budget = get_budget(db, budget_id)
    if not db_budget:
        return None

    update_data = budget_update.model_dump(exclude_unset=True)
    if "category" in update_data and update_data["category"] is not None:
        update_data["category"] = _canonicalize_budget_category(update_data["category"])
    if "monthly_limit" in update_data and update_data["monthly_limit"] is not None:
        update_data["monthly_limit"] = validate_and_round_amount(float(update_data["monthly_limit"]))

    target_category = update_data.get("category", db_budget.category)
    target_month = update_data.get("month_year", db_budget.month_year)
    conflict = (
        db.query(Budget)
        .filter(
            Budget.id != budget_id,
            func.lower(func.trim(Budget.category)) == target_category.lower(),
            Budget.month_year == target_month,
        )
        .first()
    )
    if conflict:
        raise ValueError(
            f"Budget for '{target_category}' in {target_month} already exists"
        )

    for field, value in update_data.items():
        if value is not None:
            setattr(db_budget, field, value)

    _commit_with_rollback(db)
    db.refresh(db_budget)

    spent_map = _compute_spent_by_month_category(db, [db_budget.month_year])
    return _format_budget_response(db_budget, spent_map)


def delete_budget(db: Session, budget_id: int) -> bool:
    db_budget = get_budget(db, budget_id)
    if not db_budget:
        return False

    db.delete(db_budget)
    _commit_with_rollback(db)
    return True


def copy_previous_month_budgets(db: Session, month_year: str) -> List[Dict[str, Any]]:
    """Copy budget caps from the previous calendar month into month_year, skipping existing categories."""
    target_month = validate_month_year(month_year)
    year, month = map(int, target_month.split("-"))
    prev_year, prev_month = (year - 1, 12) if month == 1 else (year, month - 1)
    source_month = f"{prev_year:04d}-{prev_month:02d}"

    prev_budgets = db.query(Budget).filter(Budget.month_year == source_month).all()
    if not prev_budgets:
        return []

    existing_keys = {
        row[0].strip().lower()
        for row in db.query(Budget.category).filter(Budget.month_year == target_month).all()
    }

    created: List[Budget] = []
    for src in prev_budgets:
        key = src.category.strip().lower()
        if key in existing_keys:
            continue
        new_budget = Budget(
            category=_canonicalize_budget_category(src.category),
            monthly_limit=validate_and_round_amount(float(src.monthly_limit)),
            month_year=target_month,
        )
        db.add(new_budget)
        created.append(new_budget)
        existing_keys.add(key)

    if created:
        _commit_with_rollback(db)
        for item in created:
            db.refresh(item)

    spent_map = _compute_spent_by_month_category(db, [target_month])
    return [_format_budget_response(b, spent_map) for b in created]


def get_monthly_trends(db: Session, months: int = 6) -> List[Dict[str, Any]]:
    """Aggregate monthly total income, total expenses, and net savings grouped by YYYY-MM."""
    if isinstance(months, bool) or not isinstance(months, int) or months < 1 or months > 60:
        raise ValueError("months must be an integer between 1 and 60")

    month_expr = func.substr(Transaction.date, 1, 7)
    rows = (
        db.query(
            month_expr.label("month"),
            func.coalesce(
                func.sum(case((Transaction.type == "income", Transaction.amount), else_=0.0)),
                0.0,
            ).label("total_income"),
            func.coalesce(
                func.sum(case((Transaction.type == "expense", Transaction.amount), else_=0.0)),
                0.0,
            ).label("total_expenses"),
        )
        .group_by(month_expr)
        .order_by(month_expr.desc())
        .limit(months)
        .all()
    )

    result = []
    for row in reversed(rows):
        total_income = round(float(row.total_income or 0.0), 2)
        total_expenses = round(float(row.total_expenses or 0.0), 2)
        result.append({
            "month": row.month,
            "total_income": total_income,
            "total_expenses": total_expenses,
            "net_savings": round(total_income - total_expenses, 2),
        })
    return result


def import_transactions_csv(db: Session, csv_text: str) -> Dict[str, Any]:
    """Parse CSV text, validate each row via TransactionCreate, and bulk-insert valid rows."""
    import csv
    import io
    from pydantic import ValidationError

    cleaned_text = csv_text.strip()
    if not cleaned_text:
        raise ValueError("Uploaded CSV file is empty")

    reader = csv.DictReader(io.StringIO(cleaned_text))
    if not reader.fieldnames:
        raise ValueError("CSV file is missing a header row")

    normalized_fields = {f.strip().lower() for f in reader.fieldnames if f is not None}
    required_fields = {"title", "amount", "type", "category", "date"}
    missing = sorted(required_fields - normalized_fields)
    if missing:
        raise ValueError(f"CSV missing required columns: {', '.join(missing)}")

    valid_models: List[Transaction] = []
    errors: List[Dict[str, Any]] = []

    for row_num, raw_row in enumerate(reader, start=2):
        row = {
            (k.strip().lower() if k is not None else ""): (v.strip() if isinstance(v, str) else v)
            for k, v in raw_row.items()
        }
        try:
            raw_amount = row.get("amount", "")
            if raw_amount == "" or raw_amount is None:
                raise ValueError("Amount is required")
            amount_val = float(raw_amount)
            tx_in = TransactionCreate(
                title=row.get("title", ""),
                amount=amount_val,
                type=row.get("type", "").lower(),
                category=row.get("category", ""),
                date=row.get("date", ""),
                description=row.get("description") or None,
            )
            data = tx_in.model_dump()
            data["category"] = _canonicalize_budget_category(data["category"])
            valid_models.append(Transaction(**data))
        except (ValidationError, ValueError, TypeError) as exc:
            if isinstance(exc, ValidationError):
                msg = "; ".join(
                    f"{err['loc'][-1] if err.get('loc') else 'row'}: {err['msg']}"
                    for err in exc.errors()
                )
            else:
                msg = str(exc)
            errors.append({"row": row_num, "error": msg})

    if valid_models:
        db.add_all(valid_models)
        _commit_with_rollback(db)

    return {
        "imported_count": len(valid_models),
        "skipped_count": len(errors),
        "errors": errors,
    }


def _advance_recurring_date(date_str: str, frequency: str) -> str:
    """Advance an ISO YYYY-MM-DD date by one recurring interval."""
    current = date.fromisoformat(date_str)
    if frequency == "daily":
        return (current + timedelta(days=1)).isoformat()
    if frequency == "weekly":
        return (current + timedelta(days=7)).isoformat()
    if frequency == "monthly":
        next_month = current.month + 1
        next_year = current.year + (1 if next_month > 12 else 0)
        if next_month > 12:
            next_month = 1
        last_day = calendar.monthrange(next_year, next_month)[1]
        return date(next_year, next_month, min(current.day, last_day)).isoformat()
    if frequency == "yearly":
        next_year = current.year + 1
        last_day = calendar.monthrange(next_year, current.month)[1]
        return date(next_year, current.month, min(current.day, last_day)).isoformat()
    raise ValueError(f"Unsupported recurring frequency: {frequency}")


def process_due_recurring_transactions(
    db: Session,
    as_of_date: Optional[str] = None,
) -> Dict[str, Any]:
    """Generate Transaction entries for active recurring rules due on or before as_of_date."""
    target_date = (
        validate_iso_date(as_of_date, "as_of_date")
        if as_of_date is not None
        else date.today().isoformat()
    )

    due_rules = (
        db.query(RecurringTransaction)
        .filter(
            RecurringTransaction.is_active.is_(True),
            RecurringTransaction.next_run_date <= target_date,
        )
        .order_by(RecurringTransaction.id.asc())
        .all()
    )

    created_count = 0
    processed_rules = 0

    for rule in due_rules:
        rule_runs = 0
        while rule.next_run_date <= target_date and rule_runs < 366:
            tx = Transaction(
                title=rule.title,
                amount=validate_and_round_amount(float(rule.amount)),
                type=rule.type,
                category=_canonicalize_budget_category(rule.category),
                date=rule.next_run_date,
                description=rule.description,
            )
            db.add(tx)
            rule.next_run_date = _advance_recurring_date(rule.next_run_date, rule.frequency)
            created_count += 1
            rule_runs += 1
        if rule_runs > 0:
            processed_rules += 1

    if created_count > 0:
        _commit_with_rollback(db)

    return {
        "processed_rules": processed_rules,
        "created_transactions": created_count,
        "as_of_date": target_date,
    }


def get_recurring_transactions(db: Session) -> List[RecurringTransaction]:
    return (
        db.query(RecurringTransaction)
        .order_by(RecurringTransaction.is_active.desc(), RecurringTransaction.next_run_date.asc(), RecurringTransaction.id.desc())
        .all()
    )


def get_recurring_transaction(db: Session, recurring_id: int) -> Optional[RecurringTransaction]:
    return db.query(RecurringTransaction).filter(RecurringTransaction.id == recurring_id).first()


def create_recurring_transaction(
    db: Session,
    recurring: RecurringTransactionCreate,
) -> RecurringTransaction:
    data = recurring.model_dump()
    data["category"] = _canonicalize_budget_category(data["category"])
    data["amount"] = validate_and_round_amount(float(data["amount"]))

    db_obj = RecurringTransaction(**data)
    db.add(db_obj)
    _commit_with_rollback(db)
    db.refresh(db_obj)
    return db_obj


def update_recurring_transaction(
    db: Session,
    recurring_id: int,
    recurring_update: RecurringTransactionUpdate,
) -> Optional[RecurringTransaction]:
    db_obj = get_recurring_transaction(db, recurring_id)
    if not db_obj:
        return None

    update_data = recurring_update.model_dump(exclude_unset=True)
    if "category" in update_data and update_data["category"] is not None:
        update_data["category"] = _canonicalize_budget_category(update_data["category"])
    if "amount" in update_data and update_data["amount"] is not None:
        update_data["amount"] = validate_and_round_amount(float(update_data["amount"]))

    non_nullable = {"title", "amount", "type", "category", "frequency", "next_run_date", "is_active"}
    for field, value in update_data.items():
        if field in non_nullable and value is None:
            continue
        setattr(db_obj, field, value)

    _commit_with_rollback(db)
    db.refresh(db_obj)
    return db_obj


def delete_recurring_transaction(db: Session, recurring_id: int) -> bool:
    db_obj = get_recurring_transaction(db, recurring_id)
    if not db_obj:
        return False

    db.delete(db_obj)
    _commit_with_rollback(db)
    return True
