from pydantic import BaseModel, Field, field_validator, ConfigDict
from typing import Optional, Literal, List, Tuple
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
import math
import re

MIN_TRANSACTION_AMOUNT = 0.01
MAX_TRANSACTION_AMOUNT = 1_000_000_000_000.0
DEFAULT_PAGE_LIMIT = 50
MAX_PAGE_LIMIT = 500
DATE_REGEX = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MONTH_YEAR_REGEX = re.compile(r"^\d{4}-\d{2}$")


def validate_and_round_amount(value: float) -> float:
    """Validate finite, bounded monetary amount and round to 2 decimal places."""
    if isinstance(value, bool):
        raise ValueError("Amount must be a valid number")
    if not math.isfinite(value):
        raise ValueError("Amount must be a finite number")
    if value < MIN_TRANSACTION_AMOUNT:
        raise ValueError(f"Amount must be at least {MIN_TRANSACTION_AMOUNT:.2f}")
    if value > MAX_TRANSACTION_AMOUNT:
        raise ValueError(f"Amount must not exceed {MAX_TRANSACTION_AMOUNT:,.2f}")
    rounded = float(Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    if not math.isfinite(rounded) or rounded < MIN_TRANSACTION_AMOUNT:
        raise ValueError(f"Amount must be at least {MIN_TRANSACTION_AMOUNT:.2f}")
    if rounded > MAX_TRANSACTION_AMOUNT:
        raise ValueError(f"Amount must not exceed {MAX_TRANSACTION_AMOUNT:,.2f}")
    return rounded


def validate_iso_date(value: str, field_name: str = "Date") -> str:
    """Validate strict YYYY-MM-DD format and actual calendar date."""
    if not isinstance(value, str) or not DATE_REGEX.match(value):
        raise ValueError(f"{field_name} must be formatted as YYYY-MM-DD")
    try:
        datetime.strptime(value, "%Y-%m-%d")
    except ValueError:
        if field_name == "Date":
            raise ValueError("Invalid calendar date")
        raise ValueError(f"Invalid calendar date for {field_name}")
    return value


def validate_date_range(
    start_date: Optional[str],
    end_date: Optional[str],
) -> Tuple[Optional[str], Optional[str]]:
    """Validate optional start/end ISO dates and ensure start_date <= end_date."""
    clean_start = validate_iso_date(start_date, "start_date") if start_date is not None else None
    clean_end = validate_iso_date(end_date, "end_date") if end_date is not None else None
    if clean_start is not None and clean_end is not None and clean_start > clean_end:
        raise ValueError("start_date cannot be later than end_date")
    return clean_start, clean_end


def validate_month_year(value: str, field_name: str = "month_year") -> str:
    """Validate strict YYYY-MM format and actual calendar month."""
    if not isinstance(value, str) or not MONTH_YEAR_REGEX.match(value):
        raise ValueError(f"{field_name} must be formatted as YYYY-MM")
    try:
        datetime.strptime(value, "%Y-%m")
    except ValueError:
        raise ValueError(f"Invalid calendar month for {field_name}")
    return value


class TransactionBase(BaseModel):
    title: str = Field(..., min_length=1, max_length=100, description="Short title of the transaction")
    amount: float = Field(
        ...,
        ge=MIN_TRANSACTION_AMOUNT,
        le=MAX_TRANSACTION_AMOUNT,
        allow_inf_nan=False,
        description="Amount must be between 0.01 and 1,000,000,000,000.00",
    )
    type: Literal["income", "expense"] = Field(..., description="Must be 'income' or 'expense'")
    category: str = Field(..., min_length=1, max_length=50, description="Category name")
    date: str = Field(..., description="Date in YYYY-MM-DD format")
    description: Optional[str] = Field(None, max_length=500, description="Optional extra notes")

    @field_validator("amount", mode="before")
    @classmethod
    def reject_bool_amount(cls, v):
        if isinstance(v, bool):
            raise ValueError("Amount must be a valid number")
        return v

    @field_validator("amount")
    @classmethod
    def validate_amount(cls, v: float) -> float:
        return validate_and_round_amount(v)

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: str) -> str:
        clean = v.strip()
        if not clean:
            raise ValueError("Title cannot be empty or only whitespace")
        return clean

    @field_validator("category")
    @classmethod
    def validate_category(cls, v: str) -> str:
        clean = v.strip()
        if not clean:
            raise ValueError("Category cannot be empty or only whitespace")
        return clean

    @field_validator("date")
    @classmethod
    def validate_date(cls, v: str) -> str:
        return validate_iso_date(v)

    @field_validator("description")
    @classmethod
    def validate_description(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        clean = v.strip()
        return clean if clean else None


class TransactionCreate(TransactionBase):
    pass


class TransactionUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=100)
    amount: Optional[float] = Field(
        None,
        ge=MIN_TRANSACTION_AMOUNT,
        le=MAX_TRANSACTION_AMOUNT,
        allow_inf_nan=False,
    )
    type: Optional[Literal["income", "expense"]] = None
    category: Optional[str] = Field(None, min_length=1, max_length=50)
    date: Optional[str] = None
    description: Optional[str] = Field(None, max_length=500)

    @field_validator("amount", mode="before")
    @classmethod
    def reject_bool_amount(cls, v):
        if isinstance(v, bool):
            raise ValueError("Amount must be a valid number")
        return v

    @field_validator("amount")
    @classmethod
    def validate_amount(cls, v: Optional[float]) -> Optional[float]:
        if v is not None:
            return validate_and_round_amount(v)
        return v

    @field_validator("title", "amount", "type", "category", "date", mode="before")
    @classmethod
    def prevent_null_on_required_fields(cls, v, info):
        if v is None:
            raise ValueError(f"'{info.field_name}' cannot be null. To leave unchanged, omit this field.")
        return v

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            clean = v.strip()
            if not clean:
                raise ValueError("Title cannot be empty")
            return clean
        return v

    @field_validator("category")
    @classmethod
    def validate_category(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            clean = v.strip()
            if not clean:
                raise ValueError("Category cannot be empty")
            return clean
        return v

    @field_validator("date")
    @classmethod
    def validate_date(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            return validate_iso_date(v)
        return v

    @field_validator("description")
    @classmethod
    def validate_description(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        clean = v.strip()
        return clean if clean else None


class TransactionResponse(TransactionBase):
    id: int
    created_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class CategoryBreakdownItem(BaseModel):
    category: str
    amount: float
    percentage: float
    count: int
    type: str


class SummaryResponse(BaseModel):
    total_income: float
    total_expenses: float
    balance: float
    transaction_count: int
    income_count: int
    expense_count: int
    category_breakdown: List[CategoryBreakdownItem]


class PaginatedTransactionsResponse(BaseModel):
    items: List[TransactionResponse]
    total: int
    limit: int
    offset: int
    has_more: bool


class BudgetBase(BaseModel):
    category: str = Field(..., min_length=1, max_length=50, description="Category name")
    monthly_limit: float = Field(
        ...,
        ge=MIN_TRANSACTION_AMOUNT,
        le=MAX_TRANSACTION_AMOUNT,
        allow_inf_nan=False,
        description="Monthly limit must be between 0.01 and 1,000,000,000,000.00",
    )
    month_year: str = Field(..., description="Target month in YYYY-MM format")

    @field_validator("monthly_limit", mode="before")
    @classmethod
    def reject_bool_monthly_limit(cls, v):
        if isinstance(v, bool):
            raise ValueError("Amount must be a valid number")
        return v

    @field_validator("monthly_limit")
    @classmethod
    def validate_monthly_limit(cls, v: float) -> float:
        return validate_and_round_amount(v)

    @field_validator("category")
    @classmethod
    def validate_category(cls, v: str) -> str:
        clean = v.strip()
        if not clean:
            raise ValueError("Category cannot be empty or only whitespace")
        return clean

    @field_validator("month_year")
    @classmethod
    def validate_month_year_field(cls, v: str) -> str:
        return validate_month_year(v)


class BudgetCreate(BudgetBase):
    pass


class BudgetUpdate(BaseModel):
    category: Optional[str] = Field(None, min_length=1, max_length=50)
    monthly_limit: Optional[float] = Field(
        None,
        ge=MIN_TRANSACTION_AMOUNT,
        le=MAX_TRANSACTION_AMOUNT,
        allow_inf_nan=False,
    )
    month_year: Optional[str] = None

    @field_validator("monthly_limit", mode="before")
    @classmethod
    def reject_bool_monthly_limit(cls, v):
        if isinstance(v, bool):
            raise ValueError("Amount must be a valid number")
        return v

    @field_validator("category", "monthly_limit", "month_year", mode="before")
    @classmethod
    def prevent_null_on_required_fields(cls, v, info):
        if v is None:
            raise ValueError(f"'{info.field_name}' cannot be null. To leave unchanged, omit this field.")
        return v

    @field_validator("monthly_limit")
    @classmethod
    def validate_monthly_limit(cls, v: Optional[float]) -> Optional[float]:
        if v is not None:
            return validate_and_round_amount(v)
        return v

    @field_validator("category")
    @classmethod
    def validate_category(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            clean = v.strip()
            if not clean:
                raise ValueError("Category cannot be empty")
            return clean
        return v

    @field_validator("month_year")
    @classmethod
    def validate_month_year_field(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            return validate_month_year(v)
        return v


class BudgetResponse(BudgetBase):
    id: int
    created_at: Optional[datetime] = None
    spent: float = 0.0
    remaining: float = 0.0
    utilization_percentage: float = 0.0

    model_config = ConfigDict(from_attributes=True)


class MonthlyTrendItem(BaseModel):
    month: str
    total_income: float
    total_expenses: float
    net_savings: float


class ImportErrorItem(BaseModel):
    row: int
    error: str


class ImportResponse(BaseModel):
    imported_count: int
    skipped_count: int
    errors: List[ImportErrorItem]


RecurringFrequency = Literal["daily", "weekly", "monthly", "yearly"]


class RecurringTransactionBase(BaseModel):
    title: str = Field(..., min_length=1, max_length=100)
    amount: float = Field(
        ...,
        ge=MIN_TRANSACTION_AMOUNT,
        le=MAX_TRANSACTION_AMOUNT,
        allow_inf_nan=False,
    )
    type: Literal["income", "expense"]
    category: str = Field(..., min_length=1, max_length=50)
    frequency: RecurringFrequency
    next_run_date: str = Field(..., description="Next scheduled run date (YYYY-MM-DD)")
    is_active: bool = True
    description: Optional[str] = Field(None, max_length=500)

    @field_validator("amount", mode="before")
    @classmethod
    def reject_bool_amount(cls, v):
        if isinstance(v, bool):
            raise ValueError("Amount must be a valid number")
        return v

    @field_validator("amount")
    @classmethod
    def validate_amount(cls, v: float) -> float:
        return validate_and_round_amount(v)

    @field_validator("title", "category")
    @classmethod
    def validate_non_empty_str(cls, v: str, info) -> str:
        clean = v.strip()
        if not clean:
            raise ValueError(f"{info.field_name.capitalize()} cannot be empty or only whitespace")
        return clean

    @field_validator("next_run_date")
    @classmethod
    def validate_next_run_date(cls, v: str) -> str:
        return validate_iso_date(v, "next_run_date")

    @field_validator("description")
    @classmethod
    def validate_description(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        clean = v.strip()
        return clean if clean else None


class RecurringTransactionCreate(RecurringTransactionBase):
    pass


class RecurringTransactionUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=100)
    amount: Optional[float] = Field(
        None,
        ge=MIN_TRANSACTION_AMOUNT,
        le=MAX_TRANSACTION_AMOUNT,
        allow_inf_nan=False,
    )
    type: Optional[Literal["income", "expense"]] = None
    category: Optional[str] = Field(None, min_length=1, max_length=50)
    frequency: Optional[RecurringFrequency] = None
    next_run_date: Optional[str] = None
    is_active: Optional[bool] = None
    description: Optional[str] = Field(None, max_length=500)

    @field_validator("amount", mode="before")
    @classmethod
    def reject_bool_amount(cls, v):
        if isinstance(v, bool):
            raise ValueError("Amount must be a valid number")
        return v

    @field_validator("title", "amount", "type", "category", "frequency", "next_run_date", "is_active", mode="before")
    @classmethod
    def prevent_null_on_required_fields(cls, v, info):
        if v is None:
            raise ValueError(f"'{info.field_name}' cannot be null. To leave unchanged, omit this field.")
        return v

    @field_validator("amount")
    @classmethod
    def validate_amount(cls, v: Optional[float]) -> Optional[float]:
        if v is not None:
            return validate_and_round_amount(v)
        return v

    @field_validator("title", "category")
    @classmethod
    def validate_non_empty_str(cls, v: Optional[str], info) -> Optional[str]:
        if v is not None:
            clean = v.strip()
            if not clean:
                raise ValueError(f"{info.field_name.capitalize()} cannot be empty")
            return clean
        return v

    @field_validator("next_run_date")
    @classmethod
    def validate_next_run_date(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            return validate_iso_date(v, "next_run_date")
        return v

    @field_validator("description")
    @classmethod
    def validate_description(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        clean = v.strip()
        return clean if clean else None


class RecurringTransactionResponse(RecurringTransactionBase):
    id: int
    created_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class RecurringProcessResponse(BaseModel):
    processed_rules: int
    created_transactions: int
    as_of_date: str


class RecurringSummaryResponse(BaseModel):
    active_count: int
    paused_count: int
    monthly_income: float
    monthly_expenses: float
    net_monthly: float
