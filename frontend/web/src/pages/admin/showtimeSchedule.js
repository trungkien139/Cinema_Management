// Match Catalog's half-open [start, end) overlap rule. The backend remains
// authoritative because another admin can change the schedule after this check.
export function overlappingShowtimes(shows, form, editingId = "") {
  const start = new Date(form.startsAt).getTime();
  const end = new Date(form.endsAt).getTime();
  if (!form.roomId || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  return shows.filter((show) => {
    if (show.active === false || show.roomId !== form.roomId || show.showtimeId === editingId) return false;
    const existingStart = new Date(show.startsAt).getTime();
    const existingEnd = show.endsAt
      ? new Date(show.endsAt).getTime()
      : existingStart + 3 * 60 * 60 * 1000;
    return existingStart < end && existingEnd > start;
  }).sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
}

export function showtimeRange(show) {
  const format = (value) => new Date(value).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short",
  });
  const end = show.endsAt || new Date(new Date(show.startsAt).getTime() + 3 * 60 * 60 * 1000);
  return `${format(show.startsAt)} – ${format(end)}`;
}
