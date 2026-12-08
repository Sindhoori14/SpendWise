import math
import os
import sys

# Ensure backend directory is in python path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")))

from fastapi import FastAPI, Depends, HTTPException, Request, status, Query, UploadFile, File
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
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
    from backend.models import Transaction, Budget
    from backend.schemas import (
        TransactionCreate,
        TransactionUpdate,
        TransactionResponse,
        SummaryResponse,
        PaginatedTransactionsResponse,
        BudgetCreate,
        BudgetUpdate,
        BudgetResponse,
        MonthlyTrendItem,
        ImportResponse,
        RecurringTransactionCreate,
        RecurringTransactionUpdate,
        RecurringTransactionResponse,
        RecurringProcessResponse,
        DEFAULT_PAGE_LIMIT,
        MAX_PAGE_LIMIT,
    )
    from backend import crud, exporter
except ImportError:
    from database import engine, get_db, Base
    from models import Transaction, Budget
    from schemas import (
        TransactionCreate,
        TransactionUpdate,
        TransactionResponse,
        SummaryResponse,
        PaginatedTransactionsResponse,
        BudgetCreate,
        BudgetUpdate,
        BudgetResponse,
        MonthlyTrendItem,
        ImportResponse,
        RecurringTransactionCreate,
        RecurringTransactionUpdate,
        RecurringTransactionResponse,
        RecurringProcessResponse,
        DEFAULT_PAGE_LIMIT,
        MAX_PAGE_LIMIT,
    )
    import crud
    import exporter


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
        crud.process_due_recurring_transactions(db)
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


@app.get("/api/transactions/export", tags=["Transactions"])
def export_transactions(
    format: Literal["csv", "json"] = Query("csv", description="Export format: 'csv' or 'json'"),
    search: Optional[str] = Query(None, description="Search in title, category, description"),
    type: Optional[Literal["income", "expense"]] = Query(None, description="Filter by type"),
    category: Optional[str] = Query(None, description="Filter by category"),
    start_date: Optional[str] = Query(None, description="Filter from date (inclusive, YYYY-MM-DD)"),
    end_date: Optional[str] = Query(None, description="Filter up to date (inclusive, YYYY-MM-DD)"),
    db: Session = Depends(get_db),
):
    """Export transactions as a downloadable CSV or JSON file."""
    with handle_db_errors("exporting"):
        transactions = crud.get_transactions(
            db=db,
            search=search,
            type=type,
            category=category,
            start_date=start_date,
            end_date=end_date,
        )
    if format == "json":
        stream = exporter.serialize_transactions_json(transactions)
        return StreamingResponse(
            stream,
            media_type="application/json",
            headers={"Content-Disposition": 'attachment; filename="spendwise_transactions.json"'},
        )
    stream = exporter.serialize_transactions_csv(transactions)
    return StreamingResponse(
        iter([stream.getvalue().encode("utf-8")]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="spendwise_transactions.csv"'},
    )


@app.post("/api/transactions/import", response_model=ImportResponse, tags=["Transactions"])
async def import_transactions(
    file: UploadFile = File(..., description="CSV file containing transactions"),
    db: Session = Depends(get_db),
):
    """Import transactions from an uploaded CSV file, validating every row with Pydantic."""
    raw_bytes = await file.read()
    try:
        csv_text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(
            status_code=422,
            detail="Uploaded file must be UTF-8 encoded CSV.",
        )
    with handle_db_errors("importing"):
        return crud.import_transactions_csv(db=db, csv_text=csv_text)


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


@app.get("/api/trends", response_model=List[MonthlyTrendItem], tags=["Dashboard"])
def get_trends(
    months: int = Query(6, ge=1, le=60, description="Number of recent months to return"),
    db: Session = Depends(get_db),
):
    """Get monthly income, expenses, and net savings trends."""
    with handle_db_errors("fetching trends"):
        return crud.get_monthly_trends(db=db, months=months)


@app.get("/api/categories", response_model=List[str], tags=["Categories"])
def get_categories(db: Session = Depends(get_db)):
    """Get list of standard and custom categories."""
    with handle_db_errors("listing categories"):
        return crud.get_categories(db=db)


@app.get("/api/budgets", response_model=List[BudgetResponse], tags=["Budgets"])
def list_budgets(
    month_year: Optional[str] = Query(None, description="Filter by month (YYYY-MM)"),
    db: Session = Depends(get_db),
):
    """List monthly category budgets with live spending utilization."""
    with handle_db_errors("listing budgets"):
        return crud.get_budgets(db=db, month_year=month_year)


@app.post("/api/budgets", response_model=BudgetResponse, status_code=status.HTTP_201_CREATED, tags=["Budgets"])
def create_budget(
    budget_in: BudgetCreate,
    db: Session = Depends(get_db),
):
    """Create a monthly category budget limit."""
    with handle_db_errors("creating budget"):
        return crud.create_budget(db=db, budget=budget_in)


@app.post("/api/budgets/copy-previous", response_model=List[BudgetResponse], tags=["Budgets"])
def copy_previous_budgets(
    month_year: str = Query(..., description="Target month (YYYY-MM) to copy previous month's budgets into"),
    db: Session = Depends(get_db),
):
    """Copy budgets from the previous calendar month into the target month, skipping duplicates."""
    with handle_db_errors("copying budgets"):
        return crud.copy_previous_month_budgets(db=db, month_year=month_year)


@app.put("/api/budgets/{budget_id}", response_model=BudgetResponse, tags=["Budgets"])
def update_budget(
    budget_id: int,
    budget_in: BudgetUpdate,
    db: Session = Depends(get_db),
):
    """Update an existing monthly category budget."""
    with handle_db_errors("updating budget"):
        updated = crud.update_budget(db=db, budget_id=budget_id, budget_update=budget_in)
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Budget with ID {budget_id} not found",
        )
    return updated


@app.delete("/api/budgets/{budget_id}", status_code=status.HTTP_200_OK, tags=["Budgets"])
def delete_budget(
    budget_id: int,
    db: Session = Depends(get_db),
):
    """Delete a monthly category budget by ID."""
    with handle_db_errors("deleting budget"):
        success = crud.delete_budget(db=db, budget_id=budget_id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Budget with ID {budget_id} not found",
        )
    return {"message": "Budget deleted successfully", "id": budget_id}


@app.get("/api/recurring", response_model=List[RecurringTransactionResponse], tags=["Recurring"])
def list_recurring_transactions(db: Session = Depends(get_db)):
    """List all recurring transaction rules."""
    with handle_db_errors("listing recurring transactions"):
        return crud.get_recurring_transactions(db=db)


@app.post(
    "/api/recurring",
    response_model=RecurringTransactionResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Recurring"],
)
def create_recurring_transaction(
    recurring_in: RecurringTransactionCreate,
    db: Session = Depends(get_db),
):
    """Create a new recurring transaction or subscription rule."""
    with handle_db_errors("creating recurring transaction"):
        return crud.create_recurring_transaction(db=db, recurring=recurring_in)


@app.post("/api/recurring/process", response_model=RecurringProcessResponse, tags=["Recurring"])
def process_recurring_transactions(
    as_of_date: Optional[str] = Query(None, description="Process rules due on or before YYYY-MM-DD"),
    db: Session = Depends(get_db),
):
    """Manually trigger processing of due recurring transactions."""
    with handle_db_errors("processing recurring transactions"):
        return crud.process_due_recurring_transactions(db=db, as_of_date=as_of_date)


@app.put("/api/recurring/{recurring_id}", response_model=RecurringTransactionResponse, tags=["Recurring"])
def update_recurring_transaction(
    recurring_id: int,
    recurring_in: RecurringTransactionUpdate,
    db: Session = Depends(get_db),
):
    """Update an existing recurring transaction rule."""
    with handle_db_errors("updating recurring transaction"):
        updated = crud.update_recurring_transaction(
            db=db,
            recurring_id=recurring_id,
            recurring_update=recurring_in,
        )
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Recurring transaction with ID {recurring_id} not found",
        )
    return updated


@app.delete("/api/recurring/{recurring_id}", status_code=status.HTTP_200_OK, tags=["Recurring"])
def delete_recurring_transaction(
    recurring_id: int,
    db: Session = Depends(get_db),
):
    """Delete a recurring transaction rule by ID."""
    with handle_db_errors("deleting recurring transaction"):
        success = crud.delete_recurring_transaction(db=db, recurring_id=recurring_id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Recurring transaction with ID {recurring_id} not found",
        )
    return {"message": "Recurring transaction deleted successfully", "id": recurring_id}
