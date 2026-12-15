"""room: report quarantine reason and append-only desk actions

Revision ID: d4e1a7c9b2f0
Revises: c3d9e5f2a1b7
Create Date: 2026-12-14 10:00:00

"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "d4e1a7c9b2f0"
down_revision: Union[str, Sequence[str], None] = "c3d9e5f2a1b7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("report") as batch:
        batch.add_column(sa.Column("quarantine_reason", sa.String(), nullable=True))
        batch.create_index("ix_report_quarantine_reason", ["quarantine_reason"])

    op.create_table(
        "desk_action",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("report_uuid", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("action", sa.String(), nullable=False),
        sa.Column("assignee", sa.String(length=120), nullable=True),
        sa.Column("note", sa.String(length=1000), nullable=True),
        sa.Column("actor", sa.String(), nullable=False),
        sa.Column("actor_role", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_desk_action_report_uuid", "desk_action", ["report_uuid"])
    op.create_index("ix_desk_action_kind", "desk_action", ["kind"])
    op.create_index("ix_desk_action_created_at", "desk_action", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_desk_action_created_at", table_name="desk_action")
    op.drop_index("ix_desk_action_kind", table_name="desk_action")
    op.drop_index("ix_desk_action_report_uuid", table_name="desk_action")
    op.drop_table("desk_action")
    with op.batch_alter_table("report") as batch:
        batch.drop_index("ix_report_quarantine_reason")
        batch.drop_column("quarantine_reason")
