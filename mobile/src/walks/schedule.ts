export type WalkSchedule = {
  startMode: 'now' | 'scheduled';
  date: string;
  time: string;
};

function cityClock(instant: number, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, calendar: 'gregory', numberingSystem: 'latn',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant);
  const part = (name: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === name)!.value;
  return {
    date: `${part('day')}.${part('month')}.${part('year')}`,
    time: `${part('hour')}:${part('minute')}`,
    // Represent wall-clock components as UTC for offset arithmetic only.
    clock: Date.UTC(Number(part('year')), Number(part('month')) - 1, Number(part('day')), Number(part('hour')), Number(part('minute'))),
  };
}

export function initialWalkSchedule(timezone: string, now = Date.now()): WalkSchedule {
  const fields = cityClock(now + 60 * 60 * 1000, timezone);
  return { startMode: 'now', date: fields.date, time: fields.time };
}

export function resolveWalkStart(schedule: WalkSchedule, timezone: string, now = Date.now()): string {
  if (schedule.startMode === 'now') return new Date(now).toISOString();
  const date = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(schedule.date);
  const time = /^(\d{2}):(\d{2})$/.exec(schedule.time);
  if (!date || !time) throw Error('Введите дату в формате ДД.ММ.ГГГГ и время в формате ЧЧ:ММ.');
  const [, day, month, year] = date.map(Number);
  const [, hour, minute] = time.map(Number);
  const wallClock = Date.UTC(year, month - 1, day, hour, minute);
  const calendar = new Date(wallClock);
  if (year < 1000 || calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day || hour > 23 || minute > 59) {
    throw Error('Проверьте дату и время начала прогулки.');
  }
  let instant = wallClock;
  // Resolve the city's offset without depending on the phone's timezone.
  for (let pass = 0; pass < 3; pass++) {
    instant += wallClock - cityClock(instant, timezone).clock;
  }
  const resolved = cityClock(instant, timezone);
  if (resolved.date !== schedule.date || resolved.time !== schedule.time) {
    throw Error('Это время недоступно в часовом поясе города. Выберите другое время.');
  }
  if (instant <= now) throw Error('Выберите будущее время или нажмите «Сейчас».');
  return new Date(instant).toISOString();
}
