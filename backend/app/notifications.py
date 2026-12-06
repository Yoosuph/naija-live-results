from __future__ import annotations

from dataclasses import dataclass
from html import escape

from app.brand import BrandConfig, get_brand


@dataclass(frozen=True, slots=True)
class RenderedNotification:
    subject: str
    text_body: str
    html_body: str
    from_address: str


def render_editorial_alert_email(
    *,
    subject_line: str,
    heading: str,
    summary_lines: list[str],
    action_path: str = "/admin/review",
    brand: BrandConfig | None = None,
) -> RenderedNotification:
    """Render plain-text and HTML notification emails using the active brand config."""
    active = brand or get_brand()
    subject = f"[{active.short_name}] {subject_line.strip()}"
    clean_path = action_path if action_path.startswith("/") else f"/{action_path}"
    action_url = f"https://{active.domain}{clean_path}"

    text_parts = [
        f"{active.product_name} — {active.tagline}",
        "=" * 48,
        heading,
        "",
        *summary_lines,
        "",
        f"Review URL: {action_url}",
        f"Support: {active.contact_email}",
        f"{active.credits.text} ({active.credits.url})",
        f"© {active.copyright_owner}",
    ]

    bullet_html = "".join(f"<li>{escape(line)}</li>" for line in summary_lines)
    html_body = (
        f'<div style="font-family:sans-serif;color:#333333;max-width:600px;">'
        f'<div style="border-bottom:4px solid #333333;padding-bottom:8px;margin-bottom:16px;">'
        f'<span style="display:inline-block;width:4px;height:14px;'
        f'background:{escape(active.accent_colour)};margin-right:8px;"></span>'
        f"<strong>{escape(active.product_name)}</strong>"
        f"</div>"
        f"<h2 style=\"margin:0 0 12px;\">{escape(heading)}</h2>"
        f"<ul>{bullet_html}</ul>"
        f'<p><a href="{escape(action_url)}" style="color:#4774CC;">Open Editorial Review</a></p>'
        f'<hr style="border:none;border-top:1px solid #DDDDDD;margin:20px 0;" />'
        f'<p style="font-size:12px;color:#666666;">'
        f"{escape(active.tagline)} · Contact: {escape(active.contact_email)}<br />"
        f'<a href="{escape(active.credits.url)}">{escape(active.credits.text)}</a> · '
        f"&copy; {escape(active.copyright_owner)}"
        f"</p>"
        f"</div>"
    )

    return RenderedNotification(
        subject=subject,
        text_body="\n".join(text_parts),
        html_body=html_body,
        from_address=active.contact_email,
    )
