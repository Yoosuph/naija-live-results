const WAT_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Lagos",
  hour: "2-digit",
  minute: "2-digit",
});

/** "14:05" in West Africa Time, the clock agents and INEC use. */
export function formatWat(iso: string | number | Date): string {
  const date = iso instanceof Date ? iso : new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : WAT_TIME.format(date);
}
