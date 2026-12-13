"""situation room core: election days, agents, reports, evidence; LGA code and PU location

Revision ID: c3d9e5f2a1b7
Revises: b2c8d4e1f9a0
Create Date: 2026-12-13 19:59:31.349776

"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c3d9e5f2a1b7"
down_revision: Union[str, Sequence[str], None] = "b2c8d4e1f9a0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "agent",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("full_name", sa.String(), nullable=False),
        sa.Column("phone", sa.String(), nullable=False),
        sa.Column("pin_hash", sa.String(), nullable=False),
        sa.Column("role", sa.String(), nullable=False),
        sa.Column("assignment_code", sa.String(), nullable=False),
        sa.Column("lga_slug", sa.String(), nullable=False),
        sa.Column("ward_slug", sa.String(), nullable=True),
        sa.Column("is_reserve", sa.Boolean(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("device_id", sa.String(), nullable=True),
        sa.Column("token_version", sa.Integer(), nullable=False),
        sa.Column("failed_attempts", sa.Integer(), nullable=False),
        sa.Column("lockout_count", sa.Integer(), nullable=False),
        sa.Column("locked_until", sa.DateTime(), nullable=True),
        sa.Column("last_seen_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("agent", schema=None) as batch_op:
        batch_op.create_index(
            batch_op.f("ix_agent_assignment_code"), ["assignment_code"], unique=False
        )
        batch_op.create_index(batch_op.f("ix_agent_is_active"), ["is_active"], unique=False)
        batch_op.create_index(batch_op.f("ix_agent_lga_slug"), ["lga_slug"], unique=False)
        batch_op.create_index(batch_op.f("ix_agent_phone"), ["phone"], unique=True)
        batch_op.create_index(batch_op.f("ix_agent_role"), ["role"], unique=False)
        batch_op.create_index(batch_op.f("ix_agent_ward_slug"), ["ward_slug"], unique=False)

    op.create_table(
        "election_day",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("slug", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("date", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("election_day", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_election_day_slug"), ["slug"], unique=True)
        batch_op.create_index(batch_op.f("ix_election_day_status"), ["status"], unique=False)

    op.create_table(
        "evidence",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("uuid", sa.String(), nullable=False),
        sa.Column("report_uuid", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("variant", sa.String(), nullable=False),
        sa.Column("storage_key", sa.String(), nullable=False),
        sa.Column("sha256", sa.String(), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("content_type", sa.String(), nullable=False),
        sa.Column("capture_time", sa.DateTime(), nullable=True),
        sa.Column("server_time", sa.DateTime(), nullable=False),
        sa.Column("uploaded_by_agent_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["uploaded_by_agent_id"],
            ["agent.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("storage_key"),
    )
    with op.batch_alter_table("evidence", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_evidence_report_uuid"), ["report_uuid"], unique=False)
        batch_op.create_index(batch_op.f("ix_evidence_sha256"), ["sha256"], unique=False)
        batch_op.create_index(batch_op.f("ix_evidence_uuid"), ["uuid"], unique=True)

    op.create_table(
        "report",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("uuid", sa.String(), nullable=False),
        sa.Column("agent_id", sa.Integer(), nullable=False),
        sa.Column("entered_by_agent_id", sa.Integer(), nullable=True),
        sa.Column("election_day_id", sa.Integer(), nullable=False),
        sa.Column("level", sa.String(), nullable=False),
        sa.Column("unit_code", sa.String(), nullable=False),
        sa.Column("lga_slug", sa.String(), nullable=False),
        sa.Column("ward_slug", sa.String(), nullable=True),
        sa.Column("report_type", sa.String(), nullable=False),
        sa.Column("race_id", sa.Integer(), nullable=True),
        sa.Column("payload", sa.JSON(), nullable=True),
        sa.Column("flags", sa.JSON(), nullable=True),
        sa.Column("device_time", sa.DateTime(), nullable=False),
        sa.Column("server_time", sa.DateTime(), nullable=False),
        sa.Column("lat", sa.Float(), nullable=True),
        sa.Column("lon", sa.Float(), nullable=True),
        sa.Column("accuracy_m", sa.Float(), nullable=True),
        sa.Column("supersedes_uuid", sa.String(), nullable=True),
        sa.Column("review_status", sa.String(), nullable=False),
        sa.Column("is_rehearsal", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["agent_id"],
            ["agent.id"],
        ),
        sa.ForeignKeyConstraint(
            ["election_day_id"],
            ["election_day.id"],
        ),
        sa.ForeignKeyConstraint(
            ["entered_by_agent_id"],
            ["agent.id"],
        ),
        sa.ForeignKeyConstraint(
            ["race_id"],
            ["race.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("report", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_report_agent_id"), ["agent_id"], unique=False)
        batch_op.create_index(
            batch_op.f("ix_report_election_day_id"), ["election_day_id"], unique=False
        )
        batch_op.create_index(batch_op.f("ix_report_is_rehearsal"), ["is_rehearsal"], unique=False)
        batch_op.create_index(batch_op.f("ix_report_level"), ["level"], unique=False)
        batch_op.create_index(batch_op.f("ix_report_lga_slug"), ["lga_slug"], unique=False)
        batch_op.create_index(batch_op.f("ix_report_race_id"), ["race_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_report_report_type"), ["report_type"], unique=False)
        batch_op.create_index(
            batch_op.f("ix_report_review_status"), ["review_status"], unique=False
        )
        batch_op.create_index(batch_op.f("ix_report_server_time"), ["server_time"], unique=False)
        batch_op.create_index(
            batch_op.f("ix_report_supersedes_uuid"), ["supersedes_uuid"], unique=False
        )
        batch_op.create_index(batch_op.f("ix_report_unit_code"), ["unit_code"], unique=False)
        batch_op.create_index(batch_op.f("ix_report_uuid"), ["uuid"], unique=True)
        batch_op.create_index(batch_op.f("ix_report_ward_slug"), ["ward_slug"], unique=False)

    with op.batch_alter_table("election", schema=None) as batch_op:
        batch_op.add_column(sa.Column("election_day_id", sa.Integer(), nullable=True))
        batch_op.create_index(
            batch_op.f("ix_election_election_day_id"), ["election_day_id"], unique=False
        )
        batch_op.create_foreign_key(
            "fk_election_election_day_id", "election_day", ["election_day_id"], ["id"]
        )

    with op.batch_alter_table("lga", schema=None) as batch_op:
        batch_op.add_column(sa.Column("inec_code", sa.String(), nullable=True))
        batch_op.create_index(batch_op.f("ix_lga_inec_code"), ["inec_code"], unique=False)

    with op.batch_alter_table("pollingunit", schema=None) as batch_op:
        batch_op.add_column(sa.Column("lat", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("lon", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("location_tier", sa.String(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("pollingunit", schema=None) as batch_op:
        batch_op.drop_column("location_tier")
        batch_op.drop_column("lon")
        batch_op.drop_column("lat")

    with op.batch_alter_table("lga", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_lga_inec_code"))
        batch_op.drop_column("inec_code")

    with op.batch_alter_table("election", schema=None) as batch_op:
        batch_op.drop_constraint("fk_election_election_day_id", type_="foreignkey")
        batch_op.drop_index(batch_op.f("ix_election_election_day_id"))
        batch_op.drop_column("election_day_id")

    with op.batch_alter_table("report", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_report_ward_slug"))
        batch_op.drop_index(batch_op.f("ix_report_uuid"))
        batch_op.drop_index(batch_op.f("ix_report_unit_code"))
        batch_op.drop_index(batch_op.f("ix_report_supersedes_uuid"))
        batch_op.drop_index(batch_op.f("ix_report_server_time"))
        batch_op.drop_index(batch_op.f("ix_report_review_status"))
        batch_op.drop_index(batch_op.f("ix_report_report_type"))
        batch_op.drop_index(batch_op.f("ix_report_race_id"))
        batch_op.drop_index(batch_op.f("ix_report_lga_slug"))
        batch_op.drop_index(batch_op.f("ix_report_level"))
        batch_op.drop_index(batch_op.f("ix_report_is_rehearsal"))
        batch_op.drop_index(batch_op.f("ix_report_election_day_id"))
        batch_op.drop_index(batch_op.f("ix_report_agent_id"))

    op.drop_table("report")
    with op.batch_alter_table("evidence", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_evidence_uuid"))
        batch_op.drop_index(batch_op.f("ix_evidence_sha256"))
        batch_op.drop_index(batch_op.f("ix_evidence_report_uuid"))

    op.drop_table("evidence")
    with op.batch_alter_table("election_day", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_election_day_status"))
        batch_op.drop_index(batch_op.f("ix_election_day_slug"))

    op.drop_table("election_day")
    with op.batch_alter_table("agent", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_agent_ward_slug"))
        batch_op.drop_index(batch_op.f("ix_agent_role"))
        batch_op.drop_index(batch_op.f("ix_agent_phone"))
        batch_op.drop_index(batch_op.f("ix_agent_lga_slug"))
        batch_op.drop_index(batch_op.f("ix_agent_is_active"))
        batch_op.drop_index(batch_op.f("ix_agent_assignment_code"))

    op.drop_table("agent")
