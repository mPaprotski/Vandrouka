import assert from 'node:assert/strict';
import test from 'node:test';
import { todayHours, overviewPrice, shortOverview } from '../src/places/overview.ts';
const hours = { hours_known: true, opening_hours: [{weekday:0,open_time:'09:00',close_time:'18:00'}], opening_exceptions: [] };
test('today hours use city timezone rather than phone timezone and respect exceptional dates', () => {
 const instant = new Date('2026-12-12T22:30:00Z');
 assert.equal(todayHours(hours, 'Europe/Minsk', instant), '09:00–18:00');
 assert.equal(todayHours(hours, 'UTC', instant), 'Сегодня закрыто');
 assert.equal(todayHours({...hours,opening_exceptions:[{date:'2026-12-13',closed:true,open_time:null,close_time:null,note:''}]},'Europe/Minsk',instant),'Сегодня закрыто');
 assert.equal(todayHours({...hours,hours_known:false},'Europe/Minsk',instant),'Расписание нужно уточнить');
});
test('overview prices distinguish unknown, free, ranges and incompatible currencies', () => {
 assert.equal(overviewPrice({price_known:false,prices:[]}), 'Стоимость нужно уточнить');
 assert.equal(overviewPrice({price_known:true,prices:[]}), 'Стоимость нужно уточнить');
 assert.equal(overviewPrice({price_known:true,prices:[{kind:'free',amount:0,currency:'BYN'}]}),'Бесплатно');
 assert.equal(overviewPrice({price_known:true,prices:[{kind:'adult',amount:12.5,currency:'BYN'},{kind:'discount',amount:5,currency:'BYN'}]}),'5–12,50 BYN');
 assert.match(overviewPrice({price_known:true,prices:[{kind:'adult',amount:10,currency:'BYN'},{kind:'adult',amount:5,currency:'EUR'}]}),/Разные тарифы/);
});
test('short overview keeps a complete sentence when possible and never cuts a word', () => {
 assert.equal(shortOverview('  Небольшой   музей.  '),'Небольшой музей.');
 const text = 'Историческое здание в центре города с постоянной экспозицией и старинным двориком. ' + 'Подробности экспозиции и история здания. '.repeat(12);
 const result = shortOverview(text,true);
 assert.ok(result.length <= 130);
 assert.ok(text.startsWith(result));
 assert.ok(result.endsWith('.'));
 assert.ok(text.length>result.length);
});
