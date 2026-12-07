from __future__ import annotations

import hashlib
import re
import secrets
import threading
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qsl, urlencode, urlparse

from redis import Redis

from app.config import get_settings
from app.redis_client import get_sync_redis

WAT_OFFSET = timedelta(hours=1)
SALT_TTL_SECONDS = 48 * 3600  # 48 hours

_BOT_UA_RE = re.compile(
    r"(?:"
    r"bot\b|crawler|spider|slurp|facebookexternalhit|whatsapp|slackbot|"
    r"twitterbot|linkedinbot|telegrambot|discordbot|applebot|bingpreview|"
    r"googlebot|bingbot|yandex|baiduspider|duckduckbot|semrush|ahrefs|"
    r"mj12bot|dotbot|petalbot|bytespider|gptbot|claudebot|"
    r"curl/|python-requests|python-httpx|httpx/|aiohttp|urllib|wget/|"
    r"go-http-client|node-fetch|axios/|undici|"
    r"uptimerobot|pingdom|statuscake|betterstack|datadog|newrelic|check_http|"
    r"headlesschrome|playwright|puppeteer|phantomjs|selenium|lighthouse"
    r")",
    re.IGNORECASE,
)

_SEARCH_DOMAINS = frozenset(
    {
        "bing.com",
        "duckduckgo.com",
        "ecosia.org",
        "search.brave.com",
        "qwant.com",
        "baidu.com",
        "startpage.com",
        "kagi.com",
    }
)
_SEARCH_PREFIXES = ("google.", "search.yahoo.", "yahoo.", "yandex.")

_SOCIAL_DOMAINS = frozenset(
    {
        "x.com",
        "t.co",
        "twitter.com",
        "mobile.twitter.com",
        "facebook.com",
        "m.facebook.com",
        "l.facebook.com",
        "lm.facebook.com",
        "web.facebook.com",
        "fb.com",
        "fb.me",
        "whatsapp.com",
        "wa.me",
        "api.whatsapp.com",
        "web.whatsapp.com",
        "instagram.com",
        "l.instagram.com",
        "linkedin.com",
        "lnkd.in",
        "tiktok.com",
        "vm.tiktok.com",
        "vt.tiktok.com",
        "youtube.com",
        "m.youtube.com",
        "youtu.be",
        "telegram.org",
        "t.me",
        "reddit.com",
        "old.reddit.com",
        "redd.it",
        "threads.net",
    }
)

_KNOWN_OFFICES = frozenset(
    {
        "presidential",
        "governorship",
        "senate",
        "house_of_reps",
        "state_assembly",
        "area_council",
    }
)


def wat_now() -> datetime:
    return datetime.now(UTC) + WAT_OFFSET


def wat_day_for(dt: datetime | None = None) -> str:
    base = dt if dt is not None else datetime.now(UTC)
    if base.tzinfo is None:
        base = base.replace(tzinfo=UTC)
    return (base.astimezone(UTC) + WAT_OFFSET).strftime("%Y-%m-%d")


def is_bot_ua(ua: str | None, *, has_test_header: bool = False) -> bool:
    if not ua or not ua.strip():
        return True
    if has_test_header:
        return False
    return bool(_BOT_UA_RE.search(ua))


@dataclass(frozen=True, slots=True)
class ParsedUserAgent:
    device: str  # mobile | tablet | desktop
    browser: str
    os: str


def parse_user_agent(ua: str | None) -> ParsedUserAgent:
    if not ua:
        return ParsedUserAgent(device="desktop", browser="Other", os="Other")

    # OS family
    if "iPhone" in ua or "iPad" in ua or "iPod" in ua or "CPU OS" in ua or "CPU iPhone OS" in ua:
        os_name = "iOS"
    elif "Android" in ua:
        os_name = "Android"
    elif "Windows" in ua:
        os_name = "Windows"
    elif "CrOS" in ua:
        os_name = "ChromeOS"
    elif "Macintosh" in ua or "Mac OS X" in ua:
        os_name = "macOS"
    elif "Linux" in ua or "X11" in ua:
        os_name = "Linux"
    else:
        os_name = "Other"

    # Device type
    lower_ua = ua.lower()
    if "ipad" in lower_ua or "tablet" in lower_ua or "kindle" in lower_ua or "silk/" in lower_ua:
        device = "tablet"
    elif "android" in lower_ua and "mobile" not in lower_ua:
        device = "tablet"
    elif (
        "mobile" in lower_ua
        or "iphone" in lower_ua
        or "ipod" in lower_ua
        or "windows phone" in lower_ua
        or "opera mini" in lower_ua
        or "blackberry" in lower_ua
    ):
        device = "mobile"
    else:
        device = "desktop"

    # Browser family
    if "Edg/" in ua or "EdgA/" in ua or "EdgiOS/" in ua or "Edge/" in ua:
        browser = "Edge"
    elif "OPR/" in ua or "Opera/" in ua or "Opera Mini" in ua:
        browser = "Opera"
    elif "SamsungBrowser/" in ua:
        browser = "Samsung Internet"
    elif "UCBrowser/" in ua:
        browser = "UC Browser"
    elif "Firefox/" in ua or "FxiOS/" in ua:
        browser = "Firefox"
    elif "Chrome/" in ua or "CriOS/" in ua or "HeadlessChrome/" in ua:
        browser = "Chrome"
    elif "Safari/" in ua:
        browser = "Safari"
    elif "MSIE " in ua or "Trident/" in ua:
        browser = "IE"
    else:
        browser = "Other"

    return ParsedUserAgent(device=device, browser=browser, os=os_name)


def bucket_screen_width(width: int | None) -> str:
    if width is None or width <= 0:
        return "unknown"
    if width < 480:
        return "<480"
    if width <= 767:
        return "480-767"
    if width <= 1023:
        return "768-1023"
    if width <= 1439:
        return "1024-1439"
    return "1440+"


def _internal_hosts(extra_internal_hosts: set[str] | None = None) -> set[str]:
    settings = get_settings()
    hosts: set[str] = set()
    for raw in settings.ANALYTICS_INTERNAL_HOSTS.split(","):
        cleaned = raw.strip().lower().removeprefix("www.")
        if cleaned:
            hosts.add(cleaned)
    for origin in settings.cors_origins_list:
        parsed = urlparse(origin)
        if parsed.hostname:
            hosts.add(parsed.hostname.lower().removeprefix("www."))
    if extra_internal_hosts:
        for h in extra_internal_hosts:
            cleaned = h.strip().lower().removeprefix("www.")
            if cleaned:
                hosts.add(cleaned)
    return hosts


def classify_referrer(
    referrer: str | None,
    *,
    internal_hosts: set[str] | None = None,
) -> tuple[str | None, str]:
    """Extract clean referrer domain and classify into search|social|direct|other."""
    if not referrer or not referrer.strip():
        return (None, "direct")

    raw = referrer.strip()
    if "://" not in raw:
        raw = f"https://{raw}"
    parsed = urlparse(raw)
    host = (parsed.hostname or "").strip().lower()
    if not host:
        return (None, "direct")
    if host.startswith("www."):
        host = host[4:]

    all_internal = _internal_hosts(internal_hosts)
    if host in all_internal:
        return (None, "direct")

    if host in _SEARCH_DOMAINS or any(
        host == p.rstrip(".") or host.startswith(p) or f".{p}" in host for p in _SEARCH_PREFIXES
    ):
        return (host, "search")

    if host in _SOCIAL_DOMAINS or any(host.endswith(f".{sd}") for sd in _SOCIAL_DOMAINS):
        return (host, "social")

    return (host, "other")


@dataclass(frozen=True, slots=True)
class ParsedPath:
    clean_path: str
    page_kind: str
    election: str | None
    office: str | None
    state: str | None
    lga: str | None
    utm_source: str | None
    utm_medium: str | None
    utm_campaign: str | None


def sanitize_and_parse_path(
    raw_path: str,
    *,
    utm_source: str | None = None,
    utm_medium: str | None = None,
    utm_campaign: str | None = None,
) -> ParsedPath:
    """Strip non-utm query params from path and extract election/office/state/lga metadata."""
    cleaned_raw = (raw_path or "/").strip()
    if "://" in cleaned_raw:
        parsed_url = urlparse(cleaned_raw)
        path_only = parsed_url.path or "/"
        query_str = parsed_url.query
    else:
        parsed_url = urlparse(cleaned_raw)
        path_only = parsed_url.path or "/"
        query_str = parsed_url.query

    if not path_only.startswith("/"):
        path_only = f"/{path_only}"
    while "//" in path_only:
        path_only = path_only.replace("//", "/")
    if len(path_only) > 1 and path_only.endswith("/"):
        path_only = path_only[:-1]

    utm_from_qs: dict[str, str] = {}
    for k, v in parse_qsl(query_str, keep_blank_values=False):
        kl = k.lower()
        if kl in ("utm_source", "utm_medium", "utm_campaign") and v.strip():
            utm_from_qs[kl] = v.strip()[:128]

    eff_utm_source = (utm_source or utm_from_qs.get("utm_source") or "").strip()[:128] or None
    eff_utm_medium = (utm_medium or utm_from_qs.get("utm_medium") or "").strip()[:128] or None
    eff_utm_campaign = (utm_campaign or utm_from_qs.get("utm_campaign") or "").strip()[:128] or None

    kept_params: list[tuple[str, str]] = []
    if eff_utm_source:
        kept_params.append(("utm_source", eff_utm_source))
    if eff_utm_medium:
        kept_params.append(("utm_medium", eff_utm_medium))
    if eff_utm_campaign:
        kept_params.append(("utm_campaign", eff_utm_campaign))

    clean_path = f"{path_only}?{urlencode(kept_params)}" if kept_params else path_only
    clean_path = clean_path[:512]

    segments = [seg for seg in path_only.split("/") if seg]
    page_kind = "other"
    election: str | None = None
    office: str | None = None
    state: str | None = None
    lga: str | None = None

    if not segments:
        page_kind = "national"
        election = "2027"
        office = "presidential"
    elif segments[0] == "about":
        page_kind = "about"
    elif segments[0] == "elections":
        page_kind = "elections"
    elif segments[0] == "admin":
        page_kind = "admin"
    else:
        election = segments[0][:64]
        if len(segments) == 1:
            page_kind = "national"
            office = "presidential"
        else:
            cand_office = segments[1][:64]
            if cand_office in _KNOWN_OFFICES:
                office = cand_office
            else:
                office = cand_office
            if len(segments) == 2:
                page_kind = "national"
            elif len(segments) >= 4 and segments[2] == "state":
                state = segments[3][:64]
                if len(segments) == 4:
                    page_kind = "state"
                elif len(segments) >= 6 and segments[4] == "district":
                    page_kind = "constituency"
                elif len(segments) >= 6 and segments[4] == "lga":
                    lga = segments[5][:64]
                    if len(segments) == 6:
                        page_kind = "lga"
                    elif len(segments) >= 8 and segments[6] == "ward":
                        if len(segments) >= 10 and segments[8] == "pu":
                            page_kind = "pu"
                        else:
                            page_kind = "ward"

    return ParsedPath(
        clean_path=clean_path,
        page_kind=page_kind,
        election=election,
        office=office,
        state=state,
        lga=lga,
        utm_source=eff_utm_source,
        utm_medium=eff_utm_medium,
        utm_campaign=eff_utm_campaign,
    )


class DailySaltStore:
    """Manages ephemeral per-day salts in Redis (48h TTL) or in-process memory."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._salts: dict[str, str] = {}

    def get_salt(self, day: str, *, redis_client: Redis | None = None) -> str:
        r = redis_client if redis_client is not None else get_sync_redis()
        if r is not None:
            redis_key = f"nlr:analytics:salt:{day}"
            try:
                existing = r.get(redis_key)
                if existing:
                    return existing if isinstance(existing, str) else existing.decode("utf-8")
                candidate = secrets.token_hex(32)
                r.set(redis_key, candidate, nx=True, ex=SALT_TTL_SECONDS)
                stored = r.get(redis_key)
                if stored:
                    return stored if isinstance(stored, str) else stored.decode("utf-8")
                return candidate
            except Exception:
                pass

        with self._lock:
            salt = self._salts.get(day)
            if salt is None:
                salt = secrets.token_hex(32)
                self._salts[day] = salt
                if len(self._salts) > 7:
                    for old_day in sorted(self._salts.keys())[:-7]:
                        self._salts.pop(old_day, None)
            return salt

    def rotate_salt(self, day: str, *, redis_client: Redis | None = None) -> str:
        new_salt = secrets.token_hex(32)
        with self._lock:
            self._salts[day] = new_salt
        r = redis_client if redis_client is not None else get_sync_redis()
        if r is not None:
            try:
                r.set(f"nlr:analytics:salt:{day}", new_salt, ex=SALT_TTL_SECONDS)
            except Exception:
                pass
        return new_salt

    def reset(self) -> None:
        with self._lock:
            self._salts.clear()


daily_salt_store = DailySaltStore()


def compute_visitor_hash(
    *,
    day: str,
    ip: str,
    browser: str,
    os: str,
    salt: str,
) -> str:
    raw = f"{salt}:{day}:{ip}:{browser}:{os}".encode()
    return hashlib.sha256(raw).hexdigest()[:32]
