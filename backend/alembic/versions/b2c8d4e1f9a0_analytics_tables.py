"""add analytics_event and analytics_daily tables

Revision ID: b2c8d4e1f9a0
Revises: a1f3c9d2e7b4
Create Date: 2026-12-07 09:30:00

"""
from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "b2c8d4e1f9a0"
down_revision: Union[str, Sequence[str], None] = "a1f3c9d2e7b4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "analytics_event",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("ts", sa.DateTime(), nullable=False),
        sa.Column("day", sa.String(length=10), nullable=False),
        sa.Column("visitor_hash", sa.String(length=64), nullable=False),
        sa.Column("pageview_id", sa.String(length=64), nullable=False),
        sa.Column("event_type", sa.String(length=16), nullable=False),
        sa.Column("path", sa.String(length=512), nullable=False),
        sa.Column("page_kind", sa.String(length=32), nullable=False),
        sa.Column("election", sa.String(length=64), nullable=True),
        sa.Column("office", sa.String(length=64), nullable=True),
        sa.Column("state", sa.String(length=64), nullable=True),
        sa.Column("lga", sa.String(length=64), nullable=True),
        sa.Column("referrer_domain", sa.String(length=255), nullable=True),
        sa.Column("source_group", sa.String(length=32), nullable=False),
        sa.Column("utm_source", sa.String(length=128), nullable=True),
        sa.Column("utm_medium", sa.String(length=128), nullable=True),
        sa.Column("utm_campaign", sa.String(length=128), nullable=True),
        sa.Column("country", sa.String(length=8), nullable=True),
        sa.Column("ng_state", sa.String(length=64), nullable=True),
        sa.Column("city", sa.String(length=128), nullable=True),
        sa.Column("device", sa.String(length=16), nullable=False),
        sa.Column("browser", sa.String(length=64), nullable=False),
        sa.Column("os", sa.String(length=64), nullable=False),
        sa.Column("screen_bucket", sa.String(length=16), nullable=False),
        sa.Column("duration_s", sa.Float(), nullable=True),
        sa.Column("is_entry", sa.Boolean(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_analytics_event_ts", "analytics_event", ["ts"], unique=False)
    op.create_index("ix_analytics_event_day", "analytics_event", ["day"], unique=False)
    op.create_index(
        "ix_analytics_event_day_type", "analytics_event", ["day", "event_type"], unique=False
    )
    op.create_index(
        "ix_analytics_event_visitor_hash", "analytics_event", ["visitor_hash"], unique=False
    )
    op.create_index(
        "ix_analytics_event_pageview_id", "analytics_event", ["pageview_id"], unique=False
    )

    op.create_table(
        "analytics_daily",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("day", sa.String(length=10), nullable=False),
        sa.Column("dimension", sa.String(length=32), nullable=False),
        sa.Column("key", sa.String(length=255), nullable=False),
        sa.Column("pageviews", sa.Integer(), nullable=False),
        sa.Column("visitors", sa.Integer(), nullable=False),
        sa.Column("total_duration_s", sa.Float(), nullable=False),
        sa.Column("duration_count", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("day", "dimension", "key", name="uq_analytics_daily_day_dim_key"),
    )
    op.create_index("ix_analytics_daily_day", "analytics_daily", ["day"], unique=False)
    op.create_index("ix_analytics_daily_dimension", "analytics_daily", ["dimension"], unique=False)
    op.create_index("ix_analytics_daily_day_dim", "analytics_daily", ["day", "dimension"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_analytics_daily_day_dim", table_name="analytics_daily")
    op.drop_index("ix_analytics_daily_dimension", table_name="analytics_daily")
    op.drop_index("ix_analytics_daily_day", table_name="analytics_daily")
    op.drop_table("analytics_daily")

    op.drop_index("ix_analytics_event_pageview_id", table_name="analytics_event")
    op.drop_index("ix_analytics_event_visitor_hash", table_name="analytics_event")
    op.drop_index("ix_analytics_event_day_type", table_name="analytics_event")
    op.drop_index("ix_analytics_event_day", table_name="analytics_event")
    op.drop_index("ix_analytics_event_ts", table_name="analytics_event")
    op.drop_table("analytics_event")
