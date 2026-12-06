from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class PartyMeta:
    code: str
    name: str
    color: str
    tint: str
    text_color: str = "#FFFFFF"


# Muted newsroom party colours and light tints (placeholder palette to confirm before production).
# Kept distinct from InnovaTech accent red (#E0221E).
PARTIES: dict[str, PartyMeta] = {
    "APC": PartyMeta(code="APC", name="All Progressives Congress", color="#2F6EA6", tint="#D6E3F0"),
    "PDP": PartyMeta(code="PDP", name="Peoples Democratic Party", color="#3E8A55", tint="#D9EBDD"),
    "LP": PartyMeta(code="LP", name="Labour Party", color="#B5443B", tint="#F2D9D6"),
    "NNPP": PartyMeta(
        code="NNPP", name="New Nigeria Peoples Party", color="#C98A2B", tint="#F3E6CF"
    ),
    "ADC": PartyMeta(
        code="ADC", name="African Democratic Congress", color="#6E5A8F", tint="#E3DEEC"
    ),
    "APGA": PartyMeta(
        code="APGA",
        name="All Progressives Grand Alliance",
        color="#A89A2E",
        tint="#EEEBD2",
        text_color="#333333",
    ),
    "SDP": PartyMeta(code="SDP", name="Social Democratic Party", color="#2F8C8A", tint="#D5EAE9"),
    "YPP": PartyMeta(code="YPP", name="Young Progressives Party", color="#5A6470", tint="#E1E3E6"),
    "Others": PartyMeta(
        code="Others",
        name="Other Parties",
        color="#8C8C8C",
        tint="#E6E6E6",
        text_color="#333333",
    ),
}

PARTY_COLORS_NOTE = "Placeholder party colours for demo/development; confirm official palette."


def get_party_meta(code: str) -> PartyMeta:
    if code in PARTIES:
        return PARTIES[code]
    upper = code.upper()
    if upper in PARTIES:
        return PARTIES[upper]
    return PARTIES["Others"]


def list_parties_payload() -> dict[str, object]:
    return {
        "note": PARTY_COLORS_NOTE,
        "parties": [
            {
                "code": p.code,
                "name": p.name,
                "color": p.color,
                "tint": p.tint,
                "text_color": p.text_color,
            }
            for p in PARTIES.values()
        ],
    }
