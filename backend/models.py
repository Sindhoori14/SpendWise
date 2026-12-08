from sqlalchemy import Column, Integer, String, Float, Text, DateTime, Boolean, CheckConstraint, UniqueConstraint
from datetime import datetime, timezone

try:
    from backend.database import Base
    from backend.schemas import MAX_TRANSACTION_AMOUNT
except ImportError:
    from database import Base
    from schemas import MAX_TRANSACTION_AMOUNT


def get_current_time():
    return datetime.now(timezone.utc)


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_transactions_amount_positive"),
        CheckConstraint(
            f"amount <= {int(MAX_TRANSACTION_AMOUNT)}",
            name="ck_transactions_amount_max",
        ),
        CheckConstraint("type IN ('income', 'expense')", name="ck_transactions_type_valid"),
    )

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    title = Column(String(100), nullable=False, index=True)
    amount = Column(Float, nullable=False)
    type = Column(String(20), nullable=False, index=True)  # 'income' or 'expense'
    category = Column(String(50), nullable=False, index=True)
    date = Column(String(10), nullable=False, index=True)  # YYYY-MM-DD
    description = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=get_current_time)


class Budget(Base):
    __tablename__ = "budgets"
    __table_args__ = (
        UniqueConstraint("category", "month_year", name="uq_budgets_category_month_year"),
        CheckConstraint("monthly_limit > 0", name="ck_budgets_monthly_limit_positive"),
        CheckConstraint(
            f"monthly_limit <= {int(MAX_TRANSACTION_AMOUNT)}",
            name="ck_budgets_monthly_limit_max",
        ),
        CheckConstraint("length(month_year) = 7", name="ck_budgets_month_year_length"),
    )

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    category = Column(String(50), nullable=False, index=True)
    monthly_limit = Column(Float, nullable=False)
    month_year = Column(String(7), nullable=False, index=True)  # YYYY-MM
    created_at = Column(DateTime(timezone=True), default=get_current_time)


class RecurringTransaction(Base):
    __tablename__ = "recurring_transactions"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_recurring_amount_positive"),
        CheckConstraint(
            f"amount <= {int(MAX_TRANSACTION_AMOUNT)}",
            name="ck_recurring_amount_max",
        ),
        CheckConstraint("type IN ('income', 'expense')", name="ck_recurring_type_valid"),
        CheckConstraint(
            "frequency IN ('daily', 'weekly', 'monthly', 'yearly')",
            name="ck_recurring_frequency_valid",
        ),
    )

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    title = Column(String(100), nullable=False, index=True)
    amount = Column(Float, nullable=False)
    type = Column(String(20), nullable=False, index=True)
    category = Column(String(50), nullable=False, index=True)
    frequency = Column(String(20), nullable=False)  # daily, weekly, monthly, yearly
    next_run_date = Column(String(10), nullable=False, index=True)  # YYYY-MM-DD
    is_active = Column(Boolean, nullable=False, default=True)
    description = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=get_current_time)
