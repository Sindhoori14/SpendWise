import math
import os
import sys

# Ensure backend directory is in python path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")))

from fastapi import FastAPI, Depends, HTTPException, Request, status, Query
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from typing import List, Literal, Optional
from contextlib import asynccontextmanager, contextmanager


@contextmanager
def handle_db_errors(action_label: str):
    """Map validation and database errors to consistent HTTP responses."""
    try:
        yield
    except ValueError as e:
        raise HTTPException(
            status_code=422,
            detail=str(e),
        )
    except IntegrityError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Transaction violates database constraints.",
        )
    except SQLAlchemyError:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Database error while {action_label} transaction.",
        )


try:
    from backend.database import engine, get_db, Base
    from backend.models import Transaction
    from backend.schemas import (
        TransactionCreate,
        TransactionUpdate,
        TransactionResponse,
        SummaryResponse,
        PaginatedTransactionsResponse,
        DEFAULT_PAGE_LIMIT,
        MAX_PAGE_LIMIT,
    )
    from backend import crud
except ImportError:
    from database import engine, get_db, Base
    from models import Transaction
    from schemas import (
        TransactionCreate,
        TransactionUpdate,
        TransactionResponse,
        SummaryResponse,
        PaginatedTransactionsResponse,
        DEFAULT_PAGE_LIMIT,
        MAX_PAGE_LIMIT,
    )
    import crud


# Automatically create tables on startup
@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    # Check if database has any transactions, if empty, seed some initial realistic data
    db = next(get_db())
    try:
        count = db.query(Transaction).count()
        if count == 0:
            seed_data = [
                Transaction(
                    title="Monthly Salary",
                    amount=85000.0,
                    type="income",
                    category="Salary",
                    date="2026-10-01",
                    description="Primary monthly payroll credit"
                ),
                Transaction(
                    title="Apartment Rent",
                    amount=22000.0,
                    type="expense",
                    category="Housing & Rent",
                    date="2026-10-02",
                    description="October rent payment"
                ),
                Transaction(
                    title="Supermarket Groceries",
                    amount=4650.0,
                    type="expense",
                    category="Groceries",
                    date="2026-10-04",
                    description="Weekly essentials, fruits and dairy"
                ),
                Transaction(
                    title="Freelance Web Project",
                    amount=25000.0,
                    type="income",
                    category="Freelance",
                    date="2026-10-06",
                    description="Landing page redesign milestone"
                ),
                Transaction(
                    title="Electricity & Internet Bills",
                    amount=3420.0,
                    type="expense",
                    category="Utilities",
                    date="2026-10-07",
                    description="Broadband fiber + power bill"
                ),
                Transaction(
                    title="Dinner with Friends",
                    amount=2800.0,
                    type="expense",
                    category="Food & Dining",
                    date="2026-10-09",
                    description="Weekend restaurant outing"
                ),
                Transaction(
                    title="Fuel & Metro Card",
                    amount=1850.0,
                    type="expense",
                    category="Transportation",
                    date="2026-10-11",
                    description="Vehicle petrol and public transit recharge"
                ),
            ]
            for item in seed_data:
                db.add(item)
            db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
    yield


app = FastAPI(
    title="SpendWise API",
    description="Full-stack Expense Tracker Backend API",
    version="1.0.0",
    lifespan=lifespan
)


def _sanitize_validation_errors(obj):
    """Convert non-finite floats or exceptions in validation payloads to JSON-safe values."""
    if isinstance(obj, float) and not math.isfinite(obj):
        return str(obj)
    if isinstance(obj, BaseException):
        return str(obj)
    if isinstance(obj, dict):
        return {k: _sanitize_validation_errors(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_sanitize_validation_errors(item) for item in obj]
    return obj


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Ensure validation errors containing NaN/Infinity return 422 instead of 500."""
    return JSONResponse(
        status_code=422,
        content={"detail": jsonable_encoder(_sanitize_validation_errors(exc.errors()))},
    )

# Configure CORS for local frontend-backend communication
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health", tags=["System"])
def health_check():
    return {"status": "ok", "app": "SpendWise", "currency": "INR (₹)"}


@app.get("/api/transactions", response_model=List[TransactionResponse], tags=["Transactions"])
def list_transactions(
    search: Optional[str] = Query(None, description="Search in title, category, description"),
    type: Optional[Literal["income", "expense"]] = Query(None, description="Filter by type: 'income' or 'expense'"),
    category: Optional[str] = Query(None, description="Filter by category name"),
    start_date: Optional[str] = Query(None, description="Filter from date (inclusive, YYYY-MM-DD)"),
    end_date: Optional[str] = Query(None, description="Filter up to date (inclusive, YYYY-MM-DD)"),
    limit: Optional[int] = Query(None, ge=1, le=MAX_PAGE_LIMIT, description="Limit number of results"),
    offset: int = Query(0, ge=0, description="Pagination offset"),
    db: Session = Depends(get_db)
):
    """Retrieve transactions with search and filter support."""
    with handle_db_errors("listing"):
        return crud.get_transactions(
            db=db,
            search=search,
            type=type,
            category=category,
            start_date=start_date,
            end_date=end_date,
            limit=limit,
            offset=offset
        )


@app.get("/api/transactions/paginated", response_model=PaginatedTransactionsResponse, tags=["Transactions"])
def list_transactions_paginated(
    search: Optional[str] = Query(None, description="Search in title, category, description"),
    type: Optional[Literal["income", "expense"]] = Query(None, description="Filter by type: 'income' or 'expense'"),
    category: Optional[str] = Query(None, description="Filter by category name"),
    start_date: Optional[str] = Query(None, description="Filter from date (inclusive, YYYY-MM-DD)"),
    end_date: Optional[str] = Query(None, description="Filter up to date (inclusive, YYYY-MM-DD)"),
    limit: int = Query(DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT, description="Maximum records per page"),
    offset: int = Query(0, ge=0, description="Pagination offset"),
    db: Session = Depends(get_db),
):
    """Retrieve a paginated slice of transactions with total matching count and pagination metadata."""
    with handle_db_errors("listing"):
        return crud.get_transactions_paginated(
            db=db,
            search=search,
            type=type,
            category=category,
            start_date=start_date,
            end_date=end_date,
            limit=limit,
            offset=offset,
        )


@app.post("/api/transactions", response_model=TransactionResponse, status_code=status.HTTP_201_CREATED, tags=["Transactions"])
def create_transaction(
    transaction_in: TransactionCreate,
    db: Session = Depends(get_db)
):
    """Create a new income or expense transaction."""
    with handle_db_errors("creating"):
        return crud.create_transaction(db=db, transaction=transaction_in)


@app.get("/api/transactions/{transaction_id}", response_model=TransactionResponse, tags=["Transactions"])
def get_transaction(
    transaction_id: int,
    db: Session = Depends(get_db)
):
    """Retrieve a single transaction by ID."""
    tx = crud.get_transaction(db=db, transaction_id=transaction_id)
    if not tx:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Transaction with ID {transaction_id} not found"
        )
    return tx


@app.put("/api/transactions/{transaction_id}", response_model=TransactionResponse, tags=["Transactions"])
def update_transaction(
    transaction_id: int,
    transaction_in: TransactionUpdate,
    db: Session = Depends(get_db)
):
    """Update an existing transaction."""
    with handle_db_errors("updating"):
        updated = crud.update_transaction(
            db=db,
            transaction_id=transaction_id,
            transaction_update=transaction_in
        )
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Transaction with ID {transaction_id} not found"
        )
    return updated


@app.delete("/api/transactions/{transaction_id}", status_code=status.HTTP_200_OK, tags=["Transactions"])
def delete_transaction(
    transaction_id: int,
    db: Session = Depends(get_db)
):
    """Delete a transaction by ID."""
    with handle_db_errors("deleting"):
        success = crud.delete_transaction(db=db, transaction_id=transaction_id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Transaction with ID {transaction_id} not found"
        )
    return {"message": "Transaction deleted successfully", "id": transaction_id}


@app.get("/api/summary", response_model=SummaryResponse, tags=["Dashboard"])
def get_summary(
    start_date: Optional[str] = Query(None, description="Filter from date (inclusive, YYYY-MM-DD)"),
    end_date: Optional[str] = Query(None, description="Filter up to date (inclusive, YYYY-MM-DD)"),
    db: Session = Depends(get_db)
):
    """Get dashboard summary metrics: total income, total expenses, balance, and category spending breakdown."""
    with handle_db_errors("summarizing"):
        return crud.get_summary(db=db, start_date=start_date, end_date=end_date)


@app.get("/api/categories", response_model=List[str], tags=["Categories"])
def get_categories(db: Session = Depends(get_db)):
    """Get list of standard and custom categories."""
    with handle_db_errors("listing categories"):
        return crud.get_categories(db=db)
