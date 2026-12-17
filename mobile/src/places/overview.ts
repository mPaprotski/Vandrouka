import type { PlaceDetails } from '../api/client.ts';
/** The overview is deliberately a short excerpt; the complete text stays in details. */
export function shortOverview(summary: string, compact = false, maxChars?: number): string {
  const text = summary.replace(/\s+/g, ' ').trim();
  const limit = maxChars ?? (compact ? 130 : 220);
  if (!text) return 'Краткое описание пока не добавлено.';
  if (text.length <= limit) return text;
  const excerpt = text.slice(0, limit + 1);
  const sentence = Math.max(excerpt.lastIndexOf('. '), excerpt.lastIndexOf('! '), excerpt.lastIndexOf('? '));
  if (sentence >= limit * .5) return excerpt.slice(0, sentence + 1);
  return excerpt.slice(0, excerpt.lastIndexOf(' ')).replace(/[,;:]$/, '') + '…';
}
export function todayHours(place: Pick<PlaceDetails, 'hours_known' | 'opening_hours' | 'opening_exceptions' | 'editorial'>, timezone = 'Europe/Minsk', now = new Date()): string {
  if (place.editorial && !place.editorial.schedule && !place.opening_exceptions.length) return 'Круглосуточно';
  if (!place.hours_known && place.editorial?.schedule) return place.editorial.schedule;
  let date: string, day: number;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(now);
    const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
    date = `${get('year')}-${get('month')}-${get('day')}`;
    day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  } catch { return 'Расписание нужно уточнить'; }
  const exception = place.opening_exceptions.find(item => item.date === date);
  if (exception) return exception.closed ? 'Сегодня закрыто' : exception.open_time && exception.close_time ? `${exception.open_time}–${exception.close_time}` : 'Время на сегодня нужно уточнить';
  if (!place.hours_known || !place.opening_hours.length) return 'Расписание нужно уточнить';
  const intervals = place.opening_hours.filter(item => item.weekday === day).sort((a, b) => a.open_time.localeCompare(b.open_time));
  return intervals.length ? intervals.map(item => `${item.open_time}–${item.close_time}${item.close_time < item.open_time ? ' (+1 день)' : ''}`).join(' · ') : 'Сегодня закрыто';
}
export function overviewPrice(place: Pick<PlaceDetails, 'price_known' | 'prices' | 'editorial'>): string {
  if (place.editorial?.price) return place.editorial.price;
  if (!place.price_known || !place.prices.length) return 'Стоимость нужно уточнить';
  const currencies = [...new Set(place.prices.map(price => price.currency))];
  if (place.prices.every(price => price.amount === 0)) return 'Бесплатно';
  if (currencies.length !== 1) return 'Разные тарифы — см. подробности';
  const amounts = place.prices.map(price => price.amount), min = Math.min(...amounts), max = Math.max(...amounts);
  const format = (amount: number) => amount.toFixed(2).replace(',00', '').replace('.00', '').replace('.', ',');
  return `${min === max ? format(max) : `${format(min)}–${format(max)}`} ${currencies[0]}`;
}
