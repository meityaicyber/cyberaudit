"""Align security_events metadata column name with ORM model and 001_initial_schema.

Revision ID: h2i3j4k5l6m7
Revises: g1h2i3j4k5l6
Create Date: 2026-12-21 16:16:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = "h2i3j4k5l6m7"
down_revision: Union[str, None] = "g1h2i3j4k5l6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    columns = {col["name"] for col in inspector.get_columns("security_events")}

    if "event_metadata" in columns and "metadata" not in columns:
        op.alter_column(
            "security_events",
            "event_metadata",
            new_column_name="metadata",
            existing_type=postgresql.JSONB(astext_type=sa.Text()),
            existing_nullable=True,
        )
    elif "event_metadata" in columns and "metadata" in columns:
        op.execute(
            sa.text(
                "UPDATE security_events "
                "SET metadata = COALESCE(metadata, event_metadata) "
                "WHERE event_metadata IS NOT NULL"
            )
        )
        op.drop_column("security_events", "event_metadata")
    elif "metadata" not in columns:
        op.add_column(
            "security_events",
            sa.Column(
                "metadata",
                postgresql.JSONB(astext_type=sa.Text()),
                nullable=True,
            ),
        )


def downgrade() -> None:
    # Reconciliation migration aligns legacy DB schema with 001_initial_schema.py
    # and SecurityEvent.event_metadata -> Column("metadata"); keep "metadata" intact.
    pass
