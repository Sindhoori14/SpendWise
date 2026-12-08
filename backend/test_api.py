from contextlib import contextmanager
import json
import os
import sys
import tempfile

# Ensure backend and root paths are available
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")))

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

try:
    from backend import crud, main as main_module
    from backend.database import Base, get_db as orig_get_db
    from backend.models import Transaction, Budget, RecurringTransaction
    from backend.schemas import (
        MAX_TRANSACTION_AMOUNT,
        TransactionCreate,
        TransactionUpdate,
        BudgetCreate,
        BudgetUpdate,
        BudgetResponse,
        RecurringTransactionCreate,
        RecurringTransactionUpdate,
        RecurringTransactionResponse,
    )
except ImportError:
    import crud
    import main as main_module
    from database import Base, get_db as orig_get_db
    from models import Transaction, Budget, RecurringTransaction
    from schemas import (
        MAX_TRANSACTION_AMOUNT,
        TransactionCreate,
        TransactionUpdate,
        BudgetCreate,
        BudgetUpdate,
        BudgetResponse,
        RecurringTransactionCreate,
        RecurringTransactionUpdate,
        RecurringTransactionResponse,
    )


def _assert_valid_422_json(res, label):
    assert res.status_code == 422, f"Expected 422 for {label}, got {res.status_code}: {res.text}"
    payload = res.json()
    assert "detail" in payload
    # Ensure strict JSON compliance (no NaN/Inf or unserializable Python objects)
    json.dumps(payload, allow_nan=False)


@contextmanager
def isolated_test_client():
    """Run FastAPI TestClient against a temporary SQLite DB without touching spendwise.db."""
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = os.path.join(tmpdir, "test_spendwise.db")
        test_engine = create_engine(
            f"sqlite:///{db_path}",
            connect_args={"check_same_thread": False},
        )
        TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)

        def override_get_db():
            db = TestingSessionLocal()
            try:
                yield db
            except Exception:
                db.rollback()
                raise
            finally:
                db.close()

        saved_engine = main_module.engine
        saved_get_db = main_module.get_db
        main_module.engine = test_engine
        main_module.get_db = override_get_db
        main_module.app.dependency_overrides[orig_get_db] = override_get_db

        try:
            Base.metadata.create_all(bind=test_engine)
            with TestClient(main_module.app) as client:
                yield client, TestingSessionLocal
        finally:
            main_module.app.dependency_overrides.clear()
            main_module.engine = saved_engine
            main_module.get_db = saved_get_db
            test_engine.dispose()


def test_api():
    with isolated_test_client() as (client, _):
        # 1. Health check
        res = client.get("/api/health")
        assert res.status_code == 200, f"Health check failed: {res.text}"
        print("[PASS] Health check:", res.json())

        # 2. Get summary
        res = client.get("/api/summary")
        assert res.status_code == 200, f"Summary failed: {res.text}"
        summary = res.json()
        print("[PASS] Summary loaded:", summary)
        assert summary["total_income"] > 0
        assert summary["total_expenses"] > 0
        assert "category_breakdown" in summary

        # 3. List transactions
        res = client.get("/api/transactions")
        assert res.status_code == 200
        txs = res.json()
        print(f"[PASS] Found {len(txs)} transactions")

        # 4. Search and filter
        res = client.get("/api/transactions?type=expense")
        assert res.status_code == 200
        assert all(t["type"] == "expense" for t in res.json())
        print(f"[PASS] Filter by expense: {len(res.json())} items")

        res = client.get("/api/transactions?search=groceries")
        assert res.status_code == 200
        assert len(res.json()) >= 1
        print("[PASS] Search")

        # 5. Create transaction
        new_tx = {
            "title": "Special Books & Notebooks",
            "amount": 450.00,
            "type": "expense",
            "category": "Education",
            "date": "2026-10-13",
            "description": "Stationery supplies"
        }
        res = client.post("/api/transactions", json=new_tx)
        assert res.status_code == 201, f"Create failed: {res.text}"
        created = res.json()
        created_id = created["id"]
        print("[PASS] Created transaction ID:", created_id)

        # 6. Update transaction
        update_tx = {
            "title": "Books and Tech Supplies",
            "amount": 550.00
        }
        res = client.put(f"/api/transactions/{created_id}", json=update_tx)
        assert res.status_code == 200, f"Update failed: {res.text}"
        updated = res.json()
        assert updated["title"] == "Books and Tech Supplies"
        assert updated["amount"] == 550.00
        print("[PASS] Updated transaction:", updated["title"])

        # 7. Delete transaction
        res = client.delete(f"/api/transactions/{created_id}")
        assert res.status_code == 200, f"Delete failed: {res.text}"
        print("[PASS] Deleted transaction ID:", created_id)

        # 8. Verify deleted
        res = client.get(f"/api/transactions/{created_id}")
        assert res.status_code == 404
        print("[PASS] Verified 404 for deleted transaction")

        # 9. Test validation failure on creation (negative amount)
        res = client.post("/api/transactions", json={
            "title": "Invalid Amount Item",
            "amount": -100,
            "type": "expense",
            "category": "Food & Dining",
            "date": "2026-10-10"
        })
        _assert_valid_422_json(res, "negative amount on create")
        print("[PASS] Validation failed as expected for negative amount on create")

        # 10. Test validation failure on update with explicitly null required fields
        res = client.post("/api/transactions", json={
            "title": "Temporary Item for Update Test",
            "amount": 100.0,
            "type": "expense",
            "category": "Other",
            "date": "2026-10-13"
        })
        assert res.status_code == 201
        temp_id = res.json()["id"]

        for invalid_patch in [
            {"title": None},
            {"amount": None},
            {"type": None},
            {"category": None},
            {"date": None},
            {"amount": -50.0},
            {"type": "invalid_type"},
            {"date": "not-a-date"},
        ]:
            res = client.put(f"/api/transactions/{temp_id}", json=invalid_patch)
            _assert_valid_422_json(res, f"invalid patch {invalid_patch}")
        print("[PASS] Validation failed as expected for null/invalid values in update")

        client.delete(f"/api/transactions/{temp_id}")


def test_amount_rounding_and_sub_paisa_rejection():
    with isolated_test_client() as (client, _):
        initial_count = len(client.get("/api/transactions").json())

        # Sub-paisa and non-positive amounts must be rejected before DB persistence
        for bad_amount in [0.001, 0.004, 0.005, 0.009, 0, 0.0, -0.01, True]:
            res = client.post("/api/transactions", json={
                "title": "Sub-paisa Probe",
                "amount": bad_amount,
                "type": "expense",
                "category": "Other",
                "date": "2026-10-15",
            })
            _assert_valid_422_json(res, f"POST amount={bad_amount!r}")

        # GET /api/transactions must remain healthy and unpolluted
        list_res = client.get("/api/transactions")
        assert list_res.status_code == 200
        assert len(list_res.json()) == initial_count

        # Authoritative ROUND_HALF_UP decimal edge cases on POST
        rounding_cases = [
            (1.005, 1.01),
            (2.675, 2.68),
            (1.004, 1.0),
            (9.999, 10.0),
            (12.345, 12.35),
            (0.01, 0.01),
        ]
        created_ids = []
        for raw_amount, expected_amount in rounding_cases:
            create_res = client.post("/api/transactions", json={
                "title": f"Rounding {raw_amount}",
                "amount": raw_amount,
                "type": "expense",
                "category": "Other",
                "date": "2026-10-15",
            })
            assert create_res.status_code == 201, create_res.text
            created = create_res.json()
            assert created["amount"] == expected_amount, (
                f"Expected {raw_amount} -> {expected_amount}, got {created['amount']}"
            )
            created_ids.append(created["id"])

        tx_id = created_ids[0]
        # Invalid amounts on PUT must also fail with 422 without altering stored value
        for bad_amount in [0.001, 0.004, 0.009, 0, True]:
            put_res = client.put(f"/api/transactions/{tx_id}", json={"amount": bad_amount})
            _assert_valid_422_json(put_res, f"PUT amount={bad_amount!r}")

        get_res = client.get(f"/api/transactions/{tx_id}")
        assert get_res.status_code == 200
        assert get_res.json()["amount"] == 1.01

        # Authoritative ROUND_HALF_UP rounding on PUT
        for raw_amount, expected_amount in [(1.005, 1.01), (2.675, 2.68), (45.678, 45.68)]:
            put_ok = client.put(f"/api/transactions/{tx_id}", json={"amount": raw_amount})
            assert put_ok.status_code == 200, put_ok.text
            assert put_ok.json()["amount"] == expected_amount
        print("[PASS] Authoritative Decimal ROUND_HALF_UP and sub-paisa rejection tests passed")


def test_non_finite_and_excessively_large_amounts():
    with isolated_test_client() as (client, _):
        # Raw JSON non-finite literals on POST
        for literal in ["NaN", "Infinity", "-Infinity"]:
            raw_body = (
                f'{{"title":"NonFinite","amount":{literal},'
                f'"type":"expense","category":"Other","date":"2026-10-15"}}'
            ).encode("utf-8")
            res = client.post(
                "/api/transactions",
                content=raw_body,
                headers={"Content-Type": "application/json"},
            )
            _assert_valid_422_json(res, f"POST raw literal {literal}")

        # Stringified non-finite values and boolean on POST
        for bad_val in ["NaN", "Infinity", "-Infinity", True]:
            res = client.post("/api/transactions", json={
                "title": "Invalid Scalar",
                "amount": bad_val,
                "type": "expense",
                "category": "Other",
                "date": "2026-10-15",
            })
            _assert_valid_422_json(res, f"POST amount={bad_val!r}")

        # Excessively large amounts on POST
        for huge_amount in [1e308, 1e13, MAX_TRANSACTION_AMOUNT + 0.01]:
            res = client.post("/api/transactions", json={
                "title": "Excessive Amount",
                "amount": huge_amount,
                "type": "expense",
                "category": "Other",
                "date": "2026-10-15",
            })
            _assert_valid_422_json(res, f"POST huge_amount={huge_amount}")

        # Valid boundary values: min (0.01) and max (1_000_000_000_000.0)
        res_min = client.post("/api/transactions", json={
            "title": "Min Boundary",
            "amount": 0.01,
            "type": "expense",
            "category": "Other",
            "date": "2026-10-15",
        })
        assert res_min.status_code == 201, res_min.text
        min_id = res_min.json()["id"]

        res_max = client.post("/api/transactions", json={
            "title": "Max Boundary",
            "amount": MAX_TRANSACTION_AMOUNT,
            "type": "income",
            "category": "Investment",
            "date": "2026-10-15",
        })
        assert res_max.status_code == 201, res_max.text

        # Excessively large, boolean, and non-finite on PUT
        for bad_payload in [
            {"amount": 1e308},
            {"amount": 1e13},
            {"amount": MAX_TRANSACTION_AMOUNT + 0.01},
            {"amount": True},
            {"amount": "NaN"},
            {"amount": "Infinity"},
            {"amount": "-Infinity"},
        ]:
            put_res = client.put(f"/api/transactions/{min_id}", json=bad_payload)
            _assert_valid_422_json(put_res, f"PUT {bad_payload!r}")

        for literal in ["NaN", "Infinity", "-Infinity"]:
            put_raw = client.put(
                f"/api/transactions/{min_id}",
                content=f'{{"amount": {literal}}}'.encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
            _assert_valid_422_json(put_raw, f"PUT raw literal {literal}")

        # Summary must still serialize cleanly
        sum_res = client.get("/api/summary")
        assert sum_res.status_code == 200
        print("[PASS] Non-finite, boolean, and excessively large amount tests passed")


def test_partial_update_behavior():
    with isolated_test_client() as (client, _):
        create_res = client.post("/api/transactions", json={
            "title": "Initial Title",
            "amount": 125.50,
            "type": "expense",
            "category": "Groceries",
            "date": "2026-10-10",
            "description": "Initial note",
        })
        assert create_res.status_code == 201, create_res.text
        tx = create_res.json()
        tx_id = tx["id"]

        # Update only title
        r1 = client.put(f"/api/transactions/{tx_id}", json={"title": "Renamed Title"})
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["title"] == "Renamed Title"
        assert d1["amount"] == 125.50
        assert d1["category"] == "Groceries"
        assert d1["date"] == "2026-10-10"
        assert d1["description"] == "Initial note"

        # Update only category
        r2 = client.put(f"/api/transactions/{tx_id}", json={"category": "Food & Dining"})
        assert r2.status_code == 200
        d2 = r2.json()
        assert d2["title"] == "Renamed Title"
        assert d2["category"] == "Food & Dining"
        assert d2["amount"] == 125.50

        # Update only date
        r3 = client.put(f"/api/transactions/{tx_id}", json={"date": "2026-10-18"})
        assert r3.status_code == 200
        d3 = r3.json()
        assert d3["date"] == "2026-10-18"
        assert d3["category"] == "Food & Dining"

        # Update only description, then clear description via whitespace
        r4 = client.put(f"/api/transactions/{tx_id}", json={"description": "Updated memo"})
        assert r4.status_code == 200
        assert r4.json()["description"] == "Updated memo"

        r5 = client.put(f"/api/transactions/{tx_id}", json={"description": "   "})
        assert r5.status_code == 200
        d5 = r5.json()
        assert d5["description"] is None
        assert d5["title"] == "Renamed Title"
        assert d5["amount"] == 125.50
        assert d5["date"] == "2026-10-18"

        # Invalid amounts in PUT must be rejected with 422 without modifying record
        for invalid_amount in [0.001, 0.005, 0, -25.0, True, 1e13, 1e308]:
            bad_put = client.put(f"/api/transactions/{tx_id}", json={"amount": invalid_amount})
            _assert_valid_422_json(bad_put, f"partial PUT invalid amount={invalid_amount!r}")

        verify = client.get(f"/api/transactions/{tx_id}")
        assert verify.status_code == 200
        assert verify.json()["amount"] == 125.50
        print("[PASS] Partial update and invalid PUT rejection tests passed")


def test_database_level_constraints():
    with isolated_test_client() as (_, TestingSessionLocal):
        db = TestingSessionLocal()
        try:
            # Zero amount violates CHECK (amount > 0)
            db.add(Transaction(
                title="DB Zero",
                amount=0.0,
                type="expense",
                category="Other",
                date="2026-10-15",
            ))
            with pytest.raises(IntegrityError):
                db.commit()
            db.rollback()

            # Negative amount violates CHECK (amount > 0)
            db.add(Transaction(
                title="DB Negative",
                amount=-10.0,
                type="expense",
                category="Other",
                date="2026-10-15",
            ))
            with pytest.raises(IntegrityError):
                db.commit()
            db.rollback()

            # Excessive amount violates CHECK (amount <= MAX_TRANSACTION_AMOUNT)
            db.add(Transaction(
                title="DB Above Max",
                amount=MAX_TRANSACTION_AMOUNT + 1.0,
                type="expense",
                category="Other",
                date="2026-10-15",
            ))
            with pytest.raises(IntegrityError):
                db.commit()
            db.rollback()

            # Exact max boundary succeeds at DB level
            db.add(Transaction(
                title="DB Exact Max",
                amount=MAX_TRANSACTION_AMOUNT,
                type="income",
                category="Investment",
                date="2026-10-15",
            ))
            db.commit()

            # Invalid type violates CHECK (type IN ('income', 'expense'))
            db.add(Transaction(
                title="DB Invalid Type",
                amount=50.0,
                type="transfer",
                category="Other",
                date="2026-10-15",
            ))
            with pytest.raises(IntegrityError):
                db.commit()
            db.rollback()
            print("[PASS] Database-level CHECK constraints (min, max, type) verified")
        finally:
            db.close()


def test_crud_rollback_on_database_error():
    with isolated_test_client() as (_, TestingSessionLocal):
        db = TestingSessionLocal()
        try:
            created = crud.create_transaction(
                db,
                TransactionCreate(
                    title="Rollback Test",
                    amount=100.0,
                    type="expense",
                    category="Other",
                    date="2026-10-15",
                ),
            )

            orig_commit = db.commit
            rollback_calls = 0
            orig_rollback = db.rollback

            def failing_commit():
                raise SQLAlchemyError("simulated commit failure")

            def tracked_rollback():
                nonlocal rollback_calls
                rollback_calls += 1
                return orig_rollback()

            db.commit = failing_commit
            db.rollback = tracked_rollback

            with pytest.raises(SQLAlchemyError):
                crud.create_transaction(
                    db,
                    TransactionCreate(
                        title="Should Rollback",
                        amount=25.0,
                        type="expense",
                        category="Other",
                        date="2026-10-15",
                    ),
                )
            with pytest.raises(SQLAlchemyError):
                crud.update_transaction(
                    db,
                    created.id,
                    TransactionUpdate(title="Should Rollback Update"),
                )
            with pytest.raises(SQLAlchemyError):
                crud.delete_transaction(db, created.id)

            assert rollback_calls == 3

            # Restore commit and verify session remains usable and data untouched
            db.commit = orig_commit
            db.rollback = orig_rollback
            fetched = crud.get_transaction(db, created.id)
            assert fetched is not None
            assert fetched.title == "Rollback Test"
            print("[PASS] CRUD rollback behavior verified")
        finally:
            db.close()


def test_transaction_type_query_validation():
    with isolated_test_client() as (client, TestingSessionLocal):
        # Valid type filters
        res_income = client.get("/api/transactions", params={"type": "income"})
        assert res_income.status_code == 200
        income_rows = res_income.json()
        assert len(income_rows) >= 1
        assert all(row["type"] == "income" for row in income_rows)

        res_expense = client.get("/api/transactions", params={"type": "expense"})
        assert res_expense.status_code == 200
        expense_rows = res_expense.json()
        assert len(expense_rows) >= 1
        assert all(row["type"] == "expense" for row in expense_rows)

        # Invalid, empty, uppercase, and unsupported values must return HTTP 422
        for bad_type in ["invalid", "transfer", "INCOME", "Expense", ""]:
            bad_res = client.get("/api/transactions", params={"type": bad_type})
            _assert_valid_422_json(bad_res, f"GET ?type={bad_type!r}")

        # Defensive guard for direct Python CRUD callers
        db = TestingSessionLocal()
        try:
            for bad_type in ["invalid", "INCOME", ""]:
                with pytest.raises(ValueError):
                    crud.get_transactions(db, type=bad_type)
        finally:
            db.close()
        print("[PASS] Strict transaction type query validation verified")


def test_search_and_category_like_wildcard_escaping():
    with isolated_test_client() as (client, _):
        baseline_count = len(client.get("/api/transactions").json())

        samples = [
            {
                "title": "100% Cashback",
                "amount": 200.0,
                "type": "income",
                "category": "Other",
                "date": "2026-10-15",
                "description": "promo",
            },
            {
                "title": "Sub_Total Fee",
                "amount": 50.0,
                "type": "expense",
                "category": "Other",
                "date": "2026-10-15",
                "description": "line_item",
            },
            {
                "title": r"Path\Backup",
                "amount": 75.0,
                "type": "expense",
                "category": "Other",
                "date": "2026-10-15",
                "description": r"dir\file",
            },
            {
                "title": "100% Cat",
                "amount": 120.0,
                "type": "income",
                "category": "50%_Bonus",
                "date": "2026-10-15",
                "description": "wild",
            },
        ]
        for item in samples:
            r = client.post("/api/transactions", json=item)
            assert r.status_code == 201, r.text

        # Literal '%' search must match only rows containing '%'
        pct_rows = client.get("/api/transactions", params={"search": "%"}).json()
        assert {row["title"] for row in pct_rows} == {"100% Cashback", "100% Cat"}

        # Literal '_' search must match only rows containing '_'
        underscore_rows = client.get("/api/transactions", params={"search": "_"}).json()
        assert {row["title"] for row in underscore_rows} == {"Sub_Total Fee", "100% Cat"}

        # Literal '\' search must match only rows containing '\'
        slash_rows = client.get("/api/transactions", params={"search": "\\"}).json()
        assert {row["title"] for row in slash_rows} == {r"Path\Backup"}

        # Whitespace-only search acts as no search filter
        ws_rows = client.get("/api/transactions", params={"search": "   "}).json()
        assert len(ws_rows) == baseline_count + len(samples)

        # Literal wildcard category filters must not act as wildcards
        assert client.get("/api/transactions", params={"category": "%"}).json() == []
        assert client.get("/api/transactions", params={"category": "_"}).json() == []
        exact_cat = client.get("/api/transactions", params={"category": "50%_Bonus"}).json()
        assert [row["title"] for row in exact_cat] == ["100% Cat"]
        print("[PASS] SQLite LIKE wildcard escaping and whitespace search tests passed")


def test_case_insensitive_category_grouping_and_listing():
    with isolated_test_client() as (client, _):
        extra_txs = [
            {
                "title": "Cafe Lunch",
                "amount": 1200.0,
                "type": "expense",
                "category": "food & dining",
                "date": "2026-10-16",
            },
            {
                "title": "Corner Mart",
                "amount": 350.0,
                "type": "expense",
                "category": "GROCERIES",
                "date": "2026-10-16",
            },
            {
                "title": "Morning Latte",
                "amount": 150.0,
                "type": "expense",
                "category": "Coffee Shop",
                "date": "2026-10-16",
            },
            {
                "title": "Afternoon Espresso",
                "amount": 250.0,
                "type": "expense",
                "category": "coffee shop",
                "date": "2026-10-17",
            },
            {
                "title": "Weekend Gig",
                "amount": 500.0,
                "type": "income",
                "category": "Side Hustle",
                "date": "2026-10-17",
            },
            {
                "title": "Gig Supplies",
                "amount": 100.0,
                "type": "expense",
                "category": "side hustle",
                "date": "2026-10-18",
            },
        ]
        for tx in extra_txs:
            r = client.post("/api/transactions", json=tx)
            assert r.status_code == 201, r.text

        summary = client.get("/api/summary").json()
        # Seed expenses = 34720.0; new expenses = 1200 + 350 + 150 + 250 + 100 = 2050.0
        assert summary["total_expenses"] == 36770.0
        breakdown_by_cat = {item["category"]: item for item in summary["category_breakdown"]}

        # Canonical default category casing preserved and merged
        assert "food & dining" not in breakdown_by_cat
        assert "GROCERIES" not in breakdown_by_cat
        assert breakdown_by_cat["Food & Dining"]["amount"] == 4000.0
        assert breakdown_by_cat["Food & Dining"]["count"] == 2
        assert breakdown_by_cat["Food & Dining"]["percentage"] == round(4000.0 / 36770.0 * 100, 1)

        assert breakdown_by_cat["Groceries"]["amount"] == 5000.0
        assert breakdown_by_cat["Groceries"]["count"] == 2
        assert breakdown_by_cat["Groceries"]["percentage"] == round(5000.0 / 36770.0 * 100, 1)

        # Custom categories merged with first-seen trimmed label retained
        assert "coffee shop" not in breakdown_by_cat
        assert breakdown_by_cat["Coffee Shop"]["amount"] == 400.0
        assert breakdown_by_cat["Coffee Shop"]["count"] == 2
        assert breakdown_by_cat["Coffee Shop"]["percentage"] == round(400.0 / 36770.0 * 100, 1)

        assert "side hustle" not in breakdown_by_cat
        assert breakdown_by_cat["Side Hustle"]["amount"] == 100.0
        assert breakdown_by_cat["Side Hustle"]["count"] == 1

        # Category listing: default categories first, followed by sorted deduplicated custom categories
        categories = client.get("/api/categories").json()
        assert categories[:len(crud.DEFAULT_CATEGORIES)] == crud.DEFAULT_CATEGORIES
        custom_tail = categories[len(crud.DEFAULT_CATEGORIES):]
        assert custom_tail == ["Coffee Shop", "Side Hustle"]

        # Transaction filtering matches all case variants consistently
        food_txs = client.get("/api/transactions", params={"category": "Food & Dining"}).json()
        assert len(food_txs) == 2
        coffee_txs = client.get("/api/transactions", params={"category": "Coffee Shop"}).json()
        assert len(coffee_txs) == 2
        print("[PASS] Case-insensitive category canonicalization and summary/listing consistency verified")


def _clear_all_transactions(client):
    for tx in client.get("/api/transactions").json():
        res = client.delete(f"/api/transactions/{tx['id']}")
        assert res.status_code == 200


def test_sql_summary_aggregation_empty_income_expense_and_mixed():
    with isolated_test_client() as (client, _):
        # 1. Empty database summary (no NULL values or ZeroDivisionError)
        _clear_all_transactions(client)
        empty_summary = client.get("/api/summary").json()
        assert empty_summary == {
            "total_income": 0.0,
            "total_expenses": 0.0,
            "balance": 0.0,
            "transaction_count": 0,
            "income_count": 0,
            "expense_count": 0,
            "category_breakdown": [],
        }

        # 2. Income-only dataset
        for tx in [
            {
                "title": "Salary Credit",
                "amount": 50000.25,
                "type": "income",
                "category": "Salary",
                "date": "2026-10-01",
            },
            {
                "title": "Shared Custom Income",
                "amount": 10000.75,
                "type": "income",
                "category": "Side Hustle",
                "date": "2026-10-02",
            },
        ]:
            assert client.post("/api/transactions", json=tx).status_code == 201

        income_only = client.get("/api/summary").json()
        assert income_only == {
            "total_income": 60001.0,
            "total_expenses": 0.0,
            "balance": 60001.0,
            "transaction_count": 2,
            "income_count": 2,
            "expense_count": 0,
            "category_breakdown": [],
        }

        # 3. Expense-only dataset
        _clear_all_transactions(client)
        for tx in [
            {
                "title": "Beta Spend",
                "amount": 500.0,
                "type": "expense",
                "category": "Beta Cat",
                "date": "2026-10-03",
            },
            {
                "title": "Alpha Spend",
                "amount": 500.0,
                "type": "expense",
                "category": "Alpha Cat",
                "date": "2026-10-04",
            },
        ]:
            assert client.post("/api/transactions", json=tx).status_code == 201

        expense_only = client.get("/api/summary").json()
        assert expense_only["total_income"] == 0.0
        assert expense_only["total_expenses"] == 1000.0
        assert expense_only["balance"] == -1000.0
        assert expense_only["transaction_count"] == 2
        assert expense_only["income_count"] == 0
        assert expense_only["expense_count"] == 2
        # Tie-breaker sorts alphabetically by category name
        assert [item["category"] for item in expense_only["category_breakdown"]] == [
            "Alpha Cat",
            "Beta Cat",
        ]
        assert all(item["percentage"] == 50.0 for item in expense_only["category_breakdown"])

        # 4. Mixed dataset: default canonicalization, custom first-seen casing, and income+expense overlap
        _clear_all_transactions(client)
        mixed_txs = [
            {
                "title": "Monthly Salary",
                "amount": 10000.0,
                "type": "income",
                "category": "salary",
                "date": "2026-10-01",
            },
            {
                "title": "Consulting Inflow",
                "amount": 2000.0,
                "type": "income",
                "category": "Consulting Lab",
                "date": "2026-10-02",
            },
            {
                "title": "Consulting Tooling",
                "amount": 300.0,
                "type": "expense",
                "category": "consulting lab",
                "date": "2026-10-03",
            },
            {
                "title": "Lunch",
                "amount": 400.0,
                "type": "expense",
                "category": "food & dining",
                "date": "2026-10-04",
            },
            {
                "title": "Dinner",
                "amount": 600.0,
                "type": "expense",
                "category": "FOOD & DINING",
                "date": "2026-10-05",
            },
            {
                "title": "Tea",
                "amount": 120.34,
                "type": "expense",
                "category": "Tea Bar",
                "date": "2026-10-06",
            },
            {
                "title": "Matcha",
                "amount": 179.66,
                "type": "expense",
                "category": "tea bar",
                "date": "2026-10-07",
            },
        ]
        for tx in mixed_txs:
            assert client.post("/api/transactions", json=tx).status_code == 201

        mixed = client.get("/api/summary").json()
        assert mixed["total_income"] == 12000.0
        assert mixed["total_expenses"] == 1600.0
        assert mixed["balance"] == 10400.0
        assert mixed["transaction_count"] == 7
        assert mixed["income_count"] == 2
        assert mixed["expense_count"] == 5

        assert mixed["category_breakdown"] == [
            {
                "category": "Food & Dining",
                "amount": 1000.0,
                "percentage": 62.5,
                "count": 2,
                "type": "expense",
            },
            {
                "category": "Consulting Lab",
                "amount": 300.0,
                "percentage": 18.8,
                "count": 1,
                "type": "expense",
            },
            {
                "category": "Tea Bar",
                "amount": 300.0,
                "percentage": 18.8,
                "count": 2,
                "type": "expense",
            },
        ]
        print("[PASS] SQL summary aggregation (empty, income-only, expense-only, mixed) verified")


def test_get_summary_does_not_hydrate_all_transactions():
    with isolated_test_client() as (client, TestingSessionLocal):
        # Add 30 more transactions across default and custom categories
        for i in range(30):
            res = client.post("/api/transactions", json={
                "title": f"Bulk Expense {i}",
                "amount": 100.0 + i,
                "type": "expense" if i % 2 == 0 else "income",
                "category": "Groceries" if i % 3 == 0 else f"Custom_{i % 4}",
                "date": "2026-10-15",
            })
            assert res.status_code == 201

        db = TestingSessionLocal()
        hydrated_transactions = []
        executed_sql = []

        def on_loaded(session, instance, _ctx):
            if isinstance(instance, Transaction):
                hydrated_transactions.append(instance.id)

        def on_before_cursor(_conn, _cursor, statement, _params, _context, _executemany):
            executed_sql.append(statement)

        event.listen(Session, "loaded_as_persistent", on_loaded)
        event.listen(db.get_bind(), "before_cursor_execute", on_before_cursor)
        try:
            summary = crud.get_summary(db)
        finally:
            event.remove(Session, "loaded_as_persistent", on_loaded)
            event.remove(db.get_bind(), "before_cursor_execute", on_before_cursor)
            db.close()

        assert summary["transaction_count"] == 37
        # Zero full Transaction ORM objects hydrated into Python
        assert hydrated_transactions == []
        # SQL queries use aggregate functions instead of SELECT * FROM transactions
        assert len(executed_sql) <= 3
        assert any("sum(" in sql.lower() and "count(" in sql.lower() for sql in executed_sql)
        assert any("group by" in sql.lower() for sql in executed_sql)
        assert not any("transactions.title" in sql.lower() for sql in executed_sql)
        print("[PASS] Verified get_summary() executes SQL aggregation without hydrating Transaction ORM rows")


def test_date_range_filtering_transactions_and_summary():
    with isolated_test_client() as (client, TestingSessionLocal):
        # 1. Start-date only (inclusive boundary on 2026-10-06 freelance income)
        res_start_tx = client.get("/api/transactions", params={"start_date": "2026-10-06"})
        assert res_start_tx.status_code == 200
        start_txs = res_start_tx.json()
        assert len(start_txs) == 4
        assert all(tx["date"] >= "2026-10-06" for tx in start_txs)
        assert any(tx["date"] == "2026-10-06" for tx in start_txs)

        res_start_sum = client.get("/api/summary", params={"start_date": "2026-10-06"})
        assert res_start_sum.status_code == 200
        start_sum = res_start_sum.json()
        assert start_sum["total_income"] == 25000.0
        assert start_sum["total_expenses"] == 8070.0
        assert start_sum["balance"] == 16930.0
        assert start_sum["transaction_count"] == 4
        assert start_sum["income_count"] == 1
        assert start_sum["expense_count"] == 3
        assert len(start_sum["category_breakdown"]) == 3

        # 2. End-date only (inclusive boundary on 2026-10-04 groceries expense)
        res_end_tx = client.get("/api/transactions", params={"end_date": "2026-10-04"})
        assert res_end_tx.status_code == 200
        end_txs = res_end_tx.json()
        assert len(end_txs) == 3
        assert all(tx["date"] <= "2026-10-04" for tx in end_txs)
        assert any(tx["date"] == "2026-10-04" for tx in end_txs)

        res_end_sum = client.get("/api/summary", params={"end_date": "2026-10-04"})
        assert res_end_sum.status_code == 200
        end_sum = res_end_sum.json()
        assert end_sum["total_income"] == 85000.0
        assert end_sum["total_expenses"] == 26650.0
        assert end_sum["balance"] == 58350.0
        assert end_sum["transaction_count"] == 3
        assert end_sum["income_count"] == 1
        assert end_sum["expense_count"] == 2

        # 3. Combined start_date + end_date (inclusive on both boundaries)
        res_range_tx = client.get(
            "/api/transactions",
            params={"start_date": "2026-10-02", "end_date": "2026-10-07"},
        )
        assert res_range_tx.status_code == 200
        range_txs = res_range_tx.json()
        assert len(range_txs) == 4
        assert {tx["date"] for tx in range_txs} == {
            "2026-10-02",
            "2026-10-04",
            "2026-10-06",
            "2026-10-07",
        }

        res_range_sum = client.get(
            "/api/summary",
            params={"start_date": "2026-10-02", "end_date": "2026-10-07"},
        )
        assert res_range_sum.status_code == 200
        range_sum = res_range_sum.json()
        assert range_sum["total_income"] == 25000.0
        assert range_sum["total_expenses"] == 30070.0
        assert range_sum["balance"] == -5070.0
        assert range_sum["transaction_count"] == 4
        assert range_sum["income_count"] == 1
        assert range_sum["expense_count"] == 3

        # 4. Single-day range (start_date == end_date)
        res_day_tx = client.get(
            "/api/transactions",
            params={"start_date": "2026-10-04", "end_date": "2026-10-04"},
        )
        assert res_day_tx.status_code == 200
        day_txs = res_day_tx.json()
        assert len(day_txs) == 1
        assert day_txs[0]["date"] == "2026-10-04"

        res_day_sum = client.get(
            "/api/summary",
            params={"start_date": "2026-10-04", "end_date": "2026-10-04"},
        )
        assert res_day_sum.status_code == 200
        day_sum = res_day_sum.json()
        assert day_sum["total_income"] == 0.0
        assert day_sum["total_expenses"] == 4650.0
        assert day_sum["balance"] == -4650.0
        assert day_sum["transaction_count"] == 1
        assert day_sum["income_count"] == 0
        assert day_sum["expense_count"] == 1
        assert day_sum["category_breakdown"][0]["percentage"] == 100.0

        # 5. Non-matching date range returns empty list and zeroed summary
        res_empty_tx = client.get(
            "/api/transactions",
            params={"start_date": "2027-01-01", "end_date": "2027-01-31"},
        )
        assert res_empty_tx.status_code == 200
        assert res_empty_tx.json() == []

        res_empty_sum = client.get(
            "/api/summary",
            params={"start_date": "2027-01-01", "end_date": "2027-01-31"},
        )
        assert res_empty_sum.status_code == 200
        assert res_empty_sum.json() == {
            "total_income": 0.0,
            "total_expenses": 0.0,
            "balance": 0.0,
            "transaction_count": 0,
            "income_count": 0,
            "expense_count": 0,
            "category_breakdown": [],
        }

        # 6. Combined filters: search + type + category + date range + limit + offset
        # Add two matching items on different dates inside range and one outside
        for title, cat, amount, tx_date in [
            ("Cafe Latte", "Dining Out", 150.0, "2026-10-03"),
            ("Cafe Espresso", "Dining Out", 200.0, "2026-10-05"),
            ("Cafe Mocha", "Dining Out", 250.0, "2026-10-15"),
        ]:
            create_res = client.post(
                "/api/transactions",
                json={
                    "title": title,
                    "amount": amount,
                    "type": "expense",
                    "category": cat,
                    "date": tx_date,
                    "description": "Coffee stop",
                },
            )
            assert create_res.status_code == 201

        res_combo = client.get(
            "/api/transactions",
            params={
                "search": "Cafe",
                "type": "expense",
                "category": "Dining Out",
                "start_date": "2026-10-03",
                "end_date": "2026-10-10",
                "limit": 1,
                "offset": 1,
            },
        )
        assert res_combo.status_code == 200
        combo_txs = res_combo.json()
        assert len(combo_txs) == 1
        assert combo_txs[0]["title"] == "Cafe Latte"
        assert combo_txs[0]["date"] == "2026-10-03"

        # 7. Custom category casing stays deterministic inside filtered date range
        # and summary aggregation still hydrates 0 Transaction ORM objects
        for title, cat, amount, tx_date in [
            ("Early Custom", "CoffeeClub", 100.0, "2026-11-01"),
            ("Late Custom", "coffeeclub", 300.0, "2026-11-05"),
        ]:
            r = client.post(
                "/api/transactions",
                json={
                    "title": title,
                    "amount": amount,
                    "type": "expense",
                    "category": cat,
                    "date": tx_date,
                },
            )
            assert r.status_code == 201

        res_custom_range = client.get(
            "/api/summary",
            params={"start_date": "2026-11-02", "end_date": "2026-11-10"},
        )
        assert res_custom_range.status_code == 200
        custom_sum = res_custom_range.json()
        assert custom_sum["total_expenses"] == 300.0
        assert len(custom_sum["category_breakdown"]) == 1
        # Only the 2026-11-05 row falls inside the filtered range, so its casing wins
        assert custom_sum["category_breakdown"][0]["category"] == "coffeeclub"

        from sqlalchemy import event
        from sqlalchemy.orm import Session
        import crud

        hydrated_rows = []

        def on_loaded(instance, context):
            hydrated_rows.append(type(instance).__name__)

        event.listen(Session, "loaded_as_persistent", on_loaded)
        try:
            with TestingSessionLocal() as db:
                sql_summary = crud.get_summary(
                    db, start_date="2026-10-01", end_date="2026-10-31"
                )
                assert sql_summary["transaction_count"] == 10
        finally:
            event.remove(Session, "loaded_as_persistent", on_loaded)

        assert hydrated_rows == []
        print("[PASS] Verified inclusive date-range filtering across transactions, summary, combined filters, and zero ORM hydration")


def test_date_range_validation_errors():
    with isolated_test_client() as (client, TestingSessionLocal):
        invalid_single_dates = [
            "2026-10-1",
            "2026/10/01",
            "not-a-date",
            "",
            "2026-02-30",
            "2026-04-31",
        ]

        for bad_date in invalid_single_dates:
            for param_name in ("start_date", "end_date"):
                for endpoint in ("/api/transactions", "/api/summary"):
                    res = client.get(endpoint, params={param_name: bad_date})
                    _assert_valid_422_json(
                        res, f"{endpoint} {param_name}={bad_date!r}"
                    )

        # Inverted range: start_date > end_date
        for endpoint in ("/api/transactions", "/api/summary"):
            res = client.get(
                endpoint,
                params={"start_date": "2026-10-15", "end_date": "2026-10-10"},
            )
            _assert_valid_422_json(res, f"{endpoint} inverted date range")

        # Direct CRUD validation guards raise ValueError
        import crud

        with TestingSessionLocal() as db:
            for bad_kwargs in (
                {"start_date": "2026-02-30"},
                {"end_date": "2026/10/01"},
                {"start_date": ""},
                {"start_date": "2026-10-15", "end_date": "2026-10-10"},
            ):
                for fn in (crud.get_transactions, crud.get_summary):
                    raised = False
                    try:
                        fn(db, **bad_kwargs)
                    except ValueError:
                        raised = True
                    assert raised, f"{fn.__name__} did not raise ValueError for {bad_kwargs}"

        print("[PASS] Verified date format, calendar validity, empty string, and start_date > end_date validation errors")


def test_pagination_offset_without_limit_and_validation():
    with isolated_test_client() as (client, TestingSessionLocal):
        # 1. Legacy endpoint keeps returning a plain JSON array with no X-Total-Count header
        # and executes only 1 SQL query (no extra COUNT)
        executed_sql = []

        def capture_sql(conn, cursor, statement, parameters, context, executemany):
            executed_sql.append(statement)

        with TestingSessionLocal() as db:
            bind_engine = db.get_bind()
            event.listen(bind_engine, "before_cursor_execute", capture_sql)
            try:
                res_all = client.get("/api/transactions")
                assert res_all.status_code == 200
                assert "x-total-count" not in {k.lower() for k in res_all.headers.keys()}
                all_txs = res_all.json()
                assert isinstance(all_txs, list)
                assert len(all_txs) == 7
                assert len(executed_sql) == 1
                assert "count(" not in executed_sql[0].lower()
            finally:
                event.remove(bind_engine, "before_cursor_execute", capture_sql)

        # 2. offset without limit skips initial rows in deterministic (desc date, desc id) order
        res_offset_only = client.get("/api/transactions", params={"offset": 3})
        assert res_offset_only.status_code == 200
        offset_txs = res_offset_only.json()
        assert [tx["id"] for tx in offset_txs] == [tx["id"] for tx in all_txs[3:]]

        # Beyond-end offset without limit returns empty list cleanly
        res_offset_beyond = client.get("/api/transactions", params={"offset": 100})
        assert res_offset_beyond.status_code == 200
        assert res_offset_beyond.json() == []

        # 3. Direct CRUD bounds checks reject invalid limit/offset values
        with TestingSessionLocal() as db:
            assert [tx.id for tx in crud.get_transactions(db, offset=2)] == [
                tx["id"] for tx in all_txs[2:]
            ]
            for bad_kwargs in (
                {"offset": -1},
                {"offset": True},
                {"limit": 0},
                {"limit": -5},
                {"limit": 501},
                {"limit": False},
            ):
                raised = False
                try:
                    crud.get_transactions(db, **bad_kwargs)
                except ValueError:
                    raised = True
                assert raised, f"crud.get_transactions did not raise ValueError for {bad_kwargs}"

            for bad_paginated_kwargs in (
                {"limit": None},
                {"limit": 0},
                {"limit": 501},
                {"limit": True},
                {"offset": -1},
                {"offset": True},
            ):
                raised = False
                try:
                    crud.get_transactions_paginated(db, **bad_paginated_kwargs)
                except ValueError:
                    raised = True
                assert raised, (
                    f"crud.get_transactions_paginated did not raise ValueError for {bad_paginated_kwargs}"
                )

        # 4. API query validation rejects invalid limit, offset, type, and date range
        for bad_params in (
            {"limit": 0},
            {"limit": -1},
            {"limit": 501},
            {"offset": -1},
            {"type": "transfer"},
            {"start_date": "2026-02-30"},
            {"start_date": "2026-10-15", "end_date": "2026-10-10"},
        ):
            res_bad = client.get("/api/transactions/paginated", params=bad_params)
            _assert_valid_422_json(res_bad, f"/api/transactions/paginated {bad_params}")

        print("[PASS] Verified legacy compatibility, offset without limit, and CRUD/API pagination bounds")


def test_paginated_transactions_traversal_ordering_and_sql_efficiency():
    with isolated_test_client() as (client, TestingSessionLocal):
        # Add 5 transactions sharing the exact same date to verify deterministic tie-breaking across pages
        same_date_ids = []
        for idx in range(5):
            r = client.post(
                "/api/transactions",
                json={
                    "title": f"SameDay Item {idx}",
                    "amount": 100.0 + idx,
                    "type": "expense",
                    "category": "Groceries",
                    "date": "2026-10-20",
                    "description": f"Batch item {idx}",
                },
            )
            assert r.status_code == 201
            same_date_ids.append(r.json()["id"])

        # Default limit=50 returns all 12 records in one page
        res_default = client.get("/api/transactions/paginated")
        assert res_default.status_code == 200
        default_page = res_default.json()
        assert default_page["limit"] == 50
        assert default_page["offset"] == 0
        assert default_page["total"] == 12
        assert default_page["has_more"] is False
        assert len(default_page["items"]) == 12
        # Top 5 items share 2026-10-20 and must be ordered strictly descending by id
        assert [tx["id"] for tx in default_page["items"][:5]] == sorted(same_date_ids, reverse=True)

        # Walk all 12 rows using limit=3 across 4 pages without duplicates or gaps
        collected_ids = []
        expected_pages = [
            (0, 3, True),
            (3, 3, True),
            (6, 3, True),
            (9, 3, False),
        ]
        for offset_val, expected_len, expected_has_more in expected_pages:
            res_p = client.get(
                "/api/transactions/paginated",
                params={"limit": 3, "offset": offset_val},
            )
            assert res_p.status_code == 200
            body = res_p.json()
            assert body["total"] == 12
            assert body["limit"] == 3
            assert body["offset"] == offset_val
            assert body["has_more"] is expected_has_more
            assert len(body["items"]) == expected_len
            collected_ids.extend(tx["id"] for tx in body["items"])

        assert len(collected_ids) == 12
        assert len(set(collected_ids)) == 12
        assert collected_ids == [tx["id"] for tx in default_page["items"]]

        # Combined filters + date range + pagination
        res_filtered = client.get(
            "/api/transactions/paginated",
            params={
                "search": "SameDay",
                "type": "expense",
                "category": "Groceries",
                "start_date": "2026-10-20",
                "end_date": "2026-10-20",
                "limit": 2,
                "offset": 2,
            },
        )
        assert res_filtered.status_code == 200
        filtered_body = res_filtered.json()
        assert filtered_body["total"] == 5
        assert filtered_body["limit"] == 2
        assert filtered_body["offset"] == 2
        assert filtered_body["has_more"] is True
        assert [tx["id"] for tx in filtered_body["items"]] == [
            same_date_ids[2],
            same_date_ids[1],
        ]

        # SQL query-count checks: <=2 queries for populated page, 1 query (COUNT only) for beyond-end/empty
        executed_sql = []

        def on_sql(conn, cursor, statement, parameters, context, executemany):
            executed_sql.append(statement)

        with TestingSessionLocal() as db:
            bind_engine = db.get_bind()
            event.listen(bind_engine, "before_cursor_execute", on_sql)
            try:
                executed_sql.clear()
                page_ok = crud.get_transactions_paginated(db, limit=3, offset=0)
                assert len(page_ok["items"]) == 3
                assert len(executed_sql) == 2
                assert "count(" in executed_sql[0].lower()
                assert "limit" in executed_sql[1].lower()

                # Exact end offset == total skips item SELECT completely
                executed_sql.clear()
                res_at_end = client.get(
                    "/api/transactions/paginated", params={"limit": 3, "offset": 12}
                )
                assert res_at_end.status_code == 200
                at_end = res_at_end.json()
                assert at_end["items"] == []
                assert at_end["total"] == 12
                assert at_end["has_more"] is False
                assert len(executed_sql) == 1
                assert "count(" in executed_sql[0].lower()

                # Empty filter match skips item SELECT completely
                executed_sql.clear()
                res_empty = client.get(
                    "/api/transactions/paginated",
                    params={"start_date": "2028-01-01", "end_date": "2028-01-31"},
                )
                assert res_empty.status_code == 200
                empty_body = res_empty.json()
                assert empty_body == {
                    "items": [],
                    "total": 0,
                    "limit": 50,
                    "offset": 0,
                    "has_more": False,
                }
                assert len(executed_sql) == 1
            finally:
                event.remove(bind_engine, "before_cursor_execute", on_sql)

        print("[PASS] Verified multi-page traversal, stable ordering, combined filters, and SQL query bounds")


def test_sql_level_category_deduplication_and_efficiency():
    with isolated_test_client() as (client, TestingSessionLocal):
        # Insert 45 transactions across default categories and 2 custom categories with mixed casing
        for idx in range(15):
            r1 = client.post(
                "/api/transactions",
                json={
                    "title": f"Default Lower {idx}",
                    "amount": 50.0,
                    "type": "expense",
                    "category": "groceries",
                    "date": "2026-10-12",
                },
            )
            assert r1.status_code == 201

            r2 = client.post(
                "/api/transactions",
                json={
                    "title": f"Pet Expense {idx}",
                    "amount": 75.0,
                    "type": "expense",
                    "category": "Pet Care" if idx == 0 else "pet care",
                    "date": "2026-10-13",
                },
            )
            assert r2.status_code == 201

            r3 = client.post(
                "/api/transactions",
                json={
                    "title": f"Hobby Item {idx}",
                    "amount": 25.0,
                    "type": "expense",
                    "category": "ArtSupplies" if idx == 0 else "artsupplies",
                    "date": "2026-10-14",
                },
            )
            assert r3.status_code == 201

        executed_sql = []

        def on_sql(conn, cursor, statement, parameters, context, executemany):
            executed_sql.append(statement)

        with TestingSessionLocal() as db:
            bind_engine = db.get_bind()
            event.listen(bind_engine, "before_cursor_execute", on_sql)
            try:
                categories = crud.get_categories(db)
            finally:
                event.remove(bind_engine, "before_cursor_execute", on_sql)

        # Executes a single GROUP BY + MIN(id) SQL statement instead of scanning all N rows into Python
        assert len(executed_sql) == 1
        sql_lower = executed_sql[0].lower()
        assert "group by" in sql_lower
        assert "min(" in sql_lower

        # Default categories remain canonical; custom categories preserve MIN(id) first-seen casing
        assert categories[:len(crud.DEFAULT_CATEGORIES)] == crud.DEFAULT_CATEGORIES
        assert categories[len(crud.DEFAULT_CATEGORIES):] == ["ArtSupplies", "Pet Care"]

        res_cats = client.get("/api/categories")
        assert res_cats.status_code == 200
        assert res_cats.json() == categories
        print("[PASS] Verified SQL-level get_categories() deduplication and first-seen casing")


def test_budget_model_and_schemas():
    from pydantic import ValidationError

    # 1. Schema validation & ROUND_HALF_UP rounding
    valid_create = BudgetCreate(
        category="  Groceries  ",
        monthly_limit=5000.125,
        month_year="2026-10",
    )
    assert valid_create.category == "Groceries"
    assert valid_create.monthly_limit == 5000.13
    assert valid_create.month_year == "2026-10"

    for bad_payload in (
        {"category": "   ", "monthly_limit": 1000, "month_year": "2026-10"},
        {"category": "Groceries", "monthly_limit": 0, "month_year": "2026-10"},
        {"category": "Groceries", "monthly_limit": -50, "month_year": "2026-10"},
        {"category": "Groceries", "monthly_limit": True, "month_year": "2026-10"},
        {"category": "Groceries", "monthly_limit": 1000, "month_year": "2026-13"},
        {"category": "Groceries", "monthly_limit": 1000, "month_year": "2026-00"},
        {"category": "Groceries", "monthly_limit": 1000, "month_year": "2026/10"},
        {"category": "Groceries", "monthly_limit": 1000, "month_year": "2026-10-01"},
    ):
        raised = False
        try:
            BudgetCreate(**bad_payload)
        except ValidationError:
            raised = True
        assert raised, f"BudgetCreate should reject {bad_payload}"

    # 2. Partial update & explicit null rejection
    partial = BudgetUpdate(monthly_limit=7500.555)
    assert partial.monthly_limit == 7500.56
    assert partial.category is None
    assert partial.month_year is None

    for bad_update in (
        {"category": None},
        {"monthly_limit": None},
        {"month_year": None},
        {"category": "  "},
        {"month_year": "2026-99"},
    ):
        raised = False
        try:
            BudgetUpdate(**bad_update)
        except ValidationError:
            raised = True
        assert raised, f"BudgetUpdate should reject {bad_update}"

    # 3. ORM model persistence, BudgetResponse serialization, and DB constraints
    with isolated_test_client() as (_, TestingSessionLocal):
        with TestingSessionLocal() as db:
            budget = Budget(
                category="Groceries",
                monthly_limit=6000.0,
                month_year="2026-10",
            )
            db.add(budget)
            db.commit()
            db.refresh(budget)

            resp = BudgetResponse.model_validate(budget)
            assert resp.id == budget.id
            assert resp.category == "Groceries"
            assert resp.monthly_limit == 6000.0
            assert resp.month_year == "2026-10"
            assert resp.created_at is not None

            # Duplicate (category, month_year) violates UniqueConstraint
            dup = Budget(
                category="Groceries",
                monthly_limit=8000.0,
                month_year="2026-10",
            )
            db.add(dup)
            dup_failed = False
            try:
                db.commit()
            except IntegrityError:
                dup_failed = True
                db.rollback()
            assert dup_failed, "Duplicate (category, month_year) should violate UniqueConstraint"

            # Non-positive monthly_limit violates CheckConstraint
            bad_limit = Budget(
                category="Utilities",
                monthly_limit=0.0,
                month_year="2026-10",
            )
            db.add(bad_limit)
            limit_failed = False
            try:
                db.commit()
            except IntegrityError:
                limit_failed = True
                db.rollback()
            assert limit_failed, "Non-positive monthly_limit should violate CheckConstraint"

        print("[PASS] Verified Budget SQLAlchemy model, constraints, and Pydantic schemas")


def test_budget_crud_and_utilization():
    with isolated_test_client() as (client, _):
        # Create expenses in 2027-03 and 2027-02 plus an income in 2027-03
        for payload in (
            {
                "title": "Weekly Groceries",
                "amount": 4000.0,
                "type": "expense",
                "category": "Groceries",
                "date": "2027-03-05",
            },
            {
                "title": "Extra Groceries",
                "amount": 1000.0,
                "type": "expense",
                "category": "groceries",
                "date": "2027-03-12",
            },
            {
                "title": "Previous Month Groceries",
                "amount": 2500.0,
                "type": "expense",
                "category": "Groceries",
                "date": "2027-02-20",
            },
            {
                "title": "Grocery Cashback",
                "amount": 500.0,
                "type": "income",
                "category": "Groceries",
                "date": "2027-03-15",
            },
        ):
            r = client.post("/api/transactions", json=payload)
            assert r.status_code == 201

        # Create budget for Groceries in 2027-03
        res_create = client.post(
            "/api/budgets",
            json={
                "category": "groceries",
                "monthly_limit": 6000.0,
                "month_year": "2027-03",
            },
        )
        assert res_create.status_code == 201, res_create.text
        created = res_create.json()
        assert created["category"] == "Groceries"
        assert created["monthly_limit"] == 6000.0
        assert created["month_year"] == "2027-03"
        assert created["spent"] == 5000.0
        assert created["remaining"] == 1000.0
        assert created["utilization_percentage"] == 83.3
        budget_id = created["id"]

        # Duplicate (category, month_year) rejected with 422
        res_dup = client.post(
            "/api/budgets",
            json={
                "category": "Groceries",
                "monthly_limit": 7000.0,
                "month_year": "2027-03",
            },
        )
        assert res_dup.status_code == 422

        # Create second budget in 2027-02
        res_sep = client.post(
            "/api/budgets",
            json={
                "category": "Groceries",
                "monthly_limit": 2000.0,
                "month_year": "2027-02",
            },
        )
        assert res_sep.status_code == 201
        sep_data = res_sep.json()
        assert sep_data["spent"] == 2500.0
        assert sep_data["remaining"] == -500.0
        assert sep_data["utilization_percentage"] == 125.0

        # List all & filter by month_year
        res_all = client.get("/api/budgets")
        assert res_all.status_code == 200
        assert len(res_all.json()) == 2

        res_filtered = client.get("/api/budgets", params={"month_year": "2027-03"})
        assert res_filtered.status_code == 200
        assert len(res_filtered.json()) == 1
        assert res_filtered.json()[0]["id"] == budget_id

        # Invalid month_year filter returns 422
        _assert_valid_422_json(
            client.get("/api/budgets", params={"month_year": "2026-13"}),
            "invalid month_year",
        )

        # Update budget limit and check recalculated utilization
        res_upd = client.put(
            f"/api/budgets/{budget_id}",
            json={"monthly_limit": 10000.0},
        )
        assert res_upd.status_code == 200
        upd = res_upd.json()
        assert upd["monthly_limit"] == 10000.0
        assert upd["spent"] == 5000.0
        assert upd["remaining"] == 5000.0
        assert upd["utilization_percentage"] == 50.0

        # 404 on non-existent budget update/delete
        assert client.put("/api/budgets/999999", json={"monthly_limit": 5000.0}).status_code == 404
        assert client.delete("/api/budgets/999999").status_code == 404

        # Delete budget
        res_del = client.delete(f"/api/budgets/{budget_id}")
        assert res_del.status_code == 200
        assert len(client.get("/api/budgets", params={"month_year": "2027-03"}).json()) == 0

        print("[PASS] Verified Budget CRUD endpoints and monthly utilization calculation")


def test_monthly_aggregation_crud():
    with isolated_test_client() as (_, TestingSessionLocal):
        with TestingSessionLocal() as db:
            # Clear seeded rows for deterministic aggregation check
            db.query(Transaction).delete()
            db.commit()
            assert crud.get_monthly_trends(db, months=6) == []

            db.add_all([
                Transaction(title="Jan Salary", amount=50000.0, type="income", category="Salary", date="2027-01-01"),
                Transaction(title="Jan Rent", amount=15000.0, type="expense", category="Housing & Rent", date="2027-01-05"),
                Transaction(title="Feb Salary", amount=55000.0, type="income", category="Salary", date="2027-02-01"),
                Transaction(title="Feb Food", amount=4500.0, type="expense", category="Food & Dining", date="2027-02-10"),
                Transaction(title="Mar Food", amount=3000.0, type="expense", category="Food & Dining", date="2027-03-12"),
            ])
            db.commit()

            trends_all = crud.get_monthly_trends(db, months=6)
            assert trends_all == [
                {"month": "2027-01", "total_income": 50000.0, "total_expenses": 15000.0, "net_savings": 35000.0},
                {"month": "2027-02", "total_income": 55000.0, "total_expenses": 4500.0, "net_savings": 50500.0},
                {"month": "2027-03", "total_income": 0.0, "total_expenses": 3000.0, "net_savings": -3000.0},
            ]

            trends_2 = crud.get_monthly_trends(db, months=2)
            assert [t["month"] for t in trends_2] == ["2027-02", "2027-03"]

            for bad_months in (0, -1, True, 61):
                raised = False
                try:
                    crud.get_monthly_trends(db, months=bad_months)
                except ValueError:
                    raised = True
                assert raised, f"get_monthly_trends should reject months={bad_months!r}"

        print("[PASS] Verified SQL monthly cashflow aggregation in crud.get_monthly_trends()")


def test_trends_endpoint():
    with isolated_test_client() as (client, _):
        # Add transactions across 3 future months
        for payload in (
            {"title": "M1 Inc", "amount": 20000.0, "type": "income", "category": "Salary", "date": "2027-04-01"},
            {"title": "M1 Exp", "amount": 5000.0, "type": "expense", "category": "Food & Dining", "date": "2027-04-03"},
            {"title": "M2 Inc", "amount": 25000.0, "type": "income", "category": "Salary", "date": "2027-05-01"},
            {"title": "M2 Exp", "amount": 10000.0, "type": "expense", "category": "Groceries", "date": "2027-05-04"},
            {"title": "M3 Exp", "amount": 2000.0, "type": "expense", "category": "Utilities", "date": "2027-06-02"},
        ):
            assert client.post("/api/transactions", json=payload).status_code == 201

        res = client.get("/api/trends")
        assert res.status_code == 200
        data = res.json()
        assert len(data) >= 3
        tail = data[-3:]
        assert tail == [
            {"month": "2027-04", "total_income": 20000.0, "total_expenses": 5000.0, "net_savings": 15000.0},
            {"month": "2027-05", "total_income": 25000.0, "total_expenses": 10000.0, "net_savings": 15000.0},
            {"month": "2027-06", "total_income": 0.0, "total_expenses": 2000.0, "net_savings": -2000.0},
        ]

        res_2 = client.get("/api/trends", params={"months": 2})
        assert res_2.status_code == 200
        assert [row["month"] for row in res_2.json()] == ["2027-05", "2027-06"]

        for bad_months in (0, -2, 61, "abc"):
            _assert_valid_422_json(
                client.get("/api/trends", params={"months": bad_months}),
                f"/api/trends?months={bad_months!r}",
            )

        print("[PASS] Verified GET /api/trends endpoint and months validation")


def test_exporter_service():
    import csv
    import io

    try:
        from backend.exporter import serialize_transactions_csv, serialize_transactions_json
    except ImportError:
        from exporter import serialize_transactions_csv, serialize_transactions_json

    sample = [
        Transaction(
            id=1,
            title='Lunch, "Special"',
            amount=450.5,
            type="expense",
            category="Food & Dining",
            date="2027-01-10",
            description="Team lunch",
        ),
        Transaction(
            id=2,
            title="Salary",
            amount=85000.0,
            type="income",
            category="Salary",
            date="2027-01-01",
            description=None,
        ),
    ]

    csv_stream = serialize_transactions_csv(sample)
    rows = list(csv.DictReader(io.StringIO(csv_stream.getvalue())))
    assert len(rows) == 2
    assert rows[0]["title"] == 'Lunch, "Special"'
    assert rows[0]["amount"] == "450.5"
    assert rows[1]["description"] == ""

    json_stream = serialize_transactions_json(sample)
    parsed = json.loads(json_stream.getvalue().decode("utf-8"))
    assert len(parsed) == 2
    assert parsed[0]["title"] == 'Lunch, "Special"'
    assert parsed[1]["amount"] == 85000.0

    # Empty export
    assert list(csv.DictReader(io.StringIO(serialize_transactions_csv([]).getvalue()))) == []
    assert json.loads(serialize_transactions_json([]).getvalue().decode("utf-8")) == []

    print("[PASS] Verified backend/exporter.py CSV and JSON stream serialization")


def test_export_endpoint():
    import csv
    import io

    with isolated_test_client() as (client, _):
        res_csv = client.get("/api/transactions/export", params={"format": "csv"})
        assert res_csv.status_code == 200
        assert "text/csv" in res_csv.headers["content-type"]
        assert "spendwise_transactions.csv" in res_csv.headers["content-disposition"]
        csv_rows = list(csv.DictReader(io.StringIO(res_csv.text)))
        assert len(csv_rows) == 7

        res_json = client.get("/api/transactions/export", params={"format": "json"})
        assert res_json.status_code == 200
        assert "application/json" in res_json.headers["content-type"]
        assert "spendwise_transactions.json" in res_json.headers["content-disposition"]
        json_rows = res_json.json()
        assert len(json_rows) == 7

        # Filtered export
        res_exp = client.get("/api/transactions/export", params={"format": "json", "type": "expense"})
        assert res_exp.status_code == 200
        assert len(res_exp.json()) == 5

        # Invalid format returns 422
        _assert_valid_422_json(
            client.get("/api/transactions/export", params={"format": "xml"}),
            "invalid export format",
        )

        print("[PASS] Verified GET /api/transactions/export CSV and JSON downloads")


def test_import_endpoint():
    with isolated_test_client() as (client, _):
        csv_content = (
            "title,amount,type,category,date,description\n"
            "Imported Salary,75000,income,Salary,2027-07-01,Monthly pay\n"
            "Bad Negative,-100,expense,Groceries,2027-07-02,Invalid\n"
            "Bad Date,500,expense,Groceries,2027-02-30,Invalid date\n"
            "Imported Coffee,250.5,expense,food & dining,2027-07-03,\n"
        )
        res = client.post(
            "/api/transactions/import",
            files={"file": ("import.csv", csv_content.encode("utf-8"), "text/csv")},
        )
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["imported_count"] == 2
        assert body["skipped_count"] == 2
        assert [e["row"] for e in body["errors"]] == [3, 4]

        # Verify imported rows exist in DB
        txs = client.get("/api/transactions", params={"start_date": "2027-07-01", "end_date": "2027-07-31"}).json()
        assert len(txs) == 2

        # Missing required headers -> 422
        res_bad_hdr = client.post(
            "/api/transactions/import",
            files={"file": ("bad.csv", b"name,cost\nFoo,10\n", "text/csv")},
        )
        _assert_valid_422_json(res_bad_hdr, "missing CSV headers")

        # Empty CSV -> 422
        res_empty = client.post(
            "/api/transactions/import",
            files={"file": ("empty.csv", b"", "text/csv")},
        )
        _assert_valid_422_json(res_empty, "empty CSV")

        print("[PASS] Verified POST /api/transactions/import row validation and counts")


def test_recurring_model_and_schemas():
    from pydantic import ValidationError

    valid = RecurringTransactionCreate(
        title="  Netflix  ",
        amount=649.125,
        type="expense",
        category="Entertainment",
        frequency="monthly",
        next_run_date="2027-08-01",
    )
    assert valid.title == "Netflix"
    assert valid.amount == 649.13
    assert valid.is_active is True

    for bad in (
        {"title": " ", "amount": 100, "type": "expense", "category": "Utilities", "frequency": "monthly", "next_run_date": "2027-08-01"},
        {"title": "Plan", "amount": 100, "type": "expense", "category": "Utilities", "frequency": "hourly", "next_run_date": "2027-08-01"},
        {"title": "Plan", "amount": 100, "type": "expense", "category": "Utilities", "frequency": "monthly", "next_run_date": "2027-02-30"},
    ):
        raised = False
        try:
            RecurringTransactionCreate(**bad)
        except ValidationError:
            raised = True
        assert raised, f"RecurringTransactionCreate should reject {bad}"

    upd = RecurringTransactionUpdate(is_active=False)
    assert upd.is_active is False

    with isolated_test_client() as (_, TestingSessionLocal):
        with TestingSessionLocal() as db:
            rec = RecurringTransaction(
                title="Internet",
                amount=999.0,
                type="expense",
                category="Utilities",
                frequency="monthly",
                next_run_date="2027-08-05",
                is_active=True,
            )
            db.add(rec)
            db.commit()
            db.refresh(rec)
            resp = RecurringTransactionResponse.model_validate(rec)
            assert resp.id == rec.id
            assert resp.frequency == "monthly"

            # CheckConstraint rejects invalid frequency
            bad_rec = RecurringTransaction(
                title="Bad Freq",
                amount=100.0,
                type="expense",
                category="Utilities",
                frequency="quarterly",
                next_run_date="2027-08-05",
            )
            db.add(bad_rec)
            failed = False
            try:
                db.commit()
            except IntegrityError:
                failed = True
                db.rollback()
            assert failed, "Invalid frequency should violate CheckConstraint"

        print("[PASS] Verified RecurringTransaction SQLAlchemy model and Pydantic schemas")


def test_recurring_scheduler():
    assert crud._advance_recurring_date("2027-01-31", "monthly") == "2027-02-28"
    assert crud._advance_recurring_date("2024-02-29", "yearly") == "2025-02-28"
    assert crud._advance_recurring_date("2027-03-01", "daily") == "2027-03-02"
    assert crud._advance_recurring_date("2027-03-01", "weekly") == "2027-03-08"

    with isolated_test_client() as (_, TestingSessionLocal):
        with TestingSessionLocal() as db:
            db.add_all([
                RecurringTransaction(
                    title="Weekly Gym",
                    amount=500.0,
                    type="expense",
                    category="Personal Care",
                    frequency="weekly",
                    next_run_date="2027-05-01",
                    is_active=True,
                ),
                RecurringTransaction(
                    title="Paused Sub",
                    amount=199.0,
                    type="expense",
                    category="Entertainment",
                    frequency="monthly",
                    next_run_date="2027-05-01",
                    is_active=False,
                ),
                RecurringTransaction(
                    title="Future Sub",
                    amount=299.0,
                    type="expense",
                    category="Entertainment",
                    frequency="monthly",
                    next_run_date="2027-06-01",
                    is_active=True,
                ),
            ])
            db.commit()

            # Process as of 2027-05-15 -> Weekly Gym should run for 05-01, 05-08, 05-15 (3 times)
            res = crud.process_due_recurring_transactions(db, as_of_date="2027-05-15")
            assert res["processed_rules"] == 1
            assert res["created_transactions"] == 3

            gym_rule = db.query(RecurringTransaction).filter(RecurringTransaction.title == "Weekly Gym").first()
            assert gym_rule.next_run_date == "2027-05-22"

            # Re-running same date is idempotent (0 created)
            res_again = crud.process_due_recurring_transactions(db, as_of_date="2027-05-15")
            assert res_again["created_transactions"] == 0

        print("[PASS] Verified recurring transaction due-date processor and date advancement")


def test_recurring_api_endpoints():
    with isolated_test_client() as (client, _):
        # Create recurring rule
        res_create = client.post(
            "/api/recurring",
            json={
                "title": "Spotify Family",
                "amount": 179.0,
                "type": "expense",
                "category": "entertainment",
                "frequency": "monthly",
                "next_run_date": "2027-09-01",
                "is_active": True,
                "description": "Music subscription",
            },
        )
        assert res_create.status_code == 201, res_create.text
        created = res_create.json()
        assert created["category"] == "Entertainment"
        rec_id = created["id"]

        # List
        res_list = client.get("/api/recurring")
        assert res_list.status_code == 200
        assert len(res_list.json()) == 1

        # Trigger process for 2027-09-05 -> generates 1 transaction and advances next_run_date to 2027-10-01
        res_proc = client.post("/api/recurring/process", params={"as_of_date": "2027-09-05"})
        assert res_proc.status_code == 200
        proc = res_proc.json()
        assert proc["processed_rules"] == 1
        assert proc["created_transactions"] == 1

        # Verify generated transaction
        txs = client.get("/api/transactions", params={"search": "Spotify Family"}).json()
        assert len(txs) == 1
        assert txs[0]["date"] == "2027-09-01"

        # Update rule
        res_upd = client.put(f"/api/recurring/{rec_id}", json={"is_active": False, "amount": 199.0})
        assert res_upd.status_code == 200
        assert res_upd.json()["is_active"] is False
        assert res_upd.json()["amount"] == 199.0

        # 404 checks
        assert client.put("/api/recurring/999999", json={"amount": 100.0}).status_code == 404
        assert client.delete("/api/recurring/999999").status_code == 404
        _assert_valid_422_json(
            client.post("/api/recurring/process", params={"as_of_date": "2027-02-30"}),
            "invalid as_of_date",
        )

        # Delete
        res_del = client.delete(f"/api/recurring/{rec_id}")
        assert res_del.status_code == 200
        assert client.get("/api/recurring").json() == []

        print("[PASS] Verified /api/recurring CRUD and /api/recurring/process endpoints")


def test_import_bom_whitespace_and_encoding_edge_cases():
    with isolated_test_client() as (client, _):
        # UTF-8 BOM + mixed-case headers + whitespace padding
        bom_csv = (
            "\ufeff Title , AMOUNT , Type , Category , Date , Description \n"
            "  Metro Pass , 800.00 , EXPENSE , transportation , 2028-02-01 ,   Monthly pass  \n"
        )
        res_bom = client.post(
            "/api/transactions/import",
            files={"file": ("bom.csv", bom_csv.encode("utf-8"), "text/csv")},
        )
        assert res_bom.status_code == 200, res_bom.text
        assert res_bom.json()["imported_count"] == 1
        assert res_bom.json()["skipped_count"] == 0

        txs = client.get("/api/transactions", params={"search": "Metro Pass"}).json()
        assert len(txs) == 1
        assert txs[0]["category"] == "Transportation"
        assert txs[0]["description"] == "Monthly pass"

        # Invalid UTF-8 bytes rejected with 422
        res_bin = client.post(
            "/api/transactions/import",
            files={"file": ("bad.csv", b"\xff\xfe\x00\x00", "text/csv")},
        )
        _assert_valid_422_json(res_bin, "non-utf8 csv upload")
        print("[PASS] Verified CSV import UTF-8 BOM, header normalization, and binary rejection")


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    test_api()
    test_amount_rounding_and_sub_paisa_rejection()
    test_non_finite_and_excessively_large_amounts()
    test_partial_update_behavior()
    test_database_level_constraints()
    test_crud_rollback_on_database_error()
    test_transaction_type_query_validation()
    test_search_and_category_like_wildcard_escaping()
    test_case_insensitive_category_grouping_and_listing()
    test_sql_summary_aggregation_empty_income_expense_and_mixed()
    test_get_summary_does_not_hydrate_all_transactions()
    test_date_range_filtering_transactions_and_summary()
    test_date_range_validation_errors()
    test_pagination_offset_without_limit_and_validation()
    test_paginated_transactions_traversal_ordering_and_sql_efficiency()
    test_sql_level_category_deduplication_and_efficiency()
    test_budget_model_and_schemas()
    test_budget_crud_and_utilization()
    test_monthly_aggregation_crud()
    test_trends_endpoint()
    test_exporter_service()
    test_export_endpoint()
    test_import_endpoint()
    test_recurring_model_and_schemas()
    test_recurring_scheduler()
    test_recurring_api_endpoints()
    test_import_bom_whitespace_and_encoding_edge_cases()
    print("\nALL BACKEND API TESTS PASSED SUCCESSFULLY!")
