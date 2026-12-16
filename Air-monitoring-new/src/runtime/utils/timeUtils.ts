export function localToUtc(localDate: string, localHour: number): { utcDate: string, utcHour: number } {
  let utcHour = localHour - 5;
  let utcDate = localDate;
  if (utcHour < 0) {
    utcHour += 24;
    const d = new Date(localDate);
    d.setDate(d.getDate() - 1);
    utcDate = d.toISOString().split('T')[0];
  }
  return { utcDate, utcHour };
}

export function utcToLocal(utcDate: string, utcHour: number): { localDate: string, localHour: number } {
  let localHour = utcHour + 5;
  let localDate = utcDate;
  if (localHour >= 24) {
    localHour -= 24;
    const d = new Date(utcDate);
    d.setDate(d.getDate() + 1);
    localDate = d.toISOString().split('T')[0];
  }
  return { localDate, localHour };
}
