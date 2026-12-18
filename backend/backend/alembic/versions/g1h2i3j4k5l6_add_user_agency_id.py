"""Add agency_id column to users table for server-side agency scoping.

Revision ID: g1h2i3j4k5l6
Revises: b4c5d6e7f8a9
Create Date: 2026-12-18 10:18:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "g1h2i3j4k5l6"
down_revision: Union[str, None] = "b4c5d6e7f8a9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("users", sa.Column("agency_id", sa.UUID(), nullable=True))
    op.create_index("ix_users_agency_id", "users", ["agency_id"], unique=False)
    op.create_foreign_key(
        "fk_users_agency_id_agencies",
        "users",
        "agencies",
        ["agency_id"],
        ["agency_id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint("fk_users_agency_id_agencies", "users", type_="foreignkey")
    op.drop_index("ix_users_agency_id", table_name="users")
    op.drop_column("users", "agency_id")
