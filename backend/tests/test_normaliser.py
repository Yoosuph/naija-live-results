from __future__ import annotations

import pytest
from app.ingest.normaliser import AdminUnitNormaliser, UnitNormalisationError


def test_state_aliases_and_variants() -> None:
    norm = AdminUnitNormaliser()

    assert norm.resolve_state("Abuja") == ("fct", "FCT")
    assert norm.resolve_state("FCT") == ("fct", "FCT")
    assert norm.resolve_state("Federal Capital Territory") == ("fct", "FCT")
    assert norm.resolve_state("Akwa-Ibom") == ("akwa-ibom", "Akwa Ibom")
    assert norm.resolve_state("Nassarawa State") == ("nasarawa", "Nasarawa")
    assert norm.resolve_state("Cross River") == ("cross-river", "Cross River")
    assert norm.resolve_state("Lagos State") == ("lagos", "Lagos")


def test_duplicate_lga_names_disambiguated_by_state() -> None:
    norm = AdminUnitNormaliser()

    kwara_ifelodun = norm.normalise(state="Kwara", lga="Ifelodun")
    osun_ifelodun = norm.normalise(state="Osun", lga="Ifelodun")
    assert kwara_ifelodun.state_slug == "kwara"
    assert osun_ifelodun.state_slug == "osun"
    assert kwara_ifelodun.lga_slug == "ifelodun"
    assert osun_ifelodun.lga_slug == "ifelodun"

    benue_obi = norm.normalise(state="Benue", lga="Obi")
    nasarawa_obi = norm.normalise(state="Nassarawa", lga="Obi")
    assert benue_obi.state_slug == "benue"
    assert nasarawa_obi.state_slug == "nasarawa"

    lagos_surulere = norm.normalise(state="Lagos", lga="Surulere LGA")
    oyo_surulere = norm.normalise(state="Oyo", lga="Surulere")
    assert lagos_surulere.state_slug == "lagos"
    assert oyo_surulere.state_slug == "oyo"


def test_ward_and_pu_normalisation() -> None:
    norm = AdminUnitNormaliser()
    unit = norm.normalise(state="FCT Abuja", lga="AMAC", ward="Demo Ward 01", pu="1")
    assert unit.state_slug == "fct"
    assert unit.lga_slug == "municipal-area-council"
    assert unit.ward_slug == "demo-ward-01"
    assert unit.pu_code == "PU 001"


def test_unknown_units_raise_normalisation_error() -> None:
    norm = AdminUnitNormaliser()

    with pytest.raises(UnitNormalisationError):
        norm.normalise(state="Atlantis", lga="Ikeja")

    with pytest.raises(UnitNormalisationError):
        norm.normalise(state="Lagos", lga="Nonexistent LGA")

    with pytest.raises(UnitNormalisationError):
        norm.normalise(state="Lagos", lga=None, require_lga=True)
