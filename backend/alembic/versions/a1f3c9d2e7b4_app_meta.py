"""app_meta key/value table (demo seed version)

Revision ID: a1f3c9d2e7b4
Revises: ceed4a4785e4
Create Date: 2026-12-06 16:50:00

"""
from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "a1f3c9d2e7b4"
down_revision: Union[str, Sequence[str], None] = "ceed4a4785e4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "app_meta",
        sa.Column("key", sa.String(), nullable=False),
        sa.Column("value", sa.String(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("key"),
    )


def downgrade() -> None:
    op.drop_table("app_meta")
