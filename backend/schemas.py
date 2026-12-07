from pydantic import BaseModel, Field, field_validator, ConfigDict
from typing import Optional, Literal, List
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
import math
import re

MIN_TRANSACTION_AMOUNT = 0.01
MAX_TRANSACTION_AMOUNT = 1_000_000_000_000.0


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

DATE_REGEX = re.compile(r"^\d{4}-\d{2}-\d{2}$")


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
        if not DATE_REGEX.match(v):
            raise ValueError("Date must be formatted as YYYY-MM-DD")
        # Validate actual calendar date
        try:
            datetime.strptime(v, "%Y-%m-%d")
        except ValueError:
            raise ValueError("Invalid calendar date")
        return v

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
            if not DATE_REGEX.match(v):
                raise ValueError("Date must be formatted as YYYY-MM-DD")
            try:
                datetime.strptime(v, "%Y-%m-%d")
            except ValueError:
                raise ValueError("Invalid calendar date")
            return v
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
