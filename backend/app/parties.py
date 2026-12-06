from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class PartyMeta:
    code: str
    name: str
    color: str
    text_color: str = "#FFFFFF"


# Placeholder party colours to be confirmed before production release.
# Chosen to remain distinguishable from brand primary red (#E0221E).
PARTIES: dict[str, PartyMeta] = {
    "APC": PartyMeta(code="APC", name="All Progressives Congress", color="#1F6FB2"),
    "PDP": PartyMeta(code="PDP", name="Peoples Democratic Party", color="#2E9E44"),
    "LP": PartyMeta(code="LP", name="Labour Party", color="#C0392B"),
    "NNPP": PartyMeta(code="NNPP", name="New Nigeria Peoples Party", color="#E67E22"),
    "ADC": PartyMeta(code="ADC", name="African Democratic Congress", color="#7D3C98"),
    "APGA": PartyMeta(
        code="APGA",
        name="All Progressives Grand Alliance",
        color="#F1C40F",
        text_color="#0E1F35",
    ),
    "SDP": PartyMeta(code="SDP", name="Social Democratic Party", color="#16A085"),
    "YPP": PartyMeta(code="YPP", name="Young Progressives Party", color="#34495E"),
    "Others": PartyMeta(code="Others", name="Other Parties", color="#95A5A6", text_color="#0E1F35"),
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
                "text_color": p.text_color,
            }
            for p in PARTIES.values()
        ],
    }
